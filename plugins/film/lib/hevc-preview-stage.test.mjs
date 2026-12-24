import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canRejoin,
  motionWindow,
  stagePreview,
} from "./hevc-preview-stage.mjs";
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
test("a partial native cut can rejoin during 33 ms steps without counting unrelated players", () => {
  const clips = fixture();
  const targets = new Map(clips.map((l) => [l.c, 1 / 30]));
  const live = new Set(clips.slice(0, 5));
  for (const l of clips)
    Object.assign(l, { visible: true, parked: true, native: true });
  assert.equal(canRejoin(targets, live), true);
  live.add(clips[5]);
  assert.equal(canRejoin(targets, live), false);
  for (const l of clips.slice(0, 4)) l.parked = false;
  live.add({ ...clips[5], c: {} });
  assert.equal(canRejoin(targets, live), false);
  assert.equal(canRejoin(new Map([...targets].slice(0, 2)), live), false);
});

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

test("only proven adjacent RAPs can extend a burst in either direction", () => {
  const clips = fixture(),
    batch = clips.map((l) => [l, 0]);
  for (const { index } of clips)
    Object.assign(index.packets[20], { key: true, seek: [20] });
  const ahead = (allow) =>
    motionWindow(batch, pts(18), pts(5), packetFor, allow, []);
  assert.ok(ahead(() => true).includes(pts(20)));
  assert.deepEqual(
    ahead((t) => t < pts(20)),
    []
  );
  assert.deepEqual(
    motionWindow(batch, pts(21), pts(35), packetFor, () => true, []),
    []
  );
  for (const { index } of clips)
    Object.assign(index.packets[0], { key: true, seek: [0] });
  const back = (allow) =>
    motionWindow(batch, pts(21), pts(35), packetFor, allow, []);
  const window = back(() => true);
  assert.ok(window.some((t) => t < pts(20)));
  assert.ok(window.every((t, i) => t < (window[i - 1] ?? pts(21))));
  assert.deepEqual(
    back((t) => t >= pts(20)),
    []
  );
  clips[2].index.packets[12].key = true;
  assert.deepEqual(
    back(() => true),
    []
  );
  clips[2].index.packets[12].key = false;
  clips[3].index.packets[20].key = false;
  assert.deepEqual(
    ahead(() => true),
    []
  );
});

test("fresh direction wins after reversal, slower input only banks shared references", () => {
  const clips = fixture(),
    batch = clips.map((l) => [l, 0]);
  const plan = (step) =>
    motionWindow(
      batch,
      pts(10),
      pts(1),
      packetFor,
      () => true,
      [],
      undefined,
      step
    );
  const reverse = plan(-0.05);
  assert.ok(reverse.length >= 3 && reverse.every((t) => t < pts(10)));
  for (const { index } of clips) {
    // Presentation order differs from decode order on B pictures.
    [index.packets[8].pts, index.packets[10].pts] = [pts(10), pts(8)];
    [index.order[8], index.order[10]] = [10, 8];
    index.packets[8].seek = [0, 2, 4, 6, 8];
    index.packets[6].pts = pts(12);
    index.packets[12].pts = pts(6);
    [index.order[6], index.order[12]] = [12, 6];
  }
  assert.deepEqual(plan(0.01), [pts(12), pts(4), pts(2), pts(0)]);
  clips[5].index.packets[6].seek = [0, 1, 6];
  assert.deepEqual(plan(0.01), [pts(4), pts(2), pts(0)]);
});

test("a decelerating forward pointer limits new work to the nearest pictures", () => {
  const clips = fixture();
  const batch = clips.map((l) => [l, 0]);
  for (const { index } of clips)
    for (let i = 20; i < 40; i++) index.packets[i].seek = [0, i];
  const keep = motionWindow(
    batch,
    pts(19),
    pts(1),
    packetFor,
    () => true,
    [],
    undefined,
    0.04
  );
  assert.deepEqual(keep, [20, 21, 22, 23].map(pts));
});

test("rapid six-camera moves cannot spend the next decoder turn on a speculative GOP", () => {
  const clips = fixture(),
    batch = clips.map((l) => [l, 0]);
  for (const { index } of clips) {
    for (const k of [0, 20])
      Object.assign(index.packets[k], { key: true, seek: [k] });
  }
  const plan = (goal, from, step) =>
    motionWindow(
      batch,
      pts(goal),
      pts(from),
      packetFor,
      () => true,
      [],
      undefined,
      step
    );
  assert.ok(plan(21, 35, -0.04).some((t) => t < pts(20)));
  assert.deepEqual(plan(21, 35, -0.09), []);
  assert.deepEqual(plan(2, 0, 0.1), []);
  // A longer chain can supply existing pictures at no extra input cost.
  for (const { index } of clips) index.packets[5].seek = [0, 1, 2, 3, 4, 5];
  assert.ok(plan(5, 18, -0.1).length >= 3);
});

test("a fast reverse burst fills spare slots only from all six dependency chains", () => {
  const clips = fixture(),
    batch = clips.map((l) => [l, 0]);
  for (const { index } of clips) {
    index.packets[0].seek = [0];
    index.packets[19].seek = [0, 3, 6, 9, 12, 15, 18, 19];
  }
  const back = () =>
    motionWindow(
      batch,
      pts(19),
      pts(36),
      packetFor,
      () => true,
      [],
      undefined,
      -0.09
    );
  const window = back();
  assert.equal(window.length, 6);
  assert.ok(window.every((stamp, i) => stamp < (window[i - 1] ?? pts(19))));
  for (const { index } of clips) {
    const wanted = new Set(index.packets[19].seek);
    for (const t of window)
      for (const id of index.packets[packetFor(index, t)].seek)
        assert.ok(wanted.has(id));
  }
  // A single camera can't support the extra references. Its input
  // limit applies to the entire cut, even if the other five can.
  clips[5].index.packets[19].seek = [0, 3, 6, 9, 19];
  assert.equal(back().length, 4);
});

test("a variable reversal cannot pull a deep prior GOP into a shallow seek", () => {
  const clips = fixture(),
    batch = clips.map((l) => [l, 0]);
  for (const { index } of clips) {
    for (const k of [0, 20])
      Object.assign(index.packets[k], { key: true, seek: [k] });
    for (let j = 10; j < 20; j++)
      index.packets[j].seek = [0, 1, 2, 3, 4, 5, 6, 7, 8, j];
  }
  const back = () =>
    motionWindow(
      batch,
      pts(21),
      pts(28),
      packetFor,
      () => true,
      [],
      undefined,
      -0.04
    );
  assert.deepEqual(back(), []);
  for (const { index } of clips)
    for (let j = 10; j < 20; j++) index.packets[j].seek = [0, j];
  assert.ok(back().some((t) => t < pts(20)));
});

test("a queued reversal covers the next input without extending any camera's decode budget", () => {
  const clips = fixture(),
    batch = clips.map((lane) => [lane, 0]);
  const projected = new Set([18, 17, 16, 15, 14, 13, 12, 11, 10].map(pts));
  const plan = (allow, handoff) =>
    motionWindow(
      batch,
      pts(19),
      pts(34),
      packetFor,
      allow,
      [],
      projected,
      -1 / 30,
      false,
      6,
      handoff
    );
  const plain = plan(() => true);
  const queued = plan(() => true, pts(18));
  assert.equal(queued[0], pts(18));
  assert.equal(queued.length, plain.length);
  assert.ok(queued.includes(pts(13)));
  assert.deepEqual(
    plan((ts) => ts !== pts(18), pts(18)),
    []
  );
  clips[5].index.packets[18].seek = [0, 1, 2, 3, 4, 18];
  assert.ok(!plan(() => true, pts(18)).includes(pts(18)));
});
