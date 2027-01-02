// @ts-check
/**
 * A clip's color that moves (SPEC.md `--color-exposure`…). Its color is files (chain.mjs), and CSS eases no file: so
 * each part of it a person sets can also be said by a custom property, a number or a few, which keyframes do ease. At
 * every moment the part stands in the place of what the files say:
 *
 *   --color-exposure, --color-contrast…   a slider of the clip's own layer (adjust.mjs ADJUST_KEYS), one number
 *   --color-red-hue, -saturation, -lightness…
 *                                         a color at a time (HSL_COLORS), each of its three sliders
 *   --color-saturation-shadows, -midtones, -highlights
 *                                         the saturation of the dark, the middle and the bright parts apart
 *   --color-lift, -gamma, -gain           a primary wheel: red, green, blue and all three (1 as it is)
 *   --color-wheel-shadows, -midtones, -highlights
 *                                         a log wheel: red, green and blue; its ring is the slider of that name
 *                                         (shadows, brilliance, highlights)
 *   --color-curve, -curve-red, -green, -blue
 *                                         a curve, its points one after another: x y x y…
 *   --color-filter                        how strong the library's filter at the end of the grade is, 0–100
 *   --color-lut                           how strong the imported LUT there is, 0–100
 *
 * Those are the clip's first layer's. One put over it (chain.mjs) moves by the same names and its number:
 * --color-exposure-2, --color-curve-red-3…
 *
 * What a moment looks like is the clip's grade with those numbers put in, baked into a table as any grade is: the page
 * bakes one for each of a few moments and draws every moment between two of them as so much of one and so much of the
 * other (the film's color-motion.mjs, video-lut.mjs).
 *
 * Pure: no files, no DOM; the page, its worker and Node use it.
 */
import {
  ADJUST_KEYS, HSL_COLORS, PRIMARY_ZONES, RGB_CURVES, ZONES, adjustOf, curvesOf, filterOfUrl, hslOf, primaryWheelsOf, wheelsOf, withAdjust, withCurves, withHsl, withPrimaryWheels, withWheels, withZoneSaturation, zoneSaturationOf,
} from './adjust.mjs';
import { isImportedLut, roleOf } from './chain.mjs';
import { parseColorTransform } from './ctf.mjs';
import { isOff, newCtf } from './edit.mjs';
import { compile } from './ops.mjs';
import { intoWorking, leftOut, outOfWorking, PICTURE_CCT_RANGE, stillHasHsl } from './page-grade.mjs';

/* whether a layer is put out: a page that draws its finish asks this module, not the one that edits its file */
export { isOff };

const HSL = /** @type {const} */ (['hue', 'saturation', 'lightness']);

/** @typedef {import('./ctf.mjs').ColorOp} ColorOp */
/** What the numbers of a color say now, by their names here: only those that move. @typedef {Record<string, readonly number[]>} ColorNow */

/** Each part a clip's keyframes may move, by its name after `--color-`, and how many numbers it is (a curve: 0, its points). */
export const COLOR_PARTS = /** @type {Readonly<Record<string, number>>} */ (Object.freeze({
  ...Object.fromEntries(ADJUST_KEYS.map((k) => [k, 1])),
  ...Object.fromEntries(HSL_COLORS.flatMap((c) => HSL.map((s) => [`${c}-${s}`, 1]))),
  ...Object.fromEntries(ZONES.map((z) => [`saturation-${z}`, 1])),
  ...Object.fromEntries(PRIMARY_ZONES.map((z) => [z, 4])),
  ...Object.fromEntries(ZONES.map((z) => [`wheel-${z}`, 3])),
  ...Object.fromEntries(RGB_CURVES.map((k) => [k === 'master' ? 'curve' : `curve-${k}`, 0])),
  filter: 1,
  lut: 1,
}));
/** The numbers of layer `layer` among all that move, by the names of its parts. @param {ColorNow} now @param {number | boolean} layer @returns {ColorNow} */
function ofLayer(now, layer) {
  const n = typeof layer === 'number' ? layer : 1;
  if (n === 1) return now;
  const its = `-${n}`;
  return Object.fromEntries(Object.entries(now).flatMap(([name, v]) => (name.endsWith(its) ? [[name.slice(0, -its.length), v]] : [])));
}
/** A part of one of the colors: which, and its slider. @param {string} part */
function hslPart(part) {
  const [color, slider] = part.split('-');
  return HSL_COLORS.includes(/** @type {any} */ (color)) ? { color: /** @type {typeof HSL_COLORS[number]} */ (color), slider: /** @type {typeof HSL[number]} */ (slider) } : null;
}
const curveName = (/** @type {string} */ part) => /** @type {import('./adjust.mjs').RgbCurve} */ (part === 'curve' ? 'master' : part.slice('curve-'.length));
/** A curve's points from its numbers: none before or below the one ahead of it, as a curve may not turn back (one eased past its keyframes' would). */
const pairs = (/** @type {readonly number[]} */ list) => {
  const out = Array.from({ length: Math.floor(list.length / 2) }, (_, i) => /** @type {[number, number]} */ ([list[2 * i], list[2 * i + 1]]));
  for (let i = 1; i < out.length; i++) out[i] = [Math.max(out[i - 1][0], out[i][0]), Math.max(out[i - 1][1], out[i][1])];
  return out;
};

/** Whether numbers can be `part`'s: as many as it takes. @param {string} part @param {readonly number[]} v */
export const colorFits = (part, v) => {
  const n = COLOR_PARTS[part];
  return n != null && v.every(Number.isFinite) && (n ? v.length === n : v.length >= 4 && v.length % 2 === 0);
};

/** What a layer's file says of `part` (as it is when it says nothing). @param {string | null | undefined} text @param {string} part @returns {number[]} */
export function colorIn(text, part) {
  if (ADJUST_KEYS.includes(/** @type {any} */ (part))) return [adjustOf(text)[/** @type {'exposure'} */ (part)]];
  const one = hslPart(part);
  if (one) return [hslOf(text)?.[one.color]?.[one.slider] ?? 0];
  if (part.startsWith('saturation-')) return [zoneSaturationOf(text)[/** @type {'shadows'} */ (part.slice('saturation-'.length))]];
  if (PRIMARY_ZONES.includes(/** @type {any} */ (part))) { const w = primaryWheelsOf(text)[/** @type {'lift'} */ (part)]; return [w.r, w.g, w.b, w.m]; }
  if (part.startsWith('wheel-')) { const w = wheelsOf(text)[/** @type {'shadows'} */ (part.slice(6))]; return [w.r, w.g, w.b]; }
  if (part.startsWith('curve')) return curvesOf(text)[curveName(part)].flat();
  return [100];
}

/** A layer's text with the numbers `now` in the place of its own (`text` null: a new one named `id`). @param {string | null | undefined} text @param {ColorNow} now @param {string} [id] */
export function withColor(text, now, id = 'shot') {
  let out = text ?? newCtf(id);
  const said = (/** @type {readonly string[]} */ parts) => parts.filter((p) => now[p] && colorFits(p, now[p]));
  const sliders = said(ADJUST_KEYS);
  if (sliders.length) out = withAdjust(out, Object.fromEntries(sliders.map((k) => [k, now[k][0]])), id);
  /** @type {Parameters<typeof withHsl>[1]} */
  const colors = {};
  for (const part of said(Object.keys(COLOR_PARTS))) { const one = hslPart(part); if (one) colors[one.color] = { ...colors[one.color], [one.slider]: now[part][0] }; }
  if (Object.keys(colors).length) out = withHsl(out, colors, id);
  const saturations = ZONES.filter((z) => said([`saturation-${z}`]).length);
  if (saturations.length) out = withZoneSaturation(out, Object.fromEntries(saturations.map((z) => [z, now[`saturation-${z}`][0]])), id);
  const primary = said(PRIMARY_ZONES);
  if (primary.length) out = withPrimaryWheels(out, Object.fromEntries(primary.map((z) => [z, { r: now[z][0], g: now[z][1], b: now[z][2], m: now[z][3] }])), id);
  const wheels = ZONES.filter((z) => said([`wheel-${z}`]).length);
  if (wheels.length) {
    /* the ring as its slider has it: the two are one number of the file */
    const rings = wheelsOf(out);
    out = withWheels(out, Object.fromEntries(wheels.map((z) => { const [r, g, b] = now[`wheel-${z}`]; return [z, { r, g, b, m: rings[z].m }]; })), id);
  }
  const curves = said(Object.keys(COLOR_PARTS).filter((k) => k.startsWith('curve')));
  if (curves.length) out = withCurves(out, Object.fromEntries(curves.map((k) => [curveName(k), pairs(now[k])])), id);
  return out;
}

const between = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ k) => a + (b - a) * k;

/** An operation of a library filter's file (filterCtf: a mix, a saturation, a curve a channel) as `k` of what it does. @param {ColorOp} op @param {number} k @returns {ColorOp} */
function softened(op, k) {
  if (op.type === 'matrix') return { ...op, matrix: /** @type {number[]} */ (op.matrix).map((v, i) => between(i % 4 === 0 ? 1 : 0, v, k)), offset: /** @type {number[]} */ (op.offset).map((v) => v * k) };
  if (op.type === 'cdl') {
    return { ...op, slope: /** @type {number[]} */ (op.slope).map((v) => between(1, v, k)), offset: /** @type {number[]} */ (op.offset).map((v) => v * k), power: /** @type {number[]} */ (op.power).map((v) => between(1, v, k)), saturation: between(1, /** @type {number} */ (op.saturation), k) };
  }
  if (op.type === 'lut1d') { const n = /** @type {number} */ (op.size); return { ...op, values: /** @type {ArrayLike<number>} */ (op.values).length === n * 3 ? Array.from(/** @type {ArrayLike<number>} */ (op.values), (v, i) => between(Math.floor(i / 3) / (n - 1), v, k)) : op.values }; }
  return op;
}

/** What a file of a grade does. `layer`: in the working space; `blend`: how much of it is done, 0–1 (an imported LUT's). @typedef {{ name: string, layer: boolean, ops: ColorOp[], blend?: number }} GradeStep */

/**
 * The files `files` (movingChain's `then`, each with its text; an own layer that is not there yet: null; `own`, its number) as they are
 * when the color's numbers say `now`: each one's operations.
 * @param {readonly { name: string, url?: string, own?: number | boolean, text: string | null }[]} files @param {ColorNow} now @returns {GradeStep[]}
 */
export function gradeAt(files, now) {
  return files.map(({ name, url, own, text }) => {
    const layer = roleOf(url ?? name) === 'layer';
    /* put out, it does nothing, whatever its numbers say */
    if (own && isOff(text)) return { name, layer, ops: [] };
    if (own) return { name, layer, ops: parseColorTransform(withColor(text, ofLayer(now, own), name.replace(/\.ctf$/i, '')), name) };
    const ops = parseColorTransform(text ?? '', name);
    const worn = now.filter ? filterOfUrl(name) : null;
    if (worn) return { name, layer, ops: ops.map((op) => softened(op, worn.amount > 0 ? Math.min(1, Math.max(0, now.filter[0] / 100)) / worn.amount : 0)) };
    if (now.lut && url && isImportedLut(url)) return { name, layer, ops, blend: Math.min(1, Math.max(0, now.lut[0] / 100)) };
    return { name, layer, ops };
  });
}

/** @typedef {(v: Float64Array) => void} Change of an RGB triple, in place */
/** What a step does to a triple; null when nothing. @param {GradeStep} step @returns {Change | null} */
export function changeOf({ ops, blend }) {
  if (!ops.length || blend === 0) return null;
  const run = compile(ops), out = [0, 0, 0];
  if (blend == null || blend === 1) return (v) => { run(v[0], v[1], v[2], out); v[0] = out[0]; v[1] = out[1]; v[2] = out[2]; };
  return (v) => { run(v[0], v[1], v[2], out); for (let c = 0; c < 3; c++) v[c] += (out[c] - v[c]) * blend; };
}
const clamp01 = (/** @type {number} */ v) => (v > 0 ? (v < 1 ? v : 1) : 0);

/**
 * A grade some numbers of which move, to be baked at any of its moments: a table of `size`³ points, red fastest, as
 * ops.mjs bakes one. What the picture goes through before anything moves is worked out once. `picture`: a still's (what
 * the screen shows already, page-grade.mjs: no input and output, its layers reached by the sRGB curve).
 * @param {readonly { name: string, url?: string, own?: number | boolean, placed?: unknown, text: string | null }[]} files
 * @param {{ size?: number, picture?: boolean, hsl?: boolean }} [how]
 */
export function movingGrade(files, { size = 33, picture = false, hsl } = {}) {
  const cct = picture && !files.some((f) => f.placed != null) && (hsl ?? stillHasHsl(files));
  const used = picture ? files.filter((f) => !leftOut(f.name)) : [...files];
  const moves = (/** @type {typeof files[number]} */ f, /** @type {ColorNow} */ now) => Boolean(f.own || (now.filter && filterOfUrl(f.name)) || (now.lut && f.url && isImportedLut(f.url)));
  /** The picture's points after `count` of the files, which do not move. @type {{ count: number, at: Float64Array, working: boolean } | null} */
  let start = null;
  const run = (/** @type {Float64Array} */ at, /** @type {GradeStep[]} */ steps, /** @type {boolean} */ working) => {
    const v = new Float64Array(3), three = [0, 0, 0];
    /** @type {Change[]} */
    const changes = [];
    let inside = working;
    for (const step of steps) {
      if (picture && step.layer !== inside && step.ops.length) {
        changes.push(step.layer ? (p) => { intoWorking(p[0], p[1], p[2], three); p[0] = three[0]; p[1] = three[1]; p[2] = three[2]; } : outOfWorking);
        inside = step.layer;
      }
      const change = changeOf(step);
      if (change) changes.push(change);
    }
    for (let n = 0; n < at.length; n += 3) {
      v[0] = at[n]; v[1] = at[n + 1]; v[2] = at[n + 2];
      for (const change of changes) change(v);
      at[n] = v[0]; at[n + 1] = v[1]; at[n + 2] = v[2];
    }
    return inside;
  };
  const grid = () => {
    const [lo, hi] = cct ? PICTURE_CCT_RANGE : [0, 1];
    const axis = Array.from({ length: size }, (_, i) => lo + (hi - lo) * i / (size - 1));
    const at = new Float64Array(size ** 3 * 3);
    let k = 0;
    for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++) { at[k++] = axis[r]; at[k++] = axis[g]; at[k++] = axis[b]; }
    return at;
  };
  return {
    size,
    ...(cct ? { domain: 'cct', range: [...PICTURE_CCT_RANGE] } : {}),
    /** @param {ColorNow} now @returns {Float32Array<ArrayBuffer>} */
    at(now) {
      const first = used.findIndex((f) => moves(f, now)), count = first < 0 ? used.length : first;
      if (start?.count !== count) {
        const at = grid();
        start = { count, at, working: run(at, gradeAt(used.slice(0, count), {}), cct) };
      }
      const at = Float64Array.from(start.at);
      const inside = run(at, gradeAt(used.slice(count), now), start.working);
      const v = new Float64Array(3), data = new Float32Array(at.length);
      for (let n = 0; n < at.length; n += 3) {
        v[0] = at[n]; v[1] = at[n + 1]; v[2] = at[n + 2];
        if (inside && !cct) outOfWorking(v);
        if (!inside && cct) intoWorking(v[0], v[1], v[2], v);
        for (let c = 0; c < 3; c++) data[n + c] = picture && !cct ? clamp01(v[c]) : v[c];
      }
      return data;
    },
  };
}
