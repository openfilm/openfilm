/* A draft whose film is being read when the browser ends (it crashed, or was ended for its memory): read again in a new
   one, and a clip it ends on each time drawn instead. Before, the export failed at once with "page.evaluate: Target
   page, context or browser has been closed" (a person's 剪映 draft, 2026-12-29). */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { closeBrowsers } from 'openfilm/browser';
import { filmHtml } from '../lib/film-doc.mjs';
import { draftPictureMotion } from './draft-pictures.mjs';
import { createExports } from './exports.mjs';
import { draftFile } from './jianying.mjs';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const ffmpeg = { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 };
const NOT_READ = 'the browser ended while it was read';

let scratch, root;
const was = { home: process.env.OPENFILM_HOME, exports: process.env.OPENFILM_EXPORTS };
before(() => {
  scratch = mkdtempSync(join(tmpdir(), 'of-draft-ended-'));
  process.env.OPENFILM_HOME = join(scratch, 'home');
  process.env.OPENFILM_EXPORTS = join(scratch, 'Exports');
  root = join(scratch, 'Film');
  mkdirSync(join(root, '.openfilm'), { recursive: true });
  mkdirSync(join(root, 'assets'));
  if (hasFfmpeg) execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=25:duration=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(root, 'assets', 'shot.mp4')]);
  /* each fades in, so where it is is read in the browser */
  writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: ['a', 'b', 'c'].map((id, i) => ({ src: 'assets/shot.mp4', id, at: i, time: [0, 1], overrides: [{ fade: [0.4, 0] }] })) }] }));
});
after(() => {
  for (const [name, value] of [['OPENFILM_HOME', was.home], ['OPENFILM_EXPORTS', was.exports]]) if (value === undefined) delete process.env[name]; else process.env[name] = value;
  rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
});

/** The film as a draft, the browser ended the first `times` times it gets to a second clip. */
async function draft(name, times) {
  const drafts = join(scratch, name);
  mkdirSync(drafts);
  const seen = [];
  let ended = 0, ending = false;
  const exports = createExports({ drafts: () => drafts, onChange: ({ phase, phaseProgress, progress }) => {
    seen.push(progress);
    if (phase !== 'preparing' || !(phaseProgress > 0.5) || ended >= times || ending) return;
    ended++;
    ending = true;
    void closeBrowsers().then(() => { ending = false; });
  } });
  const { id } = exports.start({ id: 'film', name: 'Film', path: root }, { kind: 'nle', format: 'jianying', fps: 25 }, {});
  for (;;) {
    const job = exports.list('film').find((j) => j.id === id);
    if (['done', 'failed', 'cancelled'].includes(job?.status)) return { job, seen, ended };
    await new Promise((r) => setTimeout(r, 20));
  }
}
const clipsOf = (job) => JSON.parse(readFileSync(job.out, 'utf8')).tracks.filter((t) => t.type === 'video').flatMap((t) => t.segments.map((s) => s.target_timerange));

test('a browser that ends while a draft\'s film is read: read again in another, every clip still the editor\'s own', ffmpeg, async () => {
  const { job, seen, ended } = await draft('Once', 1);
  assert.equal(job.status, 'done', job.error);
  assert.equal(ended, 1);
  assert.deepEqual(job.draftPictures, { a: 'native', b: 'native', c: 'native' });
  assert.equal(clipsOf(job).length, 3);
  assert.deepEqual(seen, [...seen].sort((a, b) => a - b), 'progress never goes backwards');
  const log = JSON.parse(readFileSync(join(process.env.OPENFILM_HOME, 'logs', 'exports.log'), 'utf8').trim().split('\n').at(-1));
  assert.deepEqual(log.renderRetries.map((r) => [r.failure, r.error]), [['passing', 'the browser drawing the page closed']], 'the log says it went on after one');
});

test('a browser that ends every time: the clips it could not read are drawn, and the draft is made', ffmpeg, async () => {
  const { job, ended } = await draft('Always', Infinity);
  assert.equal(job.status, 'done', job.error);
  assert.ok(ended >= 3);
  assert.ok(Object.values(job.draftPictures).includes(NOT_READ), JSON.stringify(job.draftPictures));
  assert.equal(clipsOf(job).length, 3, 'all three are there');
  assert.ok(existsSync(join(dirname(job.out), draftFile())));
  assert.ok(readdirSync(join(dirname(job.out), 'media')).length > 1, 'those drawn beside the footage');
});

test('what ended the reading of a clip is what is said, not that its page is gone', async () => {
  let reads = 0;
  const film = {
    seek: async () => { throw new Error('the page took more memory than this computer can spare'); },
    capture: async () => Buffer.alloc(0),
    page: { evaluate: async () => { if (++reads > 2) throw new Error('page.evaluate: Target page, context or browser has been closed'); return reads === 1 ? { filter: 'none', clipPath: 'none', maskImage: 'none' } : undefined; } },
  };
  await assert.rejects(draftPictureMotion(film, { id: 'a', kind: 'video', at: 0, length: 1, seconds: [0], fade: null, stage: { w: 320, h: 180 }, file: { w: 320, h: 180 } }), /took more memory/);
  assert.equal(reads, 3);
});
