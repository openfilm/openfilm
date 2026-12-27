/**
 * A shot in pieces, seen as the one shot it is. A transition on one track cuts the shot it brings in into a head, laid
 * over the end of the shot before it, and its rest (plugins/film/lib/transitions): a click on it picks both, and the
 * inspector shows what one clip has, not what two unrelated ones share. Two halves of a clip cut in two by hand, both
 * in hand, are the same, until one of them is put elsewhere, made larger (a punch-in) or says other words: what is set
 * for one shot is written on every piece, and would take that away.
 *
 * Pure: read off what each piece plays and when.
 */
import { averageSpeed, KEYED_PROPS, levelAt, partEndMs, samePace, shiftMotion, type Motion, type SpeedCurve } from '@openfilm/film/page';
import type { VolumeKey } from './clip-volume.ts';
import { keyedBox, type Box } from './motion-keys.ts';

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
  /** Its speed changes along these points, `speed` the average over its own part. */
  curve?: SpeedCurve;
  reverse?: boolean;
  /** Where it is written: its track and its place on it. */
  loc?: string;
  /** Where its picture is put. */
  box?: Box | null;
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

/** `blocks` as one shot, by what they play and when; null when they are not the pieces of one. */
export function wholeShot<B extends ShotPiece>(blocks: readonly B[]): WholeShot<B> | null {
  if (blocks.length < 2) return null;
  const pieces = [...blocks].sort((a, b) => a.startMs - b.startMs);
  const file = (b: ShotPiece) => b.src?.split('#')[0];
  const one = pieces[0]!;
  if (!file(one)) return null;
  const pace = (b: ShotPiece) => ({ speed: b.speed ?? 1, curve: b.curve });
  const still = Boolean(one.anchor?.still);
  const length = (b: ShotPiece) => b.endMs - b.startMs;
  for (let i = 1; i < pieces.length; i++) {
    const a = pieces[i - 1]!, b = pieces[i]!;
    if (file(b) !== file(one) || !samePace(pace(b), pace(one)) || Boolean(b.reverse) !== Boolean(one.reverse)) return null;
    if (Math.abs(b.startMs - a.endMs) > TOUCH_MS) return null;
    if (Boolean(b.anchor?.still) !== still) return null;
    if (still) continue;
    /* played backwards, the later piece is the earlier part of the file */
    const [lower, upper] = one.reverse ? [b, a] : [a, b];
    if (Math.abs((upper.inMs ?? 0) - partEndMs(lower)) > TOUCH_MS * Math.max(1, lower.speed ?? 1)) return null;
  }
  return {
    first: one,
    last: pieces[pieces.length - 1]!,
    main: pieces.reduce((best, b) => (length(b) > length(best) ? b : best), one),
    headApart: trackOf(one.loc) !== trackOf(pieces[1]!.loc),
  };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const placeOf = ({ box }: ShotPiece) => (box ? [box.x, box.y, box.w, box.h, box.r || 0] : null);
/** What a clip's overrides change inside its page: its own fades are not among them. */
export const saidInPage = (overrides: unknown): unknown[] => (Array.isArray(overrides) ? overrides.filter((o: { at?: unknown }) => o.at !== undefined) : []);

/**
 * `blocks` as one shot to change as one clip: its pieces (wholeShot), all in one place on the picture. `saidOf`: what a
 * page's clip changes in its page, the same in two halves cut by hand (a transition's head, on a track of its own, is
 * its rest's whatever it says).
 */
export function shotInHand<B extends ShotPiece>(blocks: readonly B[], saidOf?: (block: B) => unknown): WholeShot<B> | null {
  const shot = wholeShot(blocks);
  if (!shot) return null;
  const pieces = [...blocks].sort((a, b) => a.startMs - b.startMs);
  const alike = (a: B, b: B) => same(placeOf(a), placeOf(b)) && (!saidOf || trackOf(a.loc) !== trackOf(b.loc) || same(saidOf(a), saidOf(b)));
  return pieces.every((b, i) => !i || alike(pieces[i - 1]!, b)) ? shot : null;
}

/** The pieces of the shot `b` is one of, in time: itself, and those of `others` it plays on from or up to. */
export function piecesOf<B extends ShotPiece>(b: B, others: readonly B[]): B[] {
  const pieces = [b], left = others.filter((o) => o !== b);
  for (let i = 0; i < left.length;) if (shotInHand([...pieces, left[i]!])) { pieces.push(...left.splice(i, 1)); i = 0; } else i++;
  return pieces.sort((x, y) => x.startMs - y.startMs);
}

/** Its pieces as the one clip they were: they play one stretch of the file, forwards or backwards. */
export function stretchOf<B extends ShotPiece>({ first, last, main }: WholeShot<B>): B {
  const inMs = Math.min(first.inMs ?? 0, last.inMs ?? 0);
  const speed = main.curve ? { speed: averageSpeed(Math.max(partEndMs(first), partEndMs(last)) - inMs, last.endMs - first.startMs) } : {};
  return { ...main, startMs: first.startMs, endMs: last.endMs, inMs, ...speed };
}

/* ── its keyframes ── */

const TIME_OFF = 0.0021;
/** Two keyframes' values that say the same, as film.html rounds them. */
const alike = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.0011, Math.abs(a) * 1.1e-4) || (Math.abs(a) >= 1 && Math.abs(a - b) <= 0.0051);
const sameKeys = (a: Motion[keyof Motion] = [], b: Motion[keyof Motion] = []) => a.length === b.length && a.every((k, i) => {
  const o = b[i]!, v = [k.v].flat(), w = [o.v].flat();
  return Math.abs(k.t - o.t) <= TIME_OFF && (k.ease ?? 'linear') === (o.ease ?? 'linear') && v.length === w.length && v.every((n, x) => alike(n, w[x]!));
});

/** A shot's keyframes for the piece of it that starts `from` s into it: as a cut leaves them. */
export const pieceMotion = (whole: Motion, from: number): Motion => (from > 0 ? shiftMotion(whole, -from) : whole);

/**
 * The keyframes of a shot in pieces, as those of the one clip it is: `motions`, each piece's, `from`, where each starts
 * in it, s. A cut leaves all of them on the first piece and gives a later one those from there on: then they are the
 * first one's. Changed apart since, each piece's own for its part.
 */
export function wholeMotion(motions: readonly Motion[], from: readonly number[]): Motion {
  const first = motions[0] ?? {}, cut = from.map((at) => pieceMotion(first, at));
  const whole: Motion = {};
  for (const prop of KEYED_PROPS) {
    const keys = motions.every((m, i) => sameKeys(m[prop], cut[i]![prop])) ? first[prop]
      : motions.flatMap((m, i) => (m[prop] ?? []).map((k) => ({ ...k, t: Math.round((k.t + from[i]!) * 1000) / 1000 })).filter((k) => k.t < (from[i + 1] ?? Infinity)));
    if (keys?.length) whole[prop] = keys;
  }
  return whole;
}

/**
 * The volume points of a shot in `pieces` (seconds of its file, clip-volume; `keys`, each piece's), as those of the one
 * clip it is: each piece has those of its part and one where it was cut, which is no point of the shot's when the line
 * runs straight through it, or is held on past the shot's last point.
 */
export function wholeVolumeKeys(pieces: readonly ShotPiece[], keys: readonly (readonly VolumeKey[] | null | undefined)[]): VolumeKey[] | null {
  const all = keys.flatMap((k) => k ?? []).sort((a, b) => a[0] - b[0]).filter((k, i, list) => !i || k[0] - list[i - 1]![0] > 0.0005);
  const cuts = pieces.slice(1).map((b, i) => Math.max(b.inMs ?? 0, pieces[i]!.inMs ?? 0) / 1000);
  const whole = all.filter((k, i) => {
    const before = all[i - 1], after = all[i + 1];
    if ((!before && !after) || !cuts.some((at) => Math.abs(at - k[0]) <= TOUCH_MS / 1000)) return true;
    const through = before && after ? levelAt([before, after], k[0]) : (before ?? after)![1];
    return Boolean(k[2] || before?.[2]) || Math.abs(through - k[1]) > 0.0011;
  });
  return whole.length ? whole : null;
}

/* ── its box, moved while it moves by keyframes ── */

/** A clip whose box is changed: the box it has, the one it is given, its picture's own size, its keyframes. */
export interface BoxChange extends ShotPiece { was: Box; now: Box; own: { w: number; h: number }; motion: Motion }

/**
 * Boxes changed (on the picture, by their fields) at `ms` of the film while their position, size or turn moves: each
 * one's box and keyframes after it, a keyframe there for what moves (motion-keys keyedBox); null: its box is the box.
 * The pieces of one shot are the one clip they are: one keyframe of the shot's, whichever of them the picture is on.
 */
export function keyedBoxes(changes: readonly BoxChange[], ms: number, frame: number): ({ box: Box; motion: Motion } | null)[] {
  const out: ({ box: Box; motion: Motion } | null)[] = changes.map(() => null);
  if (!changes.some((c) => c.motion.translate?.length || c.motion.scale?.length || c.motion.rotate?.length)) return out;
  const left = [...changes].sort((a, b) => a.startMs - b.startMs);
  while (left.length) {
    const pieces = piecesOf(left[0]!, left);
    for (const p of pieces) left.splice(left.indexOf(p), 1);
    const start = pieces[0]!.startMs, from = pieces.map((p) => (p.startMs - start) / 1000);
    const at = (ms - start) / 1000;
    if (at < 0 || ms > pieces[pieces.length - 1]!.endMs) continue;
    const seen = pieces.findLast((p) => ms >= p.startMs)!;
    const whole = wholeMotion(pieces.map((p) => p.motion), from), keyed = keyedBox(seen.was, seen.now, seen.own, whole, at, frame);
    if (keyed) for (const [i, p] of pieces.entries()) out[changes.indexOf(p)] = { box: p === seen ? keyed.box : keyedBox(p.was, p.now, p.own, whole, at, frame)?.box ?? p.was, motion: pieceMotion(keyed.motion, from[i]!) };
  }
  return out;
}
