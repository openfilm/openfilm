import type { Film } from '@openfilm/film/page';

/** A page reports a complete, cumulative span list. During a ruler drag the picture can change
 * dozens of times before the editor needs a new layout or a fresh Layers tree. */
export function scrubReports<T>(publish: (spans: T | undefined, shown: boolean) => void) {
  let dragging = false, shown = false;
  let latest: T | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  const flush = () => {
    cancel();
    const spans = latest, appeared = shown;
    latest = undefined;
    shown = false;
    if (spans !== undefined || appeared) publish(spans, appeared);
  };
  return {
    get dragging() { return dragging; },
    moving(active: boolean) {
      dragging = active;
      if (active) cancel();
      else flush();
    },
    learned(spans: T) {
      latest = spans;
      // At rest, gather pages opened together without delaying updates indefinitely.
      if (!dragging) timer ??= setTimeout(flush, 120);
    },
    appeared() {
      if (dragging) shown = true;
      else publish(undefined, true);
    },
    /** A new full report replaces the old film's pending metadata, even mid-gesture. */
    clear() {
      cancel();
      latest = undefined;
      shown = false;
    },
  };
}

export function rulerTimeMs(ms: number, totalMs: number, magnet: boolean): number {
  // Only the target outside the film needs the clipboard's whole-millisecond precision.
  if (!magnet && ms > totalMs) return Math.round(ms);
  return Math.min(totalMs, ms);
}

/** A ruler choice, the write it started, then the saved copy we wait for the preview to draw. */
export type TailPaste =
  | { state: 'parked' | 'writing'; atMs: number }
  | { state: 'saved'; atMs: number; clipId: string; clipAtMs: number };

/**
 * A group may start with a caption, kept in its own file. Use the first new media clip from this paste to
 * recognize the edit in the preview. A paste of captions alone cannot extend the film or move the clock.
 */
export function savedTailPaste(atMs: number, before: Film | null, after: Film | null, mediaStarts: ReadonlySet<number>): TailPaste | null {
  if (!before || !after || !mediaStarts.size) return null;
  const old = new Set(before.tracks.flatMap((tr) => tr.clips.map((c) => c.id)));
  let first: Extract<TailPaste, { state: 'saved' }> | null = null;
  for (const track of after.tracks) {
    if (track.hidden) continue;
    for (const clip of track.clips) {
      const clipAtMs = Math.round((clip.at ?? 0) * 1000);
      if (clip.disabled || !mediaStarts.has(clipAtMs) || old.has(clip.id) || (first && first.clipAtMs <= clipAtMs)) continue;
      first = { state: 'saved', atMs, clipId: clip.id, clipAtMs };
    }
  }
  return first;
}

/** The preview can arrive before or after the write. A longer film alone does not identify this paste. */
export function pastedStartMs(
  target: Extract<TailPaste, { state: 'saved' }>,
  info: { duration: number; spans: readonly { id: string; at: number; end: number }[] },
): number | null {
  const span = info.spans.find((s) => s.id === target.clipId);
  if (!span || Math.round(span.at * 1000) !== target.clipAtMs || span.end <= span.at || info.duration <= span.at) return null;
  return target.atMs;
}

/** One pointer gesture. Measure the current scroll offset when drawing, never when queuing a move. */
export function scrubFrames(
  read: () => number,
  position: (ms: number) => void,
  preview: (ms: number) => void,
  request = requestAnimationFrame,
  cancel = cancelAnimationFrame,
) {
  const initial = read();
  let last = initial;
  let pending: number | null = null;
  let active = true;
  const draw = () => {
    pending = null;
    if (!active) return;
    const ms = read();
    position(ms);
    // A time gate here can lose the last change before the pointer rests,
    // especially above 60 Hz. Coalesce by display refresh and frame instead.
    if (ms !== last) {
      last = ms;
      preview(ms);
    }
  };
  const stop = () => {
    active = false;
    if (pending !== null) cancel(pending);
    pending = null;
  };
  return {
    initial,
    queue() {
      if (active && pending === null) pending = request(draw);
    },
    stop,
    finish() {
      stop();
      // A release can arrive before the next display refresh. Always read
      // its own position, even when the preceding preview was on that frame.
      return read();
    },
  };
}
