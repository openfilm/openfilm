// During a drag a reference picture can be the next picture the pointer
// crosses. Transfer ownership directly from the decoder to the video track.
// A reference can only be used on the immediately following moving request,
// subject to a fresh target read on exact hits. No speculative decode or readback.
const LIMIT = 2;
const HORIZON_US = 300000;

// The browser gives the screen no picture of a video that cannot be seen: one
// that is hidden, or has something opaque over all of it (Chromium). Shown, or
// uncovered, it may have its own only a refresh later, and that one is black.
// So what is to go stays for two more, a hair less than opaque: what lies
// behind it counts as seen. One that others show through goes at once, or the
// two would add up.
const HAIR = "0.999";
const lingering = new Map();
const solid = (el) => {
  const css = getComputedStyle(el);
  return (
    css.visibility === "visible" &&
    css.opacity === "1" &&
    css.mixBlendMode === "normal" &&
    css.maskImage === "none"
  );
};
const refreshes = (n) =>
  new Promise((done) => {
    // A page that is not drawn has no refreshes. One with six 4K pictures may
    // have as few as 15 a second.
    const late = setTimeout(done, 200);
    const next = (left) =>
      requestAnimationFrame(() => {
        if (left > 1) return next(left - 1);
        clearTimeout(late);
        done();
      });
    next(n);
  });
const whole = (el) => {
  const own = lingering.get(el);
  lingering.delete(el);
  // Unless a fade has been drawn on it meanwhile.
  if (el.style.getPropertyValue("opacity") === HAIR)
    el.style.setProperty("opacity", own.opacity, own.priority);
};
// `held`: the timeline's, which draws on meanwhile. The time of one on its way
// out goes on from one picture to the next, and it stays seen through until
// `unlinger`: gone, or on again. Otherwise it begins anew, and ends here.
export async function linger(elements, held = false) {
  if (document.hidden) return;
  const going = elements.filter((el) => lingering.has(el) || solid(el));
  const news = going.filter((el) => !held || !lingering.has(el));
  if (news.length) {
    const time = { over: false };
    time.passed = refreshes(2).then(() => {
      time.over = true;
    });
    for (const el of news) {
      const own = lingering.get(el) ?? {
        opacity: el.style.getPropertyValue("opacity"),
        priority: el.style.getPropertyPriority("opacity"),
      };
      lingering.set(el, Object.assign(own, { time, held }));
      el.style.setProperty("opacity", HAIR, "important");
    }
  }
  const times = new Map(going.map((el) => [el, lingering.get(el).time]));
  await Promise.all([...times.values()].map((time) => time.passed));
  if (held) return;
  for (const [el, time] of times) if (lingering.get(el)?.time === time) whole(el);
}
/** Whether what is on its way out has yet to be seen through for long enough, or has been. */
export const pending = (el) => lingering.get(el)?.time.over === false;
export const passed = (el) => lingering.get(el)?.time.over === true;
/** Gone, or on again: `elements` of the timeline's, or all of them. */
export function unlinger(elements = [...lingering.keys()]) {
  for (const el of elements) if (lingering.get(el)?.held) whole(el);
}
/** Whether the timeline has any on their way out. */
export const lingers = () => [...lingering.values()].some((own) => own.held);

// The video callback can beat the writer. Keep ownership until both finish:
// a release in between must invalidate the previous PTS immediately, and
// the late write must neither publish it nor clear a newer callback.
export async function present(lane, frame = lane.pending, optional = false) {
  if (!frame) return;
  const { video } = lane;
  const stamp = frame.timestamp;
  const visible = Promise.withResolvers();
  const seen = () => visible.resolve(true);
  const note = (_now, meta) => {
    if (lane.cancel !== cancel) return;
    if (Math.abs(meta.mediaTime * 1e6 - stamp) > 2)
      id = video.requestVideoFrameCallback(note);
    else {
      id = null;
      // Chromium tells a new element's callback of its first picture before
      // the element has a layer to show it on. What is there now may only go
      // once it has, or the screen is black for a refresh.
      if (video.readyState < 2)
        video.addEventListener("loadeddata", seen, { once: true });
      else seen();
    }
  };
  let id;
  function clear() {
    if (lane.cancel !== cancel) return;
    if (id != null) video.cancelVideoFrameCallback(id);
    video.removeEventListener?.("loadeddata", seen);
    lane.cancel = lane.cancelMotion = null;
  }
  function cancel() {
    if (lane.cancel !== cancel) return;
    clear();
    lane.shown = null;
    visible.reject(new Error("Presentation cancelled"));
  }
  lane.cancel = cancel;
  if (optional)
    lane.cancelMotion = () => {
      if (lane.cancel !== cancel) return;
      clear();
      lane.shown = null;
      visible.resolve(false);
    };
  try {
    id = video.requestVideoFrameCallback(note);
    const [, there] = await Promise.all([
      lane.writer.write(frame),
      visible.promise,
    ]);
    if (!there || (optional && lane.cancel !== cancel)) return false;
    if (lane.cancel !== cancel || video !== lane.video || lane.failed)
      throw new Error("HEVC preview surface unavailable");
    lane.shown = stamp;
    return true;
  } finally {
    clear();
    frame.close();
    if (lane.pending === frame) lane.pending = null;
  }
}

export function planMotion(batch, nudge, packetFor, allow, extend) {
  const rows = batch.map(([lane, t]) => {
    const { index } = lane;
    const i = packetFor(index, Math.round((t + nudge) * 1e6));
    return { lane, index, goal: index.packets[i], from: lane.shown, i };
  });
  const { from, goal } = rows[0];
  if (
    from == null ||
    !goal ||
    goal.pts === from ||
    rows.some(
      (row) =>
        row.from !== from ||
        !row.lane.visible ||
        !row.lane.parked ||
        !row.goal?.seek ||
        !row.index.selective ||
        row.goal.pts !== goal.pts
    )
  )
    return null;
  const dir = Math.sign(goal.pts - from);
  const inOrder = (a, b) => (a - b) * dir;
  const use = [...(rows[0].lane.bank?.keys() ?? [])]
    .filter(
      (pts) =>
        allow(pts) &&
        inOrder(pts, from) > 0 &&
        inOrder(goal.pts, pts) > 0 &&
        rows.every((r) => r.lane.bank?.has(pts))
    )
    .sort(inOrder);
  // The next batch may reverse, stop, or move a shorter distance. Retain
  // only nearby timestamps present in every source's validated dependency list.
  const horizon = Math.min(HORIZON_US, Math.abs(goal.pts - from) + 50000);
  const times = rows.map(
    ({ index, i }) => index.shared?.[i]?.map((k) => index.packets[k].pts) ?? []
  );
  // Use a spare slot for a possible reversal. Prefer the closest pictures
  // ahead, then behind. A change of direction still has to pass the strict
  // open-interval test above before anything can be displayed.
  const distance = (pts) => inOrder(pts, goal.pts);
  const possible = times[0].filter(
    (pts) =>
      pts !== goal.pts &&
      Math.abs(distance(pts)) <= horizon &&
      allow(pts) &&
      times.every((t) => t.includes(pts))
  );
  const priority = (pts) =>
    distance(pts) > 0 ? distance(pts) : horizon - distance(pts);
  const exact =
    allow(goal.pts) &&
    rows.every(({ lane }) => !lane.pending && lane.bank?.has(goal.pts))
      ? goal.pts
      : null;
  // With no decode to hide, an optional write could race target presentation.
  if (exact != null) return { use: [], exact, keep: [] };
  const keep = possible
    .sort((a, b) => priority(a) - priority(b))
    .slice(0, LIMIT);
  if (!extend || Math.abs(goal.pts - from) < 65000) return { use, exact, keep };
  // A B picture can follow its future reference in decode order. Enumerate
  // the bounded second chains in decode order for both drag directions.
  // Include the chain's endpoint in each proposal: the native bridge uses
  // the largest selected sample number to rebuild the dependency union.
  const first = rows[0];
  const ahead = keep.filter((t) => distance(t) > 0);
  // If the shared references already cover the direction,
  // don't delay a precise target just to move a reference a little closer.
  if (ahead.length === LIMIT && ahead.every((t) => distance(t) <= 150000))
    return { use, exact, keep };
  const until = Math.min(220000, horizon);
  // Prefer close pictures that a short move can still cross. A second
  // distinct picture beats an empty slot. Charge a small penalty per
  // additional sample to avoid extending for a marginally closer pair.
  const score = (times, extra) =>
    times.reduce((cost, ts, i) => {
      const spacing =
        dir > 0 && ahead.length < LIMIT && Math.abs(goal.pts - from) >= 150000
          ? i === 0
            ? 65000
            : 150000
          : 0;
      return cost + Math.abs(distance(ts) - spacing);
    }, extra * 12000) +
    (LIMIT - times.length) * HORIZON_US;
  let best = score(ahead, 0),
    selected = keep;
  for (let j = first.i + 1; j <= first.i + 12; j++) {
    const p = first.index.packets[j];
    if (!p || p.seek?.[0] !== first.goal.seek[0]) break;
    if (distance(p.pts) <= 0 || distance(p.pts) > until || !allow(p.pts))
      continue;
    let extra = 0;
    const plans = [];
    for (const row of rows) {
      const k = packetFor(row.index, p.pts);
      const next = row.index.packets[k];
      if (
        k <= row.i ||
        k - row.i > 12 ||
        next?.pts !== p.pts ||
        next.seek?.[0] !== row.goal.seek[0] ||
        next.seek.at(-1) !== k
      )
        break;
      const ids = new Set([...row.goal.seek, ...next.seek]);
      extra = Math.max(extra, ids.size - row.goal.seek.length);
      if (
        ids.size > 120 ||
        extra > 2 ||
        !(
          [...ids].reduce((n, i) => n + row.index.packets[i].size, 0) <=
          12 * 1024 ** 2
        )
      )
        break;
      plans.push(ids);
    }
    if (plans.length !== rows.length) continue;
    let other = ahead[0];
    for (const k of p.seek) {
      const ts = first.index.packets[k].pts;
      if (
        ts !== p.pts &&
        distance(ts) > 0 &&
        distance(ts) <= until &&
        (other == null || distance(ts) < distance(other)) &&
        allow(ts) &&
        rows.every((r, i) => {
          const ref = packetFor(r.index, ts);
          return plans[i].has(ref) && r.index.packets[ref].pts === ts;
        })
      )
        other = ts;
    }
    const pair = other == null ? [p.pts] : [other, p.pts].sort(inOrder);
    const cost = score(pair, extra);
    if (cost < best) {
      selected = pair;
      best = cost;
    }
  }
  return { use, exact, keep: selected };
}

export function surfacePool({ packetFor, validPicture, present }) {
  const stats = {
    held: 0,
    highWater: 0,
    promoted: 0,
    shared: 0,
    skipped: 0,
    engines: {},
  };
  function previewStats() {
    return { ...stats, engines: { ...stats.engines } };
  }
  function noteIndex(engine = "js") {
    stats.engines[engine] = (stats.engines[engine] ?? 0) + 1;
  }
  function take(lane) {
    lane.retained--;
    stats.held--;
  }
  function clearReference(lane) {
    lane.keep = null;
    if (lane.bank) {
      for (const f of lane.bank.values()) {
        f.close();
        take(lane);
      }
      lane.bank = null;
    }
  }
  function captureReference(lane, frame) {
    const ts = frame.timestamp;
    if (
      !lane.keep?.includes(ts) ||
      lane.retained >= LIMIT ||
      lane.bank?.has(ts) ||
      !validPicture(frame, lane.index, ts)
    )
      return false;
    (lane.bank ??= new Map()).set(ts, frame);
    lane.retained = (lane.retained ?? 0) + 1;
    stats.held++;
    stats.highWater = Math.max(stats.highWater, stats.held);
    return true;
  }
  function beginMotion(batch, nudge, allow, valid, extend = false) {
    const plan =
      allow &&
      valid() &&
      batch.length >= 3 &&
      batch.every(([l]) => l.index && !l.playing && !l.resuming)
        ? planMotion(batch, nudge, packetFor, allow, extend)
        : null;
    const groups = [];
    for (const pts of plan?.use ?? []) {
      groups.push(
        batch.map(([l]) => {
          const frame = l.bank.get(pts);
          l.bank.delete(pts);
          return [l, frame];
        })
      );
    }
    if (plan?.exact != null) {
      for (const [lane] of batch) {
        lane.pending = lane.bank.get(plan.exact);
        lane.bank.delete(plan.exact);
        take(lane);
      }
      stats.promoted++;
    }
    for (const [lane] of batch) {
      if (lane.bank) stats.skipped += lane.bank.size;
      clearReference(lane);
      if (plan?.keep.length) lane.keep = plan.keep;
    }
    let closed = false;
    const run = async () => {
      while (groups.length && !closed && valid()) {
        const group = groups.shift();
        const shown = await Promise.all(
          group.map(([l, f]) => {
            take(l);
            return present(l, f, true);
          })
        );
        if (shown.every(Boolean)) stats.shared++;
      }
    };
    const done = groups.length ? run() : null;
    // Decode may still be in progress when a track goes away. runBatch
    // awaits this promise before it publishes the precise target.
    done?.catch(() => {});
    return {
      done,
      close() {
        if (closed) return;
        closed = true;
        for (const [l] of batch) l.cancelMotion?.();
        for (const group of groups.splice(0))
          for (const [l, frame] of group) {
            take(l);
            frame.close();
          }
      },
    };
  }
  return {
    beginMotion,
    captureReference,
    clearReference,
    noteIndex,
    previewStats,
  };
}
