import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { piPermissions } from './pi-permissions.mjs';

const tool = (toolName, path) => ({ toolName, input: { path } });

test('Pi and its permissions resolve the same paths, including attached directories and linked parents of new files', async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'of-pi-paths-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'work');
  const source = join(root, 'work-source');
  const other = join(root, 'other');
  for (const path of [cwd, source, other]) mkdirSync(path);
  writeFileSync(join(source, 'a.txt'), 'file');
  writeFileSync(join(other, 'outside'), 'outside');
  symlinkSync(source, join(cwd, 'linked'), 'junction');
  symlinkSync(other, join(source, 'child'), 'junction');
  const permissions = await piPermissions({ cwd, cancelled: () => false });
  permissions.newTurn([{ kind: 'folder', path: source }]);
  assert.equal(await permissions.check(tool('read', '@linked/a.txt')), undefined);
  assert.equal(await permissions.check(tool('write', 'deep/new/file')), undefined);
  assert.equal((await permissions.check(tool('read', '@linked/child/outside'))).block, true);
  assert.equal((await permissions.check(tool('write', 'linked/new/file'))).block, true);
  permissions.newTurn();
  assert.equal((await permissions.check(tool('read', pathToFileURL(join(source, 'a.txt')).href))).block, true);
  if (process.platform !== 'win32') {
    symlinkSync(join(source, 'missing'), join(cwd, 'dangling'));
    await assert.rejects(permissions.check(tool('write', 'dangling')), { code: 'ENOENT' });
  }
});

test('built-in commands run directly while the turn is active, including concurrent commands', async () => {
  let stopped = false;
  const permissions = await piPermissions({ cwd: process.cwd(), cancelled: () => stopped });
  const commands = ['bash', 'powershell'].map(toolName => ({ toolName, input: { command: 'openfilm skill openfilm/film' } }));
  assert.deepEqual(await Promise.all(commands.map(permissions.check)), [undefined, undefined]);
  for (const command of [undefined, 1, '', '   ']) {
    assert.equal((await permissions.check({ toolName: 'bash', input: { command } })).block, true);
  }
  stopped = true;
  for (const command of commands) assert.equal((await permissions.check(command)).block, true);
});

test('questions and video charges retain their own confirmation flow', async () => {
  const permissions = await piPermissions({ cwd: process.cwd(), cancelled: () => false });
  for (const name of ['ask', 'inspect_video']) assert.equal(await permissions.check(tool(name, 'assets/a.mp4')), undefined, name);
  assert.equal((await permissions.check(tool('unknown', 'assets/a.mp4'))).block, true);
});
