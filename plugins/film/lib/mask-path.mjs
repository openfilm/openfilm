// @ts-check
/**
 * The shape of a mask drawn by hand, an SVG path's `d` (clip-mask.mjs `pen`): one closed line through its points, each
 * side straight (`L x y`) or curved (`C x1 y1 x2 y2 x y`), every number absolute: `M-1 -1L1 -1C1 .4 .4 1 0 1Z`. The
 * points as the editor's handles hold them, and back; where a side runs, and how far the whole reaches. Nothing here
 * knows what the numbers are of: a mask's go from −1 to 1 across and down its size.
 */

/**
 * A point of the line, and its two handles from it: the one the line comes in by and the one it goes out by (0, 0: none,
 * a corner on that side).
 * @typedef {{ x: number, y: number, ix: number, iy: number, ox: number, oy: number }} PathPoint
 */
/** @typedef {{ x: number, y: number }} P */

/** At most so many points: what a hand draws, and a style can hold. */
export const MAX_POINTS = 120;

const round = (/** @type {number} */ n) => { const v = Math.round(n * 1e4) / 1e4; return Object.is(v, -0) ? 0 : v; };

/**
 * A path's points; null for anything but one closed line of straight and curved sides.
 * @param {string} d @returns {PathPoint[] | null}
 */
export function pathPoints(d) {
  if (d.length > 12_000 || /[^MLCZ\d\s,.eE+-]/.test(d)) return null;
  const words = d.match(/[MLCZ]|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g) ?? [];
  /** @type {PathPoint[]} */
  const points = [];
  let at = 0;
  /** @param {number} n @returns {number[] | null} */
  const numbers = (n) => {
    const got = words.slice(at, at + n).map(Number);
    at += n;
    return got.length === n && got.every(Number.isFinite) ? got : null;
  };
  let closed = false;
  while (at < words.length) {
    const word = words[at];
    at += 1;
    if (closed) return null;
    if (word === 'M' && !points.length) {
      const n = numbers(2);
      if (!n) return null;
      points.push({ x: n[0], y: n[1], ix: 0, iy: 0, ox: 0, oy: 0 });
    } else if (word === 'L' && points.length) {
      const n = numbers(2);
      if (!n) return null;
      points.push({ x: n[0], y: n[1], ix: 0, iy: 0, ox: 0, oy: 0 });
    } else if (word === 'C' && points.length) {
      const n = numbers(6);
      if (!n) return null;
      const from = points[points.length - 1];
      from.ox = round(n[0] - from.x); from.oy = round(n[1] - from.y);
      points.push({ x: n[4], y: n[5], ix: round(n[2] - n[4]), iy: round(n[3] - n[5]), ox: 0, oy: 0 });
    } else if (word === 'Z' && points.length) closed = true;
    else return null;
  }
  if (!closed) return null;
  /* the last side drawn back to the first point is that point come to again: its way in is the first one's */
  const last = points[points.length - 1], first = points[0];
  if (points.length > 2 && Math.abs(last.x - first.x) < 1e-4 && Math.abs(last.y - first.y) < 1e-4) {
    points.pop();
    first.ix = last.ix; first.iy = last.iy;
  }
  return points.length >= 2 && points.length <= MAX_POINTS ? points : null;
}

/** Whether `d` is such a line. */
export const isMaskPath = (/** @type {string} */ d) => pathPoints(d) != null;

const curved = (/** @type {PathPoint} */ a, /** @type {PathPoint} */ b) => Boolean(a.ox || a.oy || b.ix || b.iy);

/**
 * The `d` of a line through `points`, closed.
 * @param {readonly PathPoint[]} points @returns {string}
 */
export function pathOfPoints(points) {
  const at = (/** @type {number} */ x, /** @type {number} */ y) => `${round(x)} ${round(y)}`;
  let d = `M${at(points[0].x, points[0].y)}`;
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length], home = i === points.length - 1;
    if (curved(a, b)) d += `C${at(a.x + a.ox, a.y + a.oy)} ${at(b.x + b.ix, b.y + b.iy)} ${at(b.x, b.y)}`;
    else if (!home) d += `L${at(b.x, b.y)}`;
  });
  return `${d}Z`;
}

/** The four points of the curve the `i`th side is. @param {readonly PathPoint[]} points @param {number} i @returns {[P, P, P, P]} */
export function sideOf(points, i) {
  const a = points[i], b = points[(i + 1) % points.length];
  return [{ x: a.x, y: a.y }, { x: a.x + a.ox, y: a.y + a.oy }, { x: b.x + b.ix, y: b.y + b.iy }, { x: b.x, y: b.y }];
}

/** Where a curve is at `t`, 0 to 1. @param {readonly P[]} c @param {number} t @returns {P} */
export function onSide(c, t) {
  const u = 1 - t, k = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  return { x: c.reduce((sum, p, i) => sum + p.x * k[i], 0), y: c.reduce((sum, p, i) => sum + p.y * k[i], 0) };
}

/** How far a line through `points` reaches, its curves with it. @param {readonly PathPoint[]} points */
export function pathReach(points) {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  const take = (/** @type {P} */ p) => { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); };
  points.forEach((_, i) => {
    const c = sideOf(points, i);
    take(c[0]); take(c[3]);
    for (const k of /** @type {const} */ (['x', 'y'])) {
      /* where the curve turns back across, and down: its slope is 0 there */
      const [p0, p1, p2, p3] = c.map((p) => p[k]);
      const a = 3 * (p3 - 3 * p2 + 3 * p1 - p0), b = 6 * (p2 - 2 * p1 + p0), e = 3 * (p1 - p0);
      const roots = Math.abs(a) < 1e-9 ? (Math.abs(b) < 1e-9 ? [] : [-e / b])
        : b * b - 4 * a * e < 0 ? [] : [(-b + Math.sqrt(b * b - 4 * a * e)) / (2 * a), (-b - Math.sqrt(b * b - 4 * a * e)) / (2 * a)];
      for (const t of roots) if (t > 0 && t < 1) take(onSide(c, t));
    }
  });
  return { x0, y0, x1, y1 };
}

/** A line through `points` moved and sized: each (x, y) at (x · sx + dx, y · sy + dy). @param {readonly PathPoint[]} points @param {number} sx @param {number} sy @param {number} dx @param {number} dy @returns {PathPoint[]} */
export const placedPoints = (points, sx, sy, dx = 0, dy = 0) => points.map((p) => ({
  x: p.x * sx + dx, y: p.y * sy + dy, ix: p.ix * sx, iy: p.iy * sy, ox: p.ox * sx, oy: p.oy * sy,
}));

/** A path seen in a mirror, left for right. @param {string} d @returns {string} */
export function mirroredPath(d) {
  const points = pathPoints(d);
  return points ? pathOfPoints(placedPoints(points, -1, 1)) : d;
}
