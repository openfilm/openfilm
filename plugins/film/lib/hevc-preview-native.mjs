// A document can own one in-flight group. Never publish a partial group,
// even when an earlier drag ends while IPC or the GPU is still busy.
export function textureReceiver({ packetFor, validPicture, captureReference }) {
  const stats = {
    nativeGroups: 0,
    nativeFrames: 0,
    nativeRefs: 0,
    nativeFailures: 0,
  };
  let ready = false,
    started = false,
    pending,
    serial = 100000;
  function send(data) {
    window.postMessage({ source: "openfilm-film", ...data }, location.origin);
  }
  function receive(event) {
    const m = event.data;
    if (
      event.source !== window ||
      event.origin !== location.origin ||
      m?.source !== "openfilm-gpu"
    )
      return;
    if (m.id === undefined) {
      ready = m.type === "ready";
      return;
    }
    if (!Number.isSafeInteger(m.id) || m.id <= 100000) return;
    const group = pending;
    const { frame, lane, slot } = m;
    if (!group || group.id !== m.id) {
      frame?.close?.();
      return;
    }
    if (
      m.type !== "picture" ||
      !(frame instanceof VideoFrame) ||
      !Number.isInteger(lane) ||
      !Number.isInteger(slot) ||
      slot < 0 ||
      slot > 2 ||
      !group.left.has(lane * 3 + slot) ||
      !validPicture(
        frame,
        group.rows[lane].lane.index,
        group.rows[lane].pts[slot]
      )
    ) {
      frame?.close?.();
      group.finish(false);
      return;
    }
    group.left.delete(lane * 3 + slot);
    if (group.signal.aborted) frame.close();
    else group.rows[lane].frames[slot] = frame;
    if (!group.left.size) group.finish(true);
  }
  function connect() {
    if (
      started ||
      typeof window === "undefined" ||
      window.parent === window ||
      !["127.0.0.1", "localhost"].includes(location.hostname)
    )
      return;
    started = true;
    window.addEventListener("message", receive);
    send({ type: "gpu-probe" });
  }
  function decode(batch, nudge, signal) {
    if (!ready || pending || signal.aborted || batch.length < 3) return false;
    const rows = [],
      tracks = [],
      left = new Set();
    for (const [lane, t] of batch) {
      const index = lane.index;
      if (
        !lane.parked ||
        !lane.visible ||
        lane.pending ||
        lane.failed ||
        !index?.selective ||
        index.width !== 3840 ||
        index.height !== 2160
      )
        return false;
      const i = packetFor(index, Math.round((t + nudge) * 1e6));
      const p = index.packets[i];
      if (!p?.seek || p.pts === lane.shown) return false;
      const refs = (lane.keep ?? []).map((pts) => packetFor(index, pts));
      const last = Math.max(i, ...refs);
      const extra = index.packets[last]?.seek;
      if (
        last - i > 12 ||
        extra?.[0] !== p.seek[0] ||
        refs.some((ref) => !p.seek.includes(ref) && !extra.includes(ref))
      )
        return false;
      const pts = [p.pts, ...(lane.keep ?? [])];
      pts.forEach((_, slot) => left.add(rows.length * 3 + slot));
      tracks.push({
        of: lane.path.searchParams.get("of"),
        identity: index.identity,
        index: i,
        refs,
      });
      rows.push({ lane, pts, frames: [] });
    }
    for (const { lane } of rows) {
      if (lane.decoder && lane.decoder.state !== "closed") lane.decoder.close();
      lane.decoder = lane.prefix = null;
    }
    return new Promise((resolve) => {
      const id = ++serial;
      const timer = setTimeout(() => finish(false), 800);
      // Resolve immediately on preemption but leave the stale IPC slot
      // occupied until its reply. The precise release can run on WebCodecs.
      const abort = () => {
        for (const row of rows)
          for (const f of row.frames.splice(0)) f?.close();
        resolve(false);
      };
      function finish(ok) {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        pending = null;
        if (!ok || signal.aborted) {
          for (const row of rows) for (const f of row.frames) f?.close();
          if (!signal.aborted) {
            stats.nativeFailures++;
            ready = false;
          }
        } else {
          stats.nativeGroups++;
          for (const { lane, frames } of rows) {
            lane.pending = frames[0];
            lane.native = true;
            stats.nativeFrames++;
            for (const f of frames.slice(1)) {
              if (captureReference(lane, f)) stats.nativeRefs++;
              else f.close();
            }
          }
        }
        resolve(ok);
      }
      pending = { id, left, rows, finish, signal };
      signal.addEventListener("abort", abort, { once: true });
      try {
        send({ type: "gpu-decode", id, tracks });
      } catch {
        finish(false);
      }
    });
  }
  return { connect, decode, stats, available: () => ready && !pending };
}
