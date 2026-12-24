/**
 * Where a clip's time on the film is in its file, as the timeline's edits and pictures count it: at its one speed, or
 * along its speed curve (speed-curve.mjs), whose `speed` is then the average over the part it plays. A clip plays its
 * file from `inMs` on, backwards from the part's end when it is reversed.
 */
import { clockFilm, clockRange, clockSource, clockSpeed, curveClock, curveMoved } from '../../lib/speed-curve.mjs';

/** Points of a second of the file and the speed there, as film.html's `speed-curve` has them. */
export type SpeedCurve = [number, number][];

export interface TimedClip { startMs: number; endMs: number; inMs?: number; speed?: number; reverse?: boolean; curve?: SpeedCurve }

/** The average speed of a part `sourceMs` long played in `filmMs`, as it is written: with no more places than its length needs (to a twentieth of a millisecond). */
export function averageSpeed(sourceMs: number, filmMs: number): number {
  const speed = sourceMs / filmMs;
  for (let places = 2; places < 9; places++) {
    const short = Number(speed.toFixed(places));
    if (short > 0 && Math.abs(sourceMs / short - filmMs) < 0.05) return short;
  }
  return speed;
}

const speedOf = (c: TimedClip): number => (c.speed && c.speed > 0 ? c.speed : 1);
/** Where the part a clip plays ends in its file, ms. */
export const partEndMs = (c: TimedClip): number => (c.inMs ?? 0) + (c.endMs - c.startMs) * speedOf(c);

type Clock = ReturnType<typeof curveClock>;
const clocks = new WeakMap<SpeedCurve, { of: string; clock: Clock }>();
/** The clock of a clip whose speed changes (seconds), or null: it has one speed. */
export function clockOfClip(c: TimedClip): Clock | null {
  if (!c.curve || !(c.endMs > c.startMs)) return null;
  const from = (c.inMs ?? 0) / 1000, to = partEndMs(c) / 1000, speed = speedOf(c);
  const of = `${from} ${to} ${speed}`;
  const had = clocks.get(c.curve);
  if (had?.of === of) return had.clock;
  const clock = curveClock(c.curve, from, to, speed);
  clocks.set(c.curve, { of, clock });
  return clock;
}

/** The ms of its file a clip shows `localMs` into it; before its start or past its end, what it would show pulled out so far. */
export function sourceMsAt(c: TimedClip, localMs: number): number {
  const clock = clockOfClip(c), length = c.endMs - c.startMs;
  const forward = c.reverse ? length - localMs : localMs;
  return clock ? clockSource(clock, forward / 1000) * 1000 : (c.inMs ?? 0) + forward * speedOf(c);
}

/** How far into itself a clip shows ms `sourceMs` of its file (below 0 or past its length: outside the part it plays). */
export function localMsOf(c: TimedClip, sourceMs: number): number {
  const clock = clockOfClip(c);
  const forward = clock ? clockFilm(clock, sourceMs / 1000) * 1000 : (sourceMs - (c.inMs ?? 0)) / speedOf(c);
  return c.reverse ? c.endMs - c.startMs - forward : forward;
}

/** The speed a clip plays at, `localMs` into it. */
export function speedAtMs(c: TimedClip, localMs: number): number {
  const clock = clockOfClip(c);
  return clock ? clockSpeed(clock, (c.reverse ? c.endMs - c.startMs - localMs : localMs) / 1000) : speedOf(c);
}

/** The slowest and the fastest a clip plays: the same twice without a curve. */
export function speedRange(c: TimedClip): [number, number] {
  const clock = clockOfClip(c);
  return clock ? clockRange(clock, (c.endMs - c.startMs) / 1000) : [speedOf(c), speedOf(c)];
}

/** A curve as it goes with a clip's content moved `byMs` along the file (slipped, another take in its place): the same bend over the same time. */
export const curveSlid = (curve: SpeedCurve, byMs: number): SpeedCurve => curveMoved(curve, byMs / 1000).map(([s, v]) => [Math.round(s * 1000) / 1000, v]);
