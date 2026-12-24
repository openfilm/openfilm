/**
 * A clip looked through (components/viewer/ClipStage): the part of it that is meant, held by its two ends, and one frame
 * on or back. All in seconds of the clip's own time.
 */
export interface Stretch { from: number; to: number }

/** No part is shorter: there would be nothing to see in it, and no room to hold it by. */
export const LEAST = 0.2;

const within = (n: number, least: number, most: number) => Math.min(most, Math.max(least, n));
/** The frame in sight at a moment; a moment a hair before a frame's own is that frame's. */
const frameAt = (at: number, fps: number) => Math.floor(at * fps + 1e-3);

/** One of its ends carried to `at`, on a frame's edge: what is meant then; null: all of the clip. */
export function carried(now: Stretch | null, end: 'from' | 'to', at: number, long: number, fps: number): Stretch | null {
  const { from, to } = now ?? { from: 0, to: long };
  const least = Math.min(LEAST, long);
  const edge = Math.round(at * fps) / fps;
  const next = end === 'from' ? { from: within(edge, 0, Math.max(0, to - least)), to } : { from, to: within(edge, Math.min(long, from + least), long) };
  const frame = 1 / fps;
  return next.from < frame / 2 && next.to > long - frame / 2 ? null : next;
}

/** From here (`from`), or to here (`to`), with the frame in sight in it. An end that would pass the other takes it along to the clip's own end. */
export function marked(now: Stretch | null, end: 'from' | 'to', at: number, long: number, fps: number): Stretch | null {
  const frame = frameAt(at, fps);
  const edge = (end === 'from' ? frame : frame + 1) / fps;
  const rest = now && (end === 'from' ? now.to - edge < LEAST : edge - now.from < LEAST) ? null : now;
  return carried(rest, end, edge, long, fps);
}

/** The middle of the frame that is so many on from the one in sight: a seek to it shows that frame and no other. */
export function framesOn(at: number, by: number, long: number, fps: number): number {
  const last = Math.max(0, Math.ceil(long * fps - 1e-3) - 1);
  return (within(frameAt(at, fps) + by, 0, last) + 0.5) / fps;
}

/** Where it plays on from: where it is; at the end of the part that is meant, that part's beginning. */
export function playsFrom(at: number, stretch: Stretch | null, fps: number): number {
  return stretch && at > stretch.to - 1.1 / fps && at < stretch.to + 0.6 / fps ? stretch.from : at;
}
/** Whether it came to the end of the part that is meant, going from `was` to `at`. */
export const cameToEnd = (was: number, at: number, stretch: Stretch | null, fps: number): boolean => Boolean(stretch) && was < stretch!.to - 0.5 / fps && at >= stretch!.to - 0.5 / fps;

/** 0:05.0, 1:02:05.3: a moment told finely enough to tell one frame's from another's. */
export function momentOf(seconds: number): string {
  const all = Math.max(0, Math.floor(seconds * 10 + 1e-3));
  const [h, m, s] = [Math.floor(all / 36000), Math.floor((all % 36000) / 600), (all % 600) / 10];
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${s.toFixed(1).padStart(4, '0')}`;
}
