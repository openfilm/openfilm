import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createExports } from './exports.mjs';
import { filmHtml } from '../lib/film-doc.mjs';

/* A film whose timeline plays another timeline as a clip, exported as a video (a user, 2026-12-07: "Claude embedded a
   second timeline into the first, and that crashed the export"). The played timeline holds several videos: those not
   near its playhead rest with no file, and each frame of it waited ten seconds for them, so a few minutes' film never
   finished. A timeline put in one it holds fails at once, saying which clip. */

const haveFfmpeg = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;
const ffmpeg = { skip: !haveFfmpeg && 'no ffmpeg', timeout: 240_000 };
const WIDE = { w: 320, h: 180 };
let scratch;

before(() => {
  scratch = mkdtempSync(join(tmpdir(), 'of-export-nested-'));
  process.env.OPENFILM_HOME = join(scratch, 'home');
  process.env.OPENFILM_EXPORTS = join(scratch, 'Exports');
});
after(() => rmSync(scratch, { recursive: true, force: true }));

/** A project with the main film and timelines/B, each film's clips by their sources. */
function project(name, films) {
  const root = join(scratch, name);
  for (const at of Object.keys(films)) {
    mkdirSync(join(root, at, '.openfilm'), { recursive: true });
    writeFileSync(join(root, at, '.openfilm', 'id'), `${name}-${at || 'main'}\n`);
  }
  mkdirSync(join(root, 'assets'), { recursive: true });
  if (haveFfmpeg) {
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=25:duration=4', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4',
      '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', join(root, 'assets', 'shot.mp4')]);
  }
  for (const [at, clips] of Object.entries(films)) writeFileSync(join(root, at, 'film.html'), filmHtml({ stage: WIDE, tracks: [{ clips }] }));
  return root;
}

async function exported(root) {
  const exports = createExports({ drafts: () => null });
  const job = exports.start({ id: 'p', name: 'Nested', path: root }, { kind: 'video' });
  for (;;) {
    const state = exports.list('p').find((j) => j.id === job.id);
    if (['done', 'failed', 'cancelled'].includes(state.status)) return state;
    await new Promise((done) => setTimeout(done, 50));
  }
}

test('a FCPXML export opened on a child timeline resolves sound in its sibling from the served project root', ffmpeg, async () => {
  const root = project('Sibling audio', {
    '': [],
    'timelines/Cut': [{ src: '../Take/film.html', id: 'excerpt', time: [0, 1] }],
    'timelines/Take': [{ src: '../../assets/shot.mp4', id: 'with-sound', time: [1, 3] }],
  });
  const timelines = ['Cut', 'Take'].map((name) => ({ id: name, name, folder: 'timelines/' + name, path: join(root, 'timelines', name) }));
  const queue = createExports();
  const [job] = await queue.submit(timelines[0], { jobs: [{ kind: 'nle', format: 'fcpxml', fps: 25, audio: 'clips', media: 'copy', timelines: ['Cut', 'Take'] }] }, { timelines });
  let result;
  do {
    result = queue.list('Cut').find((j) => j.id === job.id);
    if (result.status === 'waiting' || result.status === 'running') await new Promise((done) => setTimeout(done, 30));
  } while (result.status === 'waiting' || result.status === 'running');
  assert.equal(result.status, 'done', result.error);
  const xml = readFileSync(result.out, 'utf8');
  assert.match(xml, /<ref-clip ref="media-1" name="excerpt"[^>]+duration="25\/25s"/);
  assert.match(xml, /<audio ref="file-1" name="with-sound"/);
  assert.deepEqual(readFileSync(join(dirname(result.out), 'media', 'shot.mp4')), readFileSync(join(root, 'assets', 'shot.mp4')));
});

test('a timeline played as a clip of another exports, its resting videos not waited for', ffmpeg, async () => {
  const inner = [0, 1, 2, 3].map((i) => ({ src: '../../assets/shot.mp4', id: `b${i}`, at: i * 1.5, time: [i % 2, (i % 2) + 1.5] }));
  const root = project('Plays', {
    '': [{ src: 'assets/shot.mp4', id: 'shot', time: [0, 1] }, { src: 'timelines/B/film.html', id: 'b', at: 1, time: [0, 6] }],
    'timelines/B': inner,
  });
  const started = Date.now();
  const job = await exported(root);
  assert.equal(job.status, 'done', job.error);
  /* seven seconds of film: a frame of the played timeline waiting ten seconds would take hours */
  assert.ok(Date.now() - started < 150_000, `took ${(Date.now() - started) / 1000} s`);
  const seconds = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', job.out]).toString());
  assert.ok(Math.abs(seconds - 7) < 0.1, `the film is 7 s long, not ${seconds}`);
});

test('a timeline put in one it holds fails at once, naming the clip', ffmpeg, async () => {
  const root = project('Loop', {
    '': [{ src: 'assets/shot.mp4', id: 'shot', time: [0, 1] }, { src: 'timelines/B/film.html', id: 'b', at: 1, time: [0, 1] }],
    'timelines/B': [{ src: '../../assets/shot.mp4', id: 'inner', time: [0, 1] }, { src: '../../film.html', id: 'back', at: 1, time: [0, 1] }],
  });
  const started = Date.now();
  const job = await exported(root);
  assert.equal(job.status, 'failed');
  assert.match(job.error, /clip "back" of timelines\/B\/film\.html plays \.\.\/\.\.\/film\.html, a film this clip is inside/);
  assert.ok(Date.now() - started < 8000, 'said at once, not after a page waited out its ten seconds');
});

test('a film put in itself fails at once', ffmpeg, async () => {
  const root = project('Self', { '': [{ src: 'assets/shot.mp4', id: 'shot', time: [0, 1] }, { src: './film.html', id: 'self', at: 1, time: [0, 1] }] });
  const job = await exported(root);
  assert.equal(job.status, 'failed');
  assert.match(job.error, /clip "self" of film\.html plays \.\/film\.html, a film this clip is inside/);
});
