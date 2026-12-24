import assert from "node:assert/strict";
import { test } from "node:test";
import { textureReceiver } from "./hevc-preview-native.mjs";

// No renderer or GPU. The receiver still owns the real message matching,
// deadlines, abort handling and all-or-nothing transfer to the six lanes.
const pts = [0, 133333, 33333, 66667, 100000, 166667, 200000];
const tracks = () =>
  Array.from({ length: 6 }, (_, i) => [
    {
      parked: true,
      visible: true,
      shown: 0,
      path: new URL(
        "http://localhost:4000/__film/hevc-index?of=/p/test/" + i + ".mov"
      ),
      index: {
        width: 3840,
        height: 2160,
        identity: String(i).repeat(64),
        selective: true,
        packets: pts.map((pts, i) => ({
          pts,
          seek: i === 4 ? [0, 1, 3, 4] : [0, 1, 3, 4, 5, 6],
        })),
      },
      keep: [pts[3], pts[1]],
      refs: [],
      prefix: {},
      decoder: {
        state: "configured",
        close() {
          this.state = "closed";
        },
      },
    },
    0.099,
  ]);

function install(t, globals) {
  for (const [key, value] of Object.entries(globals)) {
    const saved = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (saved) Object.defineProperty(globalThis, key, saved);
      else delete globalThis[key];
    });
  }
}

function fixture(t) {
  const sent = [],
    delivered = [];
  let listener;
  const location = new URL("http://localhost:4000/p/test/film.html");
  const window = {
    parent: {},
    addEventListener(type, fn) {
      assert.equal(type, "message");
      listener = fn;
    },
    postMessage(data, origin) {
      assert.equal(origin, location.origin);
      sent.push(data);
    },
  };
  class VideoFrame {
    closed = 0;
    constructor(timestamp) {
      this.timestamp = timestamp;
    }
    close() {
      this.closed++;
    }
  }
  install(t, { window, location, VideoFrame });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const receiver = textureReceiver({
    packetFor: (index, time) => index.packets.findIndex((p) => p.pts === time),
    validPicture: (frame, _index, expected) =>
      frame.timestamp === expected && !frame.closed,
    captureReference(lane, frame) {
      if (lane.refuse) return false;
      lane.refs.push(frame);
      return true;
    },
  });
  receiver.connect();
  function emit(data, event = {}) {
    listener({
      origin: location.origin,
      source: window,
      data: { source: "openfilm-gpu", ...data },
      ...event,
    });
  }
  function begin(batch = tracks()) {
    const stop = new AbortController();
    const done = receiver.decode(batch, 0.001, stop.signal);
    assert.ok(done instanceof Promise);
    const { id, tracks: requested } = sent.at(-1);
    const pictures = requested.flatMap(({ index, refs }, lane) =>
      [index, ...refs].map((i, slot) => ({
        id,
        type: "picture",
        lane,
        slot,
        timestamp: pts[i],
      }))
    );
    return { done, id, stop, pictures, batch };
  }
  function deliver({ timestamp, ...msg }) {
    const frame = new VideoFrame(timestamp);
    delivered.push(frame);
    emit({ ...msg, frame });
    return frame;
  }
  return { receiver, window, sent, delivered, deliver, emit, begin };
}

test("a capacity refusal leaves the receiver ready for the single exact target", async (t) => {
  const { receiver, emit, sent } = fixture(t);
  emit({ type: "ready", gpuEffects: true });
  const first = receiver.compose([], [], [0, 42], new AbortController().signal);
  emit({ type: "pressure", id: sent.at(-1).id });
  assert.deepEqual(await first, []);
  assert.equal(receiver.canCompose(), true);
  assert.equal(receiver.stats.composedFailures, 0);
  assert.equal(receiver.stats.composedGroups, 0);
  const second = receiver.compose([], [], [42], new AbortController().signal);
  emit({ type: "pressure", id: sent.at(-1).id });
  assert.equal(await second, null);
  assert.equal(receiver.stats.composedFailures, 1);
});

test("a refused composition is asked for again later, twice as late each time, beside a working P010 stream", async (t) => {
  const { receiver, emit, sent } = fixture(t);
  emit({ type: "ready", gpuEffects: true });
  const compose = () =>
    receiver.compose([], [], [0], new AbortController().signal);
  for (const wait of [5000, 10000, 20000]) {
    const drawn = compose();
    emit({ type: "failed", id: sent.at(-1).id });
    assert.equal(await drawn, null);
    assert.equal(receiver.canCompose(), false);
    assert.equal(compose(), null);
    assert.equal(receiver.available(), true, "plain groups go on meanwhile");
    t.mock.timers.tick(wait - 1);
    assert.equal(receiver.canCompose(), false);
    t.mock.timers.tick(1);
    assert.equal(receiver.canCompose(), true);
  }
  // The P010 stream fails and recovers on a clock of its own.
  const lanes = tracks().map(([lane]) => lane);
  const stream = () =>
    receiver.compose([], [], [0], new AbortController().signal, 7, lanes);
  const rolled = stream();
  emit({ type: "failed", id: sent.at(-1).id });
  assert.equal(await rolled, null);
  assert.equal(stream(), null);
  assert.equal(receiver.canCompose(), true);
  t.mock.timers.tick(5000);
  assert.ok(stream() instanceof Promise);
  assert.equal(receiver.stats.composedFailures, 3);
  assert.equal(receiver.stats.planarFailures, 1);
});

test("silence rests a path longer than a refusal, and a wrong picture closes it for good", async (t) => {
  const { receiver, emit, sent, deliver } = fixture(t);
  emit({ type: "ready", gpuEffects: true });
  const compose = () =>
    receiver.compose([], [], [0], new AbortController().signal);
  const silent = compose();
  t.mock.timers.tick(950);
  assert.equal(await silent, null);
  t.mock.timers.tick(29999);
  assert.equal(receiver.canCompose(), false);
  t.mock.timers.tick(1);
  assert.equal(receiver.canCompose(), true);
  const wrong = compose();
  const frame = deliver({ id: sent.at(-1).id, type: "picture", composite: true, lane: 0, slot: 0, timestamp: 42 });
  assert.equal(await wrong, null);
  assert.equal(frame.closed, 1);
  t.mock.timers.tick(3600000);
  assert.equal(receiver.canCompose(), false);
});

test("a refused group of cameras draws elsewhere, then the decoder is asked again", async (t) => {
  const { receiver, emit, begin } = fixture(t);
  emit({ type: "ready", gpuEffects: true });
  const first = begin();
  emit({ type: "failed", id: first.id });
  assert.equal(await first.done, false);
  unpublished(first.batch);
  assert.equal(receiver.available(), false);
  assert.equal(receiver.canCompose(), false);
  assert.equal(receiver.decode(tracks(), 0.001, new AbortController().signal), false);
  t.mock.timers.tick(5000);
  assert.equal(receiver.available(), true);
  assert.equal(receiver.canCompose(), true);
  assert.ok(begin().done instanceof Promise);
});

function unpublished(batch) {
  for (const [lane] of batch) {
    assert.ok(!lane.native && !lane.pending);
    assert.deepEqual(lane.refs, []);
  }
}

test("a cold probe overlaps indexing and only waits once, even after a late reply", async (t) => {
  const { receiver, emit } = fixture(t);
  t.mock.timers.tick(100);
  const first = receiver.probed();
  let resolved = false;
  first.then(() => (resolved = true));
  t.mock.timers.tick(35);
  await Promise.resolve();
  assert.equal(resolved, false);
  assert.equal(receiver.probed(), first);
  t.mock.timers.tick(1);
  await first;
  assert.equal(receiver.probed(), first);
  assert.equal(receiver.canCompose(), false);
  emit({ type: "ready", gpuEffects: true });
  assert.equal(receiver.canCompose(), true);
});

test("a superseded cold drag releases its turn without waiting for indexes or decoding unverified sources", async (t) => {
  // Freeze the probe and draw deadlines. Only a newer request can
  // unblock the draw while all six source identities remain outstanding.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sent = [];
  const pending = Promise.withResolvers();
  install(t, {
    window: {
      parent: {},
      addEventListener() {},
      postMessage: (m) => sent.push(m.type),
    },
    document: { hidden: false },
    location: new URL("http://localhost:4000/p/test/film.html"),
    VideoDecoder: class {},
    MediaStreamTrackGenerator: class {},
    VideoFrame: class {
      colorSpace = { primaries: "bt2020", transfer: "hlg" };
      close() {}
    },
    fetch: () => pending.promise,
  });
  const { indexPreview, seekPreviews, seekingNative } = await import(
    "./hevc-preview.mjs"
  );
  const targets = new Map();
  const stop = new AbortController();
  for (let i = 0; i < 6; i++) {
    const c = {
      el: {
        paused: true,
        muted: true,
        currentSrc: new URL(i + ".mov", location).href,
        currentTime: 0,
        videoWidth: 2160,
        videoHeight: 3840,
        requestVideoFrameCallback() {},
        addEventListener() {},
        removeAttribute() {},
      },
    };
    indexPreview(c, stop.signal);
    targets.set(c, 3.8);
    assert.deepEqual(sent, i < 2 ? [] : ["gpu-probe"]);
  }
  let current = true;
  const first = seekPreviews(targets, () => current, 0, true);
  assert.equal(seekingNative(), true);
  current = false;
  const release = seekPreviews(new Map(), () => true, 0);
  assert.deepEqual(await Promise.all([first, release]), [null, null]);
  assert.equal(seekingNative(), false);
  assert.equal(stop.signal.aborted, false);
  assert.deepEqual(sent, ["gpu-probe"]);
  stop.abort();
  pending.reject(new Error("unloaded"));
});

test("only replies from this document and origin can enable or complete native decoding", async (t) => {
  const { receiver, window, sent, emit, begin, deliver } = fixture(t);
  receiver.connect();
  assert.deepEqual(sent, [{ source: "openfilm-film", type: "gpu-probe" }]);
  emit({ type: "ready" }, { origin: "http://localhost:4001" });
  emit({ type: "ready" }, { source: window.parent });
  emit({ type: "ready", source: "openfilm-film" });
  assert.equal(receiver.available(), false);
  emit({ type: "ready" });
  const { id, done, pictures, batch } = begin();
  assert.equal(sent.at(-1).type, "gpu-decode");
  for (const override of [{ origin: "null" }, { source: window.parent }])
    emit({ type: "failed", id }, override);
  emit({ type: "failed", id, source: "openfilm-film" });
  const stale = deliver({ ...pictures[0], id: id + 7 });
  assert.equal(stale.closed, 1);
  for (const p of pictures) deliver(p);
  assert.equal(await done, true);
  for (const [lane] of batch) {
    lane.pending.close();
    for (const f of lane.refs) f.close();
  }
});

test("out-of-order targets and reference slots transfer only once every lane is verified", async (t) => {
  const { receiver, emit, begin, deliver, delivered, sent } = fixture(t);
  emit({ type: "ready" });
  const lanes = tracks();
  lanes[1][0].keep = [pts[5], pts[6]];
  lanes[2][0].refuse = true;
  const { done, batch, pictures } = begin(lanes);
  assert.equal(pictures.length, 18);
  assert.deepEqual(sent.at(-1).tracks[1], {
    of: "/p/test/1.mov",
    identity: "1".repeat(64),
    index: 4,
    refs: [5, 6],
  });
  // Every target arrives before the last optional slot.
  pictures.sort((a, b) => a.slot - b.slot || b.lane - a.lane);
  const last = pictures.pop();
  for (const p of pictures) deliver(p);
  unpublished(batch);
  assert.equal(receiver.available(), false);
  deliver(last);
  assert.equal(await done, true);
  for (const [lane] of batch) {
    assert.equal(lane.decoder, null);
    assert.equal(lane.prefix, null);
    assert.equal(lane.native, true);
    assert.equal(lane.pending.timestamp, pts[4]);
    assert.deepEqual(
      lane.refs.map((f) => f.timestamp),
      lane.refuse ? [] : lane.keep
    );
    lane.pending.close();
    for (const f of lane.refs) f.close();
  }
  assert.ok(delivered.every((f) => f.closed === 1));
  assert.equal(receiver.stats.nativeFrames, 6);
  assert.equal(receiver.stats.nativeRefs, 10);
  assert.equal(receiver.stats.nativeGroups, 1);
});

for (const reason of [
  "wrong timestamp",
  "invalid slot",
  "duplicate",
  "failed",
  "missing lane",
]) {
  test(
    "discard the whole batch and defer to WebCodecs on " + reason,
    async (t) => {
      const { receiver, emit, begin, deliver, delivered, sent } = fixture(t);
      emit({ type: "ready" });
      const { id, done, pictures, batch } = begin();
      for (const p of pictures.slice(0, 15)) deliver(p);
      unpublished(batch);
      if (reason === "wrong timestamp")
        deliver({ ...pictures[15], timestamp: pts[2] });
      if (reason === "invalid slot")
        deliver({ ...pictures[15], lane: 4, slot: 3 });
      if (reason === "duplicate") deliver(pictures[0]);
      if (reason === "failed") emit({ type: "failed", id });
      if (reason === "missing lane") t.mock.timers.tick(5000);
      assert.equal(await done, false);
      for (const p of pictures.slice(15)) deliver(p);
      unpublished(batch);
      assert.ok(delivered.every((f) => f.closed === 1));
      assert.equal(receiver.stats.nativeFailures, 1);
      assert.equal(receiver.stats.nativeGroups, 0);
      const fallback = tracks();
      assert.equal(
        receiver.decode(fallback, 0.001, new AbortController().signal),
        false
      );
      assert.ok(fallback.every(([l]) => l.decoder.state === "configured"));
      assert.equal(sent.length, 2);
    }
  );
}

test("preemption closes partial output and admits a replacement before stale replies", async (t) => {
  const { receiver, emit, begin, deliver, delivered, sent } = fixture(t);
  emit({ type: "ready" });
  const old = begin();
  for (const p of old.pictures.slice(0, 8)) deliver(p);
  old.stop.abort();
  assert.ok(delivered.every((f) => f.closed === 1));
  assert.equal(await old.done, false);
  assert.deepEqual(sent.at(-1), {
    source: "openfilm-film",
    type: "gpu-cancel",
    id: old.id,
  });
  assert.equal(receiver.available(), true);
  unpublished(old.batch);
  const fresh = begin();
  for (const p of old.pictures.slice(8)) assert.equal(deliver(p).closed, 1);
  emit({ type: "failed", id: old.id });
  for (const p of fresh.pictures) deliver(p);
  assert.ok(await fresh.done);
  for (const [lane] of fresh.batch) {
    assert.equal(lane.pending.closed, 0);
    lane.pending.close();
    for (const f of lane.refs) f.close();
  }
  assert.ok(delivered.every((f) => f.closed === 1));
  const retry = begin();
  assert.equal(deliver(old.pictures.at(-1)).closed, 1);
  retry.stop.abort();
  assert.equal(await retry.done, false);
  t.mock.timers.tick(5000);
  assert.equal(receiver.available(), true);
  assert.equal(receiver.stats.nativeFailures, 0);
  assert.equal(receiver.stats.nativeCancelled, 2);
  unpublished(retry.batch);
});

test("a failed message transfer leaves the caller free to decode on WebCodecs", async (t) => {
  const { receiver, window, emit } = fixture(t);
  emit({ type: "ready" });
  window.postMessage = () => {
    throw Error("transfer failed");
  };
  const batch = tracks();
  assert.equal(
    await receiver.decode(batch, 0.001, new AbortController().signal),
    false
  );
  unpublished(batch);
  assert.equal(receiver.stats.nativeFailures, 1);
  assert.equal(receiver.available(), false);
  assert.equal(
    receiver.decode(batch, 0.001, new AbortController().signal),
    false
  );
});

test("an ineligible camera or an aborted request leaves every existing decoder intact", (t) => {
  const { receiver, emit, sent } = fixture(t);
  emit({ type: "ready" });
  const stop = new AbortController();
  const batch = tracks();
  const lane = batch.at(-1)[0];
  lane.parked = false;
  assert.equal(receiver.decode(batch, 0.001, stop.signal), false);
  lane.parked = true;
  stop.abort();
  assert.equal(receiver.decode(batch, 0.001, stop.signal), false);
  assert.ok(batch.every(([l]) => l.decoder.state === "configured" && l.prefix));
  assert.equal(sent.length, 1);
});

function composedFrame(timestamp) {
  return Object.assign(new VideoFrame(timestamp), {
    codedWidth: 3840,
    codedHeight: 2160,
    rotation: 0,
    colorSpace: {
      primaries: "bt2020",
      transfer: "hlg",
      matrix: "rgb",
      fullRange: true,
    },
  });
}
test("a document must opt in and receive all distinct positions of a native timeline window", async (t) => {
  const { receiver, emit, sent } = fixture(t);
  emit({ type: "ready" });
  assert.equal(receiver.canCompose(), false);
  emit({ type: "ready", gpuEffects: true });
  const pts = Array.from({ length: 8 }, (_, i) => i * 33333);
  const pending = receiver.compose([], [], pts, new AbortController().signal);
  const { id } = sent.at(-1);
  for (let slot = 7; slot >= 0; slot--) {
    assert.equal(receiver.canCompose(), false);
    emit({
      type: "picture",
      id,
      slot,
      lane: 0,
      composite: true,
      frame: composedFrame(pts[slot]),
    });
  }
  const frames = await pending;
  assert.deepEqual(
    frames.map((f) => f.timestamp),
    pts
  );
  assert.equal(receiver.stats.composedFrames, 8);
  frames.forEach((f) => f.close());
  assert.ok(receiver.canCompose());
});
test("cancelled GPU scenes close partial and late frames without touching a new seek", async (t) => {
  const { receiver, emit, sent } = fixture(t);
  emit({ type: "ready", gpuEffects: true });
  const controller = new AbortController();
  const first = receiver.compose([], [], [0, 42], controller.signal, 1);
  const { id } = sent.at(-1);
  const event = { type: "picture", id, lane: 0, composite: true };
  const f = composedFrame(0);
  emit({ ...event, slot: 0, frame: f });
  controller.abort();
  assert.equal(await first, null);
  assert.equal(f.closed, 1);
  assert.equal(sent.at(-1).type, "gpu-cancel");
  const next = receiver.compose([], [], [36], new AbortController().signal);
  const stale = composedFrame(42);
  emit({ ...event, slot: 1, frame: stale });
  assert.equal(stale.closed, 1);
  const fresh = composedFrame(36);
  emit({ ...event, id: sent.at(-1).id, slot: 0, frame: fresh });
  assert.deepEqual(await next, [fresh]);
  fresh.close();
  assert.equal(receiver.stats.composedFailures, 0);
});
test("a wrong transfer function never replaces the original scene", async (t) => {
  const { receiver, emit, sent } = fixture(t);
  emit({ type: "ready", gpuEffects: true });
  const pending = receiver.compose([], [], [42], new AbortController().signal);
  const frame = composedFrame(42);
  frame.colorSpace.transfer = "bt709";
  emit({
    id: sent.at(-1).id,
    type: "picture",
    slot: 0,
    lane: 0,
    composite: true,
    frame,
  });
  assert.equal(await pending, null);
  assert.equal(frame.closed, 1);
  assert.equal(receiver.stats.composedFailures, 1);
  assert.equal(receiver.canCompose(), false);
  assert.equal(receiver.available(), true);
});

for (const failure of ["cancel", "duplicate", "bad-hlg", "success"])
  test(
    "a verified early scene has a single owner during " + failure,
    async (t) => {
      const { receiver, emit, sent } = fixture(t);
      emit({ type: "ready", gpuEffects: true });
      const c = new AbortController(),
        early = [];
      const done = receiver.compose(
        [],
        [],
        [100, 101, 102, 103],
        c.signal,
        undefined,
        undefined,
        (f) => early.push(f)
      );
      assert.equal(sent.at(-1).early, true);
      const id = sent.at(-1).id;
      const post = (slot, bad = false) => {
        const frame = composedFrame(100 + slot);
        if (bad) frame.colorSpace.transfer = "bt709";
        emit({
          type: "picture",
          id,
          lane: 0,
          slot,
          composite: true,
          frame,
          early: slot === 0,
        });
        return frame;
      };
      const one = post(0),
        two = post(1);
      assert.deepEqual(early, [one]);
      assert.equal(receiver.available(), false);
      if (failure === "cancel") c.abort();
      if (failure === "duplicate") assert.equal(post(0).closed, 1);
      const three = post(2, failure === "bad-hlg"),
        four = post(3);
      const rest = await done;
      if (failure === "success") {
        assert.equal(rest[0], undefined);
        assert.deepEqual(rest.slice(1), [two, three, four]);
        for (const f of rest) f?.close();
      } else assert.equal(rest, null);
      assert.equal(one.closed, 0);
      assert.equal(early.length, 1);
      one.close();
      assert.ok([one, two, three, four].every((f) => f.closed === 1));
    }
  );

test("terminal-only GPU batches stay atomic even with a target listener", async (t) => {
  const { receiver, emit, sent } = fixture(t);
  emit({ type: "ready", gpuEffects: true });
  const done = receiver.compose(
    [],
    [],
    [100, 101, 102, 103],
    new AbortController().signal,
    undefined,
    undefined,
    () => assert.fail("terminal batch was split")
  );
  const id = sent.at(-1).id;
  const expected = [0, 1, 2, 3].map((slot) => composedFrame(100 + slot));
  for (const [slot, frame] of expected.entries())
    emit({ type: "picture", id, lane: 0, slot, composite: true, frame });
  assert.deepEqual(await done, expected);
  for (const frame of expected) frame.close();
});
