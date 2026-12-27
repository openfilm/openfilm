import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { intervals, readCutout, trackFrames, trackIdFor } from './track-cutout.mjs';
import { totalFrames, trackSpec, validTrack } from './vision-track.mjs';
import { VISION_MODELS } from './vision-models.mjs';

const encoders = spawnSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8', windowsHide: true }).stdout;
const need = { skip: !encoders && 'no ffmpeg' };
const ffmpeg = (args, input) => execFileSync('ffmpeg', ['-v', 'error', ...args], { input, windowsHide: true });
const key = frame => ({ frame, box: [0, 0, 1, 1] });
const bytes = 32 * 18 * 3;

// Every pixel in a lossless picture records its source index. Compare actual
// decoded pictures, not output timestamps (which are regular even on a miss).
function clip(t, fps, length, format = 'mkv') {
  const dir = mkdtempSync(join(tmpdir(), 'of-cutout-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'clip.' + format);
  const rgb = Buffer.alloc(length * bytes);
  for (let i = 0; i < length; i++) rgb.fill(i, i * bytes, (i + 1) * bytes);
  const codec = format === 'mkv' ? ['-c:v', 'ffv1', '-pix_fmt', 'bgr0'] : ['-c:v', 'libx264rgb', '-crf', '0'];
  ffmpeg(['-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', '32x18', '-framerate', String(fps), '-i', '-', ...codec, file], rgb);
  return file;
}

function pictures(file, spec, span) {
  const { seek, filter } = trackFrames(spec, span);
  const rgb = ffmpeg(['-ss', seek, '-i', file, '-vf', filter, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  return Array.from({ length: rgb.length / bytes }, (_, i) => rgb[i * bytes]);
}

test('millisecond Matroska timestamps retain every source picture, including NTSC half ticks', need, t => {
  for (const fps of [12, 24, 25, 30, 60, 24000 / 1001, 30000 / 1001]) {
    const file = clip(t, fps, 120);
    const spec = trackSpec({ src: 'clip.mkv', from: 0, to: 120 / fps, fps, keys: [key(0)] });
    assert.deepEqual(pictures(file, spec), Array.from({ length: 120 }, (_, i) => i), String(fps));
  }
});

test('reverse chunks, correction frames and individual previews share the trimmed clip clock', need, t => {
  const fps = 24, file = clip(t, fps, 132);
  const spec = trackSpec({ src: 'clip.mkv', from: 8 / fps, to: 132 / fps, fps, keys: [key(74), key(103)] });
  const all = pictures(file, spec);
  assert.deepEqual(all, Array.from({ length: totalFrames(spec) }, (_, i) => i + 8));
  for (const span of intervals(spec)) {
    const expected = all.slice(span.start, span.end);
    assert.deepEqual(pictures(file, spec, span), span.backwards ? expected.reverse() : expected);
  }
  for (const { frame } of spec.keys)
    assert.deepEqual(pictures(file, spec, { start: frame, end: frame + 1 }), [all[frame]]);
});

test('fractional cuts and mixed rates keep the displayed MP4 picture until the next one begins',
  { skip: !encoders?.includes('libx264rgb') && 'no libx264rgb' }, t => {
    const file = clip(t, 30, 120, 'mp4');
    const spec = trackSpec({ src: 'clip.mp4', from: 2.025, to: 3.025, fps: 24, keys: [key(0)] });
    assert.deepEqual(pictures(file, spec), Array.from({ length: 24 }, (_, i) => Math.floor(60.75 + i * 1.25)));
  });

test('new sampling does not reuse old masks or invalidate existing OFM1 references', async t => {
  const spec = trackSpec({ src: 'clip.mkv', from: 0, to: 1 / 12, fps: 12, keys: [key(0)] });
  const info = { size: 4n, mtimeNs: 3n, ctimeNs: 2n, ino: 1n };
  const revision = Object.keys(VISION_MODELS).filter(name => name.startsWith('sam2-')).map(name => VISION_MODELS[name].sha256).join('');
  const old = 't' + createHash('sha256').update('OFM1' + revision).update(JSON.stringify(spec)).update('4/3/2/1').digest('hex');
  const id = trackIdFor(spec, info);
  assert.ok(validTrack(old) && validTrack(id));
  assert.notEqual(id, old);
  assert.equal(id, trackIdFor(spec, info));
  assert.notEqual(id, trackIdFor(spec, { ...info, mtimeNs: 4n }));

  const root = mkdtempSync(join(tmpdir(), 'of-old-mask-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'cutouts'));
  const json = Buffer.from(JSON.stringify(spec));
  const file = Buffer.alloc(12 + json.length + 8 + 1);
  file.write('OFM1');
  file.writeUInt32LE(json.length, 4);
  file.writeUInt32LE(1, 8);
  json.copy(file, 12);
  file.writeUInt32LE(file.length - 1, 12 + json.length);
  file.writeUInt32LE(1, 16 + json.length);
  writeFileSync(join(root, 'cutouts', old + '.ofmask'), file);
  assert.deepEqual(await readCutout(root, old, 0), { spec, png: 'data:image/png;base64,AA==' });
});
