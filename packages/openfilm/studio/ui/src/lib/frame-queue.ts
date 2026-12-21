/** A single native animation callback for the Studio shell and its workbenches.
 * Timeline controls run before meters. Bitmap work yields to the next refresh
 * once it consumes its share. Replacing a job keeps its place in the queue.
 */
type Lane = 'input' | 'paint' | 'bitmap';
type Job = { run: FrameRequestCallback; lane: Lane; turn: number };

export function createFrameQueue(
  request = (fn: FrameRequestCallback) => requestAnimationFrame(fn),
  cancel = (id: number) => cancelAnimationFrame(id),
  now = () => performance.now(),
) {
  const tasks = new Map<object, Job>();
  const lanes: Record<Lane, Set<object>> = { input: new Set(), paint: new Set(), bitmap: new Set() };
  let frame: number | undefined, turn = 0, flushing = false;
  let last = -1, interval = 1000 / 60;
  function schedule() {
    if (!flushing && frame === undefined && tasks.size) frame = request(flush);
  }
  function flush(at: number) {
    frame = undefined;
    flushing = true;
    const current = turn++;
    const delta = at - last;
    if (last >= 0 && delta >= 4 && delta <= 35) interval = Math.min(delta, interval * .8 + delta * .2);
    last = at;
    const start = now();
    try {
      for (const lane of ['input', 'paint', 'bitmap'] as const) {
        const queue = lanes[lane];
        const deadline = Math.min(start + interval * .55, now() + Math.min(5, interval * .32));
        let ran = false;
        for (const key of queue) {
          const task = tasks.get(key)!;
          if (task.turn > current) break;
          if (lane === 'bitmap' && ran && now() >= deadline) break;
          queue.delete(key);
          tasks.delete(key);
          try { task.run(at); }
          catch (err) { globalThis.reportError(err); }
          ran = true;
        }
      }
    } finally {
      flushing = false;
      schedule();
    }
  }
  return {
    put(key: object, lane: Lane, run: FrameRequestCallback) {
      const old = tasks.get(key);
      if (old?.lane === lane) { old.run = run; return; }
      if (old) lanes[old.lane].delete(key);
      tasks.set(key, { lane, run, turn });
      lanes[lane].add(key);
      schedule();
    },
    cancel(key: object) {
      const task = tasks.get(key);
      if (!task) return;
      lanes[task.lane].delete(key);
      tasks.delete(key);
      if (frame !== undefined && !tasks.size) { cancel(frame); frame = undefined; }
    },
  };
}

export const frameQueue = createFrameQueue();
