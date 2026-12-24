/* What is followed in a real video file: read by ffmpeg, both ways from the moment it is shown at, and how it ends. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { followed, followSize } from './follow.mjs';

const root = mkdtempSync(join(tmpdir(), 'of-follow-'));
mkdirSync(join(root, 'media'));
after(() => rmSync(root, { recursive: true, force: true }));

const W = 640, H = 360, FPS = 25;
/* a patterned square that goes over a patterned ground: its middle in px at a second */
const where = (t) => ({ x: 170 + 60 * t, y: 180 + 40 * Math.sin(t * 1.6) });
function numbers(seed) { let s = seed; return () => { s = (s * 48271) % 2147483647; return s / 2147483647; }; }
const cells = (seed, n) => { const r = numbers(seed); return Array.from({ length: n * n }, () => 40 + r() * 170); };
const thing = cells(5, 16), ground = cells(11, 64);
function video(name, seconds, place = where, extra = []) {
  const n = Math.round(seconds * FPS), all = Buffer.alloc(W * H * n);
  for (let k = 0; k < n; k += 1) {
    const m = place(k / FPS);
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
      const u = x - m.x + 60, v = y - m.y + 60;
      all[k * W * H + y * W + x] = u >= 0 && u < 120 && v >= 0 && v < 120 ? thing[((v / 7.5) | 0) * 16 + ((u / 7.5) | 0)] : ground[((y / 12) | 0) * 64 + ((x / 12) | 0)] * 0.5 + 60;
    }
  }
  const made = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${W}x${H}`, '-r', String(FPS), '-i', 'pipe:0', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-pix_fmt', 'yuv420p', ...extra, join(root, 'media', name)], { input: all, maxBuffer: 1 << 28 });
  assert.equal(made.status, 0, String(made.stderr));
  return `media/${name}`;
}
const box = (t, place = where) => { const m = place(t); return { x: (m.x / W) * 100, y: (m.y / H) * 100, w: (110 / W) * 100, h: (110 / H) * 100, turn: 0, round: false }; };

test('it is found in every picture, on from the moment it was shown at and back from it', async () => {
  const rel = video('goes.mp4', 5), places = [];
  const end = await followed(root, rel, { at: 2, from: 0.4, to: 4.4, region: box(2) }, (some) => places.push(...some));
  assert.deepEqual(end, { end: 'over', back: 'over' });
  const times = places.map((p) => p.t).sort((a, b) => a - b);
  assert.ok(Math.abs(times[0] - 0.4) < 0.05 && Math.abs(times.at(-1) - 4.4) < 0.05, `${times[0]} ${times.at(-1)}`);
  assert.equal(new Set(times.map((t) => Math.round(t * FPS))).size, times.length, 'each picture once');
  assert.equal(times.length, 101);
  for (const p of places) {
    const m = where(p.t);
    assert.ok(Math.hypot((p.x / 100) * W - m.x, (p.y / 100) * H - m.y) < 1.2, `at ${p.t}: ${(p.x / 100) * W}, ${(p.y / 100) * H} and not ${m.x}, ${m.y}`);
    assert.ok(Math.abs(p.size - 1) < 0.02 && Math.abs(p.turn) < 1, `at ${p.t}: ${p.size}, ${p.turn}`);
  }
});

test('one that goes out of the picture is said to be lost, and what was found stays', async () => {
  const out = (t) => ({ x: 420 + 160 * t, y: 180 }), rel = video('out.mp4', 3, out), places = [];
  const end = await followed(root, rel, { at: 0, from: 0, to: 3, region: box(0, out) }, (some) => places.push(...some));
  assert.equal(end.end, 'lost');
  assert.ok(places.length > 15 && Math.max(...places.map((p) => p.t)) < 2.2);
  for (const p of places) assert.ok(Math.hypot((p.x / 100) * W - out(p.t).x, (p.y / 100) * H - 180) < 3, `at ${p.t}: ${p.x}, ${p.y}`);
});

test('a plain picture gives nothing to follow; what is asked wrongly is refused; and it can be stopped', async () => {
  const made = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=gray:s=320x180:r=25:d=2', '-pix_fmt', 'yuv420p', join(root, 'media', 'plain.mp4')]);
  assert.equal(made.status, 0);
  assert.equal((await followed(root, 'media/plain.mp4', { at: 1, from: 0, to: 2, region: box(0) }, () => {})).end, 'plain');
  await assert.rejects(followed(root, 'media/plain.mp4', { at: 3, from: 0, to: 2, region: box(0) }, () => {}), { status: 400 });
  await assert.rejects(followed(root, 'media/none.mp4', { at: 1, from: 0, to: 2, region: box(0) }, () => {}), { status: 404 });
  const stop = new AbortController(), rel = video('long.mp4', 6);
  const going = followed(root, rel, { at: 0, from: 0, to: 6, region: box(0) }, () => stop.abort(), stop.signal);
  await assert.rejects(going, { name: 'AbortError' });
});

test('a small thing is looked at on larger pictures, never larger than the video', () => {
  const region = { x: 50, y: 50, w: 40, h: 40, turn: 0, round: false };
  assert.deepEqual(followSize(1920, 1080, region), { w: 480, h: 270 });
  assert.ok(followSize(1920, 1080, { ...region, w: 6, h: 6 }).w > 1000);
  assert.deepEqual(followSize(320, 180, { ...region, w: 2, h: 2 }), { w: 320, h: 180 });
  assert.deepEqual(followSize(1080, 1920, region), { w: 270, h: 480 });
});
