/**
 * Where a split cuts a clip, as film.html writes its halves: the left one's trim end, the right one's trim and place.
 *
 * film.html writes moments to the millisecond (ops.mjs rounds them), and a clip's length on the film is its trim over
 * its speed. So the cut is taken on a whole millisecond of the source, and the right half starts where that puts the
 * left one's end: worked out the other way round (the film moment rounded, the trim from it), a clip at speed 0.5
 * ends a millisecond past where the rest starts, and the two overlap.
 */
import { averageSpeed, sourceMsAt, type SpeedCurve, type TimedClip } from '@openfilm/film/page';

export type SplitHalves = {
  /** `speed` on both when the clip's changes along a curve: each half's own average */
  left: ({ end: number } | { start: number }) & { speed?: number };
  /** `end` only when the clip writes one: without, the rest plays to the end of its file */
  right: { start: number; end?: number; at: number; speed?: number };
};

export function splitHalves(
  block: { startMs: number; endMs: number; speed?: number; curve?: SpeedCurve; reverse?: boolean; sourceDurMs?: number; anchor?: { trimFrom?: number; parentStartMs: number } },
  atMs: number,
  /** the clip's own trim end in film.html (source seconds), when it writes one */
  sourceEnd?: number,
): SplitHalves | null {
  const k = block.speed && block.speed > 0 ? block.speed : 1;
  const startMs = Math.round(block.startMs);
  const fromMs = Math.round((block.anchor?.trimFrom ?? 0) * 1000);
  /* source ms after the clip's in point: to the cut, and to its end */
  const cut = Math.round((atMs - startMs) * k);
  const ends = sourceEnd != null && Number.isFinite(sourceEnd);
  const estimate = Math.round((block.endMs - startMs) * k);
  const total = ends ? Math.round(sourceEnd * 1000) - fromMs : Math.min(estimate, (block.sourceDurMs ?? Infinity) - fromMs);
  if (!(cut > 0 && cut < total)) return null;
  const parentMs = block.anchor?.parentStartMs ?? 0;
  if (block.curve) return curvedHalves({ ...block, startMs, inMs: fromMs, curve: block.curve }, atMs - startMs, fromMs + total, ends, (startMs - parentMs) / 1000);
  if (block.reverse) {
    const boundary = (fromMs + total - cut) / 1000;
    const upper = ends ? sourceEnd : (fromMs + total) / 1000;
    const leftMs = Math.round(((upper - boundary) / k) * 1000);
    return {
      left: { start: boundary },
      right: { start: fromMs / 1000, end: boundary, at: (startMs - parentMs + leftMs) / 1000 },
    };
  }
  const end = (fromMs + cut) / 1000;
  /* the first half's length on the film, worked out as the timeline does from film.html (clipSpan's (to − from) /
     speed, to the ms): the rest starts there, not at its own rounding of the cut (450.5 ms is 450 one way, 451 the other) */
  const leftMs = Math.round(((end - fromMs / 1000) / k) * 1000);
  return {
    left: { end },
    /* no end written when the clip has none: worked out from its length on the film (to the ms), it could land past
       the file's own length (10.010667 s → 10.011) and the film would refuse to play */
    right: { start: end, ...(ends ? { end: (fromMs + total) / 1000 } : {}), at: (startMs - parentMs + leftMs) / 1000 },
  };
}


/**
 * A shot whose speed changes, cut `localMs` into it: both halves keep the curve (its points are the file's seconds),
 * each with the average speed of its own part. `toMs`: where its part ends in the file.
 */
function curvedHalves(clip: TimedClip & { curve: SpeedCurve }, localMs: number, toMs: number, ends: boolean, at: number, whole = true): SplitHalves | null {
  const fromMs = clip.inMs ?? 0, length = clip.endMs - clip.startMs;
  const place = whole ? Math.round(localMs) : localMs;
  const cut = whole ? Math.round(sourceMsAt(clip, place)) : sourceMsAt(clip, place);
  if (!(place > 0 && place < length && cut > fromMs && cut < toMs)) return null;
  const [head, tail] = clip.reverse ? [toMs - cut, cut - fromMs] : [cut - fromMs, toMs - cut];
  const speeds = [averageSpeed(head, place), averageSpeed(tail, length - place)];
  const there = whole ? Math.round((at * 1000) + place) / 1000 : at + place / 1000;
  if (clip.reverse) return { left: { start: cut / 1000, speed: speeds[0] }, right: { start: fromMs / 1000, end: cut / 1000, at: there, speed: speeds[1] } };
  return { left: { end: cut / 1000, speed: speeds[0] }, right: { start: cut / 1000, ...(ends ? { end: toMs / 1000 } : {}), at: there, speed: speeds[1] } };
}

/** The editor can place a cut on an exact frame even when its timestamp falls between milliseconds. */
export function splitOnFrame(
  clip: { at?: number; time?: number[]; speed?: number; speedCurve?: number[][]; reverse?: boolean },
  frameSeconds: number,
  sourceDurationMs?: number,
): SplitHalves | null {
  const start = clip.at ?? 0;
  const from = clip.time?.[0] ?? 0;
  const end = clip.time?.[1];
  const to = end ?? (sourceDurationMs === undefined ? Infinity : sourceDurationMs / 1000);
  const speed = clip.speed ?? 1;
  if (clip.speedCurve) {
    if (!Number.isFinite(to)) return null;
    const curved = { startMs: start * 1000, endMs: start * 1000 + ((to - from) / speed) * 1000, inMs: from * 1000, speed, reverse: clip.reverse, curve: clip.speedCurve as SpeedCurve };
    return curvedHalves(curved, (frameSeconds - start) * 1000, to * 1000, end !== undefined, start, false);
  }
  const elapsed = (frameSeconds - start) * speed;
  if (!(elapsed > 0 && elapsed < to - from)) return null;
  if (clip.reverse) {
    if (!Number.isFinite(to)) return null;
    const boundary = to - elapsed;
    return { left: { start: boundary }, right: { start: from, end: boundary, at: frameSeconds } };
  }
  const boundary = from + elapsed;
  return { left: { end: boundary }, right: { start: boundary, ...(end !== undefined ? { end } : {}), at: frameSeconds } };
}
