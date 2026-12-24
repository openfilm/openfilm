/**
 * What is followed through a clip's footage (filmApi.follow says where it is in every picture of the file), as the
 * editor uses it: a region put on the picture goes over to the file's picture, and the places found come back as the
 * clip shows them and at its own time, evened, and as few keyframes as say the same. A mask that goes with what is under
 * it, a title or a sticker that goes with something in the shot beneath it, and a shot that is moved so that something
 * in it stays in the middle are all made of them.
 *
 * Pure: no React, no DOM, so `node --test` runs it.
 */
import { MASK_FIELDS, type Flip, type Key, type KeyedProp, type Mask, type Motion } from '@openfilm/film/page';
import type { Rect } from './stage-crop.ts';

/** A place the file was followed to: its second of the file, the middle in % of the file's picture, the size and the turn against the region's. */
export interface FoundPlace { t: number; x: number; y: number; size: number; turn: number; sure: number }
/** A region of a picture: its middle and its size (% of the picture), its turn (degrees), an ellipse or a rectangle. */
export interface Region { x: number; y: number; w: number; h: number; turn: number; round: boolean }
/** How a clip shows its file's picture: the picture's own size, its box (px), how it fills it, and which ways it is turned over. */
export interface Shown { own: { w: number; h: number }; box: { w: number; h: number }; fit: string; position: readonly [number, number]; flip: Flip | null }
/** Where what is followed is at a moment: the clip's second, the middle (px of its box from the box's top left, or of the stage), its size and its turn since the start. */
export interface Step { t: number; x: number; y: number; size: number; turn: number }
/** What of it is followed. */
export interface FollowParts { place: boolean; size: boolean; turn: boolean }

const within = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** What is followed in a file: a region of its picture as it is at `at`, over the part from `from` to `to` (s of the file). */
export interface FollowAsk { at: number; from: number; to: number; region: Region }
/** How it ended on the way to the end, and back to the start: all of it, lost on the way, or nothing there to follow. */
export interface FollowEnded { end: 'over' | 'lost' | 'plain'; back?: 'over' | 'lost' }
/** Follows it in the picture of one piece: its own copy, where what it shows is not its file's. */
export type FollowPiece<P> = (piece: P, ask: FollowAsk, onFound: (places: FoundPlace[]) => void) => Promise<FollowEnded>;

/**
 * Followed through the pieces of a clip that each have a picture of their own (each steadied by itself): in the one it
 * is begun in, then on into the next from where it was at their joint, and back into the ones before.
 */
export async function followPieces<P extends { from: number; to: number }>(pieces: readonly P[], ask: FollowAsk, follow: FollowPiece<P>, onFound: (places: FoundPlace[]) => void): Promise<FollowEnded> {
  const all = [...pieces].sort((a, b) => a.from - b.from), i = Math.max(0, all.findIndex((p, n) => ask.at < p.to || n === all.length - 1));
  /* the first and the last place found, against the region asked about */
  let first: FoundPlace = { t: ask.at, x: ask.region.x, y: ask.region.y, size: 1, turn: 0, sure: 1 }, last = first;
  const go = async (piece: P, at: number, was: FoundPlace) => {
    const from = Math.max(ask.from, piece.from), to = Math.min(ask.to, piece.to);
    if (!(to > from)) return { end: 'over', back: 'over' } as FollowEnded;
    const region = { ...ask.region, x: was.x, y: was.y, w: ask.region.w * was.size, h: ask.region.h * was.size, turn: ask.region.turn + was.turn };
    return follow(piece, { at: within(at, from, to), from, to, region }, (places) => {
      const some = places.map((p) => ({ ...p, size: p.size * was.size, turn: p.turn + was.turn }));
      for (const p of some) { if (p.t < first.t) first = p; if (p.t > last.t) last = p; }
      onFound(some);
    });
  };
  const here = await go(all[i]!, ask.at, first);
  if (here.end === 'plain') return here;
  let end = here.end, back = here.back ?? 'over';
  for (let n = i + 1; end === 'over' && n < all.length; n += 1) { const r = await go(all[n]!, all[n]!.from, last); end = r.end === 'over' ? 'over' : 'lost'; }
  for (let n = i - 1; back === 'over' && n >= 0; n -= 1) { const r = await go(all[n]!, all[n]!.to, first); back = r.end === 'plain' ? 'lost' : r.back ?? 'over'; }
  return { end, back };
}

/** Where the whole of the file's picture is in the clip's box (px; what is past the box is cut away there). */
export function pictureIn({ own, box, fit, position }: Shown): Rect {
  const kx = box.w / own.w, ky = box.h / own.h;
  const [sx, sy] = fit === 'fill' ? [kx, ky] : fit === 'cover' ? [Math.max(kx, ky), Math.max(kx, ky)] : fit === 'none' ? [1, 1] : [Math.min(kx, ky), Math.min(kx, ky)];
  const w = own.w * sx, h = own.h * sy;
  return { x: ((box.w - w) * position[0]) / 100, y: ((box.h - h) * position[1]) / 100, w, h };
}

const turned = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180;

/** An area of the clip's box (% of the box, as it is seen) as a region of the file's own picture; null when it is off the picture. */
export function regionIn(shown: Shown, area: Region): Region | null {
  const pic = pictureIn(shown), { box, flip } = shown;
  const cx = (area.x / 100) * box.w, cy = (area.y / 100) * box.h;
  let x = ((cx - pic.x) / pic.w) * 100, y = ((cy - pic.y) / pic.h) * 100;
  if (flip?.x) x = 100 - x;
  if (flip?.y) y = 100 - y;
  const w = (((area.w / 100) * box.w) / pic.w) * 100, h = (((area.h / 100) * box.h) / pic.h) * 100;
  /* its middle off the picture: there is nothing under it to follow */
  if (x < -w / 4 || x > 100 + w / 4 || y < -h / 4 || y > 100 + h / 4) return null;
  return { x, y, w: within(w, 0.5, 150), h: within(h, 0.5, 150), turn: turned(flip && flip.x !== flip.y ? -area.turn : area.turn), round: area.round };
}

/** The places as the clip shows them: in its box, at its seconds (`timeOf` of a second of the file), in the order of time. */
export function stepsIn(shown: Shown, places: readonly FoundPlace[], timeOf: (s: number) => number): Step[] {
  const pic = pictureIn(shown), { flip } = shown, over = Boolean(flip && flip.x !== flip.y);
  return places.map((p) => ({
    t: timeOf(p.t),
    x: pic.x + ((flip?.x ? 100 - p.x : p.x) / 100) * pic.w,
    y: pic.y + ((flip?.y ? 100 - p.y : p.y) / 100) * pic.h,
    size: p.size, turn: over ? 0 - p.turn : p.turn,
  })).sort((a, b) => a.t - b.t);
}

/**
 * The steps evened over about `over` s to each side: what trembles by less than a picture's grain is not what is
 * followed moving. Its ends stay where they are.
 */
export function evened(steps: readonly Step[], over: number): Step[] {
  if (!(over > 0) || steps.length < 3) return [...steps];
  return steps.map((s, i) => {
    /* as much on one side as on the other, so a straight move stays where it is */
    const room = Math.min(s.t - steps[0]!.t, steps[steps.length - 1]!.t - s.t, over * 2.5);
    let sum = 0, x = 0, y = 0, size = 0, turn = 0;
    const take = (o: Step) => {
      const off = (o.t - s.t) / over, k = Math.exp(-0.5 * off * off);
      sum += k; x += k * o.x; y += k * o.y; size += k * o.size; turn += k * o.turn;
    };
    for (let j = i; j >= 0 && s.t - steps[j]!.t <= room + 1e-6; j -= 1) take(steps[j]!);
    for (let j = i + 1; j < steps.length && steps[j]!.t - s.t <= room + 1e-6; j += 1) take(steps[j]!);
    return { t: s.t, x: x / sum, y: y / sum, size: size / sum, turn: turn / sum };
  });
}

/** One moment's numbers of a part that is keyed as one. */
export interface Row { t: number; v: number[] }

/** As few of the rows as say the same when it is gone straight from one to the next: none left out is further off than `most` (of each number). */
export function thinned(rows: readonly Row[], most: readonly number[]): Row[] {
  if (rows.length < 3) return [...rows];
  const keep = new Set([0, rows.length - 1]), left: [number, number][] = [[0, rows.length - 1]];
  while (left.length) {
    const [a, b] = left.pop()!, from = rows[a]!, to = rows[b]!;
    let worst = 0, at = -1;
    for (let i = a + 1; i < b; i += 1) {
      const row = rows[i]!, k = (row.t - from.t) / Math.max(1e-9, to.t - from.t);
      let off = 0;
      for (const [n, m] of most.entries()) off = Math.max(off, Math.abs(row.v[n]! - (from.v[n]! + (to.v[n]! - from.v[n]!) * k)) / m);
      if (off > worst) { worst = off; at = i; }
    }
    if (worst > 1 && at > 0) { keep.add(at); left.push([a, at], [at, b]); }
  }
  return [...keep].sort((a, b) => a - b).map((i) => rows[i]!);
}

const ms = (t: number) => Math.round(t * 1000) / 1000;

/** `keys` with those from the first of `next` to its last taken out and `next` in their place (one within half a frame of its ends too). */
export function replaced(keys: readonly Key[] | undefined, next: readonly Key[], frame: number): Key[] {
  if (!next.length) return [...(keys ?? [])];
  const from = next[0]!.t - frame / 2, to = next[next.length - 1]!.t + frame / 2;
  return [...(keys ?? []).filter((k) => k.t < from || k.t > to), ...next].sort((a, b) => a.t - b.t);
}

/** Keyframes of some numbers that go together, each number its own property: put in place of those there were over that time. */
function keyed(motion: Motion, props: readonly KeyedProp[], rows: readonly Row[], places: number, frame: number): Motion {
  const next: Motion = { ...motion }, k = 10 ** places;
  for (const [n, prop] of props.entries()) next[prop] = replaced(motion[prop], rows.map((r) => ({ t: ms(r.t), v: Math.round(r.v[n]! * k) / k })), frame);
  return next;
}

/** The steps a clip `long` s long shows: those within it (a frame's half past its ends counts as the end). */
export function stepsWithin(steps: readonly Step[], long: number, frame: number): Step[] {
  return steps.filter((s) => s.t > -frame * 0.75 && s.t < long + frame * 0.75).map((s) => ({ ...s, t: within(s.t, 0, long) }))
    .filter((s, i, all) => !i || s.t - all[i - 1]!.t > 0.0005);
}

/**
 * A mask that goes with what is under it: its keyframes over the `steps` (px of its clip's `box`), from the mask as it is
 * seen where it was started. What is not followed, and what was keyed before and after them, stays.
 */
export function maskFollowed(mask: Mask, motion: Motion, steps: readonly Step[], box: { w: number; h: number }, parts: FollowParts, frame: number): Motion {
  const fields = MASK_FIELDS[mask.shape];
  let next = motion;
  if (parts.place) {
    const rows = steps.map((s) => ({ t: s.t, v: [(s.x / box.w) * 100, (s.y / box.h) * 100] }));
    next = keyed(next, ['mask-x', 'mask-y'], thinned(rows, [(0.7 / box.w) * 100, (0.7 / box.h) * 100]), 2, frame);
  }
  if (parts.size && fields.size) {
    const rows = steps.map((s) => ({ t: s.t, v: [mask.w * s.size, mask.h * s.size] })), most = Math.max(0.4, 0.004 * Math.max(mask.w, mask.h));
    if (fields.size === 'box') next = keyed(next, ['mask-w', 'mask-h'], thinned(rows, [most, most]), 2, frame);
    else next = keyed(next, ['mask-h'], thinned(rows.map((r) => ({ t: r.t, v: [r.v[1]!] })), [most]), 2, frame);
  }
  if (parts.turn && fields.rotate) next = keyed(next, ['mask-rotate'], thinned(steps.map((s) => ({ t: s.t, v: [mask.rotate + s.turn] })), [0.3]), 2, frame);
  return next;
}

/** What a mask is followed by: what is inside it (a line's and a band's, what is around its middle). */
export function areaOf(mask: Mask, box: { w: number; h: number }): Region {
  const fields = MASK_FIELDS[mask.shape];
  if (fields.size === 'box') return { x: mask.x, y: mask.y, w: mask.w, h: mask.h, turn: mask.rotate, round: mask.shape !== 'rect' };
  /* as large across as it is down, by the picture and not by the box's proportions */
  const side = 0.3 * Math.min(box.w, box.h);
  const h = fields.size === 'band' ? (mask.h / 100) * box.h : side;
  return { x: mask.x, y: mask.y, w: (Math.max(side, h) / box.w) * 100, h: (h / box.h) * 100, turn: mask.rotate, round: false };
}
