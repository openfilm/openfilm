import assert from 'node:assert/strict';
import { test } from 'node:test';
import { follow } from './follow.mjs';

const W = 240, H = 136;
function numbers(seed) { let s = seed; return () => { s = (s * 48271) % 2147483647; return s / 2147483647; }; }
/** Blots of light and dark, the same for a seed: `at(x, y)`, from its middle. */
function blots(seed, n, wide) {
  const r = numbers(seed), all = Array.from({ length: n }, () => ({ x: (r() - 0.5) * wide, y: (r() - 0.5) * wide, s: 2 + r() * 8, v: (r() - 0.5) * 170 }));
  return (x, y) => { let v = 0; for (const b of all) { const d = ((x - b.x) ** 2 + (y - b.y) ** 2) / (b.s * b.s); if (d < 9) v += b.v * Math.exp(-d); } return v; };
}
const thing = blots(7, 90, 90), ground = blots(99, 420, 420);
/** The thing at `m` over a ground that goes another way, with grain. */
function picture(k, m, grain = 5) {
  const v = new Float32Array(W * H), r = numbers(1000 + k), a = (m.turn * Math.PI) / 180, cos = Math.cos(a) / m.size, sin = Math.sin(a) / m.size;
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const dx = x - m.x, dy = y - m.y, u = dx * cos + dy * sin, w = dy * cos - dx * sin;
    const p = (u / 34) ** 2 + (w / 27) ** 2 < 1 ? 130 + thing(u, w) : 100 + ground(x - 120 - k * 0.5, y - 68 + k * 0.2);
    v[y * W + x] = Math.max(0, Math.min(255, p * (m.light ?? 1) + (r() - 0.5) * grain));
  }
  if (m.bar != null) for (let y = 0; y < H; y += 1) for (let x = Math.max(0, m.bar); x < Math.min(W, m.bar + 16); x += 1) v[y * W + x] = 70 + ((x * 7 + y * 13) % 30);
  return { w: W, h: H, v };
}
function run(n, move, region = { hw: 30, hh: 23, round: true }) {
  const m0 = move(0), way = follow(picture(0, m0), { x: m0.x, y: m0.y, ...region });
  const off = { place: 0, size: 0, turn: 0 };
  let last = null, lost = null;
  for (let k = 1; k < n; k += 1) {
    const m = move(k), p = way.next(picture(k, m));
    if (!p) { lost ??= k; continue; }
    last = p;
    off.place = Math.max(off.place, Math.hypot(p.x - m.x, p.y - m.y)); off.size = Math.max(off.size, Math.abs(p.size / m.size - 1)); off.turn = Math.max(off.turn, Math.abs(p.turn - m.turn));
  }
  return { ...off, last, lost };
}

test('a thing is followed as it moves, grows and turns, over a ground that goes another way', () => {
  const off = run(60, (k) => ({ x: 80 + k * 1.1, y: 68 + 9 * Math.sin(k / 9), size: 1 + k * 0.005, turn: k * 0.4 }));
  assert.ok(off.place < 0.3 && off.size < 0.01 && off.turn < 0.5, JSON.stringify(off));
});

test('a fast one is found again, and the light changing on it is not it moving', () => {
  const fast = run(22, (k) => ({ x: 45 + k * 7, y: 50 + k * 1.5, size: 1, turn: 0 }));
  assert.ok(fast.place < 0.3 && fast.lost == null, JSON.stringify(fast));
  const dim = run(50, (k) => ({ x: 100 + k * 0.6, y: 68, size: 1, turn: 0, light: 1 - 0.35 * Math.sin(k / 8) }));
  assert.ok(dim.place < 0.5 && dim.size < 0.02, JSON.stringify(dim));
});

test('something passing before it does not take it along', () => {
  const off = run(70, (k) => ({ x: 120, y: 68, size: 1, turn: 0, bar: 20 + k * 3 }));
  assert.equal(off.lost, null);
  assert.ok(Math.hypot(off.last.x - 120, off.last.y - 68) < 1.5, JSON.stringify(off));
});

test('one that goes out of the picture is lost, and a plain wall gives nothing to follow', () => {
  const off = run(60, (k) => ({ x: 120 + k * 5, y: 68, size: 1, turn: 0 }));
  assert.ok(off.lost != null && off.lost > 15, JSON.stringify(off));
  const plain = { w: W, h: H, v: new Float32Array(W * H).fill(120) };
  assert.equal(follow(plain, { x: 120, y: 68, hw: 30, hh: 23 }).points, 0);
});

test('the same pictures say the same, every time', () => {
  const move = (k) => ({ x: 90 + k, y: 60, size: 1, turn: k * 0.2 });
  assert.deepEqual(run(12, move), run(12, move));
});
