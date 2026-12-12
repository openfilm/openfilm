import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { probe, poster } from './derived.mjs';
import { ensurePlayback, readyProxy } from './proxies.mjs';
import { seekableCopies } from '../../src/seekable.mjs';

const run = (tool, args, input) => execFileSync(tool, ['-v', 'error', ...args], { input, stdio: ['pipe', 'pipe', 'pipe'] });
const mac = process.platform === 'darwin';
const camera = ['-f', 'lavfi', '-i', 'testsrc2=size=720x576:rate=25:duration=0.6'];
const tones = ['-f', 'lavfi', '-i', 'sine=frequency=700:sample_rate=48000:duration=0.6'];
const dimensions = (bytes) => JSON.parse(run('ffprobe', ['-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', 'pipe:0'], bytes)).streams[0];

test('Mac tape DV is listed at its display aspect and presentation rate; the poster pixels have that same aspect', { skip: !mac }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'openfilm-test-dv-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  run('ffmpeg', [...camera, ...tones, '-vf', 'setsar=16/15', '-c:v', 'dvvideo', '-pix_fmt', 'yuv420p', '-threads', '1', '-c:a', 'pcm_s16le', '-ac', '2', join(root, 'recording.dv')]);
  const facts = await probe(root, 'recording.dv');
  assert.deepEqual([facts.width, facts.height, facts.codedWidth, facts.fps, facts.audio], [768, 576, 720, 25, true]);
  const thumb = dimensions(await poster(root, 'recording.dv'));
  assert.deepEqual([thumb.width, thumb.height], [480, 360]);
});

test('a playable Mac copy keeps an MPEG-2 picture starting after the first audio packet', { skip: !mac }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'openfilm-test-m2t-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = join(root, 'recording.m2t');
  run('ffmpeg', [...camera, ...tones, '-c:v', 'mpeg2video', '-g', '12', '-bf', '2', '-c:a', 'mp2', '-muxdelay', '0', '-f', 'mpegts', source]);
  const start = (file) => JSON.parse(run('ffprobe', ['-select_streams', 'v:0', '-read_intervals', '%+#20', '-show_entries', 'frame=best_effort_timestamp_time:format=start_time', '-of', 'json', file]));
  const original = start(source);
  const expected = Number(original.frames[0].best_effort_timestamp_time) - Number(original.format.start_time);
  assert.ok(expected > 0.005 && expected < 0.02);
  const copies = await seekableCopies([source], root, { plays: async () => false, slow: false });
  const copy = copies.get(source);
  assert.ok(copy);
  assert.ok(Math.abs(Number(start(copy).frames[0].best_effort_timestamp_time) - expected) < 0.00002);
  let preview;
  for (const end = Date.now() + 10_000; Date.now() < end;) {
    preview = await ensurePlayback(root, 'recording.m2t', 540);
    if (preview.state === 'ready' || preview.state === 'failed') break;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.equal(preview?.state, 'ready', preview?.reason);
  const proxy = readyProxy(root, 'recording.m2t', 540);
  assert.ok(proxy);
  assert.ok(Math.abs(Number(start(proxy).frames[0].best_effort_timestamp_time) - expected) < 0.00002);
});

test('an HDV1 50 Hz stream header with 25 recorded pictures per second reports the recorded cadence', { skip: !mac }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'openfilm-test-hdv-rate-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'tape.m2t');
  run('ffmpeg', ['-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25:duration=2', '-c:v', 'mpeg2video', '-g', '12',
    '-bf', '2', '-bsf:v', 'mpeg2_metadata=frame_rate=50/1', '-f', 'mpegts', file]);
  const stream = JSON.parse(run('ffprobe', ['-select_streams', 'v:0', '-show_entries', 'stream=r_frame_rate,avg_frame_rate', '-of', 'json', file])).streams[0];
  assert.equal(stream.r_frame_rate, '25/1');
  assert.equal(stream.avg_frame_rate, '50/1');
  assert.equal((await probe(root, 'tape.m2t')).fps, 25);
});
