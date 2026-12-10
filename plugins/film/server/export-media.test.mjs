import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { filmHtml } from '../lib/film-doc.mjs';
import { createExports } from './exports.mjs';
import { probeSource } from './nle.mjs';

const ffmpeg = { skip: spawnSync('ffmpeg', ['-version']).status !== 0, timeout: 30_000 };
async function ended(exports, job, signal) {
  for (;;) {
    const current = exports.list(job.project).find((j) => j.id === job.id);
    if (['done', 'failed', 'cancelled'].includes(current.status)) return current;
    await wait(30, undefined, { signal });
  }
}

test('batch source exports use the saved trims and the chosen audio stream', ffmpeg, async (t) => {
  const sourceRoot = mkdtempSync(join(tmpdir(), 'of-source-clips-'));
  const home = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = join(sourceRoot, 'home');
  t.after(() => {
    if (home === undefined) delete process.env.OPENFILM_HOME;
    else process.env.OPENFILM_HOME = home;
    rmSync(sourceRoot, { recursive: true, force: true });
  });
  const source = join(sourceRoot, '素材.mp4');
  const folder = join(sourceRoot, 'exports');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', "color=blue:size=160x90:rate=30:duration=3,drawbox=color=red:t=fill:enable='lt(t,0.5)'",
    '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono:d=3',
    '-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=48000:duration=3',
    '-map', '0:v', '-map', '1:a', '-map', '2:a', '-c:v', 'libx264', '-g', '90', '-c:a', 'aac', source]);
  const film = filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ id: 'first', src: '素材.mp4', time: [0.7, 1.9], speed: 2, reverse: true }] },
    { clips: [{ id: 'second', src: '素材.mp4', time: [1.1, 1.7], sound: true, stream: 2 }] },
  ] });
  writeFileSync(join(sourceRoot, 'film.html'), film);
  const exports = createExports();
  const ask = (clip) => ({ kind: /** @type {const} */ ('media'), clip, name: '片段' });
  const selected = { id: 'p', name: 'Sources', path: sourceRoot };
  assert.throws(() => exports.startAll(selected, { folder, jobs: [ask('first'), ask('unknown')] }), /does not reference/);
  assert.equal(exports.list(selected.id).length, 0);

  const batch = exports.startAll(selected, { folder, jobs: [ask('first'), ask('second'), ask('first')] });
  const jobs = await Promise.all(batch.map((job) => ended(exports, job, t.signal)));
  assert.deepEqual(jobs.map((job) => [job.status, job.error]), jobs.map(() => ['done', undefined]));
  assert.deepEqual(jobs.map((job) => basename(job.outputs[0])), ['片段.mp4', '片段.wav', '片段 2.mp4']);
  const [picture, audio] = await Promise.all(batch.slice(0, 2).map((_, i) => probeSource(jobs[i].outputs[0])));
  assert.equal(picture.w, 160);
  assert.equal(picture.h, 90);
  assert.equal(picture.sounds, 2);
  assert.ok(Math.abs(picture.duration - 1.2) < 0.05, String(picture.duration));
  assert.ok(Math.abs(audio.duration - 0.6) < 0.01, String(audio.duration));
  const rgb = execFileSync('ffmpeg', ['-v', 'error', '-i', jobs[0].outputs[0], '-an', '-frames:v', '1',
    '-vf', 'scale=1:1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1']);
  assert.ok(rgb[2] > rgb[0] * 4, 'the cut starts after the preceding red keyframe');
  const pcm = execFileSync('ffmpeg', ['-v', 'error', '-i', jobs[1].outputs[0], '-f', 's16le', 'pipe:1']);
  assert.ok(pcm.some((sample) => sample !== 0), 'the chosen stream contains the tone');
});
