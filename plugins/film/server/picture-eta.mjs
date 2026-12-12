// @ts-check

/** A mixed render runs its source-ordered native chunks and browser chunks in parallel.
 * Within the native queue's visited prefix, every gap outside a native chunk belongs to
 * the browser. Count only those proved browser frames whose chunks have not even started.
 * @param {number} startedAt Server job clock, in milliseconds.
 */
export function browserBacklog(startedAt) {
  const group = () => ({ started: 0, end: 0, completed: 0, chunks: 0, first: Infinity });
  const native = group();
  const browser = group();
  /** Cumulative browser frames at recent chunk completions, across all browser workers.
   * @type {{ at: number, frames: number }[]} */
  const samples = [];
  let valid = true;

  return {
    /** @param {{ from: number, to: number, route: string, state: string, at: number }} event */
    observe({ from, to, route, state, at }) {
      if (!valid) return;
      if (!['browser', 'direct', 'composition'].includes(route) ||
          !['started', 'completed', 'cached'].includes(state) || to <= from || from < 0) {
        valid = false;
        return;
      }
      const lane = route === 'browser' ? browser : native;
      if (state === 'started') {
        if (from < lane.end) { valid = false; return; }
        lane.first = Math.min(lane.first, at);
        lane.end = to;
        lane.started += to - from;
        return;
      }
      lane.chunks++;
      lane.completed += to - from;
      if (lane === browser) {
        samples.push({ at, frames: lane.completed });
        while (samples.length > 2 && samples[1].at <= at - 60_000) samples.shift();
      }
    },
    /** The existing ETA already accounts for native work. Only raise it for a known browser backlog.
     * @param {number} now @param {number} original Milliseconds until drawing finishes. */
    remaining(now, original) {
      if (!valid || now - startedAt < 60_000 || native.chunks < 6 || browser.chunks < 6 ||
          now - browser.first < 15_000) return original;
      const waiting = native.end - native.started - browser.started;
      if (waiting <= 0) return original;
      let framesPerMs = browser.completed / (now - browser.first);
      const first = samples[0], last = samples.at(-1);
      if (first && last && last.at - first.at >= 15_000) {
        framesPerMs = Math.max(framesPerMs, (last.frames - first.frames) / (last.at - first.at));
      }
      return Math.max(original, Math.round(waiting / framesPerMs));
    },
  };
}

/** A native chunk may stop reporting individual frames while its encoder finishes. One short gap
 * can then predict an hour for a job with minutes left. Keep a minute of observed progress for
 * the estimate while the UI's instantaneous frame rate stays responsive. */
export function minuteFramePace() {
  /** @type {{ at: number, done: number }[]} */
  const anchors = [];
  let previous = -1;
  let previousTotal = -1;
  let previousAt = -1;
  return (/** @type {number} */ now, /** @type {number} */ done, /** @type {number} */ total) => {
    if (total !== previousTotal || done < previous || now < previousAt) anchors.length = 0;
    previous = done;
    previousTotal = total;
    previousAt = now;
    while (anchors.length > 1 && anchors[1].at <= now - 60_000) anchors.shift();
    const first = anchors[0];
    const last = anchors.at(-1);
    if (!last || now - last.at >= 1000) anchors.push({ at: now, done });
    return first && now - first.at >= 60_000 && done > first.done
      ? (now - first.at) / (done - first.done) : null;
  };
}
