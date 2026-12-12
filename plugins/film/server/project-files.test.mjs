import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { projectFiles } from './exports.mjs';

test('project scans bound metadata reads and preserve depth-first order across batches and missing files', async (t) => {
  const root = await fs.mkdtemp(join(tmpdir(), 'of-project-files-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const skip = join(root, 'output');
  await fs.mkdir(skip);
  await fs.writeFile(join(skip, 'partial.zip'), 'unpublished');
  const expected = [];
  for (let i = 0; i < 25; i++) {
    const name = 'asset-' + String(i).padStart(2, '0');
    if (i === 3) await fs.mkdir(join(root, name));
    const relative = i === 3 ? name + '/nested.html' : name;
    const file = join(root, relative);
    await fs.writeFile(file, 'x'.repeat(i + 1));
    if (i !== 6) expected.push({ name: relative, file, size: i + 1 });
  }

  const stat = fs.stat;
  let pending = 0, peak = 0;
  const mocked = t.mock.method(fs, 'stat', async (file, ...args) => {
    peak = Math.max(peak, ++pending);
    try {
      // Simulate an entry removed between readdir and stat.
      if (file === join(root, 'asset-06')) throw Object.assign(new Error('gone'), { code: 'ENOENT' });
      return await stat(file, ...args);
    } finally {
      pending--;
    }
  });
  syncBuiltinESMExports();
  try {
    assert.deepEqual(await projectFiles(root, [], skip), expected);
    if (process.platform === 'win32') assert.ok(peak > 1 && peak <= 8, `peak reads: ${peak}`);
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
});
