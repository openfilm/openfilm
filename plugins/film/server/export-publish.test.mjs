import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { publishFile, publishFolder } from './export-publish.mjs';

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

// Windows publishes a folder by renaming it and never copies a tree onto a mount.
test('a folder copied onto a mount leaves the attribute files macOS keeps beside its entries to macOS', { skip: process.platform === 'win32' }, async (t) => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'openfilm-apple-double-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const from = join(dir, '.partial'), to = join(dir, 'Edit');
  await fs.mkdir(join(from, 'media'), { recursive: true });
  await fs.writeFile(join(from, 'media', 'clip.mov'), 'footage');
  await fs.writeFile(join(from, 'project.otio'), 'edit');
  // As macOS leaves a staged tree on a volume without extended attributes: `._name` beside each entry.
  for (const name of ['._media', '._project.otio', join('media', '._clip.mov')]) await fs.writeFile(join(from, name), 'staged attributes');
  await fs.writeFile(join(from, 'media', '._alone'), 'a file of the export');
  // The copy route: the Mac's exclusive rename is not there, as on a managed Mac. Set by hand: a mocked method
  // still carries execFile's own promisified form, which runs the program.
  const { execFile } = childProcess;
  childProcess.execFile = (file, args, done) => done(new Error('unavailable'));
  // And as macOS answers a folder made on such a volume: its own `._name` beside it, in place of any there.
  const { mkdir } = fs;
  const mkdirStub = t.mock.method(fs, 'mkdir', async (path, ...args) => {
    const made = await mkdir(path, ...args);
    if (path === join(to, 'media')) await fs.rm(join(to, '._media'), { force: true }).then(() => fs.writeFile(join(to, '._media'), 'attributes'));
    return made;
  });
  syncBuiltinESMExports();
  try {
    const mount = await import(new URL('./export-publish.mjs?mount', import.meta.url).href);
    assert.equal(await mount.publishFolder(from, to, new AbortController().signal), true);
    const text = (...path) => fs.readFile(join(to, ...path), 'utf8');
    assert.deepEqual((await fs.readdir(to, { recursive: true })).sort(), ['._media', 'media', join('media', '._alone'), join('media', 'clip.mov'), 'project.otio']);
    assert.equal(await text('media', 'clip.mov'), 'footage');
    assert.equal(await text('project.otio'), 'edit');
    assert.equal(await text('._media'), 'attributes', 'the one macOS wrote');
    assert.equal(await text('media', '._alone'), 'a file of the export', 'a name that is no entry\'s attribute file is copied');
  } finally {
    mkdirStub.mock.restore();
    childProcess.execFile = execFile;
    syncBuiltinESMExports();
  }
});
