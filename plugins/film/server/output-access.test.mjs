import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openExportFolder } from './export-folder.mjs';
import { OutputFolderError, outputFolderError, prepareOutputFolder } from './output-access.mjs';
import { zipProject } from './project-zip.mjs';

test('Mac output permissions retain the original error code and details', { skip: process.platform !== 'darwin' }, () => {
  for (const [code, expected] of [['EACCES', 'denied'], ['EPERM', 'denied'], ['EROFS', 'readOnly'], ['ENOSPC', undefined], ['ENOENT', undefined]]) {
    const actual = Object.assign(new Error('destination operation'), { code });
    const classified = outputFolderError(actual);
    assert.equal(classified.code, code);
    assert.equal(classified.message, actual.message);
    assert.equal(classified.reason, expected);
    if (expected) assert.equal(classified.cause, actual);
    else assert.equal(classified, actual);
  }
});

test('Windows output permissions are named as the Mac ones are; elsewhere the error stays as it was', () => {
  for (const [code, expected] of [['EACCES', 'denied'], ['EPERM', 'denied'], ['EROFS', 'readOnly'], ['ENOTDIR', 'notDirectory'], ['ENOSPC', undefined], ['ENOENT', undefined]]) {
    const actual = Object.assign(new Error('destination operation'), { code });
    const classified = outputFolderError(actual, 'win32');
    assert.equal(classified.code, code);
    assert.equal(classified.reason, expected);
    if (!expected) assert.equal(classified, actual);
    assert.equal(outputFolderError(actual, 'linux'), actual);
  }
});

/* Windows' access() sees only the read-only attribute: a folder like C:\Users passed, and the export failed when
   ffmpeg opened the movie ("Permission denied"). There a file is made and removed instead (run here through `platform`). */
test('on Windows a folder in which no file can be made is refused before the export, naming the folder', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'openfilm-output-win-'));
  t.after(async () => { await chmod(root, 0o700); await rm(root, { recursive: true, force: true }); });
  await chmod(root, 0o500);
  await assert.rejects(prepareOutputFolder(root, 'win32'), (error) => error instanceof OutputFolderError
    && error.reason === 'denied' && error.code === 'EACCES' && error.message === `EACCES: no file can be made in ${root}`);
  assert.deepEqual(await readdir(root), []);
  await chmod(root, 0o700);
  await prepareOutputFolder(root, 'win32');
  await prepareOutputFolder(join(root, 'Exports'), 'win32');
  assert.deepEqual(await readdir(root), ['Exports'], 'the check leaves nothing behind');
  assert.deepEqual(await readdir(join(root, 'Exports')), []);
});

test('a check file left on Windows (the app ended between making and removing it) is swept as a half-made export is', async t => {
  const root = await mkdtemp(join(tmpdir(), 'openfilm-output-left-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { LEFT, sweep } = await import('./exports.mjs');
  await writeFile(join(root, '.openfilm-check.partial-999999-0123456789ab'), '');
  await writeFile(join(root, 'Film.mp4'), 'made');
  await sweep(root, LEFT.output);
  assert.deepEqual(await readdir(root), ['Film.mp4']);
});

test('both the local and external Mac preflights reject denied folders without writing an output', { skip: process.platform !== 'darwin' || process.getuid?.() === 0 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'openfilm-output-'));
  t.after(async () => { await chmod(root, 0o700); await rm(root, { recursive: true, force: true }); });
  const signal = new AbortController().signal;
  await chmod(root, 0o500);
  for (const run of [() => prepareOutputFolder(root), () => openExportFolder(root, root, signal, true)]) {
    await assert.rejects(run(), { code: 'EACCES', reason: 'denied' });
  }
  assert.deepEqual(await readdir(root), []);
  await chmod(root, 0o700);
  await openExportFolder(join(root, 'new'), root, signal, true);
  assert.deepEqual(await readdir(root), ['new']);
});

test('ZIP preserves input permission errors separately from destination errors', { skip: process.platform !== 'darwin' || process.getuid?.() === 0 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'openfilm-zip-source-'));
  const file = join(root, 'source');
  t.after(async () => { await chmod(file, 0o600); await rm(root, { recursive: true, force: true }); });
  await writeFile(file, 'media');
  await chmod(file, 0o000);
  await assert.rejects(zipProject(join(root, 'project.zip'), [{ name: 'source', file, size: 5 }],
    new AbortController().signal, () => {}, () => {}), e => e.code === 'EACCES' && !(e instanceof OutputFolderError));
});

test('Mac folder preparation identifies an occupied path and preserves the existing file', { skip: process.platform !== 'darwin' }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'openfilm-occupied-folder-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const occupied = join(root, 'Delivery');
  await writeFile(occupied, 'existing file');
  for (const path of [occupied, join(occupied, 'video')]) {
    for (const prepare of [() => prepareOutputFolder(path), () => openExportFolder(path, root, new AbortController().signal, true)]) {
      await assert.rejects(prepare(), (error) => error instanceof OutputFolderError && error.reason === 'notDirectory');
    }
  }
  assert.deepEqual(await readdir(root), ['Delivery']);
  assert.equal(await readFile(occupied, 'utf8'), 'existing file');
});
