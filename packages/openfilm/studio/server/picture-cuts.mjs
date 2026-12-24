// @ts-check
/**
 * What a film is made of, seen from far away: where its shots begin, and its five colours. Every frame is made a tiny
 * picture (32 × 18), and one is held against the next.
 *
 * A cut is a frame that differs from the one before it far more than its neighbours do from theirs, and whose picture
 * stays. The light of each frame is taken out first, so a flicker or a time-lapse's changing exposure is no cut; nor is
 * a flash that takes the picture with it, after which the one from before is there again. One picture can also go over into another through a wipe, a glitch or a flash: a restless stretch with another
 * picture after it than before it. A slow dissolve is not seen.
 *
 * Measured on films cut at known places (2026-12-22): of 72 cuts between different clips all were found, and none too
 * many; of 7 jumps within one take 4. In nine single clips of real footage none, but for three time-lapses, whose sky or
 * lights jump (once each). In 45 moving pictures with two flashes over each none. A film of 76 s is read in about 0.4 s.
 */
import { spawn } from 'node:child_process';

const W = 32;
const H = 18;
const SIZE = W * H * 3;
export const FPS = 30;
/** A film longer than this is not looked through (its frames are held while it is). */
export const LONGEST_MS = 20 * 60_000;

/** A frame must differ from the last by this much (of 255, its light taken out), and this many times as much as those near it do. */
const STEP = 6;
const ABOVE = 3;
/** So many frames on either side are those near it; one repeated (24 frames a second shown as 30) is not one of them. */
const NEAR = 3;
const REPEATED = 0.25;
/** Shots are at least this long. */
const SHORTEST = 0.2 * FPS;
/** A flash goes by a step this much as great as it came by at least, and leaves a picture nearer than that to the one before it. */
const BACK = 0.45;
/** Restless: frames differ this much one after the other; after it there is another picture when it differs this much. */
const RESTLESS = 14;
const OTHER = 26;

/**
 * Every frame of a film as a tiny picture, one after the other. @param {string} path @returns {Promise<Buffer>}
 */
export function tinyFrames(path) {
  return new Promise((resolve, reject) => {
    /** @type {Buffer[]} */
    const parts = [];
    const child = spawn('ffmpeg', ['-v', 'error', '-nostdin', '-skip_loop_filter', 'all', '-i', path, '-map', '0:v:0', '-an', '-sn', '-dn',
      '-vf', `fps=${FPS},scale=${W}:${H}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    child.stdout.on('data', (part) => { parts.push(part); });
    child.on('error', reject);
    child.on('close', () => { const all = Buffer.concat(parts); if (all.length >= SIZE) resolve(all); else reject(new Error('no picture')); });
  });
}

/** Where a film's shots begin after its first, in ms. @param {Uint8Array} frames tinyFrames' @returns {number[]} */
export function cutsOf(frames) {
  const n = Math.floor(frames.length / SIZE);
  const light = new Float64Array(n);
  for (let i = 0; i < n; i += 1) { let sum = 0; for (let k = i * SIZE; k < (i + 1) * SIZE; k += 1) sum += frames[k]; light[i] = sum / SIZE; }
  const apart = (/** @type {number} */ a, /** @type {number} */ b) => {
    const more = light[a] - light[b];
    let sum = 0;
    for (let k = 0, x = a * SIZE, y = b * SIZE; k < SIZE; k += 1) sum += Math.abs(frames[x + k] - frames[y + k] - more);
    return sum / SIZE;
  };
  const step = new Float64Array(n);
  for (let i = 1; i < n; i += 1) step[i] = apart(i - 1, i);

  /** @type {number[]} */
  const cuts = [];
  const far = (/** @type {number} */ i) => i >= SHORTEST && n - i >= 3 && cuts.every((one) => Math.abs(one - i) >= SHORTEST);
  /* two steps nearer each other than a shot is long, and after them the picture from before, moved on a little: a flash,
     or a light out for a moment, however much of the picture it took with it */
  const flashed = (/** @type {number} */ i, /** @type {number} */ s, /** @type {number} */ usual) => {
    for (let k = Math.max(2, i - SHORTEST + 1); k < Math.min(n, i + SHORTEST); k += 1) {
      if (k === i || step[k] < BACK * s) continue;
      const [on, off] = [Math.min(i, k), Math.max(i, k)];
      if (apart(on - 1, off) < Math.max(BACK * s, 1.5 * usual * (off - on + 1))) return true;
    }
    return false;
  };
  const strong = Array.from(step, (s, i) => /** @type {const} */ ([s, i])).filter(([s]) => s >= STEP).sort((a, b) => b[0] - a[0]);
  for (const [s, i] of strong) {
    /** @type {number[]} */
    const beside = [];
    for (const by of [-1, 1]) for (let k = i + by, got = 0; got < NEAR && k > 0 && k < n && Math.abs(k - i) <= 3 * NEAR; k += by) if (step[k] > REPEATED) { beside.push(step[k]); got += 1; }
    beside.sort((a, b) => b - a);
    /* without the greatest of them: another cut may be a few frames on */
    const usual = beside.slice(1).reduce((sum, one) => sum + one, 0) / Math.max(1, beside.length - 1);
    if (s >= ABOVE * Math.max(0.6, usual) && far(i) && apart(Math.max(0, i - 3), Math.min(n - 1, i + 2)) >= 0.6 * s && !flashed(i, s, usual)) cuts.push(i);
  }
  const hard = [...cuts];
  for (let i = 1, from = 0; i <= n; i += 1) {
    if (i < n && (step[i - 1] + step[i] + (step[i + 1] ?? 0)) / 3 >= RESTLESS) { from ||= i; continue; }
    if (!from) continue;
    const [start, end] = [from, i - 1];
    from = 0;
    if (end - start < 2 || hard.some((one) => one >= start - 2 && one <= end + 2)) continue;
    const middle = Math.round((start + end) / 2);
    /* another picture than before it, also a little further off: not the light of a flash beside it */
    const other = [[2, 2], [SHORTEST, 2], [2, SHORTEST]].every(([before, after]) => apart(Math.max(0, start - before), Math.min(n - 1, end + after)) >= OTHER);
    if (far(middle) && other) cuts.push(middle);
  }
  return cuts.sort((a, b) => a - b).map((i) => Math.round((i / FPS) * 1000));
}

/** Two colours nearer than this are one. */
const ALIKE = 46;
/** The colours there is most of, one that is a colour before a grey: at most five, as `#rrggbb`. @param {Uint8Array} rgb @param {number} [every] every so many frames @returns {string[]} */
export const coloursOf = (rgb, every = 1) => groupsOf(rgb, (at) => (at % SIZE === 0 && (at / SIZE) % every ? SIZE : 0)).slice(0, 5).map(({ c }) => hex(c));
/** The same, each with how much of the picture it makes (of 100), a colour counted for more than a grey, as the eye does. What is clear is not of it. @param {Uint8Array} rgba @returns {[string, number][]} */
export function sharesOf(rgba) {
  const groups = groupsOf(rgba, (at) => (rgba[at + 3] < 128 ? 4 : 0), 4);
  const all = groups.reduce((sum, one) => sum + weight(one), 0);
  return groups.slice(0, 5).map((one) => /** @type {[string, number]} */ ([hex(one.c), Math.round((weight(one) / all) * 100)])).filter(([, share]) => share >= 3);
}
/** @typedef {{ n: number, c: number[], first: number[] }} Group  how many, what colour, and the first that was in it */
const hex = (/** @type {number[]} */ c) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
const weight = (/** @type {Group} */ one) => one.n * (40 + Math.max(...one.c) - Math.min(...one.c));
/** Every colour there is, those alike as one, the weightiest first. @param {Uint8Array} rgb @param {(at: number) => number} over how many bytes to go over from here, not looked at @param {number} [step] bytes a pixel @returns {Group[]} */
function groupsOf(rgb, over, step = 3) {
  /** by the first four bits of each: how many, and their sums @type {Map<number, [n: number, r: number, g: number, b: number]>} */
  const bins = new Map();
  for (let at = 0; at + 2 < rgb.length; at += step) {
    const skip = over(at);
    if (skip) { at += skip - step; continue; }
    const key = (rgb[at] >> 4) << 8 | (rgb[at + 1] >> 4) << 4 | rgb[at + 2] >> 4;
    const bin = bins.get(key);
    if (bin) { bin[0] += 1; bin[1] += rgb[at]; bin[2] += rgb[at + 1]; bin[3] += rgb[at + 2]; } else bins.set(key, [1, rgb[at], rgb[at + 1], rgb[at + 2]]);
  }
  /** @type {Group[]} */
  const groups = [];
  for (const [n, r, g, b] of [...bins.values()].sort((a, b) => b[0] - a[0])) {
    const c = [r / n, g / n, b / n];
    const near = groups.find((one) => Math.hypot(one.first[0] - c[0], one.first[1] - c[1], one.first[2] - c[2]) < ALIKE);
    if (!near) { groups.push({ n, c, first: c }); continue; }
    near.c = near.c.map((v, i) => (v * near.n + c[i] * n) / (near.n + n));
    near.n += n;
  }
  return groups.sort((a, b) => weight(b) - weight(a));
}

/** A picture's colours. @param {Buffer} picture one ffmpeg reads from a pipe (a JPEG) @returns {Promise<string[]>} */
export const coloursOfPicture = (picture) => pixelsOf(picture, 'rgb24').then((all) => coloursOf(all));
/** And with how much of it each makes. @param {Buffer} picture @returns {Promise<[string, number][]>} */
export const sharesOfPicture = (picture) => pixelsOf(picture, 'rgba').then(sharesOf);
/** @param {Buffer} picture @param {'rgb24' | 'rgba'} as @returns {Promise<Buffer>} */
function pixelsOf(picture, as) {
  return new Promise((resolve, reject) => {
    /** @type {Buffer[]} */
    const parts = [];
    const child = spawn('ffmpeg', ['-v', 'error', '-f', 'image2pipe', '-i', 'pipe:0', '-frames:v', '1', '-vf', `scale=${W * 3}:${H * 3}:flags=area`, '-f', 'rawvideo', '-pix_fmt', as, 'pipe:1'], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    child.stdout.on('data', (part) => { parts.push(part); });
    child.on('error', reject);
    child.on('close', () => { const all = Buffer.concat(parts); if (all.length) resolve(all); else reject(new Error('no picture')); });
    child.stdin.on('error', () => {});
    child.stdin.end(picture);
  });
}
