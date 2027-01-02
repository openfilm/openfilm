/**
 * Pure geometric and monotonicity constraints for Cut's CurveEditor.
 *
 * OpenColorIO's GradingBSplineCurve validator (`validateCurve`) requires non-decreasing `y`
 * for `rgb`, `diagonal` (`satSat`), and `hueHue` (with periodic wrap `pts[n-1][1] - 1 <= pts[0][1]`),
 * and non-decreasing `x` (within `[0, 1]` for `hueHue`). Constraining drag/insert points here keeps
 * live preview and serialized CTF files valid at every pointer event.
 */
import { HUE_CURVE_SPLINE, validateCurve, type HueCurve, type Points, type RgbCurve } from 'openfilm/color';

export type CurveKind = RgbCurve | HueCurve | 'satLum' | 'lumLum';

export function removesCurvePoint(kind: CurveKind, index: number, count: number, x: number, y: number, width: number, height: number): boolean {
  if (count <= 2 || (!isFlatCurve(kind) && (index === 0 || index === count - 1))) return false;
  return x < -24 || x > width + 24 || y < -24 || y > height + 24;
}

const MIN_X_GAP = 0.01;
const PERIODIC_MAX_SPAN = 0.998;

const round4 = (n: number): number => Math.round(n * 10000) / 10000;
const ctfFloat = (n: number): number => Math.fround(Number(n.toPrecision(7)));

/** Spline type passed to OpenColorIO's `validateCurve` / `fitCurve`. */
export function curveSplineType(kind: CurveKind) {
  return kind === 'master' || kind === 'red' || kind === 'green' || kind === 'blue'
    ? 'rgb'
    : (HUE_CURVE_SPLINE[kind] ?? 'diagonal');
}

/** Whether the curve is rendered around a horizontal neutral midline (endpoints not x-pinned). */
export function isFlatCurve(kind: CurveKind): boolean {
  return kind === 'hueHue' || kind === 'hueSat' || kind === 'hueLum' || kind === 'lumSat' || kind === 'satLum';
}

/** Whether OpenColorIO enforces non-decreasing `y` on this curve kind. */
export function isMonotoneCurve(kind: CurveKind): boolean {
  const type = curveSplineType(kind);
  return type === 'rgb' || type === 'diagonal' || type === 'hueHue';
}

function isPeriodicSpline(type: ReturnType<typeof curveSplineType>): boolean {
  return type === 'periodic1' || type === 'periodic0' || type === 'hueHue';
}

function clampXRounded(x: number, lo: number, hi: number): number {
  const clamped = Math.min(hi, Math.max(lo, x));
  let r = round4(clamped);
  if (r < lo) r = Math.ceil(lo * 10000) / 10000;
  if (r > hi) r = Math.floor(hi * 10000) / 10000;
  return Math.min(hi, Math.max(lo, r));
}

function clampMonotoneY(kind: CurveKind, list: Points, index: number, targetY: number, fallbackY?: number): number {
  const type = curveSplineType(kind);
  if (type !== 'rgb' && type !== 'diagonal' && type !== 'hueHue') {
    return round4(targetY);
  }

  const n = list.length;
  const rawLow = index > 0
    ? list[index - 1]![1]
    : type === 'hueHue'
      ? Math.max(list[n - 1]![1] - 1, Math.fround(list[n - 1]![1] - 1), Math.fround(ctfFloat(list[n - 1]![1]) - 1))
      : 0;
  const rawHigh = index < n - 1
    ? list[index + 1]![1]
    : type === 'hueHue'
      ? list[0]![1] + 1
      : 1;

  const lowY = Math.min(rawLow, rawHigh);
  const highY = Math.max(rawLow, rawHigh);
  const clamped = Math.min(highY, Math.max(lowY, targetY));

  const okY = (cand: number): boolean => {
    if (!Number.isFinite(cand) || cand < lowY || cand > highY) return false;
    const cf = ctfFloat(cand);
    if (index > 0 && cf < ctfFloat(list[index - 1]![1])) return false;
    if (index < n - 1 && cf > ctfFloat(list[index + 1]![1])) return false;
    if (type === 'hueHue') {
      if (index === 0) {
        const lastY = list[n - 1]![1];
        if (cand < Math.fround(lastY - 1)) return false;
        if (cf < Math.fround(ctfFloat(lastY) - 1)) return false;
      }
      if (index === n - 1) {
        const firstY = list[0]![1];
        if (firstY < Math.fround(cand - 1)) return false;
        if (ctfFloat(firstY) < Math.fround(cf - 1)) return false;
      }
    }
    return true;
  };

  const r = round4(clamped);
  if (okY(r)) return r;

  const ceilLow = Math.ceil(lowY * 10000) / 10000;
  const floorHigh = Math.floor(highY * 10000) / 10000;
  const candidates: number[] = [];

  if (r < lowY || clamped <= lowY + 1e-4) {
    candidates.push(ceilLow, round4(ceilLow + 0.0001));
  }
  if (r > highY || clamped >= highY - 1e-4) {
    candidates.push(floorHigh, round4(floorHigh - 0.0001));
  }
  candidates.push(clamped, ceilLow, floorHigh, lowY, highY);

  if (type === 'hueHue') {
    for (const eps of [1e-7, 1e-6, 1e-5, 1e-4]) {
      if (index === 0) candidates.push(lowY + eps);
      if (index === n - 1) candidates.push(highY - eps);
    }
  }
  if (fallbackY !== undefined) candidates.push(fallbackY);

  for (const cand of candidates) {
    if (okY(cand)) return cand;
  }
  return clamped;
}

function passesValidate(kind: CurveKind, points: Points): boolean {
  const type = curveSplineType(kind);
  const slopes = points.map(() => 0);
  try {
    validateCurve({ points, slopes }, type, kind);
    validateCurve({ points: points.map(([x, y]): [number, number] => [ctfFloat(x), ctfFloat(y)]), slopes }, type, kind);
    return true;
  } catch {
    return false;
  }
}

/** Unlike dragging, exact edits must be rejected as a whole. Keep the other coordinate
 * untouched, including interpolated coordinates with more precision than the fields. */
export function preciseCurvePoint(kind: CurveKind, points: Points, i: number, axis: 0 | 1, input: string | number): Points | null {
  if (typeof input === 'string' && !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(input.trim())) return null;
  const value = Number(input), p = points[i];
  if (!Number.isFinite(value) || !p) return null;
  const prev = points[i - 1], next = points[i + 1];
  const x = axis === 0 ? value : p[0], y = axis === 1 ? value : p[1];
  if (axis === 0) {
    if ((!prev || !next) && !isFlatCurve(kind)) return null;
    if (x < 0 || x > 1 || (prev && x - prev[0] < MIN_X_GAP - 1e-9) || (next && next[0] - x < MIN_X_GAP - 1e-9)) return null;
    if (points.length === 2 && isPeriodicSpline(curveSplineType(kind)) && Math.abs(x - points[1 - i]![0]) > PERIODIC_MAX_SPAN) return null;
  }
  if (kind === 'hueHue' ? Math.abs(y - x) > 0.5 : y < 0 || y > (isFlatCurve(kind) ? 2 : 1)) return null;
  if (isMonotoneCurve(kind) && ((prev && y < prev[1]) || (next && y > next[1]))) return null;
  const out = points.slice();
  const rounded = Math.round(value * 1e5) / 1e5;
  out[i] = axis === 0 ? [rounded, y] : [x, rounded];
  return passesValidate(kind, out) ? out : null;
}

/**
 * Constrains dragging control point `index` in `list` toward `(targetX, targetY)`.
 * Preserves x-ordering (with 0.01 neighbor spacing, pinning endpoints on non-flat curves),
 * hueHue visual offset when x is clamped, and OCIO y-monotonicity for monotone splines.
 */
export function constrainDragPoint(
  kind: CurveKind,
  list: Points,
  index: number,
  targetX: number,
  targetY: number,
  lockInput = false,
): Points {
  const out: Points = list.map(([px, py]) => [px, py]);
  const n = out.length;
  if (index < 0 || index >= n) return out;

  const flat = isFlatCurve(kind);
  const type = curveSplineType(kind);
  const end = !flat && (index === 0 || index === n - 1);

  let rx: number;
  if (end || lockInput) {
    rx = out[index]![0];
  } else {
    const rawLo = index > 0 ? out[index - 1]![0] : 0;
    const rawHi = index < n - 1 ? out[index + 1]![0] : 1;
    let lo = index > 0 ? rawLo + MIN_X_GAP : 0;
    let hi = index < n - 1 ? rawHi - MIN_X_GAP : 1;
    if (n === 2 && isPeriodicSpline(type)) {
      if (index === 0) lo = Math.max(lo, out[1]![0] - PERIODIC_MAX_SPAN);
      if (index === 1) hi = Math.min(hi, out[0]![0] + PERIODIC_MAX_SPAN);
    }
    if (lo <= hi) {
      rx = clampXRounded(targetX, lo, hi);
    } else {
      rx = clampXRounded(targetX, rawLo, rawHi);
    }
    if (index > 0 && ctfFloat(rx) < ctfFloat(rawLo)) rx = rawLo;
    if (index < n - 1 && ctfFloat(rx) > ctfFloat(rawHi)) rx = rawHi;
  }

  const desiredY = kind === 'hueHue' ? rx + (targetY - targetX) : targetY;
  const ry = clampMonotoneY(kind, out, index, desiredY, out[index]![1]);
  out[index] = [rx, ry];

  return passesValidate(kind, out) ? out : list.map(([px, py]) => [px, py]);
}

/**
 * Inserts a new control point at `(targetX, targetY)` into `list`, sorted by `x`, avoiding
 * degenerate `< 0.01` spacing and clamping `y` to preserve OCIO monotonicity.
 * When the clicked slot has `< 0.02` gap between neighbors, selects the nearest existing point
 * instead of inserting an overlapping point.
 */
export function constrainInsertPoint(
  kind: CurveKind,
  list: Points,
  targetX: number,
  targetY: number,
): { points: Points; index: number } {
  const out: Points = list.map(([px, py]) => [px, py]);
  const n = out.length;
  const flat = isFlatCurve(kind);
  const type = curveSplineType(kind);
  const x0 = Math.min(1, Math.max(0, targetX));

  let idx = out.findIndex((p) => p[0] > x0);
  if (idx < 0) idx = n;

  if (!flat) {
    idx = Math.min(Math.max(1, idx), Math.max(1, n - 1));
  } else {
    if (idx === 0 && n > 0 && out[0]![0] - MIN_X_GAP < 0) idx = 1;
    if (idx === n && n > 0 && out[n - 1]![0] + MIN_X_GAP > 1) idx = n - 1;
  }

  const lo = idx > 0 ? out[idx - 1]![0] + MIN_X_GAP : 0;
  const hi = idx < n ? out[idx]![0] - MIN_X_GAP : 1;

  if (lo > hi) {
    let best = 0;
    let bestDist = Infinity;
    for (let k = 0; k < n; k++) {
      const dist = Math.abs(out[k]![0] - x0);
      if (dist < bestDist) {
        bestDist = dist;
        best = k;
      }
    }
    return { points: out, index: best };
  }

  let rx = clampXRounded(x0, lo, hi);
  if (idx > 0 && ctfFloat(rx) < ctfFloat(out[idx - 1]![0])) rx = lo;
  if (idx < n && ctfFloat(rx) > ctfFloat(out[idx]![0])) rx = hi;

  // Periodic wrap check if inserting into a 1-point list (defensive)
  if (n === 1 && isPeriodicSpline(type)) {
    if (idx === 0) rx = Math.max(rx, out[0]![0] - PERIODIC_MAX_SPAN);
    else rx = Math.min(rx, out[0]![0] + PERIODIC_MAX_SPAN);
  }

  const desiredY = kind === 'hueHue' ? rx + (targetY - targetX) : targetY;
  out.splice(idx, 0, [rx, desiredY]);
  const ry = clampMonotoneY(kind, out, idx, desiredY);
  out[idx] = [rx, ry];

  if (!passesValidate(kind, out)) {
    let best = 0;
    let bestDist = Infinity;
    for (let k = 0; k < n; k++) {
      const dist = Math.abs(list[k]![0] - x0);
      if (dist < bestDist) {
        bestDist = dist;
        best = k;
      }
    }
    return { points: list.map(([px, py]) => [px, py]), index: best };
  }
  return { points: out, index: idx };
}
