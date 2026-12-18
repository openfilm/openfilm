// @ts-check
import { execFile } from 'node:child_process';

/** @typedef {'clock' | 'cclock' | 'reversal' | 'upright'} Turn */
/** @typedef {'scale444' | 'scale' | 'turn' | null} WindowsFilterMode */

const download = 'hwdownload,format=p010le,format=yuv420p10le';

/** @param {Turn} turn */
const rotateCPU = turn => turn === 'upright' ? '' : turn === 'reversal' ? 'hflip,vflip,' : `transpose=${turn},`;

/** A selected P010 picture before crop and color conversion. The caller
 * requests scaling only for a validated 2:1 reduction along both axes.
 * @param {Turn} turn @param {number} w @param {number} h @param {WindowsFilterMode} [mode] */
export function windowsTurnFilter(turn, w, h, mode = null) {
  const fit = `scale=${w}:${h}:flags=bilinear`;
  if (!mode) return `${download},${rotateCPU(turn)}${fit}`;
  const rotate = turn === 'upright' ? '' : `transpose_cuda=${turn},`;
  // A UHD 4:2:0 frame already has one U and V per HD output pixel. Keep
  // those samples intact through the browser's color transform. Reduce Y
  // first so the transpose moves a smaller frame, even at 16-bit 4:4:4.
  if (mode === 'scale444' && w % 2 === 0 && h % 2 === 0) {
    const quarter = turn === 'clock' || turn === 'cclock';
    const size = quarter ? `${h}:${w}` : `${w}:${h}`;
    return `scale_cuda=${size}:interp_algo=bilinear:use_filters=1:format=yuv444p16le,${rotate}hwdownload,format=yuv444p16le`;
  }
  // Force the generic downsampling filter. Keep the fractional results
  // in P016 until the CPU rounds to planar ten-bit, at the same transfer
  // size as P010. Rounding to P010 in the device kernel truncates them.
  if (mode === 'scale' && w % 2 === 0 && h % 2 === 0) {
    return `${rotate}scale_cuda=${w}:${h}:interp_algo=bilinear:use_filters=1:format=p016le,hwdownload,format=p016le,format=yuv420p10le`;
  }
  return `${rotate}${download},${fit}`;
}

/** Compare each orientation with its CPU reference at the same YUV depth.
 * One process and one upload for the full test. Older drivers and FFmpeg
 * can still prove the P016 fit or just the transposes.
 * @param {boolean} scale @param {Turn[]} turns @param {boolean} full */
function calibration(scale, turns, full) {
  /** @type {NonNullable<WindowsFilterMode>[]} */
  const modes = ['turn'];
  if (scale) modes.push('scale');
  if (full) modes.push('scale444');
  const ids = modes.flatMap(mode => turns.filter(turn => mode !== 'turn' || turn !== 'upright').map(turn => ({ mode, turn, id: mode + turn })));
  const split = (/** @type {string} */ prefix) => `split=${ids.length}${ids.map(({ id }) => `[${prefix}${id}]`).join('')}`;
  const graph = ['[0:v]split=2[host][upload]', `[host]format=yuv420p10le,${split('a')}`, `[upload]hwupload_cuda,${split('b')}`];
  const maps = [];
  for (const { mode, turn, id } of ids) {
    const quarter = turn === 'clock' || turn === 'cclock';
    const divisor = mode === 'turn' ? 1 : 2;
    const w = (quarter ? 408 : 736) / divisor, h = (quarter ? 736 : 408) / divisor;
    const format = mode === 'scale444' ? ',format=yuv444p16le' : '';
    graph.push(`[a${id}]${rotateCPU(turn)}scale=${w}:${h}:flags=bilinear${format}[ref${id}]`,
      `[b${id}]${windowsTurnFilter(turn, w, h, mode)}[gpu${id}]`,
      `[ref${id}][gpu${id}]psnr@${id}[${id}]`);
    maps.push('-map', `[${id}]`);
  }
  return ['-nostdin', '-hide_banner', '-nostats', '-xerror', '-filter_complex_threads', '2', '-f', 'lavfi', '-i',
    'testsrc2=size=736x408:rate=1:duration=2,format=yuv420p10le,format=p010le',
    '-filter_complex', graph.join(';'), ...maps, '-pix_fmt', 'yuv420p10le', '-f', 'null', '-'];
}

/** Each turn must match every sample. For scaling, 60 dB limits each
 * test frame to roughly one code value RMS at ten bits. Also check each
 * chroma plane so an accurate luma cannot hide a broken color channel.
 * @param {string} stderr @param {boolean} scale @param {Turn[]} turns @returns {WindowsFilterMode} */
function verdict(stderr, scale, turns) {
  const passed = new Set();
  const score = (/** @type {string} */ n) => n === 'inf' ? Infinity : Number(n);
  const rows = /\[psnr@(turn|scale|scale444)(c?clock|reversal|upright) [^\]]+\] PSNR y:(\S+) u:(\S+) v:(\S+) average:\S+ min:(\S+) max:/g;
  for (const [, kind, dir, y, u, v, min] of stderr.matchAll(rows)) {
    const exact = [y, u, v, min].every(n => n === 'inf');
    // 4:4:4 does not resample chroma here. Both channels must match exactly.
    if (kind === 'scale444' && u === 'inf' && v === 'inf' && score(y) >= 75 && score(min) >= 75) passed.add(kind + dir);
    if (exact || (kind === 'scale' && score(min) >= 60 && score(y) >= 75 && Math.min(score(u), score(v)) >= 56)) passed.add(kind + dir);
  }
  if (turns.some(turn => turn !== 'upright' && !passed.has('turn' + turn))) return null;
  if (scale && turns.every(turn => passed.has('scale444' + turn))) return 'scale444';
  if (scale && turns.every(turn => passed.has('scale' + turn))) return 'scale';
  return turns.some(turn => turn !== 'upright') ? 'turn' : null;
}

/** @param {boolean} scale @param {Turn[]} turns @param {AbortSignal} signal @param {boolean} [full] @returns {Promise<WindowsFilterMode>} */
function check(scale, turns, signal, full = scale) {
  return new Promise(resolve => {
    // A clean Windows profile may have to compile the scale kernel once.
    // Overlap this bounded first launch with the film's color charts.
    const proc = execFile('ffmpeg', calibration(scale, turns, full), { signal, windowsHide: true, timeout: scale ? 8000 : 2500, killSignal: 'SIGKILL', maxBuffer: 128 * 1024 },
      (error, _, log) => {
        if (error && full && !error.killed && !signal.aborted && /444|unsupported.*format/i.test(log)) {
          resolve(check(scale, turns, signal, false));
        } else resolve(error ? null : verdict(log, scale, turns));
      });
    if (proc?.pid) {
      const stop = () => { if (proc.exitCode == null && proc.signalCode == null) proc.kill('SIGKILL'); };
      process.once('exit', stop);
      proc.once('close', () => process.off('exit', stop));
    }
  });
}

// One bit per requested orientation and a separate bit for the half-size fit.
// A movie preheated before probing its metadata can cover a later subset.
const directionsMask = { clock: 1, cclock: 2, reversal: 4, upright: 8 };
const SCALE = 16;
/** @type {Map<number, WindowsFilterMode>} */
const verified = new Map();
/** @type {Map<number, { stop: AbortController, result: Promise<WindowsFilterMode>, waiting: number }>} */
const pending = new Map();
let noTurns = false, noScaling = false;

/** A real failure supersedes the synthetic probe. Stale failures from
 * parallel chunks must never re-enable a mode rejected by another chunk.
 * @param {WindowsFilterMode} mode */
export function rejectWindowsFilter(mode) {
  if (mode === 'turn') noTurns = true;
  if (mode === 'scale' || mode === 'scale444') noScaling = true;
}

/** Share a single calibration across chunks. Stop the child if all callers
 * cancel and allow the next render to try again.
 * @param {AbortSignal} [signal] @param {Turn[]} [directions] @param {boolean} [scale] @returns {Promise<WindowsFilterMode>} */
export async function prepareWindowsFilters(signal, directions = ['clock', 'cclock'], scale = true) {
  if (process.platform !== 'win32' || signal?.aborted) return null;
  const turns = [...new Set(directions)].sort();
  const rotates = turns.some(turn => turn !== 'upright');
  if (!turns.length || (!rotates && (!scale || noScaling)) || (rotates && noTurns)) return null;
  const key = turns.reduce((mask, turn) => mask | directionsMask[turn], scale ? SCALE : 0);
  /** @param {WindowsFilterMode} mode @returns {WindowsFilterMode} */
  const enabled = mode => {
    if (!mode || (noTurns && rotates)) return null;
    if (mode !== 'turn' && (!scale || noScaling)) return rotates ? 'turn' : null;
    return mode;
  };
  if (verified.has(key)) return enabled(verified.get(key) ?? null);
  for (const [tested, mode] of verified) {
    if ((tested & key) === key && mode && (mode !== 'turn' || !scale)) return enabled(mode);
  }
  const shared = pending.has(key) ? key : [...pending.keys()].find(test => (test & key) === key) ?? key;
  let probe = pending.get(shared);
  if (!probe) {
    const stop = new AbortController();
    const result = (async () => {
      const both = scale && !noScaling ? await check(true, turns, stop.signal) : null;
      return both || stop.signal.aborted || !rotates ? both : check(false, turns, stop.signal);
    })().catch(() => null);
    probe = { result, stop, waiting: 0 };
    pending.set(shared, probe);
  }
  probe.waiting++;
  /** @type {WindowsFilterMode} */
  const result = await new Promise(resolve => {
    const abort = () => {
      if (!--probe.waiting) {
        pending.delete(shared);
        probe.stop.abort();
      }
      resolve(null);
    };
    signal?.addEventListener('abort', abort, { once: true });
    probe.result.then(mode => {
      signal?.removeEventListener('abort', abort);
      if (signal?.aborted) return;
      verified.set(shared, mode);
      if (!--probe.waiting) pending.delete(shared);
      resolve(mode);
    });
  });
  if (signal?.aborted) return null;
  // A failed check for a wider set does not say which direction failed.
  // Re-test exactly this subset before making any narrower decision.
  if (shared !== key && (!result || (scale && result === 'turn' && !noScaling))) {
    return prepareWindowsFilters(signal, turns, scale);
  }
  return enabled(result);
}
