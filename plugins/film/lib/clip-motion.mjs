// @ts-check
/**
 * A clip's keyframes as Studio writes them (SPEC §1: a clip moves by CSS animation on its own time). Each property
 * that has keyframes is one animation of the clip, by `@keyframes <clip id>--<property>` in the film's <style>, its
 * keyframes at seconds of the clip (a keyframe's easing is how it goes on to the next one), so a property moves on its
 * own as a track of an animation editor does, and trimming the clip's end leaves its keyframes where they are:
 *
 *   @keyframes intro--scale { 0% { scale: 1; animation-timing-function: ease-out } 100% { scale: 1.2 } }
 *   <video id="intro" style="animation: intro--scale 2.5s linear both">
 *
 * Animations of other names (a preset's, an agent's own) are the clip's too, kept as they are. Pure: no DOM, so the
 * server's edits and the editor read and write keyframes alike.
 */
import { COLOR_NUMBERS, EASES, EFFECTS, FINISH, LAYERS, colorCount as countOf, declarations, eased, inLayer } from './film-doc.mjs';
import { braceBlocks } from './text-scan.mjs';

/* the easings a keyframe offers, and how far one has gone: film-doc's, which a volume point's curve shares */
export { EASES, EFFECTS, eased };

/** What Studio keys of a clip's Transform, and how a value of each is written. */
export const MOTION_PROPS = /** @type {const} */ (['translate', 'scale', 'rotate', 'opacity']);
/** @typedef {typeof MOTION_PROPS[number]} MotionProp */
export const EFFECT_PROPS = /** @type {(keyof typeof EFFECTS)[]} */ (Object.keys(EFFECTS));
/** @typedef {keyof typeof EFFECTS} EffectProp */
/** The numbers of a clip's mask, each by its own keyframes (film-doc's MASK_NUMBERS: `--mask-x`, …). */
export const MASK_PROPS = /** @type {const} */ (['mask-x', 'mask-y', 'mask-w', 'mask-h', 'mask-rotate', 'mask-feather', 'mask-radius']);
/** @typedef {typeof MASK_PROPS[number]} MaskProp */
/** The numbers of the layers put over a clip's first (film-doc's LAYERS). */
const OVER = Array.from({ length: LAYERS - 1 }, (_, i) => i + 2);
/** @typedef {`color-${keyof typeof COLOR_NUMBERS}` | `color-${keyof typeof COLOR_NUMBERS}-${number}`} ColorProp */
/** The parts of a clip's color, each by its own keyframes (film-doc's COLOR_NUMBERS: `--color-exposure`, …), those of its first layer, then of each put over it (`--color-exposure-2`). */
export const COLOR_PROPS = /** @type {ColorProp[]} */ ([1, ...OVER].flatMap((n) => Object.keys(COLOR_NUMBERS).filter((name) => n === 1 || (name !== 'filter' && name !== 'lut')).map((name) => `color-${inLayer(name, n)}`)));
/** @typedef {`of-${keyof typeof FINISH}` | `of-${keyof typeof FINISH}-${number}`} FinishProp */
/** A picture's finish, each number by its own keyframes (film-doc's FINISH: `--of-grain`, …), a layer after another too. */
export const FINISH_PROPS = /** @type {FinishProp[]} */ ([1, ...OVER].flatMap((n) => Object.keys(FINISH).map((name) => `of-${inLayer(name, n)}`)));
/** Everything a clip's keyframes move. */
export const KEYED_PROPS = /** @type {readonly (MotionProp | EffectProp | MaskProp | ColorProp | FinishProp)[]} */ ([...MOTION_PROPS, ...EFFECT_PROPS, ...MASK_PROPS, ...COLOR_PROPS, ...FINISH_PROPS]);
/** @typedef {MotionProp | EffectProp | MaskProp | ColorProp | FinishProp} KeyedProp */
const KEYED = new Set(/** @type {readonly string[]} */ (KEYED_PROPS));
const isEffect = (/** @type {string} */ prop) => prop in EFFECTS;
/* those whose custom property is their name */
const isNumber = (/** @type {string} */ prop) => /^(?:mask|color|of)-/.test(prop);
/** How many numbers a part of a color is (0: a curve's); any other property: 1. */
const colorCount = (/** @type {string} */ prop) => (prop.startsWith('color-') ? /** @type {number} */ (countOf(prop.slice(6))) : 1);
/** The CSS property a keyframe of `prop` sets. */
export const cssProp = (/** @type {KeyedProp} */ prop) => (isEffect(prop) ? `--fx-${prop}` : isNumber(prop) ? `--${prop}` : prop);
/** A value: translate is [x, y] in stage px, scale a factor, rotate degrees, opacity 0–1; a color's wheel its numbers, a
    curve its points' x and y in turn. */
/** @typedef {number | number[]} MotionValue */
/** @typedef {{ t: number, v: MotionValue, ease?: string }} Key */
/** @typedef {Partial<Record<KeyedProp, Key[]>>} Motion */

/** What each property is when it has no keyframes. */
export const MOTION_REST = /** @type {Record<KeyedProp, MotionValue>} */ (/** @type {unknown} */ ({
  translate: /** @type {[number, number]} */ ([0, 0]), scale: 1, rotate: 0, opacity: 1,
  ...Object.fromEntries(EFFECT_PROPS.map((p) => [p, EFFECTS[p].rest])),
  /* what a mask or a color has where nothing moves it is its own: its keyframes' first value is said by who sets it */
  ...Object.fromEntries(MASK_PROPS.map((p) => [p, 0])),
  ...Object.fromEntries(COLOR_PROPS.map((p) => [p, colorCount(p) === 1 ? (p === 'color-filter' || p === 'color-lut' ? 100 : 0) : colorCount(p) ? Array(colorCount(p)).fill(1) : [0, 0, 1, 1]])),
  ...Object.fromEntries(FINISH_PROPS.map((p) => [p, 0])),
}));

export const motionName = (/** @type {string} */ clip, /** @type {KeyedProp} */ prop) => `${clip}--${prop}`;
const round = (/** @type {number} */ n, d = 4) => Math.round(n * 10 ** d) / 10 ** d;

/** A value as CSS. */
function css(/** @type {KeyedProp} */ prop, /** @type {MotionValue} */ v) {
  if (isEffect(prop)) return `${round(/** @type {number} */ (v), 3)}${EFFECTS[/** @type {EffectProp} */ (prop)].unit}`;
  if (prop === 'translate') { const [x, y] = /** @type {[number, number]} */ (v); return `${round(x, 2)}px ${round(y, 2)}px`; }
  if (prop === 'rotate') return `${round(/** @type {number} */ (v), 3)}deg`;
  if (Array.isArray(v)) return v.map((n) => round(n)).join(' ');
  if (prop.startsWith('mask-')) return String(round(v, 3));
  return String(round(v, 4));
}
/** A value read from CSS (null: not one Studio writes). */
function valueOf(/** @type {KeyedProp} */ prop, /** @type {string} */ text) {
  const s = text.trim();
  if (prop === 'translate') {
    const m = /^(-?[\d.]+)px(?:\s+(-?[\d.]+)px)?$/.exec(s) ?? (s === '0' || s === 'none' ? ['', '0', '0'] : null);
    return m ? /** @type {[number, number]} */ ([Number(m[1]), Number(m[2] ?? 0)]) : null;
  }
  const count = colorCount(prop);
  if (count !== 1) {
    const list = s.split(/\s+/).map(Number);
    return list.every(Number.isFinite) && (count ? list.length === count : list.length >= 4 && list.length % 2 === 0) ? list : null;
  }
  const n = Number.parseFloat(s);
  return Number.isFinite(n) ? n : null;
}

/** The top-level parts of a CSS list (commas inside brackets kept). */
export function cssList(/** @type {string} */ text) {
  const out = [];
  let depth = 0, cur = '';
  for (const ch of text) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { if (cur.trim()) out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** A style's declarations, in order. */
const decls = (/** @type {string} */ style) => declarations(style).filter(([, v]) => v !== '');
const lastAnimation = (/** @type {string[][]} */ parts) => parts.findLast(([p]) => p === 'animation');
/** The `animation` of a style, as its entries. */
export function animationsOf(/** @type {string | undefined} */ style) {
  const found = lastAnimation(decls(style ?? ''));
  return found ? cssList(found[1]) : [];
}
/** A style with its `animation` set to these entries (none: taken out), the rest as it was. */
export function withAnimations(/** @type {string | undefined} */ style, /** @type {string[]} */ entries) {
  const parts = decls(style ?? '');
  /* Keep the shorthand in place so later longhands still override it. */
  if (entries.length) {
    const current = lastAnimation(parts);
    const value = entries.join(', ');
    if (current) current[1] = value;
    else parts.push(['animation', value]);
  }
  return parts.filter(([p]) => entries.length > 0 || p !== 'animation').map(([p, v]) => `${p}: ${v}`).join('; ');
}

/** A time in CSS (`.5s`, `250ms`), with what stands before it: not a part of a name (`fade2s`) or of a bracket's word. */
const CSS_TIME = /(^|[\s,(])(-?(?:\d+\.?\d*|\.\d+))(ms|s)(?=$|[\s,)])/g;

/**
 * A clip's style with every duration and delay of its `animation` divided by `factor` (its keyframes, at percentages
 * of a duration, follow; a delay from its end, `calc(var(--clip-length) - .6s)`, keeps to its end, the length being the
 * clip's own): the clip's own motion `factor` times as fast, as the whole film retimed (Cut's clip-retime) or a compound
 * clip at a speed taken apart (server/compound.mjs) has it. Null when it has no animation, or nothing in it is timed.
 * @param {string} style @param {number} factor @returns {string | null}
 */
export function retimedStyle(style, factor) {
  const entries = animationsOf(style);
  if (!entries.length) return null;
  const next = entries.map((e) => e.replace(CSS_TIME, (/** @type {string} */ _all, /** @type {string} */ before, /** @type {string} */ n, /** @type {string} */ unit) => {
    const v = Number(n) / factor;
    return `${before}${unit === 'ms' ? Math.round(v * 10) / 10 : Math.round(v * 1e4) / 1e4}${unit}`;
  }));
  return next.some((e, i) => e !== entries[i]) ? withAnimations(style, next) : null;
}

/** A keyframes body's stops: each percentage (`from` 0, `to` 100) with its declarations. */
export function stopsOf(/** @type {string} */ body) {
  const out = [];
  for (const [sel, block] of braceBlocks(body)) {
    const at = sel.split(',').map((s) => s.trim()).map((s) => (s === 'from' ? 0 : s === 'to' ? 100 : Number.parseFloat(s)));
    const d = Object.fromEntries(decls(block));
    for (const pct of at) if (Number.isFinite(pct)) out.push({ pct, d });
  }
  return out.sort((a, b) => a.pct - b.pct);
}

/** The easing Studio names, from CSS (a bezier of its own stays as written). */
const easeName = (/** @type {string | undefined} */ text) => {
  if (!text) return undefined;
  const t = text.trim().replace(/\s+/g, ' ');
  const named = Object.entries(EASES).find(([, v]) => v === t || v.replace(/ /g, '') === t.replace(/ /g, ''));
  return named ? (named[0] === 'linear' ? undefined : named[0]) : t;
};

/**
 * A clip's keyframes, read from its style's animations and the film's `@keyframes` (name → body): every property of
 * KEYED_PROPS it has an animation of, by its own name.
 * @param {{ id: string, style?: string }} clip @param {Record<string, string> | undefined} keyframes @returns {Motion}
 */
export function readMotion(clip, keyframes) {
  /** @type {Motion} */
  const motion = {};
  const own = motionName(clip.id, /** @type {KeyedProp} */ (''));
  for (const entry of animationsOf(clip.style)) {
    const [name, dur] = entry.split(/\s+/);
    const prop = name.startsWith(own) && KEYED.has(name.slice(own.length)) ? /** @type {KeyedProp} */ (name.slice(own.length)) : undefined;
    const body = prop && keyframes?.[name];
    const d = Number.parseFloat(dur ?? '');
    if (!prop || body == null || !(d > 0)) continue;
    /** @type {Key[]} */
    const keys = [];
    for (const { pct, d: ds } of stopsOf(body)) {
      if (ds[cssProp(prop)] == null) continue;
      const v = valueOf(prop, ds[cssProp(prop)]);
      if (v == null) continue;
      const t = round((pct / 100) * d);
      /* the 0% written to hold the first value before it (writeMotion) is no keyframe of the person's */
      if (keys.length && keys[keys.length - 1].t === t) continue;
      const ease = easeName(ds['animation-timing-function']);
      keys.push({ t, v, ...(ease ? { ease } : {}) });
    }
    if (pct0Only(keys, body)) keys.shift();
    if (keys.length) motion[prop] = keys;
  }
  return motion;
}
/* a 0% that only holds the first keyframe's value (marked so by writeMotion) */
function pct0Only(/** @type {Key[]} */ keys, /** @type {string} */ body) {
  return keys.length > 1 && /\/\*\s*held\s*\*\//.test(body) && keys[0].t === 0;
}

/**
 * The clip's keyframes written: its style (its own animations replaced, others kept, in their order) and the film's
 * `@keyframes` to set (null: to take away) by name: of its color and its finish, only those it moved by before.
 * @param {{ id: string, style?: string }} clip @param {Motion} motion
 * @returns {{ style: string, keyframes: Record<string, string | null> }}
 */
export function writeMotion(clip, motion) {
  const own = new Set(KEYED_PROPS.map((p) => motionName(clip.id, p)));
  const before = animationsOf(clip.style).map((e) => e.split(/\s+/)[0]);
  const others = animationsOf(clip.style).filter((e) => !own.has(e.split(/\s+/)[0]));
  const always = new Set([...MOTION_PROPS, ...EFFECT_PROPS, ...MASK_PROPS].map((p) => motionName(clip.id, p)));
  /** @type {Record<string, string | null>} */
  const keyframes = Object.fromEntries([...own].filter((n) => always.has(n) || before.includes(n)).map((n) => [n, null]));
  const entries = [];
  for (const prop of KEYED_PROPS) {
    const keys = [...(motion[prop] ?? [])].sort((a, b) => a.t - b.t);
    if (!keys.length) continue;
    const name = motionName(clip.id, prop);
    const d = Math.max(keys[keys.length - 1].t, 0.001);
    const lines = [];
    if (keys[0].t > 0) lines.push(`/* held */ 0% { ${cssProp(prop)}: ${css(prop, keys[0].v)} }`);
    for (const k of keys) {
      const ease = k.ease && k.ease !== 'linear' ? `; animation-timing-function: ${EASES[/** @type {keyof EASES} */ (k.ease)] ?? k.ease}` : '';
      lines.push(`${round((k.t / d) * 100, 3)}% { ${cssProp(prop)}: ${css(prop, k.v)}${ease} }`);
    }
    keyframes[name] = lines.join(' ');
    entries.push(`${name} ${round(d, 3)}s linear both`);
  }
  return { style: withAnimations(clip.style, [...others, ...entries]), keyframes };
}

/** A property's value at a clip's second `t`, as its keyframes have it (none: its rest). */
export function valueAt(/** @type {KeyedProp} */ prop, /** @type {Key[] | undefined} */ keys, /** @type {number} */ t) {
  if (!keys?.length) return MOTION_REST[prop];
  if (t <= keys[0].t) return keys[0].v;
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i], b = keys[i + 1];
    if (t > b.t) continue;
    const k = eased(a.ease, (t - a.t) / (b.t - a.t || 1));
    if (Array.isArray(a.v)) {
      const bv = /** @type {number[]} */ (b.v);
      /* lists that do not match go over from one to the other half way, as CSS has it */
      if (bv.length !== a.v.length) return k < 0.5 ? a.v : bv;
      return a.v.map((n, at) => n + (bv[at] - n) * k);
    }
    return /** @type {number} */ (a.v) + (/** @type {number} */ (b.v) - /** @type {number} */ (a.v)) * k;
  }
  return keys[keys.length - 1].v;
}

/** The keyframes moved by `dt` seconds of the clip, those before its start gone (one at its start keeps the value there). */
export function shiftMotion(/** @type {Motion} */ motion, /** @type {number} */ dt) {
  /** @type {Motion} */
  const out = {};
  for (const prop of KEYED_PROPS) {
    const keys = motion[prop];
    if (!keys?.length) continue;
    const moved = keys.map((k) => ({ ...k, t: round(k.t + dt) }));
    const kept = moved.filter((k) => k.t >= 0);
    if (kept.length < moved.length && (kept[0]?.t ?? Infinity) > 0) kept.unshift({ t: 0, v: valueAt(prop, keys, -dt) });
    if (kept.length) out[prop] = kept;
  }
  return out;
}

/** How a clip comes in, goes out or moves while it shows: a preset of the library's (library/catalogs/motions.json). */
/** @typedef {{ name: string, body: string, secs: number, ease: string }} Preset */
/** @typedef {'in' | 'out' | 'loop'} PresetSlot */

/**
 * A style with a preset in its slot, the one there before taken off (null: just taken off). In from the clip's start,
 * filling backwards; out timed from its end (`--clip-length`), filling forwards; a loop over and over. Filling only
 * that way, a preset that changes the clip's filter leaves the clip's own look on it the rest of the time.
 * @param {string | undefined} style @param {PresetSlot} slot @param {Preset | null} preset
 */
export function withPreset(style, slot, preset) {
  const kept = animationsOf(style).filter((e) => !e.split(/\s+/)[0].startsWith(`motion-${slot}-`));
  if (!preset) return withAnimations(style, kept);
  const s = `${round(preset.secs, 3)}s`;
  const entry = slot === 'in' ? `${preset.name} ${s} ${preset.ease} backwards`
    : slot === 'out' ? `${preset.name} ${s} ${preset.ease} calc(var(--clip-length) - ${s}) forwards`
      : `${preset.name} ${s} ${preset.ease} infinite`;
  /* before the clip's own keyframes, so a property it keys itself is the one that shows */
  const own = kept.findIndex((e) => /--(translate|scale|rotate|opacity|mask-[a-z]+|color-[a-z-]+(?:-\d)?|of-[a-z]+(?:-\d)?)$/.test(e.split(/\s+/)[0]));
  kept.splice(own < 0 ? kept.length : own, 0, entry);
  return withAnimations(style, kept);
}

/** A filter's functions, each whole (`blur(4px)`, `drop-shadow(0 0 2px rgb(0 0 0))`). */
function filterParts(/** @type {string} */ text) {
  const out = [];
  let depth = 0, cur = '';
  for (const ch of text) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (/\s/.test(ch) && depth === 0) { if (cur.trim()) out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/**
 * The effects a style has (its filter reading `--fx-…`) and their values when they do not move (their `--fx-…`
 * declarations; none written: they do nothing).
 * @param {string | undefined} style
 * @returns {{ on: EffectProp[], values: Partial<Record<EffectProp, number>> }}
 */
export function effectsOf(style) {
  const d = Object.fromEntries(decls(style ?? ''));
  const filter = d.filter ?? '';
  const on = EFFECT_PROPS.filter((p) => filter.includes(`var(--fx-${p}`));
  /** @type {Partial<Record<EffectProp, number>>} */
  const values = {};
  for (const p of EFFECT_PROPS) {
    const n = Number.parseFloat(d[`--fx-${p}`] ?? '');
    if (Number.isFinite(n)) values[p] = n;
  }
  return { on, values };
}

/**
 * A style with these effects on (in one order, after any other filter it has) and these values of theirs; the
 * values of effects not on taken out.
 * @param {string | undefined} style @param {readonly EffectProp[]} on @param {Partial<Record<EffectProp, number>>} values
 */
export function withEffects(style, on, values) {
  const parts = decls(style ?? '');
  const filter = parts.find(([p]) => p === 'filter')?.[1] ?? '';
  const others = filterParts(filter).filter((f) => !f.includes('var(--fx-'));
  const ours = EFFECT_PROPS.filter((p) => on.includes(p) && EFFECTS[p].filter);
  const nextFilter = [...others, ...ours.map((p) => EFFECTS[p].filter)].join(' ');
  /* the filter's effects' values are written again; another `--fx-…` (a stroke's trim) stays */
  const filterFx = (/** @type {string} */ p) => p.startsWith('--fx-') && Boolean(EFFECTS[/** @type {EffectProp} */ (p.slice(5))]?.filter);
  const kept = parts.filter(([p]) => p !== 'filter' && !filterFx(p)).map(([p, v]) => `${p}: ${v}`);
  for (const p of ours) if (values[p] != null) kept.push(`--fx-${p}: ${round(/** @type {number} */ (values[p]), 3)}${EFFECTS[p].unit}`);
  if (nextFilter) kept.push(`filter: ${nextFilter}`);
  return kept.join('; ');
}
