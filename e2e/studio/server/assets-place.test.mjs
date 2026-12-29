// @ts-check
/* All of the person's Assets in one folder, through Studio itself: what was kept elsewhere before comes into it as Studio
   starts, what comes from the Community is put there, and all of it goes along when the folder's place is changed. */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

const HOME = realpathSync(mkdtempSync(join(tmpdir(), 'openfilm-assets-place-')));
const shared = join(HOME, 'home');
for (const [name, dir] of [['HOME', 'home'], ['SHARED_HOME', 'home'], ['LIBRARY', 'Films/Projects'], ['TRASH_DIR', 'trash']]) process.env[`OPENFILM_${name}`] = join(HOME, dir);
const { officialPacks, published, serveCommunity } = await import('../../../packages/openfilm/studio/fake-community.mjs');
const community = await serveCommunity({ pub: published(officialPacks()) });
process.env.OPENFILM_COMMUNITY_LIBRARY_URL = community.url;
/* the library's own place, and its cache with the rest of the home: as a person has them */
delete process.env.OPENFILM_SAVED;
delete process.env.OPENFILM_LIBRARY_CACHE;
const { startStudio } = await import('../../../packages/openfilm/studio/server/server.mjs');
const { fetchItem, libraryFile, libraryIndex, notHere, refreshCommunity } = await import('../../../packages/openfilm/studio/server/library.mjs');

test.after(async () => { await community.close(); rmSync(HOME, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
const put = (/** @type {string} */ at, /** @type {string} */ text) => { mkdirSync(dirname(at), { recursive: true }); writeFileSync(at, text); };

test('Assets are one folder: what was elsewhere comes in, downloads go there, and all of it moves to another place together', { timeout: 60_000 }, async () => {
  put(join(shared, 'canvas-characters/mia/character.json'), JSON.stringify({ name: 'Mia', kind: 'person', created: 1, pictures: [{ role: 'face', file: 'face-1.png' }] }));
  put(join(shared, 'canvas-characters/mia/files/face-1.png'), 'a face');
  put(join(HOME, 'Films/Saved/Trip/sea.jpg'), 'the sea');
  const studio = await startStudio({ port: 0, openBrowser: () => {} });
  const api = async (/** @type {string} */ path, /** @type {string} */ method = 'GET', /** @type {unknown} */ body = undefined) => {
    const res = await fetch(`${studio.origin}/api/${path}`, { method, headers: { 'x-studio-key': studio.key, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    assert.ok(res.ok, `${method} ${path}: ${res.status} ${res.ok ? '' : await res.text()}`);
    return res.json();
  };
  try {
    /* made as Studio starts: it waits for the rest to be in, and stands beside them */
    const { board } = await api('library/boards', 'POST', { name: 'Sea' });
    const first = join(HOME, 'Films/Saved');
    assert.equal(existsSync(join(shared, 'canvas-characters')), false);
    assert.ok(existsSync(join(first, 'OpenFilm Subjects/mia/character.json')) && existsSync(join(first, 'OpenFilm Boards', board.id, 'board.json')));

    await refreshCommunity();
    const items = /** @type {{ items: { id: string, kind?: string, cat?: string }[] }} */ (libraryIndex()).items.filter((one) => one.id.startsWith('community/v1/'));
    const song = /** @type {{ id: string }} */ (items.find((one) => /\.(m4a|mp3)$/.test(one.id)));
    const page = /** @type {{ id: string }} */ (items.find((one) => one.kind === 'page'));
    for (const one of [song, page]) {
      assert.deepEqual(notHere([one.id]), [one.id]);
      assert.equal(await fetchItem(one.id), true);
      assert.deepEqual(notHere([one.id]), []);
      assert.ok(existsSync(join(first, 'OpenFilm Materials', one.id.slice('community/v1/'.length))), one.id);
    }
    assert.equal(existsSync(join(shared, 'library/community/v1', song.id.split('/')[2])), false);

    const disk = join(HOME, 'Disk');
    mkdirSync(disk);
    const { savedMove } = await api('locations/saved', 'PUT', { path: disk });
    assert.equal(savedMove.recycled, true);
    const now = join(disk, 'Saved');
    assert.deepEqual(readdirSync(now).filter((name) => !name.startsWith('.')).sort(), ['OpenFilm Boards', 'OpenFilm Materials', 'OpenFilm Subjects', 'Trip']);
    assert.equal(existsSync(first), false);
    assert.deepEqual((await api('library/roles')).roles.map((/** @type {{ name: string }} */ one) => one.name), ['Mia']);
    assert.deepEqual((await api('library/boards')).boards.map((/** @type {{ name: string }} */ one) => one.name), ['Sea']);
    assert.deepEqual(notHere([song.id, page.id]), []);
    assert.equal(libraryFile(song.id), join(now, 'OpenFilm Materials', song.id.slice('community/v1/'.length)));
    assert.equal(readFileSync(join(now, 'OpenFilm Subjects/mia/files/face-1.png'), 'utf8'), 'a face');
    /* the person's files are theirs alone */
    const listing = await api('saved/files?at=&view=all');
    assert.deepEqual(listing.files.map((/** @type {{ path: string }} */ one) => one.path), ['saved/Trip/sea.jpg']);
  } finally { await studio.close(); }
});
