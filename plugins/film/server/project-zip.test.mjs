import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, open, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { zipProject } from './project-zip.mjs';
import { storedZipBytes, zipFiles } from 'openfilm/kernel/server/zip';

test('ZIP size preflight counts files that will be stored verbatim', () => {
  const largeText = (32 << 20) + 1;
  assert.equal(storedZipBytes([{ name: 'movie.mp4', size: 15000 }, { name: 'page.html', size: 6000 },
    { name: 'captions.txt', size: largeText }, { name: 'unknown.png' }]), 15000 + largeText);
});

test('short writes finish the complete ZIP, including its checksums and directory', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'zip-short-write-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2025-01-01T00:00:00Z') });
  const entries = [{ name: 'movie.bin', data: Buffer.from('0123456789'.repeat(120)) }];
  await zipFiles(join(dir, 'control.zip'), entries);
  const example = await open(join(dir, 'control.zip'));
  const prototype = Object.getPrototypeOf(example), write = prototype.write;
  await example.close();
  const limited = t.mock.method(prototype, 'write', function (buffer, offset, length, position) {
    return write.call(this, buffer, offset, Math.min(length, 7), position);
  });
  await zipFiles(join(dir, 'short.zip'), entries);
  assert.deepEqual(await readFile(join(dir, 'short.zip')), await readFile(join(dir, 'control.zip')));
  limited.mock.mockImplementation(async (buffer) => ({ bytesWritten: 0, buffer }));
  await assert.rejects(zipFiles(join(dir, 'zero.zip'), entries), /finish writing the ZIP/);
});

test('a blocked ZIP read names its entry, can be cancelled without a writer and permits the next ZIP', { skip: process.platform === 'win32', timeout: 15000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'of-project-zip-'));
  const signal = new AbortController();
  try {
    const pipe = join(dir, 'blocked.mov');
    execFileSync('mkfifo', [pipe]);
    const final = join(dir, 'film.zip');
    await writeFile(final, 'sentinel');
    const part = join(dir, '.first.partial.zip');
    let observed;
    await assert.rejects(zipProject(part, [{ name: 'film/媒体.mov', file: pipe }], signal.signal, () => {}, (name) => {
      observed = name;
      signal.abort();
    }), { name: 'AbortError' });
    assert.equal(observed, 'film/媒体.mov');
    const next = join(dir, 'next.zip');
    await zipProject(next, [{ name: 'film.txt', file: final }], new AbortController().signal, () => {}, () => {});
    assert.ok((await stat(next)).size > 0);
    assert.equal(await readFile(final, 'utf8'), 'sentinel');
  } finally {
    signal.abort();
    await rm(dir, { recursive: true, force: true });
  }
});

test('a ZIP rejects a same-size source rewrite between chunks, even with a restored modification time', async (t) => {
  const { utimesSync, writeFileSync } = await import('node:fs');
  const dir = await mkdtemp(join(tmpdir(), 'zip-changing-source-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'movie.mp4'), output = join(dir, 'film.zip');
  const size = 5 << 20, stamp = new Date('2023-02-02T02:02:02Z');
  await writeFile(file, Buffer.alloc(size, 1));
  utimesSync(file, stamp, stamp);
  let changed = false;
  await assert.rejects(zipFiles(output, [{ name: 'film/movie.mp4', file }], undefined, (bytes) => {
    if (!changed && bytes < size) {
      changed = true;
      writeFileSync(file, Buffer.alloc(size, 2));
      utimesSync(file, stamp, stamp);
    }
  }), /film\/movie\.mp4: changed while it was being zipped/);
  assert.equal(changed, true);
});

test('a project page changed during read-ahead is rejected before its compressed bytes are published', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'zip-changing-page-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'page.html'), size = 2 << 20;
  await writeFile(file, Buffer.alloc(size, 65));
  const example = await open(file);
  const prototype = Object.getPrototypeOf(example);
  await example.close();
  let changed = false;
  t.mock.method(prototype, 'readFile', async function () {
    const bytes = Buffer.alloc(size);
    await this.read(bytes, 0, size / 2, 0);
    await writeFile(file, Buffer.alloc(size, 66));
    await this.read(bytes, size / 2, size / 2, size / 2);
    changed = true;
    return bytes;
  });
  await assert.rejects(zipFiles(join(dir, 'film.zip'), [{ name: 'film/page.html', file }]), /film\/page\.html: changed/);
  assert.equal(changed, true);
});
