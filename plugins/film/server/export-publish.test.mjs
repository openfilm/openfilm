import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { publishFile, publishFolder, removePublishedFile } from './export-publish.mjs';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

test('publishing on a volume without hard links keeps a file that replaced the exclusive claim', async (t) => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'openfilm-copy-publication-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const src = join(dir, 'staged'), dest = join(dir, 'complete'), other = join(dir, 'complete 2');
  const previous = Buffer.from('independently published');
  await fs.writeFile(src, Buffer.alloc(1_048_581, 82));
  const open = fs.open;
  const linkMock = t.mock.method(fs, 'link', async () => { throw Object.assign(new Error('No hard links'), { code: 'ENOTSUP' }); });
  const openMock = t.mock.method(fs, 'open', async (path, flags, ...args) => {
    const handle = await open(path, flags, ...args);
    if (path === dest && flags === 'wx') {
      await fs.rename(dest, join(dir, 'displaced'));
      await fs.writeFile(dest, previous, { flag: 'wx' });
    }
    return handle;
  });
  syncBuiltinESMExports();
  try {
    const signal = new AbortController().signal;
    await assert.rejects(publishFile(src, dest, signal), { code: 'EEXIST' });
    assert.deepEqual(await fs.readFile(dest), previous);
    await publishFile(src, other, signal);
    assert.equal(sha(await fs.readFile(other)), sha(await fs.readFile(src)));
    assert.deepEqual((await fs.readdir(dir)).sort(), ['complete', 'complete 2', 'displaced', 'staged']);
  } finally {
    openMock.mock.restore();
    linkMock.mock.restore();
    syncBuiltinESMExports();
  }
});

test('publishing keeps the final descriptor identity when allocating the first cluster changes an inode', async (t) => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'openfilm-cluster-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const plain = join(dir, 'source'), complete = join(dir, 'delivered'), stopped = join(dir, 'stopped');
  const bytes = Buffer.alloc(1_100_001, 19);
  await fs.writeFile(plain, bytes);
  const controller = new AbortController();
  const originalOpen = fs.open;
  const linkStub = t.mock.method(fs, 'link', async () => { throw Object.assign(new Error('No hard links'), {code: 'ENOTSUP'}); });
  const openStub = t.mock.method(fs, 'open', async (path, flags, ...args) => {
    const fd = await originalOpen(path, flags, ...args);
    if (flags !== 'wx') return fd;
    const stat = fd.stat.bind(fd);
    t.mock.method(fd, 'stat', async (...args) => {
      const data = await stat(...args);
      if (data.size === 0n) data.ino = -53n;
      return data;
    });
    if (path === stopped) {
      const write = fd.write.bind(fd);
      t.mock.method(fd, 'write', async (...args) => {
        const result = await write(...args);
        controller.abort();
        return result;
      });
    }
    return fd;
  });
  syncBuiltinESMExports();
  try {
    await publishFile(plain, complete, controller.signal);
    assert.deepEqual(await fs.readFile(complete), bytes);
    await assert.rejects(publishFile(plain, stopped, controller.signal), {name: 'AbortError'});
    assert.deepEqual((await fs.readdir(dir)).sort(), ['delivered', 'source']);
  } finally {
    openStub.mock.restore();
    linkStub.mock.restore();
    syncBuiltinESMExports();
  }
});

test('publishing keeps a copy whose open descriptor had another inode than its path has', async (t) => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'openfilm-renumbered-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const source = join(dir, 'source'), delivered = join(dir, 'delivered'), stopped = join(dir, 'stopped');
  const bytes = Buffer.alloc(1_100_001, 23);
  await fs.writeFile(source, bytes);
  const controller = new AbortController();
  const originalOpen = fs.open;
  const linkStub = t.mock.method(fs, 'link', async () => { throw Object.assign(new Error('No hard links'), { code: 'ENOTSUP' }); });
  let created = 0;
  const openStub = t.mock.method(fs, 'open', async (path, flags, ...args) => {
    const fd = await originalOpen(path, flags, ...args);
    if (flags !== 'wx') return fd;
    // The number a new file is given while it is open, kept through its writes. Its path has the real one.
    const provisional = BigInt(-3161 - created++);
    const stat = fd.stat.bind(fd);
    t.mock.method(fd, 'stat', async (...args) => Object.assign(await stat(...args), { ino: provisional }));
    if (path === stopped) {
      const write = fd.write.bind(fd);
      t.mock.method(fd, 'write', async (...args) => {
        const result = await write(...args);
        controller.abort();
        return result;
      });
    }
    return fd;
  });
  syncBuiltinESMExports();
  try {
    const proof = await publishFile(source, delivered, controller.signal);
    assert.deepEqual(await fs.readFile(delivered), bytes);
    assert.deepEqual((await fs.readdir(dir)).sort(), ['delivered', 'source'], 'one copy, and its notice is taken away');
    await assert.rejects(publishFile(source, stopped, controller.signal), { name: 'AbortError' });
    assert.deepEqual((await fs.readdir(dir)).sort(), ['delivered', 'source'], 'a stopped copy and its notice are taken away');
    await removePublishedFile(delivered, proof);
    assert.deepEqual(await fs.readdir(dir), ['source'], 'the proof is one the path answers to');
  } finally {
    openStub.mock.restore();
    linkStub.mock.restore();
    syncBuiltinESMExports();
  }
});

test('Mac late cancellation removes just the published tree and leaves occupied names alone', { skip: process.platform !== 'darwin' }, async (t) => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'openfilm-late-stop-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const from = join(dir, '.partial'), to = join(dir, 'Edit 3');
  await fs.mkdir(join(dir, 'Edit', 'media'), { recursive: true });
  await fs.writeFile(join(dir, 'Edit', 'media', 'keep'), 'original');
  await fs.mkdir(join(dir, 'Edit 2'));
  await fs.mkdir(join(from, 'media', 'fonts'), { recursive: true });
  await fs.writeFile(join(from, 'project.otio'), 'edit');
  await fs.writeFile(join(from, 'media', 'fonts', 'face'), 'test');
  const signal = new AbortController().signal;
  const unexpected = () => assert.fail('An existing folder must never be claimed');
  for (const name of ['Edit', 'Edit 2']) assert.equal(await publishFolder(from, join(dir, name), signal, unexpected), false);
  let undo;
  assert.equal(await publishFolder(from, to, signal, (fn) => { undo = fn; }), true);
  await undo();
  await assert.rejects(fs.lstat(to), { code: 'ENOENT' });
  assert.equal(await fs.readFile(join(dir, 'Edit', 'media', 'keep'), 'utf8'), 'original');
  assert.deepEqual(await fs.readdir(join(dir, 'Edit 2')), []);
});

test('Mac late cancellation preserves added, edited and replaced entries, including redirected media', { skip: process.platform !== 'darwin' }, async (t) => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'openfilm-changed-after-publish-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const from = join(dir, '.partial'), to = join(dir, 'Edit');
  await fs.mkdir(join(from, 'media'), { recursive: true });
  await fs.writeFile(join(from, 'media', 'source'), 'linked');
  for (const name of ['project.otio', 'notes', 'untouched']) await fs.writeFile(join(from, name), name);
  let undo;
  assert.equal(await publishFolder(from, to, new AbortController().signal, (fn) => { undo = fn; }), true);
  await fs.writeFile(join(to, 'extra'), 'new');
  await fs.writeFile(join(to, 'notes'), 'changed in place');
  await fs.rename(join(to, 'project.otio'), join(dir, 'old'));
  await fs.writeFile(join(to, 'project.otio'), 'replacement');
  await fs.rename(join(to, 'media'), join(dir, 'displaced'));
  // Even the same file identity cannot be deleted through a substituted parent.
  await fs.symlink(join(dir, 'displaced'), join(to, 'media'));
  await undo();
  assert.equal(await fs.readFile(join(to, 'extra'), 'utf8'), 'new');
  assert.equal(await fs.readFile(join(to, 'notes'), 'utf8'), 'changed in place');
  assert.equal(await fs.readFile(join(to, 'project.otio'), 'utf8'), 'replacement');
  assert.equal(await fs.readFile(join(dir, 'displaced', 'source'), 'utf8'), 'linked');
  assert.ok((await fs.lstat(join(to, 'media'))).isSymbolicLink());
  await assert.rejects(fs.lstat(join(to, 'untouched')), { code: 'ENOENT' });
});
