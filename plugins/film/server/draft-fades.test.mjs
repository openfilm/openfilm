/* A clip an editor's project has drawn is drawn over whole frames of the project: 0.45 s is 11 frames at 25 a second, 0.44 s.
   Its fade came along as long as it was, so the film made of the clip alone could not be read, and the export failed with
   "film.html:51: fade [0.45, 0] is longer than the clip (0.44 s)" (a person's 剪映 draft, 2026-12-29: each timeline went
   out alone, at its own rate, and not all of them in one draft, at the rate of the one shown). */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmHtml, readFilmFile } from '../lib/film-doc.mjs';
import { createExports } from './exports.mjs';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const ffmpeg = { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 };

let scratch, root;
const was = { home: process.env.OPENFILM_HOME, exports: process.env.OPENFILM_EXPORTS };
before(() => {
  scratch = mkdtempSync(join(tmpdir(), 'of-draft-fades-'));
  process.env.OPENFILM_HOME = join(scratch, 'home');
  process.env.OPENFILM_EXPORTS = join(scratch, 'Exports');
  root = join(scratch, 'Film');
  mkdirSync(join(root, '.openfilm'), { recursive: true });
  mkdirSync(join(root, 'assets'));
  if (hasFfmpeg) execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=25:duration=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(root, 'assets', 'shot.mp4')]);
  writeFileSync(join(root, 'card.html'), '<!doctype html><meta name="viewport" content="width=320, height=180"><style>body { margin: 0; background: #c33; }</style><script>window.film = { width: 320, height: 180, fps: 25, duration: 2, ready: Promise.resolve(), frame() {} }</script>');
  /* each as long as its fades, none a whole number of frames; the footage with a look only a browser draws */
  const look = 'filter: hue-rotate(40deg) blur(1px)';
  writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [
      { src: 'card.html', id: 'page', at: 0, time: [0, 0.45], overrides: [{ fade: [0.45, 0] }] },
      { src: 'card.html', id: 'both', at: 0.5, time: [0.2, 0.65], overrides: [{ fade: [0.2, 0.25] }] },
      { src: 'assets/shot.mp4', id: 'shot', at: 1, time: [0.333, 0.828], speed: 1.1, style: look, overrides: [{ fade: [0.225, 0.225] }] },
      { src: 'assets/shot.mp4', id: 'back', at: 1.5, time: [0.4, 0.85], reverse: true, overrides: [{ fade: [0, 0.45] }] },
    ] }] }));
});
after(() => {
  for (const [name, value] of [['OPENFILM_HOME', was.home], ['OPENFILM_EXPORTS', was.exports]]) if (value === undefined) delete process.env[name]; else process.env[name] = value;
  rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
});

/** A film as an editor's project; `timelines`: several of them in one. @param {string} format */
async function project(format, { path = root, fps = 25, timelines } = {}) {
  const drafts = mkdtempSync(join(scratch, `${format}-`));
  const exports = createExports({ drafts: () => drafts });
  const ask = { kind: 'nle', format, fps, ...(timelines ? { timelines: timelines.map((t) => t.id) } : {}) };
  const [{ id }] = exports.startAll({ id: 'film', name: 'Film', path }, { jobs: [ask] }, timelines ? { timelines } : {});
  for (;;) {
    const job = exports.list('film').find((j) => j.id === id);
    if (['done', 'failed', 'cancelled'].includes(job?.status)) return job;
    await new Promise((r) => setTimeout(r, 20));
  }
}

test('clips as long as their fades, off the frame grid: a 剪映 draft is made, each clip on whole frames', ffmpeg, async () => {
  assert.deepEqual(readFilmFile(readFileSync(join(root, 'film.html'), 'utf8')).problems, [], 'the film itself is right');
  const job = await project('jianying');
  assert.equal(job.status, 'done', job.error);
  const clips = JSON.parse(readFileSync(job.out, 'utf8')).tracks.filter((t) => t.type === 'video').flatMap((t) => t.segments.map((s) => s.target_timerange));
  assert.deepEqual(clips.map((c) => c.duration), [440_000, 440_000, 440_000, 440_000], '11 frames each');
});

test('and a Premiere Pro project, whose drawn footage is its whole file', ffmpeg, async () => {
  const job = await project('xml');
  assert.equal(job.status, 'done', job.error);
});

test('two timelines in one draft: the other one\'s clips on the frames of the one shown', ffmpeg, async () => {
  const main = join(scratch, 'Two'), second = join(main, 'timelines', 'Second');
  for (const dir of [join(main, '.openfilm'), join(second, '.openfilm')]) mkdirSync(dir, { recursive: true });
  const card = readFileSync(join(root, 'card.html'));
  for (const dir of [main, second]) writeFileSync(join(dir, 'card.html'), card);
  const film = (...clips) => filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips }] });
  writeFileSync(join(main, 'film.html'), film({ src: 'card.html', id: 'a', at: 0, time: [0, 1] }));
  writeFileSync(join(second, 'film.html'), film({ src: 'card.html', id: 'title', at: 1, time: [0, 0.45], overrides: [{ fade: [0.45, 0] }] }));
  const timelines = [{ id: 'film', path: main, folder: '.', name: 'Main' }, { id: 'second', path: second, folder: 'timelines/Second', name: 'Second' }];
  const alone = await project('jianying', { path: second, fps: 30 });
  assert.equal(alone.status, 'done', alone.error);
  const both = await project('jianying', { path: main, timelines });
  assert.equal(both.status, 'done', both.error);
});
