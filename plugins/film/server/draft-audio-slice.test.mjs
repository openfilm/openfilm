import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { draftAudioSlice, draftAudioSliceArgs } from './draft-audio-slice.mjs';
import { jianyingDraft } from './jianying.mjs';
import { planNleTimeline, probeSource } from './nle.mjs';

const facts = { duration: 1, hasVideo: false, hasAudio: true, audioCodec: 'pcm_s16le', sampleRate: 48000, channels: 2 };
const sound = { id: 'audio', src: 'pulse.wav', path: '/fixture/pulse.wav', at: .001, from: 0, to: .999,
  speed: 1, volume: 1, enabled: true, role: 'voice', track: 1, facts };
function plan(sounds, options = {}) {
  return planNleTimeline({ stage: { w: 160, h: 90 }, duration: 1, pictures: [], sounds },
    { title: 'Timed', fps: 30, mediaDir: '/delivery/media', editable: true, audioTracks: 'source',
      audio: 'clips', media: 'copy', footage: 'render', draftAudioSlices: true, ...options });
}

test('sample enclosure includes late and early starts, a one-sample clip, EOF and NTSC edges', () => {
  assert.deepEqual(draftAudioSlice(sound, 30, 30), { start: 0, end: 30, fromSample: 0, count: 47952, lead: 48, samples: 48000 });
  assert.deepEqual(draftAudioSlice({ ...sound, at: -.001, to: 1 }, 30, 30),
    { start: 0, end: 30, fromSample: 48, count: 47952, lead: 0, samples: 48000 });
  assert.deepEqual(draftAudioSlice({ ...sound, at: .499, from: .25, to: .26 }, 30, 30),
    { start: 14, end: 16, fromSample: 12000, count: 480, lead: 1552, samples: 3200 });
  assert.deepEqual(draftAudioSlice({ ...sound, at: .999, from: 47999 / 48000, to: 1.1 }, 30, 30),
    { start: 29, end: 30, fromSample: 47999, count: 1, lead: 1552, samples: 1600 });
  const partial = draftAudioSlice({ ...sound, at: .101, from: .2, to: .25 }, 30000 / 1001, 30);
  assert.deepEqual(partial, { start: 3, end: 5, fromSample: 9600, count: 2400, lead: 43, samples: 3203 });
});

test('reused WAV produces independent cuts, with lane allocation and mute remaining editable', () => {
  const timeline = plan([{ ...sound, to: .499 }, { ...sound, id: 'next', at: .499, from: .5, to: .6, volume: 0 }]);
  assert.equal(timeline.files.length, 2);
  assert.equal(new Set(timeline.files.map(f => f.path)).size, 2);
  const info = jianyingDraft(timeline, { name: 'Timed', folder: '/delivery', root: '/' }).info;
  const audio = info.tracks.filter(t => t.type === 'audio');
  assert.equal(audio.length, 2);
  const clips = audio.map(t => t.segments[0]);
  assert.deepEqual(clips.map(c => c.volume), [1, 0]);
  assert.deepEqual(clips.map(c => c.target_timerange), [{ start: 0, duration: 500000 }, { start: 466667, duration: 133333 }]);
  assert.notEqual(clips[0].material_id, clips[1].material_id);
});

test('linked, original, automatic and other editors retain their original media references', () => {
  for (const settings of [{ media: 'link' }, { footage: 'source' }, { footage: 'auto' }, { draftAudioSlices: false }]) {
    const p = plan([sound], settings);
    const expected = settings.media === 'link' ? 'link' : 'copy';
    assert.equal(p.files.length, 1);
    assert.equal(p.files[0].job.kind, expected);
    assert.equal(p.files[0].job.from, sound.path);
    if (expected === 'link') assert.equal(p.files[0].path, sound.path);
  }
  assert.equal(plan([sound], { audio: 'stems', stems: ['voice'] }).files[0].job.kind, 'stem');
  for (const change of [{ at: 0, to: 1 }, { picture: 'shot' }, { within: 'nested' }, { extracted: 'stream 2' },
    { speed: 2 }, { reverse: true }, { fade: [.1, 0] }, { levels: [[0, 1]] }, { path: '/input.mp3' },
    ...[{ duration: 0 }, { channels: 6 }, { audioCodec: 'pcm_f32le' }, { sampleRate: 44100 }, { hasVideo: true }].map(f => ({ facts: { ...facts, ...f } }))]) {
    assert.equal(draftAudioSlice({ ...sound, ...change }, 30, 30), null);
  }
});

const hasFfmpeg = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;
test('actual generated WAV preserves every source sample on both channels, including one-sample tails', { skip: !hasFfmpeg }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'openfilm-draft-clock-'));
  const ff = (args, input) => execFileSync('ffmpeg', ['-v', 'error', '-nostdin', ...args], { input });
  try {
    const source = Buffer.alloc(48000 * 4);
    for (let i = 0; i < 48000; i++) {
      source.writeInt16LE((i * 337) % 32000 - 16000, i * 4);
      source.writeInt16LE((i * 541) % 24000 - 12000, i * 4 + 2);
    }
    const path = join(root, 'two channels.wav');
    ff(['-f', 's16le', '-ar', '48000', '-ac', '2', '-i', 'pipe:', '-c:a', 'pcm_s16le', path], source);
    const probed = await probeSource(path, true);
    assert.equal(probed.audioCodec, 'pcm_s16le');
    const changes = [{}, { at: -.001, to: 1 }, { at: .499, from: .25, to: .26 }, { at: .999, from: 47999 / 48000, to: 1.1 }];
    for (const [i, change] of changes.entries()) {
      const p = plan([{ ...sound, ...change, path, facts: probed }]);
      const job = p.files[0].job;
      assert.equal(job.kind, 'draft-audio-slice');
      const out = join(root, `slice-${i}.wav`);
      ff(draftAudioSliceArgs(job, out));
      const actual = ff(['-i', out, '-map', '0:a:0', '-c:a', 'pcm_s16le', '-f', 's16le', 'pipe:']);
      const expected = Buffer.alloc(job.samples * 4);
      source.copy(expected, job.lead * 4, job.fromSample * 4, (job.fromSample + job.count) * 4);
      assert.ok(actual.equals(expected), `every PCM byte of case ${i} must match the oracle`);
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});
