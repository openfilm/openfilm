/**
 * The connectors on this computer (internal/plugin-spec.md §16.4): an app's own MCP server, a program run here over
 * stdio (Blender's, DaVinci Resolve's), behind the same door as a remote one (connectors.mjs), so an agent's
 * `openfilm <connector> <tool>` (openfilm/src/connector-cli.mjs) reaches either the same way.
 *
 * `findApp`: where the app is and whether it serves (its version, the programs its server runs on), from what its
 * plugin says (openfilm/src/local-connector.mjs), and the program's command as it will run: its own, or the npm
 * package its command names, put in by OpenFilm and run on the app's own Node (npm-package.mjs). `setUp`: what Connect
 * runs once (an add-on put in). `createPrograms`: each program started when an agent first uses it, kept while it is used,
 * stopped after `idleMs` with no call and when the app quits, started again if it ended. Nothing here runs before the
 * person connects.
 */
import { execFile, spawn } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, posix, win32 } from 'node:path';
import { McpClient, StdioTransport } from '@earendil-works/pi-mcp';
import { findExecutable } from './agent-installation.mjs';
import { packageIn, programIn } from './npm-package.mjs';

/** how long a program is kept with no call */
export const IDLE_MS = 5 * 60_000;
/** how long what Connect runs may take (an add-on fetched over the network) */
const SETUP_MS = 3 * 60_000;
/** how long a program has to start and say its tools (uv fetches its server's packages the first time) */
const START_MS = 2 * 60_000;
/** how long a version is waited for */
const VERSION_MS = 20_000;

/**
 * @typedef {import('openfilm/connectors').Local} Local
 * @typedef {{ command: string, args: string[], env: Record<string, string>, cwd?: string }} Run   a program as it runs
 * @typedef {{ ok: true, app: string | null, version?: string, run: Run }
 *   | { ok: false, error: string, download?: string, need?: string, unfetched?: true, app?: string | null, version?: string }} Found   `need`:
 *   the program it needs that is not there; `unfetched`: its own program, an npm package, is not here yet, or another
 *   version of it is (the app itself found, `app`)
 * @typedef {{ packages?: string, node?: { command: string, env: Record<string, string> } }} Ours   where the npm packages the
 *   app fetched are, and the Node they run on (the app's own: node-runtime.mjs)
 */

/** Folders a program the person put in may be in that a GUI app's PATH has not (uv's, Homebrew's, Cargo's). */
const moreDirs = (home, platform) => (platform === 'win32'
  ? [join(home, '.local', 'bin'), join(home, '.cargo', 'bin')]
  : [join(home, '.local', 'bin'), join(home, '.cargo', 'bin'), '/opt/homebrew/bin', '/usr/local/bin']);

/** `5.2.2` from what a program printed, as numbers. @param {string} text */
const versionIn = (text) => text.match(/(\d+)\.(\d+)(?:\.(\d+))?/)?.slice(1).map((n) => Number(n ?? 0)) ?? null;
/** a version against another, as numbers. @param {number[]} a @param {number[]} b */
const compare = (a, b) => { for (let i = 0; i < 3; i++) { const d = (a[i] ?? 0) - (b[i] ?? 0); if (d) return d; } return 0; };
/** whether a file is there and a file. @param {string} path */
const isFile = (path) => { try { return statSync(path).isFile(); } catch { return false; } };

/** The desktop file picker can return an app bundle on macOS. Keep its path literal, even with glob characters.
 * @param {string} path @param {string} platform */
export function blenderExecutable(path, platform) {
  const paths = platform === 'win32' ? win32 : posix;
  if (!paths.isAbsolute(path) || path.includes('\0')) return null;
  if (platform === 'darwin' && /\.app$/i.test(path)) return paths.join(path, 'Contents', 'MacOS', 'Blender');
  const name = paths.basename(path);
  return (platform === 'win32' ? name.toLowerCase() === 'blender.exe' : /^blender$/i.test(name)) ? path : null;
}

/**
 * The paths a place names: `~` the person's home, `${NAME}` the system's variable (`${ProgramFiles}`), a `*` in a
 * segment any folder there, the highest version first. A bare name is a program on the PATH.
 * @param {string} place @param {{ env: Record<string, string | undefined>, home: string, platform: string }} o
 */
export function placesOf(place, { env, home, platform }) {
  if (!/[\\/]/.test(place)) {
    const found = findExecutable(place, moreDirs(home, platform), env, { win: platform === 'win32' });
    return found ? [found] : [];
  }
  const value = (name) => Object.entries(env).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1];
  let path = place.replace(/^~(?=[\\/]|$)/, home).replace(/\$\{([A-Za-z_][A-Za-z0-9_() ]*)\}/g, (_, name) => value(name) ?? `\0`);
  if (path.includes('\0')) return [];
  if (platform === 'win32') path = path.replaceAll('/', '\\');
  const parts = path.split(/[\\/]/);
  /** @type {string[]} */
  let found = [parts[0] === '' ? (platform === 'win32' ? '\\' : '/') : parts[0]];
  for (const part of parts.slice(1)) {
    if (!part) continue;
    if (!part.includes('*')) { found = found.map((dir) => join(dir, part)); continue; }
    const like = new RegExp(`^${part.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, platform === 'win32' ? 'i' : '');
    found = found.flatMap((dir) => {
      let names = [];
      try { names = readdirSync(dir); } catch { return []; }
      return names.filter((n) => like.test(n)).sort((a, b) => compare(versionIn(b) ?? [], versionIn(a) ?? [])).map((n) => join(dir, n));
    });
  }
  return found.filter(isFile);
}

/** The apps of a bundle id wherever they were put (macOS Spotlight). @param {string} id @returns {Promise<string[]>} */
const bundlesOf = (id) => new Promise((done) => {
  execFile('/usr/bin/mdfind', [`kMDItemCFBundleIdentifier == '${id.replace(/'/g, '')}'`], { timeout: 5_000 }, (error, stdout) => {
    done(error ? [] : String(stdout).split('\n').map((l) => l.trim()).filter((l) => l.endsWith('.app')));
  });
});

/**
 * What a program prints when asked its version: as numbers, and as it said it (`5.2`).
 * @param {string} file @param {string[]} args @param {Record<string, string>} env @returns {Promise<{ v: number[], said: string } | null>}
 */
const versionOf = (file, args, env) => new Promise((done) => {
  execFile(file, args, { timeout: VERSION_MS, env, windowsHide: true, maxBuffer: 1 << 20 }, (_, stdout, stderr) => {
    const text = `${stdout ?? ''}\n${stderr ?? ''}`;
    const v = versionIn(text);
    done(v ? { v, said: text.match(/\d+\.\d+(?:\.\d+)?/)?.[0] ?? v.join('.') } : null);
  });
});

/**
 * The version an app's bundle says it is (macOS): for an app that would open if it were run to ask it.
 * @param {string} file its program, in its bundle @returns {Promise<{ v: number[], said: string } | null>}
 */
const bundleVersionOf = (file) => new Promise((done) => {
  const [bundle] = file.match(/^.*?\.app(?=\/)/) ?? [];
  if (!bundle) { done(null); return; }
  execFile('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', join(bundle, 'Contents', 'Info.plist')], { timeout: 5_000 }, (error, stdout) => {
    const v = error ? null : versionIn(String(stdout));
    done(v ? { v, said: String(stdout).match(/\d+\.\d+(?:\.\d+)?/)?.[0] ?? v.join('.') } : null);
  });
});

/**
 * Where a local connector's app is, whether it serves, and its program's command as it will run: what Connect checks
 * before anything is put in, and what a program is started with when the one kept no longer is there.
 * @param {Local} local @param {{ env: Record<string, string>, home?: string, platform?: string, selected?: string, bundles?: (id: string) => Promise<string[]> } & Ours} o
 * @returns {Promise<Found>}
 */
export async function findApp(local, { env, home = homedir(), platform = process.platform, selected, bundles = bundlesOf, ...ours }) {
  const where = { env, home, platform };
  const places = local.find[/** @type {'darwin' | 'win32' | 'linux'} */ (platform)] ?? [];
  const looked = selected !== undefined || places.length > 0 || (platform === 'darwin' && Boolean(local.bundle));
  /** @type {string | null} */
  let app = null;
  let version;
  if (looked) {
    const candidates = selected !== undefined ? [selected].filter(isFile) : [...new Set([
      ...places.flatMap((p) => placesOf(p, where)),
      ...(platform === 'darwin' && local.bundle ? (await bundles(local.bundle.id)).map((a) => join(a, local.bundle?.program ?? '')).filter(isFile) : []),
    ])];
    const missing = { ok: /** @type {const} */ (false), error: `${local.app} is not on this computer.`, ...(local.download ? { download: local.download } : {}) };
    if (!candidates.length) return missing;
    if (local.version) {
      const least = local.version.min.split('.').map(Number);
      const asked = local.version.args.length > 0;
      let best = null;
      let highest = null;
      for (const file of candidates) {
        const found = asked ? await versionOf(file, local.version.args, env) : await bundleVersionOf(file);
        if (found && (!highest || compare(found.v, highest.v) > 0)) highest = found;
        if (found && compare(found.v, least) >= 0 && (!best || compare(found.v, best.v) > 0)) best = { file, ...found };
      }
      /* one not asked, with nothing said of its version (no bundle: Windows), is taken: its own server says what it lacks */
      if (!best && !highest && !asked) best = { file: candidates[0], said: undefined };
      if (!best) {
        return { ok: false, error: highest
          ? `${local.app} ${local.version.min} or later is needed; this computer has ${highest.said}.`
          : `${local.app} did not say its version, so OpenFilm cannot tell whether it is ${local.version.min} or later.`,
        ...(local.download ? { download: local.download } : {}) };
      }
      app = best.file;
      version = best.said;
    } else app = candidates[0];
  }
  const run = runOf(local, app, { env, home, platform, ...ours });
  return run.ok ? { ok: true, app, ...(version ? { version } : {}), run: run.run } : { ...run, ...(run.need || run.unfetched ? { app, ...(version ? { version } : {}) } : {}) };
}

/**
 * A local connector's program as it runs with its app at `app` (found by findApp, kept since): its command found, the
 * programs it needs found, its words and variables with `${APP}` filled. No version asked: quick, for each start. One
 * whose command runs an npm package the app fetches itself is that package's program, on the app's own Node.
 * @param {Local} local @param {string | null} app @param {{ env: Record<string, string>, home?: string, platform?: string } & Ours} o
 * @returns {{ ok: true, run: Run } | { ok: false, error: string, download?: string, need?: string, unfetched?: true }}
 */
export function runOf(local, app, { env, home = homedir(), platform = process.platform, packages, node }) {
  /** @type {Record<string, string>} */
  const found = {};
  for (const need of local.needs ?? []) {
    const file = findExecutable(need.command, moreDirs(home, platform), env, { win: platform === 'win32' });
    if (!file) return { ok: false, error: `${local.app} here works through ${need.name}, which is not on this computer.`, ...(need.download ? { download: need.download } : {}), need: need.command };
    found[need.command] = file;
  }
  const fill = (/** @type {string} */ s) => (app ? s.replaceAll('${APP}', app) : s);
  const its = packages && node ? local.package : undefined;
  const folder = its ? packageIn(packages, its) : null;
  if (its && !folder) return { ok: false, error: `${local.app}'s program (${its.name} ${its.version}) is not on this computer yet.`, unfetched: true };
  const named = its ? node.command : fill(local.server.command);
  if (named.includes('${APP}')) return { ok: false, error: `${local.app} is not on this computer.`, ...(local.download ? { download: local.download } : {}) };
  const command = isAbsolute(named) ? (isFile(named) ? named : null)
    : found[named] ?? findExecutable(named, moreDirs(home, platform), env, { win: platform === 'win32' });
  if (!command) return { ok: false, error: `${local.app}'s program (${named}) is not on this computer.`, ...(local.download ? { download: local.download } : {}) };
  /* its program finds what it needs (uv its Python) on the PATH, the folders it was found in first */
  const pathKey = Object.keys(env).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
  const dirs = [...new Set([dirname(command), ...Object.values(found).map((f) => dirname(f))])];
  const runEnv = { ...env, [pathKey]: [...dirs, env[pathKey] ?? ''].filter(Boolean).join(platform === 'win32' ? ';' : ':'),
    ...Object.fromEntries(Object.entries(local.server.env ?? {}).map(([k, v]) => [k, fill(v)])), ...(its ? node.env : {}) };
  const args = its && folder ? [programIn(folder, its), ...its.args.map(fill)] : (local.server.args ?? []).map(fill);
  return { ok: true, run: { command, args, env: runEnv, ...(local.server.cwd ? { cwd: fill(local.server.cwd) } : {}) } };
}

/**
 * What Connect runs once, in turn (an add-on put in): each its command and words, `${APP}` the app found. A step that
 * fails says why: its own line `OPENFILM-SETUP failed: …` if it printed one, else the last of what it printed.
 * @param {Local} local @param {string | null} app @param {{ env: Record<string, string>, signal?: AbortSignal, timeoutMs?: number, log?: (line: string) => void }} o
 * @returns {Promise<{ ok: true } | { ok: false, error: string }>}
 */
export async function setUp(local, app, { env, signal, timeoutMs = SETUP_MS, log = () => {} }) {
  for (const step of local.setup ?? []) {
    const [command, ...args] = step.map((w) => (app ? w.replaceAll('${APP}', app) : w));
    if (!command || command.includes('${APP}')) return { ok: false, error: `${local.app}'s setup names the app, which was not found.` };
    const said = await runStep(command, args, { env, signal, timeoutMs });
    if (signal?.aborted) return { ok: false, error: 'cancelled' };
    const lines = said.out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    for (const line of lines.filter((l) => l.startsWith('OPENFILM-SETUP'))) log(`${local.app}: ${line}`);
    const failed = lines.findLast((l) => l.startsWith('OPENFILM-SETUP failed:'));
    if (said.code !== 0 || failed) {
      return { ok: false, error: failed ? failed.slice('OPENFILM-SETUP failed:'.length).trim() : `${local.app} could not be made ready: ${lines.slice(-3).join(' ').slice(-400) || `it stopped (${said.code})`}` };
    }
  }
  return { ok: true };
}

/**
 * One step run to its end, what it printed kept (its last 8,000 characters); stopped when it takes longer than
 * `timeoutMs` (it then says so) or when `signal` aborts.
 * @param {string} command @param {string[]} args @param {{ env: Record<string, string>, signal?: AbortSignal, timeoutMs: number }} o
 * @returns {Promise<{ code: number | null, out: string }>}
 */
function runStep(command, args, { env, signal, timeoutMs }) {
  return new Promise((done) => {
    let out = '';
    const keep = (/** @type {unknown} */ chunk) => { out = (out + String(chunk)).slice(-8_000); };
    const child = spawn(command, args, { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => { child.kill('SIGKILL'); keep('\nOPENFILM-SETUP failed: it took too long.'); }, timeoutMs);
    const stop = () => { child.kill('SIGKILL'); };
    signal?.addEventListener('abort', stop, { once: true });
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    child.on('error', (e) => { clearTimeout(timer); done({ code: -1, out: `${out}\n${e.message}` }); });
    child.on('close', (code) => { clearTimeout(timer); signal?.removeEventListener('abort', stop); done({ code, out }); });
  });
}

/**
 * A program a local connector needs put on this computer by its maker's own installer (`install` for this system: uv's
 * from astral.sh, for one), on Connect after the person's yes. It goes where the installer puts it (uv: ~/.local/bin,
 * which runOf looks in), the person's shell files untouched where the installer allows it (the entry says how).
 * @param {Local} local @param {string} command the need's command
 * @param {{ env: Record<string, string>, platform?: string, signal?: AbortSignal, timeoutMs?: number, log?: (line: string) => void }} o
 * @returns {Promise<{ ok: true } | { ok: false, error: string, download?: string }>}
 */
export async function installNeed(local, command, { env, platform = process.platform, signal, timeoutMs = SETUP_MS, log = () => {} }) {
  const need = local.needs?.find((n) => n.command === command);
  const step = need?.install?.[/** @type {'darwin' | 'win32' | 'linux'} */ (platform)];
  if (!need || !step?.length) return { ok: false, error: `${local.app} here works through ${need?.name ?? command}, which is not on this computer.`, ...(need?.download ? { download: need.download } : {}) };
  log(`${local.app}: installing ${need.name}`);
  const said = await runStep(step[0], step.slice(1), { env, signal, timeoutMs });
  if (signal?.aborted) return { ok: false, error: 'cancelled' };
  if (said.code === 0) return { ok: true };
  const lines = said.out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return { ok: false, error: `${need.name} could not be installed: ${lines.slice(-3).join(' ').slice(-400) || `it stopped (${said.code})`}`, ...(need.download ? { download: need.download } : {}) };
}

/**
 * The programs running, each by its connector's id: started when first asked for, stopped after `idleMs` with no call
 * (never during one), and when closed. One that ended on its own is started again when next asked for. `onStart`:
 * what a program offers, each time one starts (its tools may differ from the last time's).
 * @param {{ idleMs?: number, log?: (line: string) => void,
 *   onStart?: (id: string, offered: { tools: any[], server?: { name?: string, title?: string, version?: string }, instructions?: string }) => void }} [o]
 */
export function createPrograms({ idleMs = IDLE_MS, log = () => {}, onStart } = {}) {
  /** @type {Map<string, { key: string, ready: Promise<{ client: McpClient, tools: any[] }>, timer?: NodeJS.Timeout, calls: number, transport: StdioTransport }>} */
  const running = new Map();
  const idle = (id) => {
    const p = running.get(id);
    if (!p || p.calls) return;
    clearTimeout(p.timer);
    p.timer = setTimeout(() => { log(`connector ${id}: idle, stopped`); void stop(id); }, idleMs);
    p.timer.unref?.();
  };
  async function stop(id) {
    const p = running.get(id);
    if (!p) return;
    running.delete(id);
    clearTimeout(p.timer);
    await p.ready.then(({ client }) => client.close(), () => {}).catch(() => {});
    await p.transport.close().catch(() => {});
  }
  /**
   * A program's client, started if it is not: `run` the command as it runs (findApp). Started again when its command
   * changed (the app moved, the entry's program changed).
   * @param {string} id @param {Run} run
   */
  function start(id, run) {
    const key = JSON.stringify([run.command, run.args, run.cwd]);
    const had = running.get(id);
    if (had && had.key === key) return had;
    if (had) void stop(id);
    let stderr = '';
    const transport = new StdioTransport({ command: run.command, args: run.args, env: run.env, inheritEnv: false, ...(run.cwd ? { cwd: run.cwd } : {}),
      stderr: 'pipe', onStderr: (chunk) => { stderr = (stderr + chunk).slice(-4_000); } });
    const client = new McpClient({ name: 'OpenFilm', version: '1', requestTimeoutMs: START_MS });
    const t0 = performance.now();
    const ready = (async () => {
      try {
        await client.connect(transport);
        const tools = await client.listTools({ timeoutMs: START_MS });
        log(`connector ${id}: started in ${Math.round(performance.now() - t0)} ms, ${tools.length} tools`);
        try { onStart?.(id, { tools, server: client.serverInfo, instructions: client.instructions }); } catch { /* a listener's own trouble */ }
        return { client, tools };
      } catch (e) {
        const last = stderr.trim().split(/\r?\n/).slice(-3).join(' ').slice(-400);
        throw new Error(`its program did not start (${e instanceof Error ? e.message : e})${last ? `: ${last}` : ''}`);
      }
    })();
    const record = { key, ready, calls: 0, transport };
    running.set(id, record);
    /* one that ended (the person quit it, it failed) is started again when next asked for */
    client.onClose(() => { if (running.get(id) === record) { running.delete(id); clearTimeout(record.timer); log(`connector ${id}: its program ended`); } });
    ready.then(() => idle(id), () => { if (running.get(id) === record) running.delete(id); void transport.close().catch(() => {}); });
    return record;
  }
  return {
    /** Its program started (if it is not) and what it offers: its client, its tools as it lists them. @param {string} id @param {Run} run */
    async ready(id, run) { return start(id, run).ready; },
    /**
     * One tool called in a program, started if it is not; kept from stopping while the call lasts.
     * @param {string} id @param {Run} run @param {string} name @param {Record<string, unknown>} args @param {number} timeoutMs
     */
    async call(id, run, name, args, timeoutMs) {
      const record = start(id, run);
      record.calls += 1;
      clearTimeout(record.timer);
      try {
        const { client } = await record.ready;
        return await client.callTool(name, args, { timeoutMs });
      } finally {
        record.calls -= 1;
        idle(id);
      }
    },
    /** Whether a connector's program is running now. @param {string} id */
    running: (id) => running.has(id),
    stop,
    async close() { await Promise.all([...running.keys()].map((id) => stop(id))); },
  };
}
