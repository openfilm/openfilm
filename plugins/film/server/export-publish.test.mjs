import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { renameSync } from 'node:fs';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { nameRetries, publishFile, publishFolder, publishOnMount, removePublishedFile } from './export-publish.mjs';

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
    await assert.rejects(publishFile(src, dest, signal), { code: 'EXPORT_REPLACED' });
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

/** A volume as macOS 27 mounts exFAT: no hard links, and a new file keeps a negative placeholder for its number until
 * its first cluster is allocated, which happens when it is flushed (`settles: 'sync'`) or only once it is closed.
 * @param {import('node:test').TestContext} t @param {{ settles: 'sync' | 'close', wrote?: (path: string) => void }} how */
function lateClusters(t, { settles, wrote }) {
  const originalOpen = fs.open;
  const counts = { copies: 0, syncs: 0 };
  let placeholder = -2n;
  const linkStub = t.mock.method(fs, 'link', async () => { throw Object.assign(new Error('No hard links'), { code: 'ENOTSUP' }); });
  const openStub = t.mock.method(fs, 'open', async (path, flags, ...args) => {
    const fd = await originalOpen(path, flags, ...args);
    if (flags !== 'wx') return fd;
    const stat = fd.stat.bind(fd), sync = fd.sync.bind(fd), write = fd.write.bind(fd);
    const ino = --placeholder;
    let allocated = false;
    if (!String(path).includes('incomplete export')) counts.copies++;
    t.mock.method(fd, 'stat', async (...args) => {
      const data = await stat(...args);
      if (!allocated) data.ino = ino;
      return data;
    });
    t.mock.method(fd, 'sync', async () => { counts.syncs++; await sync(); if (settles === 'sync') allocated = true; });
    t.mock.method(fd, 'write', async (...args) => { const result = await write(...args); wrote?.(String(path)); return result; });
    return fd;
  });
  syncBuiltinESMExports();
  return { counts, restore() { openStub.mock.restore(); linkStub.mock.restore(); syncBuiltinESMExports(); } };
}

for (const settles of /** @type {const} */ (['sync', 'close'])) {
  test(`a file numbered only on ${settles} is delivered once, and a cancelled one is removed`, async (t) => {
    const dir = await fs.mkdtemp(join(tmpdir(), 'openfilm-late-cluster-'));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    const src = join(dir, 'staged'), dest = join(dir, 'Film.mov'), stopped = join(dir, 'Stopped.mov');
    const bytes = Buffer.alloc(2_100_003, 41);
    await fs.writeFile(src, bytes);
    const controller = new AbortController();
    const volume = lateClusters(t, { settles, wrote: (path) => { if (path === stopped) controller.abort(); } });
    try {
      const proof = await publishFile(src, dest, controller.signal);
      assert.deepEqual(await fs.readFile(dest), bytes);
      assert.deepEqual((await fs.readdir(dir)).sort(), ['Film.mov', 'staged'], 'no notice is left beside a finished file');
      assert.equal(volume.counts.copies, 1);
      assert.equal(volume.counts.syncs, 1, 'the delivery is flushed, so a write the drive refuses late is an error');
      await assert.rejects(publishFile(src, stopped, controller.signal), { name: 'AbortError' });
      assert.deepEqual((await fs.readdir(dir)).sort(), ['Film.mov', 'staged']);
      // A movie whose name was lost takes back the sidecar placed before it.
      await removePublishedFile(dest, proof);
      assert.deepEqual(await fs.readdir(dir), ['staged']);
    } finally { volume.restore(); }
  });
}

test('a drive that refuses hard links as Windows does on exFAT gets a copy', async (t) => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'openfilm-windows-exfat-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const src = join(dir, 'staged'), dest = join(dir, 'Film.mp4');
  await fs.writeFile(src, 'rendered');
  const linkStub = t.mock.method(fs, 'link', async () => { throw Object.assign(new Error('EISDIR: illegal operation on a directory, link'), { code: 'EISDIR' }); });
  syncBuiltinESMExports();
  try {
    await publishFile(src, dest, new AbortController().signal);
    assert.equal(await fs.readFile(dest, 'utf8'), 'rendered');
    assert.deepEqual((await fs.readdir(dir)).sort(), ['Film.mp4', 'staged']);
  } finally { linkStub.mock.restore(); syncBuiltinESMExports(); }
});

/* a Mac's: only macOS numbers a file late. Windows gives a file made under a name left a moment before that one's
   creation time (tunneling), so the file put there here would pass for the export */
test('a file that took the name of one still numbered with a placeholder is kept', { skip: process.platform === 'win32' && 'only a Mac numbers a file late, and Windows gives a file made under a name just left that one\'s creation time' }, async (t) => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'openfilm-late-replaced-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const src = join(dir, 'staged'), dest = join(dir, 'Film.mov');
  await fs.writeFile(src, 'rendered');
  const volume = lateClusters(t, { settles: 'close' });
  try {
    const proof = await publishFile(src, dest, new AbortController().signal);
    await fs.rename(dest, join(dir, 'moved'));
    await fs.writeFile(dest, 'replaced'); // as long, made later
    await removePublishedFile(dest, proof);
    assert.equal(await fs.readFile(dest, 'utf8'), 'replaced');
  } finally { volume.restore(); }
});

test('a folder on a volume that numbers files late is delivered whole, with no notice left', async (t) => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'openfilm-late-folder-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const from = join(dir, '.partial'), to = join(dir, 'Edit');
  await fs.mkdir(join(from, 'media'), { recursive: true });
  await fs.writeFile(join(from, 'media', 'clip.mov'), Buffer.alloc(1_500_000, 9));
  await fs.writeFile(join(from, 'media', 'empty'), '');
  await fs.writeFile(join(from, 'project.otio'), 'edit');
  const volume = lateClusters(t, { settles: 'close' });
  try {
    assert.equal(await publishOnMount(from, to, new AbortController().signal), true);
    assert.deepEqual((await fs.readdir(to, { recursive: true })).sort(), ['media', join('media', 'clip.mov'), join('media', 'empty'), 'project.otio']);
    assert.equal(await publishOnMount(from, to, new AbortController().signal), false, 'a name already taken is passed over');
  } finally { volume.restore(); }
});

test('a folder moved away while it was being filled is reported, not taken for a name in use', { skip: process.platform === 'win32' && 'a folder with a file open in it does not move' }, async (t) => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'openfilm-moved-folder-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const from = join(dir, '.partial'), to = join(dir, 'Edit');
  await fs.mkdir(from);
  await fs.writeFile(join(from, 'project.otio'), 'edit');
  const volume = lateClusters(t, { settles: 'close', wrote: (path) => { if (path === join(to, 'project.otio')) renameSync(to, join(dir, 'Moved')); } });
  try {
    await assert.rejects(publishOnMount(from, to, new AbortController().signal), { code: 'EXPORT_REPLACED' });
  } finally { volume.restore(); }
});

test("a folder is delivered without the Mac's own ._ files, and keeps one that belongs to nothing", { skip: process.platform !== 'darwin' }, async (t) => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'openfilm-companions-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const from = join(dir, '.partial'), to = join(dir, 'Edit');
  await fs.mkdir(join(from, 'media'), { recursive: true });
  for (const name of ['._media', 'media/clip.mov', 'media/._clip.mov', '._project.otio', 'project.otio', '._alone']) await fs.writeFile(join(from, name), name);
  assert.equal(await publishOnMount(from, to, new AbortController().signal), true);
  assert.deepEqual((await fs.readdir(to, { recursive: true })).sort(), ['._alone', 'media', 'media/clip.mov', 'project.otio']);
});

/* The models above follow what exFAT was seen to do; this is exFAT itself, as the Mac running the test mounts it. */
test('a file and a folder are delivered once to a real exFAT volume', { skip: process.platform !== 'darwin', timeout: 60_000 }, async (t) => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'openfilm-exfat-'));
  const mount = join(dir, 'drive'), image = join(dir, 'drive.dmg');
  const hdiutil = (...args) => execFileSync('hdiutil', args, { stdio: 'ignore', timeout: 30_000 });
  await fs.mkdir(mount);
  try {
    hdiutil('create', '-size', '16m', '-fs', 'ExFAT', '-volname', 'OFTEST', '-layout', 'NONE', image);
    hdiutil('attach', '-nobrowse', '-mountpoint', mount, image);
  } catch {
    await fs.rm(dir, { recursive: true, force: true });
    return t.skip('this Mac makes no exFAT image');
  }
  try {
    const visible = async () => (await fs.readdir(mount)).filter((name) => !name.startsWith('.')).sort();
    const signal = new AbortController().signal;
    const src = join(mount, '.staged'), from = join(mount, '.partial');
    await fs.writeFile(src, Buffer.alloc(1_300_000, 7));
    await publishFile(src, join(mount, 'Film.mov'), signal);
    assert.deepEqual(await visible(), ['Film.mov']);
    assert.equal(sha(await fs.readFile(join(mount, 'Film.mov'))), sha(await fs.readFile(src)));
    await fs.mkdir(join(from, 'media'), { recursive: true });
    await fs.writeFile(join(from, 'media', 'clip.mov'), Buffer.alloc(300_000, 8));
    await fs.writeFile(join(from, 'project.otio'), 'edit');
    /* an attribute on a staged entry: the volume holds it in a `._` file beside it */
    execFileSync('xattr', ['-w', 'dev.openfilm.test', 'x', join(from, 'media')]);
    assert.equal(await publishFolder(from, join(mount, 'Edit'), signal), true);
    assert.deepEqual(await visible(), ['Edit', 'Film.mov']);
    assert.deepEqual((await fs.readdir(join(mount, 'Edit'))).filter((name) => !name.startsWith('._')).sort(), ['media', 'project.otio']);
  } finally {
    hdiutil('detach', '-force', mount);
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('names in use are passed over for as long as there are any, whole copies that were lost only once', () => {
  const another = nameRetries();
  const taken = Object.assign(new Error('taken'), { code: 'EEXIST' }), lost = Object.assign(new Error('lost'), { code: 'EXPORT_REPLACED' });
  for (let i = 0; i < 500; i++) assert.equal(another(taken), true);
  assert.equal(another(lost), true);
  assert.equal(another(taken), true);
  assert.equal(another(lost), false);
  assert.equal(nameRetries()(Object.assign(new Error('full'), { code: 'ENOSPC' })), false);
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
