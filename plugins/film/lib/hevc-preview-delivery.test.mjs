import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as turn } from "node:timers/promises";
import { stagePreview } from "./hevc-preview-stage.mjs";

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

async function delivery(t, { lastCheck, sparse = false } = {}) {
  const members = cut(t);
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
  let tail;
  const stage = stagePreview({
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
        if (submitted.length !== 2) return [...frames];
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
    disposeTrack() {},
    verify(lane, packet) {
      verified.push([lane, packet.pts]);
      if (lane === members.at(-1)) return lastCheck;
    },
    async present(s, frame) {
      writes.push(frame);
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
  assert.equal(await Promise.race([seek(pts(sparse ? 10 : 2)), turn()]), true);
  const [target, ...refs] = submitted[1];
  assert.ok(
    refs.length >= 3 && refs.every((f) => f.timestamp > target.timestamp)
  );
  assert.equal(writes.at(-1), target);
  assert.equal(target.closes, 1);
  assert.ok(refs.every((f) => !f.closes));
  assert.equal(stage.active.bank.size, 0);
  assert.equal(tail.signal.aborted, false);
  t.after(async () => {
    stage.detach();
    tail.finish();
    await turn();
    for (const f of submitted.flat())
      assert.equal(f.closes, 1, "frame " + f.timestamp);
  });
  return { stage, seek, members, writes, verified, submitted, refs, tail };
}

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
async function queuedDelivery(t) {
  const members = cut(t);
  for (const lane of members)
    Object.assign(lane.c, { at: 0, span: { from: 0 } });
  const submitted = [],
    writes = [],
    verified = [];
  const display = Promise.withResolvers();
  let live;
  const point = (stamp) => {
    live = { time: stamp / 1e6, steady: true, step: 0.05, age: 1 };
  };
  const stage = stagePreview({
    packetFor,
    pointerClock: { current: () => live },
    textures: {
      canCompose: () =>
        submitted.every((batch) => batch.done || batch.signal.aborted),
      compose(tracks, scene, times, signal) {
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
          finish() {
            this.done = true;
            ready.resolve([...frames]);
          },
        };
        submitted.push(batch);
        if (submitted.length !== 2 && submitted.length !== 3) batch.finish();
        return ready.promise;
      },
    },
    openTrack(s) {
      s.video = { style: { setProperty() {} }, setAttribute() {} };
      s.loaded = Promise.resolve();
    },
    activate() {},
    disposeTrack() {},
    verify(lane, packet) {
      verified.push([lane, packet.pts]);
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
  const current = seek(pts(3));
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
    seek,
    queued,
    submitted,
    writes,
    verified,
  };
}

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

test("invalidating the cut during presentation cancels its queued successor", async (t) => {
  const { stage, members, current, display, queued, writes } =
    await queuedDelivery(t);
  assert.ok(stage.invalidate(members[2]));
  assert.ok(queued.signal.aborted);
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
