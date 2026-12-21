import test from 'node:test';
import assert from 'node:assert/strict';
import fs, { mkdtemp, readFile, rm, writeFile, readdir, stat, truncate, utimes } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { repeatMedia } from './repeat-media.mjs';

test('desktop repeat exports verify the copy, every input generation, current overlay bytes and project scope', { skip: !['darwin', 'win32'].includes(process.platform) }, async () => {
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
    assert.equal(await (await cache.entry(['graph', '30/1'], [source], [pic]))?.restore(target), false);
    const other = await repeatMedia('session/other-project', folder); assert.ok(other);
    assert.equal(await (await other.entry(['graph', '24/1'], [source], [pic]))?.restore(target), false);
    const next = await repeatMedia('next-session/project', folder); assert.ok(next);
    assert.equal(await (await next.entry(['graph', '24/1'], [source], [pic]))?.restore(target), false);
    await writeFile(pic, 'MODIFIED');
    assert.equal(await (await entry())?.restore(target), false);
    await writeFile(pic, 'ORIGINAL');
    assert.equal(await (await entry())?.restore(target), true);
    const bucket = (await readdir(folder))[0], blob = (await readdir(join(folder, bucket)))[0];
    await writeFile(join(folder, bucket, blob), 'wrong encoded output');
    assert.equal(await (await entry())?.restore(target), false);
    if (process.platform === 'win32') assert.equal(await readFile(target, 'utf8'), 'first encoded output');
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

test('Windows repeat exports recheck source and LUT bytes before publishing and reject large inputs', { skip: process.platform !== 'win32' }, async t => {
  const area = await mkdtemp(join(tmpdir(), 'of-repeat-win-'));
  t.after(() => rm(area, { recursive: true, force: true }));
  const input = join(area, '片段.mp4'), lut = join(area, 'grade.cube'), encoded = join(area, 'encoded'), output = join(area, 'output');
  const stamp = new Date('2026-01-01T00:00:00Z');
  const write = async (file, data) => { await writeFile(file, data); await utimes(file, stamp, stamp); };
  await Promise.all([write(input, 'abcd'), write(lut, '1234'), writeFile(encoded, 'encoded')]);
  const folder = join(area, 'cache');
  const cache = await repeatMedia('session/project', folder);
  assert.ok(cache);
  const entry = () => cache.entry(['video'], [input, input], [lut]);
  const first = await entry(); assert.ok(first);
  await write(input, 'abXd');
  await first.save(encoded);
  const names = await readdir(folder, { recursive: true });
  assert.deepEqual(names.filter(n => n.includes('.')), []);
  const second = await entry(); assert.ok(second);
  await second.save(encoded);
  assert.equal(await second.restore(output), true);
  await write(input, 'abcd');
  assert.equal(await second.restore(output), false);
  assert.equal(await (await entry()).restore(output), false);
  // Rebuild with the current source generation so only the LUT changes below.
  const fresh = await entry(); assert.ok(fresh);
  await fresh.save(encoded);
  assert.equal(await (await entry()).restore(output), true);
  await write(lut, '12X4');
  assert.equal(await fresh.restore(output), false);
  assert.equal(await (await entry()).restore(output), false);
  await truncate(input, 1024 * 1024);
  const larger = await entry(); assert.ok(larger);
  await larger.save(encoded);
  assert.equal(await larger.restore(output), true);
  await truncate(input, 64 * 1024 * 1024);
  assert.equal(await entry(), null);
  assert.equal(await cache.entry([], ['\\\\invalid\\share\\test.mp4']), null);
});

test('Windows repeat exports require a usable ffmpeg.exe', { skip: process.platform !== 'win32' }, async t => {
  const area = await mkdtemp(join(tmpdir(), 'of-repeat-path-'));
  t.after(() => rm(area, { recursive: true, force: true }));
  const path = process.env.PATH;
  try {
    process.env.PATH = area;
    await writeFile(join(area, 'ffmpeg'), 'not a Windows executable');
    assert.equal(await repeatMedia('session/project', join(area, 'cache')), null);
  } finally {
    if (path == null) delete process.env.PATH;
    else process.env.PATH = path;
  }
});

test('Windows repeat exports pin the FFmpeg volume and reject encoder changes before save or restore', { skip: process.platform !== 'win32' }, async t => {
  const area = await mkdtemp(join(tmpdir(), 'of-repeat-encoder-'));
  t.after(() => rm(area, { recursive: true, force: true }));
  const folder = join(area, 'cache'), input = join(area, 'source'), encoded = join(area, 'encoded'), output = join(area, 'output');
  await Promise.all([writeFile(input, 'media'), writeFile(encoded, 'encoded'), writeFile(output, 'keep')]);
  const cache = await repeatMedia('session/project', folder);
  assert.ok(cache);
  const saved = await cache.entry(['saved'], [input]), pending = await cache.entry(['pending'], [input]);
  assert.ok(saved && pending);
  await saved.save(encoded);
  // Simulate replacing the installed program without touching it or changing the real drive mapping.
  const original = stat;
  let moved = false;
  const probe = t.mock.method(fs, 'stat', async (file, options) => {
    const info = await original(file, options);
    if (options?.bigint && /[\\/]ffmpeg\.exe$/i.test(file)) {
      if (moved) info.dev += 1n;
      else info.mtimeNs += 1n;
    }
    return info;
  });
  syncBuiltinESMExports();
  try {
    await pending.save(encoded);
    assert.equal(await saved.restore(output), false);
    assert.equal(await readFile(output, 'utf8'), 'keep');
    moved = true;
    assert.equal(await repeatMedia('session/project', folder), null, 'a junction must not silently change the executable volume');
  } finally {
    probe.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(await pending.restore(output), false);
  assert.equal(await saved.restore(output), true);
});
