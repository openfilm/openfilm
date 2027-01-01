// @ts-check
import { execFile } from 'node:child_process';
import { windowsAlternateDecoding } from 'openfilm/kernel/encoders';
import { windowsStorage } from 'openfilm/kernel/media-tools';
import { watchReadBudget } from './windows-readers.mjs';
import { clipSpan, kindOf, readFilmFile } from './film-doc.mjs';

const GiB = 2 ** 30;
/** @typedef {ReturnType<ReturnType<typeof watchReadBudget>['read']>} Load */
/** @typedef {import('./compose.mjs').Plan} Plan */

/** Source files have already been resolved by the film host. Do not stat a
 * share on the render thread, or treat an unmapped drive as fast storage.
 * @param {Iterable<string>} sources @param {typeof windowsStorage} [lookup] */
export function sourceBudget(sources, lookup = windowsStorage) {
  const disks = new Set();
  let slow = false, network = false, fast = true, seen = false;
  for (const file of sources) {
    const { kind, device } = lookup(file);
    seen = true;
    if (kind !== 'ssd') fast = false;
    if (kind === 'network') network = true;
    if (kind === 'hdd') { slow = true; disks.add(device); }
  }
  return { fast: seen && fast, limit: slow ? Math.min(2, disks.size) : network ? 2 : 3 };
}

/** Only admit a fifth browser for a long, all-browser NVENC render. Its GPU
 * process and decoder pools consume dedicated memory as well as system RAM.
 * @param {number} count @param {ReturnType<typeof sourceBudget>} storage
 * @param {Load | undefined} sample @param {number} each */
export function browserLimit(count, storage, sample, each) {
  if (storage.limit < 3) return Math.min(count, 2);
  if (!sample?.gpu) return count;
  const { gpu, load, available, cores } = sample;
  if (gpu.free < 1024 || available < 3 * GiB) return Math.min(count, 2);
  if (gpu.free < 2048 || available < 5 * GiB) return Math.min(count, 3);
  return count === 4 && storage.fast && cores >= 20 && available >= 4 * GiB + 5 * each
    && load >= 0 && load < 0.8 && gpu.total >= 7168 && gpu.free >= 5120
    && (gpu.compute ?? 100) < 70 && gpu.decoder < 75 && (gpu.memory ?? 100) < 75 ? 5 : count;
}

/** Limit concurrent WebCodecs encoders, never the number of AVC segments.
 * Even a four-second export can have two sets of DOM references to capture.
 * A third renderer only helps if it removes a whole round of encoding.
 * @param {number} frames @param {number} fps @param {number} parts
 * @param {Load | undefined} sample @param {{pair?:number,third?:number}} [seconds] */
export function surfaceWorkerLimit(frames, fps, parts, sample, { pair = 4, third = 24 } = {}) {
  if (parts < 2 || frames < Math.round(pair * fps)) return 1;
  const gpu = sample?.gpu;
  if (!gpu) return 2;
  if (gpu.free < 1536 || gpu.encoder >= 80 || gpu.decoder >= 80 ||
      (gpu.compute ?? 0) >= 90 || (gpu.memory ?? 0) >= 85) return 1;
  return frames >= Math.round(third * fps) && Math.ceil(parts / 3) < Math.ceil(parts / 2)
    && gpu.free >= 4096 && gpu.encoder < 50 && gpu.decoder < 50
    && (gpu.compute ?? 100) < 60 && (gpu.memory ?? 100) < 60 ? 3 : 2;
}

/** Defer a recording only if every prospective painter has a complete
 * window of work before first use. Otherwise preparation just shifts
 * the same wait into the busiest part of the render.
 * @param {{a:number,b:number}[]} chunks @param {number} painters
 * @param {number} fps @param {number} firstUse */
export function canOverlapRecording(chunks, painters, fps, firstUse) {
  if (!Number.isSafeInteger(painters) || painters < 1 || chunks.length <= painters ||
      !Number.isFinite(fps) || fps <= 0 || !Number.isFinite(firstUse)) return false;
  return chunks.slice(0, painters).every(c => c.a < c.b && c.b / fps <= firstUse);
}

/** Keep each browser moving forward through the timeline. Distribute long
 * stacks of nested pages across browsers so that a heavy late chunk does
 * not start when the rest are finishing. No cuts, frame numbers or encoder
 * windows change. Incomplete or uniform timelines keep the shared queue.
 * @template {{a:number,b:number}} T
 * @param {T[]} chunks @param {number} workers @param {number} fps
 * @param {string} timeline */
export function pageQueues(chunks, workers, fps, timeline) {
  if (workers < 2 || chunks.length < 2 * workers || chunks.length > 256) return;
  try {
    const tracks = readFilmFile(timeline).doc?.tracks ?? [];
    const spans = tracks.filter(t => !t.hidden).flatMap(t => t.clips.filter(c => !c.disabled && kindOf(c) === 'page')
      .map(c => ({ a: (c.at ?? 0) * fps, b: ((c.at ?? 0) + clipSpan(c, undefined).length) * fps })));
    if (!spans.length || spans.length > 4096) return;
    const work = chunks.map(c => {
      const pages = spans.reduce((sum, p) => sum + Math.max(0, Math.min(c.b, p.b) - Math.max(c.a, p.a)), 0);
      return { c, cost: (c.b - c.a) + pages };
    });
    const density = work.map(w => w.cost / (w.c.b - w.c.a));
    if (!(Math.max(...density) > Math.min(...density) * 1.5)) return;
    const lanes = Array.from({ length: workers }, () => ({ cost: 0, list: /** @type {T[]} */ ([]) }));
    for (const { c, cost } of work.sort((a,b) => b.cost - a.cost)) {
      const lane = lanes.reduce((a,b) => a.cost <= b.cost ? a : b);
      lane.list.push(c);
      lane.cost += cost;
    }
    return lanes.map(l => l.list.sort((a,b) => a.a - b.a)).sort((a,b) => a[0].a - b[0].a);
  } catch { return; }
}

/** Leave active encoders alone. Only pause admission to the next chunk under
 * pressure. Always let one worker run, even if GPU statistics disappear.
 * @param {number} workers @param {AbortSignal} signal
 * @param {{read:()=>Load,close:()=>void}} [budget] @param {boolean} [surface] */
export function drawingGate(workers, signal, budget = watchReadBudget(signal), surface = false) {
  let active = 0, waits = 0;
  /** @type {(() => void)[]} */
  const pending = [];
  const started = performance.now();
  // On cancellation no queued tab should depend on a hung renderer releasing
  // its lease. Each caller checks the signal before touching the page.
  const wake = () => {
    active += pending.length;
    for (const next of pending.splice(0)) next();
  };
  signal.addEventListener('abort', wake, { once: true });
  const pump = () => {
    if (!pending.length) return;
    if (signal.aborted) { wake(); return; }
    const { available, gpu, load } = budget.read();
    // During a render the sample includes our own work. Only drain a lane
    // at saturation, and let the next completion recheck the live sample.
    const saturated = surface && gpu && Math.max(gpu.encoder, gpu.decoder, gpu.memory ?? 0) >= 96;
    const limit = available < 1.5 * GiB || (gpu && gpu.free < 384) ? 1
      : available < 2.5 * GiB || (gpu && gpu.free < 768) ? 2
      : saturated || (load >= 0.94 && performance.now() - started >= 250) || (gpu && (gpu.compute ?? 0) >= 96) ? workers - 1 : workers;
    while (pending.length && active < Math.max(1, limit)) { active++; pending.shift()?.(); }
  };
  return {
    async take() {
      await new Promise(resolve => {
        pending.push(() => resolve(undefined));
        pump();
        if (pending.length) waits++;
      });
    },
    release() { active--; pump(); },
    /** @param {number} count Live workers after a departure or a new admission. */
    resize(count) { workers = count; pump(); },
    close() { signal.removeEventListener('abort', wake); budget.close(); return waits; },
  };
}

/** Confirm the alternate device really returns the same 10-bit pictures, using
 * the source's own HEVC stream. Three hashes are small even for UHD footage.
 * @param {string} file @param {string[]} device @param {AbortSignal} signal */
function main10(file, device, signal) {
  return new Promise(resolve => {
    const read = device.length ? [...device, '-hwaccel_output_format', 'd3d11'] : [];
    const vf = device.length ? 'hwdownload,format=p010le,format=yuv420p10le' : 'format=yuv420p10le';
    execFile('ffmpeg', ['-v', 'error', '-nostdin', '-xerror', '-threads:v', '2', ...read,
      '-noautorotate', '-i', file, '-map', '0:v:0', '-vf', vf, '-frames:v', '3', '-fps_mode', 'passthrough',
      '-threads:v', '1', '-f', 'framehash', '-hash', 'sha256', '-'],
    { signal, windowsHide: true, timeout: 2500, maxBuffer: 16384 }, (error, stdout) => {
      const frames = !error && stdout.match(/^0,.*[0-9a-f]{64}\r?$/gm);
      resolve(frames && frames.length === 3 ? frames.join('\n') : '');
    });
  });
}

/** @param {string} file @param {AbortSignal} signal */
export async function verifiedMain10(file, signal) {
  const alt = await windowsAlternateDecoding(signal);
  if (!alt.length || signal.aborted) return [];
  const [reference, decoded] = await Promise.all([main10(file, [], signal), main10(file, alt, signal)]);
  return reference && reference === decoded ? alt : [];
}

/** The same display raster and coded axes as the calibrated P010 path.
 * A mix of decoder surface sizes cannot share this validation.
 * @param {Iterable<Plan>} plans */
export function phoneSample(plans) {
  let file, width, height, swapped;
  for (const plan of plans) {
    let videos = 0;
    for (const { layer } of plan.pieces) {
      if (layer.kind !== 'video') continue;
      if (!layer.file || !layer.p010Turn || ++videos > 4 || layer.own.w * layer.own.h > 4096 * 2160) return;
      const quarter = layer.p010Turn === 'clock' || layer.p010Turn === 'cclock';
      if (!file) { file = layer.file; width = layer.own.w; height = layer.own.h; swapped = quarter; }
      if (width !== layer.own.w || height !== layer.own.h || swapped !== quarter) return;
    }
  }
  return file;
}

/** A live limit, applied only between graphs. The first two lanes already
 * passed phoneWorkers. Leave space for the original two decoder pools, one
 * extra small graph and the desktop. Missing metrics never grant a third.
 * @param {Load} sample @param {boolean} fast */
export function phoneLimit({ gpu, load, available, cores }, fast) {
  if (available < 3 * GiB || (gpu && (gpu.free < 768 || gpu.encoder >= 96))) return 1;
  if (fast && gpu && cores >= 20 && available >= 8 * GiB && load >= 0 && load < 0.68
    && gpu.total >= 7168 && gpu.free >= 3584 && gpu.decoder < 58 && gpu.encoder < 65
    && (gpu.compute ?? 100) < 75 && (gpu.memory ?? 100) < 70) return 3;
  return 2;
}

/** Utilisation includes other applications. Compare time per delivered frame
 * over recent successful graphs, excluding cache hits, startup probes and
 * refusals. Two established lanes each need half the requested frame rate.
 * A slower second adapter stops receiving work for the rest of this export.
 * @param {number} fps */
export function phoneFeedback(fps) {
  /** @type {{frames:number, elapsed:number}[]} */
  const primary = [];
  let alternateSlower = false;
  const cost = () => primary.reduce((s,x) => s + x.elapsed, 0) / primary.reduce((s,x) => s + x.frames, 0);
  return {
    /** @param {number} frames @param {number} elapsed @param {boolean} other */
    record(frames, elapsed, other) {
      if (!(frames > 0 && elapsed > 0)) return;
      if (other) {
        if (primary.length && elapsed / frames > 1.1 * cost()) alternateSlower = true;
      } else {
        primary.push({ frames, elapsed });
        if (primary.length > 4) primary.shift();
      }
    },
    read() {
      return { warm: primary.length === 4, behind: primary.length === 4 && cost() * fps > 2000, alternateSlower };
    },
  };
}

/** Do not wait for the second adapter or for monitoring. Preserve FIFO and
 * the primary path on systems where a probe fails. Track outstanding writes
 * at the caller so cancellation still drains them before a retry.
 * @template T
 * @param {T[]} queue
 * @param {(c:T, device:string[]|undefined) => Promise<void>} run
 * @param {() => { primary:boolean, failed:boolean, warm:boolean, behind:boolean, alternateSlower:boolean }} progress
 * @param {(signal:AbortSignal)=>Promise<string[]>} probe @param {boolean} fast @param {AbortSignal} signal
 * @param {(c:T) => number} weight
 * @param {{read:()=>Load,close:()=>void}} [budget] */
export async function runPhone(queue, run, progress, probe, fast, signal, weight, budget = watchReadBudget(signal)) {
  let peak = 0, throttled = 0, testing = false;
  const stop = new AbortController();
  /** @type {string[]} */
  let alt = [];
  /** @type {Map<symbol,{ done:Promise<symbol>, other:boolean, cost:number }>} */
  const active = new Map();
  try {
    while (active.size || (queue.length && !signal.aborted)) {
      const sample = budget.read(), status = progress();
      // The first sample can still include the calibration tabs' allocations.
      // Let those drain before treating a dip as sustained VRAM pressure.
      const contended = status.primary && !status.failed && !status.alternateSlower && sample.available >= 5 * GiB
        && sample.gpu && ((status.behind && sample.gpu.decoder >= 78) || (status.warm && sample.gpu.free < 1792));
      if (contended && !testing && queue.length >= 3 && !signal.aborted) {
        testing = true;
        probe(AbortSignal.any([signal, stop.signal])).then(options => { alt = options; }, () => {});
      }
      const limit = phoneLimit(sample, fast && status.primary && !status.failed);
      if (active.size && queue.length && limit === 1) throttled++;
      while (queue.length && !signal.aborted && active.size < limit) {
        const id = Symbol();
        const lanes = [...active.values()];
        const cost = weight(queue[0]);
        if (active.size === 2 && (cost < 1 || cost > 2 || cost + lanes[0].cost + lanes[1].cost > 6)) break;
        // Prefer NVDEC when it has room. The extra transfer to shared memory
        // can outweigh the benefit of a second device on short phone cuts.
        if (active.size === 2 && queue.length < 3) break;
        const other = !!(active.size && contended && alt.length && !lanes.some(l => l.other));
        const chunk = /** @type {T} */ (queue.shift());
        active.set(id, { done: run(chunk, other ? alt : undefined).then(() => id), other, cost });
        peak = Math.max(peak, active.size);
      }
      if (active.size) active.delete(await Promise.race([...active.values()].map(l => l.done)));
    }
    return { peak, throttled, testing };
  } finally { stop.abort(); budget.close(); }
}
