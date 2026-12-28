/* What of the person's Assets was kept elsewhere until 0.6.0 comes into their one folder (assets-move.mjs), read where
   it is until then, and is no file of theirs to list there. */
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { mkdtemp, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

delete process.env.OPENFILM_LIBRARY_CACHE;
const { bringKept, bringMaterials } = await import('./assets-move.mjs');
const { assetFolder } = await import('../../src/locations.mjs');
const { keptBrands, wornBrand } = await import('../../src/brands.mjs');
const { forgetMaterialsFolder, libraryFile } = await import('./library.mjs');
const { bringBack, listRoles } = await import('./roles.mjs');
const { listBoards, newBoard } = await import('./boards.mjs');
const { catalogListing } = await import('./asset-library.mjs');
const { savedFiles } = await import('./media-library.mjs');
const { protectSpaces } = await import('./file-spaces.mjs');
const { defaultPlace } = await import('./library-places.mjs');

let home = '', saved = '';
beforeEach(async () => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'of-assets-')));
  [home, saved] = [join(base, 'home'), join(base, 'Films', 'Saved')];
  for (const name of ['HOME', 'SHARED_HOME']) process.env[`OPENFILM_${name}`] = home;
  process.env.OPENFILM_LIBRARY = join(base, 'Films', 'Projects');
  process.env.OPENFILM_TRASH_DIR = join(base, 'trash');
  delete process.env.OPENFILM_SAVED;
  mkdirSync(home, { recursive: true });
  forgetMaterialsFolder();
});
const put = (at, text = 'x') => { mkdirSync(dirname(at), { recursive: true }); writeFileSync(at, text); };
const role = (at, name) => { put(join(at, 'character.json'), JSON.stringify({ name, kind: 'person', created: 1, pictures: [{ role: 'face', file: 'face-1.png' }] })); put(join(at, 'files', 'face-1.png'), name); };
const names = async () => (await listRoles()).map((one) => one.name).sort();
const SONG = 'community/v1/music/sea-v1-aa/community-music-sea.mp3';

test('subjects, brands, boards and what came from the Community come into Assets whole, and are read where they are before and after', async () => {
  role(join(home, 'canvas-characters', 'mia'), 'Mia');
  role(join(home, 'canvas-characters', '.aside', 'old'), 'Old');
  put(join(home, 'brands', 'ours', 'brand.json'), JSON.stringify({ name: 'Ours', created: 1 }));
  put(join(home, 'brands', 'worn.json'), JSON.stringify({ id: 'ours' }));
  put(join(home, 'library-boards', 'sea', 'board.json'), JSON.stringify({ version: 1, rev: 1, name: 'Sea', created: 1, edited: 1, things: [] }));
  put(join(home, 'library', SONG), 'song');
  put(join(home, 'library', 'community', 'v1', 'catalog.json'), '{}');
  put(join(home, 'library', 'models', 'm.bin'), 'model');

  assert.deepEqual(await names(), ['Mia']);
  assert.equal(libraryFile(SONG), join(home, 'library', SONG));

  const failed = [];
  await bringKept((what) => failed.push(what));
  await bringMaterials((what) => failed.push(what));
  assert.deepEqual(failed, []);
  assert.deepEqual(readdirSync(saved).sort(), ['OpenFilm Boards', 'OpenFilm Brands', 'OpenFilm Materials', 'OpenFilm Subjects']);
  assert.deepEqual(await names(), ['Mia']);
  assert.equal(readFileSync(join(assetFolder('subjects'), 'mia', 'files', 'face-1.png'), 'utf8'), 'Mia');
  assert.deepEqual([(await keptBrands()).map((one) => one.name), await wornBrand()], [['Ours'], 'ours']);
  assert.deepEqual((await listBoards()).map((one) => one.name), ['Sea']);
  assert.equal(libraryFile(SONG), join(saved, 'OpenFilm Materials', 'music', 'sea-v1-aa', 'community-music-sea.mp3'));
  /* one deleted still has its way back; a new one is made there */
  await bringBack('old');
  assert.deepEqual(await names(), ['Mia', 'Old']);
  const board = await newBoard({ name: 'New' });
  assert.ok(existsSync(join(saved, 'OpenFilm Boards', board.id, 'board.json')));
  /* nothing is left behind of theirs; what is OpenFilm's own stays with it */
  assert.deepEqual(readdirSync(home).sort(), ['library']);
  assert.ok(existsSync(join(home, 'library', 'models', 'm.bin')) && existsSync(join(home, 'library', 'community', 'v1', 'catalog.json')));
});

test('they are no files of the person’s: no list has them, nothing is saved in them, and they are not moved or thrown away as a folder', async () => {
  role(join(home, 'canvas-characters', 'mia'), 'Mia');
  put(join(home, 'library', SONG), 'song');
  put(join(saved, 'Trip', 'sea.jpg'));
  await bringKept();
  await bringMaterials();
  for (const view of ['', 'all', 'files']) {
    const { files, dirs, folders } = await catalogListing('saved', view);
    assert.doesNotMatch(JSON.stringify([files, dirs, folders]), /OpenFilm (Subjects|Materials)/, view);
  }
  assert.deepEqual((await savedFiles()).map((one) => one.path), ['Trip/sea.jpg']);
  await assert.rejects(protectSpaces(saved, ['OpenFilm Subjects']), /cannot be moved or removed/);
  await assert.rejects(protectSpaces(saved, ['openfilm materials']), /cannot be moved or removed/);
  put(join(saved, '.openfilm-shelf.json'), JSON.stringify({ version: 1, shelf: [] }));
  assert.doesNotMatch(await defaultPlace(), /OpenFilm/);
});

test('what an older OpenFilm made since comes too; what is in both places is left as it is', async () => {
  role(join(saved, 'OpenFilm Subjects', 'mia'), 'Mia, changed here');
  role(join(home, 'canvas-characters', 'mia'), 'Mia');
  role(join(home, 'canvas-characters', 'leo'), 'Leo');
  put(join(saved, 'OpenFilm Materials', 'effect', 'snow-v1-bb', 'saved.json'), 'here');
  put(join(home, 'library', 'community/v1/effect/snow-v1-bb/files/overlay.html'), 'page');
  await bringKept();
  await bringMaterials();
  assert.deepEqual(await names(), ['Leo', 'Mia, changed here']);
  assert.ok(existsSync(join(home, 'canvas-characters', 'mia', 'character.json')), 'the other one is nobody’s to delete');
  /* a thing of the Community is the same in both: what one had and the other had not is put together */
  assert.equal(readFileSync(libraryFile('community/v1/effect/snow-v1-bb/files/overlay.html'), 'utf8'), 'page');
  assert.equal(existsSync(join(home, 'library/community/v1/effect')), false);
});

test('with Assets on a disk that is not there, and in a Studio kept apart, all of it stays where it was, and nothing is made elsewhere', async () => {
  const away = join(dirname(home), 'Volumes', 'Away', 'Saved');
  put(join(home, 'prefs.json'), JSON.stringify({ savedFolder: away, savedOwn: true }));
  role(join(home, 'canvas-characters', 'mia'), 'Mia');
  put(join(home, 'library', SONG), 'song');
  const stays = async () => {
    await bringKept();
    await bringMaterials();
    assert.deepEqual(await names(), ['Mia']);
    assert.equal(assetFolder('subjects'), join(home, 'canvas-characters'));
    assert.equal(libraryFile(SONG), join(home, 'library', SONG));
  };
  await stays();
  assert.equal(existsSync(join(dirname(home), 'Volumes')), false);

  put(join(home, 'prefs.json'), '{}');
  delete process.env.OPENFILM_LIBRARY;
  forgetMaterialsFolder();
  await stays();
});
