// @ts-check
/**
 * Whether an encoder keeps a film's picture as it changes from one frame to the next. The graphics chip's encoders
 * (the Mac's VideoToolbox) hold still a change of a level or two where the picture is otherwise flat: a grain or a
 * dither that moves on every frame of a dark gradient comes out as one frozen texture (measured: the frames'
 * changes 0.00 alike after the chip's HEVC at master quality, 0.18 after x265 tuned for grain), and the picture is
 * not the one the preview shows. Footage from a phone, already through its own encoder, keeps every change (0.999).
 * So before a master export on the chip, a few moments of the film are taken as the export takes them, encoded and
 * decoded, and their flat parts' changes from frame to frame compared with the frames' own. The moments are taken
 * as the export makes them (composed by ffmpeg where it composes the film, else drawn by the browser), a few at once.
 */
import { execFile, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** How alike the encoded frames' changes must be to the frames' own where the picture is flat. */
export const KEPT = 0.9;
/** Below this (levels², a flat pixel's change from frame to frame, on average) a film's flat parts do not change: nothing to lose. */
const STILL = 0.05;
/** Moments looked at, and frames in a row at each. */
const MOMENTS = 5, RUN = 4;
/** Moments made and encoded at once. */
const TOGETHER = 3;

/**
 * The frames looked at: RUN frames in a row at MOMENTS places spread over [f0, f1), by number.
 * @param {number} f0 @param {number} f1 @returns {number[][]}
 */
export function momentsOf(f0, f1) {
  const span = f1 - f0;
  if (span < RUN + 1) return [];
  return Array.from({ length: MOMENTS }, (_, i) => {
    const a = Math.min(f1 - RUN, f0 + Math.floor((span * (2 * i + 1)) / (2 * MOMENTS)));
    return Array.from({ length: RUN }, (_, k) => a + k);
  });
}

/** ffmpeg, its standard output as bytes. @param {string[]} args @param {Buffer} [input] @param {AbortSignal} [signal] @returns {Promise<Buffer>} */
function run(args, input, signal) {
  return new Promise((done, fail) => {
    const proc = spawn('ffmpeg', ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', ...args], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, signal });
    /** @type {Buffer[]} */
    const out = [];
    let err = '';
    proc.stdout.on('data', (d) => out.push(d));
    proc.stderr.on('data', (d) => { err += d; });
    proc.on('error', fail);
    proc.on('close', (code) => (code === 0 ? done(Buffer.concat(out)) : fail(new Error(`ffmpeg: ${err.trim() || `exit ${code}`}`))));
    proc.stdin.on('error', () => {});
    proc.stdin.end(input ?? Buffer.alloc(0));
  });
}

/**
 * Two runs of frames' changes from one to the next where `a`'s picture is flat (a pixel within two levels of its
 * neighbours), luma: their products and squares summed, and the pixels counted, to be added up over runs (changeAlike).
 * `a` and `b`: gray frames of `w` × `h`, one after another, in runs of `run`.
 * @param {Buffer} a @param {Buffer} b @param {number} w @param {number} h @param {number} run
 */
export function changeSums(a, b, w, h, run) {
  const n = Math.floor(a.length / (w * h));
  let xy = 0, xx = 0, yy = 0, count = 0;
  for (let k = 0; k + 1 < n; k++) {
    if ((k + 1) % run === 0) continue;
    const o0 = k * w * h, o1 = (k + 1) * w * h;
    for (let y = 1; y < h - 1; y += 2) for (let x = 1; x < w - 1; x += 2) {
      const p = y * w + x;
      if (Math.abs(a[o0 + p] - a[o0 + p + 1]) + Math.abs(a[o0 + p] - a[o0 + p + w]) > 2) continue;
      const da = a[o1 + p] - a[o0 + p], db = b[o1 + p] - b[o0 + p];
      xy += da * db; xx += da * da; yy += db * db; count++;
    }
  }
  return { xy, xx, yy, count };
}

/**
 * How alike changes are (changeSums', added up): their correlation; null when the flat parts do not change (nothing
 * there to keep).
 * @param {{ xy: number, xx: number, yy: number, count: number }} s
 */
export const alikeOf = (s) => (!s.count || s.xx / s.count < STILL ? null : s.yy ? s.xy / Math.sqrt(s.xx * s.yy) : 0);

/** One run of frames and its changes alike: as {@link changeSums}. @param {Buffer} a @param {Buffer} b @param {number} w @param {number} h @param {number} n */
export const changeAlike = (a, b, w, h, n) => alikeOf(changeSums(a, b, w, h, n));

/**
 * Short draft layers already exist as seekable lossless frames. Compare the
 * actual master with the source in two reads, using the same moments and
 * threshold as the trial encodes. Shared frames count once per sampled run.
 * @param {string} source @param {string} master @param {string} pix
 * @param {{w:number,h:number}} size @param {number} frames @param {AbortSignal} signal
 */
export async function masterKeepsChange(source, master, pix, { w, h }, frames, signal) {
  const moments = momentsOf(0, frames);
  if (!moments.length) return true;
  const indices = [...new Set(moments.flat())];
  const bytes = w * h;
  if (indices.length * bytes > 42_000_000) throw new Error('master sample too large');
  const select = "select='" + indices.map(i => `eq(n,${i})`).join('+') + "'";
  /** @param {string} file @param {string[]} filters */
  const read = (file, filters) => run(['-xerror', '-threads', '2', '-i', file, '-map', '0:v:0', '-an',
    '-vf', [select, ...filters, 'format=gray'].join(','), '-fps_mode', 'passthrough',
    '-frames:v', String(indices.length), '-f', 'rawvideo', 'pipe:1'], undefined, signal);
  const [a, b] = await Promise.all([read(source, [pix]), read(master, [])]);
  if (a.length !== bytes * indices.length || a.length !== b.length) return false;
  const sums = { xy: 0, xx: 0, yy: 0, count: 0 };
  for (const moment of moments) {
    const from = indices.indexOf(moment[0]) * bytes;
    const to = from + moment.length * bytes;
    const s = changeSums(a.subarray(from, to), b.subarray(from, to), w, h, moment.length);
    sums.xy += s.xy; sums.xx += s.xx; sums.yy += s.yy; sums.count += s.count;
  }
  const alike = alikeOf(sums);
  return alike == null || alike >= KEPT;
}

/**
 * The frames of one moment, as ffmpeg reads them: its input options (`-i pipe:0` among them) and the bytes it reads
 * there (PNGs a browser drew, or raw frames ffmpeg composed).
 * @typedef {{ input: string[], data: Buffer }} Frames
 */

/**
 * Whether `format` (render's: its encoder's options and the filter that gives it its frames) keeps the film's
 * changes, told from `moments` (each RUN frames in a row, `frames(run)` making them as the export would). `kept`
 * when they are alike (KEPT) or there is nothing to keep; `alike`: how alike, null for nothing.
 * @param {number[][]} moments @param {(run: number[]) => Promise<Frames>} frames
 * @param {{ format: { video: string[], pix: string } }} how
 * @returns {Promise<{ kept: boolean, alike: number | null }>}
 */
export async function keepsChange(moments, frames, { format }) {
  if (!moments.length) return { kept: true, alike: null };
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-keeps-'));
  const sums = { xy: 0, xx: 0, yy: 0, count: 0 };
  try {
    const queue = moments.map((m, i) => ({ m, i }));
    const one = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const { input, data } = await frames(next.m);
        const file = join(dir, `moment-${next.i}.mp4`);
        /* encoded as render encodes them: the same filter, the same options; and both in gray */
        await run([...input, '-vf', format.pix, ...format.video, file], data);
        const gray = ['-vf', 'format=gray', '-f', 'rawvideo', 'pipe:1'];
        const [a, b] = await Promise.all([run([...input, '-vf', `${format.pix},format=gray`, '-f', 'rawvideo', 'pipe:1'], data), run(['-i', file, ...gray])]);
        const size = await dimensions(file);
        if (!size || a.length !== b.length) throw new Error('the encoded frames are not the frames given');
        const s = changeSums(a, b, size.w, size.h, next.m.length);
        sums.xy += s.xy; sums.xx += s.xx; sums.yy += s.yy; sums.count += s.count;
      }
    };
    await Promise.all(Array.from({ length: Math.min(TOGETHER, moments.length) }, one));
    const alike = alikeOf(sums);
    return { kept: alike == null || alike >= KEPT, alike };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * A moment as a page draws it (`page` at the export's size): its frames taken one after another, PNGs.
 * @param {{ seek: (t: number) => Promise<unknown>, capture: (how: { format: 'png' }) => Promise<Buffer> }} page
 * @param {number[]} run frames by number @param {number} fps @param {number} duration
 * @returns {Promise<Frames>}
 */
export async function drawnFrames(page, run, fps, duration) {
  const at = (/** @type {number} */ f) => Math.min(Math.max(0, f / fps), duration - 1e-4);
  /* a page's first picture comes out a little off the rest (render.mjs): one before the run, thrown away */
  await page.seek(at(Math.max(0, run[0] - 1))); await page.capture({ format: 'png' });
  /** @type {Buffer[]} */
  const shots = [];
  for (const f of run) { await page.seek(at(f)); shots.push(await page.capture({ format: 'png' })); }
  return { input: ['-f', 'image2pipe', '-framerate', '30', '-c:v', 'png', '-i', 'pipe:0'], data: Buffer.concat(shots) };
}

/** A video file's picture size. @param {string} file @returns {Promise<{ w: number, h: number } | null>} */
function dimensions(file) {
  return new Promise((done) => {
    execFile('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file], { windowsHide: true }, (error, stdout) => {
      const [w, h] = String(stdout).trim().split(',').map(Number);
      done(error || !(w > 0 && h > 0) ? null : { w, h });
    });
  });
}
