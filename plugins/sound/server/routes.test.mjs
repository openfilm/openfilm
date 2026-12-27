import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, utimesSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'of-sound-routes-')));
after(() => rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
process.env.OPENFILM_HOME = join(scratch, 'home');
process.env.OPENFILM_SHARED_HOME = join(scratch, 'shared');
process.env.OPENFILM_LIBRARY = join(scratch, 'library');
process.env.OPENFILM_SKILLS = join(scratch, 'Skills');
process.env.OPENFILM_NO_UPDATE_CHECK = '1';
const { startStudio } = await import('openfilm/server');
const { setPluginOn } = await import('openfilm/plugins');
const { HttpError, inside, readable } = await import('openfilm/plugin-server');
const { analyzeRecording } = await import('../server.mjs');

test('Sound measures project files, and its routes are there only while it is on', { timeout: 60_000 }, async (t) => {
  const film = join(process.env.OPENFILM_LIBRARY, 'Mix');
  mkdirSync(join(film, 'assets'), { recursive: true });
  writeFileSync(join(film, 'film.html'), '<!doctype html><html><head></head><body></body></html>\n');
  const studio = await startStudio({ port: 0, openBrowser: () => {} });
  t.after(() => studio.close());
  const headers = { 'x-studio-key': studio.key, 'content-type': 'application/json' };
  const { projects } = await (await fetch(`${studio.origin}/api/projects`, { headers })).json();
  const project = projects.find((p) => p.path === film);
  assert.ok(project);
  const src = 'assets/访谈 01.mkv';
  const route = async (status) => {
    const response = await fetch(`${studio.origin}/api/plugins/sound/projects/${project.id}/repair-preview`, {
      method: 'POST', headers, body: JSON.stringify({ src, from: 0, to: 0 }),
    });
    assert.equal(response.status, status, await response.text());
  };
  await route(400);
  const post = async (options = {}, status = 200) => {
    const signal = AbortSignal.timeout(20_000);
    if (status === 200) return analyzeRecording({ HttpError, inside, readable }, film, { src, from: 0.5, to: 1.75, ...options }, signal);
    return analyzeRecording({ HttpError, inside, readable }, film, { src, from: 0.5, to: 1.75, ...options }, signal)
      .then(() => assert.fail(JSON.stringify(options)), (error) => { assert.equal(error.status, status, String(error)); return error; });
  };
  for (const bad of [{ src: 'https://example.org/a.mp4' }, { src: 'film.html' }, { stream: 0 }, { stream: 1.5 }, { from: -1 }]) await post(bad, 400);
  await post({}, 404);

  const ffmpeg = spawnSync('ffmpeg', ['-version'], { windowsHide: true }).status === 0;
  await t.test('video, source range, second stream, silence and fresh sidecar times', { skip: !ffmpeg }, async () => {
    execFileSync('ffmpeg', ['-hide_banner', '-nostdin', '-v', 'error',
      '-f', 'lavfi', '-i', 'color=c=black:s=32x32:r=10:d=2',
      '-f', 'lavfi', '-i', 'aevalsrc=if(lt(t\\,1.25)\\,0.5\\,0.002)*sin(2*PI*500*t):s=48000:d=2',
      '-f', 'lavfi', '-i', 'aevalsrc=0.1*sin(2*PI*500*t)|-0.1*sin(2*PI*500*t):s=48000:d=2',
      '-f', 'lavfi', '-i', 'anullsrc=r=48000:d=2', '-map', '0:v', '-map', '1:a', '-map', '2:a', '-map', '3:a',
      '-c:v', 'ffv1', '-c:a', 'pcm_s16le', join(film, src)], { windowsHide: true, timeout: 10_000 });
    const raw = await post();
    assert.equal(raw.method, 'energy');
    assert.ok(Math.abs(raw.activeDb + 9.03) < 0.1);
    assert.ok(Math.abs(raw.peakDb + 6.02) < 0.1);
    assert.ok(Math.abs(raw.noiseDb + 57) < 0.2);
    assert.deepEqual(raw.ranges, [[0.5, 1.25]]);
    assert.equal(raw.peaks.length, 240);
    assert.ok(raw.peaks[0] > 0.49 && raw.peaks.at(-1) < 0.003);

    const vtt = join(film, 'assets/访谈 01.vtt');
    writeFileSync(vtt, 'WEBVTT\n\n00:00.600 --> 00:00.950\nSpeech\n');
    const timed = await post();
    assert.equal(timed.method, 'transcript');
    assert.deepEqual(timed.ranges, [[0.6, 0.95]]);
    const second = await post({ stream: 2 });
    assert.equal(second.method, 'energy');
    assert.ok(Math.abs(second.activeDb + 23.01) < 0.1, 'stereo channels do not cancel');
    const silent = await post({ stream: 3 });
    assert.deepEqual([silent.activeDb, silent.peakDb, silent.ranges], [null, null, []]);
    assert.ok(silent.peaks.every((p) => p === 0));
    const none = await post({ stream: 4 }, 422);
    assert.match(none.message, /No audio/);
    utimesSync(vtt, 1, 1);
    assert.equal((await post()).method, 'energy', 'old sidecars cannot time a new take');

    // Check the other common containers and a video with no sound stream at all.
    execFileSync('ffmpeg', ['-hide_banner', '-nostdin', '-v', 'error', '-i', join(film, src),
      '-map', '0:a:0', '-ar', '44100', join(film, 'assets/mono.wav'),
      '-map', '0:a:1', '-c:a', 'aac', join(film, 'assets/song.m4a'),
      '-map', '0:v', '-c:v', 'mpeg4', join(film, 'assets/silent.mp4')], { windowsHide: true, timeout: 10_000 });
    const wav = await post({ src: 'assets/mono.wav', from: 0, to: 0.2 });
    assert.ok(wav.peaks.every((n) => n > 0.45), 'the waveform covers even a 200 ms selection');
    assert.ok(Math.abs(wav.activeDb + 9.03) < 0.1);
    const aac = await post({ src: 'assets/song.m4a', from: 0, to: 1 });
    assert.ok(Math.abs(aac.activeDb + 23.01) < 0.5);
    assert.match((await post({ src: 'assets/silent.mp4' }, 422)).message, /No audio/);
  });
  setPluginOn('sound', false);
  await route(404);
});
