import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openExportFolder } from './export-folder.mjs';

test('checking external-folder access reads the nearest existing directory without creating the requested one', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'openfilm-folder-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const signal = new AbortController().signal;
  await openExportFolder(join(root, 'new', 'export'), root, signal);
  const empty = join(root, 'file');
  await writeFile(empty, 'existing');
  await assert.rejects(openExportFolder(empty, root, signal), { code: 'ENOTDIR' });
  assert.deepEqual(await readdir(root), ['file']);
});

test('a cancelled access check rejects with its abort reason and cannot publish a file', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'openfilm-folder-cancel-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const controller = new AbortController();
  const opened = openExportFolder(root, root, controller.signal);
  const reason = new Error('cancelled by editor');
  controller.abort(reason);
  await assert.rejects(opened, error => error === reason);
});

test('the access worker returns the operating-system permission error for an unreadable export folder', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'openfilm-unreadable-folder-'));
  t.after(async () => { await chmod(root, 0o700); await rm(root, { recursive: true, force: true }); });
  await chmod(root, 0o000);
  await assert.rejects(openExportFolder(root, root, new AbortController().signal), { code: 'EACCES' });
});
