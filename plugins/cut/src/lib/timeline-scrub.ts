export function rulerTimeMs(ms: number, totalMs: number, magnet: boolean): number {
  // Only the target outside the film needs the clipboard's whole-millisecond precision.
  if (!magnet && ms > totalMs) return Math.round(ms);
  return Math.min(totalMs, ms);
}

/** The preview can arrive before or after the write. A longer film alone does not identify this paste. */
export function pastedStartMs(
  target: { atMs: number; clipId: string },
  info: { duration: number; spans: readonly { id: string; at: number; end: number }[] },
): number | null {
  const span = info.spans.find((s) => s.id === target.clipId);
  if (!span || Math.round(span.at * 1000) !== target.atMs || span.end <= span.at || info.duration <= span.at) return null;
  return span.at * 1000;
}

/** After undo the paused player can still point into a clip that no longer exists. */
export function tailPasteHistory() {
  const copies = new Set<string>();
  return {
    landed(id: string) { copies.add(id); },
    restoredEndMs(info: { duration: number; spans: readonly { id: string }[] }, time: number): number | null {
      if (!copies.size) return null;
      const before = copies.size;
      const present = new Set(info.spans.map((s) => s.id));
      for (const id of copies) if (!present.has(id)) copies.delete(id);
      return copies.size < before && time > info.duration ? info.duration * 1000 : null;
    },
  };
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
