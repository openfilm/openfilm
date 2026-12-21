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

async function delivery(t, lastCheck) {
  const members = cut(t);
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
  assert.equal(await Promise.race([seek(pts(2)), turn()]), true);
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

test("release waits for a matching tail PTS and verifies all six originals before promotion", async (t) => {
  const sixth = Promise.withResolvers();
  const { stage, seek, members, writes, verified, submitted, refs, tail } =
    await delivery(t, sixth.promise);
  // The cut has stopped. Neither earlier nor later references may appear.
  const exact = refs[1];
  const release = seek(exact.timestamp, { allow: false });
  await turn();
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
