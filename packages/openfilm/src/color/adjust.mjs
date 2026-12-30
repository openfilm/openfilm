// @ts-check
/**
 * What a person sets by hand on a clip's color, as operations of its own layer (`looks/shot-<id>.ctf`, chain.mjs): the
 * sliders of the inspector's Adjust, as it shows them and an agent reads them, each 0 when untouched.
 *
 *   temperature, tint     -100…100   white balance: warmer (red up, blue down), more magenta (green down)
 *   exposure              -4…4 stops
 *   contrast              -100…100   about mid grey
 *   soft-contrast         -100…100   the same midtone slope, rolling off near black and white
 *   highlights, shadows   -100…100   the bright and the dark parts brighter or darker
 *   whites, blacks        -100…100   the very brightest and the very darkest
 *   brilliance            -100…100   the middle of the picture brighter or darker, its ends where they are
 *   saturation            -100…100   -100 is black and white
 *   vibrance              -100…100   saturation for what has little: pale colors more than vivid ones
 *   fade                  0…100      a faded print: blacks lifted, whites dulled, a little color gone
 *
 * They are standard operations in the working space (ACEScct), named so they are found again: a GradingPrimary
 * `adjust` (white balance and exposure as its brightness, contrast, saturation), a GradingTone `adjust-tone`
 * (highlights, shadows, whites, blacks, and brilliance as its midtones), a GradingHueCurve `adjust-vibrance`
 * (saturation against saturation) and an ASC_CDL `adjust-fade`. Whatever else those operations hold, written by an
 * agent or another program, is kept as it is: reading and writing back changes only what a slider says.
 *
 * And the saturation of the dark, the middle and the bright parts apart (`zone-saturation`, a GradingHueCurve: saturation
 * against luma). And a color at a time (`hsl`, a GradingHueCurve): eight colors as the screen shows them, each its hue, saturation and
 * lightness. And the library's filters as files: a filter is a channel mix, a saturation and a tone curve per channel
 * on the picture as shown (a filter of the library's `grade`), so it is a color transform made for the screen
 * (`looks/filter-<name>-<strength>.ctf`) that goes after a clip's output, last (chain.mjs `after`). Its three
 * operations are those an SVG filter draws exactly (Matrix, ASC_CDL saturation, LUT1D), so a filter layer, drawn by the
 * browser over every layer under it, shows the same grade from the same file.
 *
 * Pure: no files, no DOM; Studio's inspector and the color plugin's commands both use it.
 */
import { parseCtf } from './ctf.mjs';
import { cdlXml, elementsOf, hueCurveXml, liftGammaGainXml, newCtf, primaryXml, rgbCurveXml, setOp, toneXml } from './edit.mjs';
import { HUE_CURVE_SPLINE, isIdentityCurve, validateCurve } from './bspline.mjs';

/** `text` without the runs at its ends of the characters `edge` takes, one pass each way (an end-anchored regex such as `-+$` scans every run again: quadratic on a long one) */
const trimEnds = (/** @type {string} */ text, /** @type {(c: string) => boolean} */ edge) => {
  let a = 0, b = text.length;
  while (a < b && edge(text[a])) a += 1;
  while (b > a && edge(text[b - 1])) b -= 1;
  return text.slice(a, b);
};

/** @typedef {'temperature' | 'tint' | 'exposure' | 'contrast' | 'soft-contrast' | 'highlights' | 'shadows' | 'whites' | 'blacks' | 'brilliance' | 'saturation' | 'vibrance' | 'fade'} AdjustKey */
/** @typedef {Record<AdjustKey, number>} Adjust */

/** The sliders: white balance, then light, then color, then the faded print. */
export const ADJUST_KEYS = /** @type {readonly AdjustKey[]} */ (['temperature', 'tint', 'exposure', 'contrast', 'soft-contrast', 'highlights', 'shadows', 'whites', 'blacks', 'brilliance', 'saturation', 'vibrance', 'fade']);

/** Each slider's range and step. */
export const ADJUST_RANGE = /** @type {Record<AdjustKey, { min: number, max: number, step: number }>} */ ({
  temperature: { min: -100, max: 100, step: 1 },
  tint: { min: -100, max: 100, step: 1 },
  exposure: { min: -4, max: 4, step: 0.05 },
  contrast: { min: -100, max: 100, step: 1 },
  'soft-contrast': { min: -100, max: 100, step: 1 },
  highlights: { min: -100, max: 100, step: 1 },
  shadows: { min: -100, max: 100, step: 1 },
  whites: { min: -100, max: 100, step: 1 },
  blacks: { min: -100, max: 100, step: 1 },
  brilliance: { min: -100, max: 100, step: 1 },
  saturation: { min: -100, max: 100, step: 1 },
  vibrance: { min: -100, max: 100, step: 1 },
  fade: { min: 0, max: 100, step: 1 },
});

export const ADJUST_OP = 'adjust';
export const PRIMARY_OP = 'primary-wheels';
export const TONE_OP = 'adjust-tone';
export const CURVES_OP = 'curves';
export const HUE_OP = 'hue-curves';
export const HSL_OP = 'hsl';
export const ZONE_SATURATION_OP = 'zone-saturation';
export const VIBRANCE_OP = 'adjust-vibrance';
export const FADE_OP = 'adjust-fade';

/**
 * The order a person's operations go in a layer, whichever was touched first: the primary and its wheels, the tone, the
 * curves, a color at a time, the saturation of each part, then vibrance and the fade over it all. One added goes before those that come after it here;
 * operations of other names (an agent's `balance`) stay where they are.
 */
const ORDER = [ADJUST_OP, PRIMARY_OP, TONE_OP, CURVES_OP, HUE_OP, HSL_OP, ZONE_SATURATION_OP, VIBRANCE_OP, FADE_OP];
/** Fixed intra-layer operation order, also part of the color order contract. */
export const LAYER_OP_ORDER = /** @type {readonly string[]} */ (ORDER);
/** `text` with its operation `name` as `xml` (null: taken out), in its place. @param {string} text @param {string} name @param {string | null} xml */
function put(text, name, xml) {
  if (!xml) return setOp(text, name, null);
  const later = new Set(ORDER.slice(ORDER.indexOf(name) + 1));
  const before = elementsOf(text).find((e) => e.name && later.has(e.name))?.name;
  return setOp(text, name, xml, before ? { before } : {});
}

/** A GradingPrimary's (log) brightness unit: 1023 / 6.25 of them are one ACEScct code, 17.52 codes a stop. */
const PER_STOP = 1023 / 6.25 / 17.52;
/** Stops red and blue move apart at temperature 100 (each), and green at tint 100. */
const WARM_STOPS = 0.4, TINT_STOPS = 0.3;
/** Contrast 100 is ×2^0.6 about mid grey. */
const CONTRAST_LOG2 = 0.6;

/**
 * The tone zones a slider is the master of, how far ±100 takes it from 1, and the values OpenColorIO allows a zone
 * (GradingTone's validate: beyond them the file is refused, and the clip plays ungraded).
 * @typedef {'blacks' | 'shadows' | 'midtones' | 'highlights' | 'whites'} ToneZone
 */
const TONE_KEYS = /** @type {readonly ['highlights', 'shadows', 'whites', 'blacks', 'brilliance']} */ (['highlights', 'shadows', 'whites', 'blacks', 'brilliance']);
const TONE_ZONE = /** @type {Record<typeof TONE_KEYS[number], ToneZone>} */ ({ highlights: 'highlights', shadows: 'shadows', whites: 'whites', blacks: 'blacks', brilliance: 'midtones' });
const TONE_SPAN = /** @type {Record<ToneZone, number>} */ ({ highlights: 0.8, shadows: 0.8, whites: 0.9, blacks: 0.9, midtones: 0.4 });
export const ZONE_LIMIT = /** @type {Record<ToneZone, readonly [number, number]>} */ ({
  blacks: [0.1, 1.9], shadows: [0.2, 1.8], midtones: [0.1, 1.9], highlights: [0.2, 1.8], whites: [0.1, 1.9],
});
const ALL_ZONES = /** @type {readonly ToneZone[]} */ (['blacks', 'shadows', 'midtones', 'highlights', 'whites']);

/** Vibrance: where its saturation-against-saturation curve is bent, and how far at 100 (pale colors most). */
const VIBRANCE = /** @type {readonly (readonly [number, number])[]} */ ([[0.1, 0.06], [0.3, 0.09], [0.6, 0.04]]);
/** The fade: at 100 the picture is drawn 60 % of the way in toward a grey (ACEScct 0.5: black shows at about a fifth, white
    at nine tenths), and loses a fifth of its color. */
const FADE_PIVOT = 0.5, FADE_SPAN = 0.6, FADE_SAT = 0.2;

const round = (/** @type {number} */ v, /** @type {number} */ k = 1000) => Math.round(v * k) / k;
const within = (/** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => Math.min(hi, Math.max(lo, v));
const NONE = /** @type {Adjust} */ (Object.fromEntries(ADJUST_KEYS.map((k) => [k, 0])));

/** One named operation of a layer, read (null: none, or not one it can read). @param {string} text @param {string} name */
function opNamed(text, name) {
  const el = elementsOf(text).find((e) => e.name === name);
  if (!el) return null;
  try {
    return parseCtf(`<ProcessList version="2.5" id="x">${text.slice(el.from, el.to)}</ProcessList>`)[0] ?? null;
  } catch { return null; }
}
/**
 * A layer's `adjust-tone`, read leniently: a zone beyond what OpenColorIO allows (an older OpenFilm wrote a wheel or a
 * slider that far) is read as its limit, so the file is put right by the next change. @param {string | null | undefined} text
 */
function toneOf(text) {
  if (!text) return null;
  const el = elementsOf(text).find((e) => e.name === TONE_OP);
  if (!el) return null;
  let xml = text.slice(el.from, el.to);
  for (const z of ALL_ZONES) {
    const [lo, hi] = ZONE_LIMIT[z];
    const tag = new RegExp(`<${z[0].toUpperCase()}${z.slice(1)}\\b[^>]*>`, 'i');
    xml = xml.replace(tag, (open) => open
      .replace(/\brgb="([^"]*)"/, (_, v) => `rgb="${String(v).trim().split(/\s+/).map((n) => within(Number(n), lo, hi)).join(' ')}"`)
      .replace(/\bmaster="([^"]*)"/, (_, v) => `master="${within(Number(v), lo, hi)}"`));
  }
  try {
    const op = parseCtf(`<ProcessList version="2.5" id="x">${xml}</ProcessList>`)[0];
    return op?.type === 'gradingTone' && op.style === 'log' ? op : null;
  } catch { return null; }
}

/** The sliders a layer's text says (each 0 when it has nothing of it; no text: all 0). @param {string | null | undefined} text @returns {Adjust} */
export function adjustOf(text) {
  if (!text) return { ...NONE };
  const p = opNamed(text, ADJUST_OP), t = toneOf(text);
  const out = { ...NONE };
  if (p?.type === 'gradingPrimary' && p.style === 'log') {
    const { r, g, b, m } = p.brightness;
    /* any brightness is a part common to all three (exposure), red against blue (temperature) and green against
       their middle (tint): read whole, written back whole */
    const common = (r + b) / 2;
    out.exposure = round((m + common) / PER_STOP, 100);
    out.temperature = round((r - b) / 2 / (WARM_STOPS * PER_STOP) * 100, 10);
    out.tint = round((common - g) / (TINT_STOPS * PER_STOP) * 100, 10);
    out.contrast = round(Math.log2(p.contrast.m) / CONTRAST_LOG2 * 100, 10);
    out.saturation = round((p.saturation - 1) * 100, 10);
  }
  if (t) {
    for (const k of TONE_KEYS) out[k] = within(round((t[TONE_ZONE[k]].m - 1) / TONE_SPAN[TONE_ZONE[k]] * 100, 10), -100, 100);
    // GradingTone's SContrast is specified by a master, not directly by its slope (grading.mjs).
    const delta = t.scontrast - 1;
    const slope = delta > 0 ? 1 / (1 - 0.8125 * delta) : 1 + 0.71875 * delta;
    out['soft-contrast'] = within(round(Math.log2(slope) / CONTRAST_LOG2 * 100, 10), -100, 100);
  }
  const v = opNamed(text, VIBRANCE_OP);
  if (v?.type === 'gradingHueCurve') {
    const at = /** @type {number[][]} */ (v.satSat.points).find((pt) => Math.abs(pt[0] - VIBRANCE[0][0]) < 1e-4);
    if (at) out.vibrance = within(round((at[1] - VIBRANCE[0][0]) / VIBRANCE[0][1] * 100, 10), -100, 100);
  }
  const f = opNamed(text, FADE_OP);
  if (f?.type === 'cdl') out.fade = within(round((1 - f.slope[1]) / FADE_SPAN * 100, 10), 0, 100);
  return out;
}

/** Whether nothing is set. @param {Partial<Adjust>} a */
export const isNeutral = (a) => ADJUST_KEYS.every((k) => !a[k]);

/** Whether a tone's XML says anything. */
const TONE_SAYS = /<(Blacks|Shadows|Midtones|Highlights|Whites|SContrast)\b/;

/**
 * A layer's text with the sliders `set` (the rest as they were): each operation a slider of `set` is part of
 * rewritten, taken out when it changes nothing, everything else in the file as it was. `text` null: a new layer named `id`.
 * @param {string | null | undefined} text @param {Partial<Adjust>} set @param {string} [id]
 */
export function withAdjust(text, set, id = 'shot') {
  const now = { ...adjustOf(text), ...set };
  for (const k of ADJUST_KEYS) now[k] = within(now[k], ADJUST_RANGE[k].min, ADJUST_RANGE[k].max);
  let out = text ?? newCtf(id);
  const p = text ? opNamed(text, ADJUST_OP) : null;
  const was = p?.type === 'gradingPrimary' && p.style === 'log' ? p : null;
  const warm = now.temperature / 100 * WARM_STOPS * PER_STOP, green = -now.tint / 100 * TINT_STOPS * PER_STOP;
  const primary = {
    brightness: { r: round(warm, 1e5), g: round(green, 1e5), b: round(-warm, 1e5), m: round(now.exposure * PER_STOP, 1e5) },
    contrast: { ...(was?.contrast ?? { r: 1, g: 1, b: 1 }), m: round(2 ** (now.contrast / 100 * CONTRAST_LOG2), 1e5) },
    gamma: was?.gamma ?? { r: 1, g: 1, b: 1, m: 1 },
    saturation: round(1 + now.saturation / 100, 1e5),
    pivot: was?.pivot ?? -0.2,
  };
  const plain = !now.temperature && !now.tint && !now.exposure && !now.contrast && !now.saturation
    && ['r', 'g', 'b'].every((c) => primary.contrast[/** @type {'r'} */ (c)] === 1) && Object.values(primary.gamma).every((v) => v === 1);
  out = put(out, ADJUST_OP, plain ? null : primaryXml(ADJUST_OP, primary));
  /* the tone: each zone as it was (where it starts, how wide, its red, green and blue), the master of those a slider
     of `set` is, and of every zone the first time (an older file's, read at its limit, is written within it) */
  const tone = toneOf(text);
  /** @type {Record<string, any>} */
  const zones = tone ? { blacks: tone.blacks, shadows: tone.shadows, midtones: tone.midtones, highlights: tone.highlights, whites: tone.whites, scontrast: tone.scontrast } : {};
  if ('soft-contrast' in set) {
    // Invert sContrastCurve's two branches to match normal contrast around the default pivot.
    const slope = 2 ** (now['soft-contrast'] / 100 * CONTRAST_LOG2);
    zones.scontrast = round(1 + (slope > 1 ? (1 - 1 / slope) / 0.8125 : (slope - 1) / 0.71875), 1e6);
  }
  for (const k of TONE_KEYS) {
    const z = TONE_ZONE[k];
    if (!(k in set) && tone) continue;
    zones[z] = { ...(tone?.[z] ?? { r: 1, g: 1, b: 1 }), m: round(1 + now[k] / 100 * TONE_SPAN[z], 1e5) };
  }
  const written = toneXml(TONE_OP, zones);
  out = put(out, TONE_OP, TONE_SAYS.test(written) ? written : null);
  if ('vibrance' in set || !text) {
    const a = now.vibrance / 100;
    out = put(out, VIBRANCE_OP, a ? hueCurveXml(VIBRANCE_OP, { satSat: { points: [[0, 0], ...VIBRANCE.map(([x, d]) => /** @type {[number, number]} */ ([x, round(x + d * a, 1e5)])), [1, 1]] } }) : null);
  }
  if ('fade' in set || !text) {
    const k = round(now.fade / 100 * FADE_SPAN, 1e5);
    const slope = round(1 - k, 1e5), offset = round(FADE_PIVOT * k, 1e5);
    out = put(out, FADE_OP, k ? cdlXml(FADE_OP, { slope: [slope, slope, slope], offset: [offset, offset, offset], saturation: round(1 - FADE_SAT * now.fade / 100, 1e5) }) : null);
  }
  return out;
}

/* ───────────── wheels and curves ───────────── */

/**
 * A layer's color wheels: the shadows, the midtones and the highlights of its `adjust-tone`, each a gain on red, green,
 * blue and all three (`m`, the wheel's ring: the highlights and shadows sliders are the same), 1 as it is. A colorist's
 * log wheels, in ACEScct (OpenColorIO's GradingTone, log style).
 * @typedef {{ r: number, g: number, b: number, m: number }} Wheel
 * @typedef {'shadows' | 'midtones' | 'highlights'} Zone
 */
export const ZONES = /** @type {readonly Zone[]} */ (['shadows', 'midtones', 'highlights']);
const PLAIN_WHEEL = { r: 1, g: 1, b: 1, m: 1 };

/** A layer's wheels (each as it is when it has none). @param {string | null | undefined} text @returns {Record<Zone, Wheel>} */
export function wheelsOf(text) {
  const tone = toneOf(text);
  return /** @type {Record<Zone, Wheel>} */ (Object.fromEntries(ZONES.map((z) => {
    const w = tone?.[z];
    return [z, w ? { r: round(w.r, 1e5), g: round(w.g, 1e5), b: round(w.b, 1e5), m: round(w.m, 1e5) } : { ...PLAIN_WHEEL }];
  })));
}

/**
 * A layer's text with wheels `set` (the rest as they were: its other zones, where each starts and how wide it is).
 * @param {string | null | undefined} text @param {Partial<Record<Zone, Wheel>>} set @param {string} [id]
 */
export function withWheels(text, set, id = 'shot') {
  const out = text ?? newCtf(id);
  const tone = toneOf(text);
  /** @type {Record<string, any>} */
  const zones = { ...(tone ? { blacks: tone.blacks, midtones: tone.midtones, whites: tone.whites, highlights: tone.highlights, shadows: tone.shadows, scontrast: tone.scontrast } : {}) };
  for (const z of ZONES) {
    const w = set[z];
    /* within what OpenColorIO allows the zone: a wheel pushed further is held there */
    const fit = (/** @type {number} */ v) => round(within(v, ZONE_LIMIT[z][0], ZONE_LIMIT[z][1]), 1e5);
    if (w) zones[z] = { ...(tone?.[z] ?? {}), r: fit(w.r), g: fit(w.g), b: fit(w.b), m: fit(w.m) };
  }
  const written = toneXml(TONE_OP, zones);
  return put(out, TONE_OP, TONE_SAYS.test(written) ? written : null);
}

/**
 * The primary wheels, a colorist's lift, gamma and gain: each a gain on red, green, blue and all three (1 as it is), as
 * a log wheel is, and each on the whole picture: the dark most (lift, the white where it was), the bright most (gain,
 * the black where it was), the middle most (gamma, both ends where they were). A GradingPrimary (video style) in
 * ACEScct, between its black and where ordinary pictures have their white.
 * @typedef {'lift' | 'gamma' | 'gain'} PrimaryZone
 */
export const PRIMARY_ZONES = /** @type {readonly PrimaryZone[]} */ (['lift', 'gamma', 'gain']);
const PRIMARY_BLACK = 0.07290553, PRIMARY_WHITE = 0.65;
/** What a wheel pushed by 1 is in its operation: [red, green and blue, all three]; gamma's are powers of two. */
const PRIMARY_PUSH = /** @type {Record<PrimaryZone, readonly [number, number]>} */ ({ lift: [0.25, 0.2], gamma: [1.25, 0.86], gain: [0.3, 0.25] });
const PRIMARY_LIMIT = /** @type {readonly [number, number]} */ ([0.01, 1.99]);

/** A layer's primary wheels (each as it is when it has none). @param {string | null | undefined} text @returns {Record<PrimaryZone, Wheel>} */
export function primaryWheelsOf(text) {
  const o = text ? opNamed(text, PRIMARY_OP) : null;
  const op = o?.type === 'gradingPrimary' && o.style === 'video' ? o : null;
  return /** @type {Record<PrimaryZone, Wheel>} */ (Object.fromEntries(PRIMARY_ZONES.map((z) => {
    if (!op) return [z, { ...PLAIN_WHEEL }];
    const [each, all] = PRIMARY_PUSH[z];
    const back = (/** @type {number} */ v, /** @type {number} */ k) => round(1 + (z === 'lift' ? v : z === 'gamma' ? Math.log2(v) : v - 1) / k, 1e4);
    const w = op[z];
    return [z, { r: back(w.r, each), g: back(w.g, each), b: back(w.b, each), m: back(w.m, all) }];
  })));
}

/** A layer's text with primary wheels `set` (the others as they were); none pushed: the operation taken out. @param {string | null | undefined} text @param {Partial<Record<PrimaryZone, Wheel>>} set @param {string} [id] */
export function withPrimaryWheels(text, set, id = 'shot') {
  const now = { ...primaryWheelsOf(text), ...set };
  const of = (/** @type {PrimaryZone} */ z) => {
    const [each, all] = PRIMARY_PUSH[z];
    const to = (/** @type {number} */ v, /** @type {number} */ k) => {
      const d = (within(v, PRIMARY_LIMIT[0], PRIMARY_LIMIT[1]) - 1) * k;
      return round(z === 'lift' ? d : z === 'gamma' ? 2 ** d : 1 + d, 1e6);
    };
    const w = now[z];
    return { r: to(w.r, each), g: to(w.g, each), b: to(w.b, each), m: to(w.m, all) };
  };
  const plain = PRIMARY_ZONES.every((z) => ['r', 'g', 'b', 'm'].every((c) => Math.abs(now[z][/** @type {'r'} */ (c)] - 1) < 5e-5));
  return put(text ?? newCtf(id), PRIMARY_OP, plain ? null : liftGammaGainXml(PRIMARY_OP, { lift: of('lift'), gamma: of('gamma'), gain: of('gain'), black: PRIMARY_BLACK, white: PRIMARY_WHITE }));
}

/* ───────────── what is worked out from the picture itself ───────────── */

/**
 * Two operations of a clip's own layer that are measured, not set by hand: `balance` (its light and color put right by
 * themselves) and `match` (brought to another picture's), each an ASC CDL before everything a person sets. Worn at a
 * strength: the file does what that strength does, and its description keeps the whole of it, to be turned up again,
 * and the name of what it was matched to.
 * @typedef {{ slope: number[], offset: number[], saturation: number }} Cdl
 * @typedef {{ whole: Cdl, strength: number, like?: string }} Measured strength 0–100
 */
export const BALANCE_OP = 'balance';
export const MATCH_OP = 'match';
const MEASURED = [BALANCE_OP, MATCH_OP];
const WHOLE = /(\d+(?:\.\d+)?) % of slope ([-\d.e ]+), offset ([-\d.e ]+), saturation ([-\d.e]+)(?:, like ([^<]*))?/;
const ENTITIES = /** @type {Record<string, string>} */ ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" });

/** The measured operation `name` of a layer (null: none). One written without its strength is worn whole. @param {string | null | undefined} text @param {string} name @returns {Measured | null} */
export function measuredOf(text, name) {
  if (!text) return null;
  const el = elementsOf(text).find((e) => e.name === name);
  const op = el ? opNamed(text, name) : null;
  if (!el || op?.type !== 'cdl') return null;
  const said = WHOLE.exec(text.slice(el.from, el.to));
  const three = (/** @type {string} */ s) => s.trim().split(/\s+/).map(Number);
  const like = said?.[5]?.replace(/&(amp|lt|gt|quot|apos);/g, (_, e) => ENTITIES[e]).trim();
  if (said) return { whole: { slope: three(said[2]), offset: three(said[3]), saturation: Number(said[4]) }, strength: Number(said[1]), ...(like ? { like } : {}) };
  return { whole: { slope: [...op.slope], offset: [...op.offset], saturation: op.saturation }, strength: 100 };
}

/** A layer's text with the measured operation `name` worn so (null: taken off), before all but another measured one. @param {string | null | undefined} text @param {string} name @param {Measured | null} worn @param {string} [id] */
export function withMeasured(text, name, worn, id = 'shot') {
  const base = text ?? newCtf(id);
  if (!worn) return setOp(base, name, null);
  const strength = Math.round(within(worn.strength, 0, 100)), k = strength / 100;
  const n = (/** @type {number} */ v) => round(v, 1e6);
  const whole = { slope: worn.whole.slope.map(n), offset: worn.whole.offset.map(n), saturation: n(worn.whole.saturation) };
  const xml = cdlXml(name, {
    slope: whole.slope.map((v) => n(1 + (v - 1) * k)), offset: whole.offset.map((v) => n(v * k)), saturation: n(1 + (whole.saturation - 1) * k),
    description: `${strength} % of slope ${whole.slope.join(' ')}, offset ${whole.offset.join(' ')}, saturation ${whole.saturation}${worn.like ? `, like ${worn.like.replace(/\s+/g, ' ')}` : ''}`,
  });
  const after = MEASURED.slice(0, MEASURED.indexOf(name));
  const before = elementsOf(base).find((e) => e.name && !after.includes(e.name))?.name;
  return setOp(base, name, xml, before ? { before } : {});
}

/** A layer's text without what was measured of its own picture: what another picture may wear. @param {string} text */
export const withoutMeasured = (text) => MEASURED.reduce((out, name) => setOp(out, name, null), text);

/** A wheel's color as its puck shows it: which way (hue, 0–1 round from red) and how far (0–1), and back. */
export const wheelColor = (/** @type {Wheel} */ w) => {
  const mean = (w.r + w.g + w.b) / 3;
  /* red, green and blue as the three axes of the color plane, 120° apart */
  const x = (w.r - mean) - (w.g - mean) / 2 - (w.b - mean) / 2, y = (Math.sqrt(3) / 2) * ((w.g - mean) - (w.b - mean));
  const far = Math.min(1, Math.hypot(x, y) / WHEEL_REACH);
  return { hue: far ? ((Math.atan2(y, x) / (2 * Math.PI)) + 1) % 1 : 0, far };
};
/** How far apart red, green and blue are at the wheel's edge. */
const WHEEL_REACH = 0.3;
/** A wheel with its puck at `hue`, `far` (its ring as it was). @param {Wheel} w @param {number} hue @param {number} far */
export function wheelAt(w, hue, far) {
  const a = hue * 2 * Math.PI, d = Math.min(1, Math.max(0, far)) * WHEEL_REACH * (2 / 3);
  const mean = (w.r + w.g + w.b) / 3;
  const c = [Math.cos(a), Math.cos(a - (2 * Math.PI) / 3), Math.cos(a + (2 * Math.PI) / 3)].map((v) => round(Math.min(1.99, Math.max(0.01, mean + v * d)), 1e5));
  return { r: c[0], g: c[1], b: c[2], m: w.m };
}

/** @typedef {[number, number][]} Points */
/** @typedef {'master' | 'red' | 'green' | 'blue'} RgbCurve */
/** @typedef {'hueHue' | 'hueSat' | 'hueLum' | 'lumSat' | 'satSat'} HueCurve */
export const RGB_CURVES = /** @type {readonly RgbCurve[]} */ (['master', 'red', 'green', 'blue']);
export const HUE_CURVES = /** @type {readonly HueCurve[]} */ (['hueHue', 'hueSat', 'hueLum', 'lumSat', 'satSat']);
const SIXTHS = [0, 1 / 6, 2 / 6, 0.5, 4 / 6, 5 / 6];
/**
 * Each curve as it is when it changes nothing (OpenColorIO's own, log style; an RGB curve's middle point left out: a
 * straight line is its two ends, and as a curve may never go down, that point would hold back one put beside it).
 */
export const PLAIN_CURVE = /** @type {Record<RgbCurve | HueCurve, Points>} */ ({
  master: [[0, 0], [1, 1]], red: [[0, 0], [1, 1]], green: [[0, 0], [1, 1]], blue: [[0, 0], [1, 1]],
  hueHue: SIXTHS.map((x) => [x, x]), hueSat: SIXTHS.map((x) => [x, 1]), hueLum: SIXTHS.map((x) => [x, 1]),
  lumSat: [[0, 1], [0.5, 1], [1, 1]], satSat: [[0, 0], [0.5, 0.5], [1, 1]],
});
const pts = (/** @type {{ points: number[][] } | undefined} */ c, /** @type {Points} */ plain) => /** @type {Points} */ (c ? c.points.map(([x, y]) => [round(x, 1e5), round(y, 1e5)]) : plain.map((p) => [...p]));

/** A layer's RGB curves (ACEScct, x and y 0–1). @param {string | null | undefined} text @returns {Record<RgbCurve, Points>} */
export function curvesOf(text) {
  const o = text ? opNamed(text, CURVES_OP) : null;
  const op = o?.type === 'gradingRGBCurve' && o.style === 'log' ? o : null;
  /* one the file says nothing of is read with OpenColorIO's three points: a straight one, as any */
  const bent = (/** @type {RgbCurve} */ k) => (op && !isIdentityCurve(/** @type {any} */ (op[k]), 'rgb') ? op[k] : undefined);
  return /** @type {Record<RgbCurve, Points>} */ (Object.fromEntries(RGB_CURVES.map((k) => [k, pts(bent(k), PLAIN_CURVE[k])])));
}
/** A layer's text with RGB curves `set` (the others as they were); none bent: the operation taken out. @param {string | null | undefined} text @param {Partial<Record<RgbCurve, Points>>} set @param {string} [id] */
export function withCurves(text, set, id = 'shot') {
  const all = { ...curvesOf(text), ...set };
  const bent = RGB_CURVES.filter((k) => !isIdentityCurve({ points: all[k], slopes: all[k].map(() => 0) }, 'rgb'));
  for (const k of bent) {
    const slopes = all[k].map(() => 0);
    validateCurve({ points: all[k], slopes }, 'rgb', k);
    const f32 = all[k].map(([x, y]) => /** @type {[number, number]} */ ([Math.fround(Number(x.toPrecision(7))), Math.fround(Number(y.toPrecision(7)))]));
    validateCurve({ points: f32, slopes }, 'rgb', k);
  }
  return put(text ?? newCtf(id), CURVES_OP, bent.length ? rgbCurveXml(CURVES_OP, Object.fromEntries(bent.map((k) => [k, { points: all[k] }]))) : null);
}

/** A layer's hue curves (x and y 0–1; hue round from magenta, as OpenColorIO's). @param {string | null | undefined} text @returns {Record<HueCurve, Points>} */
export function hueCurvesOf(text) {
  const o = text ? opNamed(text, HUE_OP) : null;
  const op = o?.type === 'gradingHueCurve' && o.style === 'log' ? o : null;
  return /** @type {Record<HueCurve, Points>} */ (Object.fromEntries(HUE_CURVES.map((k) => [k, pts(op?.[k], PLAIN_CURVE[k])])));
}
/** A layer's text with hue curves `set`; none bent: the operation taken out. @param {string | null | undefined} text @param {Partial<Record<HueCurve, Points>>} set @param {string} [id] */
export function withHueCurves(text, set, id = 'shot') {
  const all = { ...hueCurvesOf(text), ...set };
  const bent = HUE_CURVES.filter((k) => !isIdentityCurve({ points: all[k], slopes: all[k].map(() => 0) }, HUE_CURVE_SPLINE[k]));
  for (const k of bent) {
    const slopes = all[k].map(() => 0);
    validateCurve({ points: all[k], slopes }, HUE_CURVE_SPLINE[k], k);
    const f32 = all[k].map(([x, y]) => /** @type {[number, number]} */ ([Math.fround(Number(x.toPrecision(7))), Math.fround(Number(y.toPrecision(7)))]));
    validateCurve({ points: f32, slopes }, HUE_CURVE_SPLINE[k], k);
  }
  return put(text ?? newCtf(id), HUE_OP, bent.length ? hueCurveXml(HUE_OP, Object.fromEntries(bent.map((k) => [k, { points: all[k] }]))) : null);
}

/* ───────────── a color at a time ───────────── */

/**
 * Eight colors as the screen shows them, each its own hue, saturation and lightness (-100…100, 0 as it is): the layer's
 * `hsl`, a GradingHueCurve whose hue-against-hue, -saturation and -luma curves have one point a color, where that
 * color is on its hue scale (ACEScct's, round from magenta: the screen's red is at 0.2, not the scale's own 0.17).
 * @typedef {'red' | 'orange' | 'yellow' | 'green' | 'cyan' | 'blue' | 'purple' | 'magenta'} HslColor
 * @typedef {{ hue: number, saturation: number, lightness: number }} HslBand
 */
export const HSL_COLORS = /** @type {readonly HslColor[]} */ (['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'magenta']);
export const HSL_AT = /** @type {Record<HslColor, number>} */ ({ red: 0.2, orange: 0.28, yellow: 0.335, green: 0.42, cyan: 0.675, blue: 0.83, purple: 0.91, magenta: 0.972 });
/** At 100: saturation doubled, luma a gain of 1.6 (its curve's), and the hue 45 % of the way to the next color (0.06 at most). */
const HSL_LUM = 0.6, HSL_TOWARD = 0.45, HSL_TURN = 0.06;
const hslGap = (/** @type {number} */ i, /** @type {1 | -1} */ dir) => {
  const n = HSL_COLORS.length, a = HSL_AT[HSL_COLORS[i]], b = HSL_AT[HSL_COLORS[(i + dir + n) % n]];
  return Math.min(HSL_TURN, HSL_TOWARD * ((((b - a) * dir) % 1 + 1) % 1));
};
const PLAIN_BAND = { hue: 0, saturation: 0, lightness: 0 };

/**
 * A layer's colors (each as it is when it says nothing); null when its `hsl` is not one a person's sliders wrote
 * (other points: an agent's), to be shown as it is and not written over. @param {string | null | undefined} text
 * @returns {Record<HslColor, HslBand> | null}
 */
export function hslOf(text) {
  const plain = () => /** @type {Record<HslColor, HslBand>} */ (Object.fromEntries(HSL_COLORS.map((c) => [c, { ...PLAIN_BAND }])));
  if (!text || !elementsOf(text).some((e) => e.name === HSL_OP)) return plain();
  const op = opNamed(text, HSL_OP);
  if (op?.type !== 'gradingHueCurve') return null;
  const out = plain();
  const mine = (/** @type {{ points: number[][] }} */ c, /** @type {(y: number, i: number) => void} */ read) => {
    if (c.points.length === 6 && isIdentityCurve({ points: /** @type {any} */ (c.points), slopes: c.points.map(() => 0) }, c === op.hueHue ? 'hueHue' : 'periodic1')) return true;
    if (c.points.length !== HSL_COLORS.length || c.points.some(([x], i) => Math.abs(x - HSL_AT[HSL_COLORS[i]]) > 1e-4)) return false;
    c.points.forEach(([, y], i) => read(y, i));
    return true;
  };
  const ok = mine(op.hueHue, (y, i) => { const d = y - HSL_AT[HSL_COLORS[i]]; out[HSL_COLORS[i]].hue = within(round(d / hslGap(i, d < 0 ? -1 : 1) * 100, 10), -100, 100); })
    && mine(op.hueSat, (y, i) => { out[HSL_COLORS[i]].saturation = within(round((y - 1) * 100, 10), -100, 100); })
    && mine(op.hueLum, (y, i) => { out[HSL_COLORS[i]].lightness = within(round((y - 1) / HSL_LUM * 100, 10), -100, 100); });
  return ok ? out : null;
}

/**
 * A layer's text with colors `set` (the others as they were); none changed: the operation taken out. An `hsl` a
 * person's sliders did not write is written over. @param {string | null | undefined} text
 * @param {Partial<Record<HslColor, Partial<HslBand>>>} set @param {string} [id]
 */
export function withHsl(text, set, id = 'shot') {
  const now = hslOf(text) ?? /** @type {Record<HslColor, HslBand>} */ (Object.fromEntries(HSL_COLORS.map((c) => [c, { ...PLAIN_BAND }])));
  for (const c of HSL_COLORS) if (set[c]) now[c] = { ...now[c], ...set[c] };
  const pts = (/** @type {(b: HslBand, i: number) => number} */ y) => ({ points: HSL_COLORS.map((c, i) => /** @type {[number, number]} */ ([HSL_AT[c], round(y(now[c], i), 1e5)])) });
  const any = (/** @type {keyof HslBand} */ k) => HSL_COLORS.some((c) => now[c][k]);
  /** @type {Record<string, { points: [number, number][] }>} */
  const curves = {};
  if (any('hue')) curves.hueHue = pts((b, i) => HSL_AT[HSL_COLORS[i]] + within(b.hue, -100, 100) / 100 * hslGap(i, b.hue < 0 ? -1 : 1));
  if (any('saturation')) curves.hueSat = pts((b) => 1 + within(b.saturation, -100, 100) / 100);
  if (any('lightness')) curves.hueLum = pts((b) => 1 + within(b.lightness, -100, 100) / 100 * HSL_LUM);
  return put(text ?? newCtf(id), HSL_OP, Object.keys(curves).length ? hueCurveXml(HSL_OP, curves) : null);
}

/* ───────────── the saturation of the dark, the middle and the bright ───────────── */

/** Where each part is on the scale of the working space (ACEScct), as an ordinary picture shows them: a tenth, four tenths and seven tenths of its white; from one to the next the saturation goes over evenly, past the ends it stays. */
const SATURATION_AT = /** @type {Record<Zone, number>} */ ({ shadows: 0.25, midtones: 0.42, highlights: 0.55 });
/** A layer's saturation of each part (-100…100, 0 as it is; -100 is black and white). @param {string | null | undefined} text @returns {Record<Zone, number>} */
export function zoneSaturationOf(text) {
  const op = text ? opNamed(text, ZONE_SATURATION_OP) : null;
  const points = op?.type === 'gradingHueCurve' ? /** @type {number[][]} */ (op.lumSat.points) : [];
  return /** @type {Record<Zone, number>} */ (Object.fromEntries(ZONES.map((z) => {
    const at = points.find(([x]) => Math.abs(x - SATURATION_AT[z]) < 1e-4);
    return [z, at ? within(round((at[1] - 1) * 100, 10), -100, 100) : 0];
  })));
}
/** A layer's text with the saturation of parts `set` (the others as they were); none changed: the operation taken out. @param {string | null | undefined} text @param {Partial<Record<Zone, number>>} set @param {string} [id] */
export function withZoneSaturation(text, set, id = 'shot') {
  const now = { ...zoneSaturationOf(text), ...set };
  const y = (/** @type {Zone} */ z) => round(1 + within(now[z], -100, 100) / 100, 1e5);
  const points = /** @type {[number, number][]} */ ([[0, y('shadows')], ...ZONES.map((z) => [SATURATION_AT[z], y(z)]), [1, y('highlights')]]);
  return put(text ?? newCtf(id), ZONE_SATURATION_OP, ZONES.some((z) => now[z]) ? hueCurveXml(ZONE_SATURATION_OP, { lumSat: { points } }) : null);
}

/** Whether a layer changes nothing: no operation in it. @param {string | null | undefined} text */
export const isEmptyLayer = (text) => !text || elementsOf(text).length === 0;

/* ───────────── the library's filters as files ───────────── */

/** A filter's grade as the library writes it: tables are tone curves, outputs 0–1 over even inputs. */
/** @typedef {{ mix?: number[], sat?: number, all?: number[], r?: number[], g?: number[], b?: number[] }} FilterGrade */

const FILTER = /^filter-(.+)-(\d{1,3})\.ctf$/;
const SAMPLES = 17;
const IDENTITY_MIX = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const lerp = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ k) => a + (b - a) * k;
const clamp01 = (/** @type {number} */ v) => Math.min(1, Math.max(0, v));

/** A filter's name in a file name: its Community id's slug (`filter/teal-orange` → `teal-orange`). @param {string} id */
export const filterSlug = (id) => trimEnds(id.replace(/^filters?\//, '').replace(/[^\w-]+/g, '-'), (c) => c === '-');

/** The file a filter at `amount` (0–1) is: `looks/filter-teal-orange-80.ctf`. @param {string} id @param {number} amount */
export const filterUrl = (id, amount) => `looks/filter-${filterSlug(id)}-${Math.round(clamp01(amount) * 100)}.ctf`;

/** Which filter a file of a chain is, and how strong; null: not a filter's. @param {string} url */
export function filterOfUrl(url) {
  const m = FILTER.exec(url.split(/[?#]/)[0].split('/').pop() ?? '');
  return m ? { slug: m[1], amount: Number(m[2]) / 100 } : null;
}

/** A curve's value at x (0–1), straight between its points. @param {readonly number[] | undefined} table @param {number} x */
function at(table, x) {
  if (!table?.length) return x;
  if (table.length === 1) return table[0];
  const p = clamp01(x) * (table.length - 1);
  const i = Math.min(table.length - 2, Math.floor(p));
  return lerp(table[i], table[i + 1], p - i);
}

/**
 * A filter's grade at `amount` (0–1), as the library's SVG filter draws it (studio/ui lib/grade): its channel mix,
 * saturation and curves each taken that far from leaving the picture as it is.
 * @param {FilterGrade} grade @param {number} amount
 */
export function filterAt(grade, amount) {
  const k = clamp01(amount);
  const mix = grade.mix?.length === 12 ? grade.mix.map((v, i) => round(lerp(IDENTITY_MIX[i], v, k))) : null;
  const sat = grade.sat != null && grade.sat !== 1 ? round(lerp(1, grade.sat, k)) : 1;
  const curve = (/** @type {number[] | undefined} */ own) => Array.from({ length: SAMPLES }, (_, i) => {
    const x = i / (SAMPLES - 1);
    return round(clamp01(lerp(x, at(own, at(grade.all, x)), k)));
  });
  const curves = grade.all || grade.r || grade.g || grade.b ? { r: curve(grade.r), g: curve(grade.g), b: curve(grade.b) } : null;
  return { mix, sat, curves };
}

/**
 * A filter's file: a color transform made for the screen, of the three operations an SVG filter draws exactly (a
 * matrix with its offsets, the ASC CDL's saturation, clamped, and a 1D LUT a channel).
 * @param {string} id the library's id @param {string} title @param {FilterGrade} grade @param {number} amount
 */
export function filterCtf(id, title, grade, amount) {
  const f = filterAt(grade, amount);
  const esc = (/** @type {string} */ s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const ops = [];
  if (f.mix) {
    ops.push(`    <Matrix name="mix" inBitDepth="32f" outBitDepth="32f">
        <Array dim="3 4">${f.mix.join(' ')}</Array>
    </Matrix>`);
  }
  ops.push(`    <ASC_CDL name="saturation" inBitDepth="32f" outBitDepth="32f" style="Fwd">
        <SOPNode><Slope>1 1 1</Slope><Offset>0 0 0</Offset><Power>1 1 1</Power></SOPNode>
        <SatNode><Saturation>${f.sat}</Saturation></SatNode>
    </ASC_CDL>`);
  const curves = f.curves;
  if (curves) {
    const rows = Array.from({ length: SAMPLES }, (_, i) => `${curves.r[i]} ${curves.g[i]} ${curves.b[i]}`);
    ops.push(`    <LUT1D name="curves" inBitDepth="32f" outBitDepth="32f" interpolation="linear">
        <Array dim="${SAMPLES} 3">
${rows.map((r) => `            ${r}`).join('\n')}
        </Array>
    </LUT1D>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<ProcessList version="2.5" id="${esc(id)}" name="${esc(title)}">
    <Description>${esc(title)}, ${Math.round(clamp01(amount) * 100)} %: OpenFilm's library filter ${esc(id)}, made for the screen (after a clip's output)</Description>
${ops.join('\n')}
</ProcessList>
`;
}
