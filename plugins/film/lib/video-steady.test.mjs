import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { motionOf } from 'openfilm/kernel/stabilize';
import { filmHtml, steadyOf } from './film-doc.mjs';
import { filmGrades } from './film-videos.mjs';
import { render } from './render.mjs';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

/** A folder with a shaky shot (640 × 360, 3 s) and a film of it, steadied as `style` says or not. */
function project(style) {
  const dir = mkdtempSync(join(tmpdir(), 'of-video-steady-'));
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'mandelbrot=s=1600x900:end_pts=1', '-frames:v', '1', join(dir, 'scene.png')]);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-loop', '1', '-i', join(dir, 'scene.png'), '-t', '3', '-r', '30', '-vf',
    "rotate=a='0.012*sin(t*9)':c=black,crop=w=640:h=360:x='400+20*t+14*sin(t*7)+9*sin(t*17)':y='250+10*sin(t*11)+6*sin(t*19)'",
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '16', join(dir, 'shaky.mp4')]);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [{ id: 'shot', src: 'shaky.mp4', time: [0, 3], ...(style ? { style } : {}) }] }] }));
  return dir;
}

/** The mean change of a video's move from frame to frame, in px. */
async function shake(file) {
  const { w, h, moves } = await motionOf(file);
  let sum = 0;
  for (let i = 2; i < moves.length; i++) sum += Math.hypot((moves[i][0] - moves[i - 1][0]) * w, (moves[i][1] - moves[i - 1][1]) * h);
  return sum / (moves.length - 2);
}

test('a clip\'s steadying is read from its style, a video\'s alone (#674)', () => {
  assert.deepEqual(steadyOf({ src: 'a.mp4', style: '--of-stabilize: 50' }), { strength: 50, crop: true });
  assert.deepEqual(steadyOf({ src: 'a.mp4', style: '--of-stabilize: 140; --of-stabilize-crop: none' }), { strength: 100, crop: false });
  assert.equal(steadyOf({ src: 'a.mp4', style: '--of-stabilize: 0' }), null);
  assert.equal(steadyOf({ src: 'a.mp4', style: 'opacity: .5' }), null);
  assert.equal(steadyOf({ src: 'a.png', style: '--of-stabilize: 50' }), null, 'a still has no camera moving');
  assert.equal(steadyOf({ src: 'page.html', style: '--of-stabilize: 50' }), null);
});

test('a steadied clip asks for its copy as a graded one does, by its strength (#674)', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000 }, () => {
  const dir = project('--of-stabilize: 60; --of-stabilize-crop: none');
  try {
    const [grade, ...more] = filmGrades(dir, 'film.html');
    assert.equal(more.length, 0);
    assert.deepEqual(grade.luts, []);
    assert.deepEqual(grade.treat, { steady: { strength: 60, crop: false } });
    assert.deepEqual(grade.range, { from: 0, to: 4 });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

for (const compose of [false, true]) {
  test(`a steadied clip exports steady${compose ? ', composed' : ''} (#674)`, { skip: !hasFfmpeg && 'no ffmpeg', timeout: 180_000 }, async () => {
    const steady = project('--of-stabilize: 60');
    const plain = project();
    try {
      const quiet = { fps: 30, workers: 1, hardware: false, compose, onProgress() {} };
      const a = await render([steady], { ...quiet, out: join(steady, 'cut.mp4') });
      const b = await render([plain], { ...quiet, out: join(plain, 'cut.mp4') });
      const [steadied, shaky] = [await shake(a.out), await shake(b.out)];
      assert.ok(shaky > 2, `the shot shakes: ${shaky}`);
      assert.ok(steadied < shaky / 3, `steadied in the export: ${shaky.toFixed(2)} → ${steadied.toFixed(2)}`);
    } finally {
      rmSync(steady, { recursive: true, force: true });
      rmSync(plain, { recursive: true, force: true });
    }
  });
}
