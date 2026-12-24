import assert from "node:assert/strict";
import { test } from "node:test";
import {
  displayPosition,
  nearFrames,
  nextAccess,
} from "./hevc-preview-near.mjs";

const pts = (i) => Math.round((i * 1e6) / 30);
const yes = () => true;
const packetFor = (index, t) =>
  index.order.findLast((i) => index.packets[i].pts <= t) ?? -1;
const fallback = [pts(4)];

// Each P reference is decoded before the three B pictures leading up to it.
function camera() {
  const order = [],
    packets = [];
  const sample = (rank, deps) => {
    const id = packets.length;
    order[rank] = id;
    packets.push({
      pts: pts(rank),
      seek: [...deps, id],
      offset: id * 1024,
      size: 256,
    });
    return packets[id].seek;
  };
  let chain = sample(0, []);
  for (let i = 4; i <= 16; i += 4) {
    chain = sample(i, chain);
    const mid = sample(i - 2, chain);
    sample(i - 3, mid);
    sample(i - 1, mid);
  }
  sample(17, []);
  return { order, packets, selective: true };
}
function clips() {
  const batch = Array.from({ length: 6 }, () => [{ index: camera() }, 0]);
  const sixth = batch[5][0].index;
  const packet = (n) => sixth.packets[sixth.order[n]];
  const plan = (to, from, allow = yes, find = packetFor) =>
    nearFrames(batch, pts(to), pts(from), find, allow, fallback);
  return { batch, sixth, packet, plan };
}

test("adjacent steps follow PTS in both directions with a four-sample input budget", () => {
  const { plan } = clips();
  assert.deepEqual(plan(3, 2), [4, 5, 6, 7, 8].map(pts));
  assert.deepEqual(plan(15, 16), [14, 13, 12, 11, 10, 9, 8].map(pts));
  assert.deepEqual(plan(7, 8), [6, 5, 4, 3, 2, 1, 0].map(pts));
  assert.deepEqual(plan(7, 6), [8, 9, 10, 11, 12].map(pts));
  assert.deepEqual(plan(13, 12), [14, 15, 16].map(pts));
  assert.equal(plan(14, 13), fallback);
});

test("one camera, a cut or an invalid target can end the whole burst", () => {
  const { plan, sixth, packet } = clips();
  assert.equal(plan(3, 3), fallback);
  assert.equal(plan(3, 1), fallback);
  assert.equal(plan(3, 2, false), fallback);
  assert.equal(
    plan(3, 2, (t) => t < pts(6)),
    fallback
  );
  assert.deepEqual(
    plan(3, 2, (t) => t < pts(7)),
    [4, 5, 6].map(pts)
  );
  const missing = (idx, t) =>
    idx === sixth && t === pts(3) ? -1 : packetFor(idx, t);
  assert.equal(plan(3, 2, yes, missing), fallback);
  packet(7).pts++;
  assert.deepEqual(plan(3, 2), [4, 5, 6].map(pts));
  packet(6).seek = [sixth.order[6]];
  assert.equal(plan(3, 2), fallback);
});

test("every source must fit the original range and packet caps", () => {
  const { plan, packet, batch } = clips();
  packet(6).offset = 12 * 1024 ** 2 - 128;
  assert.equal(plan(3, 2), fallback);
  const order = Array.from({ length: 128 }, (_, i) => i);
  const packets = order.map((i) => ({
    pts: pts(i),
    seek: order.slice(0, i + 1),
    size: 64,
    offset: i * 64,
  }));
  for (const [lane] of batch) lane.index = { order, packets, selective: true };
  assert.deepEqual(plan(116, 115), [117, 118, 119].map(pts));
  assert.equal(plan(117, 116), fallback);
});

test("forward steps can cross one verified RAP without returning to its leading pictures", () => {
  const { plan, packet, batch } = clips();
  for (const [{ index }] of batch) {
    index.packets[17].key = true;
    for (const i of [18, 19]) {
      index.order.push(i);
      index.packets.push({
        key: i === 19,
        seek: i === 19 ? [19] : [17, 18],
        offset: i * 1024,
        size: 256,
        pts: pts(i),
      });
    }
  }
  assert.deepEqual(plan(14, 13), [15, 16, 17, 18].map(pts));
  assert.equal(plan(18, 19), fallback);
  assert.equal(
    plan(14, 13, (t) => t < pts(17)),
    fallback
  );
  packet(18).seek = [0, 18];
  assert.deepEqual(plan(14, 13), [15, 16, 17].map(pts));
  packet(17).key = false;
  assert.equal(plan(14, 13), fallback);
});

test("the next RAP must be self-contained and at most 120 packets away", () => {
  const packets = Array.from({ length: 122 }, (_, i) => ({
    key: i >= 120,
    seek: [i],
  }));
  assert.equal(nextAccess(packets, 0, 120), true);
  for (const k of [-1, 0, 3, 121, undefined])
    assert.equal(nextAccess(packets, 0, k), false);
  packets[119].key = true;
  assert.equal(nextAccess(packets, 0, 120), false);
  packets[119].seek = [0, 119];
  assert.equal(nextAccess(packets, 0, 119), false);
  packets[119].seek = [118];
  assert.equal(nextAccess(packets, 0, 119), false);
});

test("display lookup preserves reordered PTS and stays logarithmic late in a long edit", () => {
  const index = camera();
  assert.equal(displayPosition(index, -1), -1);
  for (let i = 0; i < index.order.length; i++) {
    assert.equal(displayPosition(index, pts(i)), i);
    assert.equal(displayPosition(index, pts(i) + 1), i);
  }
  const length = 1 << 20;
  let visits = 0;
  const order = new Proxy(
    { length },
    {
      get(obj, key) {
        if (key === "length") return obj.length;
        visits++;
        return Number(key);
      },
    }
  );
  const packets = new Proxy({}, { get: (_, key) => ({ pts: pts(+key) }) });
  assert.equal(
    displayPosition({ order, packets }, pts(length - 2)),
    length - 2
  );
  assert.ok(visits <= 21);
});
