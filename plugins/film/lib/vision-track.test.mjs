import { test } from 'node:test';
import assert from 'node:assert/strict';
import { videoEffects } from './vision-config.mjs';
import { analysisVariant, previewPlan } from './vision-preview.mjs';
import { frameAt, totalFrames, trackSpec, trackIndex, trackPaths, validTrack } from './vision-track.mjs';
import { intervals } from './track-cutout.mjs';

const spec = { src: 'assets/clip.webm', from: 3, to: 8, fps: 24,
  keys: [{ frame: 95, box: [.1, .2, .8, .9] }, { frame: 32, points: [[.4, .6, 1], [.8, .1, 0]] }] };

test('track prompts are normalized, sorted and validated before touching files or downloading weights', () => {
  assert.deepEqual(trackSpec(spec).keys.map(key => key.frame), [32, 95]);
  for (const src of ['../a.mp4', '/a.mp4', 'C:\\a.mp4', 'https://example.com/a.mp4', '.hidden/a.mp4', 'a.m3u8'])
    assert.throws(() => trackSpec({ ...spec, src }));
  for (const keys of [[], [spec.keys[1], spec.keys[1]], [{ frame: 1, points: [[.5, .4, 0]] }],
    [{ frame: 1, points: [[1.01, 0, 1]] }], [{ frame: 1, box: [.2, .2, .2, .4] }],
    [{ frame: 120, box: [0, 0, 1, 1] }]]) assert.throws(() => trackSpec({ ...spec, keys }));
  assert.throws(() => trackSpec({ ...spec, fps: Infinity }));
  assert.throws(() => trackSpec({ ...spec, to: 1 }));
  assert.equal(validTrack('../../a'), false);
});

test('bounded reverse tracking plus correction intervals cover each source frame exactly once', () => {
  for (const first of [0, 1, 31, 32, 33, 63, 64, 94]) {
    const input = trackSpec({ ...spec, keys: [spec.keys[0], { ...spec.keys[1], frame: first }] });
    const written = [], resets = [];
    for (const { start, end, backwards, prompt } of intervals(input)) {
      if (backwards) assert.ok(end - start <= 32);
      if (prompt && !backwards) resets.push(prompt.frame);
      for (let i = start; i < end; i++) if (!(backwards && i === first)) written.push(i);
    }
    assert.deepEqual(written.sort((a, b) => a - b), Array.from({ length: totalFrames(input) }, (_, i) => i));
    assert.deepEqual(resets, [first, 95]);
  }
  assert.equal(frameAt(spec, 3.5), 12);
  assert.equal(frameAt(spec, 7.999), 119);
  assert.throws(() => frameAt(spec, 10), /range/);
});

test('track IDs survive CSS, select the same subject on playback and separate analysis caches', () => {
  const id = 't' + 'a'.repeat(64);
  const props = { '--of-cutout': '1', '--of-cutout-mode': '5', '--of-cutout-track': id };
  const s = videoEffects(k => props[k]);
  assert.equal(s.track, id);
  const plan = previewPlan(s, { playing: true });
  assert.equal(plan.settings.mode, 5);
  assert.equal(plan.settings.track, id);
  assert.notEqual(analysisVariant(s), analysisVariant({ ...s, track: 't' + 'b'.repeat(64) }));
  assert.notEqual(analysisVariant(s), analysisVariant({ ...s, mode: 1 }));
});

test('export copies resolve masks and video paths from their own timeline', () => {
  const timeline = 'https://example.test/projects/one/timelines/Side%20edit/';
  const src = 'assets/100% #1.webm';
  const original = trackPaths(timeline + '__film/vision-track.mjs');
  assert.equal(original.cutouts.href, timeline + 'cutouts/');
  assert.equal(original.source(src), src);
  for (const job of ['nle-1', 'clip-2', 'layer-3', 'source-4']) {
    const copy = trackPaths(timeline + '.openfilm/cache/export/' + job + '/__film/vision-track.mjs');
    assert.equal(copy.cutouts.href, original.cutouts.href);
    assert.equal(copy.source(src), '../../../../' + src);
  }
});

test('mask index reads only the requested frame and refuses corrupt offsets', async () => {
  const json = Buffer.from(JSON.stringify({ ...spec, to: 3.2, keys: [{ frame: 0, box: [0, 0, 1, 1] }] }));
  const start = 12 + json.length + 5 * 8;
  const file = Buffer.alloc(start + 5);
  file.write('OFM1');
  file.writeUInt32LE(json.length, 4);
  file.writeUInt32LE(5, 8);
  json.copy(file, 12);
  for (let i = 0; i < 5; i++) {
    file.writeUInt32LE(start + i, 12 + json.length + 8 * i);
    file.writeUInt32LE(1, 16 + json.length + 8 * i);
    file[start + i] = i;
  }
  const reads = [];
  const read = async (p, n) => { reads.push([p, n]); return Uint8Array.from(file.subarray(p, p + n)).buffer; };
  const track = await trackIndex(read);
  assert.equal(new Uint8Array(await track.png(4))[0], 4);
  assert.equal(new Uint8Array(await track.png(1))[0], 1);
  assert.deepEqual(reads.slice(2), [[start + 4, 1], [start + 1, 1]]);
  file.writeUInt32LE(0, 12 + json.length);
  await assert.rejects((await trackIndex(read)).png(0), /index/);
  file.writeUInt32LE(0xffffffff, 4);
  await assert.rejects(trackIndex(read), /Invalid/);
});
