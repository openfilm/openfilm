import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clipSpan, readFilmFile } from '../lib/film-doc.mjs';
import { jianyingDraft } from './jianying.mjs';
import { planNleTimeline } from './nle.mjs';
import { draftTimedRange, retimeIsolatedSounds, writeDraftTimedFootage } from './draft-timed-footage.mjs';

const facts = { w: 160, h: 90, fps: 30000 / 1001, duration: 2.002, hasVideo: true, hasAudio: true, channels: 2, timedSourceTicks: 30_000 };
const picture = { id: 'eof', kind: 'video', path: '/test/source.mp4', src: 'source.mp4', at: 0, end: 0.8, from: 1.602,
  to: 2.002, writtenFrom: 1.6016, timedAudio: '/verified/audio.f32le', speed: 0.5, facts, track: 0, hidden: false };
const options = { fps: 30, title: 'film', footage: 'render', media: 'copy', audio: 'clips', mediaDir: '/out',
  editable: true, embeddedAudio: true, audioTracks: 'source' };
function plan(override = {}, opts = {}, soundOverride = {}) {
  const p = { ...picture, ...override };
  return planNleTimeline({ duration: 1, stage: { w: 160, h: 90 }, pictures: [p],
    sounds: p.facts.hasAudio ? [{ ...p, picture: p.id, enabled: true, volume: 1, role: 'footage', ...soundOverride }] : [] }, { ...options, ...opts });
}

test('a rendered forward NTSC tail has its own frame and audio clock, with complete original footage beside it', () => {
  const timeline = plan();
  assert.deepEqual(timeline.files.map((f) => f.job.kind), ['copy', 'draft-timed-footage']);
  const timed = timeline.files[1];
  assert.equal(timed.job.start, 1.6016);
  for (const c of [timeline.video[0].clips[0], timeline.audio[0].clips[0]]) {
    assert.deepEqual([c.fileId, c.start, c.end, c.in, c.out, c.speed ?? 1], [timed.id, 0, 24, 0, 24, 1]);
  }
  assert.equal(plan({ writtenFrom: 1.602 }).files[1].job.start, 1.602);
  assert.equal(plan({ facts: { ...facts, hasAudio: false } }).files[1].job.channels, 0);
  assert.equal(plan({}, {}, { enabled: false }).audio[0].clips[0].enabled, false);
});
test('source and link keep the editable speed and handles; unrelated formats, retimes and trims retain their routes', () => {
  for (const [p, opts, sound] of [
    [{}, { footage: 'source' }], [{}, { footage: 'auto' }], [{}, { media: 'link' }], [{}, { audio: 'stems' }], [{}, { fps: 29.97 }],
    [{ writtenFrom: undefined }], [{ timedAudio: undefined }], [{ reverse: true }], [{ styled: true }], [{ faded: true }], [{ to: 1.9 }],
    [{ facts: { ...facts, timedSourceTicks: undefined } }], [{ facts: { ...facts, fps: 60 } }], [{ facts: { ...facts, timedSourceTicks: 1_000_003 } }], [{ speed: 1.25 }], [{}, {}, { path: '/other.wav' }],
  ]) assert.equal(plan(p, opts, sound).files.some((file) => file.job.kind === 'draft-timed-footage'), false);
  const original = plan({}, { footage: 'source' });
  assert.equal(original.video[0].clips[0].speed, 0.5);
  assert.equal(original.video[0].clips[0].draftSourceRange.start, 1_602_000);
});
test('a silent 2× original keeps its NTSC in point in both copied and linked Jianying drafts', () => {
  const { doc } = readFilmFile('<section><video src="source.mp4#t=1.6016,2.002" speed="2"></video></section>');
  const { from, to, speed, length } = clipSpan(doc.tracks[0].clips[0], facts.duration);
  // Original footage goes through the normal clip clock without the renderer's written start.
  const shot = { from, to, speed, end: length, writtenFrom: undefined, timedAudio: undefined, facts: { ...facts, hasAudio: false } };
  for (const media of ['copy', 'link']) {
    const timeline = plan(shot, { footage: 'source', media });
    assert.deepEqual(timeline.files.map(file => file.job.kind), [media]);
    const { info } = jianyingDraft(timeline, { name: 'Film', root: '/out', folder: '/out/Film' });
    const [segment] = info.tracks[0].segments;
    assert.equal(segment.speed, 2);
    assert.equal(segment.source_timerange.start, 1_601_600);
  }
});
test('repeated identical EOF trims share the same baked media while keeping independent timeline clips', () => {
  const pictures = [picture, { ...picture, id: 'again', at: 1, end: 1.8 }];
  const sounds = pictures.map(p => ({ ...p, picture: p.id, role: 'footage', enabled: true, volume: 1 }));
  const timeline = planNleTimeline({ duration: 1.8, stage: { w: 160, h: 90 }, pictures, sounds }, options);
  const clips = timeline.video[0].clips;
  assert.equal(timeline.files.length, 2);
  assert.deepEqual(clips.map(c => [c.start, c.end, c.fileId]), [[0, 24, timeline.files[1].id], [30, 54, timeline.files[1].id]]);
  assert.notEqual(clips[0].id, clips[1].id);
});
test('readFilmFile reports written starts by assigned ID and preserves exact source frames when rounding other trims', () => {
  // 1.6016 is frame 48 at 30000/1001 fps. One microsecond later is off that grid.
  const markup = '<section><video src="a.mp4#t=1.6016,2.002"></video>'
    + '<video id="b" src="a.mp4#t=1.602,2.002"></video>'
    + '<video src="a.mp4#t=1.601601,2.002"></video></section>';
  const written = new Map();
  const withSource = readFilmFile(markup, written);
  assert.deepEqual(withSource, readFilmFile(markup));
  const clips = withSource.doc.tracks[0].clips;
  assert.deepEqual(clips.map(c => [written.get(c.id), c.time[0]]), [
    [1.6016, 48 * 1001 / 30000], [1.602, 1.602], [1.601601, 1.602],
  ]);
});
test('sparse retiming preserves original stereo samples and cannot silently drop a cropped, collided, or sustained transient', () => {
  const pcm = Buffer.alloc(7200 * 8);
  for (let i = 0; i < 480; i++) {
    pcm.writeFloatLE(Math.sin(i / 10), (1300 + i) * 8);
    pcm.writeFloatLE(Math.cos(i / 10), (4800 + i) * 8 + 4);
  }
  for (const speed of [0.5, 2]) {
    const out = retimeIsolatedSounds(pcm, 2, speed, Math.round(7200 / speed));
    assert.ok(out);
    const nonzero = b => [...new Float32Array(b.buffer, b.byteOffset, b.length / 4)].filter(v => v !== 0);
    assert.deepEqual(nonzero(out), nonzero(pcm));
  }
  assert.equal(retimeIsolatedSounds(pcm, 2, 0.5, 4800), null);
  const continuous = Buffer.alloc(4000 * 8);
  for (let i = 0; i < 4000; i++) continuous.writeFloatLE(0.0000001, i * 8);
  assert.equal(retimeIsolatedSounds(continuous, 2, 2, 2000), null);
});

test('an NTSC picture exactly on a half-speed 24 fps boundary and both neighboring microseconds are sampled correctly',
  { skip: spawnSync('ffmpeg', ['-version']).status !== 0 }, async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'openfilm-draft-clock-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const src = join(dir, 'source.mp4'), out = join(dir, 'clip.mov');
    const ff = (args) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-threads', '1', '-filter_threads', '1', '-y', ...args]);
    ff(['-f', 'lavfi', '-i', "nullsrc=s=32x16:r=30000/1001,geq=lum='16+4*N':cb=128:cr=128", '-frames:v', '18',
      '-c:v', 'libx264', '-crf', '0', '-pix_fmt', 'yuv420p', '-video_track_timescale', '30000', src]);
    for (const us of [291999, 292000, 292001]) {
      const from = us / 1e6, duration = 18 * 1001 / 30000;
      const p = { ...picture, path: src, from, writtenFrom: from, to: duration, end: (duration - from) / 0.5,
        facts: { ...facts, duration, hasAudio: false } };
      const timing = draftTimedRange(p, 24);
      await writeDraftTimedFootage({ kind: 'draft-timed-footage', from: src, ...timing, channels: 0 }, out,
        new AbortController().signal, async (args) => ff(args));
      const raw = ff(['-i', out, '-vf', 'extractplanes=y', '-fps_mode', 'passthrough', '-f', 'rawvideo', '-']);
      const actual = Array.from({ length: raw.length / 512 }, (_, i) => Math.round((raw[i * 512] - 16) / 4));
      const expected = actual.map((_, i) => Math.min(17, Number((BigInt(us) * 48n + BigInt(i) * 1000000n) * 30000n / (48n * 1000000n * 1001n))));
      assert.equal(actual.length, timing.frames);
      assert.deepEqual(actual, expected, 'authored source start '+us+'μs');
    }
  });
