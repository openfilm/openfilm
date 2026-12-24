// What is done to a video clip's picture (SPEC.md --of-denoise, --of-deflicker, --of-motion-blur, --of-slow-motion): read
// from its style, asked of the host as the page asks it, and there in the export, composed or drawn by the browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmHtml, treatAsk, treatAsked, treatOf } from './film-doc.mjs';
import { filmGrades } from './film-videos.mjs';
import { render } from './render.mjs';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const W = 320, H = 180;
const ff = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { maxBuffer: 1 << 28 });
/** A video's frames, gray, each W × H bytes. */
function grays(file) {
  const all = ff('-i', file, '-vf', `scale=${W}:${H},format=gray`, '-f', 'rawvideo', '-'), out = [];
  for (let at = 0; at + W * H <= all.length; at += W * H) out.push(all.subarray(at, at + W * H));
  return out;
}
const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;

test('what is done to a picture is read from its style, a video\'s alone', () => {
  const of = (style, more = {}) => treatOf({ src: 'a.mp4', style, ...more });
  assert.deepEqual(of('--of-denoise: 40; --of-deflicker: on'), { denoise: 40, deflicker: true });
  assert.deepEqual(of('--of-stabilize: 50; --of-motion-blur: 140'), { steady: { strength: 50, crop: true }, blur: 100 });
  assert.equal(of('--of-denoise: 0; --of-deflicker: off; --of-motion-blur: none'), null);
  assert.equal(of('opacity: .5'), null);
  assert.equal(treatOf({ src: 'a.png', style: '--of-denoise: 40' }), null, 'a still has no frames beside it');
  /* the frames in between belong to what plays slowly, and how fast it plays goes with them */
  assert.equal(of('--of-slow-motion: flow'), null);
  assert.equal(of('--of-slow-motion: flow', { speed: 2 }), null);
  assert.equal(of('--of-slow-motion: often', { speed: 0.5 }), null);
  assert.deepEqual(of('--of-slow-motion: flow', { speed: 0.5 }), { slow: 'flow', speed: 0.5 });
  assert.deepEqual(of('--of-motion-blur: 50', { speed: 4 }), { blur: 50, speed: 4 });
  assert.deepEqual(of('--of-denoise: 50', { speed: 4 }), { denoise: 50 }, 'nothing of its speed where it changes nothing');
  /* a curve's speeds as the clip plays them: brought to its own average */
  const curve = [[0, 1], [2, 1]];
  assert.deepEqual(of('--of-slow-motion: blend', { speed: 0.5, speedCurve: curve, time: [0, 2] }), { slow: 'blend', curve: [[0, 0.5], [2, 0.5]] });
  assert.equal(of('--of-slow-motion: blend', { speed: 1, speedCurve: curve, time: [0, 2] }), null);
});

test('the page asks the host for it as the renderer reads it', () => {
  for (const treat of [
    null, { denoise: 40 }, { steady: { strength: 50, crop: true } }, { steady: { strength: 7, crop: false }, denoise: 1, deflicker: true, blur: 100, slow: 'flow', speed: 0.35 },
    { slow: 'blend', curve: [[0, 1], [1.25, 0.2], [3.333, 4.5]] }, { blur: 30, speed: 2.5 },
  ]) assert.deepEqual(treatAsked(new URLSearchParams(treatAsk(treat))), treat);
  /* anything else asked is nothing */
  assert.equal(treatAsked(new URLSearchParams('denoise=900&blur=-3&slow=yes&deflicker=1&speed=2')), null);
  assert.deepEqual(treatAsked(new URLSearchParams('blur=20&curve=1 2,0 3&speed=0')), { blur: 20 });
});

/** A folder with `scene.mp4` and the film of it. @param {string[]} scene ffmpeg's input and filters */
function project(scene, clip) {
  const dir = mkdtempSync(join(tmpdir(), 'of-video-treat-'));
  ff(...scene, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '10', join(dir, 'scene.mp4'));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: W, h: H }, tracks: [{ clips: [{ id: 'shot', src: 'scene.mp4', time: [0, 1], ...clip }] }] }));
  return dir;
}
async function exported(scene, clip, compose) {
  const dir = project(scene, clip);
  try {
    return grays((await render([dir], { fps: 30, workers: 1, hardware: false, compose, onProgress() {}, out: join(dir, 'cut.mp4') })).out);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const still = ['-f', 'lavfi', '-i', `gradients=s=${W}x${H}:r=30:d=1:speed=0.00001:c0=0x203040:c1=0xb0a080:n=2:seed=3`];
/* a bright bar on a dark ground, 8 px further each frame */
const bar = ['-f', 'lavfi', '-i', `color=0x101010:s=${W}x${H}:r=30:d=1`, '-f', 'lavfi', '-i', `color=0xe0e0e0:s=40x${H}:r=30:d=1`, '-filter_complex', "[0][1]overlay=x='20+8*n':y=0"];
/** Where the bar is in a frame: the middle of its light, and how many px of its row are neither bright nor dark. */
function barOf(frame) {
  let sum = 0, at = 0, soft = 0;
  for (let x = 0; x < W; x++) { const v = frame[90 * W + x] - 16; if (v > 20) { sum += v; at += v * x; } if (v > 30 && v < 170) soft++; }
  return { x: at / sum, soft };
}

test('a film\'s treated clips are asked for with what is done to them', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000 }, () => {
  const dir = project(still, { style: '--of-denoise: 40; --of-slow-motion: flow', speed: 0.5 });
  try {
    const [grade, ...more] = filmGrades(dir, 'film.html');
    assert.equal(more.length, 0);
    assert.deepEqual(grade.treat, { denoise: 40, slow: 'flow', speed: 0.5 });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

for (const compose of [false, true]) {
  const how = { skip: !hasFfmpeg && 'no ffmpeg', timeout: 240_000 }, as = compose ? ', composed' : ', drawn by the browser';

  test(`the noise is out of the export${as}`, how, async () => {
    const noisy = [...still, '-vf', 'noise=alls=16:allf=t+u'];
    /* what changes from one frame to the next of a picture that stands still is its noise */
    const noise = (frames) => mean(frames.slice(2).map((f, i) => { let sum = 0; for (let k = 0; k < f.length; k += 7) sum += Math.abs(f[k] - frames[i + 1][k]); return sum / (f.length / 7); }));
    const before = noise(await exported(noisy, {}, compose)), after = noise(await exported(noisy, { style: '--of-denoise: 60' }, compose));
    assert.ok(before > 2, `the shot is noisy: ${before}`);
    assert.ok(after < before / 3, `${before.toFixed(2)} → ${after.toFixed(2)}`);
  });

  test(`a flickering light is even in the export${as}`, how, async () => {
    const flicker = [...still, '-vf', "eq=brightness='0.06*sin(n*2.1)':eval=frame"];
    const swing = (frames) => { const light = frames.map((f) => mean(Array.from(f.filter((_, i) => i % 97 === 0)))); return mean(light.slice(1).map((v, i) => Math.abs(v - light[i]))); };
    const before = swing(await exported(flicker, {}, compose)), after = swing(await exported(flicker, { style: '--of-deflicker: on' }, compose));
    assert.ok(before > 4, `the light flickers: ${before}`);
    assert.ok(after < before / 3, `${before.toFixed(2)} → ${after.toFixed(2)}`);
  });

  test(`what moves is smeared in the export${as}`, how, async () => {
    const [sharp, smeared, more] = [await exported(bar, {}, compose), await exported(bar, { style: '--of-motion-blur: 50' }, compose), await exported(bar, { style: '--of-motion-blur: 100' }, compose)].map((f) => barOf(f[12]));
    assert.ok(sharp.soft <= 6, `sharp: ${sharp.soft} px`);
    assert.ok(smeared.soft >= sharp.soft + 6, `smeared along its way: ${sharp.soft} → ${smeared.soft} px`);
    assert.ok(more.soft > smeared.soft, `more, more: ${more.soft} px`);
    assert.ok(Math.abs(smeared.x - sharp.x) < 1.5, `where it was: ${sharp.x} → ${smeared.x}`);
  });

  test(`a slowed clip has frames in between in the export${as}`, how, async () => {
    const steps = (frames) => { const x = frames.slice(8, 60).map((f) => barOf(f).x); return x.slice(1).map((v, i) => v - x[i]); };
    const slow = { speed: 0.25 };
    const held = steps(await exported(bar, slow, compose)), flowed = steps(await exported(bar, { ...slow, style: '--of-slow-motion: flow' }, compose));
    assert.ok(held.filter((d) => Math.abs(d) < 0.3).length > held.length / 2, 'as it is, most frames are the one before again');
    assert.ok(flowed.every((d) => d > 0.8 && d < 3.4), `it goes on in each: ${flowed.map((d) => d.toFixed(1)).join(' ')}`);
  });
}
