// node scripts/fixtures/check-cut-return.mjs <Sync.mp4> <native CAB.mp4> <new project folder> [--audio <separate.wav>] [--deliver30]
// Verify an editor's render against the original shots, then re-cut CAB into ABC in OpenFilm.
// --deliver30 additionally exports that verified 24 fps timeline directly at 30 fps.
import assert from 'node:assert/strict';
import { realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { hash, studio } from '../check-cut-bridge.mjs';
import { compare, picture, sound } from './cut-media.mjs';

const { values, positionals } = parseArgs({ allowPositionals: true,
  options: { audio: { type: 'string' }, deliver30: { type: 'boolean' } } });
assert.equal(positionals.length, 3, 'Usage: node scripts/fixtures/check-cut-return.mjs <Sync.mp4> <native CAB.mp4> <new folder> [--audio <file>] [--deliver30]');
const [original, native] = positionals.slice(0, 2).map(file => realpathSync.native(file));
const sidecar = values.audio && realpathSync.native(values.audio);
const root = resolve(positionals[2]);
const report = { original, native, sidecar, root, passed: false };

const app = await studio(root);
try {
  const source = picture(original), editor = picture(native);
  assert.deepEqual([source.info.fps, source.info.count, source.info.cuts], [24, 72, [24, 48]]);
  const { fps, cuts, count, streams } = editor.info;
  report.nativeVideo = editor.info;
  assert.ok(Math.abs(count - fps * 2.25) <= 0.51, 'Unexpected CAB duration. Check for an added ending.');
  cuts.forEach((frame, i) => assert.ok(Math.abs(frame - (i + 1) * 0.75 * fps) <= 0.51, 'Unexpected CAB cut'));
  const nativeAudio = streams.some(s => s.codec_type === 'audio');
  assert.ok(sidecar || nativeAudio, 'Missing audio. Pass the separate audio export with --audio.');
  const boundaries = [0, ...cuts, count];
  const expected = [51, 3, 27].flatMap((from, i) => Array.from(
    { length: boundaries[i + 1] - boundaries[i] }, (_, j) => from + Math.min(17, Math.round(j * 24 / fps))));
  // A 30 fps render repeats pictures from a 24 fps source. Record the chosen nearest frame.
  report.nativePictures = compare(source.images, editor.images, expected, fps === 24 ? 0 : 1);
  assert.deepEqual(report.nativePictures.mismatches, [], 'Native CAB pictures differ from the source');
  const mapped = report.nativePictures.matched;
  assert.deepEqual(mapped.filter((n, i) => n !== mapped[i - 1]),
    [51, 3, 27].flatMap(from => Array.from({ length: 18 }, (_, i) => from + i)), 'Missing or reordered source picture');
  const markers = [...'CAB'].map((id, i) => ({ id, hz: { C: 880, A: 440, B: 660 }[id], time: i * 0.75 + 0.075 }));
  const tolerance = 10 + (fps === 24 ? 0 : 500 / fps);
  report.nativeAudio = sound(sidecar ?? native, markers, tolerance);

  const files = sidecar ? [native, sidecar] : [native];
  const hashes = files.map(hash);
  const sources = await app.import(files);
  const video = streams.find(s => s.codec_type === 'video');
  const [firstCut, secondCut] = cuts.map(n => n / fps);
  const end = count / fps;
  await app.edit([{ op: 'stage', w: video.width, h: video.height }, ...sources.map((src, i) => ({
    op: 'insert', ...(i && { track: { insert: i } }),
    clip: { id: 'C' + i, src, time: [0, end], ...(!i && sidecar && nativeAudio && { volume: 0 }) },
  }))]);
  await app.edit(sources.flatMap((_, i) => [
    { op: 'split', clip: 'C' + i, at: firstCut, time: [0, firstCut], restTime: [firstCut, end], restId: 'A' + i },
    { op: 'split', clip: 'A' + i, at: secondCut, time: [firstCut, secondCut], restTime: [secondCut, end], restId: 'B' + i },
  ]));
  const spans = [[0, cuts[0], cuts[1]], [cuts[1] - cuts[0], cuts[1], count], [count - cuts[0], 0, cuts[0]]];
  await app.edit(sources.flatMap((_, i) => spans.map(([at], j) => ({ op: 'move', clip: 'ABC'[j] + i, at: at / fps }))));
  const reopened = await app.reopen();
  report.clips = reopened.tracks.map(track => track.clips.map(c => [c.id, c.src,
    ...[c.at ?? 0, ...c.time].map(seconds => Math.round(seconds * fps))]));
  assert.deepEqual(report.clips, sources.map((src, i) => spans.map((span, j) => ['ABC'[j] + i, src, ...span])));
  const file = await app.deliver({ kind: 'video', codec: 'h264', quality: 'high', shortEdge: video.height,
    fps, hardware: false, audio: true });
  const returned = picture(file);
  report.returnVideo = returned.info;
  assert.equal(returned.info.count, count);
  assert.ok(Math.abs(returned.info.fps - fps) < 0.001);
  assert.deepEqual(returned.info.cuts, spans.slice(1).map(s => s[0]));
  report.returnPictures = compare(editor.images, returned.images, spans.flatMap(([, from, to]) =>
    Array.from({ length: to - from }, (_, i) => from + i)), 0, mapped);
  assert.deepEqual(report.returnPictures.mismatches, [], 'OpenFilm ABC export did not match the native frames');
  const reordered = spans.map(([at, from], i) => {
    const marker = markers[(i + 1) % 3];
    return { ...marker, time: marker.time + (at - from) / fps };
  });
  report.returnAudio = sound(file, reordered, tolerance);
  if (values.deliver30) {
    assert.equal(fps, 24, '--deliver30 requires a verified 24 fps editor export');
    const film = join(root, 'film.html'), before = hash(film);
    const delivery = await app.deliver({ name: 'ABC-30fps', kind: 'video', codec: 'h264', quality: 'high',
      shortEdge: 1080, fps: 30, hardware: false, audio: true });
    assert.equal(hash(film), before);
    const { images, info } = picture(delivery);
    report.delivery30 = { video: info };
    const stream = info.streams.find(s => s.codec_type === 'video');
    assert.deepEqual([stream.codec_name, stream.width, stream.height, info.fps, info.count, info.cuts],
      ['h264', 1920, 1080, 30, 68, [23, 45]]);
    // A sample at t uses the source picture active at t. The last half-frame rounds up.
    const abc = [3, 27, 51].flatMap(from => Array.from({ length: 18 }, (_, i) => from + i));
    const expected30 = images.map((_, i) => abc[Math.floor(i * 24 / 30)]);
    const pictures = compare(source.images, images, expected30, 0);
    report.delivery30.pictures = pictures;
    assert.deepEqual(pictures.mismatches, [], '30 fps delivery differs from the original pictures');
    assert.deepEqual(pictures.matched.filter((n, i, a) => n !== a[i - 1]), abc, 'Lost a source picture at 30 fps');
    const audio = sound(delivery, reordered, 10);
    report.delivery30.audio = audio;
    assert.deepEqual([audio.stream.codec_name, audio.stream.channels, audio.stream.sample_rate], ['aac', 2, '48000']);
    assert.ok(Math.abs(Number(audio.stream.duration) - 2.25) <= 0.01, 'Unexpected soundtrack duration');
  }
  assert.deepEqual(files.map(hash), hashes);
  assert.deepEqual(sources.map(src => hash(join(root, src))), hashes);
  report.passed = true;
  console.log('PASS: native CAB to OpenFilm ABC, ' + count + ' frames at ' + fps + ' fps with synchronized audio.', file);
  if (values.deliver30) console.log('PASS: all 54 pictures retained across 68 frames at 30 fps.', report.delivery30.video.file);
} catch (error) {
  report.error = error.message;
  throw error;
} finally {
  await app.close();
  writeFileSync(join(root, 'report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
}
