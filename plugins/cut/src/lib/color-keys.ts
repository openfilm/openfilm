/**
 * A clip's color as its keyframes move it, as the inspector's color pages show and change it: each slider, each color's
 * hue, saturation and lightness, each wheel, each curve, how strong the filter and the LUT are, and each number of the
 * finish moves by itself (plugins/film/lib/clip-motion.mjs COLOR_PROPS and FINISH_PROPS; the film's page draws the color
 * of each moment: color-motion.mjs). What moves is seen, and changed, where the playhead is, as a keyframe there; what
 * does not is the clip's own, in its color's files (lib/clip-color), for all of the clip. Each of its layers moves by
 * itself: the parts of one put over the first have its number in their names (`color-exposure-2`, film-doc's inLayer).
 *
 * Pure: no React, no DOM, so `node --test` runs it.
 */
import { colorIn, elementsOf, evalCurve, fitCurve, isOff, newCtf, withColor } from 'openfilm/color';
import { COLOR_NUMBERS, inLayer, layered, valueAt, type Key, type KeyedProp, type Motion } from '@openfilm/film/page';
import { withKeyAt } from './motion-keys.ts';

/** A part of a color that moves by itself, by its name after `--color-` (openfilm's color/moving.mjs). */
export type ColorPart = keyof typeof COLOR_NUMBERS;
/** The keyframes' name of a part of a color, or of a number of the finish. */
export type ColorProp = Extract<KeyedProp, `color-${string}` | `of-${string}`>;

export const colorProp = (part: ColorPart, layer = 1): ColorProp => `color-${inLayer(part, layer)}` as ColorProp;
/** The same number of layer `layer` as `prop` is of the first (how strong the filter and the LUT are is of no layer). */
export const atLayer = (prop: ColorProp, layer: number): ColorProp => (prop === 'color-filter' || prop === 'color-lut' ? prop : inLayer(prop, layer) as ColorProp);
/** Which layer a number is of; null: of none (how strong the filter or the LUT is). */
export const layerOf = (prop: ColorProp): number | null => (prop === 'color-filter' || prop === 'color-lut' ? null : layered(prop).layer);
/** Whether keyframes are a color's (its finish with it). */
export const isColorProp = (prop: string): prop is ColorProp => prop.startsWith('color-') || prop.startsWith('of-');
/** The parts that are in a layer's file: all but how strong the files after the layers are, and where a layer works. */
const LAYER = (Object.keys(COLOR_NUMBERS) as ColorPart[]).filter((p) => p !== 'filter' && p !== 'lut' && !p.startsWith('place-'));
/** Whether keyframes are of what is in one of the clip's own layers. */
export const isLayerProp = (prop: string): boolean => prop.startsWith('color-') && prop !== 'color-filter' && prop !== 'color-lut';

const same = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((v, i) => v === b[i]);
const asValue = (v: readonly number[]): Key['v'] => (v.length === 1 ? v[0]! : [...v]) as Key['v'];
const hereIn = (keys: readonly Key[] | undefined, at: number, frame: number) => Boolean(keys?.some((k) => Math.abs(k.t - at) < frame / 2));

/** The keyframes of `props`, those of all of them together, in the order of time. */
export const keysOf = (motion: Motion, props: readonly ColorProp[]): Key[] => props.flatMap((p) => motion[p] ?? []).sort((a, b) => a.t - b.t);
/** Whether any of `props` moves. */
export const movesOf = (motion: Motion, props: readonly ColorProp[]): boolean => props.some((p) => motion[p]?.length);
/** Whether each of `props` has a keyframe at `at`. */
export const keyedAt = (motion: Motion, props: readonly ColorProp[], at: number | null, frame: number): boolean => at != null && props.every((p) => hereIn(motion[p], at, frame));
/** All of a clip's keyframes that are its color's. */
export const colorPropsOf = (motion: Motion): ColorProp[] => Object.keys(motion).filter(isColorProp).filter((p) => motion[p]?.length);

/** The motion with the keyframes of `props` gone (a reset of them). */
export function withoutKeysOf(motion: Motion, props: readonly ColorProp[]): Motion {
  if (!movesOf(motion, props)) return motion;
  const next = { ...motion };
  for (const p of props) delete next[p];
  return next;
}
/** The motion with the keyframes of its color's layers those of others, as `to` says for each layer's number (null: gone). */
export function relayered(motion: Motion, to: (layer: number) => number | null): Motion {
  const next = { ...motion };
  const its = colorPropsOf(motion).filter((p) => layerOf(p) != null);
  if (its.every((p) => to(layerOf(p)!) === layerOf(p))) return motion;
  for (const p of its) delete next[p];
  for (const p of its) { const n = to(layerOf(p)!); if (n != null) next[atLayer(layered(p).part as ColorProp, n)] = motion[p]!; }
  return next;
}
/** The motion with its color's keyframes in place of its own (another clip's color put on: they are part of it). */
export function withColorKeysOf(motion: Motion, from: Motion): Motion {
  const next = withoutKeysOf(motion, colorPropsOf(motion));
  const given = colorPropsOf(from);
  return given.length ? { ...next, ...Object.fromEntries(given.map((p) => [p, from[p]])) } : next;
}

/** What `prop`'s keyframes say at `at`; null: it has none. */
export function numbersAt(motion: Motion, prop: ColorProp, at: number): number[] | null {
  const keys = motion[prop];
  if (!keys?.length) return null;
  const v = valueAt(prop, keys, at);
  return typeof v === 'number' ? [v] : [...v as readonly number[]];
}

/** One of the clip's own layers (`layer`; null: it has none) as it is at `at`: what moves of it as its keyframes say (put out, it does nothing). */
export function layerAt(text: string | null, motion: Motion, at: number, id: string, layer = 1): string | null {
  if (isOff(text)) return text;
  const now: Record<string, number[]> = {};
  for (const p of LAYER) { const v = numbersAt(motion, colorProp(p, layer), at); if (v) now[p] = v; }
  return Object.keys(now).length ? withColor(text, now, id) : text;
}

const said = (text: string | null) => (text ? elementsOf(text).map((e) => text.slice(e.from, e.to).replace(/\s+/g, ' ')).join('\n') : '');
/** A changed layer as its file has it: what moves put back to what the file says (its keyframes have the change). */
function asFile(changed: string, text: string | null, moving: readonly ColorPart[], id: string): string {
  const next = withColor(changed, Object.fromEntries(moving.map((p) => [p, colorIn(text, p)])), id);
  return said(next) === said(text) ? text ?? newCtf(id) : next;
}

/**
 * A curve's keyframes with a point more, or one fewer, where one of them was given it (`was` → `is`): the others get
 * one too, on their own curve at the same place across, so that it goes on easing from one to the next.
 */
function alikeCurve(keys: readonly Key[], was: readonly number[], is: readonly number[]): Key[] {
  const n = was.length;
  let i = 0;
  while (i < Math.min(n, is.length) && was[i] === is[i] && was[i + 1] === is[i + 1]) i += 2;
  return keys.map((k) => {
    const v = k.v as unknown as readonly number[];
    if (!Array.isArray(v) || v.length !== n) return k;
    if (is.length === n - 2) return { ...k, v: v.filter((_, at) => at !== i && at !== i + 1) as unknown as Key['v'] };
    if (is.length !== n + 2) return k;
    const points = Array.from({ length: n / 2 }, (_, at) => [Math.fround(v[2 * at]!), Math.fround(v[2 * at + 1]!)] as [number, number]);
    /* between its own points there: a curve's point stays between those beside it */
    const before = points[i / 2 - 1], after = points[i / 2];
    const x = Math.min((after?.[0] ?? 1) - 0.005, Math.max((before?.[0] ?? 0) + 0.005, is[i]!));
    const y = evalCurve(fitCurve({ points, slopes: points.map(() => 0) }, 'rgb'), x, x);
    const next = [...v];
    next.splice(i, 0, Math.round(x * 1e4) / 1e4, Math.min(v[i + 1] ?? 1, Math.max(v[i - 1] ?? 0, Math.round(y * 1e4) / 1e4)));
    return { ...k, v: next as unknown as Key['v'] };
  });
}

/** What a change makes of a clip's own layer and of its keyframes. */
export interface LayerEdit { layer: string; motion: Motion }
/**
 * A change of a clip's own layer, given it as it is: what it makes of it, and the points of a curve it sets (`said`): a
 * layer's file has no curve that is straight, so they are not to be read back from there.
 */
export type LayerChange = { edit: (old: string | null) => string; said?: Partial<Record<ColorPart, readonly number[]>> };

/**
 * A clip's own layer changed by `edit`, given it as it is at `at` seconds of the clip: what is changed of the parts that
 * move becomes a keyframe there, the rest is the file's. Null when it moves and the playhead is off the clip (`at` null).
 */
export function editLayer(text: string | null, motion: Motion, at: number | null, frame: number, { edit, said: points }: LayerChange, id: string, layer = 1): LayerEdit | null {
  const moving = LAYER.filter((p) => motion[colorProp(p, layer)]?.length);
  if (!moving.length) return { layer: edit(text), motion };
  const now = layerAt(text, motion, at ?? 0, id, layer), then = edit(now);
  let next = motion;
  for (const p of moving) {
    const prop = colorProp(p, layer), given = points?.[p];
    const was = given ? numbersAt(motion, prop, at ?? 0)! : colorIn(now, p), is = given ?? colorIn(then, p);
    if (same(was, is)) continue;
    if (at == null) return null;
    if (was.length !== is.length) next = { ...next, [prop]: alikeCurve(next[prop]!, was, is) };
    next = withKeyAt(next, prop, at, asValue(is), frame);
  }
  return { layer: asFile(then, text, moving, id), motion: next };
}

/** The same change made of all of a clip's move (several clips in hand): each keyframe is changed as the file is. */
export function editLayerAll(text: string | null, motion: Motion, { edit, said: points }: LayerChange, id: string, layer = 1): LayerEdit {
  const moving = LAYER.filter((p) => motion[colorProp(p, layer)]?.length);
  if (!moving.length) return { layer: edit(text), motion };
  const next = { ...motion };
  for (const t of new Set(moving.flatMap((p) => motion[colorProp(p, layer)]!.map((k) => k.t)))) {
    const now = layerAt(text, motion, t, id, layer), then = edit(now);
    for (const p of moving) {
      const prop = colorProp(p, layer), was = colorIn(now, p), is = points?.[p] ?? colorIn(then, p);
      if (points?.[p] || !same(was, is)) next[prop] = next[prop]!.map((k) => (k.t === t ? { ...k, v: asValue(is) } : k));
    }
  }
  return { layer: asFile(edit(text), text, moving, id), motion: next };
}

/** One number that moves changed at `at` (null: the playhead is off the clip, so it cannot be), or all along (`'all'`). */
export function editNumber(motion: Motion, prop: ColorProp, at: number | null | 'all', frame: number, fn: (now: number) => number): Motion | null {
  if (at === 'all') return { ...motion, [prop]: motion[prop]!.map((k) => ({ ...k, v: fn(k.v as number) })) };
  if (at == null) return null;
  return withKeyAt(motion, prop, at, fn(numbersAt(motion, prop, at)![0]!), frame);
}

/** What a clip's color is without its keyframes: the layer in hand, its finish (0–1 each), where it works (its numbers), and how strong the clip's filter and its LUT are (0–100). */
export interface OwnColor { text: string | null; finish: Readonly<Record<string, number>>; place?: Readonly<Record<string, number>>; filter: number; lut: number }
/** What a mark pressed changes: the keyframes, and what of the clip's own takes their place, or makes room for them. */
export interface ColorMark { motion: Motion; layer?: string; finish?: Record<string, number>; place?: Record<string, number>; filter?: number; lut?: number }

/**
 * The keyframe mark of `props` pressed, the playhead at `at`: a keyframe there of each at the value it has there, or,
 * each having one, those taken away; the last one of a part taken away leaves its value the clip's own. How strong a
 * filter or a LUT is moves over the whole of it: its file is then the one at full strength. `props` are of one layer.
 */
export function markColor(own: OwnColor, motion: Motion, props: readonly ColorProp[], at: number, frame: number, id: string): ColorMark {
  const off = keyedAt(motion, props, at, frame);
  const layer = Math.max(1, ...props.map((p) => layerOf(p) ?? 1));
  const now = layerAt(own.text, motion, at, id, layer);
  const out: ColorMark = { motion };
  const mine: Record<string, number[]> = {};
  for (const prop of props) {
    if (!off && hereIn(motion[prop], at, frame)) continue;
    const said = prop.startsWith('color-') ? layered(prop.slice(6)).part as ColorPart : null;
    const placed = said?.startsWith('place-') ? said.slice(6) : null, part = placed ? null : said;
    const strength = part === 'filter' || part === 'lut' ? part : null;
    const v = numbersAt(motion, prop, at) ?? (strength ? [own[strength]] : placed ? [own.place?.[placed] ?? 0] : part ? colorIn(now, part) : [own.finish[prop] ?? 0]);
    const fine = v.map((n) => Math.round(n * 1e5) / 1e5);
    const first = !motion[prop]?.length;
    out.motion = withKeyAt(out.motion, prop, at, off ? null : asValue(fine), frame);
    if (strength && first) out[strength] = 100;
    if (!off || out.motion[prop]?.length) continue;
    if (strength) out[strength] = Math.round(fine[0]!);
    else if (placed) out.place = { ...out.place, [placed]: fine[0]! };
    else if (part) mine[part] = fine;
    else out.finish = { ...out.finish, [prop]: fine[0]! };
  }
  if (Object.keys(mine).length) out.layer = withColor(own.text, mine, id);
  return out;
}

/** A style's `animation` without the keyframes of `prop`: how what moves is shown while it is changed, still where it is. */
export function stillColor(animation: string | undefined, prop: ColorProp): string | null {
  const kept = (animation ?? '').split(/,(?![^(]*\))/).map((e) => e.trim()).filter((e) => e && !e.split(/\s+/)[0]!.endsWith(`--${prop}`));
  return kept.join(', ') || null;
}
