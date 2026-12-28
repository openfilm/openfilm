// @ts-check
/**
 * Where in the picture a layer of a clip's color works (SPEC.md §1, `--of-place`): in a shape, or on the people in it;
 * inverted, everywhere else. Said in the clip's style, a name and its numbers by theirs:
 *
 *   --of-place: ellipse x 50 y 40 w 30 h 45 rotate 10 feather 20
 *   --of-place-2: person feather 15 invert
 *
 * The shapes, and what their numbers are, are a mask's (clip-mask.mjs), but of the clip's own picture, not of its box (it
 * stays on what it was put on however the clip is framed): % of the picture across and down, the feather and a
 * rectangle's radius of its shorter side, a shape drawn by hand by its `path`. Each number may move by keyframes of
 * its own (film-doc.mjs, `--color-place-x`…). What is drawn of it: layer-mask.mjs.
 *
 * Pure: no DOM, so a host in Node and the editor read and write it alike.
 */
import { MASK_FIELDS, MASK_SHAPES, clampMask } from './clip-mask.mjs';
import { LAYERS, MASK_NUMBERS, declarations, inLayer } from './film-doc.mjs';
import { isMaskPath } from './mask-path.mjs';

/** A layer's place: a mask's shape, or `person` (of whose numbers only the feather is anything). @typedef {Omit<import('./clip-mask.mjs').Mask, 'shape'> & { shape: import('./clip-mask.mjs').MaskShape | 'person' }} Place */

/** What names a layer's place, in a style. */
export const PLACED = /--of-place\b/;
/** How soft the edge of people is when nothing says. */
export const PERSON_FEATHER = 10;
const PLAIN = Object.freeze({ x: 50, y: 50, w: 50, h: 50, rotate: 0, feather: 0, radius: 0 });
const round = (/** @type {number} */ n) => { const v = Math.round(n * 100) / 100; return Object.is(v, -0) ? 0 : v; };

/** The place a value of `--of-place` says; null: none, or none that is known (the layer works everywhere). @param {string | null | undefined} value @returns {Place | null} */
export function placeOf(value) {
  const text = value?.trim();
  if (!text) return null;
  const quoted = /\bpath\s+(["'])(.*?)\1/.exec(text), path = quoted?.[2];
  const words = (quoted ? text.replace(quoted[0], ' ') : text).split(/\s+/).filter(Boolean);
  const shape = /** @type {Place['shape']} */ (words.shift());
  if (shape !== 'person' && !MASK_SHAPES.includes(shape)) return null;
  if (shape === 'pen' && !(path && isMaskPath(path))) return null;
  /** @type {Place} */
  const place = { ...PLAIN, ...(shape === 'person' ? { feather: PERSON_FEATHER } : {}), shape, invert: false, ...(shape === 'pen' ? { path } : {}) };
  for (let i = 0; i < words.length; i++) {
    if (words[i] === 'invert') { place.invert = true; continue; }
    const name = /** @type {typeof MASK_NUMBERS[number]} */ (words[i]), n = Number(words[++i]);
    if (!MASK_NUMBERS.includes(name) || !Number.isFinite(n)) return null;
    place[name] = n;
  }
  return inRange(place);
}
/** A place with its numbers in range (how round a rectangle may be goes by the box it is drawn in: layer-mask.mjs). @param {Place} place @returns {Place} */
export function inRange(place) {
  if (place.shape === 'person') return { ...place, feather: Math.min(100, Math.max(0, place.feather)) };
  return { ...clampMask(/** @type {import('./clip-mask.mjs').Mask} */ (place)), radius: MASK_FIELDS[place.shape].radius ? Math.min(100, Math.max(0, place.radius)) : 0 };
}

/** The value that says `place`; null for none. @param {Place | null} place @returns {string | null} */
export function placeCss(place) {
  if (!place) return null;
  const { shape } = place, fields = shape === 'person' ? null : MASK_FIELDS[shape];
  const has = { x: fields, y: fields, w: fields?.size === 'box', h: fields?.size, rotate: fields?.rotate && place.rotate, feather: shape === 'person' || place.feather, radius: fields?.radius && place.radius };
  const numbers = MASK_NUMBERS.filter((n) => has[n]).map((n) => `${n} ${round(place[n])}`);
  return [shape, ...numbers, ...(shape === 'pen' && place.path ? [`path "${place.path}"`] : []), ...(place.invert ? ['invert'] : [])].join(' ');
}

/** The property a layer's place is said by. @param {number} layer */
export const placeProp = (layer) => `--of-${inLayer('place', layer)}`;

/** The layers of a style that have a place, each its own, in the order of their numbers. @param {unknown} style @returns {Map<number, Place>} */
export function placesOf(style) {
  /** @type {Map<number, Place>} */
  const out = new Map();
  if (typeof style !== 'string' || !PLACED.test(style)) return out;
  const said = new Map(declarations(style));
  for (let n = 1; n <= LAYERS; n++) { const place = placeOf(said.get(placeProp(n))); if (place) out.set(n, place); }
  return out;
}

/** A layer's place with the numbers its keyframes say now, by their names (`now`: colorMotion's) in the place of its own. @param {Place} place @param {Record<string, readonly number[]>} now @param {number} layer @returns {Place} */
export function placeAt(place, now, layer) {
  let next = place;
  for (const n of MASK_NUMBERS) { const v = now[inLayer(`place-${n}`, layer)]?.[0]; if (v != null) next = { ...next, [n]: v }; }
  return next === place ? place : inRange(next);
}
