import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createExports } from './exports.mjs';

test('cancelling a requested range preview releases the export slot and keeps the tray for deliveries', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'of-selection-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const project = { path: join(dir, 'project'), id: 'range', name: 'Range' };
  await mkdir(project.path);
  await writeFile(join(project.path, 'film.html'), '<meta name="viewport" content="width=320,height=180"><section></section>');
  const notices = [];
  const entered = Promise.withResolvers();
  const exports = createExports({ onChange: job => notices.push(job.id), waitForFfmpeg: (signal) => {
    entered.resolve();
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  } });
  t.after(() => exports.stopAll());
  const req = { kind: 'video', range: [1, 1.5], audio: true, fps: 24 };
  const control = new AbortController();
  await assert.rejects(exports.selectionPreview(project, { ...req, range: [1, 0.5] }, undefined, control.signal, assert.fail), /range/);
  await assert.rejects(exports.selectionPreview(project, { ...req, range: undefined }, undefined, control.signal, assert.fail), /range/);
  const preview = exports.selectionPreview(project, req, undefined, control.signal, assert.fail);
  await entered.promise;
  assert.deepEqual(exports.list(project.id), []);
  assert.deepEqual(notices, []);
  const [normal] = await exports.submit(project, { jobs: [{ kind: 'project', as: 'zip' }], folder: join(dir, 'out') });
  assert.equal(exports.list(project.id)[0].status, 'waiting');
  control.abort();
  await assert.rejects(preview);
  for (let i = 0; i < 120; i++) {
    if (exports.list(project.id)[0].status === 'done') break;
    await delay(25);
  }
  const [finished] = exports.list(project.id);
  assert.equal(finished.id, normal.id);
  assert.equal(finished.status, 'done');
  assert.equal((await readFile(finished.outputs[0])).subarray(0, 2).toString(), 'PK');
  assert.ok(notices.every(id => id === normal.id));
});

test('a cancelled preview on a blocked project disk releases its place before that read finishes', { skip: process.platform === 'win32' }, async (t) => {
  const { execFileSync } = await import('node:child_process');
  const { open } = await import('node:fs/promises');
  const dir = await mkdtemp(join(tmpdir(), 'of-preview-disk-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const stalled = { path: join(dir, 'disconnected'), name: 'Unavailable', id: 'offline' };
  const online = { path: join(dir, 'online'), name: 'Available', id: 'online' };
  await mkdir(stalled.path);
  await mkdir(online.path);
  await writeFile(join(online.path, 'film.html'), '<section></section>');
  const fifo = join(stalled.path, 'film.html');
  execFileSync('mkfifo', [fifo]);
  const exports = createExports();
  t.after(() => exports.stopAll());
  const cancel = new AbortController();
  const rejected = assert.rejects(exports.selectionPreview(stalled,
    { kind: 'video', fps: 24, range: [0, 1] }, undefined, cancel.signal, assert.fail), { name: 'AbortError' });
  // The operating system is inside open(2) on this pipe; there is no writer to admit the read.
  await delay(150);
  try {
    const [zip] = await exports.submit(online, { jobs: [{ kind: 'project', as: 'zip' }], folder: join(dir, 'out') });
    assert.equal(exports.list(online.id)[0].status, 'waiting');
    cancel.abort();
    for (let i = 0; i < 100 && exports.list(online.id)[0].status !== 'done'; i++) await delay(20);
    assert.equal(exports.list(online.id)[0].status, 'done', 'unrelated delivery completed before the offline source responded');
    assert.equal(exports.list(online.id)[0].id, zip.id);
    assert.deepEqual(exports.list(stalled.id), []);
  } finally {
    const writer = await open(fifo, 'r+');
    await writer.write('done');
    await writer.close();
    await rejected;
  }
});

test('a private film says when it begins and ends, holds back an update meanwhile, and is in no list', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'of-private-film-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const project = { path: join(dir, 'project'), id: 'private', name: 'Private' };
  await mkdir(project.path);
  await writeFile(join(project.path, 'film.html'), '<meta name="viewport" content="width=320,height=180"><section></section>');
  const told = [], entered = Promise.withResolvers(), control = new AbortController();
  const exports = createExports({ onChange: assert.fail, onTemporary: (at, id, active) => told.push([at.id, id, active]), waitForFfmpeg: (signal) => {
    entered.resolve();
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  } });
  t.after(() => exports.stopAll());
  const made = exports.temporaryVideo(project, () => ({ kind: 'video', audio: true, fps: 24 }), undefined, control.signal, assert.fail, () => {});
  await entered.promise;
  assert.equal(exports.busy(), true);
  assert.deepEqual(exports.list(project.id), []);
  control.abort();
  await assert.rejects(made);
  assert.equal(exports.busy(), false);
  assert.deepEqual(told.map(([id, , active]) => [id, active]), [['private', true], ['private', false]]);
  assert.equal(told[0][1], told[1][1]);
});
