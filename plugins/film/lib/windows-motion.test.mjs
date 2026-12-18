import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { render } from './render.mjs';
import { runsOf, patchBox, patchGraph } from './windows-motion.mjs';
import { tileLayout } from './windows-atlas.mjs';

const hasFFmpeg = spawnSync('ffmpeg', ['-version'], { windowsHide: true }).status === 0;
const rate = { num: 30000, den: 1001 };
const fps = '30000/1001';

test('CSS clock groups only consecutive poses at their actual offsets, with bounded work', () => {
  const ids = ['title'];
  assert.deepEqual(runsOf([...('A'.repeat(7) + 'B' + 'A'.repeat(4))], 47, ids), [
    { first: 47, count: 7, ids }, { first: 54, count: 1, ids }, { first: 55, count: 4, ids },
  ]);
  assert.equal(runsOf([], 0, ids), null);
  assert.equal(runsOf([...'AAABBBB'], 0, ids), null);
  const keys = Array.from({ length: 17 }, (_, i) => Array(5).fill(String(i))).flat();
  assert.equal(runsOf(keys.slice(0, 80), 0, ids).length, 16);
  assert.equal(runsOf(keys, 0, ids), null);
});

test('Windows patch bounds pad fractional edges, clip to the viewport and reject unsafe sizes', () => {
  const box = { x: 104.5, y: 713.25, width: 672, height: 208 };
  assert.deepEqual(patchBox(box, 1920, 1080), { x: 80, y: 688, width: 720, height: 256 });
  assert.deepEqual(patchBox({ x: -10, y: -4, width: 70, height: 58 }, 640, 360), { x: 0, y: 0, width: 80, height: 80 });
  assert.deepEqual(patchBox({ x: 586, y: 288, width: 90, height: 90 }, 640, 360), { x: 560, y: 272, width: 80, height: 88 });
  assert.equal(patchBox(box, 1919, 1080), null);
  assert.equal(patchBox(box, 1920, 1079), null);
  for (const invalid of [{ x: NaN }, { y: Infinity }, { width: 0 }, { height: -2 }, { x: 1930 }, { width: 1800, y: 0, height: 900 }]) {
    assert.equal(patchBox({ ...box, ...invalid }, 1920, 1080), null);
  }
});

test('Windows atlas packs four to eight aligned tiles without exceeding the visible surface', () => {
  const box = { x: 80, y: 688, width: 720, height: 256 };
  assert.deepEqual(tileLayout(box, 1920, 1080), {
    cols: 2, rows: 4, count: 8, region: { x: 0, y: 0, width: 1440, height: 1024 },
  });
  assert.equal(tileLayout({ ...box, width: 64, height: 64 }, 1920, 1080).count, 8);
  assert.equal(tileLayout({ ...box, height: 248 }, 1920, 1080), null);
  assert.equal(tileLayout({ ...box, width: 712 }, 1920, 1080), null);
  assert.equal(tileLayout(box, 1280, 720), null);
});

// Encode a position-dependent pattern in all three planes. Any shifted crop,
// swapped tile, wrong row order or stale chroma changes the reference bytes.
function planes(width, height, pixel) {
  const frame = Buffer.alloc(width * height * 3 / 2);
  let i = 0;
  for (const [plane, stride] of [1, 2, 2].entries()) {
    for (let y = 0; y < height; y += stride) for (let x = 0; x < width; x += stride) {
      frame[i++] = pixel(x, y, plane);
    }
  }
  return frame;
}

test('Windows patch graph reconstructs YUV planes at edges and trims the padded tile at 30000/1001', { skip: !hasFFmpeg }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-patch-'));
  try {
    const base = join(dir, 'background.yuv');
    const still = (x, y, p) => 17 * p + 7 * x + 13 * y;
    const moving = (x, y, p, f) => 83 * p + 5 * x + 9 * y + 31 * f;
    const input = size => ['-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-video_size', size, '-framerate', fps];
    const tiles = Buffer.concat([0, 4].map(first => planes(64, 64, (x, y, p) =>
      moving(x % 32, y % 32, p, first + Math.floor(x / 32) + 2 * Math.floor(y / 32)))));
    for (const [w, h, left, top] of [[96, 88, 32, 16], [96, 88, 0, 0], [32, 128, 0, 96], [128, 32, 96, 0]]) {
      const box = { x: left, y: top, width: 32, height: 32 };
      writeFileSync(base, planes(w, h, still));
      const graph = patchGraph(box, w, h, 7, rate, 'format=yuv420p', '2x2');
      const output = execFileSync('ffmpeg', ['-v', 'error', '-xerror', ...input('64x64'), '-i', '-',
        ...input(w + 'x' + h), '-i', base, '-filter_complex_threads', '1', '-filter_complex', graph,
        '-map', '[delivered]', '-r', fps, '-threads', '1', '-f', 'rawvideo', '-'],
      { input: tiles, windowsHide: true, timeout: 8000 });
      const expected = Buffer.concat(Array.from({ length: 7 }, (_, i) => planes(w, h, (x, y, p) =>
        x >= left && x < left + 32 && y >= top && y < top + 32 ? moving(x - left, y - top, p, i) : still(x, y, p))));
      assert.ok(output.equals(expected), graph);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

function frameHashes(file) {
  const text = execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-threads', '2', '-i', file, '-an',
    '-fps_mode', 'passthrough', '-threads', '1', '-f', 'framehash', '-hash', 'sha256', '-'],
  { encoding: 'utf8', windowsHide: true, timeout: 10000 });
  assert.match(text, /#tb 0: 1001\/30000/);
  const frames = text.trim().split(/\r?\n/).filter(line => !line.startsWith('#')).map(line => line.split(',').map(s => s.trim()));
  assert.equal(frames.length, 30);
  for (const [i, frame] of frames.entries()) assert.deepEqual(frame.slice(1, 4).map(Number), [i, i, 1]);
  return frames.map(frame => frame.at(-1));
}

for (const mode of ['tiles', 'steps', 'gradient']) {
  test('Windows ' + mode + ' keeps all 29.97 fps pictures and timestamps through a delayed reversing animation', {
    skip: process.platform !== 'win32' || !hasFFmpeg, timeout: 90000,
  }, async () => {
    const root = mkdtempSync(join(tmpdir(), 'of-css-motion-'));
    try {
      const ground = mode === 'tiles' ? '#16284a' : 'linear-gradient(125deg,#010518,#484685 58%,#e1b57c)';
      const style = mode === 'steps' ? '' : ' style="left:104px;top:119px;width:192px;height:96px"';
      const timeline = '<!doctype html><meta name="viewport" content="width=640,height=384">'
        + '<style>body{background:' + ground + '}</style><section><iframe src="card.html#t=0,1"' + style + '></iframe></section>';
      const timing = mode === 'steps' ? 'steps(4,end)' : 'linear';
      const size = mode === 'steps' ? 'width:640,height:384' : 'width:192,height:96';
      const card = '<!doctype html><style>body{margin:0;background:transparent;overflow:hidden}'
        + 'article{margin:12px;width:56px;height:64px;background:#f1ad45;animation:move .59s ' + timing
        + ' .15s infinite alternate-reverse both}@keyframes move{from{transform:translateX(0)}to{transform:translateX(106px)}}</style>'
        + '<article></article><script>window.film={' + size + ',duration:2,frame(t){}}</script>';
      writeFileSync(join(root, 'film.html'), timeline);
      writeFileSync(join(root, 'card.html'), card);
      const movie = compose => render([root], { timeline, compose, out: join(root, compose ? 'candidate.mp4' : 'reference.mp4'),
        fps: 29.97, workers: 1, silent: true, onProgress() {},
        format: { video: ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '0', '-threads', '2'], pix: 'format=yuv420p' } });
      const reference = await movie(false);
      const candidate = await movie(true);
      const frames = frameHashes(reference.out);
      assert.ok(new Set(frames).size >= (mode === 'steps' ? 4 : 16));
      assert.deepEqual(frameHashes(candidate.out), frames);
      const drawing = candidate.drawing;
      if (mode === 'tiles') {
        assert.equal(drawing.regionFrames, 30);
        assert.equal(drawing.sheets, 8);
        assert.ok(drawing.captures < 20);
      } else if (mode === 'steps') {
        // Both paths can agree on a stale compositor frame. Read the orange
        // card's left edge directly from a scanline against the dark gradient.
        // Backwards fill holds x = 12 + 106 until 150 ms, then the first
        // reverse step places it at x = 12 + 106 * 3/4 (a half pixel).
        const strip = execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-threads', '2', '-i', candidate.out, '-an',
          '-vf', 'crop=192:2:0:32,format=rgb24', '-frames:v', '6', '-fps_mode', 'passthrough', '-threads', '1', '-f', 'rawvideo', '-'],
        { windowsHide: true, timeout: 10000 });
        const stride = 192 * 2 * 3;
        assert.equal(strip.length, 6 * stride);
        const edges = Array.from({ length: 6 }, (_, i) => {
          for (let x = 0; x < 192; x++) if (strip[i * stride + x * 3] >= 180) return x;
          return -1;
        });
        assert.deepEqual(edges.slice(0, 5), [118, 118, 118, 118, 118]);
        assert.ok(Math.abs(edges[5] - 91.5) <= 0.5, 'first reverse step at x=' + edges[5]);
        assert.equal(new Set(frames.slice(0, 5)).size, 1);
        assert.notEqual(frames[4], frames[5]);
        assert.equal(drawing.eventFrames, 30);
        assert.ok(drawing.pageEvents >= 4 && drawing.pageEvents <= 7);
        assert.ok(drawing.captures < 20);
      } else {
        assert.equal(drawing.regionFrames, undefined);
        assert.equal(drawing.eventFrames, undefined);
        assert.ok(drawing.captures >= 30);
      }
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
}
