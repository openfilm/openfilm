import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { copyOut } from './library-export.mjs';

test('files go out as they are, nothing there is written over, and what can not be copied does not keep the rest', async () => {
  const root = await mkdtemp(join(tmpdir(), 'openfilm-out-'));
  try {
    const from = join(root, 'library');
    const to = join(root, 'out');
    await mkdir(join(from, 'page'), { recursive: true });
    await mkdir(to);
    await writeFile(join(from, 'a.txt'), 'mine');
    await writeFile(join(from, 'page', 'index.html'), 'page');
    await writeFile(join(to, 'a.txt'), 'theirs');
    const { done, failed } = await copyOut([join(from, 'a.txt'), join(from, 'gone.txt'), join(from, 'page')], to);
    assert.deepEqual(done, [join(to, 'a 2.txt'), join(to, 'page')]);
    assert.deepEqual(failed, ['gone.txt']);
    assert.equal(await readFile(join(to, 'a.txt'), 'utf8'), 'theirs');
    assert.equal(await readFile(join(to, 'a 2.txt'), 'utf8'), 'mine');
    assert.equal(await readFile(join(to, 'page', 'index.html'), 'utf8'), 'page');
    assert.deepEqual((await readdir(to)).sort(), ['a 2.txt', 'a.txt', 'page']);
    await assert.rejects(copyOut([join(from, 'a.txt')], join(root, 'nowhere')), { status: 400 });
    await assert.rejects(copyOut([join(from, 'a.txt')], 'out'), { status: 400 });
  } finally { await rm(root, { recursive: true, force: true }); }
});
