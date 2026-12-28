// @ts-check
/**
 * A clip's color as its keyframes move it (SPEC.md §1, `--color-exposure`…; what each part is: openfilm's
 * color/moving.mjs). CSS eases the numbers, but a grade is a table, and one takes a while to work out: so a film's page
 * has one worked out at a few moments of the move, and draws each moment between two of them as so much of one and so
 * much of the other. Which moments, and what the color is at each, is read here from the clip's own animations and the
 * film's keyframes, as CSS would have it; pure, so that a host in Node reads the same.
 */
import { colorCount as countOf, eased, layered, lutsOf } from './film-doc.mjs';
import { animationsOf, stopsOf } from './clip-motion.mjs';
import { movingChain, ownIn } from './color/chain.mjs';
import { placeAt, placesOf } from './layer-place.mjs';

/** Whether some CSS says a part of a color. */
export const COLOR_MOVES = /--color-[a-z]/;
/** Whether numbers can be `part`'s. @param {string} part @param {number[]} v */
const fits = (part, v) => { const n = countOf(part); return n != null && v.every(Number.isFinite) && (n ? v.length === n : v.length >= 4 && v.length % 2 === 0); };

/**
 * The parts of a clip's color that the film's keyframes its style names move, by their names; none.
 * @param {{ style?: unknown } | null | undefined} clip @param {Record<string, string> | null | undefined} keyframes @returns {string[]}
 */
export function movedColor(clip, keyframes) {
  const style = clip?.style;
  if (typeof style !== 'string' || !keyframes || !style.includes('animation')) return [];
  const parts = new Set();
  for (const entry of animationsOf(style)) {
    const name = entry.split(/\s+/).find((word) => Object.hasOwn(keyframes, word));
    if (name && COLOR_MOVES.test(keyframes[name])) for (const [, part] of keyframes[name].matchAll(/--color-([a-z-]+(?:-\d)?)\s*:/g)) if (countOf(part) != null) parts.add(part);
  }
  return [...parts];
}

/** Whether a part of a color is a number of where one of its layers works, not of the color itself. @param {string} part */
export const isPlacePart = (part) => part.startsWith('place-');
/** @typedef {import('./layer-place.mjs').Place} Place */
/**
 * The layers of a clip's own color that work in a part of its picture alone, each with its place, by their numbers
 * (SPEC.md `--of-place`): those that are in its grade.
 * @param {{ id?: string, style?: unknown } | null | undefined} clip @param {readonly string[]} [luts] @returns {Map<number, Place>}
 */
export function placedLayers(clip, luts = lutsOf(clip)) {
  const places = placesOf(clip?.style);
  for (const n of places.keys()) if (!ownIn(luts, clip?.id ?? '', n)) places.delete(n);
  return places;
}

/**
 * The LUTs the copy a host makes of a video clip is graded by (seekable.mjs): all of its grade's; or, while its color
 * moves or a layer of it has a place, only what its picture goes through before anything of the kind (color/chain.mjs
 * movingChain), the rest being drawn for each moment.
 * @param {{ id?: string, style?: unknown, src?: unknown } | null | undefined} clip @param {Record<string, string> | null | undefined} keyframes @returns {string[]}
 */
export function copyLutsOf(clip, keyframes) {
  const luts = lutsOf(clip), parts = movedColor(clip, keyframes).filter((part) => !isPlacePart(part)), placed = [...placedLayers(clip, luts).keys()];
  return parts.length || placed.length ? movingChain(luts, clip?.id ?? '', parts, placed).first : luts;
}

/** What a color says at a moment: its parts that move, each its numbers. @typedef {Record<string, number[]>} ColorNow */
/** @typedef {{ parts: string[], times: number[], at: (t: number) => ColorNow, places: (t: number) => ColorNow }} ColorMotion `times`: the seconds of the clip a table is worked out at, in order; `at`: what the color's numbers say then, `places`, those of where its layers work (drawn for each picture, in no table) */
/** A color that stands still. @type {ColorMotion} */
export const STILL_COLOR = Object.freeze({ parts: [], times: [0], at: () => ({}), places: () => ({}) });
/** Where each of a clip's layers with a place works at its second `t`. @param {ReadonlyMap<number, Place>} places @param {ColorMotion} motion @param {number} t @returns {Map<number, Place>} */
export function placesNow(places, motion, t) {
  const now = motion.places(t);
  return new Map([...places].map(([n, place]) => [n, placeAt(place, now, n)]));
}
/** @typedef {{ name: string, duration: number, delay: number, ease: string | undefined, count: number, back: 'normal' | 'reverse' | 'alternate' | 'alternate-reverse', before: boolean, after: boolean }} Entry */
/** @typedef {{ at: number, v: number[], ease?: string }} Stop */

const TIME = /^(-?(?:\d+\.?\d*|\.\d+))(ms|s)$/;
const seconds = (/** @type {string} */ word) => { const m = TIME.exec(word); return m ? Number(m[1]) * (m[2] === 'ms' ? 0.001 : 1) : null; };
/** A delay from the clip's end: `calc(var(--clip-length) - .6s)`. */
const FROM_END = /^calc\(\s*var\(--clip-length\)\s*-\s*(\S+?)\s*\)$/;

/** The words of a value, brackets kept whole. @param {string} text */
function words(text) {
  /** @type {string[]} */
  const out = [];
  let depth = 0, cur = '';
  for (const ch of text) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (/\s/.test(ch) && depth === 0) { if (cur) out.push(cur); cur = ''; } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

const EASE_WORDS = new Set(['linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out', 'step-start', 'step-end']);
const CSS_EASE = /** @type {Record<string, string>} */ ({ ease: 'cubic-bezier(0.25, 0.1, 0.25, 1)', 'step-end': 'steps(1, end)' });

/** One entry of an `animation`, read as CSS reads it. @param {string} text @param {number} length the clip's, s @returns {Entry | null} */
export function entryOf(text, length) {
  /** @type {Entry} */
  const out = { name: '', duration: 0, delay: 0, ease: 'ease', count: 1, back: 'normal', before: false, after: false };
  let times = 0;
  for (const word of words(text)) {
    const fromEnd = FROM_END.exec(word);
    const s = fromEnd ? length - (seconds(fromEnd[1]) ?? 0) : seconds(word);
    if (s != null) { if (times++) out.delay = s; else out.duration = s; continue; }
    if (EASE_WORDS.has(word) || /^(?:cubic-bezier|steps|linear)\(/.test(word)) { out.ease = word; continue; }
    if (word === 'infinite') { out.count = Infinity; continue; }
    if (/^\d*\.?\d+$/.test(word)) { out.count = Number(word); continue; }
    if (word === 'normal' || word === 'reverse' || word === 'alternate' || word === 'alternate-reverse') { out.back = word; continue; }
    if (word === 'both' || word === 'forwards' || word === 'backwards') { out.before = word !== 'forwards'; out.after = word !== 'backwards'; continue; }
    if (word === 'running' || word === 'paused') continue;
    if (word !== 'none' && !out.name) out.name = word;
  }
  return out.name && out.duration > 0 ? out : null;
}

const ease = (/** @type {string | undefined} */ name, /** @type {number} */ k) => (name === 'step-start' ? 1 : eased(name && CSS_EASE[name] ? CSS_EASE[name] : name, k));

/** The times a style's own `prop` gives its animations one after another; null when it has none. @param {string} style @param {string} prop */
function timesSaid(style, prop) {
  const said = new RegExp(`(?:^|;)\\s*${prop}\\s*:([^;]+)`, 'i').exec(style)?.[1].split(',').map((word) => seconds(word.trim()));
  return said?.length && said.every((s) => s != null) ? /** @type {number[]} */ (said) : null;
}

/** Where an entry is at the clip's second `t`: 0–1 of its keyframes; null when it says nothing then. @param {Entry} e @param {number} t */
function progress(e, t) {
  const whole = e.duration * e.count;
  let local = t - e.delay;
  if (local < 0) { if (!e.before) return null; local = 0; }
  if (local >= whole) { if (!e.after) return null; local = whole; }
  let turn = Math.floor(local / e.duration), k = local / e.duration - turn;
  /* the very end of a turn that ends it is that turn's end, not the next one's start */
  if (local === whole && k === 0 && turn > 0) { turn -= 1; k = 1; }
  const backwards = e.back === 'reverse' || (e.back === 'alternate' && turn % 2 === 1) || (e.back === 'alternate-reverse' && turn % 2 === 0);
  return backwards ? 1 - k : k;
}

/** The keyframes' values of one part at `k` (0–1). Of another length (a curve with a point more), one goes over to the other half way, as CSS does it. @param {Stop[]} stops @param {number} k @param {string | undefined} own the animation's easing */
function valueAt(stops, k, own) {
  if (k <= stops[0].at) return stops[0].v;
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i], b = stops[i + 1];
    if (k > b.at) continue;
    const f = b.at > a.at ? ease(a.ease ?? own, (k - a.at) / (b.at - a.at)) : 1;
    if (a.v.length !== b.v.length) return f < 0.5 ? a.v : b.v;
    return a.v.map((v, n) => v + (b.v[n] - v) * f);
  }
  return stops[stops.length - 1].v;
}

/** How far a part goes in one step between two tables (what is between is drawn straight), and the most steps from one keyframe to the next, or in all. */
const STEP = /** @type {Record<string, number>} */ ({ exposure: 0.35 }), STEP_OF = 20, WHEEL_STEP = 0.05, CURVE_STEP = 0.08;
const MOST_BETWEEN = 12, MOST = 240;
const stepOf = (/** @type {string} */ part) => STEP[layered(part).part] ?? (countOf(part) === 0 ? CURVE_STEP : countOf(part) === 1 ? STEP_OF : WHEEL_STEP);

/**
 * The color of `clip` as it moves over its `length` seconds; null when nothing of it does. A part said twice goes by the
 * later animation, as in CSS.
 * @param {{ style?: unknown } | null | undefined} clip @param {Record<string, string> | null | undefined} keyframes @param {number} length @returns {ColorMotion | null}
 */
export function colorMotion(clip, keyframes, length) {
  const style = clip?.style;
  if (typeof style !== 'string' || !keyframes || !style.includes('animation')) return null;
  /** @type {{ entry: Entry, parts: Map<string, Stop[]> }[]} */
  const moves = [];
  /* said again by themselves after it (a clip's whole file drawn for another editor: server/exports.mjs) */
  const durations = timesSaid(style, 'animation-duration'), delays = timesSaid(style, 'animation-delay');
  for (const [i, text] of animationsOf(style).entries()) {
    const entry = entryOf(text, length), body = entry && Object.hasOwn(keyframes, entry.name) ? keyframes[entry.name] : null;
    if (!entry || !body || !COLOR_MOVES.test(body)) continue;
    if (durations) entry.duration = durations[i % durations.length];
    if (delays) entry.delay = delays[i % delays.length];
    if (!(entry.duration > 0)) continue;
    /** @type {Map<string, Stop[]>} */
    const parts = new Map();
    for (const { pct, d } of stopsOf(body)) {
      for (const [prop, value] of Object.entries(d)) {
        const part = prop.startsWith('--color-') ? prop.slice(8) : '';
        const v = part ? value.trim().split(/\s+/).map(Number) : [];
        if (!part || !fits(part, v)) continue;
        const list = parts.get(part) ?? [];
        /* the same moment said again: the later one */
        if (list.at(-1)?.at === pct / 100) list.pop();
        list.push({ at: pct / 100, v, ...(d['animation-timing-function'] ? { ease: d['animation-timing-function'].trim() } : {}) });
        parts.set(part, list);
      }
    }
    if (parts.size) moves.push({ entry, parts });
  }
  if (!moves.length) return null;
  const said = (/** @type {typeof moves} */ its) => (/** @type {number} */ t) => {
    /** @type {ColorNow} */
    const now = {};
    for (const { entry, parts } of its) {
      const k = progress(entry, t);
      if (k != null) for (const [part, stops] of parts) now[part] = valueAt(stops, k, entry.ease);
    }
    return now;
  };
  const only = (/** @type {boolean} */ place) => moves.map(({ entry, parts }) => ({ entry, parts: new Map([...parts].filter(([part]) => isPlacePart(part) === place)) })).filter(({ parts }) => parts.size);
  const color = only(false), at = said(color);
  return { parts: [...new Set(color.flatMap(({ parts }) => [...parts.keys()]))], times: color.length ? timesOf(color, at, Math.max(0, length)) : [0], at, places: said(only(true)) };
}

/** @param {{ entry: Entry, parts: Map<string, Stop[]> }[]} moves @param {(t: number) => ColorNow} at @param {number} length */
function timesOf(moves, at, length) {
  /* every keyframe the clip comes to, on each of its turns, and where an animation begins and ends */
  const corners = new Set([0, length]);
  const put = (/** @type {number} */ t) => { if (t > 0 && t < length && corners.size < MOST) corners.add(Math.round(t * 1e5) / 1e5); };
  for (const { entry: e, parts } of moves) {
    const stops = new Set([...parts.values()].flatMap((list) => list.map((s) => s.at)));
    const turns = Math.min(e.count, Math.ceil(Math.max(0, length - e.delay) / e.duration));
    /* an animation that says nothing before it begins, or after it ends: the color jumps there */
    if (!e.before && e.delay > 0) put(e.delay - 1e-4);
    if (!e.after) put(e.delay + e.duration * e.count - 1e-4);
    put(e.delay); put(e.delay + e.duration * e.count);
    for (let turn = 0; turn < turns && corners.size < MOST; turn++) for (const s of [0, ...stops, 1]) { put(e.delay + (turn + s) * e.duration); put(e.delay + (turn + 1 - s) * e.duration); }
  }
  const sorted = [...corners].sort((a, b) => a - b);
  const room = Math.max(1, Math.floor(MOST / sorted.length));
  const out = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1], b = sorted[i];
    /* how many steps the most moving part takes from one to the other, looked at on the way (it may go there and back) */
    let steps = 1, before = at(a);
    const far = (/** @type {ColorNow} */ x, /** @type {ColorNow} */ y) => Math.max(0, ...Object.keys(y).map((part) => (x[part]?.length === y[part].length ? Math.max(...y[part].map((v, n) => Math.abs(v - x[part][n]))) / stepOf(part) : 0)));
    let gone = 0;
    for (let n = 1; n <= 8; n++) { const now = at(a + ((b - a) * n) / 8); gone += far(before, now); before = now; }
    steps = Math.min(MOST_BETWEEN, room, Math.max(1, Math.ceil(gone)));
    for (let n = 1; n <= steps; n++) out.push(n === steps ? b : a + ((b - a) * n) / steps);
  }
  return out;
}

/**
 * Between which two of a color's `times` second `t` is, and how far on (0–1). Before the first or after the last: there.
 * @param {readonly number[]} times @param {number} t @returns {[number, number, number]}
 */
export function betweenTimes(times, t) {
  if (!(t > times[0])) return [0, 0, 0];
  const last = times.length - 1;
  if (t >= times[last]) return [last, last, 0];
  let lo = 0, hi = last;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (times[mid] <= t) lo = mid; else hi = mid; }
  return [lo, hi, (t - times[lo]) / (times[hi] - times[lo])];
}
