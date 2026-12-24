import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as turn } from "node:timers/promises";
import { stagePreview } from "./hevc-preview-stage.mjs";
import { motionClock } from "./hevc-preview-motion.mjs";

const pts = (i) => Math.round((i * 1e6) / 30);
const packetFor = (index, t) =>
  index.order.findLast((i) => index.packets[i].pts <= t) ?? -1;

// Exercise the real scene compiler and scheduler without a browser or GPU.
function cut(t) {
  const body = {
    width: "3840px",
    height: "2160px",
    position: "relative",
    backgroundColor: "rgb(0, 0, 0)",
    backgroundImage: "none",
    padding: "0px",
    borderWidth: "0px",
    children: [],
    appendChild() {},
  };
  const doc = {
    body,
    defaultView: { getComputedStyle: (el) => el.style ?? el },
  };
  const old = globalThis.document;
  globalThis.document = doc;
  t.after(() => {
    if (old === undefined) delete globalThis.document;
    else globalThis.document = old;
  });
  const section = {
    localName: "section",
    parentElement: body,
    display: "contents",
    children: [],
  };
  body.children.push(section);
  return Array.from({ length: 6 }, (_, i) => {
    const el = {
      ownerDocument: doc,
      parentElement: section,
      getAnimations: () => [],
      hasAttribute: () => false,
      style: {
        width: body.width,
        height: body.height,
        position: "absolute",
        left: "0px",
        top: "0px",
        zIndex: String(i + 1),
        visibility: "visible",
        display: "block",
        objectFit: "cover",
        objectPosition: "50% 50%",
        backgroundColor: "rgba(0, 0, 0, 0)",
        backgroundImage: "none",
        margin: "0px",
        padding: "0px",
        borderWidth: "0px",
        borderRadius: "0px",
        outlineStyle: "none",
        boxShadow: "none",
        clip: "auto",
        clipPath: "none",
        maskImage: "none",
        filter: "none",
        backdropFilter: "none",
        opacity: "1",
        translate: "none",
        rotate: "none",
        scale: "none",
        transform: "none",
        offsetPath: "none",
        zoom: "1",
        imageRendering: "auto",
        mixBlendMode: "normal",
      },
    };
    section.children.push(el);
    const order = Array.from({ length: 20 }, (_, j) => j);
    return {
      c: { el, kind: "video", seen: true, shown: true },
      parked: true,
      path: new URL("http://localhost/?of=/" + i + ".mov"),
      index: {
        identity: String(i),
        selective: true,
        width: 3840,
        height: 2160,
        rotation: 90,
        order,
        packets: order.map((j) => ({
          pts: pts(j),
          seek: j ? [0, j] : [0],
          size: 16,
          offset: j * 16,
        })),
      },
    };
  });
}

// Keep the live clock between samples. The test chooses every exact
// request explicitly and never synthesizes a predicted pointer event.
function returningCut(t) {
  const members = cut(t);
  const verified = [],
    decoded = [],
    writes = [],
    frames = [];
  let check;
  function picture(timestamp) {
    const f = {
      timestamp,
      closed: false,
      clone() {
        assert.ok(!this.closed);
        return picture(timestamp);
      },
      close() {
        assert.ok(!this.closed);
        this.closed = true;
      },
    };
    frames.push(f);
    return f;
  }
  const stage = stagePreview({
    pointerClock: { current() {} },
    packetFor,
    textures: {
      canCompose: () => true,
      async compose(_tracks, _scene, times) {
        decoded.push(times[0]);
        return times.map(picture);
      },
    },
    openTrack(s) {
      s.video = { style: { setProperty() {} }, setAttribute() {} };
      s.loaded = Promise.resolve();
    },
    activate() {},
    deactivate() {},
    disposeTrack() {},
    verify(l, packet) {
      verified.push([l, packet.pts]);
      if (l === members.at(-1)) return check?.promise;
    },
    async present(s, f) {
      assert.ok(!f.closed);
      writes.push(f.timestamp);
      s.shown = f.timestamp;
      f.close();
      return true;
    },
  });
  const seek = (n, moving = true) =>
    stage.seek(
      members.map((l) => [l, pts(n) / 1e6]),
      0,
      moving && (() => true),
      new AbortController().signal,
      () => true
    );
  t.after(() => {
    stage.detach();
    assert.ok(frames.every((f) => f.closed));
  });
  return {
    members,
    stage,
    seek,
    verified,
    decoded,
    writes,
    frames,
    delay: () => (check = Promise.withResolvers()),
  };
}

test("returning to a resident picture waits for every original and drops the rest on release", async (t) => {
  const { stage, seek, decoded, verified, writes, delay, members } =
    returningCut(t);
  for (const i of [1, 10, 18]) assert.ok(await seek(i));
  const gate = delay();
  const pending = seek(1, false);
  await turn();
  assert.deepEqual(
    verified,
    members.map((l) => [l, pts(1)])
  );
  assert.deepEqual(writes, [1, 10, 18].map(pts));
  gate.resolve();
  assert.ok(await pending);
  assert.deepEqual(decoded, [1, 10, 18].map(pts));
  assert.deepEqual(writes, [1, 10, 18, 1].map(pts));
  assert.equal(stage.stats.sceneHistory, 1);
  assert.equal(stage.active.history.size, 0);
});

for (const edit of ["media", "effect", "invalidate"]) {
  test(
    "a " +
      edit +
      " change invalidates resident composites even at the same PTS",
    async (t) => {
      const { members, stage, seek, decoded, verified } = returningCut(t);
      for (const i of [1, 10, 18]) assert.ok(await seek(i));
      if (edit === "media") members[2].index.identity = "replacement";
      if (edit === "effect") members[2].c.el.style.opacity = "0.65";
      if (edit === "invalidate") stage.invalidate(members[2]);
      assert.ok(await seek(1, false));
      assert.deepEqual(decoded, [1, 10, 18, 1].map(pts));
      assert.equal(stage.stats.sceneHistory, 0);
      assert.equal(verified.length, 0);
    }
  );
}

test("an invalidated verification cannot offer its history to the sink", async (t) => {
  const { members, stage, seek, writes, delay } = returningCut(t);
  assert.ok(await seek(1));
  assert.ok(await seek(11));
  const gate = delay();
  const waiting = seek(1);
  await turn();
  stage.invalidate(members.at(-1));
  gate.resolve();
  assert.equal(await waiting, false);
  assert.deepEqual(writes, [1, 11].map(pts));
  assert.equal(stage.active.history.size, 0);
  assert.equal(stage.active.bank.size, 0);
});

test("history eviction and detach close each retained lease exactly once", async (t) => {
  const { members, stage, seek, frames } = returningCut(t);
  for (const { index } of members) {
    for (let n = 20; n < 120; n++) {
      index.order.push(n);
      index.packets.push({
        pts: pts(n),
        seek: [0, n],
        size: 16,
        offset: n * 16,
      });
    }
  }
  for (let i = 1; i < 111; i += 9) {
    assert.ok(await seek(i));
    assert.ok(frames.filter((f) => !f.closed).length <= 7);
  }
  assert.equal(stage.active.history.size, 7);
  stage.detach();
  assert.ok(frames.every((f) => f.closed));
});

async function delivery(t, { lastCheck, sparse = false, run = 0, onPartWrite } = {}) {
  const members = cut(t);
  for (const { c } of members) {
    c.span = { from: 0 };
    c.at = 0;
  }
  if (sparse) {
    // Packet 11 is a legal seek on its own but exceeds the extra input
    // budget of the burst at packet 10. The first reference skips over it.
    for (const lane of members)
      lane.index.packets[11].seek = Array.from({ length: 12 }, (_, i) => i);
  }
  const submitted = [],
    writes = [],
    verified = [];
  const delayed = Promise.withResolvers();
  let tail, hint;
  const stage = stagePreview({
    pointerClock: run ? { current: () => hint } : undefined,
    packetFor,
    textures: {
      canCompose: () => !tail || tail.done || tail.signal.aborted,
      async compose(tracks, scene, times, signal, stream, lanes, onTarget) {
        const frames = times.map((timestamp) => ({
          timestamp,
          closes: 0,
          close() {
            this.closes++;
          },
        }));
        submitted.push(frames);
        if (submitted.length !== 2 || !onTarget) return [...frames];
        // The target has moved to the writer. The rest may race an abort.
        tail = {
          signal,
          finish() {
            if (this.done) return;
            this.done = true;
            delayed.resolve([undefined, ...frames.slice(1)]);
          },
        };
        onTarget(frames[0]);
        return delayed.promise;
      },
    },
    openTrack(s) {
      s.video = { style: { setProperty() {} }, setAttribute() {} };
      s.loaded = Promise.resolve();
    },
    activate() {},
    deactivate() {},
    disposeTrack() {},
    verify(lane, packet) {
      verified.push([lane, packet.pts]);
      if (lane === members.at(-1)) return lastCheck;
    },
    async present(s, frame) {
      writes.push(frame);
      if (onPartWrite && writes.length === 2) onPartWrite(stage, tail, frame);
      s.shown = frame.timestamp;
      frame.close();
      return true;
    },
  });
  function seek(
    stamp,
    { signal = new AbortController().signal, allow = () => true } = {}
  ) {
    return stage.seek(
      members.map((l) => [l, stamp / 1e6]),
      0,
      allow,
      signal,
      () => true
    );
  }
  assert.equal(await seek(pts(1)), true);
  if (run) hint = { age: 0, step: 1 / 30, time: pts(2) / 1e6, run, steady: true };
  assert.equal(await Promise.race([seek(pts(sparse ? 10 : 2)), turn()]), true);
  const [target, ...refs] = submitted[1];
  assert.ok(
    refs.length >= 3 && refs.every((f) => f.timestamp > target.timestamp)
  );
  assert.equal(writes.at(-1), target);
  assert.equal(target.closes, 1);
  assert.ok(refs.every((f) => !f.closes));
  if (tail) {
    assert.equal(stage.active.bank.size, 0);
    assert.equal(tail.signal.aborted, !!onPartWrite);
  }
  t.after(async () => {
    stage.detach();
    tail?.finish();
    await turn();
    for (const f of submitted.flat())
      assert.equal(f.closes, 1, "frame " + f.timestamp);
  });
  return { stage, seek, members, writes, verified, submitted, refs, tail };
}

test("a turn during the PART write cancels only the unfinished predictions", async t => {
  const { stage, tail, refs } = await delivery(t, {
    onPartWrite(stage, tail, target) {
      stage.reverse(pts(1) / 1e6, -1);
      assert.equal(tail.signal.aborted, true);
      assert.equal(target.closes, 0);
    },
  });
  assert.equal(stage.active.shown, pts(2));
  assert.equal(stage.stats.sceneDirectionCancels, 1);
  assert.ok(!stage.active.tail);
  tail.finish();
  await turn();
  assert.ok(refs.every(f => f.closes === 1));
});

test("a short steady run through a turn keeps one GPU fence", async (t) => {
  const { stage, tail, refs } = await delivery(t, { run: 11 });
  assert.equal(tail, undefined);
  assert.equal(stage.stats.sceneEarlyTargets, 0);
  assert.equal(stage.active.bank.size, refs.length);
});

test("a steady forward gesture displays its exact picture before the predicted tail", async (t) => {
  const { stage, tail, refs } = await delivery(t, { run: 12 });
  assert.equal(stage.active.shown, pts(2));
  assert.equal(stage.stats.sceneEarlyTargets, 1);
  tail.finish();
  await turn();
  assert.equal(stage.active.bank.size, refs.length);
  assert.equal(stage.active.shown, pts(2));
});

test("returning to A rewrites it after B was submitted but its display acknowledgement was cancelled", async (t) => {
  const members = cut(t);
  const writes = [];
  const submitted = Promise.withResolvers();
  const a = pts(1),
    b = pts(2);
  const stage = stagePreview({
    packetFor,
    textures: {
      canCompose: () => true,
      async compose(_tracks, _scene, times) {
        return times.map((timestamp) => ({ timestamp, close() {} }));
      },
    },
    openTrack(s) {
      s.video = { style: { setProperty() {} }, setAttribute() {} };
      s.loaded = Promise.resolve();
    },
    activate() {},
    deactivate() {},
    disposeTrack() {},
    async present(s, frame) {
      try {
        writes.push(frame.timestamp);
        if (frame.timestamp === b) {
          // Cancelling rVFC cannot revoke a write already accepted by
          // the video track. Leave the last acknowledged timestamp alone.
          const visible = Promise.withResolvers();
          s.cancel = () => {
            s.cancel = null;
            visible.reject(Error("Presentation cancelled"));
          };
          submitted.resolve();
          await visible.promise;
        }
        s.shown = frame.timestamp;
        return true;
      } finally {
        frame.close();
      }
    },
  });
  t.after(() => stage.detach());
  const seek = (timestamp, signal = new AbortController().signal) =>
    stage.seek(
      members.map((l) => [l, timestamp / 1e6]),
      0,
      timestamp === b && (() => true),
      signal,
      () => !signal.aborted
    );
  assert.equal(await seek(a), true);
  const stop = new AbortController();
  const interrupted = seek(b, stop.signal);
  await submitted.promise;
  stop.abort();
  assert.equal(await interrupted, false);
  assert.equal(await seek(a), true);
  assert.deepEqual(writes, [a, b, a]);
  assert.equal(stage.active.shown, a);
});

test("the target presents before the tail and the next exact seek verifies all six originals", async (t) => {
  const { stage, seek, members, writes, verified, submitted, refs, tail } =
    await delivery(t);
  const next = refs[0];
  const request = seek(next.timestamp);
  await turn();
  assert.equal(writes.length, 2);
  assert.equal(submitted.length, 2);
  tail.finish();
  assert.equal(await request, true);
  assert.equal(writes.at(-1), next);
  assert.equal(next.closes, 1);
  assert.equal(submitted.length, 2);
  assert.deepEqual(
    verified,
    members.map((l) => [l, next.timestamp])
  );
  assert.equal(stage.active.bank.has(next.timestamp), false);
});

test("a moving seek can verify all six originals before its matching tail arrives", async (t) => {
  const sixth = Promise.withResolvers();
  const { stage, seek, members, writes, verified, submitted, refs, tail } =
    await delivery(t, { lastCheck: sixth.promise });
  const exact = refs[0];
  const request = seek(exact.timestamp);
  await turn();
  assert.deepEqual(
    verified.map(([lane, stamp]) => [members.indexOf(lane), stamp]),
    members.map((_, i) => [i, exact.timestamp])
  );
  sixth.resolve();
  await turn();
  assert.equal(tail.signal.aborted, false);
  assert.equal(writes.length, 2);
  assert.equal(stage.stats.scenePromoted, 0);
  tail.finish();
  assert.equal(await request, true);
  assert.equal(writes.at(-1), exact);
  assert.equal(stage.stats.scenePromoted, 1);
  assert.equal(verified.length, 6);
  assert.equal(submitted.length, 2);
});

test("release waits for a matching tail PTS and verifies all six originals before promotion", async (t) => {
  const sixth = Promise.withResolvers();
  const { stage, seek, members, writes, verified, submitted, refs, tail } =
    await delivery(t, { lastCheck: sixth.promise });
  // The cut has stopped. Neither earlier nor later references may appear.
  const exact = refs[1];
  const release = seek(exact.timestamp, { allow: false });
  await turn();
  assert.equal(verified.length, 6);
  assert.equal(tail.signal.aborted, false);
  assert.equal(writes.length, 2);
  assert.equal(submitted.length, 2);
  tail.finish();
  await turn();
  assert.equal(verified.length, 6);
  assert.equal(writes.length, 2);
  assert.equal(exact.closes, 0);
  sixth.resolve();
  assert.equal(await release, true);
  assert.equal(submitted.length, 2);
  assert.equal(writes.length, 3);
  assert.equal(writes.at(-1), exact);
  assert.deepEqual(
    verified,
    members.map((lane) => [lane, exact.timestamp])
  );
  assert.equal(stage.stats.scenePromoted, 1);
  assert.equal(stage.active.bank.size, 0);
  assert.ok(refs.every((frame) => frame.closes === 1));
});

test("a same-direction seek before every pending reference cancels the unusable tail", async (t) => {
  const { stage, seek, writes, verified, submitted, refs, tail } =
    await delivery(t, { sparse: true });
  const next = pts(11);
  assert.ok(stage.active.shown < next);
  assert.ok(refs.every((f) => f.timestamp > next));
  assert.equal(await Promise.race([seek(next), turn()]), true);
  assert.equal(tail.signal.aborted, true);
  assert.equal(submitted.length, 3);
  assert.equal(writes.at(-1), submitted[2][0]);
  assert.equal(writes.at(-1).timestamp, next);
  assert.equal(verified.length, 0);
  tail.finish();
  await turn();
  assert.equal(writes.length, 3);
  assert.ok(refs.every((f) => f.closes === 1));
  assert.ok([...stage.active.bank.values()].every((f) => !refs.includes(f)));
});

test("release outside a pending tail cancels it and requests only the final PTS", async (t) => {
  const { stage, seek, writes, verified, submitted, refs, tail } =
    await delivery(t);
  // Same direction as the tail, but none of its pictures is the requested one.
  const final = pts(18);
  assert.ok(refs.every((frame) => frame.timestamp < final));
  const release = seek(final, { allow: false });
  assert.equal(await Promise.race([release, turn()]), true);
  assert.equal(tail.signal.aborted, true);
  assert.equal(submitted.length, 3);
  assert.deepEqual(
    submitted[2].map((frame) => frame.timestamp),
    [final]
  );
  assert.equal(writes.at(-1), submitted[2][0]);
  assert.equal(verified.length, 0);
  assert.equal(stage.stats.scenePromoted, 0);
  tail.finish();
  await turn();
  assert.equal(writes.length, 3);
  assert.equal(stage.active.bank.size, 0);
  assert.ok(refs.every((frame) => frame.closes === 1));
});

for (const change of ["reverse", "detach", "invalidate"]) {
  test("late references cannot reach the writer after " + change, async (t) => {
    const { stage, seek, members, writes, submitted, refs, tail } =
      await delivery(t);
    if (change === "detach") assert.deepEqual(stage.detach(), members);
    if (change === "invalidate") assert.ok(stage.invalidate(members[4]));
    const next = change === "reverse" ? pts(1) : refs[0].timestamp;
    // A new cut may ask for the same timestamp before the old tail settles.
    assert.equal(await Promise.race([seek(next), turn()]), true);
    assert.ok(tail.signal.aborted);
    assert.equal(writes.at(-1), submitted[2][0]);
    assert.equal(writes.at(-1).timestamp, next);
    tail.finish();
    await turn();
    assert.equal(writes.length, 3);
    assert.ok(refs.every((f) => f.closes === 1 && !writes.includes(f)));
    assert.ok([...stage.active.bank.values()].every((f) => !refs.includes(f)));
  });
}

test("aborting a seek while waiting for its reference closes the returned tail", async (t) => {
  const { seek, writes, refs, tail } = await delivery(t);
  const controller = new AbortController();
  const request = seek(refs[0].timestamp, { signal: controller.signal });
  controller.abort();
  assert.ok(tail.signal.aborted);
  tail.finish();
  assert.equal(await request, false);
  assert.equal(writes.length, 2);
  assert.ok(refs.every((f) => f.closes === 1));
});

// Keep the decoder and the writer independently blocked. An input arrives
// while composing the current target. Its successor must be submitted before
// the writer acknowledges the current target, without a refresh callback.
async function queuedDelivery(t, lastCheck, holdDirect = false, signal) {
  const members = cut(t);
  for (const lane of members)
    Object.assign(lane.c, { at: 0, span: { from: 0 } });
  const submitted = [],
    writes = [],
    verified = [];
  const display = Promise.withResolvers();
  let live, refuseNext = false;
  const point = (stamp, turning = false) => {
    live = { time: stamp / 1e6, steady: !turning, step: 0.05, age: 1, turning };
  };
  const stage = stagePreview({
    packetFor,
    pointerClock: { current: () => live },
    textures: {
      canCompose: () =>
        submitted.every((batch) => batch.done || batch.signal.aborted),
      compose(tracks, scene, times, signal, stream, lanes, onTarget) {
        const ready = Promise.withResolvers();
        const frames = times.map((timestamp) => ({
          timestamp,
          closes: 0,
          close() {
            this.closes++;
          },
        }));
        const batch = {
          signal,
          frames,
          refuse() {
            this.done = true;
            for (const f of this.frames) f.close();
            ready.resolve([]);
          },
          part() {
            assert.ok(!this.sent && !this.done);
            this.sent = true;
            onTarget(frames[0]);
          },
          finish() {
            if (this.done) return;
            this.done = true;
            ready.resolve(
              this.sent ? [undefined, ...frames.slice(1)] : [...frames]
            );
          },
          fail(error) {
            this.done = true;
            // The receiver still owns pictures it has not transferred.
            for (const frame of frames.slice(this.sent ? 1 : 0)) frame.close();
            if (error) ready.reject(error);
            else ready.resolve(null);
          },
        };
        submitted.push(batch);
        if (refuseNext) {
          refuseNext = false;
          batch.refuse();
          return ready.promise;
        }
        if (
          submitted.length !== 2 &&
          submitted.length !== 3 &&
          !(holdDirect && submitted.length === 4)
        )
          batch.finish();
        return ready.promise;
      },
    },
    openTrack(s) {
      s.video = { style: { setProperty() {} }, setAttribute() {} };
      s.loaded = Promise.resolve();
    },
    activate() {},
    deactivate() {},
    disposeTrack() {},
    verify(lane, packet) {
      verified.push([lane, packet.pts]);
      if (lane === members.at(-1)) return lastCheck;
    },
    async present(s, frame) {
      writes.push(frame);
      if (writes.length === 2) await display.promise;
      s.shown = frame.timestamp;
      frame.close();
      return true;
    },
  });
  function seek(
    stamp,
    signal = new AbortController().signal,
    allow = () => true
  ) {
    return stage.seek(
      members.map((l) => [l, stamp / 1e6]),
      0,
      allow,
      signal,
      () => true
    );
  }
  t.after(async () => {
    display.resolve();
    stage.detach();
    for (const batch of submitted) batch.finish();
    await turn();
    for (const { frames } of submitted)
      for (const frame of frames) {
        assert.equal(frame.closes, 1, "frame " + frame.timestamp);
        assert.ok(writes.filter((f) => f === frame).length <= 1);
      }
  });
  assert.equal(await seek(pts(1)), true);
  point(pts(3));
  const current = seek(pts(3), signal);
  await turn();
  assert.equal(submitted.length, 2);
  assert.equal(writes.length, 1);
  point(pts(11));
  submitted[1].finish();
  await turn();
  assert.equal(writes.at(-1), submitted[1].frames[0]);
  assert.equal(writes.at(-1).closes, 0);
  assert.equal(stage.active.shown, pts(1));
  assert.equal(submitted.length, 3);
  const queued = submitted[2];
  assert.equal(queued.frames[0].timestamp, pts(11));
  assert.equal(stage.stats.sceneQueued, 1);
  return {
    stage,
    members,
    current,
    display,
    point,
    refuseNext() { refuseNext = true; },
    seek,
    queued,
    submitted,
    writes,
    verified,
  };
}

test("a saturated queue retries just the requested nonzero slot after all six checks", async (t) => {
  const {
    stage,
    display,
    current,
    queued,
    point,
    seek,
    verified,
    submitted,
    writes,
  } = await queuedDelivery(t);
  display.resolve();
  assert.equal(await current, true);
  const goal = queued.frames[1].timestamp;
  point(goal);
  queued.refuse();
  assert.equal(await seek(goal), true);
  assert.equal(verified.length, 6);
  assert.deepEqual(
    submitted[3].frames.map((f) => f.timestamp),
    [goal]
  );
  assert.equal(writes.at(-1).timestamp, goal);
  assert.equal(stage.stats.scenePressureRetries, 1);
  assert.equal(stage.active.bank.size, 0);
});

for (const slot of [0, 1])
  test(
    "overlapping a display consumes verified queue slot " +
      slot +
      " exactly once",
    async (t) => {
      const {
        stage,
        members,
        current,
        display,
        point,
        seek,
        queued,
        submitted,
        writes,
        verified,
      } = await queuedDelivery(t);
      display.resolve();
      assert.equal(await current, true);
      const target = queued.frames[slot];
      point(target.timestamp);
      const next = seek(target.timestamp);
      await turn();
      assert.deepEqual(
        verified,
        members.map((l) => [l, target.timestamp])
      );
      assert.equal(queued.signal.aborted, false);
      assert.ok(!writes.includes(target));
      queued.finish();
      assert.equal(await next, true);
      assert.equal(writes.at(-1), target);
      assert.equal(stage.active.shown, target.timestamp);
      assert.equal(stage.active.bank.has(target.timestamp), false);
      assert.equal(stage.stats.sceneOverlap, 1);
      assert.equal(submitted.length, 3);
    }
  );

const releaseTargets = (members, stamp) =>
  new Map(members.map((l) => [l.c, stamp / 1e6]));

for (const source of ["writer", "successor"]) {
  test(
    "release during presentation retains only the matching " +
      source +
      " output",
    async (t) => {
      const stop = new AbortController();
      const {
        stage,
        members,
        current,
        display,
        seek,
        queued,
        submitted,
        writes,
        verified,
      } = await queuedDelivery(t, undefined, false, stop.signal);
      const frame =
        source === "writer" ? submitted[1].frames[1] : queued.frames[0];
      stage.reserveRelease(releaseTargets(members, frame.timestamp), 0);
      stop.abort();
      display.resolve();
      assert.equal(await current, false);
      assert.equal(queued.signal.aborted, source === "writer");
      queued.finish();
      assert.ok(await seek(frame.timestamp, undefined, false));
      assert.equal(writes.at(-1), frame);
      assert.equal(submitted.length, 3);
      assert.deepEqual(
        verified,
        members.map((l) => [l, frame.timestamp])
      );
    }
  );
}

test("a gesture starting from six parked sinks uses the visible clock until the frame changes", async (t) => {
  const members = cut(t);
  for (const lane of members) {
    lane.shown = pts(14);
    lane.visible = true;
    lane.c.el.currentTime = 0;
  }
  const requests = [];
  const stage = stagePreview({
    packetFor,
    textures: {
      canCompose: () => true,
      compose(tracks, scene, times) {
        requests.push(times);
        return false;
      },
    },
  });
  const seek = (n) =>
    stage.seek(
      members.map((l) => [l, pts(n) / 1e6]),
      0,
      () => true,
      new AbortController().signal,
      () => true
    );
  assert.equal(await seek(14), false);
  assert.deepEqual(requests, []);
  assert.equal(await seek(13), false);
  assert.deepEqual(requests[0], [13, 12, 11, 10, 9].map(pts));
  members[5].shown = pts(12);
  assert.equal(await seek(14), false);
  assert.equal(requests[1][0], pts(14));
});

test("first composite opens a hidden sink during decode without reserving a camera on abort", async (t) => {
  const members = cut(t);
  const stop = new AbortController();
  const deferred = Promise.withResolvers();
  let opened = 0,
    disposed = 0,
    closed = 0;
  const stage = stagePreview({
    packetFor,
    textures: {
      canCompose: () => true,
      compose: () => deferred.promise,
    },
    openTrack(s, owner, reserve) {
      assert.equal(owner, members[0]);
      assert.equal(reserve, false);
      s.video = { style: {}, setAttribute() {} };
      s.loaded = new Promise(() => {});
      opened++;
    },
    disposeTrack(s) {
      assert.match(s.video.style.cssText, /visibility:hidden/);
      disposed++;
    },
    present: assert.fail,
    activate: assert.fail,
  });
  const pending = stage.seek(
    members.map((l) => [l, pts(2) / 1e6]),
    0,
    () => true,
    stop.signal,
    () => true
  );
  assert.equal(opened, 1);
  stop.abort();
  assert.equal(await pending, false);
  deferred.resolve([
    {
      timestamp: pts(2),
      close() {
        closed++;
      },
    },
  ]);
  await turn();
  assert.equal(closed, 1);
  assert.equal(disposed, 1);
  assert.ok(!stage.active);
});

for (const outcome of ["adopt", "invalidate", "other"]) {
  test(
    "the owner of a directly submitted burst can yield to a release: " +
      outcome,
    async (t) => {
      const {
        stage,
        members,
        current,
        display,
        point,
        queued,
        seek,
        submitted,
        writes,
        verified,
      } = await queuedDelivery(t, undefined, true);
      display.resolve();
      assert.ok(await current);
      // Finish the queued group, then block a fresh non-queued submission.
      queued.finish();
      assert.ok(await seek(queued.frames[0].timestamp, undefined, false));
      point(pts(4));
      const stop = new AbortController();
      const old = seek(pts(4), stop.signal);
      await turn();
      const direct = submitted[3];
      assert.ok(direct && !direct.done);
      const goal = direct.frames[1].timestamp;
      stage.reserveRelease(releaseTargets(members, goal), 0);
      stop.abort();
      assert.equal(await Promise.race([old, turn()]), false);
      assert.equal(direct.signal.aborted, false);
      if (outcome === "invalidate") stage.invalidate(members[2]);
      const target = outcome === "other" ? pts(16) : goal;
      const releasing = seek(target, undefined, false);
      await turn();
      assert.equal(direct.signal.aborted, outcome !== "adopt");
      direct.finish();
      assert.ok(await releasing);
      assert.equal(writes.at(-1).timestamp, target);
      assert.equal(submitted.length, outcome === "adopt" ? 4 : 5);
      if (outcome === "adopt") {
        assert.equal(writes.at(-1), direct.frames[1]);
        assert.deepEqual(
          verified.slice(-6),
          members.map((l) => [l, target])
        );
      }
    }
  );
}

for (const slot of [0, 1]) {
  test(
    "release takes over an in-flight queue and verifies slot " + slot,
    async (t) => {
      const {
        stage,
        members,
        current,
        display,
        seek,
        queued,
        verified,
        submitted,
        writes,
      } = await queuedDelivery(t);
      display.resolve();
      assert.ok(await current);
      const stop = new AbortController();
      const old = seek(queued.frames[2].timestamp, stop.signal);
      await turn();
      const target = queued.frames[slot];
      stage.reserveRelease(releaseTargets(members, target.timestamp), 0);
      stop.abort();
      assert.equal(await Promise.race([old, turn()]), false);
      assert.equal(queued.signal.aborted, false);
      const final = seek(target.timestamp, undefined, false);
      await turn();
      assert.deepEqual(
        verified.slice(-6),
        members.map((l) => [l, target.timestamp])
      );
      queued.part();
      await turn();
      if (slot !== 0) assert.ok(!writes.includes(queued.frames[0]));
      queued.finish();
      assert.ok(await final);
      assert.equal(writes.at(-1), target);
      assert.equal(submitted.length, 3);
      assert.equal(stage.stats.sceneReleaseDelivered, 1);
    }
  );
}

for (const variant of [
  "another camera",
  "effect",
  "source",
  "cut",
  "different target",
]) {
  test("an in-flight release refuses a changed " + variant, async (t) => {
    const { stage, members, current, display, seek, queued } =
      await queuedDelivery(t);
    display.resolve();
    assert.ok(await current);
    const stop = new AbortController();
    const old = seek(queued.frames[0].timestamp, stop.signal);
    await turn();
    const targets = releaseTargets(members, queued.frames[1].timestamp);
    if (variant === "another camera") targets.set(members[4].c, 0);
    if (variant === "effect") members[4].c.el.style.opacity = "0.5";
    if (variant === "source") members[4].index.identity = "another";
    if (variant === "cut") stage.invalidate(members[1]);
    if (variant === "different target")
      for (const key of targets.keys()) targets.set(key, 0);
    stage.reserveRelease(targets, 0);
    stop.abort();
    assert.equal(await old, false);
    assert.equal(queued.signal.aborted, true);
    assert.equal(stage.stats.sceneReleaseAdopted, 0);
    assert.equal(stage.active.next, null);
  });
}

test("releasing the pointer consumes only the exact verified queued frame", async (t) => {
  const { stage, members, current, display, seek, queued, writes, verified } =
    await queuedDelivery(t);
  display.resolve();
  assert.equal(await current, true);
  const target = queued.frames[1];
  const next = seek(target.timestamp, undefined, null);
  queued.finish();
  assert.equal(await next, true);
  assert.deepEqual(
    verified,
    members.map((lane) => [lane, target.timestamp])
  );
  assert.equal(writes.at(-1), target);
  assert.equal(stage.active.shown, target.timestamp);
  assert.equal(stage.active.bank.size, 0);
  assert.equal(stage.stats.sceneOverlap, 1);
  assert.ok(queued.frames.every((f) => f.closes === 1));
});

test("a release saves one exact resident frame while cancelling unrelated work", async (t) => {
  const { stage, members, current, display, seek, queued, writes, verified } =
    await queuedDelivery(t);
  display.resolve();
  assert.ok(await current);
  const saved = {
    timestamp: pts(19),
    closes: 0,
    close() {
      this.closes++;
    },
  };
  stage.active.history = new Map([[saved.timestamp, saved]]);
  const stop = new AbortController();
  const old = seek(queued.frames[0].timestamp, stop.signal);
  await turn();
  stage.reserveRelease(releaseTargets(members, saved.timestamp), 0);
  stop.abort();
  assert.equal(await old, false);
  assert.equal(queued.signal.aborted, true);
  assert.equal(await seek(saved.timestamp, undefined, false), true);
  assert.equal(writes.at(-1), saved);
  assert.deepEqual(
    verified.slice(-6),
    members.map((l) => [l, saved.timestamp])
  );
  assert.equal(saved.closes, 1);
  assert.equal(stage.stats.sceneReleaseResident, 1);
});

test("a queued PART waits for all six checks but not the remaining pictures", async (t) => {
  const check = Promise.withResolvers();
  const { stage, current, display, seek, queued, writes, verified } =
    await queuedDelivery(t, check.promise);
  const [target, ...refs] = queued.frames;
  queued.part();
  display.resolve();
  assert.ok(await current);
  const hit = seek(target.timestamp);
  await turn();
  assert.equal(verified.length, 6);
  assert.ok(!writes.includes(target));
  assert.equal(target.closes, 0);
  check.resolve();
  assert.equal(await Promise.race([hit, turn()]), true);
  assert.equal(writes.at(-1), target);
  assert.equal(stage.stats.sceneQueuedSlot0, 1);
  assert.equal(stage.stats.sceneQueuedEarlyTargets, 1);
  assert.ok(refs.every((f) => !f.closes));
  queued.finish();
  await turn();
  assert.equal(stage.stats.sceneQueuedEarlyComplete, 1);
  for (const f of refs) assert.equal(stage.active.bank.get(f.timestamp), f);
});

test("a nonzero queue hit waits for the batch and restores the early frame", async (t) => {
  const { stage, current, display, point, seek, queued, writes } =
    await queuedDelivery(t);
  display.resolve();
  assert.ok(await current);
  const [first, second] = queued.frames;
  point(second.timestamp);
  const hit = seek(second.timestamp);
  queued.part();
  await turn();
  assert.ok(!writes.includes(first) && !writes.includes(second));
  queued.finish();
  assert.ok(await hit);
  assert.equal(writes.at(-1), second);
  assert.equal(stage.stats.sceneQueuedOther, 1);
  assert.equal(stage.stats.sceneQueuedEarlyTargets, 0);
  assert.equal(stage.active.bank.get(first.timestamp), first);
});

test("an exact release can publish PART and cancel the unneeded tail", async (t) => {
  const { stage, current, display, seek, queued, writes } =
    await queuedDelivery(t);
  display.resolve();
  assert.ok(await current);
  const [first] = queued.frames;
  const hit = seek(first.timestamp, undefined, false);
  queued.part();
  assert.equal(await Promise.race([hit, turn()]), true);
  assert.equal(writes.at(-1), first);
  assert.ok(queued.signal.aborted);
  queued.finish();
  await turn();
  assert.equal(stage.active.bank.size, 0);
  assert.ok(queued.frames.every((f) => f.closes === 1));
});

test("failed source verification closes the pending PART and any late frames", async (t) => {
  const check = Promise.withResolvers();
  const { current, display, seek, queued, writes } = await queuedDelivery(
    t,
    check.promise
  );
  display.resolve();
  assert.ok(await current);
  queued.part();
  const hit = seek(queued.frames[0].timestamp);
  check.reject(new Error("source changed"));
  assert.equal(await hit, false);
  assert.ok(queued.signal.aborted);
  assert.equal(queued.frames[0].closes, 1);
  queued.finish();
  await turn();
  assert.ok(queued.frames.every((f) => f.closes === 1 && !writes.includes(f)));
});

test("a timed out queue cannot publish a PART that was never claimed", async (t) => {
  const { current, display, seek, queued, writes } = await queuedDelivery(t);
  queued.part();
  queued.fail();
  display.resolve();
  assert.ok(await current);
  assert.equal(await seek(queued.frames[0].timestamp), false);
  assert.ok(queued.frames.every((f) => f.closes === 1 && !writes.includes(f)));
});

test("a failed tail cannot revoke the earlier presentation lease", async (t) => {
  const { stage, current, display, seek, queued, writes } =
    await queuedDelivery(t);
  display.resolve();
  assert.ok(await current);
  const [target] = queued.frames;
  const hit = seek(target.timestamp);
  queued.part();
  assert.equal(await Promise.race([hit, turn()]), true);
  queued.fail(new Error("receiver closed"));
  await turn();
  assert.equal(writes.at(-1), target);
  assert.equal(stage.active.tail, null);
  assert.equal(stage.active.bank.size, 0);
  assert.equal(stage.stats.sceneQueuedEarlyComplete, 0);
  assert.ok(queued.frames.every((f) => f.closes === 1));
});

test("invalidating the cut during presentation cancels its queued successor", async (t) => {
  const { stage, members, current, display, queued, writes } =
    await queuedDelivery(t);
  queued.part();
  assert.ok(stage.invalidate(members[2]));
  assert.ok(queued.signal.aborted);
  assert.equal(queued.frames[0].closes, 1);
  display.resolve();
  assert.equal(await current, false);
  queued.finish();
  await turn();
  assert.equal(writes.length, 2);
  assert.ok(queued.frames.every((f) => f.closes === 1));
  assert.equal(stage.active.bank.size, 0);
});

test("an aborted queue hit releases all frames that arrive after verification", async (t) => {
  const { current, display, seek, queued, verified, writes } =
    await queuedDelivery(t);
  display.resolve();
  assert.equal(await current, true);
  const controller = new AbortController();
  const next = seek(queued.frames[0].timestamp, controller.signal);
  await turn();
  assert.equal(verified.length, 6);
  controller.abort();
  assert.ok(queued.signal.aborted);
  // A transfer that crossed the cancellation still owns a separate frame.
  queued.part();
  queued.finish();
  assert.equal(await next, false);
  assert.ok(queued.frames.every((f) => f.closes === 1 && !writes.includes(f)));
});

test("a different request supersedes a pending queue even if its pictures arrive late", async (t) => {
  const {
    stage,
    current,
    display,
    point,
    seek,
    queued,
    writes,
    submitted,
    verified,
  } = await queuedDelivery(t);
  display.resolve();
  assert.equal(await current, true);
  point(pts(1));
  assert.equal(await Promise.race([seek(pts(1)), turn()]), true);
  assert.ok(queued.signal.aborted);
  assert.equal(verified.length, 0);
  assert.equal(writes.at(-1), submitted[3].frames[0]);
  assert.equal(stage.active.shown, pts(1));
  queued.finish();
  await turn();
  assert.equal(stage.stats.sceneOverlap, 0);
  assert.ok(queued.frames.every((f) => f.closes === 1 && !writes.includes(f)));
});

for (const cancel of [false, true]) {
  test(
    "a paced intermediate wait yields immediately on " +
      (cancel ? "preemption" : "target arrival"),
    async (t) => {
      const { stage, current, display, seek, queued, writes, point } =
        await queuedDelivery(t);
      display.resolve();
      assert.ok(await current);
      // Force a known pair of already crossed real pictures.
      const bank = stage.active.bank;
      for (const f of bank.values()) f.close();
      bank.clear();
      const pair = [5, 8].map((i) => ({
        timestamp: pts(i),
        closes: 0,
        close() {
          this.closes++;
        },
      }));
      for (const f of pair) bank.set(f.timestamp, f);
      const goal = queued.frames[0].timestamp;
      point(goal);
      const stop = new AbortController();
      const timer = {};
      t.mock.method(performance, "now", () => 10);
      const start = t.mock.method(globalThis, "setTimeout", () => timer);
      const clear = t.mock.method(globalThis, "clearTimeout", () => {});
      const old = seek(goal, stop.signal);
      await turn();
      assert.equal(start.mock.callCount(), 1);
      assert.ok(start.mock.calls[0].arguments[1] <= 18);
      assert.equal(writes.at(-1), pair[0]);
      if (cancel) stop.abort();
      else queued.finish();
      assert.equal(await Promise.race([old, turn()]), !cancel);
      assert.equal(clear.mock.calls[0].arguments[0], timer);
      assert.ok(!writes.includes(pair[1]));
      if (!cancel) assert.equal(writes.at(-1).timestamp, goal);
      stage.detach();
      for (const f of pair) assert.equal(f.closes, 1);
    }
  );
}

test("a live turn cancels an unclaimed queue before presentation completes", async (t) => {
  const { stage, current, display, queued } = await queuedDelivery(t);
  queued.part();
  stage.reverse(pts(11) / 1e6, -1);
  assert.equal(queued.signal.aborted, false, "pointer still covers the target");
  stage.reverse(pts(2) / 1e6, -1);
  assert.equal(queued.signal.aborted, true);
  assert.equal(stage.stats.sceneDirectionCancels, 1);
  assert.equal(stage.active.next, null);
  queued.finish();
  display.resolve();
  assert.ok(await current);
  assert.equal(stage.active.shown, pts(3));
});

test("a turn never revokes a queued picture claimed by an exact draw", async (t) => {
  const { stage, current, display, queued, seek } = await queuedDelivery(t);
  display.resolve();
  assert.ok(await current);
  const follow = stage.reverse(pts(11) / 1e6, -1);
  const next = seek(queued.frames[0].timestamp, undefined, false);
  await turn();
  assert.equal(follow(pts(2) / 1e6), false);
  stage.reverse(pts(2) / 1e6, -1);
  assert.equal(queued.signal.aborted, false);
  queued.finish();
  assert.ok(await next);
});

test("crossing an old queue on the second reverse input cancels it before the writer returns", async t => {
  const { stage, current, display, queued, point, submitted, seek } = await queuedDelivery(t);
  let now = 0;
  const clock = motionClock(() => now, stage.reverse);
  for (const n of [9, 12, 11]) {
    clock.sample(pts(n) / 1e6);
    now += 12;
  }
  assert.equal(queued.signal.aborted, false);
  clock.sample(pts(2) / 1e6);
  assert.equal(queued.signal.aborted, true);
  assert.equal(stage.stats.sceneDirectionCancels, 1);
  queued.finish();
  display.resolve();
  assert.ok(await current);
  point(pts(18), true);
  assert.ok(await seek(pts(18)));
  assert.deepEqual(submitted.at(-1).frames.map(f => f.timestamp), [pts(18)]);
  assert.equal(stage.stats.sceneTurnLimited, 1);
});

for (const edit of [false, true]) {
  test(
    "a newer motion can claim its pending exact slot, edit=" + edit,
    async (t) => {
      const {
        stage,
        members,
        current,
        display,
        queued,
        seek,
        verified,
        writes,
        submitted,
        point,
      } = await queuedDelivery(t);
      display.resolve();
      assert.ok(await current);
      const stop = new AbortController();
      const old = seek(queued.frames[0].timestamp, stop.signal);
      await turn();
      const goal = queued.frames[1];
      stage.reserveRelease(releaseTargets(members, goal.timestamp), 0, true);
      stop.abort();
      assert.equal(await old, false);
      assert.equal(queued.signal.aborted, false);
      assert.equal(stage.stats.sceneRetargeted, 1);
      assert.equal(stage.stats.sceneReleaseAdopted, 0);
      if (edit) members[1].c.el.style.opacity = "0.5";
      point(goal.timestamp);
      const newer = seek(goal.timestamp);
      await turn();
      assert.equal(queued.signal.aborted, edit);
      queued.finish();
      assert.ok(await newer);
      assert.equal(writes.at(-1).timestamp, goal.timestamp);
      assert.equal(stage.stats.sceneRetargetHits, edit ? 0 : 1);
      assert.equal(submitted.length, edit ? 4 : 3);
      if (!edit) {
        assert.equal(writes.at(-1), goal);
        assert.deepEqual(
          verified.slice(-6),
          members.map((l) => [l, goal.timestamp])
        );
      }
    }
  );
}

test("pool pressure drains speculative leases before resuming bounded predictions", async (t) => {
  const { stage, current, display, queued, seek, point, submitted } =
    await queuedDelivery(t);
  display.resolve();
  assert.ok(await current);
  point(pts(11));
  queued.refuse();
  assert.ok(await seek(pts(11)));
  assert.equal(stage.active.burstLimit, 4);
  for (const n of [5, 9]) {
    point(pts(n));
    assert.ok(await seek(pts(n)));
    assert.deepEqual(
      submitted.at(-1).frames.map((f) => f.timestamp),
      [pts(n)]
    );
    assert.equal(stage.active.bank.size, 0);
    assert.ok(!stage.active.next);
  }
  assert.equal(stage.stats.scenePressureLimited, 2);
  point(pts(12));
  assert.ok(await seek(pts(12)));
  assert.ok(submitted.at(-1).frames.length > 1);
  assert.ok(submitted.at(-1).frames.length <= 4);
  assert.equal(stage.active.burstLimit, 5);
});

test("repeated pressure extends the exact-only interval without blocking a release", async t => {
  const { stage, current, display, queued, point, seek, submitted, refuseNext } = await queuedDelivery(t);
  display.resolve();
  assert.ok(await current);
  queued.refuse();
  for (const n of [11, 5, 9]) {
    point(pts(n));
    assert.ok(await seek(pts(n)));
  }
  point(pts(12));
  refuseNext();
  assert.ok(await seek(pts(12)));
  assert.equal(stage.stats.scenePressureRetries, 2);
  assert.equal(stage.active.recovery, 4);
  for (const n of [15, 17, 4, 8]) {
    point(pts(n));
    assert.ok(await seek(pts(n), undefined, n === 8 ? false : () => true));
    assert.deepEqual(submitted.at(-1).frames.map(f => f.timestamp), [pts(n)]);
    assert.equal(stage.active.shown, pts(n));
  }
  assert.equal(stage.active.recovery, 0);
});

for (const claimed of [false, true])
  test(
    "a turn only retires unclaimed tail textures, claimed=" + claimed,
    async (t) => {
      const { stage, members, refs, seek, tail } = await delivery(t);
      for (const lane of members)
        Object.assign(lane.c, { at: 0, span: { from: 0 } });
      const waiting = claimed && seek(refs[0].timestamp);
      stage.reverse(pts(1) / 1e6, -1);
      assert.equal(tail.signal.aborted, !claimed);
      tail.finish();
      if (waiting) assert.ok(await waiting);
      await turn();
      assert.equal(stage.stats.sceneDirectionCancels, Number(!claimed));
      if (!claimed) assert.ok(refs.every((f) => f.closes === 1));
    }
  );
