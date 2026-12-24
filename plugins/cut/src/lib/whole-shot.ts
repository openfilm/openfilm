/**
 * A shot in pieces, seen as the one shot it is. A transition on one track cuts the shot it brings in into a head, laid
 * over the end of the shot before it, and its rest (plugins/film/lib/transitions): a click on it picks both, and the
 * inspector shows what one clip has, not what two unrelated ones share. Two halves of a clip cut in two by hand, both
 * in hand, are the same.
 *
 * Pure: read off what each piece plays and when.
 */

/** What is read of a clip (a TimelineBlock has it all). */
export interface ShotPiece {
  /** Its file, with or without a fragment. */
  src?: string;
  startMs: number;
  endMs: number;
  /** Where in its file it starts (the lower end of what it plays), ms; none: at the file's own start. */
  inMs?: number;
  /** `still`: it has no time of its own (a picture). */
  anchor?: { still?: boolean };
  speed?: number;
  reverse?: boolean;
  /** Where it is written: its track and its place on it. */
  loc?: string;
}

/** The pieces of one shot, by their places in it. */
export interface WholeShot<B> {
  first: B;
  last: B;
  /** The longest: what is made for one clip (its cutout, its stabilized copy) is asked about for this one. */
  main: B;
  /** Its first piece lies on a track of its own: a transition's head, which that transition fades in. */
  headApart: boolean;
}

/** How far apart two pieces may start and end and still touch, ms: film.html keeps thousandths of a second. */
const TOUCH_MS = 2;

const trackOf = (loc: string | undefined) => (loc ? loc.slice(0, loc.lastIndexOf('.')) : '');

/** `blocks` as one shot; null when they are not the pieces of one. */
export function wholeShot<B extends ShotPiece>(blocks: readonly B[]): WholeShot<B> | null {
  if (blocks.length < 2) return null;
  const pieces = [...blocks].sort((a, b) => a.startMs - b.startMs);
  const file = (b: ShotPiece) => b.src?.split('#')[0];
  const one = pieces[0]!;
  if (!file(one)) return null;
  const speed = one.speed ?? 1;
  const still = Boolean(one.anchor?.still);
  const length = (b: ShotPiece) => b.endMs - b.startMs;
  for (let i = 1; i < pieces.length; i++) {
    const a = pieces[i - 1]!, b = pieces[i]!;
    if (file(b) !== file(one) || (b.speed ?? 1) !== speed || Boolean(b.reverse) !== Boolean(one.reverse)) return null;
    if (Math.abs(b.startMs - a.endMs) > TOUCH_MS) return null;
    if (Boolean(b.anchor?.still) !== still) return null;
    if (still) continue;
    /* played backwards, the later piece is the earlier part of the file */
    const [lower, upper] = one.reverse ? [b, a] : [a, b];
    if (Math.abs((upper.inMs ?? 0) - ((lower.inMs ?? 0) + length(lower) * speed)) > TOUCH_MS * Math.max(1, speed)) return null;
  }
  return {
    first: one,
    last: pieces[pieces.length - 1]!,
    main: pieces.reduce((best, b) => (length(b) > length(best) ? b : best), one),
    headApart: trackOf(one.loc) !== trackOf(pieces[1]!.loc),
  };
}

/** Its pieces as the one clip they were: they play one stretch of the file, forwards or backwards. */
export const stretchOf = <B extends ShotPiece>({ first, last, main }: WholeShot<B>): B => (
  { ...main, startMs: first.startMs, endMs: last.endMs, inMs: Math.min(first.inMs ?? 0, last.inMs ?? 0) }
);
