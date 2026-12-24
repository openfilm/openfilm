import { test } from "node:test";
import assert from "node:assert/strict";
import { motionClock, priorities, crossed } from "./hevc-preview-motion.mjs";
import { motionWindow } from "./hevc-preview-stage.mjs";

test("the host wall clock keeps working when Film freezes its animation time", (t) => {
  let now = 100;
  const old = globalThis.filmHost;
  t.after(() => {
    if (old === undefined) delete globalThis.filmHost;
    else globalThis.filmHost = old;
  });
  globalThis.filmHost = { now: () => now };
  const clock = motionClock();
  clock.sample(1);
  now += 100;
  assert.equal(clock.current(), undefined);
});

test("only fresh independent pointer events establish a direction", () => {
  let now = 0;
  const clock = motionClock(() => now);
  for (const t of [0, 0.05, 0.1, 0.15]) {
    clock.sample(t);
    now += 16;
    clock.sample(t);
  }
  assert.equal(clock.current().steady, true);
  assert.equal(clock.current().run, 3);
  assert.equal(clock.current().age, 16);
  clock.sample(0.1);
  assert.equal(clock.current().steady, false);
  assert.equal(clock.current().run, 1);
  assert.ok(clock.current().step < 0);
  now += 90;
  clock.sample(0.1);
  assert.equal(clock.current(), undefined);
  clock.sample(0.02);
  assert.equal(clock.current().step, undefined);
  clock.sample(NaN);
  assert.equal(clock.current(), undefined);
  clock.sample(0.2);
  clock.reset();
  assert.equal(clock.current(), undefined);
});

const packetFor = (idx, t) =>
  idx.order.findLast((i) => idx.packets[i].pts <= t) ?? -1;
test("cadence ignores duplicate draws and expires with the gesture", () => {
  let now = 0;
  const clock = motionClock(() => now);
  clock.sample(0);
  now = 16;
  clock.sample(0.05);
  now = 23;
  clock.sample(0.05);
  assert.equal(clock.current().period, 16);
  now = 40;
  clock.sample(0.1);
  assert.equal(clock.current().period, 18);
  clock.sample(0.15);
  assert.equal(clock.current().period, 18);
  now = 140;
  clock.sample(0.2);
  assert.equal(clock.current().period, undefined);
  assert.equal(clock.current().steady, false);
});

test("a longer measured handoff promotes a later real PTS without exceeding the input budget", () => {
  const stamp = (i) => Math.round((i * 1e6) / 30);
  const order = Array.from({ length: 50 }, (_, i) => i);
  const batch = Array.from({ length: 6 }, () => [
    {
      index: {
        order,
        packets: order.map((i) => ({
          pts: stamp(i),
          offset: i * 100,
          size: 100,
          seek: [0, i],
        })),
      },
    },
    0,
  ]);
  const times = new Set([14, 15, 17, 18, 20, 21, 23, 24, 26, 27].map(stamp));
  const plan = (lead, end = Infinity) =>
    motionWindow(
      batch,
      stamp(12),
      stamp(1),
      packetFor,
      (t) => t < end,
      [],
      times,
      0.05,
      false,
      lead
    );
  const early = plan(2),
    late = plan(8);
  assert.ok(early.includes(stamp(15)));
  assert.ok(!early.includes(stamp(24)));
  assert.ok(late.includes(stamp(24)));
  assert.ok(early.length <= 5 && late.length <= 5);
  assert.ok(plan(8, stamp(23)).every((t) => t < stamp(23)));
  // One camera exceeds the input budget. Its predicted hit is ineligible.
  batch[5][0].index.packets[24].seek = [0, 1, 2, 3, 4, 5, 6, 7, 24];
  assert.ok(!plan(8).includes(stamp(24)));
});

const index = {
  order: [0, 2, 1, 4, 3, 5],
  packets: [0, 127000, 26000, 221000, 149000, 333000].map((pts) => ({ pts })),
};
test("strides only prioritize existing presentation times in the actual direction", () => {
  const h = { steady: true, step: 0.05 };
  const plan = (hint) => priorities(index, packetFor, 0.028, 26000, 0, hint);
  assert.deepEqual([...plan(h)], [127000, 149000, 221000, 333000]);
  assert.equal(plan({ ...h, steady: false }), undefined);
  assert.equal(plan({ ...h, step: -0.05 }), undefined);
  assert.equal(plan(undefined), undefined);
});
test("a live reversal cuts off optional frames on either side of a VFR boundary", () => {
  const l = { index, c: { at: 2, span: { from: 0.2 } } };
  const visible = (time, from, pts) =>
    crossed(l, { time }, from, pts, 0.001, packetFor);
  assert.equal(visible(1.947, 26000, 149000), false);
  assert.equal(visible(1.948, 26000, 149000), true);
  assert.equal(visible(1.948, 221000, 127000), false);
  assert.equal(visible(1.947, 221000, 127000), true);
  assert.equal(visible(1.7, 26000, 0), false);
});
test("a preferred picture cannot exceed the incremental packet budget on a single camera", () => {
  const lanes = Array.from({ length: 6 }, (_, lane) => {
    const order = Array.from({ length: 32 }, (_, i) => i);
    const packets = order.map((i) => ({
      pts: i * 33333,
      size: 10,
      offset: i * 10,
      seek: i === 19 && lane === 5 ? [0, 1, 2, 3, 4, 5, 6, 7, 19] : [0, i],
    }));
    return [{ index: { order, packets } }, 0];
  });
  const keep = motionWindow(
    lanes,
    10 * 33333,
    0,
    packetFor,
    () => true,
    [],
    new Set([19 * 33333])
  );
  assert.ok(keep.length >= 3 && keep.length <= 5);
  assert.ok(!keep.includes(19 * 33333));
});

test("only a live change of direction interrupts prediction", () => {
  let time = 0;
  const turns = [];
  const clock = motionClock(
    () => time,
    (...args) => turns.push(args)
  );
  for (const t of [0.1, 0.2, 0.2, 0.15, 0.1, 0.3]) {
    time += 12;
    clock.sample(t);
  }
  time += 100;
  clock.sample(0.1);
  assert.deepEqual(turns, [
    [0.15, -1],
    [0.3, 1],
  ]);
});

test("an isolated turn keeps predicting while tracking the old burst until cleared", () => {
  let now = 0;
  const seen = [];
  const clock = motionClock(() => now, () => t => {
    seen.push(t);
    return t >= 0.3;
  });
  for (const t of [0.1, 0.3, 0.5, 0.4]) {
    now += 12;
    clock.sample(t);
  }
  assert.equal(clock.current().turning, false);
  clock.sample(0.4);
  now += 12;
  clock.sample(0.3);
  assert.equal(clock.current().turning, false);
  now += 12;
  clock.sample(0.2);
  assert.equal(clock.current().turning, false);
  now += 12;
  clock.sample(0.1);
  assert.deepEqual(seen, [0.3, 0.2]);
});

test("rapid backtracking pauses prediction until the third consistent step or a fresh gesture", () => {
  let now = 0;
  const clock = motionClock(() => now);
  const move = (time, wait = 12) => { now += wait; clock.sample(time); return clock.current().turning; };
  move(0); move(0.1);
  assert.equal(move(0), false);
  assert.equal(move(0.1), true);
  assert.equal(move(0.2), true);
  assert.equal(move(0.3), false);
  assert.equal(move(0.2), true);
  assert.equal(move(0.1, 90), false);
  assert.equal(move(0.2), false);
});
