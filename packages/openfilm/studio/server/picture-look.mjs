// @ts-check
/**
 * How a picture looks, in a few numbers, without knowing what is in it: whether two are of the same thing taken one
 * after another (one picks the best of them), how sharp it is where it is sharpest, and how light. The library sorts
 * out what a camera leaves behind by it (library-looks.mjs).
 */
import { execFile } from 'node:child_process';

/** How wide a picture is read. */
const WIDE = 640;
/** The side of the small square two pictures are compared by. */
export const SIDE = 16;

/** @typedef {{ sharp: number, light: number, range: number, small: string }} Look  `small`: SIDE × SIDE greys, in base64 */

/** A picture's greys, WIDE across. @param {Buffer} picture @returns {Promise<{ grey: Buffer, w: number, h: number }>} */
export function greysOf(picture) {
  return new Promise((resolve, reject) => {
    const child = execFile('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'image2pipe', '-i', 'pipe:0', '-frames:v', '1', '-vf', `scale=${WIDE}:-2:flags=area,format=gray`, '-f', 'rawvideo', 'pipe:1'],
      { encoding: 'buffer', maxBuffer: 16 << 20, windowsHide: true, timeout: 20_000 }, (error, out) => {
        if (error || out.length < WIDE * 16) return reject(error ?? new Error('no picture'));
        resolve({ grey: out, w: WIDE, h: Math.floor(out.length / WIDE) });
      });
    child.stdin?.on('error', () => {});
    child.stdin?.end(picture);
  });
}

/**
 * `sharp`: how strongly the picture changes from one dot to the next in its sharpest parts: a face in front of a
 * blurred street is a sharp picture. `light`: how light its lightest parts are (0–255); `range`: how far those are
 * from its darkest.
 * @param {Uint8Array} grey @param {number} w @param {number} h @returns {Look}
 */
export function lookOf(grey, w, h) {
  const across = 12;
  const down = Math.max(4, Math.round((across * h) / w));
  /** @type {number[]} */
  const parts = [];
  for (let by = 0; by < down; by += 1) for (let bx = 0; bx < across; bx += 1) {
    const [x0, x1] = [Math.max(1, Math.floor((bx * w) / across)), Math.min(w - 1, Math.floor(((bx + 1) * w) / across))];
    const [y0, y1] = [Math.max(1, Math.floor((by * h) / down)), Math.min(h - 1, Math.floor(((by + 1) * h) / down))];
    let sum = 0;
    let squares = 0;
    let n = 0;
    for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) {
      const at = y * w + x;
      const edge = 4 * grey[at] - grey[at - 1] - grey[at + 1] - grey[at - w] - grey[at + w];
      sum += edge;
      squares += edge * edge;
      n += 1;
    }
    if (n) parts.push(Math.sqrt(Math.max(0, squares / n - (sum / n) ** 2)));
  }
  parts.sort((a, b) => b - a);
  /* its sharpest tenth, not its one sharpest spot: a speck on the lens is sharp too */
  const best = parts.slice(0, Math.max(1, Math.round(parts.length / 10)));
  const sorted = Uint8Array.from(grey).sort();
  const small = Buffer.alloc(SIDE * SIDE);
  for (let y = 0; y < SIDE; y += 1) for (let x = 0; x < SIDE; x += 1) {
    let sum = 0;
    let n = 0;
    for (let j = Math.floor((y * h) / SIDE); j < Math.floor(((y + 1) * h) / SIDE); j += 2) for (let i = Math.floor((x * w) / SIDE); i < Math.floor(((x + 1) * w) / SIDE); i += 2) { sum += grey[j * w + i]; n += 1; }
    small[y * SIDE + x] = n ? Math.round(sum / n) : 0;
  }
  const light = sorted[Math.floor(sorted.length * 0.98)];
  return { sharp: Math.round((best.reduce((sum, one) => sum + one, 0) / best.length) * 10) / 10, light, range: light - sorted[Math.floor(sorted.length * 0.02)], small: small.toString('base64') };
}

/**
 * How alike two pictures are, 1 the same: their small squares laid over each other, moved a little to where they fit
 * best, as one's hands do between two shots. How light each is does not count.
 * @param {string} a @param {string} b
 */
export function alike(a, b) {
  const one = Buffer.from(a, 'base64');
  const two = Buffer.from(b, 'base64');
  if (one.length !== SIDE * SIDE || two.length !== SIDE * SIDE) return 0;
  let best = -1;
  for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) {
    let [n, sa, sb, saa, sbb, sab] = [0, 0, 0, 0, 0, 0];
    for (let y = Math.max(0, dy); y < Math.min(SIDE, SIDE + dy); y += 1) for (let x = Math.max(0, dx); x < Math.min(SIDE, SIDE + dx); x += 1) {
      const p = one[y * SIDE + x];
      const q = two[(y - dy) * SIDE + (x - dx)];
      n += 1; sa += p; sb += q; saa += p * p; sbb += q * q; sab += p * q;
    }
    const spread = Math.sqrt(Math.max(0, saa - (sa * sa) / n) * Math.max(0, sbb - (sb * sb) / n));
    if (spread > 1) best = Math.max(best, (sab - (sa * sb) / n) / spread);
  }
  return best;
}
