// @ts-check
// Extra FFmpeg composition work only. Browser workers and the NVENC session pool
// retain their own limits. A failed measurement never delays a frame.
import { execFile } from 'node:child_process';
import { availableParallelism, cpus, freemem } from 'node:os';
import { join } from 'node:path';

const MiB = 1024 ** 2;

/** Budget the decoder pools for the actual two graphs, including successive cuts.
 * Limit this option to UHD NV12 footage at HD delivery size. An overlay can
 * require its own drawing tab, so let the usual scheduler handle those jobs.
 * @param {import('./compose.mjs').Plan | undefined} plan */
export function nv12Readers(plan) {
  if (!plan || plan.pictures.length) return 0;
  let n = 0;
  for (const { layer } of plan.pieces) {
    if (layer.kind !== 'video' || layer.p010Turn || layer.own.w * layer.own.h > 4096 * 2160) return 0;
    if (layer.nv12) n++;
    else if (layer.own.w * layer.own.h > 1920 * 1080) return 0;
  }
  return n ? plan.pieces.length : 0;
}

/** Weigh a UHD phone composition in the 256 MiB units used by fitsPair.
 * composeMemory includes the full-resolution overlay pictures, stills, P010
 * decoders and filter pools. Unknown transforms must use the regular queue.
 * @param {import('./compose.mjs').Plan | undefined} plan
 * @param {number} bytes */
export function uhdReaders(plan, bytes) {
  if (!plan || !Number.isFinite(bytes) || bytes <= 0) return 0;
  let cameras = 0;
  for (const { layer } of plan.pieces) {
    if (layer.kind !== 'video') continue;
    if (!layer.p010Turn || !(layer.own.w > 0 && layer.own.h > 0) || layer.own.w * layer.own.h > 4096 * 2160) return 0;
    cameras++;
  }
  return cameras ? Math.max(2 * cameras, Math.ceil(bytes / (256 * MiB))) : 0;
}

/** Require a single, unambiguous NVIDIA device and both video engines.
 * Compute and memory activity aren't reported by every driver.
 * @param {string} text */
export function gpuSample(text) {
  const [count, ...fields] = text.trim().split(/,\s*/);
  if (count !== '1' || (fields.length !== 4 && fields.length !== 6)) return;
  if (fields.some((v, i) => !/^\d+$/.test(v) && !(i >= 4 && (v === 'N/A' || v === '[N/A]')))) return;
  const [free, total, encoder, decoder, compute, memory] = fields.map(Number);
  if (!Number.isSafeInteger(total) || !total || free > total || encoder > 100 || decoder > 100 || compute > 100 || memory > 100) return;
  return { free, total, encoder, decoder, ...(Number.isFinite(compute) ? { compute } : {}), ...(Number.isFinite(memory) ? { memory } : {}) };
}

/** @typedef {{ gpu: ReturnType<typeof gpuSample>, available: number, load: number, at?: number, cores?: number }} Sample */

/** Keep space for the desktop, two encoders, and approximately 20 UHD NV12
 * surfaces per input. The free-memory check also applies while one of those
 * graphs is already resident. All sizes reported by nvidia-smi are MiB.
 * @param {number} active @param {number} next @param {Sample} sample @param {boolean} [running] */
export function fitsPair(active, next, { gpu, available, load }, running = false) {
  if (!gpu || !(load >= 0 && load < 0.8) || gpu.encoder >= 80 || gpu.decoder >= 80 ||
      (gpu.compute ?? 0) >= 90 || (gpu.memory ?? 0) >= 85) return false;
  const both = active + next;
  const reserve = both > 20 ? 3072 : 2048;
  return active > 0 && next > 0 && both <= 24
    && available >= (reserve + both * 256) * MiB
    && gpu.total >= reserve + both * 256
    // When launching two together, neither is reflected in the last sample.
    && gpu.free >= reserve - 512 + (running ? Math.max(active, next) : both) * 256;
}

/** Only grow again on machines with room for a third filter pool and ample
 * headroom on *all* engines. Charge in-flight work absent from the GPU sample.
 * @param {number} inputs @param {number} pending @param {Sample} sample */
function fitsThird(inputs, pending, { gpu, available, load, cores }) {
  return !!gpu && (cores ?? 0) >= 20 && load >= 0 && load < 0.55
    && gpu.encoder < 55 && gpu.decoder < 55 && (gpu.compute ?? 100) < 65 && (gpu.memory ?? 100) < 55
    && inputs <= 30 && available >= (4096 + inputs * 256) * MiB
    && gpu.total >= 3072 + inputs * 256 && gpu.free >= 2560 + pending * 256;
}

function cpuTime() {
  let idle = 0, total = 0;
  for (const { times } of cpus()) {
    idle += times.idle;
    total += times.idle + times.irq + times.nice + times.sys + times.user;
  }
  return { idle, total };
}

/** Overlapping consumers share a single stream of bounded, one-shot reads.
 * Nothing waits on the utility. Its start time is a conservative sample time
 * when deciding which decoders were already resident. */
function gpuPolling() {
  /** @type {ReturnType<typeof gpuSample>} */
  let gpu;
  let at = -Infinity, closed = false, failures = 0;
  /** @type {import('node:child_process').ChildProcess | undefined} */
  let child;
  /** @type {NodeJS.Timeout | undefined} */
  let timer;
  const close = () => {
    closed = true;
    clearTimeout(timer);
    child?.kill();
  };
  const sample = () => {
    if (closed) return;
    const exe = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'nvidia-smi.exe');
    const query = '--query-gpu=count,memory.free,memory.total,utilization.encoder,utilization.decoder,utilization.gpu,utilization.memory';
    const started = performance.now();
    try {
      child = execFile(exe, [query, '--format=csv,noheader,nounits'], { windowsHide: true, timeout: 1200, maxBuffer: 4096 }, (error, stdout) => {
        child = undefined;
        if (closed) return;
        gpu = error ? undefined : gpuSample(stdout);
        // One retry for a transient timeout after a working probe. A missing
        // utility or unsupported driver costs only the initial attempt.
        if (gpu) { at = started; failures = 0; }
        else if (at === -Infinity || !error || ++failures > 1) return;
        timer = setTimeout(sample, 2000);
        timer.unref();
      });
    } catch { gpu = undefined; }
  };
  sample();
  return { subscribers: 0, close, read: () => ({ gpu: performance.now() - at < 3500 ? gpu : undefined, at }) };
}

/** @type {ReturnType<typeof gpuPolling> | undefined} */
let monitor;

/** @param {AbortSignal} signal */
export function watchReadBudget(signal) {
  const cores = availableParallelism();
  let previous = cpuTime();
  let last = performance.now(), load = 1;
  let closed = signal.aborted;
  const close = () => {
    if (closed) return;
    closed = true;
    signal.removeEventListener('abort', close);
    if (monitor && --monitor.subscribers === 0) {
      monitor.close();
      monitor = undefined;
    }
  };
  if (!closed) {
    (monitor ??= gpuPolling()).subscribers++;
    signal.addEventListener('abort', close, { once: true });
  }
  return {
    close,
    read() {
      const time = performance.now();
      // Use wall time. A many-core CPU can report hundreds of milliseconds of
      // CPU time across two near-simultaneous completions.
      if (time - last >= 200) {
        const now = cpuTime();
        const elapsed = now.total - previous.total, idle = now.idle - previous.idle;
        load = elapsed > 0 && idle >= 0 && idle <= elapsed ? 1 - idle / elapsed : 1;
        previous = now;
        last = time;
      }
      const sample = !closed && monitor ? monitor.read() : { gpu: undefined, at: -Infinity };
      return { ...sample, available: freemem(), load, cores };
    },
  };
}

/** One lane always makes progress. Admit a second only after actual CUDA
 * output and a third only after sampling two lanes working together.
 * Drain under pressure by not refilling at the next chunk boundary.
 * The caller tracks the individual encodes for abort and cleanup on failure.
 * @template T
 * @param {T[]} queue @param {(chunk: T) => Promise<void>} run
 * @param {(chunk: T) => number} cost @param {() => boolean} proven
 * @param {AbortSignal} signal @param {{ read: () => Sample, close: () => void }} [budget]
 * @param {number} [maxLanes] */
export async function runReadPairs(queue, run, cost, proven, signal, budget, maxLanes = 3) {
  /** @type {Map<symbol, { readers: number, started: number, done: Promise<symbol> }>} */
  const active = new Map();
  let overlaps = 0, twoSince = Infinity;
  if (queue.length >= 2 && maxLanes >= 2 && !signal.aborted) budget ??= watchReadBudget(signal);
  const start = () => {
    const chunk = /** @type {T} */ (queue.shift());
    const id = Symbol();
    if (active.size) overlaps++;
    active.set(id, { readers: cost(chunk), started: performance.now(), done: run(chunk).then(() => id) });
  };
  try {
    while (active.size || (queue.length && !signal.aborted)) {
      if (!active.size) start();
      if (budget && active.size < maxLanes && queue.length && !signal.aborted && proven()) {
        const sample = budget.read();
        const at = sample.at ?? -Infinity;
        const [first] = active.values();
        if (active.size === 1 && fitsPair(first.readers, cost(queue[0]), sample, at >= first.started + 500)) start();
        if (active.size === 2 && maxLanes >= 3 && queue.length && !signal.aborted && at >= twoSince + 500) {
          const [a, b] = active.values();
          const next = cost(queue[0]);
          // A just-refilled lane cannot have been reflected in the last poll.
          const pending = next + (at < a.started + 500 ? a.readers : 0) + (at < b.started + 500 ? b.readers : 0);
          if (next > 0 && fitsThird(a.readers + b.readers + next, pending, sample)) start();
        }
      }
      if (active.size < 2) twoSince = Infinity;
      else if (twoSince === Infinity) twoSince = performance.now();
      active.delete(await Promise.race([...active.values()].map(x => x.done)));
    }
    return overlaps;
  } finally { budget?.close(); }
}
