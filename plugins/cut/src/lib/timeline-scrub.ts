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
