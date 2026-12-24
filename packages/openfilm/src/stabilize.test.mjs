import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MAX_ZOOM, motionOf, readSteady, smoothSeconds, steadyFilter, steadyName, steadyPlan } from './stabilize.mjs';
import { gradedCopies, gradeKey, gradeSoon } from './seekable.mjs';

let ffmpeg = true;
try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); } catch { ffmpeg = false; }

/**
 * A shot 640 × 360 of a detailed picture, four seconds at 30 fps: the camera panning slowly (`pan` px a second), and
 * shaking across, down and turning as `shake` says (0: still).
 */
function shot(dir, name, { pan = 20, shake = 1 } = {}) {
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'mandelbrot=s=1600x900:end_pts=1', '-frames:v', '1', join(dir, 'scene.png')]);
  const k = shake;
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-loop', '1', '-i', join(dir, 'scene.png'), '-t', '4', '-r', '30', '-vf',
    `rotate=a='${0.012 * k}*sin(t*9)+${0.006 * k}*sin(t*23)':c=black,crop=w=640:h=360:x='400+${pan}*t+${14 * k}*sin(t*7)+${9 * k}*sin(t*17)':y='250+${10 * k}*sin(t*11)+${6 * k}*sin(t*19)'`,
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '16', join(dir, name)]);
  return join(dir, name);
}

/** How unsteady a measured motion is: the mean change of its move from frame to frame (px), and its turns (radians). */
function jerk({ w, h, moves }) {
  let across = 0, turn = 0;
  for (let i = 2; i < moves.length; i++) {
    across += Math.hypot((moves[i][0] - moves[i - 1][0]) * w, (moves[i][1] - moves[i - 1][1]) * h);
    turn += Math.abs(moves[i][2]);
  }
  return { across: across / (moves.length - 2), turn };
}

test('a steadying is said and read back as a copy\'s key and a request say it', () => {
  assert.equal(steadyName({ strength: 50, crop: true }), '50');
  assert.equal(steadyName({ strength: 7, crop: false }), '7 uncropped');
  assert.deepEqual(readSteady('50'), { strength: 50, crop: true });
  assert.deepEqual(readSteady('7 uncropped'), { strength: 7, crop: false });
  assert.equal(readSteady('0'), null);
  assert.equal(readSteady('101'), null);
  assert.equal(readSteady(''), null);
  assert.ok(smoothSeconds(1) < 0.1 && smoothSeconds(100) > 1.5, 'a strength is how long the path is smoothed over');
});

test('a shaky shot is steadied by its own measured motion, its pan kept, no edge shown when cropped (#674)', { skip: !ffmpeg && 'no ffmpeg', timeout: 120_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-steady-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const shaky = shot(dir, 'shaky.mp4');
  const motion = await motionOf(shaky);
  assert.equal(motion.w, 640);
  assert.equal(motion.h, 360);
  assert.equal(motion.times.length, 120);
  assert.equal(motion.moves.length, 120);
  /* the pan: 20 px a second, two thirds of a px a frame, rightward (the picture moves left) */
  const across = motion.moves.slice(1).reduce((s, [x]) => s + x * 640, 0) / 119;
  assert.ok(Math.abs(across + 20 / 30) < 0.25, `the pan measured: ${across}`);
  const before = jerk(motion);
  for (const crop of [true, false]) {
    const plan = steadyPlan(motion, { strength: 60, crop });
    if (crop) assert.ok(plan.zoom > 1 && plan.zoom <= MAX_ZOOM && plan.pad === 1, `enlarged: ${plan.zoom}`);
    else assert.ok(plan.zoom === 1 && plan.pad > 1, `given room: ${plan.pad}`);
    const { filter, commands } = steadyFilter(motion, plan, { file: 'steady.cmd' });
    writeFileSync(join(dir, 'steady.cmd'), commands);
    const out = join(dir, `out-${crop}.mp4`);
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', shaky, '-fps_mode', 'passthrough', '-vf', filter, '-c:v', 'libx264', '-crf', '16', '-pix_fmt', 'yuv420p', out], { cwd: dir });
    const after = await motionOf(out);
    assert.equal(after.times.length, 120, 'every frame, at its time');
    assert.equal(after.w, 640, 'its own size');
    const steadied = jerk(after);
    assert.ok(steadied.across < before.across / 3, `shake across taken out (${crop ? 'cropped' : 'uncropped'}): ${before.across.toFixed(2)} → ${steadied.across.toFixed(2)}`);
    assert.ok(steadied.turn < before.turn / 2, `turning taken out: ${before.turn.toFixed(3)} → ${steadied.turn.toFixed(3)}`);
    /* still panning */
    const pan = after.moves.slice(1).reduce((s, [x]) => s + x * 640, 0) / 119;
    assert.ok(pan < -0.4, `the pan kept: ${pan}`);
    if (crop) {
      /* each frame's corners are the picture, not black */
      const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-vf', 'scale=64:36,format=gray', '-f', 'rawvideo', '-']);
      let darkest = 255;
      for (let f = 0; f < raw.length / (64 * 36); f++) {
        for (const at of [0, 63, 35 * 64, 35 * 64 + 63]) darkest = Math.min(darkest, raw[f * 64 * 36 + at]);
      }
      assert.ok(darkest > 40, `no black corner: ${darkest}`);
    }
  }
});

test('a shot without shake is left as it is', { skip: !ffmpeg && 'no ffmpeg', timeout: 120_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-steady-still-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const motion = await motionOf(shot(dir, 'still.mp4', { pan: 0, shake: 0 }));
  const plan = steadyPlan(motion, { strength: 100, crop: true });
  assert.ok(plan.zoom < 1.01, `not enlarged: ${plan.zoom}`);
  assert.ok(Math.max(...plan.x.map(Math.abs), ...plan.y.map(Math.abs)) < 0.003, 'not moved');
});

test('a steadied copy has a key of its own, by its strength and crop, and is made and found again (#674)', { skip: !ffmpeg && 'no ffmpeg', timeout: 120_000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-steady-copy-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = shot(root, 'shaky.mp4');
  const plain = gradeKey(file, []);
  const steady = gradeKey(file, [], false, null, { steady: { strength: 50, crop: true } });
  assert.ok(steady && plain && steady !== plain);
  assert.notEqual(gradeKey(file, [], false, null, { steady: { strength: 51, crop: true } }), steady);
  assert.notEqual(gradeKey(file, [], false, null, { steady: { strength: 50, crop: false } }), steady);
  assert.equal(gradeKey(file, [], false, null, null), plain, 'none: named as before');

  /* the preview asks: begun, said to be made, then where it is */
  const first = gradeSoon(file, [], root, [0.5, 3.5], { steady: { strength: 50, crop: true } });
  assert.ok(first && 'making' in first);
  let said = first;
  for (let i = 0; i < 600 && said && 'making' in said; i++) {
    await new Promise((r) => setTimeout(r, 100));
    said = gradeSoon(file, [], root, [0.5, 3.5], { steady: { strength: 50, crop: true } });
  }
  assert.ok(said && 'key' in said, 'made');
  assert.equal(said.from, 0, 'of the part played, from its first whole second before it');
  const kept = readdirSync(join(root, '.openfilm', 'cache', 'seek'));
  assert.ok(kept.some((f) => /^motion-[0-9a-f]{16}\.json$/.test(f)), `its motion kept: ${kept}`);
  assert.ok(kept.some((f) => /^steady-[0-9a-f]{16}\.cmd$/.test(f)), 'its commands kept');
  /* another strength: the motion measured once, a copy of its own */
  const copies = await gradedCopies([{ file, luts: [], range: { from: 0, to: 5 }, treat: { steady: { strength: 90, crop: false } } }], root);
  assert.equal(copies.size, 1);
  assert.equal(readdirSync(join(root, '.openfilm', 'cache', 'seek')).filter((f) => /^motion-[0-9a-f]{16}\.json$/.test(f)).length, 1, 'measured once');
  const motion = await motionOf([...copies.values()][0]);
  assert.ok(motion.times.length >= 120, 'the part copied, every frame');
});
