// @ts-check

const SETTLE_MS = 12_000;

/**
 * Share the 3–90% stretch between drawing layers and converting whole recordings.
 * Both lengths are in timeline frames. Count each file once, however many cuts use it.
 * The last 8% before packaging still covers every file, including copies with no timestamps.
 * @param {number} renderFrames
 * @param {import('./nle.mjs').NleFile[]} files Files in writeNleMedia order
 */
export function draftMediaProgress(renderFrames, files) {
  const ends = [renderFrames];
  let total = renderFrames;
  for (const file of files) {
    if (file.job.kind === 'transcode' && file.video) total += file.durationFrames;
    ends.push(total);
  }
  const share = total ? renderFrames / total : 1;
  return {
    /** Scale only the overall bar. The layer's frame count, percentage and ETA stay independent.
     * @param {number} progress */
    drawing: progress => share === 1 ? progress : 0.03 + (progress - 0.03) * share,
    /** @param {number} completed Whole files plus the current conversion's fraction */
    media(completed) {
      const i = Math.floor(completed);
      const frames = ends[i] + (completed - i) * ((ends[i + 1] ?? ends[i]) - ends[i]);
      return (30 + 870 * (total ? frames / total : 1) + 80 * completed / Math.max(1, files.length)) / 1000;
    },
  };
}

/**
 * Layers advance independently. A cached page or a long hold can advance the frame
 * count by thousands without telling us how fast the other pages can be drawn.
 * Keep a short history per active layer, in two-second samples rather than frames.
 */
function layerPace() {
  /** @type {{ at: number, done: number }[]} */
  const points = [];
  let previous = -1;
  return {
    /** @param {number} now @param {number} done */
    observe(now, done) {
      if (done < previous) points.length = 0; // a retry has its own pace
      previous = done;
      if (points.length && now - points[points.length - 1].at < 2000) return;
      points.push({ at: now, done });
      if (points.length > 13) points.shift();
    },
    /** Milliseconds per frame. @param {number} now */
    estimate(now) {
      if (points.length < 4 || now - points[0].at < SETTLE_MS) return null;
      const rates = points.slice(1).map(({ at, done }, i) => (done - points[i].done) / (at - points[i].at));
      // One fast burst of repeated frames must not set the pace for subsequent motion.
      const median = rates.sort((a, b) => a - b)[Math.floor((rates.length - 1) / 2)];
      const rate = rates.reduce((sum, r) => sum + Math.min(r, median * 2), 0) / rates.length;
      return rate > 0 ? 1 / rate : null;
    },
  };
}

/**
 * Progress for Jianying / CapCut. The last ten points of the drawing budget
 * belong to finishing the layers (alpha, encoding, audio and the draft cache).
 * The time estimate covers drawing only, as labelled in the tray.
 * @param {number} total
 * @param {(progress: { phase: 'rendering' | 'encoding', phaseProgress: number, framesDone: number, framesTotal: number,
 *   rate: number, etaMs: number | null, progress: number }) => void} notify
 * @param {() => number} clock
 */
export function draftProgress(total, notify, clock = Date.now) {
  let queued = total, drawn = 0, finished = 0, last = -Infinity;
  // A long draft can be made entirely from shots shorter than the warm-up.
  // Seed their estimates from recent completed layers, excluding held frames.
  let firstSample = Infinity;
  /** @type {number[]} */
  const history = [];
  /** @type {Set<{ remaining: number, workers: number, holds: boolean, pace: ReturnType<typeof layerPace> }>} */
  const active = new Set();
  const publish = (force = false) => {
    const now = clock();
    if (!force && now - last < 200) return;
    last = now;
    const rendering = queued > 0 || active.size > 0;
    let workers = 0, rate = 0, longest = 0, work = 0;
    const measured = [...active].map((layer) => ({ ...layer, ms: layer.pace.estimate(now) }));
    // Estimate queued and warming-up layers from the cost of a frame on one
    // worker. Sparse frame holds are representative only of their own layer.
    const costs = measured.flatMap(({ ms, workers, holds }) => ms && !holds ? [ms * workers] : []);
    if (!costs.length && now - firstSample >= SETTLE_MS) costs.push(...history);
    costs.sort((a, b) => a - b);
    const typical = costs[Math.floor(costs.length / 2)] ?? 0;
    let ready = !queued || typical > 0;
    for (const layer of measured) {
      workers += layer.workers;
      if (layer.ms) rate += 1000 / layer.ms;
      if (layer.remaining && !layer.ms && !typical) ready = false;
      const remaining = layer.remaining * (layer.ms ?? typical / layer.workers);
      longest = Math.max(longest, remaining);
      work += remaining * layer.workers;
    }
    // Parallel pages cannot lend workers to one another mid-render. Even if
    // aggregate throughput is high we must still wait for the slowest page.
    const eta = ready && workers ? Math.max(longest, (work + queued * typical) / workers) : 0;
    notify({
      phase: rendering ? 'rendering' : 'encoding',
      phaseProgress: (rendering ? drawn : finished) / total,
      framesDone: drawn, framesTotal: total, rate,
      etaMs: eta > 0 ? Math.round(eta) : null,
      progress: (30 + Math.floor(750 * drawn / total) + Math.floor(100 * finished / total)) / 1000,
    });
  };
  return {
    /** @param {number} frames */
    cached(frames) {
      queued -= frames;
      drawn += frames;
      finished += frames;
      publish(true);
    },
    /** @param {number} frames @param {number} workers @param {boolean} [holds] */
    start(frames, workers, holds = false) {
      queued -= frames;
      const started = clock();
      const layer = { workers, remaining: frames, holds, pace: layerPace() };
      active.add(layer);
      let shown = 0;
      return {
        /** @param {number} done */
        report(done) {
          const count = Math.max(0, Math.min(frames, done));
          layer.pace.observe(clock(), count);
          layer.remaining = frames - count;
          // A redraw repeats physical work, never advances the bar twice.
          drawn += Math.max(0, count - shown);
          shown = Math.max(shown, count);
          publish();
        },
        drawn(heldFrames = 0) {
          active.delete(layer);
          const elapsed = clock() - started;
          if (!holds && !heldFrames && shown > 1 && elapsed > 0) {
            firstSample = Math.min(firstSample, started);
            history.push(elapsed * workers / shown);
            if (history.length > 7) history.shift();
          }
          drawn += frames - shown; // the source may end one frame early
          publish(true);
        },
        finished() {
          finished += frames;
          publish(true);
        },
      };
    },
  };
}
