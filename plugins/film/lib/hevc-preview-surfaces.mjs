// During a drag a reference picture can be the next picture the pointer
// crosses. Transfer ownership directly from the decoder to the video track.
// A reference can only be used on the immediately following moving request,
// never as its exact result. No speculative decode, readback or pixel copies.
const LIMIT = 2;
const HORIZON_US = 300000;

function planMotion(batch, nudge, packetFor, allow) {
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
  const possible = times[0].filter(
    (pts) =>
      inOrder(pts, goal.pts) > 0 &&
      allow(pts) &&
      inOrder(pts, goal.pts) <= horizon &&
      times.every((t) => t.includes(pts))
  );
  return { use, keep: possible.sort(inOrder).slice(0, LIMIT) };
}

export function surfacePool({ packetFor, validPicture, present }) {
  const stats = { held: 0, highWater: 0, shared: 0, skipped: 0, engines: {} };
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
  function beginMotion(batch, nudge, allow, valid) {
    const plan =
      allow &&
      batch.length >= 3 &&
      batch.every(([l]) => l.index && !l.playing && !l.resuming)
        ? planMotion(batch, nudge, packetFor, allow)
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
