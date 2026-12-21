// During a drag a reference picture can be the next picture the pointer
// crosses. Transfer ownership directly from the decoder to the video track.
// A reference can only be used on the immediately following moving request,
// subject to a fresh target read on exact hits. No speculative decode or readback.
const LIMIT = 2;
const HORIZON_US = 300000;

function planMotion(batch, nudge, packetFor, allow, extend) {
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
  if (extend && dir > 0 && goal.pts - from >= 100000) {
    // The end of a B-frame tree often contains no future reference.
    // Merge one nearby dependency chain only while a fast forward drag
    // crosses this cut. Prefer short plans shared by every active source.
    const first = rows[0];
    const ahead = new Set(keep.filter((t) => distance(t) > 0));
    const until = goal.pts + Math.min(220000, horizon);
    const candidates = [];
    for (let j = first.i + 1; j <= first.i + 12; j++) {
      const p = first.index.packets[j];
      if (!p || p.seek?.[0] !== first.goal.seek[0]) break;
      if (p.pts <= goal.pts || p.pts > until || !allow(p.pts)) continue;
      const plans = rows.map((row) => {
        const k = packetFor(row.index, p.pts);
        const next = row.index.packets[k];
        if (
          k <= row.i ||
          k - row.i > 12 ||
          next?.pts !== p.pts ||
          next.seek?.[0] !== row.goal.seek[0]
        )
          return null;
        const ids = new Set([...row.goal.seek, ...next.seek]);
        if (
          ids.size > 120 ||
          ids.size - row.goal.seek.length > 2 ||
          [...ids].reduce((n, i) => n + row.index.packets[i].size, 0) >
            12 * 1024 ** 2
        )
          return null;
        return ids;
      });
      if (plans.some((p) => !p)) continue;
      const times = [...ahead, p.pts];
      for (const k of p.seek) {
        const ts = first.index.packets[k].pts;
        if (
          ts > goal.pts &&
          ts < p.pts &&
          allow(ts) &&
          rows.every((r, i) => {
            const ref = packetFor(r.index, ts);
            return plans[i].has(ref) && r.index.packets[ref].pts === ts;
          })
        )
          times.push(ts);
      }
      const pick = [...new Set(times)].sort(inOrder);
      // Aim for two well-spaced pictures before the next exact target.
      const near = pick[0],
        far = pick.at(-1);
      const cost =
        Math.abs(near - goal.pts - 65000) +
        Math.abs(far - goal.pts - 150000) +
        (near === far ? 150000 : 0);
      candidates.push({ cost, keep: near === far ? [near] : [near, far] });
    }
    if (candidates.length && ahead.size < 2)
      return {
        use,
        exact,
        keep: candidates.sort((a, b) => a.cost - b.cost)[0].keep,
      };
  }
  return { use, exact, keep };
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
