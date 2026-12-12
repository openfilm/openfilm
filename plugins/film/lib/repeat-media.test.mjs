import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, readdir, stat, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { repeatMedia } from './repeat-media.mjs';

test('Mac repeat exports verify the clone, every input generation, current overlay bytes and project scope', { skip: process.platform !== 'darwin' }, async () => {
  const area = await mkdtemp(join(tmpdir(), 'of-repeat-test-'));
  try {
    const source = join(area, 'camera'), pic = join(area, 'caption'), codec = join(area, 'encoded');
    const target = join(area, 'restored'), folder = join(area, 'cache');
    await Promise.all([writeFile(source, 'CA'), writeFile(pic, 'ORIGINAL'), writeFile(codec, 'first encoded output')]);
    const cache = await repeatMedia('session/project', folder);
    assert.ok(cache);
    const entry = () => cache.entry(['graph', '24/1'], [source], [pic]);
    const first = await entry(); assert.ok(first);
    assert.equal(await first.restore(target), false);
    await first.save(codec);
    assert.equal(await first.restore(target), true);
    assert.equal(await readFile(target, 'utf8'), 'first encoded output');
    const other = await repeatMedia('session/other-project', folder); assert.ok(other);
    assert.equal(await (await other.entry(['graph', '24/1'], [source], [pic]))?.restore(target), false);
    await writeFile(pic, 'MODIFIED');
    assert.equal(await (await entry())?.restore(target), false);
    await writeFile(pic, 'ORIGINAL');
    assert.equal(await (await entry())?.restore(target), true);
    const bucket = (await readdir(folder))[0], blob = (await readdir(join(folder, bucket)))[0];
    await writeFile(join(folder, bucket, blob), 'wrong encoded output');
    assert.equal(await (await entry())?.restore(target), false);
    const valid = await entry(); assert.ok(valid); await valid.save(codec);
    const before = await stat(source);
    await writeFile(source, 'CB'); await utimes(source, before.atime, before.mtime);
    assert.equal(await valid.restore(target), false);
    assert.equal(await (await entry())?.restore(target), false);
    await valid.save(codec);
    await rm(source);
    assert.equal(await entry(), null);
  } finally { await rm(area, { recursive: true, force: true }); }
});
