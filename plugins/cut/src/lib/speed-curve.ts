/**
 * A clip's speed curve as the inspector draws it: points along the clip as it plays (0 its first moment, 1 its last; a
 * reversed clip's first moment is the end of its part) and the speed there. film.html has them by the second of the
 * file (`speed-curve`, plugins/film/lib/speed-curve.mjs), which is what a cut or a trim leaves alone; here they are
 * what a person sees. And the curves to start from.
 *
 * Pure.
 */
import { averageSpeed, curveAverage, curveSpeedAt, localMsOf, partEndMs, type SpeedCurve, type TimedClip } from '@openfilm/film/page';

/** Where along the clip, 0 to 1, and how fast it plays there. */
export interface SpeedPoint { x: number; v: number }

/** The slowest and the fastest the box goes, 1× in its middle. */
export const CURVE_SPEED_MIN = 0.1;
export const CURVE_SPEED_MAX = 10;
/** Two points are never nearer along the clip than this. */
export const POINT_GAP = 0.01;

/** The curves to start from, along the clip as it plays. */
export const SPEED_CURVES: readonly { id: 'custom' | 'montage' | 'hero' | 'bullet' | 'jump' | 'flashIn' | 'flashOut'; points: readonly (readonly [number, number])[] }[] = [
  { id: 'custom', points: [[0, 1], [0.25, 1], [0.5, 1], [0.75, 1], [1, 1]] },
  { id: 'montage', points: [[0, 2.2], [0.25, 5.2], [0.45, 0.5], [0.55, 0.5], [0.8, 4.5], [1, 1.6]] },
  { id: 'hero', points: [[0, 1.2], [0.3, 5], [0.42, 0.5], [0.56, 0.5], [0.7, 5], [1, 1.2]] },
  { id: 'bullet', points: [[0, 5], [0.36, 5], [0.46, 0.5], [0.56, 0.5], [0.66, 5], [1, 5]] },
  { id: 'jump', points: [[0, 1], [0.3, 1], [0.42, 6], [0.62, 6], [0.72, 1], [1, 1]] },
  { id: 'flashIn', points: [[0, 6], [0.35, 6], [0.6, 1], [1, 1]] },
  { id: 'flashOut', points: [[0, 1], [0.4, 1], [0.65, 6], [1, 6]] },
];
export type SpeedCurveId = (typeof SPEED_CURVES)[number]['id'];

export const pointsOf = (id: SpeedCurveId): SpeedPoint[] => SPEED_CURVES.find((c) => c.id === id)!.points.map(([x, v]) => ({ x, v }));

/** A speed as the box sets it: three figures, 1× taken near it, inside what the box goes to. */
export function curveSpeed(v: number): number {
  const near = Math.abs(Math.log10(v)) < 0.02 ? 1 : v;
  return Math.min(CURVE_SPEED_MAX, Math.max(CURVE_SPEED_MIN, Number(near.toPrecision(3))));
}
/** How high in the box a speed is, 0 at its foot to 1 at its top; and back. */
export const heightOf = (v: number): number => Math.min(1, Math.max(0, (Math.log10(v) + 1) / 2));
export const speedAtHeight = (y: number): number => 10 ** (2 * Math.min(1, Math.max(0, y)) - 1);

/** The speed the line has at `x` between the points. */
export const speedOnLine = (points: readonly SpeedPoint[], x: number): number => curveSpeedAt(points.map((p): [number, number] => [p.x, p.v]), x);

const partOf = (clip: TimedClip) => ({ from: (clip.inMs ?? 0) / 1000, to: partEndMs(clip) / 1000 });

/** A clip's points as the box shows them: those inside the part it plays, and one at each of its ends; two at its one speed without a curve. */
export function shownPoints(clip: TimedClip): SpeedPoint[] {
  const speed = clip.speed && clip.speed > 0 ? clip.speed : 1;
  const { from, to } = partOf(clip), span = to - from;
  if (!clip.curve || !(span > 0)) return [{ x: 0, v: speed }, { x: 1, v: speed }];
  const k = speed / curveAverage(clip.curve, from, to);
  const at = (s: number) => (clip.reverse ? to - s : s - from) / span;
  const v = (s: number) => Number((curveSpeedAt(clip.curve!, s) * k).toPrecision(4));
  const inside = clip.curve.filter(([s]) => at(s) > POINT_GAP / 2 && at(s) < 1 - POINT_GAP / 2).map(([s]) => ({ x: at(s), v: v(s) }));
  const ends = clip.reverse ? [to, from] : [from, to];
  return [{ x: 0, v: v(ends[0]!) }, ...inside.sort((a, b) => a.x - b.x), { x: 1, v: v(ends[1]!) }];
}

/** Points written for a clip: its curve by the seconds of its file, and the average speed that says how long it lasts. */
export function writtenCurve(points: readonly SpeedPoint[], clip: TimedClip): { curve: SpeedCurve; speed: number } {
  const { from, to } = partOf(clip), span = to - from;
  const curve = points.map(({ x, v }): [number, number] => [Math.max(0, Math.round((clip.reverse ? to - x * span : from + x * span) * 1000) / 1000), v])
    .sort((a, b) => a[0] - b[0]).filter(([s], i, all) => i === 0 || s > all[i - 1]![0]);
  return { curve, speed: averageSpeed(span * 1000, (span / curveAverage(curve, from, to)) * 1000) };
}

/** The moment of the film a clip shows what is `x` along it, once these points are written for it. */
export function momentWith(points: readonly SpeedPoint[], clip: TimedClip, x: number): number {
  const from = clip.inMs ?? 0, span = partEndMs(clip) - from;
  const { curve, speed } = writtenCurve(points, clip);
  return clip.startMs + localMsOf({ ...clip, curve, speed, endMs: clip.startMs + span / speed }, from + (clip.reverse ? 1 - x : x) * span);
}

/** The average speed of points, whatever clip they are for. */
export const averageOf = (points: readonly SpeedPoint[]): number => curveAverage(points.map((p): [number, number] => [p.x, p.v]), 0, 1);

/** Two clips' points, the same along each but for what rounding a second of a file leaves. */
export const sameShape = (a: readonly SpeedPoint[], b: readonly SpeedPoint[]): boolean => (
  a.length === b.length && a.every((p, i) => Math.abs(p.x - b[i]!.x) < 0.006 && Math.abs(Math.log10(p.v / b[i]!.v)) < 0.01)
);

/** Which of the curves to start from points are, moved by no more than a hair; `custom` for any other. */
export function curveNamed(points: readonly SpeedPoint[]): SpeedCurveId {
  return SPEED_CURVES.find((c) => sameShape(points, pointsOf(c.id)))?.id ?? 'custom';
}

/** The points with one more at `x`, as fast as asked or as the line is there; none when one is there already. */
export function withPoint(points: readonly SpeedPoint[], x: number, v = speedOnLine(points, x)): { points: SpeedPoint[]; i: number } | null {
  if (points.some((p) => Math.abs(p.x - x) < POINT_GAP)) return null;
  const added = { x, v: curveSpeed(v) };
  const next = [...points, added].sort((a, b) => a.x - b.x);
  return { points: next, i: next.indexOf(added) };
}

/** A point put elsewhere: between those beside it, an end only up and down. */
export function movedPoint(points: readonly SpeedPoint[], i: number, x: number, v: number): SpeedPoint[] {
  const end = i === 0 || i === points.length - 1;
  const at = end ? points[i]!.x : Math.min(points[i + 1]!.x - POINT_GAP, Math.max(points[i - 1]!.x + POINT_GAP, x));
  return points.map((p, k) => (k === i ? { x: Math.round(at * 1e4) / 1e4, v: curveSpeed(v) } : p));
}

/** The points without one of them; an end stays. */
export const withoutPoint = (points: readonly SpeedPoint[], i: number): SpeedPoint[] | null => (
  i > 0 && i < points.length - 1 ? points.filter((_, k) => k !== i) : null
);
