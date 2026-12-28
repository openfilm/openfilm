// @ts-check
/**
 * The colors a layer of a grade works on, when not all of them: those near one color, picked in the picture. Kept in the
 * layer's own file as an `<Info name="key">`, which a program that knows nothing of it passes over:
 *
 *   <Info name="key" color="0.42 0.35 0.31" hue="15" saturation="40" brightness="60" soft="30" invert="true" />
 *
 *   color        the color in the layer's own space (ACEScct), as the picture comes to the layer
 *   hue, saturation, brightness
 *                how far from it still counts, each 0–100 (100: all of them)
 *   soft         how gradually it ends past that, 0–100
 *   invert       every other color instead
 *
 * Where a color counts for so much (0–1), the layer does so much of what it does to it (ops.mjs `keyed`): in the table a
 * grade is baked into as in any other reading of the file, so a copy, a preview and an export have it alike.
 */
import { elementsOf, newCtf } from './edit.mjs';

/** @typedef {{ color: [number, number, number], hue: number, saturation: number, brightness: number, soft: number, invert: boolean }} ColorKey */
/** How far each goes, and what a color picked starts with. */
export const KEY_RANGES = /** @type {const} */ (['hue', 'saturation', 'brightness']);
export const KEY_PLAIN = Object.freeze({ hue: 15, saturation: 40, brightness: 60, soft: 30, invert: false });

const NAME = 'key';
/** What 100 is, of a color's strength and of its light, in ACEScct: from grey to about the strongest a screen shows, from its black to its white. */
const STRONG = 0.3, LIGHT = 0.5;
/** What a softness of 100 adds past each range, as a part of all of it; and the least, so that a table of 33 a side has no steps. */
const SOFT = 0.5, LEAST = 0.035;
const LUMA = [0.2126, 0.7152, 0.0722];

const within = (/** @type {number} */ v) => Math.min(100, Math.max(0, v));
const smooth = (/** @type {number} */ k) => { const t = k < 0 ? 0 : k > 1 ? 1 : k; return t * t * (3 - 2 * t); };

/** A key by its attributes (their names in small letters); null when they say none. @param {Record<string, string | undefined>} attrs @returns {ColorKey | null} */
export function keyFrom(attrs) {
  const color = (attrs.color ?? '').trim().split(/\s+/).map(Number);
  if (color.length !== 3 || !color.every(Number.isFinite)) return null;
  const n = (/** @type {'hue' | 'saturation' | 'brightness' | 'soft'} */ name) => { const v = Number(attrs[name]); return attrs[name] != null && Number.isFinite(v) ? within(v) : KEY_PLAIN[name]; };
  return { color: /** @type {[number, number, number]} */ (color), hue: n('hue'), saturation: n('saturation'), brightness: n('brightness'), soft: n('soft'), invert: attrs.invert === 'true' };
}

/** The colors layer `text` works on; null: all of them. @param {string | null | undefined} text @returns {ColorKey | null} */
export function keyOf(text) {
  const el = text ? elementsOf(text).find((e) => e.tag === 'Info' && e.name === NAME) : null;
  if (!text || !el) return null;
  return keyFrom(Object.fromEntries([...text.slice(el.from, text.indexOf('>', el.from)).matchAll(/([\w-]+)\s*=\s*"([^"]*)"/g)].map((m) => [m[1].toLowerCase(), m[2]])));
}

const num = (/** @type {number} */ v) => String(Number(v.toPrecision(5)));
/** Layer `text` working on `key`'s colors alone (null: on all of them again); the rest of it as it was. @param {string | null | undefined} text @param {ColorKey | null} key @param {string} [id] */
export function withKey(text, key, id = 'shot') {
  let out = text ?? newCtf(id);
  const had = elementsOf(out).find((e) => e.tag === 'Info' && e.name === NAME);
  if (had) {
    const from = out.lastIndexOf('\n', had.from - 1) + 1, end = out[had.to] === '\n' ? had.to + 1 : had.to;
    out = out.slice(0, /^[ \t]*$/.test(out.slice(from, had.from)) ? from : had.from) + out.slice(end);
  }
  const open = /<ProcessList\b[^>]*>[ \t]*\n?/i.exec(out);
  if (!key || !open) return out;
  const at = open.index + open[0].length;
  const said = `    <Info name="${NAME}" color="${key.color.map(num).join(' ')}" ${[...KEY_RANGES, /** @type {const} */ ('soft')].map((n) => `${n}="${num(within(key[n]))}"`).join(' ')}${key.invert ? ' invert="true"' : ''} />\n`;
  return `${out.slice(0, at)}${open[0].endsWith('\n') ? '' : '\n'}${said}${out.slice(at)}`;
}

/** A color's hue (radians), how strong it is and how light. @param {number} r @param {number} g @param {number} b */
function parts(r, g, b) {
  const x = (2 * r - g - b) / 2, y = (Math.sqrt(3) * (g - b)) / 2;
  return { hue: Math.atan2(y, x), strong: Math.hypot(x, y), light: LUMA[0] * r + LUMA[1] * g + LUMA[2] * b };
}

/** How much each color counts for `key`, 0–1. @param {ColorKey} key @returns {(r: number, g: number, b: number) => number} */
export function keyWeight(key) {
  const its = parts(...key.color), soft = Math.max(LEAST, (key.soft / 100) * SOFT);
  /* what is nearly grey has a hue by chance: picked, it is known by the rest; elsewhere it is no color of this hue */
  const hued = key.hue < 100 && its.strong > 0.02;
  const by = (/** @type {number} */ far, /** @type {number} */ range) => (range >= 100 ? 1 : 1 - smooth((far - range / 100) / soft));
  return (r, g, b) => {
    const p = parts(r, g, b);
    let k = by(Math.abs(p.strong - its.strong) / STRONG, key.saturation) * by(Math.abs(p.light - its.light) / LIGHT, key.brightness);
    if (hued && k > 0) {
      const turn = Math.abs(p.hue - its.hue), far = Math.min(turn, 2 * Math.PI - turn) / Math.PI;
      k *= by(far, key.hue) * smooth(p.strong / (0.35 * its.strong));
    }
    return key.invert ? 1 - k : k;
  };
}
