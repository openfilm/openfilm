import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createExports } from './exports.mjs';
import { filmHtml } from '../lib/film-doc.mjs';

/* An editing project of a project's second timeline that holds a compound clip (a person, 2026-12-09: several timelines,
   made in several conversations, fail to export almost every time). The film is drawn from the project around the timeline, so
   the page names the compound clip's sound from there (`assets/shot.mp4`); it was looked for in the timeline's folder
   (`timelines/Second/assets/shot.mp4`) and the export failed with "Cannot inspect the audio in compound clip". An
   editing project of all the timelines, which the dialog offers first, failed the same way for every timeline. */

const haveFfmpeg = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;
const ffmpeg = { skip: !haveFfmpeg && 'no ffmpeg', timeout: 240_000 };
const WIDE = { w: 320, h: 180 };
let scratch;
let root;

before(() => {
  scratch = mkdtempSync(join(tmpdir(), 'of-export-timeline-compound-'));
  process.env.OPENFILM_HOME = join(scratch, 'home');
  process.env.OPENFILM_EXPORTS = join(scratch, 'Exports');
  root = join(scratch, 'Project');
  /* the main film; timelines/Second, a compound clip of its own (parts/c1) and a clip; timelines/Third, Second as a clip */
  const films = {
    '': [{ src: 'assets/shot.mp4', id: 'shot', time: [0, 1] }],
    'timelines/Second/parts/c1': [{ src: '../../../../assets/shot.mp4', id: 'v1', time: [0, 1] }],
    'timelines/Second': [{ src: 'parts/c1/film.html', id: 'c1', time: [0, 1] }, { src: '../../assets/shot.mp4', id: 'v2', at: 1, time: [0, 1] }],
    'timelines/Third': [{ src: '../Second/film.html', id: 't2', time: [0, 2] }],
  };
  for (const at of ['', 'timelines/Second', 'timelines/Third']) {
    mkdirSync(join(root, at, '.openfilm'), { recursive: true });
    writeFileSync(join(root, at, '.openfilm', 'id'), `${at.replace(/\W/g, '') || 'main'}\n`);
  }
  mkdirSync(join(root, 'timelines/Second/parts/c1'), { recursive: true });
  mkdirSync(join(root, 'assets'), { recursive: true });
  if (haveFfmpeg) {
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=25:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
      '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', join(root, 'assets', 'shot.mp4')]);
  }
  for (const [at, clips] of Object.entries(films)) writeFileSync(join(root, at, 'film.html'), filmHtml({ stage: WIDE, tracks: [{ clips }] }));
});
after(() => rmSync(scratch, { recursive: true, force: true }));

const timelines = () => ['', 'timelines/Second', 'timelines/Third']
  .map((folder) => ({ id: folder.replace(/\W/g, '') || 'main', path: folder ? join(root, folder) : root, folder, name: folder ? folder.split('/')[1] : 'Main' }));

async function exported(/** @type {any} */ exports, /** @type {string} */ id, /** @type {string} */ jobId) {
  for (;;) {
    const state = exports.list(id).find((/** @type {any} */ j) => j.id === jobId);
    if (['done', 'failed', 'cancelled'].includes(state.status)) return state;
    await new Promise((done) => setTimeout(done, 50));
  }
}

/** The XML the export wrote: the file itself, or the one in the folder it made. */
const xmlOf = (/** @type {string} */ out) => readFileSync(statSync(out).isDirectory() ? join(out, `${out.split(/[\\/]/).pop()}.xml`) : out, 'utf8');

test('a timeline holding a compound clip exports as an editing project, the clip\'s sound in it', ffmpeg, async () => {
  const exports = createExports({ drafts: () => null });
  const second = timelines()[1];
  const [job] = exports.startAll({ id: second.id, name: second.name, path: second.path }, { jobs: [{ kind: 'nle', format: 'xml' }] });
  const state = await exported(exports, second.id, job.id);
  assert.equal(state.status, 'done', state.error);
  const xml = xmlOf(state.out);
  assert.match(xml, /<name>c1\/v1<\/name>/, 'the compound clip\'s sound is a clip of the sequence');
});

test('every timeline of a project, one holding a compound clip and one playing that, exports as one editing project', ffmpeg, async () => {
  const exports = createExports({ drafts: () => null });
  const all = timelines();
  for (const format of ['xml', 'fcpxml']) {
    const [job] = exports.startAll({ id: all[0].id, name: 'Project', path: root }, { jobs: [{ kind: 'nle', format, timelines: all.map((t) => t.id) }] },
      { timelines: all, name: 'Project' });
    const state = await exported(exports, all[0].id, job.id);
    assert.equal(state.status, 'done', `${format}: ${state.error}`);
  }
});
