// node scripts/fixtures/check-resolve-audio.mjs <Sync.mp4> <new project folder>
// Three 24-frame shots with one 200 ms test tone each. FFmpeg decodes to memory only.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

assert.ok(process.argv.length === 4 && /\.mp4$/i.test(process.argv[2]) && process.argv[3],
  'Usage: node scripts/fixtures/check-resolve-audio.mjs <Sync.mp4> <new project folder>');
const input = realpathSync.native(process.argv[2]), root = resolve(process.argv[3]);
assert.ok(statSync(input).isFile());
const fps = 24, rate = 48000, width = 1920, height = 1080, trim = 3;
const hz = { A: 440, B: 660, C: 880 };
const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const run = (program, args) => execFileSync(program, ['-v', 'error', ...args],
  { windowsHide: true, timeout: 60000, maxBuffer: 64 << 20 });
const report = { input, sha256: hash(input), root, fps, rate, trim, passed: false };

function rms(channel, start, end) {
  let sum = 0;
  for (let i = start; i < end; i++) sum += channel[i] ** 2;
  return Math.sqrt(sum / (end - start));
}

function measure(channel, id, index, edited) {
  const length = edited ? 18 / fps : 1;
  const at = index * length, startMs = (at - (edited ? trim / fps : 0)) * 1000 + 200;
  const expected = hz[id], start = startMs / 1000, end = (startMs + 200) / 1000;
  // The middle 150 ms contains an integer number of cycles of all three test tones.
  const first = Math.round((start + 0.025) * rate), n = Math.round(0.15 * rate);
  const level = rms(channel, first, first + n);
  let re = 0, im = 0;
  const crossings = [];
  for (let i = 0; i < n; i++) {
    const sample = channel[first + i], previous = channel[first + i - 1];
    const phase = 2 * Math.PI * expected * i / rate;
    re += sample * Math.cos(phase);
    im += sample * Math.sin(phase);
    if (previous < 0 && sample >= 0) crossings.push(i - sample / (sample - previous));
  }
  const frequency = (crossings.length - 1) * rate / (crossings.at(-1) - crossings[0]);
  const purity = 2 * (re ** 2 + im ** 2) / (n * level) ** 2;
  // Scan every 5 ms. A short guard around the edges allows for AAC ringing.
  const block = rate / 200, active = [];
  let quietPeak = 0;
  const stop = index === 2 ? channel.length : Math.round((at + length) * rate);
  for (let i = Math.round(at * rate); i < stop; i += block) {
    const value = rms(channel, i, Math.min(i + block, stop));
    if (value > level * 0.25) active.push(i);
    if ((i + block) / rate <= start - 0.015 || i / rate >= end + 0.015) quietPeak = Math.max(quietPeak, value);
  }
  const onset = active[0] / rate, offset = (active.at(-1) + block) / rate;
  const contiguous = active.every((sample, i) => sample === active[0] + i * block);
  return { id, expectedHz: expected, frequency, purity, level, quietPeak, contiguous,
    expectedStart: start, expectedEnd: end, onset, offset,
    startErrorMs: Math.round(1000 * onset) - startMs, endErrorMs: Math.round(1000 * offset) - startMs - 200 };
}

function inspect(file, edited) {
  const count = edited ? 54 : 72;
  const fields = 'stream=codec_type,codec_name,width,height,avg_frame_rate,duration,sample_rate,channels,codec_tag_string' +
    ':stream_tags=timecode:frame=media_type,pts_time,nb_samples';
  const { streams, frames } = JSON.parse(run('ffprobe', ['-show_entries', fields, '-of', 'json', file]));
  const video = streams.find(s => s.codec_type === 'video'), audio = streams.find(s => s.codec_type === 'audio');
  assert.ok(video && audio && streams.every(s => s === video || s === audio ||
    (s.codec_type === 'data' && s.codec_tag_string === 'tmcd')), 'Expected one video, one audio stream and optional timecode');
  assert.deepEqual([video.width, video.height, video.avg_frame_rate, video.codec_name], [width, height, '24/1', 'h264']);
  assert.deepEqual([audio.codec_name, Number(audio.sample_rate), audio.channels], ['aac', rate, 2]);
  assert.ok(Math.abs(Number(video.duration) - count / fps) < 0.0001);
  const pts = frames.filter(f => f.media_type === 'video').map(f => Number(f.pts_time));
  assert.equal(pts.length, count);
  pts.forEach((t, i) => assert.ok(Math.abs(t - i / fps) < 0.00001, 'Bad video PTS at frame ' + i));
  let samples = 0;
  for (const f of frames.filter(f => f.media_type === 'audio')) {
    assert.ok(Math.abs(Number(f.pts_time) * rate - samples) < 1, 'Bad audio PTS at sample ' + samples);
    samples += f.nb_samples;
  }
  const pcm = run('ffmpeg', ['-xerror', '-nostdin', '-i', file, '-map', '0:a:0', '-f', 'f32le', 'pipe:1']);
  const padding = pcm.length / 8 - count * rate / fps;
  const channels = [new Float32Array(pcm.length / 8), new Float32Array(pcm.length / 8)];
  let difference = 0, energy = 0;
  for (let i = 0; i < channels[0].length; i++) {
    const left = pcm.readFloatLE(8 * i), right = pcm.readFloatLE(8 * i + 4);
    channels[0][i] = left;
    channels[1][i] = right;
    difference += (left - right) ** 2;
    energy += left ** 2 + right ** 2;
  }
  const marks = channels.map(channel => [...(edited ? 'CAB' : 'ABC')].map((id, i) => measure(channel, id, i, edited)));
  const stereoError = Math.sqrt(2 * difference / energy);
  report[edited ? 'output' : 'source'] = { file, streams, pts, samples, padding, stereoError, marks };
  // One AAC access unit may extend beyond the exact last video frame.
  assert.equal(pcm.length, samples * 8, 'Audio decode disagrees with reported samples');
  assert.ok(padding >= 0 && padding <= 1024, 'Unexpected AAC tail: ' + padding + ' samples');
  assert.ok(stereoError < 0.03, 'The two channels disagree');
  for (const channel of marks) for (const m of channel) {
    assert.ok(m.level > 0.001 && Math.abs(m.frequency - m.expectedHz) < 2 && m.purity > 0.95,
      'Wrong or missing tone in ' + m.id);
    assert.ok(m.contiguous && Math.max(Math.abs(m.startErrorMs), Math.abs(m.endErrorMs)) <= 10,
      'Tone outside the expected 10 ms synchronization tolerance in ' + m.id);
    assert.ok(m.quietPeak < m.level * 0.05, 'Unexpected sound between markers in ' + m.id);
  }
  const pictures = run('ffmpeg', ['-xerror', '-nostdin', '-i', file, '-map', '0:v:0', '-vf', 'scale=640:360:flags=area',
    '-fps_mode', 'passthrough', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1']);
  const bytes = 640 * 360 * 3;
  assert.equal(pictures.length, count * bytes);
  return pts.map((_, i) => pictures.subarray(i * bytes, (i + 1) * bytes));
}

function mae(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}

// Use a new project and isolated preferences. Preserve both the input and its imported copy.
mkdirSync(dirname(root), { recursive: true });
mkdirSync(root);
mkdirSync(join(root, '.openfilm'));
const work = mkdtempSync(join(root, '.openfilm', 'resolve-audio-'));
for (const key of ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR', 'LIBRARY_CACHE', 'SKILLS', 'OFFICIAL_SKILLS']) {
  process.env['OPENFILM_' + key] = join(work, key.toLowerCase());
}
delete process.env.OPENFILM_APP_LOGS;
for (const key of ['TMP', 'TEMP', 'TMPDIR']) process.env[key] = join(work, 'tmp');
mkdirSync(process.env.TMP);
const { openProject } = await import('../../packages/openfilm/studio/server/projects.mjs');
const { bringIn } = await import('../../packages/openfilm/studio/server/files.mjs');
const { readProjectFilm, editProjectFilm } = await import('../../plugins/film/server/film.mjs');
const { createExports } = await import('../../plugins/film/server/exports.mjs');
const service = createExports({});

async function exportMovie(project) {
  const folder = join(root, 'exports');
  mkdirSync(folder);
  const { id } = service.start(project, { kind: 'video', codec: 'h264', quality: 'high',
    shortEdge: height, fps, hardware: false, audio: true }, { folder });
  for (const until = Date.now() + 180000; Date.now() < until; await delay(100)) {
    const job = service.list(project.id).find(j => j.id === id);
    if (['done', 'failed', 'cancelled'].includes(job.status)) {
      assert.equal(job.status, 'done', job.error || 'Export failed');
      return job.out;
    }
  }
  throw new Error('OpenFilm export timed out');
}

try {
  const source = inspect(input, false);
  const project = await openProject(root);
  const [src] = await bringIn(root, 'assets', [input], 'copy');
  assert.equal(hash(join(root, src)), report.sha256);
  const edit = async ops => editProjectFilm(root, (await readProjectFilm(root)).rev, ops);
  await edit([{ op: 'stage', w: width, h: height }, { op: 'insert', clip: { id: 'A', src, time: [0, 3] } }]);
  await edit([
    { op: 'split', clip: 'A', at: 1, time: [0, 1], restTime: [1, 3], restId: 'B' },
    { op: 'split', clip: 'B', at: 2, time: [1, 2], restTime: [2, 3], restId: 'C' },
  ]);
  await edit([
    ...[...'ABC'].map((clip, i) => ({ op: 'set', clip, field: 'time', value: [i + trim / fps, i + 1 - trim / fps] })),
    ...[...'CAB'].map((clip, i) => ({ op: 'move', clip, at: i * 18 / fps })),
  ]);
  const reopened = await openProject(root, { create: false });
  assert.equal(reopened.id, project.id);
  const { value } = await readProjectFilm(root);
  assert.equal(value.tracks.length, 1);
  report.clips = value.tracks[0].clips.map(c => [c.id, c.src, ...[c.at ?? 0, ...c.time].map(s => s * fps)]);
  assert.deepEqual(report.clips, [['C', src, 0, 51, 69], ['A', src, 18, 3, 21], ['B', src, 36, 27, 45]]);
  const video = await exportMovie(reopened);
  const result = inspect(video, true);
  const expected = [51, 3, 27].flatMap(start => Array.from({ length: 18 }, (_, i) => start + i));
  const errors = result.map((frame, i) => mae(frame, source[expected[i]]));
  const mismatches = [];
  for (const [i, frame] of result.entries()) {
    if ([-2, -1, 1, 2].some(offset => mae(frame, source[expected[i] + offset]) <= errors[i])) mismatches.push(i);
  }
  report.video = { expected, errors, aligned: result.length - mismatches.length, mismatches, worstMAE: Math.max(...errors) };
  assert.deepEqual(mismatches, [], 'Picture order or timing mismatch');
  assert.ok(report.video.worstMAE < 10, 'Unexpected difference in a video frame');
  assert.equal(hash(input), report.sha256);
  assert.equal(hash(join(root, src)), report.sha256);
  report.passed = true;
  console.log('PASS: CAB 54/54 pictures, 880/440/660 Hz stereo markers, timing and silence.', video);
} catch (error) {
  report.error = error.message;
  throw error;
} finally {
  await service.stopAll();
  writeFileSync(join(root, 'report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
}
