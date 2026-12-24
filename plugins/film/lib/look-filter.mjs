// @ts-check
/**
 * A filter of the library as CSS: its grade as one SVG filter in a data URL, which says which filter it is and how
 * strong (`data-look='filters/teal-orange 0.8'`). One module, so a filter the person puts in (the page, src/lib/grade.ts)
 * and one an agent is told of (the server, server/using.mjs) are written alike and read back the same.
 */

/** @typedef {{ mix?: number[], sat?: number, all?: number[], r?: number[], g?: number[], b?: number[] }} Grade a grade, as the library writes it (openfilm/studio Grade) */

/** The SVG filter's id. */
export const LOOK_FILTER_ID = 'openfilm-look';

const SAMPLES = 17;
const IDENTITY_MIX = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const round = (/** @type {number} */ n) => Math.round(n * 1000) / 1000;
const clamp = (/** @type {number} */ n) => Math.min(1, Math.max(0, n));
const lerp = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ k) => a + (b - a) * k;

/** A curve's value at x (0–1), straight between its points. @param {readonly number[] | undefined} table @param {number} x */
function at(table, x) {
  if (!table?.length) return x;
  if (table.length === 1) return table[0];
  const p = clamp(x) * (table.length - 1);
  const i = Math.min(table.length - 2, Math.floor(p));
  return lerp(table[i], table[i + 1], p - i);
}

/** One channel's whole curve (every channel's, then its own), taken `amount` of the way from straight. @param {Grade} grade @param {readonly number[] | undefined} own @param {number} amount */
function channel(grade, own, amount) {
  return Array.from({ length: SAMPLES }, (_, i) => {
    const x = i / (SAMPLES - 1);
    return round(clamp(lerp(x, at(own, at(grade.all, x)), amount)));
  });
}

const svgData = (/** @type {string} */ svg) => `data:image/svg+xml,${svg.replace(/[%#<>"]/g, (c) => encodeURIComponent(c))}`;

/** The filter function a grade is at `amount` (0–1), named by the library's id. @param {string} id @param {Grade} grade @param {number} [amount] */
export function gradeFilter(id, grade, amount = 1) {
  const k = clamp(amount);
  /** @type {string[]} */
  const parts = [];
  if (grade.mix?.length === 12) {
    const m = grade.mix.map((v, i) => round(lerp(IDENTITY_MIX[i], v, k)));
    const rows = [0, 1, 2].map((r) => `${m.slice(r * 4, r * 4 + 3).join(' ')} 0 ${m[r * 4 + 3]}`);
    parts.push(`<feColorMatrix type='matrix' values='${rows.join(' ')} 0 0 0 1 0'/>`);
  }
  if (grade.sat != null && grade.sat !== 1) parts.push(`<feColorMatrix type='saturate' values='${round(lerp(1, grade.sat, k))}'/>`);
  if (grade.all || grade.r || grade.g || grade.b) {
    const fn = (/** @type {'R' | 'G' | 'B'} */ c, /** @type {number[] | undefined} */ own) => `<feFunc${c} type='table' tableValues='${channel(grade, own, k).join(' ')}'/>`;
    parts.push(`<feComponentTransfer>${fn('R', grade.r)}${fn('G', grade.g)}${fn('B', grade.b)}</feComponentTransfer>`);
  }
  const svg = `<svg xmlns='http://www.w3.org/2000/svg'><filter id='${LOOK_FILTER_ID}' x='0' y='0' width='1' height='1' color-interpolation-filters='sRGB' data-look='${id} ${round(k)}'>${parts.join('')}</filter></svg>`;
  return `url("${svgData(svg)}#${LOOK_FILTER_ID}")`;
}
