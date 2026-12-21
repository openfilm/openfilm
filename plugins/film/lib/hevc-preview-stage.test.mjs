import { test } from "node:test";
import assert from "node:assert/strict";
import { motionWindow, stagePreview } from "./hevc-preview-stage.mjs";
const packetFor = (index, t) =>
  index.order.findLast((i) => index.packets[i].pts <= t) ?? -1;

const pts = (i) => Math.round((i * 1e6) / 30);
const fixture = () =>
  Array.from({ length: 6 }, (_, i) => {
    const order = Array.from({ length: 40 }, (_, n) => n);
    return {
      index: {
        selective: true,
        width: 3840,
        height: 2160,
        identity: String(i),
        order,
        packets: order.map((n) => ({
          pts: pts(n),
          seek: [Math.floor(n / 20) * 20, n],
          size: 12,
          offset: n * 12,
        })),
      },
      c: {
        at: 0,
        span: { speed: 1, from: 0, to: 1 },
        lastWant: 0,
        el: { muted: true },
        row: {},
      },
      video: {},
      shown: 0,
      path: new URL("http://localhost/?of=/" + i + ".mov"),
      writes: [],
    };
  });
for (const dir of [1, -1])
  test(
    "a motion window respects every source, cut and random access boundary direction=" +
      dir,
    () => {
      const clips = fixture(),
        batch = clips.map((l) => [l, 0]);
      const from = pts(10 - 9 * dir),
        goal = pts(10);
      const allow = (t) => dir * (t - goal) < 300000;
      const plan = () => motionWindow(batch, goal, from, packetFor, allow, []);
      const window = plan();
      assert.ok(window.length >= 3 && window.length <= 7);
      window.forEach((v, i) => {
        assert.ok(allow(v));
        assert.ok(dir * (v - (window[i - 1] ?? goal)) > 0);
        assert.equal(
          clips[0].index.packets[packetFor(clips[0].index, v)].seek[0],
          0
        );
      });
      clips[4].index.packets[10 + 2 * dir].pts++;
      assert.deepEqual(plan(), []);
      assert.deepEqual(
        motionWindow(batch, goal, goal, packetFor, allow, []),
        []
      );
    }
  );
const next = () => new Promise((r) => setImmediate(r));
test("the native playback queue is bounded, clocked by source PTS and cancelled as one cut", async () => {
  const members = fixture(),
    requests = [],
    closed = [];
  for (const l of members)
    l.writer = {
      async write(f) {
        l.writes.push(f.timestamp);
      },
    };
  const stage = stagePreview({
    packetFor,
    textures: {
      available: () => true,
      async compose(tracks, scene, times, signal, stream, lanes) {
        assert.equal(scene, undefined);
        assert.deepEqual(lanes, members);
        assert.ok(
          tracks.every((t) => t.refs.length === 1 && t.refs[0] === t.index + 1)
        );
        assert.equal(tracks.length, 6);
        requests.push({ times, stream, signal });
        return times.map((timestamp) => ({
          timestamp,
          frames: members.map(() => ({ timestamp })),
          close() {
            closed.push(timestamp);
          },
        }));
      },
    },
  });
  assert.ok(await stage.rollPlanar(members));
  await next();
  assert.deepEqual(
    requests.map((x) => x.times),
    [
      [pts(1), pts(2)],
      [pts(3), pts(4)],
    ]
  );
  assert.equal(stage.tick(() => 0.012, 0).size, 6);
  assert.ok(members.every((l) => l.writes.length === 0));
  for (const i of [1, 2, 3]) {
    assert.equal(stage.tick(() => pts(i) / 1e6, 0).size, 6);
    await next();
  }
  for (const l of members) assert.deepEqual(l.writes, [pts(1), pts(2), pts(3)]);
  assert.equal(requests.length, 3);
  assert.equal(new Set(requests.map((r) => r.stream)).size, 1);
  stage.stopPlanar(members[4]);
  assert.ok(requests.every((r) => r.signal.aborted));
  assert.equal(
    stage.tick(() => 0.5, 0),
    undefined
  );
  assert.deepEqual(closed, [1, 2, 3, 4, 5, 6].map(pts));
  assert.ok(members.every((l) => l.shown === null));
});
test("mismatched cameras cannot start a native playback cursor", async () => {
  const members = fixture(),
    stage = stagePreview({ packetFor, textures: { available: () => true } });
  members[3].shown = 1;
  assert.equal(await stage.rollPlanar(members), false);
  members[3].shown = 0;
  members[3].index.packets[1].pts++;
  assert.equal(await stage.rollPlanar(members), false);
  assert.equal(stage.planar, null);
});

test("an abandoned play cue returns every track and releases all queued frames", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const members = fixture(),
    released = [],
    returned = [];
  const engine = stagePreview({
    packetFor,
    textures: {
      available: () => true,
      async compose(tracks, scene, times) {
        return times.map((timestamp) => ({
          timestamp,
          close() {
            released.push(timestamp);
          },
        }));
      },
    },
    cuePlayer(l) {
      returned.push(l);
    },
  });
  assert.ok(await engine.rollPlanar(members));
  await next();
  t.mock.timers.tick(1600);
  assert.equal(engine.planar, null);
  assert.deepEqual(released, [1, 2, 3, 4].map(pts));
  assert.deepEqual(returned, members);
});
