// @ts-check
/**
 * Whether an encoder keeps a film's picture as it changes from one frame to the next. The graphics chip's encoders
 * (the Mac's VideoToolbox) hold still a change of a level or two where the picture is otherwise flat: a grain or a
 * dither that moves on every frame of a dark gradient comes out as one frozen texture (measured: the frames'
 * changes 0.00 alike after the chip's HEVC at master quality, 0.18 after x265 tuned for grain), and the picture is
 * not the one the preview shows. Footage from a phone, already through its own encoder, keeps every change (0.999).
 * So before a master export on the chip, a few moments of the film are taken as the export takes them, encoded and
 * decoded, and their flat parts' changes from frame to frame compared with the frames' own.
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

/**
 * The frames looked at, by the film's second: RUN frames in a row at MOMENTS places spread over [f0, f1).
 * @param {number} f0 @param {number} f1 @param {number} fps @param {number} duration @returns {number[][]}
 */
export function momentsOf(f0, f1, fps, duration) {
  const span = f1 - f0;
  if (span < RUN + 1) return [];
  return Array.from({ length: MOMENTS }, (_, i) => {
    const a = Math.min(f1 - RUN, f0 + Math.floor((span * (2 * i + 1)) / (2 * MOMENTS)));
    return Array.from({ length: RUN }, (_, k) => Math.min(Math.max(0, (a + k) / fps), duration - 1e-4));
  });
}

/** ffmpeg, its standard output as bytes. @param {string[]} args @param {Buffer} [input] @returns {Promise<Buffer>} */
function run(args, input) {
  return new Promise((done, fail) => {
    const proc = spawn('ffmpeg', ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', ...args], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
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
 * How alike two runs of frames change from one to the next where `a`'s picture is flat (a pixel within two levels of
 * its neighbours): the correlation of their changes, luma, over pairs of frames in a row (`run` frames to a run);
 * null when the flat parts do not change (nothing there to keep). `a` and `b`: gray frames of `w` × `h`, one after
 * another.
 * @param {Buffer} a @param {Buffer} b @param {number} w @param {number} h @param {number} run
 */
export function changeAlike(a, b, w, h, run) {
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
  if (!count || xx / count < STILL) return null;
  return yy ? xy / Math.sqrt(xx * yy) : 0;
}

/**
 * Whether `format` (render's: its encoder's options and the filter that gives it its frames) keeps the film's
 * changes, told from its frames at `moments` (momentsOf's) as `page` draws them at the export's size. `kept` when
 * they are alike (KEPT) or there is nothing to keep; `alike`: how alike, null for nothing.
 * @param {{ seek: (t: number) => Promise<unknown>, capture: (how: { format: 'png' }) => Promise<Buffer> }} page
 * @param {{ moments: number[][], format: { video: string[], pix: string } }} how
 * @returns {Promise<{ kept: boolean, alike: number | null }>}
 */
export async function keepsChange(page, { moments, format }) {
  if (!moments.length) return { kept: true, alike: null };
  /** @type {Buffer[]} */
  const shots = [];
  for (const run of moments) {
    /* a page's first picture comes out a little off the rest (render.mjs): one before each run, thrown away */
    await page.seek(Math.max(0, run[0] - 1e-3)); await page.capture({ format: 'png' });
    for (const t of run) { await page.seek(t); shots.push(await page.capture({ format: 'png' })); }
  }
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-keeps-'));
  try {
    const file = join(dir, `frames${/hevc|h264|libx26/.test(format.video.join(' ')) ? '.mp4' : '.mkv'}`);
    const input = ['-f', 'image2pipe', '-framerate', '30', '-c:v', 'png', '-i', 'pipe:0'];
    /* the frames as the encoder is given them, and as it gives them back, in gray */
    const gray = ['-vf', 'format=gray', '-f', 'rawvideo', 'pipe:1'];
    const pictures = Buffer.concat(shots);
    /* encoded as render encodes them: the same filter, the same options */
    await run([...input, '-vf', format.pix, ...format.video, file], pictures);
    const [a, b] = await Promise.all([run([...input, '-vf', `${format.pix},format=gray`, '-f', 'rawvideo', 'pipe:1'], pictures), run(['-i', file, ...gray])]);
    const size = await dimensions(file);
    if (!size || a.length !== b.length) return { kept: false, alike: null };
    const alike = changeAlike(a, b, size.w, size.h, moments[0].length);
    return { kept: alike == null || alike >= KEPT, alike };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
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
