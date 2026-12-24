/**
 * A motion picked is played on the picture, so it is seen (a line of words, a clip, a caption): which stretch of the film
 * is played, and where the playhead rests after it. Trying a motion is a look, not a move: the playhead goes back to where
 * it was, as long as the thing is seen there, however many are tried.
 */

/** Its way in, its way out, a couple of rounds of its loop, or all of it (a caption's words as they are said). */
export type MotionShown = 'in' | 'loop' | 'out' | 'whole';

/** A little of it at rest, before it goes or once it is in, ms. */
const REST_MS = 400;
/** A frame, or a little more: at its very end a thing is no longer seen. */
const FRAME_MS = 40;

/** `on`: when the thing is on the film, and how long the motion takes (a loop: one round), ms; `nowMs`: the playhead before any was tried. */
export function motionShown(way: MotionShown, on: { startMs: number; endMs: number; ms: number }, nowMs: number): { startMs: number; endMs: number; restMs: number } {
  const rounds = Math.max(2 * on.ms, 1500);
  /* a loop is seen from the playhead on, or from earlier where too little of the thing is left for it */
  const from = way === 'out' ? on.endMs - on.ms - REST_MS : way === 'loop' ? Math.min(nowMs, on.endMs - rounds) : on.startMs;
  const startMs = Math.max(on.startMs, from);
  const endMs = Math.min(on.endMs, way === 'in' ? startMs + on.ms + REST_MS : way === 'loop' ? startMs + rounds : on.endMs);
  const seen = nowMs >= on.startMs + (way === 'in' ? on.ms : 0) && nowMs < on.endMs - (way === 'out' ? on.ms : 0);
  return { startMs, endMs, restMs: seen ? nowMs : way === 'out' ? startMs : Math.min(endMs, Math.max(on.startMs, on.endMs - FRAME_MS)) };
}
