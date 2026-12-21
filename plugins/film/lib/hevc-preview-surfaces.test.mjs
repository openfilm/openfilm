import assert from "node:assert/strict";
import { test } from "node:test";
import { surfacePool } from "./hevc-preview-surfaces.mjs";
const packetFor = (index, time) =>
  index.packets.findLastIndex((p) => p.pts <= time);

const yes = () => true;
function scene(t, write) {
  const pictures = [],
    sent = [];
  const index = {
    order: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    packets: Array.from({ length: 10 }, (_, i) => ({
      pts: i * 50000,
      seek: [0, i],
    })),
    shared: { 4: [1, 2, 3, 5, 6, 7] },
    selective: true,
  };
  const lanes = Array.from({ length: 6 }, () => ({
    parked: true,
    visible: true,
    shown: 0,
    index,
  }));
  const pool = surfacePool({
    packetFor,
    validPicture: (f) => f.hlg,
    async present(l, f, optional) {
      assert.equal(optional, true);
      assert.ok(pictures.includes(f));
      sent.push(f.timestamp);
      try {
        return write ? await write(l, f) : true;
      } finally {
        f.close();
      }
    },
  });
  const move = (i, allow = yes, valid = yes) =>
    pool.beginMotion(
      lanes.map((l) => [l, i / 20]),
      0,
      allow,
      valid
    );
  function output(l, i, hlg = true) {
    const f = {
      timestamp: i * 50000,
      hlg,
      closed: 0,
      close() {
        this.closed++;
      },
    };
    pictures.push(f);
    if (pool.captureReference(l, f)) return true;
    f.close();
    return false;
  }
  function prepare(backwards = false) {
    if (backwards) for (const l of lanes) l.shown = 450000;
    const initial = move(4);
    for (const l of lanes) {
      // Output can arrive in a different order than pointer movement.
      for (const i of [6, 5, 2, 3, 1, 7]) output(l, i);
      l.shown = 200000;
    }
    initial.close();
  }
  t.after(() => {
    for (const l of lanes) pool.clearReference(l);
    assert.ok(pictures.every((f) => f.closed === 1));
    assert.equal(pool.previewStats().held, 0);
    assert.ok(pool.previewStats().highWater <= 12);
  });
  return { lanes, move, prepare, output, sent, pool };
}

for (const backwards of [false, true]) {
  test(
    "all six surfaces advance in pointer order exactly once, backwards=" +
      backwards,
    async (t) => {
      const { lanes, move, prepare, sent, pool } = scene(t);
      prepare(backwards);
      assert.equal(pool.previewStats().held, 12);
      const next = move(backwards ? 0 : 9);
      await next.done;
      next.close();
      assert.deepEqual(
        sent,
        (backwards ? [150000, 100000] : [250000, 300000]).flatMap((x) =>
          Array(6).fill(x)
        )
      );
      assert.equal(pool.previewStats().shared, 2);
      assert.equal(pool.previewStats().held, 0);
      assert.equal(move(backwards ? 0 : 9).done, null);
      assert.ok(lanes.every((l) => !l.bank));
    }
  );
}

test("missing cameras, non-HLG surfaces and duplicate PTS cannot supply an exact goal", (t) => {
  const { move, output, lanes, pool } = scene(t);
  const first = move(4);
  for (const l of lanes) {
    assert.equal(output(l, 4), false);
    assert.equal(output(l, 5, l !== lanes[0]), l !== lanes[0]);
    assert.equal(output(l, 6), true);
    assert.equal(output(l, 6), false);
    l.shown = 200000;
  }
  first.close();
  const next = move(5);
  assert.equal(next.done, null);
  next.close();
  assert.ok(lanes.every((l) => !l.pending));
  assert.equal(pool.previewStats().promoted, 0);
  assert.equal(pool.previewStats().held, 0);
});

for (const backwards of [false, true]) {
  test(
    "only the full group can transfer a target to the exact read, backwards=" +
      backwards,
    async (t) => {
      const { lanes, move, prepare, pool, sent } = scene(t);
      prepare(backwards);
      const goal = backwards ? 2 : 6;
      const m = move(goal);
      await m.done;
      m.close();
      assert.deepEqual(sent, []);
      assert.equal(pool.previewStats().promoted, 1);
      assert.equal(pool.previewStats().held, 0);
      for (const lane of lanes) {
        assert.equal(lane.pending.timestamp, goal * 50000);
        assert.equal(lane.pending.closed, 0);
        lane.pending.close();
        lane.pending = null;
        assert.ok(!lane.bank);
      }
      const again = move(goal);
      again.close();
      assert.equal(pool.previewStats().promoted, 1);
    }
  );
}

test("a spare reference can serve a reversal only when the next pointer crosses it", async (t) => {
  const { lanes, move, output, sent, pool } = scene(t);
  for (const l of lanes) l.index.shared[4] = [2, 3, 5];
  const first = move(4);
  for (const l of lanes) {
    assert.equal(output(l, 2), false);
    assert.equal(output(l, 3), true);
    assert.equal(output(l, 5), true);
    l.shown = 200000;
  }
  first.close();
  const m = move(1);
  await m.done;
  m.close();
  assert.deepEqual(sent, Array(6).fill(150000));
  assert.equal(pool.previewStats().held, 0);
});

test("a stale move cannot claim even a matching group", (t) => {
  const { move, prepare, lanes, pool } = scene(t);
  prepare();
  const stale = move(5, yes, () => false);
  stale.close();
  assert.ok(lanes.every((l) => !l.pending));
  assert.equal(pool.previewStats().held, 0);
});

for (const reason of [
  "reverse",
  "release",
  "overlay",
  "different clock",
  "invalidated",
  "playback",
]) {
  test("discard transient surfaces on " + reason, async (t) => {
    const { move, prepare, sent, lanes } = scene(t);
    prepare();
    if (reason === "different clock") lanes[1].shown++;
    if (reason === "playback") lanes[4].playing = {};
    const m = move(
      reason === "reverse" ? 1 : 9,
      reason === "release" ? false : () => reason !== "overlay",
      () => reason !== "invalidated"
    );
    await m.done;
    m.close();
    assert.deepEqual(sent, []);
  });
}

test("a completed exact decode preempts optional presentation and releases the next group", async (t) => {
  const { move, prepare, sent, pool } = scene(
    t,
    (l) =>
      new Promise((resolve) => {
        l.cancelMotion = () => resolve(false);
      })
  );
  prepare();
  const m = move(9);
  assert.equal(sent.length, 6);
  m.close();
  m.close();
  await m.done;
  assert.equal(sent.length, 6);
  assert.equal(pool.previewStats().shared, 0);
  assert.equal(pool.previewStats().held, 0);
});

test("a short forward extension stays inside one checked GOP and cut on every lane", (t) => {
  const { lanes, pool } = scene(t);
  const index = lanes[0].index;
  index.shared[4] = [0];
  for (const [i, p] of index.packets.entries()) {
    p.size = 256;
    p.seek = i === 4 ? [0, 4] : i === 6 ? [0, 4, 5, 6] : i >= 7 ? [7] : p.seek;
  }
  const testMove = (extend, allow = yes) => {
    const motion = pool.beginMotion(
      lanes.map((l) => [l, 0.2]),
      0,
      allow,
      yes,
      extend
    );
    motion.close();
    return lanes.map((l) => l.keep);
  };
  assert.ok(testMove(false).every((keep) => keep.every((x) => x < 200000)));
  assert.deepEqual(
    testMove(true),
    Array.from({ length: 6 }, () => [250000, 300000])
  );
  assert.ok(
    testMove(true, (t) => t < 300000).every((keep) =>
      keep.every((x) => x < 300000)
    )
  );
  lanes[5].index = structuredClone(index);
  lanes[5].index.packets[6].size = 12 * 1024 * 1024;
  assert.ok(testMove(true).every((keep) => !keep.includes(300000)));
  lanes[5].index.packets[5].seek = [5];
  assert.ok(testMove(true).every((keep) => keep.every((x) => x < 200000)));
});
