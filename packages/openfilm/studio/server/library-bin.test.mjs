// @ts-check
/* What is thrown away in the Library (library-bin.mjs): in the system's trash at once, had back by Undo for a while with
   all that was its own, and only then let go of. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { lstat, mkdir, mkdtemp, readdir, readFile, readlink, realpath, rename, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = await realpath(await mkdtemp(join(tmpdir(), 'openfilm-library-bin-')));
for (const [name, dir] of [['HOME', 'shared'], ['SHARED_HOME', 'shared'], ['LIBRARY', 'films/projects'], ['SAVED', 'saved'], ['TRASH_DIR', 'trash']]) process.env[`OPENFILM_${name}`] = join(home, dir);
for (const dir of ['shared', 'films/projects', 'saved/Mine', 'saved/Travel/Japan', 'disk/Shoot/Day 2', 'trash']) await mkdir(join(home, dir), { recursive: true });
const { bringIn } = await import('./files.mjs');
const { moveLibraryFile } = await import('./library-files.mjs');
const { addLibraryAsset, assetCatalog, catalogListing, editAssets, moveAssetCatalog, registerLibraryLinks, savedStarKey } = await import('./asset-library.mjs');
const { readColors, readShelf, shelfMoved, writeColors, writeShelf } = await import('./library-places.mjs');
const { createProject } = await import('./projects.mjs');
const { binFollows, putBack, sweepBin, throwAway, UNDO_MS } = await import('./library-bin.mjs');
const { linkPresence } = await import('./library-links.mjs');
/* what is kept beside the files may be written a moment longer */
test.after(() => rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const lib = join(home, 'saved'), disk = join(home, 'disk'), bin = join(lib, '.openfilm-bin');
const put = async (/** @type {string} */ path, text = path) => { await writeFile(join(home, path), text); };
const read = (/** @type {string} */ path) => readFile(join(home, path), 'utf8');
const all = () => catalogListing('saved', 'all');
const paths = async () => (await all()).files.map((file) => file.path).sort();
const noteOf = async (/** @type {string} */ path) => (await assetCatalog()).items[path]?.note;
/** What is kept for Undo, as it is written there. */
const kept = async () => Promise.all((await readdir(bin).catch(() => /** @type {string[]} */ ([]))).filter((name) => name.endsWith('.json')).map(async (name) => /** @type {{ id: string, name: string, from: string, kind: string, trashed?: boolean }} */ ({ id: name.slice(0, -5), ...JSON.parse(await readFile(join(bin, name), 'utf8')) })));
const trash = async () => (await readdir(join(home, 'trash'))).sort();
/** The trash is emptied, for the next to begin with none. */
const emptied = async () => { for (const name of await trash()) await rm(join(home, 'trash', name), { recursive: true }); };
/** Undo is over. */
const over = () => sweepBin(lib, Date.now() + UNDO_MS + 1);
/** The films are looked through anew after a pause in what is done. */
const pause = () => new Promise((done) => { setTimeout(done, 300); });

test('a file goes to the system\'s trash, and Undo has it back as it was with all that was its own', async () => {
  await put('saved/Mine/cup.jpg', 'a cup');
  await put('saved/Mine/plate.jpg', 'a plate');
  await all();
  await editAssets({ paths: ['saved/Mine/cup.jpg'], note: 'the blue one' });
  const star = await savedStarKey('saved/Mine/cup.jpg');
  const { thrown, failed } = await throwAway(lib, ['Mine/cup.jpg']);
  assert.deepEqual(failed, []);
  assert.equal(thrown[0]?.path, 'saved/Mine/cup.jpg');
  assert.equal(existsSync(join(lib, 'Mine/cup.jpg')), false);
  assert.deepEqual(await paths(), ['saved/Mine/plate.jpg']);
  assert.deepEqual(await trash(), ['cup.jpg'], 'it is in the system\'s trash by then');
  assert.equal(await read('trash/cup.jpg'), 'a cup');
  assert.deepEqual((await kept()).map(({ name, from, kind, trashed }) => ({ name, from, kind, trashed })), [{ name: 'cup.jpg', from: 'Mine/cup.jpg', kind: 'file', trashed: true }]);

  /* another of its name was put there meanwhile: that one has nothing of it, and keeps its name */
  await put('saved/Mine/cup.jpg', 'another cup');
  await all();
  assert.equal(await noteOf('saved/Mine/cup.jpg'), undefined);
  const { back } = await putBack(lib, [thrown[0]?.id]);
  assert.equal(back[0]?.path, 'saved/Mine/cup 2.jpg');
  assert.equal(await read('saved/Mine/cup 2.jpg'), 'a cup');
  assert.equal(await read('saved/Mine/cup.jpg'), 'another cup');
  assert.deepEqual(await paths(), ['saved/Mine/cup 2.jpg', 'saved/Mine/cup.jpg', 'saved/Mine/plate.jpg']);
  assert.equal(await noteOf('saved/Mine/cup 2.jpg'), 'the blue one');
  assert.equal(await savedStarKey('saved/Mine/cup 2.jpg'), star);
  assert.equal(existsSync(bin), false, 'nothing is left of what was kept');
  await emptied();
});

test('a folder goes with all that is in it: its place, its colour, and those in it', async () => {
  await put('saved/Travel/Japan/sea.jpg', 'sea'); await put('saved/Travel/a.txt', 'a');
  await all();
  writeShelf(['saved/Mine', 'saved/Travel', 'pack:one']);
  writeColors({ 'saved/Travel': 'red', 'saved/Travel/Japan': 'blue' });
  await editAssets({ paths: ['saved/Travel/Japan/sea.jpg'], note: 'low tide' });
  /* with something in it said too: it goes once */
  const { thrown } = await throwAway(lib, ['Travel/Japan/sea.jpg', 'Travel']);
  assert.deepEqual(thrown.map((one) => one.path), ['saved/Travel']);
  assert.deepEqual(readShelf(), ['saved/Mine', 'pack:one']);
  assert.equal(readColors()['saved/Travel'], undefined);
  assert.deepEqual((await kept()).map(({ name, kind }) => ({ name, kind })), [{ name: 'Travel', kind: 'folder' }]);
  assert.deepEqual((await readdir(join(home, 'trash/Travel'), { recursive: true })).filter((name) => !name.startsWith('.')).sort(), ['Japan', join('Japan', 'sea.jpg'), 'a.txt'].sort());
  await putBack(lib, [thrown[0]?.id]);
  assert.deepEqual(readShelf(), ['saved/Mine', 'saved/Travel', 'pack:one']);
  assert.deepEqual(readColors(), { 'saved/Travel': 'red', 'saved/Travel/Japan': 'blue' });
  await all();
  assert.equal(await noteOf('saved/Travel/Japan/sea.jpg'), 'low tide');
});

test('what was said in a recording goes with it and comes back with it', async () => {
  await put('saved/Mine/talk.mp4'); await put('saved/Mine/talk.vtt', 'words'); await put('saved/Mine/talk.en.vtt', 'words too');
  await all();
  const { thrown } = await throwAway(lib, ['Mine/talk.mp4']);
  assert.deepEqual((await readdir(join(lib, 'Mine'))).filter((name) => name.startsWith('talk')), []);
  assert.equal((await kept()).length, 1);
  await putBack(lib, [thrown[0]?.id]);
  assert.deepEqual((await readdir(join(lib, 'Mine'))).filter((name) => name.startsWith('talk')).sort(), ['talk.en.vtt', 'talk.mp4', 'talk.vtt']);
  /* asked for as well: they went with it, and are had back with it */
  const both = await throwAway(lib, ['Mine/talk.vtt', 'Mine/talk.mp4']);
  assert.deepEqual(both.failed, []);
  assert.deepEqual(both.thrown.map((one) => one.path), ['saved/Mine/talk.mp4', 'saved/Mine/talk.vtt']);
  assert.equal((await kept()).length, 1);
  assert.deepEqual(await putBack(lib, both.thrown.map((one) => one.id)), { back: [{ id: both.thrown[0]?.id, path: 'saved/Mine/talk.mp4' }], failed: [] });
  assert.ok(existsSync(join(lib, 'Mine/talk.vtt')));

  /* its words are also another recording's: that one keeps them, and it is put back beside them under its own name */
  await put('saved/Mine/talk.wav');
  await all();
  const [one] = (await throwAway(lib, ['Mine/talk.mp4'])).thrown;
  assert.ok(existsSync(join(lib, 'Mine/talk.vtt')));
  assert.equal((await putBack(lib, [one?.id])).back[0]?.path, 'saved/Mine/talk.mp4');
  /* others were written there since: it does not take their place */
  const [two] = (await throwAway(lib, ['Mine/talk.mp4'])).thrown;
  await put('saved/Mine/talk.vtt', 'other words');
  assert.equal((await putBack(lib, [two?.id])).back[0]?.path, 'saved/Mine/talk 2.mp4');
  assert.equal(await read('saved/Mine/talk 2.vtt'), 'words');
  assert.equal(await read('saved/Mine/talk.vtt'), 'other words');
});

test('its name stays as it is to the letter', async () => {
  if (process.platform === 'win32') return;
  for (const name of ['What? A cup: blue .jpg', `${'long '.repeat(40).trim()}.jpg`]) {
    await put(`saved/Mine/${name}`);
    await all();
    const { thrown } = await throwAway(lib, [`Mine/${name}`]);
    assert.equal((await kept())[0]?.name, name);
    assert.equal((await putBack(lib, [thrown[0]?.id])).back[0]?.path, `saved/Mine/${name}`);
  }
});

test('a film that links to it goes on playing it, and has its own copy before it is gone', async () => {
  await pause();
  const film = await createProject('City');
  assert.ok(film.path.startsWith(home), 'the project is the test\'s own');
  await put('saved/Mine/river.mp4', 'footage');
  await all();
  const { taken } = /** @type {any} */ (await addLibraryAsset(film.path, 'saved/Mine/river.mp4', 'link'));
  assert.equal(await readlink(join(film.path, taken.path)), join(lib, 'Mine/river.mp4'));
  const { thrown } = await throwAway(lib, ['Mine/river.mp4']);
  assert.equal(await readFile(join(film.path, taken.path), 'utf8'), 'footage');
  await pause();
  await putBack(lib, [thrown[0]?.id]);
  assert.equal(await readlink(join(film.path, taken.path)), join(lib, 'Mine/river.mp4'));

  await pause();
  await throwAway(lib, ['Mine/river.mp4']);
  await pause();
  assert.deepEqual(await over(), { gone: 1, failed: [] });
  assert.equal((await lstat(join(film.path, taken.path))).isSymbolicLink(), false);
  assert.equal(await readFile(join(film.path, taken.path), 'utf8'), 'footage');
  assert.equal(existsSync(bin), false);
  assert.deepEqual(Object.keys((await assetCatalog()).items).filter((path) => path.includes('.openfilm-bin')), [], 'nothing is known of it any more');
});

test('put back into its folder wherever that is now, and into it anew when it is gone', async () => {
  await put('saved/Travel/hill.jpg', 'hill');
  await all();
  const { thrown: [hill] } = await throwAway(lib, ['Travel/hill.jpg']);
  const { path } = await moveLibraryFile(lib, 'Travel', 'Trips');
  await moveAssetCatalog('saved/Travel', `saved/${path}`); shelfMoved('saved/Travel', `saved/${path}`);
  await binFollows(lib, 'Travel', path);
  assert.equal((await kept())[0]?.from, 'Trips/hill.jpg');
  /* the folder is thrown away after it: both are put back at once, it into the folder */
  const { thrown: [trips] } = await throwAway(lib, ['Trips']);
  assert.equal((await kept()).length, 2);
  assert.deepEqual((await putBack(lib, [hill?.id, trips?.id])).back.map((one) => one.path), ['saved/Trips', 'saved/Trips/hill.jpg']);
  assert.deepEqual((await readdir(join(lib, 'Trips'))).filter((name) => !name.startsWith('.')).sort(), ['Japan', 'a.txt', 'hill.jpg']);

  const { thrown: [alone] } = await throwAway(lib, ['Trips/hill.jpg']);
  await rm(join(lib, 'Trips'), { recursive: true });
  assert.equal((await putBack(lib, [alone?.id])).back[0]?.path, 'saved/Trips/hill.jpg');
  assert.equal(await read('saved/Trips/hill.jpg'), 'hill');
});

test('of a folder added from the computer: what is in it is kept as well, and the folder itself is only let go of', async () => {
  await put('disk/Shoot/walk.mp4', 'walk'); await put('disk/Shoot/Day 2/late.jpg', 'late');
  assert.deepEqual(await bringIn(lib, '', [join(disk, 'Shoot')], 'link', { anywhere: true }), ['Shoot']);
  await registerLibraryLinks(['saved/Shoot']);
  await catalogListing('saved/Shoot', 'all');
  const { thrown: [day] } = await throwAway(lib, ['Shoot/Day 2']);
  /* on the same disk as the library: nothing of ours is left in the person's folder */
  assert.deepEqual(await readdir(join(disk, 'Shoot')), ['walk.mp4']);
  assert.equal((await kept())[0]?.from, 'Shoot/Day 2');
  await putBack(lib, [day?.id]);
  assert.equal(await read('disk/Shoot/Day 2/late.jpg'), 'late');
  /* and it is known again without anything being opened */
  assert.ok((await all()).files.some((file) => file.path === 'saved/Shoot/Day 2/late.jpg'));

  writeShelf(['saved/Shoot', 'saved/Mine']);
  const { thrown: [shoot] } = await throwAway(lib, ['Shoot']);
  assert.equal(existsSync(join(lib, 'Shoot')), false);
  assert.equal(await read('disk/Shoot/walk.mp4'), 'walk');
  assert.equal((await kept())[0]?.kind, 'link', 'it is not something thrown away');
  assert.equal((await trash()).includes('Shoot'), false);
  await putBack(lib, [shoot?.id]);
  assert.equal(await readlink(join(lib, 'Shoot')), join(disk, 'Shoot'));
  assert.deepEqual(readShelf(), ['saved/Shoot', 'saved/Mine']);
  assert.ok((await all()).folders.includes('saved/Shoot'));
});

test('an absent target on an available Windows drive differs from a disconnected drive or sleeping share', async () => {
  for (const root of ['C:\\', '\\\\nas\\share']) {
    const file = root.endsWith('\\') ? root + 'clip.mp4' : root + '\\clip.mp4';
    assert.equal(await linkPresence(file, async path => path === root), 'gone');
    assert.equal(await linkPresence(file, async () => false), 'away');
    assert.equal(await linkPresence(file, async path => path === root ? true : null), 'away');
    assert.equal(await linkPresence(file, async () => true), 'present');
  }
});

test('big footage left on its disk: only the way to it is thrown away', async () => {
  await put('disk/long.mp4', 'long');
  assert.deepEqual(await bringIn(lib, 'Mine', [join(disk, 'long.mp4')], 'link', { anywhere: true }), ['Mine/long.mp4']);
  await registerLibraryLinks(['saved/Mine/long.mp4']);
  const { thrown: [long] } = await throwAway(lib, ['Mine/long.mp4']);
  assert.equal((await trash()).includes('long.mp4'), false, 'nor is the footage in the trash');
  /* put back, it is where it was and leads there still */
  await putBack(lib, [long?.id]);
  assert.equal((await all()).links?.['saved/Mine/long.mp4']?.to, join(disk, 'long.mp4'));
  await throwAway(lib, ['Mine/long.mp4']);
  assert.deepEqual(await over(), { gone: 1, failed: [] });
  assert.equal(await read('disk/long.mp4'), 'long');

  /* one that leads nowhere any more is let go of, and not shown among them */
  await symlink(join(disk, 'was.mp4'), join(lib, 'Mine/was.mp4'));
  await all();
  const { thrown: [was] } = await throwAway(lib, ['Mine/was.mp4']);
  assert.equal((await kept())[0]?.kind, 'link');
  await putBack(lib, [was?.id]);
  assert.ok((await lstat(join(lib, 'Mine/was.mp4'))).isSymbolicLink());
  await unlink(join(lib, 'Mine/was.mp4'));
});

test('once Undo is over nothing of it is kept, and the trash has it still', async () => {
  await emptied();
  await put('saved/Mine/old.mp4', 'old'); await put('saved/Mine/old.vtt', 'its words');
  await all();
  await throwAway(lib, ['Mine/old.mp4']);
  assert.deepEqual(await trash(), ['old.mp4', 'old.vtt'], 'with what is said in it');
  await sweepBin(lib);
  assert.equal((await kept()).length, 1, 'not before its time');
  assert.deepEqual(await over(), { gone: 1, failed: [] });
  assert.equal(existsSync(bin), false);
  assert.equal(await read('trash/old.mp4'), 'old');
});

test('what the Library had in a bin of its own before goes to the system\'s trash too', async () => {
  await emptied();
  const id = '11111111-1111-4111-8111-111111111111';
  await mkdir(join(bin, id), { recursive: true });
  await put(`saved/.openfilm-bin/${id}/kept.jpg`, 'kept');
  await put(`saved/.openfilm-bin/${id}.json`, JSON.stringify({ v: 1, name: 'kept.jpg', from: 'Mine/kept.jpg', at: Date.now() - 86_400_000, kind: 'file', size: 4 }));
  assert.deepEqual(await sweepBin(lib), { gone: 1, failed: [] });
  assert.equal(await read('trash/kept.jpg'), 'kept');
  assert.equal(existsSync(bin), false);
});

test('what the trash does not take is where it was, and said to be; the others go', { skip: process.platform === 'win32' }, async () => {
  await emptied();
  await put('saved/Mine/stays.jpg', 'stays');
  await all();
  await editAssets({ paths: ['saved/Mine/stays.jpg'], note: 'mine still' });
  const real = process.env.OPENFILM_TRASH_DIR;
  await put('full', 'no folder');
  process.env.OPENFILM_TRASH_DIR = join(home, 'full');
  try {
    const { thrown, failed } = await throwAway(lib, ['Mine/stays.jpg']);
    assert.deepEqual(thrown, []);
    assert.deepEqual(failed.map((one) => one.path), ['saved/Mine/stays.jpg']);
  } finally { process.env.OPENFILM_TRASH_DIR = real; }
  assert.equal(await read('saved/Mine/stays.jpg'), 'stays');
  assert.equal(existsSync(bin), false);
  assert.equal(await noteOf('saved/Mine/stays.jpg'), 'mine still');
});

test('what can not go stays, and is said; the others go', async () => {
  await put('saved/Mine/one.jpg'); await put('saved/Mine/two.jpg');
  await all();
  const { thrown, failed } = await throwAway(lib, ['Mine/none.jpg', 'Mine/one.jpg']);
  assert.deepEqual(thrown.map((one) => one.path), ['saved/Mine/one.jpg']);
  assert.deepEqual(failed.map((one) => one.path), ['saved/Mine/none.jpg']);
  assert.equal((await readdir(bin)).length, 2, 'nothing is left of the one that did not go');
  await assert.rejects(putBack(lib, ['../../etc']), { status: 400 });
  const { back, failed: gone } = await putBack(lib, [thrown[0]?.id, '00000000-0000-4000-8000-000000000000']);
  assert.equal(back.length, 1);
  assert.equal(gone.length, 1);
  /* a folder the films are in is never one of them */
  await mkdir(join(disk, 'Work/films/projects'), { recursive: true });
  assert.deepEqual(await bringIn(lib, '', [join(disk, 'Work')], 'link', { anywhere: true }), ['Work']);
  await registerLibraryLinks(['saved/Work']);
  await catalogListing('saved/Work', 'all');
  const theirs = process.env.OPENFILM_LIBRARY;
  process.env.OPENFILM_LIBRARY = join(disk, 'Work/films/projects');
  try {
    const { thrown: none, failed: [kept] } = await throwAway(lib, ['Work/films']);
    assert.deepEqual(none, []);
    assert.match(kept?.error ?? '', /cannot be thrown away/);
    assert.ok(existsSync(join(disk, 'Work/films/projects')));
  } finally { process.env.OPENFILM_LIBRARY = theirs; }
});
