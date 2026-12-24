/**
 * A clip's speed over its time: `speed-curve="2 1, 3.4 5, 6 1"`, points of a second of its file (as `#t=` counts them)
 * and the speed there, 1 as it was shot. Between two points the speed goes from one to the other over the film's time,
 * easing out of the one and into the other; before the first and after the last it stays as it is there.
 *
 * The clip's `speed` is the average over the part it plays, and says how long the clip lasts, with a curve or without
 * one: what the curve says is brought to it. So whatever reads a clip's length needs nothing of the curve, and a clip
 * cut in two, or trimmed, keeps the same points in both parts and plays as before (each part with its own average).
 *
 * Pure, and shared: the player, the exports and the editor read the same clock.
 *
 * @typedef {[number, number]} CurvePoint a second of the file, and the speed there
 * @typedef {[number, number, number]} ClockPoint a second into the clip on the film (below 0: before it starts), the second of the file shown there, and the speed there
 * @typedef {{ from: number, to: number, speed: number, length: number, clock?: ClockPoint[] }} CurvedSpan
 */

/** How many points a curve has: two at least, and no more than a person would draw. */
export const CURVE_POINTS = /** @type {const} */ ([2, 60]);

/** How far a stretch from speed `a` to speed `b` has gone, `t` of its time in (0 to 1), as a part of its time at speed 1. */
const gone = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ t) => a * t + (b - a) * (t ** 3 - t ** 4 / 2);
/** The speed there. */
const pace = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ t) => a + (b - a) * t * t * (3 - 2 * t);
/** When a stretch has gone `x` (0 to its whole, `(a + b) / 2`), as a part of its time. */
function whenGone(/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ x) {
  const whole = (a + b) / 2;
  if (x <= 0) return 0;
  if (x >= whole) return 1;
  /* it only ever goes on, so Newton's steps are kept between what is known to be before and after */
  let lo = 0, hi = 1, t = x / whole;
  for (let i = 0; i < 40; i++) {
    const off = gone(a, b, t) - x;
    if (Math.abs(off) < 1e-13) break;
    if (off > 0) hi = t; else lo = t;
    const next = t - off / pace(a, b, t);
    t = next > lo && next < hi ? next : (lo + hi) / 2;
  }
  return t;
}

/** The points as a curve takes them: in order, one at a second. @param {readonly (readonly number[])[]} points @returns {CurvePoint[]} */
export function curveInOrder(points) {
  /** @type {CurvePoint[]} */
  const out = [];
  for (const [s, v] of [...points].sort((a, b) => a[0] - b[0])) {
    if (out.length && s - out[out.length - 1][0] < 1e-6) out[out.length - 1] = [out[out.length - 1][0], v];
    else out.push([s, v]);
  }
  return out;
}

/** What is wrong with a curve as a clip's field, or null. @param {unknown} points @param {number} min @param {number} max */
export function curveProblem(points, min, max) {
  const [least, most] = CURVE_POINTS;
  if (!Array.isArray(points) || points.length < least || points.length > most) return `has ${least} to ${most} points, each a second of the file and the speed there`;
  for (const p of points) {
    if (!Array.isArray(p) || p.length !== 2 || !p.every((v) => typeof v === 'number' && Number.isFinite(v)) || p[0] < 0) return 'is points of a second of the file (0 or more) and the speed there';
    if (p[1] < min || p[1] > max) return `has speeds from ${min} to ${max}`;
  }
  return points.every((p, i) => i === 0 || p[0] > points[i - 1][0]) ? null : 'goes forward in the file: each point after the one before it';
}

/** Seconds of film from the curve's first point to second `s` of the file, at the speeds it says. @param {readonly CurvePoint[]} points @param {number} s */
function filmTo(points, s) {
  const [first, last] = [points[0], points[points.length - 1]];
  if (s <= first[0]) return (s - first[0]) / first[1];
  let at = 0;
  for (let i = 1; i < points.length; i++) {
    const [s0, v0] = points[i - 1], [s1, v1] = points[i];
    const takes = (s1 - s0) / ((v0 + v1) / 2);
    if (s <= s1) return at + takes * whenGone(v0, v1, (s - s0) / takes);
    at += takes;
  }
  return at + (s - last[0]) / last[1];
}

/** The average speed of a curve over [from, to) of the file: what a clip that plays it as it says has as its `speed`. @param {readonly CurvePoint[]} points @param {number} from @param {number} to */
export function curveAverage(points, from, to) {
  if (!(to > from)) return curveSpeedAt(points, from);
  return (to - from) / (filmTo(points, to) - filmTo(points, from));
}

/** The speed a curve says at second `s` of the file. @param {readonly CurvePoint[]} points @param {number} s */
export function curveSpeedAt(points, s) {
  const [first, last] = [points[0], points[points.length - 1]];
  if (s <= first[0]) return first[1];
  for (let i = 1; i < points.length; i++) {
    const [s0, v0] = points[i - 1], [s1, v1] = points[i];
    if (s <= s1) { const takes = (s1 - s0) / ((v0 + v1) / 2); return pace(v0, v1, whenGone(v0, v1, (s - s0) / takes)); }
  }
  return last[1];
}

/**
 * The clock of a clip that plays [from, to) of its file at the average `speed`, bent by `points`: the curve's points
 * where they fall on the clip's own time. Plain numbers, so it goes wherever the clip's span does.
 * @param {readonly CurvePoint[]} points @param {number} from @param {number} to @param {number} speed @returns {ClockPoint[]}
 */
export function curveClock(points, from, to, speed) {
  const k = speed / curveAverage(points, from, to);
  const start = filmTo(points, from);
  return points.map(([s, v]) => [(filmTo(points, s) - start) / k, s, v * k]);
}

/** The second of the file a clock shows `local` seconds into its clip. @param {readonly ClockPoint[]} clock @param {number} local */
export function clockSource(clock, local) {
  const [first, last] = [clock[0], clock[clock.length - 1]];
  if (local <= first[0]) return first[1] + (local - first[0]) * first[2];
  if (local >= last[0]) return last[1] + (local - last[0]) * last[2];
  let lo = 0, hi = clock.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (clock[mid][0] <= local) lo = mid; else hi = mid; }
  const [t0, s0, v0] = clock[lo], [t1, , v1] = clock[hi], takes = t1 - t0;
  return s0 + takes * gone(v0, v1, (local - t0) / takes);
}

/** The seconds into its clip at which a clock shows second `s` of the file. @param {readonly ClockPoint[]} clock @param {number} s */
export function clockFilm(clock, s) {
  const [first, last] = [clock[0], clock[clock.length - 1]];
  if (s <= first[1]) return first[0] + (s - first[1]) / first[2];
  if (s >= last[1]) return last[0] + (s - last[1]) / last[2];
  let lo = 0, hi = clock.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (clock[mid][1] <= s) lo = mid; else hi = mid; }
  const [t0, s0, v0] = clock[lo], [t1, , v1] = clock[hi], takes = t1 - t0;
  return t0 + takes * whenGone(v0, v1, (s - s0) / takes);
}

/** The speed `local` seconds into its clip. @param {readonly ClockPoint[]} clock @param {number} local */
export function clockSpeed(clock, local) {
  const [first, last] = [clock[0], clock[clock.length - 1]];
  if (local <= first[0]) return first[2];
  if (local >= last[0]) return last[2];
  const i = clock.findIndex(([t]) => t > local);
  const [t0, , v0] = clock[i - 1], [t1, , v1] = clock[i];
  return pace(v0, v1, (local - t0) / (t1 - t0));
}

/** The fastest and the slowest a clock goes within [0, length]. @param {readonly ClockPoint[]} clock @param {number} length @returns {[number, number]} */
export function clockRange(clock, length) {
  const at = [clockSpeed(clock, 0), clockSpeed(clock, length), ...clock.filter(([t]) => t > 0 && t < length).map(([, , v]) => v)];
  return [Math.min(...at), Math.max(...at)];
}

/** `points` moved `by` seconds along the file (the content of its clip slid under it, another file in its place), none before 0. @param {readonly CurvePoint[]} points @param {number} by @returns {CurvePoint[]} */
export const curveMoved = (points, by) => curveInOrder(points.map(([s, v]) => [Math.max(0, s + by), v]));

/** As film.html writes it, and back. */
export const curveText = (/** @type {readonly CurvePoint[]} */ points) => points.map(([s, v]) => `${Number(s.toFixed(3))} ${Number(v.toFixed(4))}`).join(', ');
/** @param {string} text @returns {CurvePoint[] | null} */
export function curveOfText(text) {
  const points = text.split(',').map((p) => p.trim().split(/\s+/).map(Number));
  return points.every((p) => p.length === 2 && p.every(Number.isFinite)) ? /** @type {CurvePoint[]} */ (points) : null;
}
