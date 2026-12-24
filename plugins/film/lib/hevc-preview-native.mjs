// How long a path rests after the host refused a group, or never answered.
// A refusal is quick to try again. Silence stalls the draw that waits for it.
const REFUSED = 5000;
const SILENT = 30000;
const LONGEST = 300000;

// One in-flight group per document. Planar output is atomic across
// cameras. A complete, verified composite can precede its references.
export function textureReceiver({ packetFor, validPicture, captureReference }) {
  const stats = {
    nativeGroups: 0,
    nativeFrames: 0,
    nativeRefs: 0,
    nativeFailures: 0,
    nativeCancelled: 0,
    composedGroups: 0,
    composedFrames: 0,
    composedCancelled: 0,
    composedFailures: 0,
    streamGroups: 0,
    planarGroups: 0,
    planarFailures: 0,
    streamCancelled: 0,
  };
  let probe, probeTimer;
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
      effects = ready && m.gpuEffects === true;
      clearTimeout(probeTimer);
      probe?.resolve();
      probe = null;
      return;
    }
    if (!Number.isSafeInteger(m.id) || m.id <= 100000) return;
    const group = pending;
    const { frame, lane, slot } = m;
    if (!group || group.id !== m.id) {
      frame?.close?.();
      return;
    }
    if (group.accept) return group.accept(m);
    if (m.type === "failed") return group.finish(false, REFUSED);
    if (
      m.composite ||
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
    probe = Promise.withResolvers();
    window.addEventListener("message", receive);
    send({ type: "gpu-probe" });
  }
  // Most failures pass: a surface pool its last owner still holds, packet
  // reads turned away, a decoder busy with an export. Closing the path for
  // the rest of the document would leave a long edit on the slow one. Open
  // it again later, at least twice as late each time, so a driver that can
  // never do it is asked ever more rarely. A wrong picture is final.
  const waits = new Map();
  function later(path, wait, open) {
    wait = Math.max(wait, waits.get(path) ?? 0);
    waits.set(path, Math.min(wait * 2, LONGEST));
    setTimeout(open, wait);
  }
  // Device creation can overlap source indexing. Budget at most one
  // 36 ms wait for the document, starting with the first draw that needs
  // it. A late reply can still enable composition for the next gesture.
  function probed() {
    if (!probe) return;
    probeTimer ??= setTimeout(probe.resolve, 36);
    return probe.promise;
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
        !(lane.visible || lane.video) ||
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
      const timer = setTimeout(() => finish(false, SILENT), 800);
      const abort = () => {
        if (pending?.id !== id) return;
        stats.nativeCancelled++;
        finish(false);
        send({ type: "gpu-cancel", id });
      };
      function finish(ok, wait) {
        if (pending?.id !== id) return;
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        pending = null;
        if (!ok || signal.aborted) {
          for (const row of rows) for (const f of row.frames) f?.close();
          if (!signal.aborted) {
            stats.nativeFailures++;
            ready = false;
            if (wait) later("decode", wait, () => (ready = true));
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
  // The host's consent to composition, and the two paths beside it. Each
  // fails on its own: P010 still works where fp16 can't be imported.
  let effects = false;
  const open = { composite: true, planar: true };
  function compose(tracks, scene, pts, signal, stream, lanes, onTarget) {
    const planar = lanes != null;
    const path = planar ? "planar" : "composite";
    if (
      !ready ||
      pending ||
      !open[path] ||
      (planar ? !stream : !effects) ||
      signal.aborted
    )
      return null;
    return new Promise((resolve) => {
      const id = ++serial,
        frames = [];
      let transferred = false;
      let remaining = pts.length * (lanes?.length ?? 1);
      const timer = setTimeout(() => finish(false, SILENT), 950);
      const abort = () => finish(false);
      function finish(ok, wait) {
        if (pending?.id !== id) return;
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        pending = null;
        if (ok) {
          if (planar) stats.planarGroups++;
          else {
            stats.composedGroups++;
            stats.composedFrames += pts.length;
          }
          if (stream) stats.streamGroups++;
          resolve(frames);
          return;
        }
        for (const frame of frames) frame?.close();
        if (signal.aborted) {
          if (stream) stats.streamCancelled++;
          else stats.composedCancelled++;
        } else {
          if (planar) stats.planarFailures++;
          else stats.composedFailures++;
          open[path] = false;
          if (wait) later(path, wait, () => (open[path] = true));
        }
        resolve(null);
        send({ type: "gpu-cancel", id });
      }
      function accept({ type, slot, lane, frame, composite, early }) {
        if (type === "failed") return finish(false, REFUSED);
        // An empty array is a capacity refusal before any decode. This
        // request owns no frames and the decoder is still available.
        if (
          type === "pressure" &&
          !frame &&
          !stream &&
          !planar &&
          remaining === pts.length &&
          pts.length > 1
        ) {
          clearTimeout(timer);
          signal.removeEventListener("abort", abort);
          pending = null;
          resolve([]);
          return;
        }
        if (planar) {
          if (
            type !== "picture" ||
            composite ||
            !Number.isInteger(lane) ||
            !lanes[lane] ||
            !Number.isInteger(slot) ||
            slot < 0 ||
            slot >= pts.length ||
            frames[slot]?.frames[lane] ||
            !(frame instanceof VideoFrame) ||
            !validPicture(frame, lanes[lane].index, pts[slot])
          ) {
            frame?.close?.();
            finish(false);
            return;
          }
          const picture = (frames[slot] ??= {
            timestamp: pts[slot],
            frames: [],
            close() {
              for (const f of this.frames) f?.close();
            },
          });
          picture.frames[lane] = frame;
          if (!--remaining) finish(true);
          return;
        }
        if (
          type !== "picture" ||
          !composite ||
          lane !== 0 ||
          !Number.isInteger(slot) ||
          slot < 0 ||
          slot >= pts.length ||
          frames[slot] ||
          (slot === 0 && transferred) ||
          !(frame instanceof VideoFrame) ||
          frame.timestamp !== pts[slot] ||
          frame.codedWidth !== 3840 ||
          frame.codedHeight !== 2160 ||
          frame.rotation !== 0 ||
          frame.colorSpace.primaries !== "bt2020" ||
          frame.colorSpace.transfer !== "hlg" ||
          frame.colorSpace.matrix !== "rgb" ||
          frame.colorSpace.fullRange !== true
        ) {
          frame?.close?.();
          finish(false);
          return;
        }
        if (
          early === true &&
          slot === 0 &&
          onTarget &&
          remaining > 1 &&
          !stream &&
          pts.length >= 4
        ) {
          // Transfer ownership exactly once. A later abort must close only
          // reference pictures, even before the sink finishes its write.
          transferred = true;
          onTarget(frame);
        } else frames[slot] = frame;
        if (!--remaining) finish(true);
      }
      pending = { id, accept };
      signal.addEventListener("abort", abort, { once: true });
      try {
        send({
          type: "gpu-decode",
          id,
          tracks,
          scene,
          stream,
          ...(onTarget && { early: true }),
        });
      } catch {
        finish(false);
      }
    });
  }
  return {
    connect,
    decode,
    stats,
    compose,
    probed,
    retire() {
      if (ready && !pending) send({ type: "gpu-idle" });
    },
    canCompose: () => effects && open.composite && ready && !pending,
    available: () => ready && !pending,
  };
}
