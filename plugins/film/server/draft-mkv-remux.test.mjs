import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { filmHtml } from '../lib/film-doc.mjs';
import { createExports } from './exports.mjs';
import { JIANYING_DRAFT_PATH, draftFile } from './jianying.mjs';
import { planNleTimeline, probeSource } from './nle.mjs';

const haveFfmpeg = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;
const ffmpeg = { skip: !haveFfmpeg, timeout: 180_000 };
let scratch;
before(() => {
  scratch = mkdtempSync(join(tmpdir(), 'of-draft-remux-'));
  process.env.OPENFILM_HOME = join(scratch, 'home');
  process.env.OPENFILM_EXPORTS = join(scratch, 'exports');
});
after(() => rmSync(scratch, { recursive: true, force: true }));

/** A small Matroska: `audio` its sound's encoder. @param {string} path @param {string} audio */
function matroska(path, audio) {
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=30:d=3', '-f', 'lavfi', '-i', 'sine=d=3:sample_rate=48000',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', audio, path]);
}
const probeStreams = (/** @type {string} */ path) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries',
  'stream=codec_type,codec_name:format=format_name', '-count_packets', '-show_entries', 'stream=nb_read_packets', '-of', 'json', path], { encoding: 'utf8' }));

test('a Matroska with H.264 and AAC can go into an MP4 as it is; one with Opus cannot', ffmpeg, async () => {
  const plain = join(scratch, 'plain.mkv'), opus = join(scratch, 'opus.mkv');
  matroska(plain, 'aac');
  matroska(opus, 'libopus');
  assert.equal((await probeSource(plain)).mp4Copy, 'h264');
  assert.equal((await probeSource(opus)).mp4Copy, undefined);
});

test('every MP3 track must have an MP4-compatible sample rate before a draft can rewrap it', ffmpeg, async () => {
  for (const rate of [8000, 12000, 16000, 44100]) {
    const file = join(scratch, 'second-track-' + rate + '.mkv');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=25:d=1',
      '-f', 'lavfi', '-i', 'sine=d=1:sample_rate=48000', '-f', 'lavfi', '-i', 'sine=d=1:sample_rate=' + rate,
      '-map', '0:v', '-map', '1:a', '-map', '2:a', '-c:v', 'libx264', '-c:a:0', 'aac', '-c:a:1', 'libmp3lame', file]);
    const facts = await probeSource(file, true);
    assert.equal(facts.sounds, 2);
    assert.equal(facts.mp4Copy, rate >= 16000 ? 'h264' : undefined, String(rate));
  }
});

test('a draft rewraps a Matroska it can, and converts the rest as before', () => {
  const facts = { w: 160, h: 90, duration: 3, fps: 30, hasVideo: true, hasAudio: true, channels: 1, sampleRate: 48000, alpha: false };
  const plan = (/** @type {object} */ more, /** @type {object} */ opts) => planNleTimeline({ stage: { w: 160, h: 90 }, duration: 3, sounds: [],
    pictures: [{ id: 'shot', kind: 'video', src: 'rec.mkv', path: '/p/rec.mkv', at: 0, end: 3, from: 0, speed: 1, track: 0, hidden: false, facts: { ...facts, ...more } }] },
  { title: 'T', fps: 30, audio: 'clips', media: 'copy', mediaDir: '/out/media', ...opts }).files[0];
  const draft = { editable: true, embeddedAudio: true, audioTracks: 'source' };
  assert.deepEqual([plan({ mp4Copy: 'h264' }, draft).job, plan({ mp4Copy: 'h264' }, draft).name], [{ kind: 'remux', from: '/p/rec.mkv' }, 'rec.mp4']);
  assert.deepEqual(plan({ mp4Copy: 'hevc' }, draft).job, { kind: 'remux', from: '/p/rec.mkv', hevc: true });
  assert.equal(plan({}, draft).job.kind, 'transcode', 'an Opus or VP9 file is still converted');
  assert.equal(plan({ mp4Copy: 'h264', alpha: true }, draft).job.kind, 'transcode', 'alpha keeps its own codec');
  assert.deepEqual(plan({ mp4Copy: 'h264' }, {}).job, { kind: 'transcode', from: '/p/rec.mkv', to: 'prores422hq' }, 'Premiere XML is unchanged');
});

test('a 剪映 draft of a Matroska clip carries its H.264 and AAC as they are, at the clip\'s source time (#730)', ffmpeg, async () => {
  const root = join(scratch, 'mkv-draft'); mkdirSync(root);
  matroska(join(root, 'rec.mkv'), 'aac');
  writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [
    { clips: [{ id: 'cut', src: 'rec.mkv', at: 0, time: [1, 2] }] },
  ] }));
  const progress = [];
  const exports = createExports({ drafts: () => null, onChange: j => {
    if (j.phase === 'copying' && j.progress >= 0.9) progress.push(j.progress);
  } });
  const job = exports.start({ id: 'p', name: 'Remux', path: root }, { kind: 'nle', format: 'jianying', fps: 30, subtitles: false });
  let state;
  for (const deadline = Date.now() + 150_000; ; await new Promise((done) => setTimeout(done, 50))) {
    state = exports.list('p').find((j) => j.id === job.id);
    if (['done', 'failed', 'cancelled'].includes(state.status)) break;
    assert.ok(Date.now() < deadline, 'export timed out');
  }
  assert.equal(state.status, 'done', state.error);
  assert.ok(progress.some(n => n > 0.9 && n < 0.98), 'FFmpeg reports media time before the file is complete');
  assert.ok(progress.every((n, i) => !i || n >= progress[i - 1]), 'the draft progress never goes backwards');
  const folder = dirname(state.out);
  const info = JSON.parse(readFileSync(join(folder, draftFile()), 'utf8'));
  const material = info.materials.videos.find((m) => m.path.endsWith('rec.mp4'));
  assert.ok(material, info.materials.videos.map((m) => m.path).join(', '));
  assert.deepEqual(readdirSync(join(folder, dirname(material.path.replace(JIANYING_DRAFT_PATH + '/', '')))).filter((n) => n.endsWith('.mov')), [], 'no ProRes copy');
  const made = probeStreams(material.path.replace(JIANYING_DRAFT_PATH, folder));
  const source = probeStreams(join(root, 'rec.mkv'));
  assert.deepEqual(made.streams.map((s) => [s.codec_type, s.codec_name, s.nb_read_packets]), source.streams.map((s) => [s.codec_type, s.codec_name, s.nb_read_packets]));
  const segment = info.tracks.find((t) => t.type === 'video').segments[0];
  assert.deepEqual(segment.source_timerange, { start: 1_000_000, duration: 1_000_000 });
});
