// A clip whose speed changes, exported: each frame of the film shows the second of the file the curve says, and the
// sound under it is that second's; in a video, in a sound of its own, and in another editor's timeline.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { createExports } from '../server/exports.mjs';
import { clipSpan, filmHtml, playedAt } from './film-doc.mjs';
import { render } from './render.mjs';
import { curveAverage } from './speed-curve.mjs';

const need = { skip: spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status !== 0 && 'no ffmpeg', timeout: 300_000 };
const FPS = 25, W = 64, H = 36;
const CURVE = [[1, 1], [2.5, 4], [3.5, 0.5], [4.5, 0.5], [7, 3]];
const speed = Number(curveAverage(CURVE, 1, 7).toFixed(4));
let scratch, root;

before(() => {
  if (need.skip) return;
  scratch = mkdtempSync(join(tmpdir(), 'of-curve-render-'));
  process.env.OPENFILM_HOME = join(scratch, 'home');
  process.env.OPENFILM_EXPORTS = join(scratch, 'exports');
  root = join(scratch, 'film');
  mkdirSync(root);
  /* each picture says its number, ones on the left and tens on the right, each digit a light of its own; the tone
     rises by 100 Hz a second, so its pitch says its second */
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `nullsrc=s=${W}x${H}:r=${FPS}:d=8,format=gray,geq=lum='if(lt(X,W/2),30+mod(N,10)*20,30+floor(N/10)*8)'`, '-f', 'lavfi', '-i', "aevalsrc='0.4*sin(2*PI*(300*t+50*t*t))':s=48000:d=8",
    '-c:v', 'libx264', '-qp', '1', '-g', '10', '-pix_fmt', 'yuv420p', '-c:a', 'pcm_s16le', join(root, 'rising.mov')]);
});
after(() => { if (scratch) rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

/** The number each picture of a video says. */
function numbers(file) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:v:0', '-vf', `scale=${W}:${H}:flags=neighbor:out_range=limited,format=yuv420p,extractplanes=y`, '-f', 'rawvideo', '-'], { maxBuffer: 1 << 28 });
  const n = W * H, light = (i, x0) => { let sum = 0; for (let y = 8; y < H - 8; y++) for (let x = x0 + 8; x < x0 + W / 2 - 8; x++) sum += raw[i * n + y * W + x]; return sum / ((H - 16) * (W / 2 - 16)); };
  return Array.from({ length: raw.length / n }, (_, i) => [light(i, 0), light(i, W / 2)]);
}
/** The second of the file whose tone is heard `at` seconds into a file's sound. */
function tones(file) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:a:0', '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { maxBuffer: 1 << 28 });
  const x = new Float32Array(new Uint8Array(raw).buffer);
  return (at) => {
    const rises = [];
    for (let i = Math.round(at * 48000) - 1200 + 1; i < Math.round(at * 48000) + 1200; i++) if (x[i - 1] < 0 && x[i] >= 0) rises.push(i - x[i] / (x[i] - x[i - 1]));
    return ((rises.length - 1) * 48000 / (rises.at(-1) - rises[0]) - 300) / 100;
  };
}
/** Frames and sound of `file` from film second `at` on, against what the clip shows there. */
function follows(file, clip, at, why, slack = 0.6) {
  const own = numbers(join(root, 'rising.mov')), drawn = numbers(file), heard = tones(file);
  const which = ([ones, tens]) => { let best = 0, far = Infinity; own.forEach(([a, b], i) => { const d = Math.abs(a - ones) + 2 * Math.abs(b - tens); if (d < far) { far = d; best = i; } }); return best; };
  const span = clipSpan(clip, 8);
  const first = Math.round(at * FPS), count = Math.floor(span.length * FPS);
  assert.ok(drawn.length >= first + count, `${why}: ${drawn.length} frames, ${first + count} wanted`);
  for (let i = 1; i < count - 1; i++) {
    /* the picture on screen at its moment: the one that began last before it */
    const want = playedAt(span, i / FPS, clip.reverse) * FPS, shown = which(drawn[first + i]);
    assert.ok(Math.abs(shown + 0.5 - want) < slack, `${why}: frame ${i} shows picture ${shown} of the file, at its ${want.toFixed(2)}`);
  }
  for (let t = 0.1; t < span.length - 0.1; t += 0.13) {
    const want = playedAt(span, t, clip.reverse);
    assert.ok(Math.abs(heard(at + t) - want) < 0.08, `${why}: at ${t.toFixed(2)} s the sound of ${heard(at + t).toFixed(3)} s, not ${want.toFixed(3)} s`);
  }
}

for (const reverse of [false, true]) {
  test(`a video follows the curve frame by frame, its sound with it${reverse ? ', backwards' : ''}`, need, async () => {
    const clip = { id: 'v', src: 'rising.mov', at: 0.4, time: [1, 7], speed, speedCurve: CURVE, ...(reverse ? { reverse: true } : {}) };
    writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: W, h: H }, tracks: [{ clips: [clip] }] }));
    const out = join(scratch, `film-${reverse}.mov`);
    await render([root], { out, fps: FPS, workers: 1, onProgress() {}, format: { video: ['-c:v', 'libx264', '-qp', '0'], pix: 'format=yuv420p', tag: [] } });
    follows(out, clip, 0.4, 'the film');
  });
}

test('a sound follows it under a picture that does not', need, async () => {
  const clip = { id: 's', src: 'rising.mov', sound: true, at: 0.2, time: [1, 7], speed, speedCurve: CURVE };
  writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: W, h: H }, tracks: [{ clips: [clip] }] }));
  const out = join(scratch, 'sound.mov');
  await render([root], { out, fps: FPS, workers: 1, onProgress() {} });
  const heard = tones(out), span = clipSpan(clip, 8);
  for (let t = 0.1; t < span.length - 0.1; t += 0.13) assert.ok(Math.abs(heard(0.2 + t) - playedAt(span, t)) < 0.08, `at ${t.toFixed(2)} s: ${heard(0.2 + t)} for ${playedAt(span, t)}`);
});

test('another editor\'s timeline has the clip drawn as it plays, and its sound as it is heard', need, async () => {
  const clip = { id: 'v', src: 'rising.mov', at: 0.4, time: [1, 7], speed, speedCurve: CURVE };
  writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: W, h: H }, tracks: [{ clips: [clip] }] }));
  const exports = createExports({ drafts: () => null });
  const job = exports.start({ id: 'p', name: 'Curve', path: root }, { kind: 'nle', app: 'premiere', fps: FPS });
  for (const until = Date.now() + 200_000; ;) {
    const state = exports.list('p').find((j) => j.id === job.id);
    if (['done', 'failed', 'cancelled'].includes(state.status)) { assert.equal(state.status, 'done', state.error); job.out = state.out; break; }
    assert.ok(Date.now() < until, 'the export did not end');
    await new Promise((done) => setTimeout(done, 50));
  }
  const folder = statSync(job.out).isDirectory() ? job.out : dirname(job.out);
  const files = readdirSync(folder, { recursive: true }).map((f) => join(folder, String(f)));
  const picture = files.find((f) => /^v\.mov$/.test(basename(f))), sound = files.find((f) => /\.wav$/.test(f));
  assert.ok(picture && sound, files.join('\n'));
  const both = join(scratch, 'both.mov');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', picture, '-i', sound, '-map', '0:v:0', '-map', '1:a:0', '-c', 'copy', both]);
  /* its length there is a whole number of the timeline's frames */
  follows(both, clip, 0, 'the timeline', 1.1);
});
