// @ts-check

function completion() {
  /** @type {() => void} */
  let resolve = () => {};
  /** @type {(reason: unknown) => void} */
  let reject = () => {};
  const promise = new Promise(/** @param {(value?: void) => void} yes */ (yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

/**
 * Prepare short AVC clips in order of first use. Each pair uses the two existing copy slots. The
 * file server and the frame being drawn wait for the same result, including later range requests.
 * @param {Map<string, number>} firstUse source file → first timeline second
 * @param {(files: string[], signal: AbortSignal) => Promise<void>} prepare
 * @param {AbortSignal} [signal]
 */
export function prepareInOrder(firstUse, prepare, signal) {
  const stop = new AbortController();
  const active = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
  const order = [...firstUse].sort((a, b) => a[1] - b[1]);
  /** @typedef {{ files: string[], done: ReturnType<typeof completion>, prefix: Promise<void> }} Batch */
  /** @type {Map<string, Batch>} */
  const waiting = new Map();
  /** @type {Batch[]} */
  const queue = [];
  let prefix = Promise.resolve();
  for (let i = 0; i < order.length; i += 2) {
    const files = order.slice(i, i + 2).map(([file]) => file);
    const done = completion();
    prefix = Promise.all([prefix, done.promise]).then(() => {});
    // A failure is delivered to the affected chunk, which may not have been scheduled yet.
    prefix.catch(() => {});
    const batch = { files, done, prefix };
    queue.push(batch);
    for (const file of files) waiting.set(file, batch);
  }
  const run = async () => {
    while (queue.length) {
      const batch = queue.shift();
      if (!batch) return;
      try {
        active.throwIfAborted();
        await prepare(batch.files, active);
        batch.done.resolve();
      } catch (error) {
        batch.done.reject(error);
        for (const pending of queue.splice(0)) pending.done.reject(error);
        return;
      }
    }
  };
  const work = run();
  return {
    file(/** @type {string} */ file) {
      const batch = waiting.get(file);
      if (!batch) return;
      // An authored page may need a source earlier than the timeline's own video clip. Serve that
      // request next. It waits just for this file's batch, independently of the timeline prefix.
      const i = queue.indexOf(batch);
      if (i > 0) queue.unshift(...queue.splice(i, 1));
      return batch.done.promise;
    },
    at(/** @type {number} */ time) {
      // Last source needed by this frame, found without scanning the bin.
      let lo = 0, hi = order.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (order[mid][1] <= time) lo = mid + 1;
        else hi = mid;
      }
      return lo ? waiting.get(order[lo - 1][0])?.prefix : undefined;
    },
    async close() { stop.abort(); await work; },
  };
}
