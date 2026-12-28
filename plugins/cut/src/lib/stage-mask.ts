/**
 * A mask's handles on the picture, apart from the DOM so it can be tested: where the outline and
 * the handles go, and what a drag of each makes of the mask (lib/clip-mask's numbers).
 *
 * Everything is in the clip's or layer's box, unturned, px from its top left (the overlay's px, the picture's scale
 * already in): the box is turned on the stage as the thing is (toLocal / fromLocal), and the mask turns with it.
 *
 *   inside the shape (anywhere in the box for linear and mirror)   moves it
 *   corner and edge squares (a band's two edges for mirror)        resize it about its center (Alt: the far side
 *                                                                  stays; Shift: a corner keeps the proportions)
 *   the round knob above it (along the line for linear / mirror)   turns it (Shift: 15° steps)
 *   the knob below it, pulled outward                              feathers it
 *
 * A shape drawn by hand has its points besides, its corner squares a little off it:
 *
 *   a point                                                        moves it (Shift: level or upright)
 *   a round end of a point's bar                                   bends the line there (Alt: that side alone)
 *   anywhere on the line                                           puts a point there
 */
import {
  MASK_FIELDS, clampMask, onSide, pathOfPoints, pathPoints, pathReach, placedPoints, sideOf, type Mask, type MaskBox, type PathPoint,
} from '@openfilm/film/page';
import { pivotCenter, resizedFrame, type FramePivot, type StageFrame } from './stage-gesture.ts';

/** What the inspector hands the stage while "Edit on picture" is on: the mask of the thing in hand and how to write it. */
export interface MaskSession {
  /** Whose mask: a whole clip (its film.html loc), or a layer inside one (its loc). */
  target: { kind: 'clip'; clipLoc: string } | { kind: 'layer'; loc: string; clipLoc?: string };
  /** Set where the mask is of the clip's own picture (where a layer of its color works), not of its box: the clip's id. */
  picture?: string;
  mask: Mask;
  /** Shows a mask on the picture, nothing written. */
  preview(mask: Mask): void;
  /** Writes it: one change, one undo step. */
  commit(mask: Mask): void;
  /** Takes a preview back off. */
  cancel(): void;
  /** Set while a shape is to be drawn (StageMaskDraw): `mask` is then what it has besides its line. */
  draw?: { done(mask: Mask): void; cancel(): void };
}

type P = { x: number; y: number };

/** How far the knobs sit off the shape (px). */
export const KNOB_GAP = 16;
const TURN_ARM = 48;
/** How far off a shape drawn by hand its corner squares are (px): its points are on it. */
const PEN_GAP = 12;

const rad = (deg: number) => (deg * Math.PI) / 180;
/** Along the shape's own x and y (turned with it). */
const axesOf = (deg: number) => ({ ux: { x: Math.cos(rad(deg)), y: Math.sin(rad(deg)) }, uy: { x: -Math.sin(rad(deg)), y: Math.cos(rad(deg)) } });
const short = (box: MaskBox) => Math.min(box.w, box.h);

/** A point on the stage (overlay px) in the box's own px, the box `frame` (center, size, turn). */
export function toLocal(frame: StageFrame, p: P): P {
  const dx = p.x - frame.cx;
  const dy = p.y - frame.cy;
  const c = Math.cos(rad(-frame.r));
  const s = Math.sin(rad(-frame.r));
  return { x: dx * c - dy * s + frame.w / 2, y: dx * s + dy * c + frame.h / 2 };
}

/** A point in the box's own px on the stage. */
export function fromLocal(frame: StageFrame, p: P): P {
  const dx = p.x - frame.w / 2;
  const dy = p.y - frame.h / 2;
  const c = Math.cos(rad(frame.r));
  const s = Math.sin(rad(frame.r));
  return { x: frame.cx + dx * c - dy * s, y: frame.cy + dx * s + dy * c };
}

/**
 * The shape's own frame in the box: its center (a point on the line for linear / mirror), size and turn. A band's
 * frame is as long as the box's diagonal and as wide as the band; a line's has no width.
 */
export function maskFrame(m: Mask, box: MaskBox): StageFrame {
  const cx = (m.x / 100) * box.w;
  const cy = (m.y / 100) * box.h;
  if (m.shape === 'linear' || m.shape === 'mirror') {
    return { cx, cy, w: Math.hypot(box.w, box.h), h: m.shape === 'mirror' ? (m.h / 100) * short(box) : 0, r: m.rotate };
  }
  return { cx, cy, w: (m.w / 100) * box.w, h: (m.h / 100) * box.h, r: MASK_FIELDS[m.shape].rotate ? m.rotate : 0 };
}

/** The feather in px. */
export const featherPx = (m: Mask, box: MaskBox) => (m.feather / 100) * short(box);

/** The line through `p` along `dir`, as much of it as is inside a w × h box; null when it misses the box. */
export function lineInBox(p: P, dir: P, w: number, h: number): [P, P] | null {
  let t0 = -Infinity;
  let t1 = Infinity;
  for (const [o, d, hi] of [[p.x, dir.x, w], [p.y, dir.y, h]] as const) {
    if (Math.abs(d) < 1e-9) { if (o < 0 || o > hi) return null; continue; }
    const a = (0 - o) / d;
    const b = (hi - o) / d;
    t0 = Math.max(t0, Math.min(a, b));
    t1 = Math.min(t1, Math.max(a, b));
  }
  if (t1 < t0) return null;
  return [{ x: p.x + dir.x * t0, y: p.y + dir.y * t0 }, { x: p.x + dir.x * t1, y: p.y + dir.y * t1 }];
}

export type MaskHandleId = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

/** Where a mask's handles are (box px), each only for the shapes that have it. */
export function maskHandles(m: Mask, box: MaskBox): {
  resize: { id: MaskHandleId; at: P }[];
  turn: P | null;
  /** The feather knob, and the way out it is pulled. */
  feather: { at: P; out: P } | null;
} {
  const f = maskFrame(m, box);
  const fields = MASK_FIELDS[m.shape];
  const { ux, uy } = axesOf(f.r);
  const c = { x: f.cx, y: f.cy };
  const off = (a: number, b: number): P => ({ x: c.x + ux.x * a + uy.x * b, y: c.y + ux.y * a + uy.y * b });
  const fpx = featherPx(m, box);
  if (m.shape === 'linear' || m.shape === 'mirror') {
    const hw = f.h / 2;
    /* the gradient's way, across the line: towards where the picture fades */
    const out = { x: -uy.x, y: -uy.y };
    return {
      resize: m.shape === 'mirror' ? [{ id: 'n', at: off(0, -hw) }, { id: 's', at: off(0, hw) }] : [],
      turn: off(TURN_ARM, 0),
      feather: { at: off(0, -(hw + KNOB_GAP + fpx / 2)), out },
    };
  }
  const ids: [MaskHandleId, number, number][] = [
    ['nw', -1, -1], ['n', 0, -1], ['ne', 1, -1], ['e', 1, 0], ['se', 1, 1], ['s', 0, 1], ['sw', -1, 1], ['w', -1, 0],
  ];
  const pen = m.shape === 'pen', gap = pen ? PEN_GAP : 0;
  return {
    resize: ids.filter(([, hx, hy]) => !pen || (hx && hy)).map(([id, hx, hy]) => ({ id, at: off(hx * (f.w / 2 + gap), hy * (f.h / 2 + gap)) })),
    turn: fields.rotate ? off(0, -(f.h / 2 + gap + KNOB_GAP + 6)) : null,
    feather: fields.feather ? { at: off(0, f.h / 2 + gap + KNOB_GAP + fpx / 2), out: uy } : null,
  };
}

/* ───────────── a shape drawn by hand: its points ───────────── */

/** Its points in the shape's own px, from its middle and unturned: what the overlay's group is turned and placed by. */
export function penPoints(m: Mask, box: MaskBox): PathPoint[] {
  const f = maskFrame(m, box);
  return placedPoints(pathPoints(m.path ?? '') ?? [], f.w / 2, f.h / 2);
}
/** The mask with its line through `points` (as penPoints has them), its place and its size as they are. */
export function withPenPoints(m: Mask, box: MaskBox, points: readonly PathPoint[]): Mask {
  const f = maskFrame(m, box);
  return { ...m, path: pathOfPoints(placedPoints(points, 2 / f.w, 2 / f.h)) };
}

/** The mask as wide and high as its line reaches, and in the middle of it: drawn the same. */
export function fittedPen(m: Mask, box: MaskBox): Mask {
  const points = pathPoints(m.path ?? '');
  if (!points) return m;
  const at = pathReach(points), f = maskFrame(m, box);
  const hw = Math.max((at.x1 - at.x0) / 2, 0.001), hh = Math.max((at.y1 - at.y0) / 2, 0.001);
  const cx = (at.x0 + at.x1) / 2, cy = (at.y0 + at.y1) / 2;
  if (Math.abs(hw - 1) < 5e-4 && Math.abs(hh - 1) < 5e-4 && Math.abs(cx) < 5e-4 && Math.abs(cy) < 5e-4) return m;
  const { ux, uy } = axesOf(f.r), a = (cx * f.w) / 2, b = (cy * f.h) / 2;
  return clampMask({
    ...m,
    x: round2(((f.cx + ux.x * a + uy.x * b) / box.w) * 100), y: round2(((f.cy + ux.y * a + uy.y * b) / box.h) * 100),
    w: round2(m.w * hw), h: round2(m.h * hh),
    path: pathOfPoints(placedPoints(points, 1 / hw, 1 / hh, -cx / hw, -cy / hh)),
  }, box);
}

/** A mask whose line is drawn through `points`, in shares of the box (0 to 1), with the feather and the side `from` has. */
export const drawnPen = (points: readonly PathPoint[], box: MaskBox, from?: Mask | null): Mask => fittedPen({
  shape: 'pen', x: 50, y: 50, w: 100, h: 100, rotate: 0, radius: 0, feather: from?.feather ?? 0, invert: from?.invert ?? false,
  path: pathOfPoints(placedPoints(points, 2, 2, -1, -1)),
}, box);

/** The place on the line nearest to `p` (the shape's own px): which side, how far along it, where and how far off. */
export function nearestOnLine(points: readonly PathPoint[], p: P): { side: number; t: number; at: P; off: number } {
  let best = { side: 0, t: 0, at: { x: 0, y: 0 }, off: Infinity };
  points.forEach((_, side) => {
    const c = sideOf(points, side);
    const look = (t: number) => { const at = onSide(c, t), off = Math.hypot(at.x - p.x, at.y - p.y); if (off < best.off) best = { side, t, at, off }; };
    for (let i = 0; i <= 24; i += 1) look(i / 24);
    if (best.side === side) for (let by = 1 / 48; by > 1e-3; by /= 2) { const { t } = best; look(Math.max(0, t - by)); look(Math.min(1, t + by)); }
  });
  return best;
}

const mix = (a: P, b: P, t: number): P => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/** The line with one more point on it, `t` along its `side`: it runs as it did. The new one is `side + 1`. */
export function withPointOn(points: readonly PathPoint[], side: number, t: number): PathPoint[] {
  const [p0, p1, p2, p3] = sideOf(points, side);
  const next = points.map((p) => ({ ...p })), a = next[side]!, b = next[(side + 1) % next.length]!;
  const straight = !a.ox && !a.oy && !b.ix && !b.iy;
  const ab = mix(p0, p1, t), bc = mix(p1, p2, t), cd = mix(p2, p3, t), l = mix(ab, bc, t), r = mix(bc, cd, t);
  const at = straight ? mix(p0, p3, t) : mix(l, r, t);
  if (!straight) { a.ox = ab.x - p0.x; a.oy = ab.y - p0.y; b.ix = cd.x - p3.x; b.iy = cd.y - p3.y; }
  next.splice(side + 1, 0, { ...at, ...(straight ? { ix: 0, iy: 0, ox: 0, oy: 0 } : { ix: l.x - at.x, iy: l.y - at.y, ox: r.x - at.x, oy: r.y - at.y }) });
  return next;
}

/** The line without its `i`th point; null when it would be no shape. */
export const withoutPoint = (points: readonly PathPoint[], i: number): PathPoint[] | null => (points.length > 3 ? points.filter((_, k) => k !== i) : null);

/** A corner made round (the line runs through it the way its neighbours lie), a round one a corner. */
export function roundedPoint(points: readonly PathPoint[], i: number): PathPoint[] {
  const next = points.map((p) => ({ ...p })), p = next[i]!;
  if (p.ix || p.iy || p.ox || p.oy) { p.ix = 0; p.iy = 0; p.ox = 0; p.oy = 0; return next; }
  const before = points[(i + points.length - 1) % points.length]!, after = points[(i + 1) % points.length]!;
  const along = { x: after.x - before.x, y: after.y - before.y }, length = Math.hypot(along.x, along.y) || 1;
  const way = { x: along.x / length, y: along.y / length };
  const back = Math.hypot(p.x - before.x, p.y - before.y) / 3, on = Math.hypot(after.x - p.x, after.y - p.y) / 3;
  p.ix = -way.x * back; p.iy = -way.y * back; p.ox = way.x * on; p.oy = way.y * on;
  return next;
}

/** What a press on the mask is doing. */
export type MaskDrag =
  | { kind: 'move' }
  | { kind: 'resize'; handle: FramePivot }
  | { kind: 'turn' }
  | { kind: 'feather' }
  /** The `i`th point of a shape drawn by hand, or one end of its bar. */
  | { kind: 'point'; i: number }
  | { kind: 'way'; i: number; side: 'in' | 'out' };

const PIVOT_OF: Record<MaskHandleId, FramePivot> = {
  nw: { hx: -1, hy: -1 }, n: { hx: 0, hy: -1 }, ne: { hx: 1, hy: -1 }, e: { hx: 1, hy: 0 },
  se: { hx: 1, hy: 1 }, s: { hx: 0, hy: 1 }, sw: { hx: -1, hy: 1 }, w: { hx: -1, hy: 0 },
};
export const handlePivot = (id: MaskHandleId): FramePivot => PIVOT_OF[id];

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * The mask after a drag from `from` to `to` (box px), from the mask `m0` at the press. Rounded to 0.01, in range
 * (clampMask).
 */
export function draggedMask(m0: Mask, drag: MaskDrag, box: MaskBox, from: P, to: P, mods: { shift: boolean; alt: boolean }): Mask {
  const d = { x: to.x - from.x, y: to.y - from.y };
  const f = maskFrame(m0, box);
  let next: Mask = m0;
  if (drag.kind === 'move') {
    next = { ...m0, x: round2(m0.x + (d.x / box.w) * 100), y: round2(m0.y + (d.y / box.h) * 100) };
  } else if (drag.kind === 'turn') {
    const a0 = Math.atan2(from.y - f.cy, from.x - f.cx);
    const a1 = Math.atan2(to.y - f.cy, to.x - f.cx);
    let r = m0.rotate + ((a1 - a0) * 180) / Math.PI;
    if (mods.shift) r = Math.round(r / 15) * 15;
    next = { ...m0, rotate: round2(r) };
  } else if (drag.kind === 'feather') {
    const out = maskHandles(m0, box).feather?.out;
    if (!out) return m0;
    /* the feather spreads both ways across its edge, the knob sits at its outer half: it follows the hand */
    const px = Math.max(0, featherPx(m0, box) + 2 * (d.x * out.x + d.y * out.y));
    next = { ...m0, feather: round2((px / short(box)) * 100) };
  } else if (drag.kind === 'point' || drag.kind === 'way') {
    const points = penPoints(m0, box), p = points[drag.i];
    if (!p) return m0;
    const { ux, uy } = axesOf(f.r);
    let by = { x: d.x * ux.x + d.y * ux.y, y: d.x * uy.x + d.y * uy.y };
    if (drag.kind === 'point') {
      if (mods.shift) by = Math.abs(by.x) >= Math.abs(by.y) ? { x: by.x, y: 0 } : { x: 0, y: by.y };
      p.x += by.x; p.y += by.y;
    } else {
      const [x, y, ox, oy] = drag.side === 'in' ? (['ix', 'iy', 'ox', 'oy'] as const) : (['ox', 'oy', 'ix', 'iy'] as const);
      /* its two ends in one line through it, it stays round: the other end turns with this one, as long as it was */
      const other = Math.hypot(p[ox], p[oy]), was = Math.hypot(p[x], p[y]);
      const round = other > 0 && was > 0 && Math.abs(p[x] * p[oy] - p[y] * p[ox]) < 0.02 * other * was && p[x] * p[ox] + p[y] * p[oy] < 0;
      p[x] += by.x; p[y] += by.y;
      const now = Math.hypot(p[x], p[y]);
      if (round && !mods.alt && now > 0) { p[ox] = (-p[x] / now) * other; p[oy] = (-p[y] / now) * other; }
    }
    next = withPenPoints(m0, box, points);
  } else if (m0.shape === 'mirror') {
    const r = resizedFrame({ ...f, h: Math.max(f.h, 0.01) }, { hx: 0, hy: drag.handle.hy }, d, { proportional: false, fromCenter: !mods.alt });
    const band = r.h;
    if (mods.alt) {
      const c = pivotCenter(f, { w: f.w, h: band }, r.pivot);
      next = { ...m0, x: round2((c.x / box.w) * 100), y: round2((c.y / box.h) * 100) };
    }
    next = { ...next, h: round2((band / short(box)) * 100) };
  } else if (MASK_FIELDS[m0.shape].size === 'box') {
    const r = resizedFrame(f, drag.handle, d, { proportional: mods.shift && Boolean(drag.handle.hx && drag.handle.hy), fromCenter: !mods.alt });
    const c = mods.alt ? pivotCenter(f, r, r.pivot) : { x: f.cx, y: f.cy };
    next = { ...m0, x: round2((c.x / box.w) * 100), y: round2((c.y / box.h) * 100), w: round2((r.w / box.w) * 100), h: round2((r.h / box.h) * 100) };
  }
  return clampMask(next, box);
}
