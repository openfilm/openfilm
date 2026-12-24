// One editor sink for an entire cut. The native clock returns a picture
// only after matching every camera by PTS. Never fan it out to six writers.
import { scenePlan as layersFor } from "./hevc-preview-scene.mjs";
import { priorities, crossed, wallNow } from "./hevc-preview-motion.mjs";
import {
  displayPosition,
  nearFrames,
  nextAccess,
} from "./hevc-preview-near.mjs";
import { planMotion } from "./hevc-preview-surfaces.mjs";

// The host's automatic mode only accepts the verified display transform.
// Re-evaluate on reuse so dragging a window across displays invalidates it.
function scenePlan(batch, on, complete) {
  const layers = layersFor(batch, on, complete);
  if (
    layers &&
    typeof matchMedia === "function" &&
    matchMedia("(dynamic-range: standard)").matches &&
    !matchMedia("(dynamic-range: high)").matches
  )
    layers[0][63] = 1;
  return layers;
}

function same(a, b) {
  return (
    !!b &&
    a.length === b.length &&
    a.every((row, i) => row.every((v, j) => v === b[i][j]))
  );
}
function closeAll(frames) {
  for (const f of frames.values()) f?.close();
  frames.clear();
}
// What lies above the cameras of a group stays above their picture.
function highest(members) {
  const levels = members.map(({ c: { el } }) =>
    Number(el.ownerDocument.defaultView.getComputedStyle(el).zIndex)
  );
  return Math.max(...levels);
}

// An HTML player following a 30 Hz step is always within the usual
// 40 ms tolerance. Excluding it forever prevents a partial set of
// parked sinks from ever joining one complete, verified composite.
export function canRejoin(targets, live) {
  if (targets.size < 3 || targets.size > 6 || live.size < 3) return false;
  let ready = 0;
  for (const lane of live)
    if (targets.has(lane.c) && lane.visible && lane.parked && lane.native)
      ready++;
  return ready >= 3 && ready < targets.size;
}

// One adjacent random access point may participate in a burst. Requests
// follow the gesture, while the host still submits in decode order.
export function motionWindow(
  batch,
  goal,
  from,
  packetFor,
  allow,
  fallback,
  targets,
  step,
  initial = false,
  lead = 6,
  handoff
) {
  if (from == null || goal === from) return fallback;
  // On handoff the player's currentTime is useful for direction only.
  // Give the first batch a bounded 300 ms search window even if the
  // player was just cued. This never changes the requested timestamp.
  const distance = Math.max(initial ? 300000 : 0, Math.abs(goal - from));
  // A pointer event carries seconds. Packet times and horizons use µs.
  const stride = Number.isFinite(step) ? Math.abs(step) * 1e6 : 0;

  // Use the latest input direction even if the prior draw is still
  // catching up. crossed() checks the live pointer again at display.
  const direction = stride ? Math.sign(step) : Math.sign(goal - from);
  const advancing = direction === Math.sign(goal - from);
  const turning =
    stride > 0 &&
    advancing &&
    ((stride < 1e6 / 30 && distance > 4 * stride) ||
      (!targets?.size && (stride < 1e6 / 60 || distance > 12 * stride)));
  if (advancing && distance < 100000 && stride <= distance + 2)
    return nearFrames(batch, goal, from, packetFor, allow, fallback);
  const rows = batch.map(([{ index }]) => {
    const i = packetFor(index, goal);
    const p = index.packets[i];
    return { index, start: p.seek[0], steps: new Set(p.seek) };
  });
  const first = rows[0].index;
  // A short pointer step following a large jump is often the turn of
  // the gesture. Keep reference pictures on both sides of the goal.
  if (turning) {
    const references = [];
    for (const id of rows[0].steps) {
      const t = first.packets[id]?.pts;
      if (t == null || t === goal || Math.abs(t - goal) > 500000 || !allow(t))
        continue;
      if (
        rows.every(({ index, start, steps }) => {
          const p = index.packets[packetFor(index, t)];
          return (
            p?.pts === t &&
            p.seek?.[0] === start &&
            p.seek.every((j) => steps.has(j))
          );
        })
      )
        references.push(t);
    }
    if (references.length >= 3)
      return references
        .sort((a, b) => Math.abs(a - goal) - Math.abs(b - goal))
        .slice(0, 7);
  }
  // Without a steady projection, a jump spanning more than the entire
  // twelve-event prediction window can mean the pointer is braking.
  // Limit new forward work to the closest four presentation neighbours.
  const braking =
    direction > 0 && stride > 0 && distance > stride * 12 && !targets?.size;
  const anchor = displayPosition(first, goal);
  const steady = !!targets?.size && stride <= 66667;
  // At short delivery times keep the lookahead close to the pointer.
  // Leave up to four more inputs for real pictures between exact targets.
  const steadyRange = stride ? Math.min(400000, (lead + 4) * stride) : 400000;
  const horizon = Math.max(
    200000,
    Math.min(
      steady ? steadyRange : direction > 0 ? 350000 : 800000,
      distance + 166667
    )
  );
  // Bound incremental decode work per lane, not just output textures.
  // Forward seeks have fewer future references in their existing chains.
  // Fast reversals can already use leading references. Spending
  // extra input slots on B pictures delays the requested picture.
  // When six cameras advance more than two 30 Hz frames per
  // input, a second GOP or another disposable B-picture competes
  // with the next exact request on every hardware decode queue.
  const rapid = batch.length === 6 && stride > 66667;
  const forwardLimit = rapid ? 2 : steady ? 5 : braking ? 4 : 3;
  const reverseLimit = stride > 66667 ? 1 : 3;
  const extra = direction > 0 ? forwardLimit : reverseLimit;
  // Permit at most one additional access unit on already deep chains.
  // A variable gesture can reverse before a deep chain has drained.
  // Keep mandatory packets and spend less on speculative B pictures.
  const budget = rows.map((r) =>
    Math.min(
      120,
      r.steps.size +
        Math.min(extra, Math.max(1, (steady ? 14 : 11) - r.steps.size))
    )
  );
  const candidates = [];
  for (let d = 1; d <= (braking ? 4 : 24); d++) {
    const t = first.packets[first.order[anchor + d * direction]]?.pts;
    if (t == null || Math.abs(t - goal) > horizon || !allow(t)) break;
    const sample = rows.map(({ index }) => index.packets[packetFor(index, t)]);
    if (
      sample.some((p, j) => {
        if (p?.pts !== t || !p?.seek?.length) return true;
        const row = rows[j],
          key = p.seek[0];
        if (key === (row.boundary ?? row.start)) return false;
        const packets = row.index.packets;
        if (row.boundary != null) return true;
        if (
          direction > 0
            ? !nextAccess(packets, row.start, key)
            : !packets[key]?.key ||
              packets[key].seek?.length !== 1 ||
              packets[key].seek[0] !== key ||
              !nextAccess(packets, key, row.start)
        )
          return true;
        row.boundary = key;
        return false;
      })
    )
      break;
    // A steady gesture often advances several inputs before the target
    // reaches the display. Prefer a real presentation time close to that
    // handoff. Never extend a source's dependency budget for a prediction.
    let priority = 0;
    if (targets?.has(t)) {
      priority = 0.8;
      // A queued burst is claimed when the current writer acknowledges
      // presentation, usually one input later. Protect that slot before
      // ranking pictures for the much longer decoder service interval.
      if (t === handoff) priority += 4;
      if ((steady || direction < 0) && stride) {
        const error = Math.abs(Math.abs(t - goal) / stride - lead);
        priority += Math.max(0, 2.4 - 1.1 * error);
      }
    }
    candidates.push({ t, sample, priority });
  }
  const keep = [];
  // Prefer existing references, then the cheapest midpoint. This avoids
  // decoding every disposable B-picture to travel several times normal speed.
  // At a turn, avoid spending the next target's decode time on a full
  // burst in a direction that may already be obsolete.
  const limit = steady ? 7 : direction < 0 ? 6 : 4;
  while (candidates.length && keep.length < limit) {
    let best,
      score = Infinity;
    for (const item of candidates) {
      let cost = 0;
      for (const [i, p] of item.sample.entries()) {
        let extra = 0;
        for (const step of p.seek) if (!rows[i].steps.has(step)) extra++;
        cost = Math.max(cost, extra);
      }
      const spacing = Math.min(
        Math.abs(item.t - goal),
        ...keep.map((t) => Math.abs(item.t - t))
      );
      const rank =
        cost * (direction > 0 ? 1.35 : 2.4) -
        Math.min(4, spacing / (direction > 0 ? 66667 : 100000)) -
        (direction < 0 && !steady ? Math.abs(item.t - goal) / 500000 : 0) -
        item.priority;
      if (rank < score) {
        score = rank;
        best = item;
      }
    }
    candidates.splice(candidates.indexOf(best), 1);
    if (
      best.sample.some((p, j) => {
        const { steps, index } = rows[j];
        const plan = new Set([...steps, ...p.seek]);
        // A reverse seek can supply additional crossed pictures from its
        // existing dependencies. Never extend the chain for those slots.
        if (!steady && keep.length >= 4 && plan.size > steps.size) return true;
        // Crossing back into a long dependency chain delays all six
        // cameras. Use the previous GOP only to complete a short burst
        // and bound the total input across both RAPs.
        const bridge = direction < 0 && p.seek[0] !== rows[j].start;
        if (
          bridge &&
          keep.length >= 3 &&
          ![...steps].some((i) => i < rows[j].start)
        )
          return true;
        if (bridge && rapid && plan.size > budget[j]) return true;
        if (plan.size > (bridge ? (steady ? 12 : 10) : budget[j])) return true;
        const first = index.packets[Math.min(...plan)],
          last = index.packets[Math.max(...plan)];
        return last.offset + last.size - first.offset > 12 * 1024 ** 2;
      })
    )
      continue;
    best.sample.forEach((p, j) => p.seek.forEach((i) => rows[j].steps.add(i)));
    keep.push(best.t);
  }
  return keep.length >= 3 ? keep.sort((a, b) => direction * (a - b)) : fallback;
}

export function stagePreview({
  pointerClock,
  textures,
  packetFor,
  present,
  openTrack,
  disposeTrack,
  cuePlayer,
  warmPlayer,
  parkSource,
  activate,
  deactivate,
  leave,
  lift,
  enter = () => {},
  verify,
}) {
  let stage,
    planar,
    candidate,
    sequence = 0;
  const stats = {
    sceneShared: 0,
    sceneSwitches: 0,
    sceneHistory: 0,
    sceneRevisited: 0,
    sceneQueued: 0,
    sceneOverlap: 0,
    sceneRetargeted: 0,
    sceneRetargetHits: 0,
    sceneReleaseAdopted: 0,
    sceneReleaseDelivered: 0,
    sceneReleaseResident: 0,
    sceneQueuedSlot0: 0,
    sceneQueuedOther: 0,
    sceneQueuedSlot0WaitMs: 0,
    sceneQueuedOtherWaitMs: 0,
    sceneQueuedEarlyTargets: 0,
    sceneQueuedEarlyComplete: 0,
    sceneQueuedEarlyLeadMs: 0,
    sceneSkippedQueue: 0,
    sceneDirectionCancels: 0,
    sceneTurnLimited: 0,
    sceneBudgetLimited: 0,
    scenePressureRetries: 0,
    scenePressureLimited: 0,
    sceneEarlyTargets: 0,
    sceneEarlyComplete: 0,
    sceneEarlyLeadMs: 0,
    sceneDiscardedTails: 0,
    scenePromoted: 0,
    sceneHeld: 0,
    sceneDropped: 0,
    scenePrewarmed: 0,
    sceneErrors: 0,
    sceneDecodeMs: 0,
    scenePresentMs: 0,
    sceneTargets: 0,
    sceneMotionHints: 0,
  };
  function discardRemainder(next) {
    next.controller.abort();
    next.result.then((frames) => {
      for (const frame of frames ?? []) frame?.close();
    });
  }
  // A clone retains the same fenced VideoFrame. Do not allocate additional
  // native slots for history: evict it ahead of any queue or batch request.
  // Two slots stay reserved for the current writer and the visible picture.
  function trim(s, limit = 0) {
    const history = s.history;
    while (history?.size && history.size > limit) {
      const key = history.keys().next().value;
      history.get(key).close();
      history.delete(key);
    }
  }
  function remember(s, frame) {
    // Retain the requested turn positions, including an early target
    // whose remaining references are still being composed.
    if (typeof frame.clone !== "function") return;
    const h = (s.history ??= new Map());
    for (const t of h.keys()) if (Math.abs(t - frame.timestamp) < 90000) return;
    trim(s, (s.burstLimit ?? 8) - 2);
    h.set(frame.timestamp, frame.clone());
  }
  function discardNext(s) {
    const next = s.next;
    if (!next) return;
    s.next = null;
    next.target?.close();
    discardRemainder(next);
    stats.sceneSkippedQueue++;
  }
  // A fenced target belongs to the writer. Speculative textures can arrive
  // after its presentation. Only their own cut may claim that remainder.
  function discardTail(s) {
    discardNext(s);
    const tail = s.tail;
    if (!tail) return;
    s.tail = null;
    tail.controller.abort();
    stats.sceneDiscardedTails++;
  }
  function collect(s, tail) {
    s.tail = tail;
    tail.done = tail.result.then((rest) => {
      const own = s.tail === tail;
      if (own) s.tail = null;
      if (!rest) return;
      const live =
        own && stage === s && !s.invalid && !tail.controller.signal.aborted;
      for (const f of rest) {
        if (!f) continue;
        if (live) s.bank.set(f.timestamp, f);
        else f.close();
      }
    });
  }
  async function settleTail(s, goal, allow, signal) {
    const tail = s.tail;
    if (!tail) return;
    const cancel = () => {
      if (s.tail === tail) discardTail(s);
    };
    // A direction change or a cut supersedes all future references. A
    // stationary release may still need an exact frame in this batch.
    if (
      signal.aborted ||
      !tail.times.some(
        (pts) =>
          pts === goal ||
          (allow && (pts - tail.goal) * (goal - pts) > 0 && allow(pts))
      )
    ) {
      cancel();
      return;
    }
    tail.claimed = true;
    signal.addEventListener("abort", cancel, { once: true });
    try {
      await tail.done;
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  }
  // prepareScrub sees a turn even while a previous write is awaiting
  // presentation. Stop unclaimed work entirely behind the new pointer,
  // without touching a verification, a release, or a matching VFR slot.
  function reverse(time, direction) {
    const work = candidate?.tail ?? stage?.next ?? stage?.tail;
    if (!work) return;
    // The clock only holds an identity, never a released frame or its index.
    const check = pastTurn.bind(null, work.turn = Symbol(), direction);
    if (check(time)) return check;
  }
  function pastTurn(token, direction, time) {
    // A PART already belongs to the writer. Its unclaimed tail may still
    // be decoding before the presentation callback moves it to s.tail.
    const work = candidate?.tail ?? stage?.next ?? stage?.tail;
    if (
      work?.turn !== token || work.claimed || work.release != null ||
      candidate?.waiting === work || work.controller.signal.aborted
    ) return false;
    const { index, c } = candidate?.tail ? candidate.batch[0][0] : stage.members[0];
    if (!c.span || !index) return false;
    const t = Math.round((time + c.span.from - c.at + work.nudge) * 1e6);
    if (!Number.isSafeInteger(t)) return false;
    const goal = index.packets[packetFor(index, t)]?.pts;
    const times = work.pts ?? work.times;
    if (goal == null || times.some((pts) => (pts - goal) * direction >= 0))
      return true;
    if (work === candidate?.tail) {
      work.controller.abort();
      stats.sceneDiscardedTails++;
    } else if (work === stage.next) discardNext(stage);
    else discardTail(stage);
    stats.sceneDirectionCancels++;
    return false;
  }
  function invalidate(lane) {
    let hit = false;
    if (candidate?.batch.some(([l]) => l === lane)) {
      candidate.invalid = true;
      hit = true;
    }
    if (stage?.members.includes(lane)) {
      stage.invalid = true;
      discardTail(stage);
      closeAll(stage.bank);
      trim(stage);
      stopStream(stage);
      hit = true;
    }
    return hit;
  }
  function stopStream(s) {
    const p = s.playing;
    if (!p) return;
    s.playing = null;
    clearTimeout(p.firstTick);
    // A stop, seek or edit cancels speculative file opens. Only resumePlayer
    // can claim these cues before invalidating the stream.
    if (p.warmed) for (const l of p.warmed.keys()) parkSource(l);
    p.controller.abort();
    closeAll(p.queue);
    if (p.callback) s.video.cancelVideoFrameCallback(p.callback);
    if (p.writing || p.submitted !== s.shown) s.shown = null;
  }
  // The cameras of a group have one picture between them. Taken away before
  // each has its own, or another group has theirs, all of them would go dark.
  // `keep` leaves it "over" them until the film is drawn whole, or "under"
  // them, for the place of one that has gone off. Handed back or not, it lies
  // over them while the screen gets their own.
  function detach(keep) {
    if (!stage) return [];
    const s = stage;
    stage = null;
    disband(s, keep, lift);
    return s.members;
  }
  // Nothing more is decoded for a group. What it shows stays.
  function quiet(s) {
    if (!s) return;
    discardTail(s);
    stopStream(s);
    closeAll(s.bank);
    trim(s);
  }
  function disband(s, keep, take = disposeTrack) {
    quiet(s);
    s.cancel?.();
    if (s.video && (keep || take !== disposeTrack))
      s.video.style.setProperty("z-index", highest(s.members), "important");
    if (s.video && keep) leave("group", s, keep === "under");
    else if (s.video) take(s);
    for (const l of s.members) {
      l.stage = null;
      l.shown = null;
      deactivate(l);
    }
  }
  function tracksFor(batch, pts) {
    const tracks = [];
    for (const [l] of batch) {
      const ids = pts.map((t) => packetFor(l.index, t));
      if (ids.some((id, k) => l.index.packets[id]?.pts !== pts[k])) return null;
      tracks.push({
        of: l.path.searchParams.get("of"),
        identity: l.index.identity,
        index: ids[0],
        refs: ids.slice(1),
      });
    }
    return tracks;
  }

  // Estimate how many distinct inputs will arrive during a decode. The
  // initial 100 ms estimate is replaced by the cut's measured service time.
  function lead(s, hint) {
    const period = hint?.period ?? 1000 / 60;
    return Math.max(2, Math.min(12, (s.arrivalMs ?? 100) / period));
  }
  // Once the previous composite is complete, the producer can accept a
  // newer real pointer event while its consumer waits for presentation.
  // One queued batch at most. Never advance the target being displayed.
  function queueNext(s, batch, scene, goal, frames, allow, nudge) {
    const live = pointerClock?.current();
    if (!live || live.turning || live.age > 32 || !live.step || !textures.canCompose()) return;
    const { index, c } = batch[0][0];
    const time = live.time + c.span.from - c.at + nudge;
    const next = index.packets[packetFor(index, Math.round(time * 1e6))];
    if (
      !next?.seek ||
      next.pts === goal ||
      !allow(next.pts) ||
      s.bank.has(next.pts) ||
      s.history?.has(next.pts) ||
      frames.some((f) => f.timestamp === next.pts)
    )
      return;
    const targets = priorities(index, packetFor, time, next.pts, goal, live);
    const handoff = targets?.values().next().value;
    const keep = motionWindow(
      batch,
      next.pts,
      goal,
      packetFor,
      allow,
      [],
      targets,
      live.step,
      false,
      lead(s, live),
      handoff
    );
    // Leave room for both the current write and the visible frame in
    // the native 18-surface pool. Never evict a texture awaiting release.
    if (keep.length < 3 || frames.length + s.bank.size + keep.length + 1 > 16)
      return;
    // Avoid a six-camera submission that is already about to go stale.
    // Wait for the actual pointer sample if the next expected slot isn't
    // in this burst and less than half an input interval remains.
    if (
      batch.length === 6 &&
      handoff != null &&
      !keep.includes(handoff) &&
      live.age >= live.period / 2
    )
      return;
    const pts = [next.pts, ...keep];
    const tracks = tracksFor(batch, pts);
    if (!tracks) return;
    trim(s, 16 - frames.length - s.bank.size - pts.length);
    const queued = submit(tracks, scene, pts, true);
    if (!queued) return;
    queued.nudge = nudge;
    s.next = queued;
    stats.sceneQueued++;
  }
  // The lifetime of a GPU batch is independent of the draw that requested
  // it. A release may claim a pending exact picture before cancelling that
  // draw. The new owner must verify the cut and all originals again.
  function submit(tracks, scene, pts, progressive) {
    const controller = new AbortController();
    const first = Promise.withResolvers();
    const queued = { pts, controller, ready: first.promise };
    // Slot zero can arrive before we know which picture the next input
    // requests. Its lease stays here until verification or cancellation.
    const result = textures.compose(
      tracks,
      scene,
      pts,
      controller.signal,
      undefined,
      undefined,
      progressive
        ? (frame) => {
            if (controller.signal.aborted) return frame.close();
            queued.target = frame;
            first.resolve();
          }
        : undefined
    );
    if (!result) return;
    // The receiver normally resolves null on failure. Observe a rejection
    // immediately too, even when a newer seek never claims this batch.
    queued.result = result.then(
      (frames) => {
        queued.frames = frames;
        first.resolve();
        return frames;
      },
      () => {
        if (!controller.signal.aborted) stats.sceneErrors++;
        queued.frames = null;
        first.resolve();
        return null;
      }
    );
    return queued;
  }
  // A moving draw may also supersede a seek while its exact frame is
  // already in flight. Only a final release may raid the resident bank.
  function reserveRelease(targets, nudge, moving = false) {
    const request = candidate?.waiting ?? stage?.next;
    if (
      !candidate ||
      !stage ||
      stage.invalid ||
      candidate.invalid ||
      candidate.reserved ||
      candidate.saved ||
      candidate.owner !== stage ||
      request?.controller.signal.aborted ||
      targets.size !== stage.members.length ||
      (stage.next && stage.next !== request)
    )
      return;
    let goal;
    for (const [i, lane] of stage.members.entries()) {
      const time = targets.get(lane.c);
      if (
        !Number.isFinite(time) ||
        !lane.index ||
        lane.index.identity !== stage.sources[i]
      )
        return;
      const t =
        lane.index.packets[
          packetFor(lane.index, Math.round((time + nudge) * 1e6))
        ]?.pts;
      if (t == null || (i && t !== goal)) return;
      goal = t;
    }
    if (moving && (!request?.pts.includes(goal) || goal === stage.shown))
      return;
    if (!same(stage.scene, scenePlan(candidate.batch, candidate.on))) return;
    if (moving) {
      stage.next = request;
      request.retargeted = goal;
      candidate.reserved = request;
      stats.sceneRetargeted++;
      return;
    }
    // Save just the requested complete picture across cancellation.
    // Its new owner will recheck all camera sources before promotion.
    for (const cache of [stage.bank, stage.history]) {
      if (!cache?.has(goal)) continue;
      candidate.saved = cache.get(goal);
      cache.delete(goal);
      return;
    }
    // Between a GPU reply and the writer's presentation callback, the
    // remaining textures have not reached the bank yet. Take ownership
    // synchronously so the cancelled draw cannot close our exact frame.
    const ready = candidate.presenting;
    const slot = ready?.findIndex((f) => f.timestamp === goal) ?? -1;
    if (slot >= 0) {
      [candidate.saved] = ready.splice(slot, 1);
      return;
    }
    if (!request?.pts.includes(goal) || goal === stage.shown) return;
    stage.next = request;
    request.release = goal;
    candidate.reserved = request;
    stats.sceneReleaseAdopted++;
  }
  async function seek(batch, nudge, allow, signal, current, on) {
    // A cut on some of the tracks leaves other cameras than the group's. They
    // are composed beside it. It stays as it is until they are all in.
    const other =
      stage &&
      (stage.members.length !== batch.length ||
        batch.some(([l], i) => stage.members[i] !== l))
        ? stage
        : null;
    const previous = other ? null : stage;
    // Its picture then stays over this one, for the place of a camera that it
    // has and this one has not. One that joins would be lost behind it.
    const leaves = !!other?.members.some((l) => !batch.some(([b]) => b === l));
    const joins = !!other && batch.some(([l]) => !other.members.includes(l));
    const replacing = leaves && joins;
    if (previous) stopStream(previous);
    quiet(other);
    const decline = () => {
      if (previous) {
        discardTail(previous);
        trim(previous);
      }
      return false;
    };
    if (
      signal.aborted ||
      !current() ||
      (replacing &&
        (!on || other.invalid || other.members.length !== batch.length)) ||
      (!previous?.tail && !previous?.next && !textures.canCompose()) ||
      batch.some(
        ([l]) =>
          !l.index?.selective ||
          l.failed ||
          l.pending ||
          (!l.parked && l.src !== l.c.el.currentSrc)
      )
    )
      return decline();
    const planScene = () => scenePlan(batch, on, replacing);
    const scene = planScene();
    if (!scene) return decline();
    // The new stack can replace the old one in a single turn if every
    // visible slot is filled exactly as before. Slot 60 identifies the
    // source, which can change as a camera enters or leaves.
    if (
      replacing &&
      !other.scene.every((row, i) =>
        row.every((v, j) => j === 60 || v === scene[i][j])
      )
    )
      return decline();
    const goals = batch.map(
      ([l, t]) =>
        l.index.packets[packetFor(l.index, Math.round((t + nudge) * 1e6))]
    );
    const goal = goals[0]?.pts;
    if (goals.some((p) => !p?.seek || p.pts !== goal)) return decline();
    // Parking a source clears the HTML player's clock. Use the common
    // verified PTS of the visible individual sinks for a first gesture.
    // Do not decode the identical picture just to change sink types.
    const held = batch[0][0].shown;
    const planarStart =
      !stage &&
      allow &&
      Number.isSafeInteger(held) &&
      batch.every(([l]) => l.parked && l.visible && l.shown === held);
    if (planarStart && goal === held) return decline();
    const sources = batch.map(([l]) => l.index.identity);
    const sameSources = (ids) =>
      batch.every(([l], i) => ids?.[i] === l.index?.identity);
    const reuse =
      previous &&
      !previous.invalid &&
      same(previous.scene, scene) &&
      sameSources(previous.sources);
    if (previous && !reuse) trim(previous);
    let queued;
    if (previous?.next) {
      if (
        reuse &&
        previous.shown !== goal &&
        !previous.bank.has(goal) &&
        previous.next.pts.includes(goal) &&
        (!allow || allow(goal))
      ) {
        queued = previous.next;
      } else {
        discardNext(previous);
        if (!textures.canCompose()) return false;
      }
    }
    const verifyAll = () =>
      Promise.all(batch.map(([l], i) => verify(l, goals[i], signal)));
    let verified = false;
    if (previous?.tail) {
      if (reuse) {
        // Keep the original-file checks off the presentation critical path.
        // A matching in-flight frame needs both its fence and all six reads.
        const checkTail =
          previous.tail.times.includes(goal) && (!allow || allow(goal));
        try {
          await Promise.all([
            settleTail(previous, goal, allow, signal),
            checkTail && verifyAll(),
          ]);
          verified = checkTail;
        } catch {
          if (!signal.aborted) stats.sceneErrors++;
          return decline();
        }
      } else discardTail(previous);
      if (
        stage !== previous ||
        signal.aborted ||
        !current() ||
        !textures.canCompose() ||
        (reuse && previous.invalid)
      )
        return false;
    }
    const s = previous ?? {
      members: batch.map(([l]) => l),
      bank: new Map(),
      shown: null,
    };
    const started = wallNow();
    const attempt = (candidate = {
      batch,
      on,
      invalid: false,
      owner: reuse && allow ? s : null,
    });
    const valid = () =>
      candidate === attempt &&
      (!replacing || (stage === other && !other.invalid)) &&
      !attempt.invalid &&
      !signal.aborted &&
      current() &&
      sameSources(sources);
    let frames,
      tail,
      pressured = false,
      closed = false;
    const take = (pts) => {
      const f = s.bank.get(pts);
      s.bank.delete(pts);
      return f;
    };
    // Exact returns must pass the same six fresh media checks as a
    // one-step promotion. Transfer ownership, don't write a clone twice.
    const recalled =
      reuse &&
      !queued &&
      s.shown !== goal &&
      !s.bank.has(goal) &&
      s.history?.has(goal) &&
      (!allow || allow(goal));
    if (recalled) {
      s.bank.set(goal, s.history.get(goal));
      s.history.delete(goal);
    }
    if (!allow) trim(s);
    const plan =
      reuse && (!allow || recalled) && s.bank.has(goal)
        ? { exact: goal }
        : reuse &&
          allow &&
          planMotion(
            batch.map(([l, t]) => [
              {
                index: l.index,
                shown: s.shown,
                visible: true,
                parked: true,
                bank: s.bank,
              },
              t,
            ]),
            nudge,
            packetFor,
            allow,
            true
          );
    // An edit invalidates all predictions made against the previous scene.
    const from = reuse ? s.shown : null;
    const hint = pointerClock?.current();
    const fresh = !pointerClock || (hint && hint.age < 40);
    const targets =
      fresh && allow && plan && plan.exact == null
        ? priorities(
            batch[0][0].index,
            packetFor,
            batch[0][1] + nudge,
            goal,
            from,
            hint
          )
        : undefined;
    if (targets?.size) stats.sceneMotionHints++;
    const prevTime =
      !previous && allow ? batch[0][0].c.el.currentTime : undefined;
    const origin =
      from ??
      (planarStart || other?.members.includes(batch[0][0])
        ? held
        : Number.isFinite(prevTime)
        ? Math.round((prevTime + nudge) * 1e6)
        : null);
    // A released texture can stay fenced through the next presentation.
    // After a pool refusal, give the compositor two successful exact
    // submissions to drain it before requesting another burst or clone.
    const limited = s.recovery > 0;
    const predictions =
      !limited &&
      !hint?.turning &&
      !queued &&
      fresh &&
      allow &&
      plan?.exact == null &&
      Number.isFinite(origin)
        ? motionWindow(
            batch,
            goal,
            origin,
            packetFor,
            allow,
            plan?.keep ?? [],
            targets,
            hint?.step,
            !previous && !planarStart,
            lead(s, hint)
          )
        : [];
    // A refused burst releases speculative textures immediately. Grow the
    // next window one surface at a time as successful writes return credit.
    const capacity = s.burstLimit ?? 8;
    const keep = predictions.length < capacity ? predictions : predictions.slice(0, capacity - 1);
    if (keep !== predictions) stats.sceneBudgetLimited++;
    if (hint?.turning && allow && !queued && plan?.exact == null)
      stats.sceneTurnLimited++;
    if (plan?.exact == null) {
      for (const [pts, f] of s.bank)
        if (!plan?.use?.includes(pts)) {
          f.close();
          s.bank.delete(pts);
        }
    }
    // A long jump can land exactly on a retained picture. While the
    // originals are revalidated, use at most one already crossed neighbour.
    // The target cancels its callback immediately on verification.
    if (
      plan?.exact != null &&
      fresh &&
      allow &&
      hint?.step &&
      Math.abs(goal - from) > 100000
    ) {
      const dir = Math.sign(goal - from);
      if (dir === Math.sign(hint.step)) {
        const nearest = [...s.bank.keys()]
          .filter(
            (t) => (t - from) * dir > 0 && (goal - t) * dir > 0 && allow(t)
          )
          .sort((a, b) => (b - a) * dir)[0];
        if (nearest != null) plan.use = [nearest];
      }
    }
    // While a queued target is being verified, a reversal may cross
    // previously displayed frames outside this burst. Only show them
    // after verification and while the live pointer still covers them.
    const history = [];
    if (queued && allow && from != null && plan?.use && s.history) {
      const dir = Math.sign(goal - from);
      for (const t of s.history.keys())
        if (
          !s.bank.has(t) &&
          (t - from) * dir > 0 &&
          (goal - t) * dir > 0 &&
          allow(t)
        )
          history.push(t);
      if (history.length)
        plan.use = [...plan.use, ...history]
          .sort((a, b) => (a - b) * dir)
          .slice(-7);
    }
    // Spread short runs of real intermediate pictures over the measured
    // decode time. A completed exact target or cancellation wakes the wait
    // immediately. Recheck direction and the live pointer after every wait.
    let wake;
    const optional = async () => {
      const use = plan?.use ?? [];
      const pace =
        plan?.exact == null &&
        use.length >= 2 &&
        use.length <= 6 &&
        hint?.steady &&
        targets?.size;
      for (let i = 0; i < use.length; i++) {
        const pts = use[i];
        if (i && pace && !closed && valid()) {
          const due =
            Math.min((s.arrivalMs ?? 100) / (use.length + 0.2), 31) * i;
          const gap = due - (wallNow() - started);
          if (gap >= 6)
            await new Promise((resolve) => {
              const id = setTimeout(() => {
                wake = null;
                resolve();
              }, Math.min(gap, 18));
              wake = () => {
                clearTimeout(id);
                wake = null;
                resolve();
              };
            });
        }
        if (closed || !valid()) break;
        const live = pointerClock?.current();
        if (
          pointerClock &&
          (!live || !crossed(batch[0][0], live, from, pts, nudge, packetFor))
        )
          break;
        if (history.includes(pts)) {
          if (!verified || !s.history.has(pts)) continue;
          if (await present(s, s.history.get(pts).clone(), true)) {
            stats.sceneShared++;
            stats.sceneRevisited++;
          }
        } else if (await present(s, take(pts), true)) stats.sceneShared++;
      }
    };
    // The first sink does not yet belong to any visible lane. A seek
    // deadline must still release it if loadstart or rVFC never arrives.
    const unloaded = Promise.withResolvers();
    const abort = () => {
      if (candidate !== attempt) return;
      wake?.();
      unloaded.resolve();
      s.cancelMotion?.();
      if (!attempt.reserved) {
        if (attempt.waiting && attempt.waiting !== s.next)
          attempt.waiting.controller.abort();
        discardNext(s);
      }
      // The writer may have accepted a new texture before its presentation
      // callback. Even a return to the previous PTS must write it again.
      if (s.cancel) {
        s.shown = null;
        s.cancel();
      }
    };
    signal.addEventListener("abort", abort, { once: true });
    const pending = optional();
    pending.catch(() => {});
    try {
      if (reuse && s.shown === goal) {
        if (!allow) closeAll(s.bank);
        return true;
      }
      if (plan?.exact != null) {
        if (!verified) await verifyAll();
        if (!valid()) return false;
        frames = [take(goal)];
        stats.scenePromoted++;
        if (recalled) stats.sceneHistory++;
      } else {
        let request = queued;
        if (!request) {
          const pts = [goal, ...keep];
          trim(s, 16 - s.bank.size - pts.length - 1);
          const tracks = tracksFor(batch, pts);
          if (!tracks) return false;
          // The target comes before the predictions on a forward sweep.
          // Wait for sustained movement (about 200 ms at 60 Hz) before
          // adding an extra GPU fence. A brief steady run during a turn
          // often reverses again before the rest of the batch arrives.
          const progressive =
            keep.length >= 3 &&
            (from == null ||
              !hint?.steady ||
              Math.abs(goal - from) > 500000 ||
              (goal > from && hint.step > 0 && hint.run >= 12));
          request = submit(tracks, scene, pts, progressive);
          if (!request) return false;
          request.nudge = nudge;
        }
        const began = wallNow();
        const i = request.pts.indexOf(goal);
        attempt.waiting = request;
        // Attach the hidden video while all cameras decode. The cut still
        // owns its old sinks until the first exact presentation succeeds.
        // A failed or preempted load must not reserve a source lane.
        if (!s.video) {
          openTrack(s, batch[0][0], false);
          s.video.setAttribute("data-film-composite", "");
          s.video.style.cssText =
            "all:initial!important;position:absolute!important;left:0!important;top:0!important;width:3840px!important;height:2160px!important;object-fit:fill!important;pointer-events:none!important;z-index:1!important;visibility:hidden!important";
          document.body.appendChild(s.video);
        }
        const ready = i ? request.result : request.ready;
        const checked = queued
          ? Promise.all([
              ready,
              verifyAll().then(() => {
                verified = true;
              }),
            ])
          : ready;
        await Promise.race([
          previous ? checked : Promise.all([checked, s.loaded]),
          unloaded.promise,
        ]);
        if (
          attempt.reserved ||
          (queued && s.next !== queued) ||
          !valid() ||
          request.frames === null
        )
          return false;
        attempt.waiting = null;
        if (queued) s.next = null;
        if (request.frames?.length === 0) {
          // No surface was published and the DPB did not move. Drop
          // speculative leases and retry only the verified live goal.
          // In a queued batch that goal need not have been slot zero.
          closed = true;
          wake?.();
          s.cancelMotion?.();
          await pending;
          closeAll(s.bank);
          trim(s);
          if (!valid() || !same(scene, planScene())) return false;
          const tracks = tracksFor(batch, [goal]);
          if (!tracks) return false;
          pressured = true;
          s.recovery = capacity < 8 ? 4 : 2;
          // Four slots preserve the indexed wire format. Truncating an
          // arbitrary burst to one or two references can invalidate the
          // smaller single-GOP plan expected by the packed endpoint.
          s.burstLimit = 4;
          stats.scenePressureRetries++;
          frames = await textures.compose(tracks, scene, [goal], signal);
          if (!frames?.length || !valid()) return false;
        }
        const wait = Math.round(wallNow() - began);
        if (queued) {
          if (i) {
            stats.sceneQueuedOther++;
            stats.sceneQueuedOtherWaitMs += wait;
          } else {
            stats.sceneQueuedSlot0++;
            stats.sceneQueuedSlot0WaitMs += wait;
          }
          stats.sceneOverlap++;
        }
        if (!pressured && request.frames) {
          frames = request.frames;
          if (request.target) frames[0] = request.target;
          if (i) frames.unshift(...frames.splice(i, 1));
          if (!allow) for (const f of frames.splice(1)) f.close();
        } else if (!pressured) {
          // Only slot zero may have left the compositor before the tail.
          frames = [request.target];
          if (queued) stats.sceneQueuedEarlyTargets++;
          else stats.sceneEarlyTargets++;
          if (!allow) discardRemainder(request);
          else {
            const received = wallNow();
            request.result.then((rest) => {
              if (!rest) return;
              const delta = Math.round(wallNow() - received);
              if (queued) {
                stats.sceneQueuedEarlyComplete++;
                stats.sceneQueuedEarlyLeadMs += delta;
              } else {
                stats.sceneEarlyComplete++;
                stats.sceneEarlyLeadMs += delta;
              }
            });
            tail = attempt.tail = {
              controller: request.controller,
              result: request.result,
              times: request.pts.slice(1),
              nudge,
              goal,
            };
          }
        }
        stats.sceneDecodeMs += wait;
      }
      closed = true;
      wake?.();
      s.cancelMotion?.();
      await pending;
      if (plan?.exact == null) closeAll(s.bank);
      else {
        const dir = Math.sign(goal - from);
        for (const [pts, f] of s.bank)
          if (!allow || (pts - goal) * dir <= 0 || !allow(pts)) {
            f.close();
            s.bank.delete(pts);
          }
      }
      if (!frames || !valid() || !same(scene, planScene())) return false;
      const submitted = wallNow();
      const predict = allow && !limited && !pressured;
      if (predict && pointerClock) remember(s, frames[0]);
      const showing = present(s, frames.shift());
      attempt.presenting = frames;
      try {
        if (predict && capacity === 8 && !tail && valid())
          queueNext(s, batch, scene, goal, frames, allow, nudge);
      } finally {
        await showing;
        attempt.presenting = null;
      }
      stats.sceneTargets++;
      if (!allow && queued?.release === goal) stats.sceneReleaseDelivered++;
      if (!pressured && queued?.retargeted === goal) stats.sceneRetargetHits++;
      stats.scenePresentMs += Math.round(wallNow() - submitted);
      // Cancelling an accepted write loses the shown timestamp, not the
      // verified cut. Its new owner still has to validate every original.
      if (signal.aborted && (attempt.saved || attempt.reserved)) {
        s.shown = null;
        return false;
      }
      if (!valid() || !same(scene, planScene())) {
        s.invalid = true;
        return false;
      }
      if (limited && !pressured && plan?.exact == null) {
        s.recovery--;
        stats.scenePressureLimited++;
      } else if (!pressured && capacity < 8 && keep.length) {
        s.burstLimit++;
      }
      if (!reuse) s.arrivalMs = undefined;
      else if (allow && plan?.exact == null && (keep.length >= 3 || queued)) {
        const elapsed = Math.min(180, wallNow() - started);
        s.arrivalMs = 0.75 * (s.arrivalMs ?? 100) + 0.25 * elapsed;
      }
      s.scene = scene;
      s.sources = sources;
      s.invalid = false;
      s.batch = batch;
      const left = stage === s ? null : stage;
      stage = s;
      if (!previous) enter(s);
      if (left) disband(left, leaves && !joins ? "over" : undefined);
      if (replacing) stats.sceneSwitches++;
      for (const [l] of batch) {
        if (!l.stage) activate(l);
        l.stage = s;
      }
      s.video.style.setProperty("visibility", "visible", "important");
      for (const f of frames.splice(0)) s.bank.set(f.timestamp, f);
      if (tail && !tail.controller.signal.aborted) {
        collect(s, tail);
        tail = null;
      }
      return true;
    } catch {
      trim(s);
      if (!signal.aborted || !attempt.reserved) discardNext(s);
      if (!signal.aborted) stats.sceneErrors++;
      return false;
    } finally {
      signal.removeEventListener("abort", abort);
      if (candidate === attempt) {
        candidate = null;
        s.cancelMotion?.();
      }
      closed = true;
      wake?.();
      if (recalled && s.bank.has(goal)) take(goal).close();
      if (s.invalid || signal.aborted || attempt.invalid || stage !== s)
        trim(s);
      if (attempt.saved) {
        const f = attempt.saved;
        if (
          s.invalid ||
          attempt.invalid ||
          stage !== s ||
          s.bank.has(f.timestamp)
        )
          f.close();
        else {
          s.bank.set(f.timestamp, f);
          stats.sceneReleaseResident++;
        }
      }
      if (attempt.waiting && !queued && !attempt.reserved) {
        attempt.waiting.target?.close();
        discardRemainder(attempt.waiting);
      }
      if (
        s.next &&
        (s.invalid ||
          attempt.invalid ||
          stage !== s ||
          (s.next !== attempt.reserved &&
            (signal.aborted || s.next === queued)))
      )
        discardNext(s);
      if (tail) {
        discardRemainder(tail);
      }
      for (const f of frames ?? []) f?.close();
      if (!previous && s.video && s !== stage) disposeTrack(s);
    }
  }

  // One bounded queue and one in-flight request. The compressed cursor and
  // MFTs live on the host. The audio clock selects the last due surface.
  function fill(s, p) {
    const size = s.planar ? 2 : 3;
    if (
      s.playing !== p ||
      p.done ||
      p.failed ||
      p.pending ||
      p.queue.size > size
    )
      return;
    const { order, packets } = s.members[0].index;
    const pts = order
      .slice(p.at, p.at + size)
      .map((i) => packets[i].pts)
      .filter((t) => t < p.end);
    if (!pts.length) {
      p.done = true;
      return;
    }
    p.pending = (async () => {
      const tracks = tracksFor(s.batch, pts);
      const frames =
        tracks &&
        (await textures.compose(
          tracks,
          s.scene,
          pts,
          p.controller.signal,
          p.id,
          s.planar ? s.members : undefined
        ));
      if (s.playing !== p) {
        for (const f of frames ?? []) f.close();
        return;
      }
      if (!frames) {
        p.failed = true;
        return;
      }
      for (const f of frames) p.queue.set(f.timestamp, f);
      p.at += frames.length;
    })()
      .catch(() => {
        p.failed = true;
      })
      .finally(() => {
        p.pending = null;
        fill(s, p);
      });
    return p.pending;
  }
  function stopPlanar(lane) {
    if (!planar || (lane && !planar.members.includes(lane))) return;
    const s = planar;
    planar = null;
    stopStream(s);
    // An outstanding stream write cannot satisfy a later exact still.
    for (const l of s.members) l.shown = null;
  }
  async function rollPlanar(members) {
    if (planar) return planar.playing?.ready ?? false;
    if (!textures.available() || members.length < 3) return false;
    const shown = members[0].shown;
    if (
      shown == null ||
      members.some(
        (l) =>
          !l.index?.selective ||
          l.shown !== shown ||
          l.index.width !== 3840 ||
          l.index.height !== 2160 ||
          !l.video ||
          l.c.span.from - l.c.at !== members[0].c.span.from - members[0].c.at
      )
    )
      return false;
    const s = (planar = {
      planar: true,
      members,
      shown,
      bank: new Map(),
      batch: members.map((l) => [l, l.c.lastWant]),
    });
    if (await cue(s)) return true;
    if (s === planar) {
      stopStream(s);
      planar = null;
    }
    return false;
  }
  async function cue(s = stage) {
    if (
      !s ||
      s.invalid ||
      s.shown == null ||
      (!s.planar && !same(s.scene, scenePlan(s.batch))) ||
      s.members.some(
        (l) =>
          l.busy ||
          l.failed ||
          l.c.row.reverse ||
          l.c.span.speed !== 1 ||
          l.c.span.clock ||
          !l.c.el.muted
      )
    )
      return false;
    if (s.playing) return s.playing.ready;
    discardTail(s);
    closeAll(s.bank);
    trim(s);
    const first = s.members[0].index;
    const p = (s.playing = {
      id: (sequence = (sequence % 0x7fffffff) + 1),
      controller: new AbortController(),
      queue: new Map(),
      at: displayPosition(first, s.shown) + 1,
      end: Math.min(...s.members.map((l) => Math.round(l.c.span.to * 1e6))),
      submitted: s.shown,
    });
    const deadline = setTimeout(() => p.controller.abort(), 420);
    p.ready = Promise.resolve(fill(s, p)).then(() => {
      clearTimeout(deadline);
      if (s.playing !== p || p.failed || !p.queue.size) return false;
      // Studio can abandon a play command before starting the audio clock.
      p.firstTick = setTimeout(() => {
        if (s.playing !== p) return;
        stopStream(s);
        if (s === planar) planar = null;
        for (const l of s.members) cuePlayer(l, l.c.lastWant);
      }, 1600);
      return true;
    });
    return p.ready;
  }
  // A composite stops at its first exclusive out point. Bring back only
  // the continuing players, still concealed behind it. Stagger the opens
  // across advancing ticks so they do not contend with one native batch.
  function prepareCut(s, p, time, nudge) {
    if (
      s.planar ||
      !warmPlayer ||
      time <= p.clock ||
      p.end - time > 300000 ||
      p.prepared
    )
      return;
    const first = s.members[0].c;
    const offset = first.span.from - first.at;
    p.warmed ??= new Map();
    for (const l of s.members) {
      const { c } = l;
      if (
        p.warmed.has(l) ||
        c.span.from - c.at !== offset ||
        c.span.speed !== 1 ||
        c.row.reverse ||
        c.span.to * 1e6 <= p.end + 2000
      )
        continue;
      const want = p.end / 1e6;
      if (warmPlayer(l, want)) {
        p.warmed.set(l, { want, nudge });
        stats.scenePrewarmed++;
        return;
      }
    }
    p.prepared = true;
  }
  function tick(choose, nudge, on) {
    const s = stage ?? planar;
    const p = s?.playing;
    if (
      !p ||
      p.failed ||
      s.invalid ||
      (!s.planar && !same(s.scene, scenePlan(s.batch, on)))
    )
      return;
    let time = null;
    const rolling = new Set();
    for (const l of s.members) {
      const want = choose(l.c);
      if (want == null) return;
      const next = Math.round((want + nudge) * 1e6);
      if (time != null && next !== time) return;
      time = next;
      l.c.lastWant = want;
      rolling.add(l.c);
    }
    if (
      time < p.submitted - 50000 ||
      time >= p.end ||
      time - p.submitted > 350000
    )
      return;
    clearTimeout(p.firstTick);
    if (p.writing) return rolling;
    // Refresh jitter can make two adjacent timestamps eligible at once.
    // Honour the first if the second has only just become due at 1x.
    const [one, two] = p.queue.keys();
    const period = two - one;
    const steady =
      period >= 16000 &&
      period <= 42000 &&
      Math.abs(period - (one - p.submitted)) <= 2 &&
      Math.abs(time - p.clock - period) <= Math.min(6000, period / 5) &&
      time >= two &&
      time - two <= Math.min(4500, period / 6);
    prepareCut(s, p, time, nudge);
    p.clock = time;
    let frame;
    for (const [pts, f] of p.queue) {
      if (pts > (steady ? one : time)) break;
      p.queue.delete(pts);
      if (frame) {
        frame.close();
        stats.sceneDropped++;
      }
      frame = f;
    }
    fill(s, p);
    if (!frame) {
      if (!p.done && !p.queue.size && time - p.submitted >= 33333)
        stats.sceneHeld++;
      return rolling;
    }
    p.writing = true;
    p.submitted = frame.timestamp;
    if (s.planar) {
      Promise.allSettled(
        s.members.map((l, i) => l.writer.write(frame.frames[i]))
      ).then((results) => {
        if (results.some((r) => r.status !== "fulfilled")) p.failed = true;
        frame.close();
        p.writing = false;
      });
      return rolling;
    }
    if (!p.callback) {
      const observe = (_, meta) => {
        if (s.playing !== p) return;
        const ts = Math.round(meta.mediaTime * 1e6);
        if (Math.abs(ts - p.submitted) <= 2) {
          p.callback = null;
          s.shown = p.submitted;
        } else p.callback = s.video.requestVideoFrameCallback(observe);
      };
      p.callback = s.video.requestVideoFrameCallback(observe);
    }
    s.writer
      .write(frame)
      .catch(() => {
        p.failed = true;
      })
      .finally(() => {
        frame.close();
        p.writing = false;
      });
    return rolling;
  }
  return {
    seek,
    reverse,
    reserveRelease,
    cue,
    tick,
    detach,
    quiet,
    invalidate,
    stats,
    stopPlanar,
    rollPlanar,
    get planar() {
      return planar;
    },
    get active() {
      return stage;
    },
  };
}
