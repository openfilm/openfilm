import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BrowserPool } from '../lib/browser-pool.mjs';
import { filmHtml } from '../lib/film-doc.mjs';
import { FilmPage } from '../lib/host.mjs';
import { AS_DRAWN, render } from '../lib/render.mjs';

const skip = process.platform !== 'win32' || !['ffmpeg', 'ffprobe'].every(tool =>
  spawnSync(tool, ['-version'], { windowsHide: true }).status === 0);

test('Windows isolated draft video reuses one tab and matches the complete transparent frame sequence', {
  skip, timeout: 90_000,
}, async t => {
  const root = mkdtempSync(join(tmpdir(), 'openfilm-draft-video-'));
  const dir = join(root, '.openfilm', 'cache', 'export', 'clip-test');
  const browsers = new BrowserPool();
  t.after(async () => {
    await browsers.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  mkdirSync(dir, { recursive: true });
  const w = 192, h = 108;
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `testsrc2=size=${w}x${h}:rate=30:duration=1`,
    '-c:v', 'libx264', '-threads', '1', '-pix_fmt', 'yuv420p', join(root, 'take.mp4')], { windowsHide: true });
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w, h }, tracks: [{ clips: [{
    id: 'take', src: '../../../../take.mp4', time: [.433, .753],
    style: 'filter: brightness(.85); clip-path: circle(47px at 50% 50%)',
  }] }] }));
  const options = { root, browsers, workers: 1, silent: true, alpha: true, fps: 25, format: AS_DRAWN,
    dependencies: true, onProgress() {} };
  const open = t.mock.method(FilmPage, 'open');
  const original = await render([dir], { ...options, holdStill: true, out: join(root, 'original.mov') });
  assert.equal(open.mock.callCount(), 2);
  assert.equal(original.heldFrames ?? 0, 0);
  open.mock.resetCalls();
  const seek = t.mock.method(FilmPage.prototype, 'seek');
  const draft = await render([dir], { ...options, draftVideo: true, out: join(root, 'draft.mov') });
  assert.equal(open.mock.callCount(), 1);
  assert.equal(draft.drawing.keysMs, 0);
  assert.equal(draft.drawing.captures, original.drawing.captures);
  assert.deepEqual(seek.mock.calls.map(c => c.arguments).filter(([t]) => t === 0),
    [[0, { preview: true }], [0, { sample: 0, samples: 1 }]], 'the output frame gets its own exact seek');
  assert.equal(draft.cacheable, original.cacheable);
  assert.deepEqual(draft.dependencySignatures, original.dependencySignatures);
  const pixels = file => execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-pix_fmt', 'rgba',
    '-f', 'rawvideo', '-'], { windowsHide: true });
  const actual = pixels(draft.out);
  assert.equal(actual.length, w * h * 4 * 8);
  assert.equal(actual[3], 0);
  assert.equal(actual[(w * (h / 2) + w / 2) * 4 + 3], 255);
  assert.ok(actual.equals(pixels(original.out)), 'trim, moving picture, filtered colors and alpha match on every frame');
});
