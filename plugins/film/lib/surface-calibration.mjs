// @ts-check
// Compare real, validated exports. Never draw an extra frame to time a device.
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sharedHome } from 'openfilm/kernel/locations';

const VERSION = 1;
const MAX_SAMPLES = 96;
const LIFETIME = 14 * 24 * 60 * 60 * 1000;
const COOLDOWN = 30 * 60 * 1000;
const GAIN = 1.05;
/** @typedef {{group:string, edit:string, workers:number, frames:number, fps:number, at:number, retryAt?:number}} Sample */
/** @param {unknown} value */
const key = value => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 32);

/** @param {string} file @returns {Promise<Sample[]>} */
async function history(file) {
  try {
    const info = await stat(file);
    if (!info.isFile() || info.size > 32768) return [];
    const data = JSON.parse(await readFile(file, 'utf8'));
    if (data.version !== VERSION || !Array.isArray(data.samples)) return [];
    const now = Date.now();
    return data.samples.slice(-MAX_SAMPLES).filter((/** @type {Sample} */ s) => s &&
      /^[a-f0-9]{32}$/.test(s.group) && /^[a-f0-9]{32}$/.test(s.edit) &&
      [1, 2, 3].includes(s.workers) && Number.isSafeInteger(s.frames) && s.frames > 0 &&
      Number.isFinite(s.fps) && s.fps > 0 &&
      Number.isSafeInteger(s.at) && s.at <= now && now - s.at < LIFETIME);
  } catch { return []; }
}

/** @param {string} dir @param {string} file @param {(samples:Sample[])=>void} update */
async function save(dir, file, update) {
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    await mkdir(dir, { recursive: true });
    const samples = await history(file);
    update(samples);
    await writeFile(temp, JSON.stringify({ version: VERSION, samples: samples.slice(-MAX_SAMPLES) }), { flag: 'wx' });
    await rename(temp, file);
    return true;
  } catch {
    await unlink(temp).catch(() => {});
    return false;
  }
}

/** Use a third measurement when the first two disagree. @param {number[]} rates */
function typical(rates) {
  if (rates.length < 2) return;
  const sorted = rates.slice(-3).sort((a, b) => a - b);
  if (sorted.length === 3) return sorted[1];
  if (sorted[1] <= sorted[0] * 1.12) return (sorted[0] + sorted[1]) / 2;
}

/** Compare only like-for-like edits. A matched speed ratio can transfer to
 * similar films, but a simple title must never be timed against a complex one.
 * @param {Sample[]} samples @param {string} edit @param {number} initial @param {number} upper
 * @param {number} frames */
function choose(samples, edit, initial, upper, frames) {
  const lower = upper - 1;
  const now = Date.now();
  if (samples.some(({ retryAt }) => typeof retryAt === 'number' && retryAt > now && retryAt <= now + COOLDOWN))
    return { workers: initial, mode: 'deferred' };
  // Bound the crossover by the longest observed loss and shortest win.
  // Between the two (or if evidence conflicts), measure the new length.
  let loss = 0, win = Infinity;
  let next = initial;
  for (const id of new Set(samples.map(s => s.edit))) {
    const same = samples.filter(s => s.edit === id);
    const low = same.filter(s => s.workers === lower).map(s => s.fps);
    const high = same.filter(s => s.workers === upper).map(s => s.fps);
    const a = typical(low), b = typical(high);
    if (a && b) {
      const n = same[0].frames;
      if (id === edit) return { workers: b >= a * GAIN ? upper : lower, mode: 'calibrated', ratio: b / a };
      if (b >= a * GAIN) win = Math.min(win, n);
      else loss = Math.max(loss, n);
    } else if (id === edit) {
      if (a || (!b && high.length < low.length)) next = upper;
      else if (b || low.length < high.length) next = lower;
    }
  }
  if (frames >= win && frames > loss) return { workers: upper, mode: 'calibrated', fromFrameCount: win };
  if (frames <= loss && frames < win) return { workers: lower, mode: 'calibrated', throughFrameCount: loss };
  return { workers: next, mode: next === initial ? 'baseline' : 'trial' };
}

/** @param {{adapter:unknown, workload:unknown, edit:unknown, initial:number, upper:number,
 * frames:number, dir?:string}} options */
export async function surfaceCalibration({ adapter, workload, edit, initial, upper, frames,
  dir = join(sharedHome(), 'cache', 'webcodecs') }) {
  const file = join(dir, key([VERSION, adapter]) + '.json');
  const group = key([workload, upper]);
  const signature = key([edit, frames]);
  const samples = (await history(file)).filter(s => s.group === group);
  const decision = choose(samples, signature, initial, upper, frames);
  return {
    decision,
    // Pause tuning after an unstable change in concurrency. Attach the
    // deadline to an existing measurement, never time a failed attempt.
    async defer() {
      if (decision.workers === initial) return false;
      return save(dir, file, entries => {
        const last = entries.findLast(s => s.group === group);
        if (last) last.retryAt = Date.now() + COOLDOWN;
      });
    },
    /** @param {number} ms Wall clock from opening drawing tabs through segment checks. */
    async record(ms) {
      const fps = 1000 * frames / ms;
      if (decision.mode === 'deferred' || !Number.isFinite(fps) || fps <= 0) return false;
      return save(dir, file, entries => entries.push({ group, edit: signature, workers: decision.workers, frames, fps, at: Date.now() }));
    },
  };
}
