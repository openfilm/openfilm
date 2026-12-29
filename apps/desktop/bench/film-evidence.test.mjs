import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { filmHtml } from '../../../plugins/film/lib/film-doc.mjs';
import { inspectFilm } from './film-evidence.mjs';

test('Edit and delivery checks cover every frame, including defects between cuts', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'film-evidence-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = name => join(dir, name);
  const ffmpeg = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-nostdin', ...args], { cwd: dir });
  const source = 'testsrc2=s=320x180:r=24:d=1[a];color=white:s=320x180:r=24:d=1[b];color=black:s=320x180:r=24:d=2[c];[a][b][c]concat=n=3:v=1:a=0';
  const sound = 'anoisesrc=seed=1:amplitude=0.05:r=48000:d=1,apad=whole_dur=4';
  ffmpeg('-f', 'lavfi', '-i', source, '-f', 'lavfi', '-i', sound, '-c:v', 'libx264', '-c:a', 'aac', 'full 01.mp4');
  const src = 'full 01.mp4';
  const clips = [0, 1, 2].map((at, i) => ({ id: 'clip' + i, src: i ? src : './' + src, at, time: [at, [1, 2, 4][i]] }));
  writeFileSync(file('film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips }, { clips: [{ src, sound: true, time: [0, 2], at: 0.5 }] },
    { hidden: true, clips: [{ src: 'offline.mp4', at: 40 }] },
  ] }));
  const check = (movie, request = { duration: 4 }) => inspectFilm(file('film.html'), file(movie), { fps: 24, ...request });
  utimesSync(file(src), 100, 100);
  const result = await check(src);
  assert.deepEqual(result.errors, []);
  assert.equal(result.review.timelineNewerThanMovie, true);
  assert.equal(result.edit.videoClips, 3);
  assert.equal(result.edit.sourceFiles, 1);
  assert.equal(result.edit.videoSources, 1);
  assert.equal(result.edit.uniqueVideoRanges, 3);
  assert.equal(result.edit.audioTracks, 2);
  assert.equal(result.edit.audioSources, 1);
  assert.equal(result.edit.embeddedAudioClips, 3);
  assert.equal(result.edit.peakAudioLayers, 2);
  assert.equal(result.edit.audioOverlap, 2);
  assert.deepEqual(result.edit.pictureGaps, []);
  assert.equal(result.video.frames, 96);
  assert.equal(result.video.offGrid, 0);
  assert.equal(result.audio.offGrid, 0);
  assert.ok(Number.isFinite(result.audio.lufs) && Number.isFinite(result.audio.truePeakDbtp));
  assert.deepEqual(result.review.cuts.joins, [1, 2]);
  assert.deepEqual(result.review.cuts.unconfirmed, []);
  assert.ok(result.review.black.some(([start, end]) => start === 2 && end > 3.9));
  assert.ok(result.review.freeze.some(([start, end]) => start === 2 && end === 4));
  assert.ok(result.review.silence.some(([start, end]) => Math.abs(start - 1) < 0.05 && end >= 3.99));

  ffmpeg('-i', src, '-vf', 'select=not(eq(n\\,11))', '-fps_mode', 'vfr', '-an', 'missing.mp4');
  const broken = await check('missing.mp4', { minDuration: 120, maxDuration: 180 });
  assert.equal(broken.video.frames, 95);
  assert.ok(broken.video.offGrid > 0);
  assert.equal(broken.video.firstOffGrid, 11);
  assert.ok(broken.errors.includes('Missing audio'));
  assert.ok(broken.errors.includes('Edit requires 96 frames, decoded 95'));
  assert.equal(broken.errors.filter(s => s.includes('requested 120–180 s')).length, 3);

  ffmpeg('-i', src, '-map', '0:v', '-c:v', 'copy', '-map', '0:a', '-af', 'atrim=end=3', 'short.mp4');
  const short = await check('short.mp4');
  assert.ok(short.errors.some(s => s.includes('Audio minus video end')));
  assert.ok(short.audio.endMinusVideoMs < -900);
});

test('a page timed in JavaScript is opened only on request, using its real duration', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'film-clock-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const film = join(dir, 'film.html'), movie = join(dir, 'test.mp4');
  writeFileSync(join(dir, 'clock.html'), '<script>window.film = { duration: Math.sqrt(4), frame() {} }</script>');
  writeFileSync(film, filmHtml({ stage: { w: 160, h: 90 }, tracks: [{ clips: [{ id: 'clock', src: 'clock.html' }] }] }));
  assert.match((await inspectFilm(film, movie)).errors[0], /--load-pages/);
  const loaded = await inspectFilm(film, movie, {}, { loadPages: true });
  assert.equal(loaded.edit.duration, 2, loaded.errors.join('\n'));
  assert.equal(loaded.edit.clips[0].end, 2);
});

test('adjacent decimal trims leave no zero-length picture gap', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'film-rounding-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const film = join(dir, 'film.html');
  writeFileSync(join(dir, 'card.html'), '<main>test</main>');
  writeFileSync(film, '<section><iframe id="a" src="card.html#t=0.4,0.7"></iframe><iframe id="b" src="card.html#t=0,1" at="0.3"></iframe></section>');
  const result = await inspectFilm(film, join(dir, 'test.mp4'));
  assert.deepEqual(result.edit.pictureGaps, []);
});
