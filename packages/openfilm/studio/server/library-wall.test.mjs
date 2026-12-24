// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { renameWithRetry } from '../../src/media-tools.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = await realpath(await mkdtemp(join(tmpdir(), 'openfilm-wall-')));
process.env.OPENFILM_HOME = join(home, 'shared');
process.env.OPENFILM_SHARED_HOME = join(home, 'shared');
process.env.OPENFILM_LIBRARY = join(home, 'projects');
process.env.OPENFILM_SAVED = join(home, 'saved');
process.env.OPENFILM_TRASH_DIR = join(home, 'trash');
for (const dir of ['shared', 'projects', 'saved/Trip/Day 2', 'disk/Old/Deep']) await mkdir(join(home, dir), { recursive: true });
const { libraryWall } = await import('./library-wall.mjs');
const { addLibraryAsset, registerLibraryLinks, usesChanged } = await import('./asset-library.mjs');
const { bringIn, trashFile } = await import('./files.mjs');
const { createProject } = await import('./projects.mjs');
/* what is kept beside the files may be written a moment longer */
test.after(() => rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

/** A picture of `w` × `h`: a PNG's header is all that is read of it. */
const png = (/** @type {number} */ w, /** @type {number} */ h) => {
  const b = Buffer.alloc(40);
  b.write('\x89PNG\r\n\x1a\n', 0, 'latin1'); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  return b;
};
const names = (/** @type {{ files: { path: string }[] }} */ wall) => wall.files.map((file) => file.path).sort();

test('every file however deep, with its shape; one taken away is gone however deep it was', async () => {
  await writeFile(join(home, 'saved', 'loose.png'), png(30, 40));
  await writeFile(join(home, 'saved', 'Trip', 'Day 2', 'sea.png'), png(160, 90));
  const wall = await libraryWall();
  assert.deepEqual(names(wall), ['saved/Trip/Day 2/sea.png', 'saved/loose.png']);
  assert.deepEqual(wall.facts, { 'saved/Trip/Day 2/sea.png': [160, 90], 'saved/loose.png': [30, 40] });
  assert.equal(wall.busy, false);
  await unlink(join(home, 'saved', 'Trip', 'Day 2', 'sea.png'));
  assert.deepEqual(names(await libraryWall()), ['saved/loose.png']);
});

test('a linked folder is read behind the answer, and stays known while its disk is away', async () => {
  await writeFile(join(home, 'disk', 'Old', 'Deep', 'film.png'), png(100, 50));
  const landed = await bringIn(join(home, 'saved'), '', [join(home, 'disk', 'Old')], 'link', { anywhere: true, makeLink: (/** @type {string} */ source, /** @type {string} */ to) => symlink(source, to, process.platform === 'win32' ? 'junction' : 'dir') });
  await registerLibraryLinks(landed.map((path) => `saved/${path}`));
  const first = await libraryWall();
  assert.equal(first.busy, true);
  assert.deepEqual(names(first), ['saved/loose.png']);
  const next = await libraryWall({ wait: true });
  assert.deepEqual(names(next), ['saved/Old/Deep/film.png', 'saved/loose.png']);
  assert.deepEqual(next.facts['saved/Old/Deep/film.png'], [100, 50]);
  // Background metadata readers can briefly block a directory move on Windows.
  await renameWithRetry(join(home, 'disk'), join(home, 'away'), undefined);
  assert.deepEqual(names(await libraryWall()), ['saved/Old/Deep/film.png', 'saved/loose.png']);
});

test('which films a file is in: said as it goes into one, and no longer once it is taken out again', async () => {
  const film = await createProject('Trip');
  assert.ok(film.path.startsWith(home), 'the project is the test\'s own');
  assert.equal((await libraryWall()).used['saved/loose.png'], undefined);
  const { taken } = await addLibraryAsset(film.path, 'saved/loose.png', 'copy');
  assert.deepEqual((await libraryWall()).used['saved/loose.png'], [film.id]);
  await trashFile(film.path, /** @type {{ path: string }} */ (taken).path);
  usesChanged();
  assert.equal((await libraryWall()).used['saved/loose.png'], undefined);
});

test('a linked folder that goes away is said to be, and one that is back is there again', async () => {
  const look = () => new Promise((done) => { setTimeout(done, 350); });
  await mkdir(join(home, 'card', 'Clips'), { recursive: true });
  await writeFile(join(home, 'card', 'Clips', 'one.png'), png(20, 10));
  const landed = await bringIn(join(home, 'saved'), '', [join(home, 'card', 'Clips')], 'link', { anywhere: true, makeLink: (/** @type {string} */ source, /** @type {string} */ to) => symlink(source, to, process.platform === 'win32' ? 'junction' : 'dir') });
  await registerLibraryLinks(landed.map((path) => `saved/${path}`));
  await libraryWall();
  assert.equal((await libraryWall({ wait: true })).links['saved/Clips'].missing, undefined);
  await renameWithRetry(join(home, 'card'), join(home, 'pulled'), undefined);
  await look();
  const gone = await libraryWall();
  assert.equal(gone.links['saved/Clips'].missing, true);
  assert.ok(names(gone).includes('saved/Clips/one.png'), 'what it had is still known');
  await renameWithRetry(join(home, 'pulled'), join(home, 'card'), undefined);
  await look();
  assert.equal((await libraryWall()).links['saved/Clips'].missing, undefined);
});
