import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { discardEmptyDraftStage, discardStage, observeDraftStage, selectedMount, mountedAncestor, observeStage, requireDestination } from './export-volume.mjs';

test('a reconnect only discards the observed file on its own volume and directory', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'openfilm-reconnect-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const location = await stat(root, { bigint: true });
  const destination = { dir: root, mount: root, volume: 'original-volume', dev: String(location.dev),
    ino: String(location.ino), born: String(location.birthtimeNs) };
  const part = join(root, '.movie.partial-101-case.mp4');
  let proof;
  const monitor = await observeStage(part, destination, (value) => { proof = value; });
  const prefix = Buffer.alloc(64, 77);
  await writeFile(part, Buffer.concat([prefix, Buffer.from('original content')]));
  monitor.sample();
  await monitor.close();
  assert.ok(proof, 'registration reads the descriptor that this job opened');
  assert.equal(await discardStage(proof, { ...destination, volume: 'another-volume' }), false);
  assert.equal(await discardStage(proof, { ...destination, ino: 'different-directory' }), false);
  await rename(part, part + '.original');
  const replacement = Buffer.concat([prefix, Buffer.from('this replacement belongs to the user')]);
  await writeFile(part, replacement);
  assert.equal(await discardStage(proof, destination), false);
  assert.deepEqual(await readFile(part), replacement);
  await rename(part + '.original', part);
  assert.equal(await discardStage(proof, destination), true);
  await assert.rejects(stat(part), { code: 'ENOENT' });
  await assert.rejects(requireDestination({ ...destination, ino: 'different-directory' }), { code: 'EXPORT_VOLUME_GONE' });
});

test('a queued export belongs to the nearest mounted ancestor including names with spaces', () => {
  const table = '/dev/disk1s1 on / (apfs, local)\n'
    + '/dev/disk1s5 on /System/Volumes/Data (apfs, local)\n'
    + '/dev/disk6s1 on /Volumes/Studio on Set (apfs, local)\n'
    + '//studio on mac/source on /Volumes/Studio on Set/Nested (smbfs, nodev)\n';
  assert.deepEqual(mountedAncestor('/Volumes/Studio on Set/Exports', table), { source: '/dev/disk6s1', mount: '/Volumes/Studio on Set' });
  assert.deepEqual(mountedAncestor('/Volumes/Studio on Set/Nested/Exports', table), { source: '//studio on mac/source', mount: '/Volumes/Studio on Set/Nested' });
  assert.equal(mountedAncestor('/Volumes/Studio on Setup/child', table), null);
  assert.equal(mountedAncestor('/System/Volumes/Data/Users/user/Movies', table), null);
});

test('reconnecting a draft clears its empty job directory and keeps other volumes and user files', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'of-draft-drive-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  const s = await stat(root, { bigint: true });
  const destination = { dir: root, mount: root, volume: 'A', dev: String(s.dev), ino: String(s.ino), born: String(s.birthtimeNs) };
  const folder = join(root, '.draft-partial');
  await mkdir(join(folder, 'media'), { recursive: true });
  const stage = await observeDraftStage(folder, destination);
  assert.equal(await discardEmptyDraftStage(stage, { ...destination, volume: 'B' }), false);
  await writeFile(join(folder, 'media', 'keep'), 'user file');
  assert.equal(await discardEmptyDraftStage(stage, destination), false);
  assert.equal(await readFile(join(folder, 'media', 'keep'), 'utf8'), 'user file');
  await rm(join(folder, 'media', 'keep'));
  assert.equal(await discardEmptyDraftStage(stage, destination), true);
  await mkdir(join(folder, 'media'), { recursive: true });
  assert.equal(await discardEmptyDraftStage(stage, destination), false);
  assert.equal(await stat(join(folder, 'media')).then(s => s.isDirectory()), true);
});

test('a local folder link keeps its selected mount and subdirectory before opening the volume', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'of-selected-link-'));
  t.after(() => rm(folder, { force: true, recursive: true }));
  const local = await import('node:fs/promises').then(fs => fs.realpath(folder));
  const mount = join(local, 'unreadable mount');
  const table = '/dev/disk123s1 on ' + mount + ' (apfs, local)\n';
  const link = join(local, 'chosen');
  const path = join(link, 'exports');
  // A directory junction exercises readlink on Windows without requiring the
  // machine's developer mode or permission to create symbolic links.
  const folderLink = (target, name) => process.platform === 'win32'
    ? symlink(join(local, target), name, 'junction') : symlink(target, name);
  await folderLink('./middle', link);
  await folderLink('./unreadable mount/nested', join(local, 'middle'));
  // The target mount is deliberately absent. Mount identity needs no read inside of it.
  assert.deepEqual(await selectedMount(path, table), {
    mount, source: '/dev/disk123s1', alias: path, resolved: join(mount, 'nested', 'exports')
  });
  assert.equal(await selectedMount(path, ''), null);
  await rm(link);
  await folderLink('./chosen', link);
  await assert.rejects(selectedMount(path, table), { code: 'ELOOP' });
});

test('export-space preflight measures a local disk without creating a missing path', { skip: process.platform !== 'darwin' }, async () => {
  const { exportVolumeSpace } = await import('./export-volume.mjs');
  const { statfs, mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'of-export-space-'));
  try {
    const result = await exportVolumeSpace(dir);
    const bytes = result?.freeBytes;
    const disk = await statfs(dir);
    assert.ok(typeof bytes === 'number' && bytes > 0 && Math.abs(bytes - disk.bavail * disk.bsize) < 1e9);
    assert.equal(await exportVolumeSpace(join(dir, 'not-created')), null);
    assert.equal(await exportVolumeSpace('relative'), null);
    assert.equal(await exportVolumeSpace(dir, AbortSignal.abort()), null);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('a full disk can leave an MP4 header shorter than a normal signature', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'openfilm-short-stage-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const s = await stat(root, { bigint: true });
  const here = { dir: root, mount: root, volume: 'A', dev: String(s.dev), ino: String(s.ino), born: String(s.birthtimeNs) };
  const file = join(root, '.movie.partial-102-case.mp4');
  const header = Buffer.from('000000206674797069736f6d0000020069736f6d69736f32617663316d7034310000000866726565000000006d646174', 'hex');
  let proof;
  const monitor = await observeStage(file, here, value => { proof = value; });
  await writeFile(file, header);
  monitor.sample();
  await monitor.close(true);
  assert.equal(proof.prefix, header.toString('hex'));
  assert.equal(await discardStage(proof, { ...here, volume: 'B' }), false);
  await writeFile(file, Buffer.concat([header, Buffer.from('new data')]));
  assert.equal(await discardStage(proof, here), false);
  await writeFile(file, Buffer.alloc(header.length, 23));
  assert.equal(await discardStage(proof, here), false);
  await writeFile(file, header);
  await rename(file, file + '.original');
  await writeFile(file, header);
  assert.equal(await discardStage(proof, here), false);
  assert.deepEqual(await readFile(file), header);
  await rename(file + '.original', file);
  assert.equal(await discardStage(proof, here), true);
  await assert.rejects(stat(file), { code: 'ENOENT' });
  const other = await observeStage(file, here, value => { proof = value; });
  await writeFile(file, header);
  await other.close();
  assert.equal(await discardStage(proof, here), false);
  assert.deepEqual(await readFile(file), header);
});
