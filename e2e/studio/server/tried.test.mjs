// @ts-check
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

/* a home and a library of the test's own, before anything reads where they are */
const HOME = mkdtempSync(join(tmpdir(), 'openfilm-tried-'));
process.env.OPENFILM_HOME = join(HOME, 'home');
process.env.OPENFILM_SHARED_HOME = join(HOME, 'home');
process.env.OPENFILM_LIBRARY = join(HOME, 'projects');
process.env.OPENFILM_SAVED = join(HOME, 'saved');
process.env.OPENFILM_LIBRARY_CACHE = join(HOME, 'library');
process.env.OPENFILM_TRASH_DIR = join(HOME, 'trash');
const { officialPacks, published, serveCommunity, useFakeCommunity } = await import('../../../packages/openfilm/studio/fake-community.mjs');
const { fetchLibrary, libraryIndex, refreshCommunity } = await import('../../../packages/openfilm/studio/server/library.mjs');
const { startPages } = await import('../../../packages/openfilm/studio/server/pages.mjs');
const { tryOut } = await import('../../../packages/openfilm/studio/server/tried.mjs');
const { takeSaved } = await import('../../../packages/openfilm/studio/server/saved.mjs');
const { TIMELINE_PAGE } = { TIMELINE_PAGE: new URL('../../../plugins/film/server/film-pages.mjs', import.meta.url).href };

test.after(() => rmSync(HOME, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

/** Every file of a folder but what its cache holds. @param {string} root */
const own = (root) => readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
  .map((e) => join(e.parentPath, e.name).slice(root.length + 1).replaceAll('\\', '/')).filter((path) => !path.startsWith('.openfilm/cache/')).sort();

test('a thing tried on a film is served from the project\'s address, and nothing of the project changes', async () => {
  const root = join(HOME, 'projects', 'one');
  mkdirSync(join(root, '.openfilm'), { recursive: true });
  writeFileSync(join(root, '.openfilm', 'project.json'), '{}');
  writeFileSync(join(root, 'film.html'), '<!doctype html><body></body>');
  mkdirSync(join(HOME, 'saved', 'Trips'), { recursive: true });
  writeFileSync(join(HOME, 'saved', 'Trips', 'sea & sky.jpg'), 'a picture');
  const project = { id: 'one', path: root };
  const pages = await startPages({ port: 0, editorOrigin: () => 'http://127.0.0.1:1', secret: 'test', projects: async () => [project], sources: async () => [TIMELINE_PAGE] });
  try {
    const before = own(root);
    /* a page of the library: as taking it would lay it out */
    const words = /** @type {{ clip: { src: string } }} */ (await tryOut(root, 'openfilm/text/text'));
    assert.equal(words.clip.src, '__tried/saved/openfilm/text-text/text.html');
    const page = await fetch(pages.folderUrl(project) + words.clip.src);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /filmHost/, 'with the film\'s clock in it, as a page of the project has');
    /* a file of the person's own, and the same one again */
    const picture = /** @type {{ path: string }} */ (await tryOut(root, 'saved/Trips/sea & sky.jpg'));
    assert.equal(picture.path, '__tried/assets/sea & sky.jpg');
    assert.equal(await (await fetch(pages.folderUrl(project) + picture.path.split('/').map(encodeURIComponent).join('/'))).text(), 'a picture');
    assert.deepEqual(await tryOut(root, 'saved/Trips/sea & sky.jpg'), picture, 'tried again it is not another file');
    assert.deepEqual(own(root), before);
    /* what is not there, and what is out of it */
    assert.equal((await fetch(`${pages.folderUrl(project)}__tried/assets/none.jpg`)).status, 404);
    assert.equal((await fetch(`${pages.folderUrl(project)}__tried/%2e%2e/%2e%2e/project.json`)).status, 404);
    assert.equal((await fetch(`${pages.folderUrl(project)}.openfilm/cache/tried/assets/sea%20%26%20sky.jpg`)).status, 404);
    await assert.rejects(() => tryOut(root, 'saved/../../projects/one/film.html'));
    /* taken for good, it goes where it goes */
    const taken = /** @type {{ path: string }} */ (await takeSaved(root, 'saved/Trips/sea & sky.jpg'));
    assert.equal(taken.path, 'assets/sea & sky.jpg');
    assert.equal(readFileSync(join(root, taken.path), 'utf8'), 'a picture');
  } finally { await pages.close(); }
});

/** A project with a film, and its files' address. @param {string} name */
async function project(name) {
  const root = join(HOME, 'projects', name);
  mkdirSync(join(root, '.openfilm'), { recursive: true });
  writeFileSync(join(root, '.openfilm', 'project.json'), '{}');
  writeFileSync(join(root, 'film.html'), '<!doctype html><body></body>');
  const it = { id: name, path: root };
  const pages = await startPages({ port: 0, editorOrigin: () => 'http://127.0.0.1:1', secret: 'test', projects: async () => [it], sources: async () => [TIMELINE_PAGE] });
  return { root, pages, url: pages.folderUrl(it) };
}

test('a song of the cloud library is lent before all of it is here, and sent on as it comes', async () => {
  /** @type {() => void} */ let rest = () => {};
  /** @type {() => void} */ let breaks = () => {};
  let asked = 0;
  const state = { pub: published(officialPacks()), send: (/** @type {string | Buffer} */ body, /** @type {import('node:http').ServerResponse} */ res) => {
    const text = String(body);
    if (!text.startsWith('music ')) return false;
    asked += 1;
    res.writeHead(200, { 'content-length': text.length });
    res.write(text.slice(0, 6));
    rest = () => res.end(text.slice(6));
    breaks = () => res.destroy();
    return true;
  } };
  const community = await serveCommunity(state);
  const restore = useFakeCommunity(community.url, join(HOME, 'community'));
  const { root, pages, url } = await project('songs');
  try {
    await refreshCommunity();
    const songs = /** @type {{ items: { id: string, cid: string }[] }} */ (/** @type {unknown} */ (libraryIndex())).items.filter((item) => item.cid?.startsWith('music/'));
    const [calm, pop] = ['music/calm-piano', 'music/upbeat-pop'].map((cid) => songs.find((item) => item.cid === cid)?.id);
    const lent = /** @type {{ path: string }} */ (await tryOut(root, `openfilm/${calm}`));
    assert.equal(lent.path, '__tried/assets/community-music-calm-piano.mp3', 'at once, with only its first part here');
    /* as the picture asks how long it is, and as the player asks for its sound */
    const [facts, sound] = await Promise.all(['?film-facts=1', '?sound=1'].map((of) => fetch(`${url}${lent.path}${of}`)));
    for (const got of [facts, sound]) {
      assert.equal(got.status, 200);
      assert.equal(got.headers.get('content-type'), 'audio/mpeg');
      assert.equal(got.headers.get('content-length'), String('music calm-piano'.length));
      assert.equal(got.headers.get('x-sound-length'), '64');
    }
    const reader = /** @type {ReadableStream<Uint8Array>} */ (sound.body).getReader();
    assert.equal(new TextDecoder().decode((await reader.read()).value), 'music ', 'its beginning is there to be heard');
    assert.deepEqual(await tryOut(root, `openfilm/${calm}`), lent, 'tried again while it comes, it is the same');
    /* heard from its middle: what is asked for is waited for */
    const middle = fetch(`${url}${lent.path}?sound=1`, { headers: { range: 'bytes=11-' } });
    assert.equal((await fetch(`${url}${lent.path}`, { headers: { range: 'bytes=90-' } })).status, 416);
    assert.equal((await middle).status, 206);
    assert.equal((await middle).headers.get('content-range'), 'bytes 11-15/16');
    rest();
    assert.equal(await (await middle).text(), 'piano');
    let heard = '';
    for (let part = await reader.read(); !part.done; part = await reader.read()) heard += new TextDecoder().decode(part.value);
    assert.equal(heard, 'calm-piano');
    assert.equal(await facts.text(), 'music calm-piano');
    /* here now: kept in the library as anything fetched is, and served as a file of the project is */
    assert.equal(readFileSync(/** @type {string} */ (await fetchLibrary(calm)), 'utf8'), 'music calm-piano');
    assert.equal(asked, 1, 'one fetch for all who wanted it');
    assert.equal(await (await fetch(`${url}${lent.path}`)).text(), 'music calm-piano');
    assert.deepEqual(readdirSync(join(root, '.openfilm', 'cache', 'tried', 'assets')), ['community-music-calm-piano.mp3'], 'nothing of its coming stays');
    /* one that breaks off is not there, and can be asked for again */
    const broken = /** @type {{ path: string }} */ (await tryOut(root, `openfilm/${pop}`));
    const half = fetch(`${url}${broken.path}?sound=1`).then((r) => r.text());
    breaks();
    await assert.rejects(half);
    for (let i = 0; i < 100 && (await fetch(`${url}${broken.path}`)).status !== 404; i += 1) await new Promise((r) => { setTimeout(r, 20); });
    assert.deepEqual(readdirSync(join(root, '.openfilm', 'cache', 'tried', 'assets')), ['community-music-calm-piano.mp3']);
    assert.equal((/** @type {{ path: string }} */ (await tryOut(root, `openfilm/${pop}`))).path, '__tried/assets/2/community-music-upbeat-pop.mp3', 'at another address than the one that broke off');
    rest();
  } finally { await pages.close(); restore(); await community.close(); }
});
