import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createExports } from './exports.mjs';
import { readProjectFilm, revOf } from './film.mjs';
import { parseFilmSubtitleStyle } from './film-subtitle.mjs';

const captions = { cues: [{ startMs: 0, durMs: 500, text: 'Local test' }], style: parseFilmSubtitleStyle(null) };

const original = '<!doctype html><body><section><iframe id="title" src="red.html" at="0"></iframe></section></body>';
const edited = original.replace('red.html', 'blue.html');

async function fixture(t) {
  const dir = await fs.mkdtemp(join(tmpdir(), 'of-export-submission-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const earlier = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = join(dir, 'studio');
  t.after(() => { if (earlier === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = earlier; });
  const project = { id: 'local', name: 'Local', path: join(dir, 'film') };
  await fs.mkdir(project.path);
  const file = join(project.path, 'film.html');
  await fs.writeFile(file, original);
  await fs.writeFile(join(project.path, 'red.html'), '<body style="background:red"></body>');
  await fs.writeFile(join(project.path, 'blue.html'), '<body style="background:blue"></body>');
  return { project, file, folder: join(dir, 'out') };
}

async function terminal(exports, project, id) {
  for (let i = 0; i < 500; i++) {
    const job = exports.list(project).find((entry) => entry.id === id);
    if (job && ['done', 'cancelled', 'failed'].includes(job.status)) return job;
    await delay(10);
  }
  assert.fail('job did not finish');
}

test('Studio admits and cancels other work during a slow snapshot and dispatches accepted batches in order', async (t) => {
  const { project, file, folder } = await fixture(t);
  const naturalRead = fs.readFile.bind(fs);
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  t.mock.method(fs, 'readFile', async (path, options) => {
    if (path === file && options?.signal) {
      entered.resolve();
      await release.promise;
    }
    return naturalRead(path, options);
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  const exports = createExports({ captions: async () => captions });
  t.after(() => exports.stopAll());
  const target = exports.submit(project, { jobs: [{ kind: 'subtitles' }], folder });
  await entered.promise;
  assert.equal(exports.busy(project.id), true);
  assert.equal(exports.busy('elsewhere'), false);
  const witness = { ...project, id: 'other' };
  const [keep, cancel] = await exports.submit(witness, { jobs: [{ kind: 'project' }, { kind: 'project' }], folder });
  assert.equal(exports.list(witness.id).find((job) => job.id === keep.id).status, 'waiting');
  exports.cancel(cancel.id);
  release.resolve();
  const [first] = await target;
  const finished = await terminal(exports, witness.id, keep.id);
  const earliest = await terminal(exports, project.id, first.id);
  assert.equal(earliest.status, 'done', earliest.error);
  assert.equal(finished.status, 'done', finished.error);
  assert.ok(finished.startedAt >= earliest.finishedAt);
  assert.equal(exports.list(witness.id).find((job) => job.id === cancel.id).status, 'cancelled');
});

test('the displayed revision survives edits and all-or-none requests preserve refusal codes', async (t) => {
  const { project, file, folder } = await fixture(t);
  const seen = [];
  const exports = createExports({ captions: async (_root, options) => {
    seen.push(options.timeline);
    return captions;
  } });
  t.after(() => exports.stopAll());
  const { rev } = await readProjectFilm(project.path);
  await fs.writeFile(file, edited);
  const [job] = await exports.submit(project, { jobs: [{ kind: 'subtitles' }], filmRev: rev, folder });
  assert.equal(job.timelineCaptured, true);
  await fs.writeFile(file, edited + '\n<!-- edit after acceptance -->');
  assert.equal((await terminal(exports, project.id, job.id)).status, 'done');
  assert.deepEqual(seen, [original]);
  const wrong = { jobs: [{ kind: 'project' }, { kind: 'subtitles' }], filmRev: revOf('unknown'), folder };
  await assert.rejects(exports.submit(project, wrong), { status: 409, code: 'export-preview-expired' });
  await assert.rejects(exports.submit(project, { jobs: [{ kind: 'project' }, { kind: 'bogus' }], folder }), { status: 400 });
  await fs.unlink(file);
  await assert.rejects(exports.submit(project, { jobs: [{ kind: 'subtitles' }], folder }), { status: 409, code: 'no-film' });
  assert.equal(exports.list(project.id).length, 1);
  const [indexOnly] = await exports.submit(project, { jobs: [{ kind: 'subtitles' }], folder }, {}, { single: true, allowIndexPage: true });
  assert.ok(!indexOnly.timelineCaptured);
  assert.equal((await terminal(exports, project.id, indexOnly.id)).status, 'done');
  assert.equal(seen.at(-1), undefined);
  const [backup] = await exports.submit(project, { jobs: [{ kind: 'project' }], folder });
  assert.ok(!backup.timelineCaptured);
  assert.equal((await terminal(exports, project.id, backup.id)).status, 'done');
});
