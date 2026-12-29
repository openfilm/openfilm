/**
 * A mask's keyframes as the inspector's Mask section and the mask's handles on the picture change them: its position,
 * its size, its turn, its corners and its feather move each by itself (plugins/film/lib/clip-motion.mjs MASK_PROPS; the
 * film's page draws the mask of each moment: mask-motion.mjs). A number that moves is changed where the playhead is, as a
 * keyframe there; one that does not is the mask's own, for all of the clip. Where a layer of a clip's color works
 * (lib/place-keys) moves by the same rules: of the people in the picture, only how soft their edge is.
 *
 * Pure: no React, no DOM, so `node --test` runs it.
 */
import { MASK_FIELDS, valueAt, type Flip, type Key, type Mask, type MaskProp, type Motion, type Place } from '@openfilm/film/page';
import { seenMask } from './flip-look.ts';
import { withKeyAt } from './motion-keys.ts';

export type MaskNumber = 'x' | 'y' | 'w' | 'h' | 'rotate' | 'radius' | 'feather';
/** What of a mask has a keyframe mark of its own: each is one row of the section. */
export type MaskPart = 'place' | 'size' | 'rotate' | 'radius' | 'feather';

const NUMBERS: readonly MaskNumber[] = ['x', 'y', 'w', 'h', 'rotate', 'radius', 'feather'];
const propOf = (n: MaskNumber): MaskProp => `mask-${n}`;
type Shape = Place['shape'];
/** What a shape has besides where it is (the people in the picture: nothing but the feather). */
const fieldsOf = (shape: Shape) => (shape === 'person' ? { size: null, rotate: false, radius: false, feather: true } : MASK_FIELDS[shape]);

/** The numbers a part of a shape's mask has (a band has one size, how wide it is); none where the shape has not that part. */
export function numbersOf(shape: Shape, part: MaskPart): readonly MaskNumber[] {
  const fields = fieldsOf(shape);
  switch (part) {
    case 'place': return shape === 'person' ? [] : ['x', 'y'];
    case 'size': return fields.size === 'box' ? ['w', 'h'] : fields.size === 'band' ? ['h'] : [];
    default: return fields[part] ? [part] : [];
  }
}
const partsOf = (shape: Shape) => (['place', 'size', 'rotate', 'radius', 'feather'] as const).filter((part) => numbersOf(shape, part).length);
const allOf = (shape: Shape) => partsOf(shape).flatMap((part) => numbersOf(shape, part));
/* to a thousandth of a percent: a keyframe put into a move leaves the picture where it was */
const fine = (n: number) => Math.round(n * 1000) / 1000;

/** The keyframes of a part, those of its numbers together, in the order of time. */
export const keysOf = (shape: Shape, motion: Motion, part: MaskPart | null): Key[] => (part ? numbersOf(shape, part) : allOf(shape))
  .flatMap((n) => motion[propOf(n)] ?? []).sort((a, b) => a.t - b.t);
/** Whether anything of the mask moves. */
export const maskMoves = (shape: Shape, motion: Motion): boolean => keysOf(shape, motion, null).length > 0;

/** The mask at `at` seconds of its clip. */
export function maskAt<M extends Place>(mask: M, motion: Motion, at: number): M {
  const next = { ...mask };
  for (const n of allOf(mask.shape)) {
    const keys = motion[propOf(n)];
    if (keys?.length) next[n] = valueAt(propOf(n), keys, at) as number;
  }
  return next;
}

/** A change of a mask: its own numbers, and its clip's keyframes. */
export interface MaskChange<M extends Place = Mask> { mask: M; motion: Motion }

/**
 * The mask changed to `next` at `at` seconds of the clip (null: the playhead is not on it), both it and what it was
 * (`now`) as they are seen, the picture turned over by `flip`. Null when nothing can be changed: what is asked for moves
 * and the playhead is off the clip. `near`: a turn made by hand, kept to the way it was made (from 170° on to 190°, not
 * back to −170°).
 */
export function maskSet<M extends Place>(mask: M, motion: Motion, at: number | null, now: M, next: M, frame: number, { flip = null, near = false }: { flip?: Flip | null; near?: boolean } = {}): MaskChange<M> | null {
  const written = seenMask(next, flip);
  const own = { ...mask, invert: next.invert, ...(written.path ? { path: written.path } : {}) };
  let moved = motion;
  for (const part of partsOf(mask.shape)) {
    const numbers = numbersOf(mask.shape, part);
    const changed = numbers.filter((n) => next[n] !== now[n]);
    if (!changed.length) continue;
    if (!numbers.some((n) => motion[propOf(n)]?.length)) { for (const n of changed) own[n] = written[n]; continue; }
    if (at == null) return null;
    /* a keyframe of a part has all of it: where it is left and right, and up and down */
    for (const n of numbers) {
      let v = written[n];
      if (n === 'rotate' && near) { const was = valueAt(propOf(n), motion[propOf(n)], at) as number; v = was + ((((v - was + 180) % 360) + 360) % 360) - 180; }
      moved = withKeyAt(moved, propOf(n), at, fine(v), frame);
    }
  }
  return { mask: own, motion: moved };
}

const hereIn = (keys: readonly Key[] | undefined, at: number, frame: number) => Boolean(keys?.some((k) => Math.abs(k.t - at) < frame / 2));

/** Whether a part (null: each part of the whole mask) has a keyframe at `at`. */
export function keyedHere(shape: Shape, motion: Motion, part: MaskPart | null, at: number | null, frame: number): boolean {
  return at != null && (part ? [part] : partsOf(shape)).every((one) => numbersOf(shape, one).some((n) => hereIn(motion[propOf(n)], at, frame)));
}

/**
 * A part's keyframe mark pressed (null: the head's, for all of them), the playhead at `at`: a keyframe there at the
 * value it has there, or, there being one, that one taken away; the last one taken away leaves its value the mask's own.
 */
export function maskMark<M extends Place>(mask: M, motion: Motion, part: MaskPart | null, at: number, frame: number): MaskChange<M> {
  const off = keyedHere(mask.shape, motion, part, at, frame);
  const now = maskAt(mask, motion, at);
  const own = { ...mask };
  let next = motion;
  for (const one of part ? [part] : partsOf(mask.shape)) {
    /* the head's: those there already are kept */
    if (!off && keyedHere(mask.shape, motion, one, at, frame)) continue;
    for (const n of numbersOf(mask.shape, one)) {
      next = withKeyAt(next, propOf(n), at, off ? null : fine(now[n]), frame);
      if (off && motion[propOf(n)]?.length && !next[propOf(n)]?.length) own[n] = fine(now[n]);
    }
  }
  return { mask: own, motion: next };
}

/** A change of a mask that is for all of its move (several clips in hand): each keyframe's value is changed as the mask's own is. */
export function maskAll<M extends Place>(mask: M, motion: Motion, fn: (m: M) => M, flip: Flip | null): Motion {
  const next = { ...motion };
  for (const n of allOf(mask.shape)) {
    const keys = motion[propOf(n)];
    if (!keys?.length) continue;
    next[propOf(n)] = keys.map((k) => {
      const was = seenMask(maskAt(mask, motion, k.t), flip), now = fn(was);
      return now[n] === was[n] ? k : { ...k, v: fine(seenMask(now, flip)[n]) };
    });
  }
  return next;
}

/** A clip's keyframes in two: its mask's, and the others. */
export function apart(motion: Motion): { mask: Motion; rest: Motion } {
  const of = (is: boolean) => Object.fromEntries(Object.entries(motion).filter(([prop]) => prop.startsWith('mask-') === is)) as Motion;
  return { mask: of(true), rest: of(false) };
}

/** A mask's keyframes on a picture turned over by `flip`, from what is written to what is seen, and back (as flip-look seenMask). */
export function seenKeys(motion: Motion, flip: Flip | null): Motion {
  if (!flip) return motion;
  const next = { ...motion };
  const each = (prop: MaskProp, fn: (v: number) => number) => { if (motion[prop]?.length) next[prop] = motion[prop]!.map((k) => ({ ...k, v: fine(fn(k.v as number)) })); };
  if (flip.x) each('mask-x', (v) => 100 - v);
  if (flip.y) each('mask-y', (v) => 100 - v);
  const turn = (v: number) => (flip.x === flip.y ? v + 180 : flip.x ? 0 - v : 180 - v);
  /* whole turns taken off all of them alike: it still turns the way it did */
  const whole = Math.round(turn(motion['mask-rotate']?.[0]?.v as number || 0) / 360) * 360;
  each('mask-rotate', (v) => turn(v) - whole);
  return next;
}

/** A clip's keyframes with those of its mask that a mask of `shape` has no use for gone (null: all of them, it has no mask). */
export function keptKeys(motion: Motion, from: Shape, shape: Shape | null): Motion {
  const next = { ...motion };
  for (const n of NUMBERS) {
    const same = shape && allOf(shape).includes(n) && (n !== 'h' || fieldsOf(from).size === fieldsOf(shape).size);
    if (!same) delete next[propOf(n)];
  }
  return next;
}

/** A style's `animation` without its mask's keyframes: how a mask is shown while it is dragged, still where it is. */
export function stillMask(animation: string | undefined): string | null {
  /* no bracket of an animation's timing (`cubic-bezier(…)`) is split at its commas */
  const kept = (animation ?? '').split(/,(?![^(]*\))/).map((e) => e.trim()).filter((e) => e && !/--mask-[a-z]+$/.test(e.split(/\s+/)[0]!));
  return kept.join(', ') || null;
}
