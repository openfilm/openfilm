// @ts-check
/**
 * A table of colours (.cube) as a filter of the Library is written: its grade, which mixes the channels and bends a tone
 * curve per channel (plugins/film lib/look-filter.mjs), so that one of a person's own is shown, laid over a film, made
 * weaker and shared as OpenFilm's own filters are.
 *
 * A grey comes out as the table has it: each curve is the table's own along its greys, and the mix leaves a grey alone.
 * Between them the mix is the one nearest to the whole table. What bends one hue and leaves the others can not be said
 * so; `off` tells how far from the table the grade is, over all its colours (0: the same, 1: black for white).
 *
 * Pure, so the page and the server read a table alike.
 */
import { parseCube } from './ctf.mjs';

/** @typedef {{ mix?: number[], all?: number[], r?: number[], g?: number[], b?: number[] }} Grade */

const POINTS = 17;
const round = (/** @type {number} */ n) => Math.round(n * 1000) / 1000;
const clamp = (/** @type {number} */ n, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, n));

/** The table as a colour for a colour, 0–1; what is out of its range is its edge. @param {string} text @returns {(rgb: readonly number[]) => number[]} */
export function readCube(text) {
  const ops = /** @type {any[]} */ (parseCube(text));
  const table = ops.find((op) => op.type === 'lut3d' || op.type === 'lut1d');
  if (!table) throw new Error('.cube: no table');
  const range = ops.find((op) => op.type === 'matrix');
  /* its own domain, brought to 0–1 first */
  const into = (/** @type {readonly number[]} */ rgb) => (range
    ? [0, 1, 2].map((c) => range.matrix[c * 3 + c] * rgb[c] + (range.offset?.[c] ?? 0)) : rgb).map((v) => clamp(v));
  const { size, values } = table;
  if (table.type === 'lut1d') return (rgb) => into(rgb).map((v, c) => {
    const at = v * (size - 1), low = Math.min(size - 2, Math.floor(at)), k = at - low;
    return clamp(values[low * 3 + c] * (1 - k) + values[(low + 1) * 3 + c] * k);
  });
  return (rgb) => {
    const at = into(rgb).map((v) => v * (size - 1));
    const low = at.map((v) => Math.min(size - 2, Math.floor(v)));
    const out = [0, 0, 0];
    for (let corner = 0; corner < 8; corner += 1) {
      const add = [corner & 1, (corner >> 1) & 1, (corner >> 2) & 1];
      const share = [0, 1, 2].reduce((n, c) => n * (add[c] ? at[c] - low[c] : 1 - (at[c] - low[c])), 1);
      if (!share) continue;
      /* blue goes fastest (ctf.mjs) */
      const place = (((low[0] + add[0]) * size + low[1] + add[1]) * size + low[2] + add[2]) * 3;
      for (let c = 0; c < 3; c += 1) out[c] += share * values[place + c];
    }
    return out.map((v) => clamp(v));
  };
}

/** A curve's value and how steep it is at x. @param {readonly number[]} curve @param {number} x */
function along(curve, x) {
  const at = clamp(x) * (POINTS - 1), low = Math.min(POINTS - 2, Math.floor(at)), step = curve[low + 1] - curve[low];
  return [curve[low] + step * (at - low), step * (POINTS - 1)];
}

/** The colours a table is compared on: nine a side. */
const SEEN = Array.from({ length: 729 }, (_, i) => [Math.floor(i / 81) / 8, (Math.floor(i / 9) % 9) / 8, (i % 9) / 8]);

/** The grade nearest to a table. Throws when the text is none. @param {string} text @returns {{ grade: Grade, off: number }} */
export function gradeOfCube(text) {
  const table = readCube(text);
  const greys = Array.from({ length: POINTS }, (_, i) => table(Array(3).fill(i / (POINTS - 1))));
  const wanted = SEEN.map(table);
  /** @type {number[]} */
  const mix = [];
  const curves = [0, 1, 2].map((c) => greys.map((grey) => grey[c]));
  let off = 0;
  for (let c = 0; c < 3; c += 1) {
    const curve = curves[c];
    /* this channel's row of the mix: what of the other two goes into it, the rest its own, so a grey stays one */
    const others = [0, 1, 2].filter((k) => k !== c);
    const wrong = (/** @type {number[]} */ w) => SEEN.reduce((sum, rgb, i) => sum + (along(curve, rgb[c] + others.reduce((n, k, j) => n + w[j] * (rgb[k] - rgb[c]), 0))[0] - wanted[i][c]) ** 2, 0);
    let row = [0, 0], now = wrong(row), damp = 1e-3;
    for (let round = 0; round < 40; round += 1) {
      /* one step of least squares, smaller when it made things worse */
      let aa = 0, ab = 0, bb = 0, ra = 0, rb = 0;
      for (let i = 0; i < SEEN.length; i += 1) {
        const rgb = SEEN[i], da = rgb[others[0]] - rgb[c], db = rgb[others[1]] - rgb[c];
        const [value, steep] = along(curve, rgb[c] + row[0] * da + row[1] * db);
        const left = wanted[i][c] - value, ja = steep * da, jb = steep * db;
        aa += ja * ja; ab += ja * jb; bb += jb * jb; ra += ja * left; rb += jb * left;
      }
      const pa = aa * (1 + damp) + 1e-9, pb = bb * (1 + damp) + 1e-9, det = pa * pb - ab * ab;
      if (!(det > 0)) break;
      const next = [clamp(row[0] + (ra * pb - rb * ab) / det, -2, 2), clamp(row[1] + (rb * pa - ra * ab) / det, -2, 2)], then = wrong(next);
      if (then < now) { const gain = now - then; row = next; now = then; damp /= 4; if (gain < 1e-9) break; } else { damp *= 8; if (damp > 1e6) break; }
    }
    const line = [0, 0, 0, 0];
    line[others[0]] = round(row[0]); line[others[1]] = round(row[1]); line[c] = round(1 - line[others[0]] - line[others[1]]);
    mix.push(...line);
    off += now;
  }
  const [r, g, b] = curves.map((curve) => curve.map(round));
  const plain = mix.every((v, i) => v === (i % 5 === 0 ? 1 : 0));
  return { grade: { ...(plain ? {} : { mix }), r, g, b }, off: Math.sqrt(off / (SEEN.length * 3)) };
}
