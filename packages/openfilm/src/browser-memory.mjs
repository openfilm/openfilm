// @ts-check
/**
 * A headless browser held to a share of the machine's memory. Chromium sets no bound of its own on what drawing a page
 * takes (host.mjs launch names a case that took gigabytes a frame: on a Mac the GPU's memory is the machine's). So
 * every browser the host starts is watched: each process's footprint is read every WATCH_MS, and past MEMORY_MAX_MB
 * the browser is stopped. A page growing gigabytes a second may pass the bound before the next read. What the
 * browser was drawing fails, and `memoryExceeded` says why, so a caller does not draw the same page again.
 *
 * Read on macOS (`footprint`), Linux (/proc) and Windows (process working sets, excluding dedicated VRAM).
 */
import { execFile, spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { totalmem } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** The most one process of a headless browser may hold, in MB: a quarter of the machine's memory, 2 to 8 GB. */
export const MEMORY_MAX_MB = Math.round(Math.min(8192, Math.max(2048, (totalmem() / 1048576) * 0.25)));
/** How often a browser's memory is read. */
const WATCH_MS = 500;

/** Thrown, or said, for what a browser was drawing when it was ended for its memory. */
export class BrowserMemoryError extends Error {
  /** @param {number} mb */
  constructor(mb) {
    super(`the page took more memory than this computer can spare (${(mb / 1024).toFixed(1)} GB, the most is ${(MEMORY_MAX_MB / 1024).toFixed(1)} GB) and was stopped`);
    this.mb = mb;
  }
}

/** @type {WeakMap<object, number>} the browsers ended for their memory, and how much one of their processes held (MB) */
const exceeded = new WeakMap();

/** How much (MB) the browser's process held when it was ended for its memory; null: it was not. @param {object} browser */
export const memoryExceeded = (browser) => exceeded.get(browser) ?? null;

/** The error for what a browser ended for its memory was drawing; null: it was not ended so. @param {object} browser */
export function memoryError(browser) {
  const mb = memoryExceeded(browser);
  return mb == null ? null : new BrowserMemoryError(mb);
}

/** Chromium knows which processes belong to each browser, including renderers started after launch.
 * @type {Map<string, () => Promise<number[]>>} */
const windowsBrowsers = new Map();

/** A detached CDP session need not mean a disconnected browser. Discard a failed or stalled
 * session and ask for fresh pids on the next tick. Never act on a late answer or stale pids.
 * @param {import('playwright-core').Browser} browser */
function windowsProcessReader(browser) {
  /** @type {Promise<import('playwright-core').CDPSession> | undefined} */
  let session;
  /** @type {Promise<number[]> | undefined} */
  let pending;
  const read = async () => {
    const current = session ??= browser.newBrowserCDPSession();
    /** @type {NodeJS.Timeout | undefined} */
    let timer;
    /** @type {Promise<never>} */
    const late = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('browser process list timed out')), 5000);
      timer.unref?.();
    });
    try {
      const request = current.then((cdp) => cdp.send('SystemInfo.getProcessInfo'));
      const { processInfo } = await Promise.race([request, late]);
      return processInfo.map((p) => p.id);
    } catch {
      session = undefined;
      current.then((cdp) => cdp.detach()).catch(() => {});
      return [];
    } finally {
      clearTimeout(timer);
    }
  };
  return () => pending ??= read().finally(() => { pending = undefined; });
}

// One hidden reader shared by all the browsers in this host. On Windows PowerShell reading WorkingSet64
// via GetProcessById repeats the process snapshot for every pid. Take one snapshot for the whole request
// and return only the requested pids and sizes. Closing stdin on host exit ends the loop.
const WINDOWS_READER = `
$ErrorActionPreference = 'Stop'
while ($null -ne ($line = [Console]::ReadLine())) {
  $ids = [int[]]$line.Split(' ')
  $rows = foreach ($p in [Diagnostics.Process]::GetProcesses()) {
    try {
      if ($ids -contains $p.Id) { "$($p.Id)=$($p.WorkingSet64)" }
    } finally { $p.Dispose() }
  }
  [Console]::WriteLine([string]($rows -join ' '))
}`;

/** @type {ReturnType<typeof startWindowsReader> | undefined} */
let windowsReader;
let retryAfter = 0;

function startWindowsReader() {
  const exe = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const child = spawn(exe, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', WINDOWS_READER], {
    windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
  });
  /** @type {Array<(sizes: Map<number, number>) => void>} */
  const pending = [];
  /** @type {Array<{ids: number[], resolve: (sizes: Map<number, number>) => void}>} */
  const gathering = [];
  /** @type {NodeJS.Timeout | undefined} */
  let batchTimer;
  const stop = (failed = false) => {
    if (windowsReader !== reader) return;
    windowsReader = undefined;
    clearTimeout(batchTimer);
    child.kill();
    // A blocked or unavailable PowerShell must not cause a launch storm.
    if (failed) retryAfter = Date.now() + 30_000;
    for (const { resolve } of gathering.splice(0)) resolve(new Map());
    for (const done of pending.splice(0)) done(new Map());
  };
  const fail = () => stop(true);
  // CDP replies from sibling browsers arrive a few milliseconds apart. Combine
  // those requests before the OS snapshot, never reuse a previous snapshot.
  const flush = () => {
    const batch = gathering.splice(0);
    if (!batch.length) return;
    const pids = new Set(batch.flatMap(r => r.ids));
    const deadline = setTimeout(fail, 5000);
    pending.push((sizes) => {
      clearTimeout(deadline);
      for (const { ids, resolve } of batch) {
        const own = new Map();
        for (const id of ids) {
          const size = sizes.get(id);
          if (size !== undefined) own.set(id, size);
        }
        resolve(own);
      }
    });
    child.stdin.write([...pids].join(' ') + '\n');
  };
  const reader = {
    stop,
    /** @param {number[]} ids @returns {Promise<Map<number, number>>} */
    read(ids) {
      return new Promise((resolve) => {
        gathering.push({ ids, resolve });
        if (gathering.length > 1) return;
        if (windowsBrowsers.size > 1) batchTimer = setTimeout(flush, 10);
        else queueMicrotask(flush);
      });
    },
  };
  child.once('error', fail);
  child.once('close', fail);
  child.stdin.on('error', fail);
  createInterface({ input: child.stdout }).on('error', fail).on('line', (line) => {
    const sizes = new Map();
    for (const m of line.matchAll(/(\d+)=(\d+)/g)) sizes.set(Number(m[1]), Number(m[2]) / 1048576);
    pending.shift()?.(sizes);
    if (!pending.length && !gathering.length && !windowsBrowsers.size) stop();
  });
  return reader;
}

/** The pids of the process whose command line holds `marker` and of every process under it. */
export async function processesOf(/** @type {string} */ marker) {
  if (process.platform === 'win32') return windowsBrowsers.get(marker)?.() ?? [];
  return (await processesUnder(marker)).map((r) => r.pid);
}

/** @param {string} marker @returns {Promise<{ pid: number, ppid: number, command: string }[]>} */
async function processesUnder(marker) {
  const { stdout } = await run('/bin/ps', ['-axo', 'pid=,ppid=,command='], { maxBuffer: 16 * 1024 * 1024 });
  const rows = stdout.split('\n').map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)).filter((m) => m !== null)
    .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), command: m[3] }));
  const root = rows.find((r) => r.command.includes(marker));
  if (!root) return [];
  const found = [root];
  for (let i = 0; i < found.length; i += 1) for (const r of rows) if (r.ppid === found[i].pid) found.push(r);
  return found;
}

const UNIT = /** @type {Record<string, number>} */ ({ B: 1 / 1048576, KB: 1 / 1024, MB: 1, GB: 1024, TB: 1048576 });

let supportsMinimum = true;
/** Each process's footprint in MB, by pid. On macOS the guard can skip the VM maps of processes below its limit.
 * @param {number[]} pids @param {number} [minimumMB] */
export async function footprints(pids, minimumMB = 0) {
  /** @type {Map<number, number>} */
  const out = new Map();
  if (!pids.length) return out;
  if (process.platform === 'win32') {
    const ids = pids.filter((p) => Number.isInteger(p) && p > 0 && p <= 0x7fffffff);
    if (!ids.length || Date.now() < retryAfter) return out;
    return (windowsReader ??= startWindowsReader()).read(ids);
  }
  if (process.platform === 'darwin') {
    const targets = pids.flatMap((p) => ['-p', String(p)]);
    const options = { maxBuffer: 16 * 1024 * 1024 };
    const minimum = Math.floor(minimumMB);
    const filter = supportsMinimum && minimum > 0;
    const { stdout } = await run('/usr/bin/footprint', filter ? ['--minFootprint', String(minimum), '-f', 'bytes', ...targets] : targets, options).catch(async (e) => {
      if (filter && /unknown option|unrecognized option|illegal option|usage: footprint/i.test(String(e.stderr))) {
        supportsMinimum = false;
        return run('/usr/bin/footprint', targets, options).catch((err) => ({ stdout: String(err.stdout ?? '') }));
      }
      // With no process above the threshold footprint exits 66 and has no rows.
      return { stdout: String(e.stdout ?? '') };
    });
    for (const m of stdout.matchAll(/\[(\d+)\]:.*?Footprint:\s*([\d.]+)\s*(B|KB|MB|GB|TB)/g)) out.set(Number(m[1]), Number(m[2]) * (UNIT[m[3]] ?? 1));
  } else if (process.platform === 'linux') {
    await Promise.all(pids.map(async (p) => {
      const status = await readFile(`/proc/${p}/status`, 'utf8').catch(() => '');
      const kb = status.match(/^VmRSS:\s*(\d+)\s*kB/m);
      if (kb) out.set(p, Number(kb[1]) / 1024);
    }));
  }
  return out;
}

/** Whether this system's footprints are read. */
const READABLE = process.platform === 'darwin' || process.platform === 'linux' || process.platform === 'win32';
/** The footprints relevant to this browser's guard limit. @param {string} marker @param {number} minimumMB */
const readMemory = async (marker, minimumMB) => {
  const pids = await processesOf(marker);
  if (process.platform === 'win32' && !windowsBrowsers.has(marker)) return [];
  return [...(await footprints(pids, minimumMB)).values()];
};

/** The most the graphics process of a browser that takes the place of several may hold, in MB: half the machine's memory,
 * and no more than theirs together. @param {number} windows how many it takes the place of */
export const graphicsMax = (windows) => Math.max(MEMORY_MAX_MB, Math.min(MEMORY_MAX_MB * windows, totalmem() / 1048576 / 2));

/** What the processes of such a browser hold, in MB: the one that draws every window's picture, and the others. One of less
 * than `minimumMB` may be left out. @param {string} marker @param {number} [minimumMB] */
export async function sharedMemory(marker, minimumMB = 0) {
  const rows = await processesUnder(marker), sizes = await footprints(rows.map((r) => r.pid), minimumMB);
  const graphics = rows.find((r) => r.command.includes('--type=gpu-process'))?.pid;
  return { graphics: sizes.get(graphics ?? 0) ?? 0, others: [...sizes].filter(([pid]) => pid !== graphics).map(([, mb]) => mb) };
}

/**
 * Watch `browser` (started with `marker` among its arguments) until it disconnects: past `max` MB in one of its
 * processes, they are all ended and `memoryExceeded(browser)` says how much. `read`: how the footprints are read
 * (tests); on a system where they are not, the browser is not watched.
 * @param {import('playwright-core').Browser} browser @param {string} marker
 * @param {{ max?: number, every?: number, read?: (marker: string) => Promise<number[]> }} [opts]
 */
export function guard(browser, marker, { max = MEMORY_MAX_MB, every = WATCH_MS, read } = {}) {
  const windows = !read && process.platform === 'win32';
  if (READABLE) read ??= (name) => readMemory(name, max);
  if (!read) return;
  if (windows) windowsBrowsers.set(marker, windowsProcessReader(browser));
  let stopped = false;
  /** @type {NodeJS.Timeout | undefined} */
  let timer;
  const stop = () => {
    stopped = true;
    clearTimeout(timer);
    if (windows && windowsBrowsers.delete(marker) && !windowsBrowsers.size) windowsReader?.stop();
  };
  browser.on('disconnected', stop);
  const tick = async () => {
    if (stopped) return;
    try {
      const sizes = await read(marker);
      const most = Math.max(0, ...sizes);
      if (!stopped && most > max) {
        exceeded.set(browser, Math.round(most));
        stop();
        // On Windows leave termination to the owning Playwright instance. A sampled pid can be reused.
        if (process.platform !== 'win32') {
          for (const pid of await processesOf(marker).catch(() => [])) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
        }
        await browser.close().catch(() => {});
        return;
      }
    } catch { /* not read this time */ }
    if (!stopped) { timer = setTimeout(tick, every); timer.unref?.(); }
  };
  // Avoid starting PowerShell for transient feature checks and thumbnails.
  timer = setTimeout(tick, windows && !windowsReader ? 2 * every : every);
  timer.unref?.();
}
