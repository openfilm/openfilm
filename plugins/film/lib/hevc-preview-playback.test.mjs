import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as turn } from "node:timers/promises";
import {
  commonSamples,
  seekScheduler,
  playback,
  playbackPlan,
} from "./hevc-preview-playback.mjs";

test("continuation uses display time for the cut and decode order for references", () => {
  // The picture at 30 depends on both the old key and the next CRA.
  const packets = [
    { pts: 0, key: true, seek: [0] },
    { pts: 10, seek: [0, 1] },
    { pts: 40, key: true, seek: [2] },
    { pts: 30, seek: [0, 2, 3] },
    { pts: 55, seek: [2, 4] },
  ];
  const index = { order: [0, 1, 3, 2, 4], packets, selective: true };
  assert.deepEqual(playbackPlan(index, 10, 40), {
    visible: [30],
    feed: [packets[0], packets[2], packets[3]],
  });
  assert.deepEqual(playbackPlan(index, 30, 100), {
    visible: [40, 55],
    feed: [packets[2], packets[4]],
  });
  assert.equal(playbackPlan(index, 55, 100), null);
  assert.equal(playbackPlan({ ...index, selective: false }, 10, 100), null);
  delete packets[3].seek;
  assert.equal(playbackPlan(index, 10, 100), null);
});

test("the next request always supplies its own target and cannot splice across a divergent reference", () => {
  const first = [0, 1, 4, 5, 9];
  assert.equal(commonSamples(first, [0, 1, 4, 5, 9]), 4);
  assert.equal(commonSamples(first, [0, 1, 3, 5, 9]), 2);
  assert.equal(commonSamples(first, [0, 1]), 1);
  assert.equal(commonSamples(first, [0]), 0);
  assert.equal(commonSamples(first, [14, 16]), 0);
  assert.equal(commonSamples(first, [...first, 10]), 5);
});

test("six inputs saturate four slots, rejected work yields its slot and an aborted queue never starts", async () => {
  const cancel = new AbortController();
  const schedule = seekScheduler(cancel.signal);
  const gates = Array.from({ length: 6 }, () => Promise.withResolvers());
  const started = [];
  const jobs = gates.map((gate, i) =>
    schedule(() => {
      started.push(i);
      return gate.promise;
    })
  );
  const results = Promise.allSettled(jobs);
  assert.deepEqual(started, [0, 1, 2, 3]);
  gates[1].reject(new Error("decode"));
  await turn();
  assert.deepEqual(started, [0, 1, 2, 3, 4]);
  cancel.abort();
  for (const gate of gates) gate.resolve();
  const rows = await results;
  assert.equal(rows[1].reason.message, "decode");
  assert.equal(rows[5].reason.name, "AbortError");
  assert.equal(started.length, 5);
});

function fixture(t, get, defer = false) {
  const frames = [],
    sent = [],
    write = Promise.withResolvers();
  const feed = Array.from({ length: 20 }, (_, i) => ({
    offset: i * 10,
    size: 10,
    pts: i * 33333,
    key: i === 0,
  }));
  let note, session;
  const lane = {
    src: "http://local/camera.mov",
    shown: 0,
    c: {},
    index: { bytes: 200, identity: "same" },
    decoder: {
      decode(chunk) {
        const frame = {
          timestamp: chunk.timestamp,
          closed: 0,
          close() {
            this.closed++;
          },
        };
        frames.push(frame);
        if (!defer) session.output(frame);
      },
      flush: async () => {},
    },
    video: {
      requestVideoFrameCallback(cb) {
        note = cb;
        return 1;
      },
      cancelVideoFrameCallback() {
        note = null;
      },
    },
    writer: {
      write(frame) {
        sent.push(frame.timestamp);
        return write.promise;
      },
    },
  };
  const original = Object.getOwnPropertyDescriptor(
    globalThis,
    "EncodedVideoChunk"
  );
  Object.defineProperty(globalThis, "EncodedVideoChunk", {
    configurable: true,
    value: class {
      constructor({ timestamp }) {
        this.timestamp = timestamp;
      }
    },
  });
  t.after(() => {
    if (original)
      Object.defineProperty(globalThis, "EncodedVideoChunk", original);
    else delete globalThis.EncodedVideoChunk;
  });
  t.mock.method(
    globalThis,
    "fetch",
    get ??
      (async (_url, init) => {
        assert.equal(init.headers.Range, "bytes=0-199");
        return new Response(new Uint8Array(200), {
          status: 206,
          headers: {
            "content-range": "bytes 0-199/200",
            "content-length": "200",
            "x-openfilm-media-id": "same",
          },
        });
      })
  );
  session = playback(
    lane,
    { feed, visible: feed.slice(1).map((p) => p.pts) },
    (frame, _, pts) => frame.timestamp === pts
  );
  t.after(() => session.close());
  return {
    lane,
    session,
    frames,
    sent,
    write,
    notify: (pts) => note(0, { mediaTime: pts / 1e6 }),
  };
}

test("one source picture per refresh through boundary jitter, then catch up after a stall", async (t) => {
  const { session, write, sent, notify } = fixture(t);
  await session.ready;
  write.resolve();
  for (const time of [32900, 67200, 99600, 133600, 166200, 200100]) {
    assert.equal(session.tick(time), true);
    await turn();
    if (sent.length) notify(sent.at(-1));
    assert.ok(!sent.length || sent.at(-1) <= time);
  }
  assert.deepEqual(sent, [33333, 66666, 99999, 133332, 166665]);
  assert.equal(session.tick(284000), true);
  assert.equal(sent.at(-1), 266664);
});

test("a stalled writer cannot build an unbounded queue or advance the visible clock", async (t) => {
  const { lane, session, frames, sent, write, notify } = fixture(t);
  assert.equal(await session.ready, true);
  assert.equal(frames.length, 7); // One past reference plus six future pictures.
  assert.equal(frames[0].closed, 1);
  assert.equal(session.canTick(100000), true);
  assert.equal(session.canTick(450000), false);
  assert.deepEqual(sent, []);
  assert.equal(session.tick(100000), true);
  assert.deepEqual(sent, [99999]);
  assert.equal(lane.shown, 0);
  assert.equal(frames.length, 10);
  assert.equal(session.tick(135000), true);
  assert.equal(frames.length, 10);
  assert.deepEqual(sent, [99999]);
  notify(99999);
  assert.equal(lane.shown, 99999);
  assert.equal(session.tick(450000), false);
  session.close();
  write.resolve();
  await turn();
  assert.ok(frames.every((f) => f.closed === 1));
});

test("a completed write drains the newest clock, but cannot hide a stalled compositor", async (t) => {
  const { session, sent, write } = fixture(t);
  assert.equal(await session.ready, true);
  session.tick(67000);
  session.tick(101000);
  session.tick(135000);
  assert.deepEqual(sent, [66666]);
  write.resolve();
  await turn();
  assert.deepEqual(sent, [66666, 133332]);
  assert.equal(session.tick(190000), false);
});

test("late output writes without waiting a refresh and closing prevents any more writes", async (t) => {
  const { session, frames, sent, write } = fixture(t, undefined, true);
  await turn();
  session.output(frames[0]);
  session.output(frames[1]);
  await session.ready;
  session.tick(67000);
  write.resolve();
  await turn();
  assert.deepEqual(sent, [33333]);
  session.output(frames[2]);
  assert.deepEqual(sent, [33333, 66666]);
  session.tick(110000);
  session.output(frames[3]);
  session.close();
  await turn();
  assert.deepEqual(sent, [33333, 66666]);
  assert.equal(frames[3].closed, 1);
});

test("reject stale media and abort a pending range without feeding a decoder", async (t) => {
  const { session, frames } = fixture(
    t,
    async () =>
      new Response(new Uint8Array(200), {
        status: 206,
        headers: {
          "content-range": "bytes 0-199/200",
          "content-length": "200",
          "x-openfilm-media-id": "other",
        },
      })
  );
  assert.equal(await session.ready, false);
  assert.equal(session.signal.aborted, true);
  assert.deepEqual(frames, []);
});

test("closing during a range read releases a waiting play cue immediately", async (t) => {
  const { session, frames } = fixture(
    t,
    (_url, { signal }) =>
      new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason))
      )
  );
  session.close();
  assert.equal(await session.ready, false);
  assert.equal(session.tick(100), false);
  assert.deepEqual(frames, []);
});
