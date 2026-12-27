import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ffmpegOnPath } from './ffmpeg-runtime.mjs';
import { openVideo } from './video-read-media.mjs';

const real = { skip: !ffmpegOnPath(process.env.PATH), timeout: 30_000 };
const ffmpeg = (args, input) => execFileSync('ffmpeg', ['-v', 'error', ...args], { input });
const call = {
  type: 'video_read_call', execution: 'client', modalities: ['frames', 'audio'],
  start_seconds: 1, end_seconds: 3, frames: { fps: 2, size: { width: 768, height: 432 } },
};

function clip(t) {
  const folder = mkdtempSync(join(tmpdir(), 'video read-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, 'private local name.mkv');
  // Half the frame turns white from 1.5 to 2.5 s. A 20 ms pulse at 2.125 s is flanked by
  // two outside the selected interval. No network, account or existing media is used.
  ffmpeg(['-f', 'lavfi', '-i', "color=black:s=320x180:r=20:d=4,drawbox=x=160:y=0:w=160:h=180:color=white:t=fill:enable='gte(t,1.5)*lt(t,2.5)'",
    '-f', 'lavfi', '-i', "aevalsrc='0.5*(between(n,4000,4319)+between(n,34000,34319)+between(n,54000,54319))':s=16000:d=4",
    '-c:v', 'mpeg4', '-c:a', 'pcm_s16le', file]);
  return file;
}

function gray(image) {
  assert.match(image.image_url, /^data:image\/jpeg;base64,/);
  return ffmpeg(['-i', 'pipe:0', '-frames:v', '1', '-pix_fmt', 'gray', '-f', 'rawvideo', 'pipe:1'],
    Buffer.from(image.image_url.split(',')[1], 'base64'));
}

function checkAudio(audio, start) {
  assert.equal(audio.start_seconds, start);
  assert.match(audio.audio_url, /^data:audio\/wav;base64,/);
  const wav = Buffer.from(audio.audio_url.split(',')[1], 'base64');
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.readUInt32LE(4), wav.length - 8);
  assert.equal(wav.readUInt32LE(24), 16000);
  assert.equal(wav.readUInt32LE(40), 2 * 32000);
  let first = null, active = 0;
  for (let i = 44; i < wav.length; i += 2) {
    if (Math.abs(wav.readInt16LE(i)) > 1000) {
      first ??= (i - 44) / 32000;
      active++;
    }
  }
  assert.equal(first, 1.125);
  assert.equal(active, 320);
}

test('client video_read returns source timestamps, exact dimensions and synchronised WAV audio', real, async t => {
  const { metadata, read } = await openVideo(clip(t));
  assert.deepEqual(metadata, { width: 320, height: 180, source_fps: 20, duration_seconds: 4, has_audio: true });
  const result = await read(call);
  assert.deepEqual(result.frames.map(f => f.timestamp_seconds), [1, 1.5, 2, 2.5]);
  const data = gray(result.frames[1]);
  assert.equal(data.length, 768 * 432);
  assert.ok(data[0] < 8 && data[767] > 247);
  checkAudio(result.audio, 1);
});

test('a selected video starts at zero, cropping precedes resizing and the end stays exclusive', real, async t => {
  const { metadata, read } = await openVideo(clip(t), { from: 1, to: 3 });
  assert.equal(metadata.duration_seconds, 2);
  const result = await read({ ...call, start_seconds: 0, end_seconds: 99, frames: {
    fps: 2, crop: { width: 110, height: 110, x: 190, y: 0 }, size: { width: 24, height: 30 },
  } });
  assert.deepEqual(result.frames.map(f => f.timestamp_seconds), [0, 0.5, 1, 1.5]);
  for (const [i, image] of result.frames.entries()) {
    const data = gray(image);
    assert.equal(data.length, 24 * 30);
    assert.ok(data.every(pixel => i === 1 || i === 2 ? pixel > 247 : pixel < 8));
  }
  checkAudio(result.audio, 0);
  for (const start_seconds of [-1, 2, 3, NaN]) {
    assert.equal(typeof await read({ ...call, start_seconds }), 'string');
  }
});

test('individual modalities, sparse samples, rotated footage, and a source without sound', real, async t => {
  const file = clip(t);
  const { read } = await openVideo(file);
  const only = await read({ ...call, modalities: ['audio'] });
  assert.ok(!only.frames);
  checkAudio(only.audio, 1);
  const silent = file + '.mp4';
  ffmpeg(['-display_rotation', '90', '-i', file, '-map', '0:v', '-c:v', 'copy', silent]);
  const rotated = await openVideo(silent);
  assert.deepEqual(rotated.metadata, { width: 180, height: 320, source_fps: 20, duration_seconds: 4, has_audio: false });
  assert.match(await rotated.read({ ...call, modalities: ['audio'] }), /no audio/);
  const result = await rotated.read({ ...call, start_seconds: 0, end_seconds: 4, frames: { fps: 0.4 } });
  assert.deepEqual(result.frames.map(f => f.timestamp_seconds), [0, 2.5]);
  assert.ok(!result.audio);
  assert.equal(gray(result.frames[0]).length, 180 * 320);
});

test('bad ranges, oversized reads, changed files and cancelled turns never disclose local paths', real, async t => {
  const file = clip(t);
  const { read } = await openVideo(file);
  for (const frames of [{ fps: 0 }, { fps: 60 }, { fps: 1, size: { width: 4000, height: 9000 } },
    { fps: 1, crop: { x: 0, y: 180, width: 1, height: 1 } }, { fps: 1, size: { width: '100', height: 512 } }]) {
    assert.equal(typeof await read({ ...call, frames }), 'string');
  }
  const controller = new AbortController();
  const opened = await openVideo(file, { signal: controller.signal });
  controller.abort();
  await assert.rejects(opened.read(call), { name: 'AbortError' });
  await assert.rejects(openVideo(file, { signal: controller.signal }), { name: 'AbortError' });
  await assert.rejects(openVideo(file, { from: 2, to: 1 }), /selected video/);
  writeFileSync(file, 'ffconcat version 1.0\nfile other.mp4\n');
  const diagnostic = await read(call);
  assert.equal(typeof diagnostic, 'string');
  assert.doesNotMatch(diagnostic, /private|other/);
  await assert.rejects(openVideo(file), { message: 'Could not open the selected video or time range.' });
});

test('local, absolute approved media only', async () => {
  for (const file of ['https://example.invalid/video.mp4', 'relative.mov', '/tmp/../elsewhere.mp4', '//server/video.mp4']) {
    await assert.rejects(openVideo(file), { message: 'Could not open the selected video or time range.' });
  }
});

test('a seek that rounds to the next frame cannot show anything beyond a selected out point', real, async t => {
  const file = clip(t);
  // The first white frame is at 1.5 s. A seek to 1.49 s can land there, but this selection
  // contains no video frame timestamps, so the reader must report an unavailable interval.
  const { read } = await openVideo(file, { from: 1.49, to: 1.5 });
  const result = await read({ ...call, start_seconds: 0, modalities: ['frames'] });
  assert.equal(typeof result, 'string');
});

test('an offset soundtrack and non-integer video rate retain the selected clock', real, async t => {
  const file = clip(t);
  const shifted = file + '.mov';
  ffmpeg(['-i', file, '-itsoffset', '0.75', '-i', file, '-map', '0:v', '-map', '1:a', '-r', '30000/1001',
    '-c:v', 'mpeg4', '-c:a', 'pcm_s16le', shifted]);
  const { read, metadata } = await openVideo(shifted, { from: 0.75, to: 3.75 });
  assert.equal(metadata.source_fps, 30000 / 1001);
  const result = await read(call);
  checkAudio(result.audio, 1);
  assert.deepEqual(result.frames.map(f => f.timestamp_seconds), [1, 1.5, 2, 2.5]);
});
