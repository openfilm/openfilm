// @ts-check
/* What is behind a link: looked at and kept, from a site made up here. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = await mkdtemp(join(tmpdir(), 'openfilm-web-'));
delete process.env.OPENFILM_LIBRARY;
process.env.OPENFILM_HOME = join(home, 'home');
process.env.OPENFILM_SHARED_HOME = join(home, 'shared');
process.env.OPENFILM_SAVED = join(home, 'saved');
await mkdir(join(home, 'saved', 'OpenFilm Inspiration'), { recursive: true });
const { forPage, lookAt, nameFor, pageAsWritten, takeFromWeb } = await import('./web-finds.mjs');
const { assetCatalog, savedStarKey, starredPaths } = await import('./asset-library.mjs');
const { cameFrom } = await import('./library-liked.mjs');
const { reading } = await import('./providers/web.mjs');

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(600, 7), Buffer.from([0xff, 0xd9])]);
const film = Buffer.alloc(300_000, 5);
/** @type {{ url: string, referer?: string }[]} */
const asked = [];
/** @type {Record<string, { type: string, body: string | Buffer, more?: Record<string, string>, status?: number, only?: boolean }>} */
const site = {
  '/walk': { type: 'text/html; charset=utf-8', body: `<!doctype html><title>雨夜散步 | walks</title><meta property="og:site_name" content="walks">
    <img src="/logo.svg" width="90" height="30"><picture><source srcset="/a-1600.webp 1600w, /a-800.webp 800w"><img src="/a.jpg" alt="湿的街" width="800" height="450"></picture>
    <img src="data:image/gif;base64,R0" data-src="/b.png" alt="IMG_01.png"><a href="/full/c.jpg"><img src="/small/c.jpg" width="160" height="120"></a><img src="/face.png" width="40" height="40">` },
  '/clip': { type: 'text/html', body: '<title>x</title><meta property="og:type" content="video.other"><meta property="og:title" content="海边的风"><meta property="og:image" content="/cover.jpg"><meta property="og:video:duration" content="62">' },
  '/empty': { type: 'text/html', body: '<title>Nothing here</title><p>words</p>' },
  '/b.png': { type: 'image/png', body: png }, '/cover.jpg': { type: 'image/jpeg', body: jpg },
  '/guarded.jpg': { type: 'image/jpeg', body: jpg, only: true },
  '/waves.mp4': { type: 'video/mp4', body: film }, '/song': { type: 'audio/mpeg', body: film, more: { 'content-disposition': "attachment; filename*=UTF-8''%E6%B5%B7.mp3" } },
  '/live.m3u8': { type: 'application/vnd.apple.mpegurl', body: '#EXTM3U' }, '/data.json': { type: 'application/json', body: '{}' },
  '/closed': { type: 'text/html', body: 'no', status: 403 },
};
const server = createServer((req, res) => {
  if (req.url === '/cut.mp4') { res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': 900_000 }); res.write(film.subarray(0, 40_000)); setTimeout(() => res.destroy(), 0); return; }
  asked.push({ url: req.url ?? '', ...(req.headers.referer ? { referer: req.headers.referer } : {}) });
  if (req.url === '/short') { res.writeHead(302, { location: '/walk' }); res.end(); return; }
  const file = site[req.url ?? ''];
  if (!file || (file.only && !req.headers.referer)) { res.writeHead(file ? 403 : 404, { 'content-type': 'text/plain' }); res.end('no'); return; }
  res.writeHead(file.status ?? 200, { 'content-type': file.type, 'content-length': Buffer.byteLength(file.body), ...file.more });
  res.end(file.body);
});
await new Promise((go) => server.listen(0, '127.0.0.1', () => go(undefined)));
const web = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
reading.publicOnly = false;
test.after(async () => { reading.publicOnly = true; server.close(); await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
const lib = join(home, 'saved');
const REFS = 'OpenFilm Inspiration';
const now = () => ({ signal: AbortSignal.timeout(10_000) });

test('a page’s pictures, from a line copied out of an app, by a short link', async () => {
  const look = await lookAt(`看看这个 ${web}/short 复制此链接`);
  assert.ok('finds' in look, JSON.stringify(look));
  assert.equal(look.finds.title, '雨夜散步');
  assert.equal(look.finds.site, 'walks');
  assert.equal(look.finds.url, `${web}/walk`);
  assert.deepEqual(look.finds.pictures.map(({ url, thumb, name }) => [url.slice(web.length), thumb.slice(web.length), name]), [
    ['/a-1600.webp', '/a.jpg', '湿的街'], ['/b.png', '/b.png', undefined], ['/full/c.jpg', '/small/c.jpg', undefined],
  ]);
});

test('a video’s page is that video; a page with nothing to keep has none', async () => {
  const look = await lookAt(`${web}/clip`);
  assert.ok('finds' in look && look.finds.video);
  assert.deepEqual(look.finds.video, { title: '海边的风', cover: `${web}/cover.jpg`, length: 62_000 });
  const none = await lookAt(`${web}/empty`);
  assert.ok('finds' in none && !none.finds.video && !none.finds.pictures.length);
});

test('a file is known by what it is, without being got; a stream and data are none', async () => {
  assert.deepEqual(await lookAt(`${web}/waves.mp4`), { file: { url: `${web}/waves.mp4`, name: 'waves.mp4', size: 300_000, media: 'video' } });
  assert.deepEqual(await lookAt(`${web}/song`), { file: { url: `${web}/song`, name: '海.mp3', size: 300_000, media: 'sound' } });
  assert.deepEqual(await lookAt(`${web}/live.m3u8`), { failed: 'unread', address: `${web}/live.m3u8` });
  assert.deepEqual(await lookAt(`${web}/data.json`), { failed: 'unread', address: `${web}/data.json` });
});

test('why there is nothing: gone, closed, not on the web, no address', async () => {
  assert.equal(/** @type {any} */ (await lookAt(`${web}/no-such`)).failed, 'gone');
  assert.equal(/** @type {any} */ (await lookAt(`${web}/closed`)).failed, 'closed');
  assert.equal(/** @type {any} */ (await lookAt('hello')).failed, 'unread');
  reading.publicOnly = true;
  try { assert.equal(/** @type {any} */ (await lookAt(`${web}/walk`)).failed, 'private'); } finally { reading.publicOnly = false; }
});

test('a picture is kept with where it is from, by the file itself and in the library’s record', async () => {
  const path = await takeFromWeb(lib, REFS, { kind: 'picture', url: `${web}/no-such.jpg`, or: `${web}/b.png`, name: '湿的街: 1/2', page: `${web}/walk`, site: 'walks', by: 'Mika' }, now());
  assert.equal(path, `saved/${REFS}/湿的街 1 2.png`);
  assert.deepEqual(await readFile(join(home, path)), png);
  const { from } = (await assetCatalog()).items[path];
  assert.deepEqual(from, { credit: 'Mika', page: `${web}/walk`, by: 'walks', file: `${web}/no-such.jpg` });
  if (process.platform === 'darwin') assert.equal(await cameFrom(join(home, path)), `${web}/walk`);
  /* the same once more is the one there is */
  assert.equal(await takeFromWeb(lib, REFS, { kind: 'picture', url: `${web}/b.png`, name: '湿的街: 1/2', page: `${web}/walk` }, now()), path);
});

test('a site that gives its pictures only to its own pages is asked as from the page', async () => {
  const path = await takeFromWeb(lib, REFS, { kind: 'picture', url: `${web}/guarded.jpg`, name: 'guarded', page: `${web}/walk` }, now());
  assert.equal(path, `saved/${REFS}/guarded.jpg`);
  assert.equal(asked.findLast((one) => one.url === '/guarded.jpg')?.referer, `${web}/walk`);
});

test('of a video its cover is kept, and that it is one, and how long', async () => {
  const path = await takeFromWeb(lib, REFS, { kind: 'video', url: `${web}/cover.jpg`, name: '海边的风', page: `${web}/clip`, site: 'walks', length: 62_000 }, now());
  assert.equal(path, `saved/${REFS}/海边的风.jpg`);
  assert.equal((await assetCatalog()).items[path].from?.video, 62_000);
});

test('a file is written as it comes, under the name its site has for it', async () => {
  const path = await takeFromWeb(lib, '', { kind: 'file', url: `${web}/song`, name: '海.mp3' }, now());
  assert.equal(path, 'saved/海.mp3');
  assert.equal((await stat(join(home, path))).size, film.length);
});

test('what is no picture is not kept, and nothing half got is left behind', async () => {
  await assert.rejects(takeFromWeb(lib, REFS, { kind: 'picture', url: `${web}/empty`, name: 'x' }, now()), /not a picture/);
  await assert.rejects(takeFromWeb(lib, REFS, { kind: 'file', url: `${web}/walk`, name: 'x' }, now()), /no file/);
  assert.deepEqual((await readdir(join(lib, REFS))).filter((name) => name.startsWith('.') && name.endsWith('.importing')), []);
});

test('a file whose site breaks off as it begins is refused, and Studio goes on', async () => {
  for (let i = 0; i < 5; i += 1) await assert.rejects(takeFromWeb(lib, '', { kind: 'file', url: `${web}/cut.mp4`, name: 'cut' }, now()));
  /* an error nothing listened to would come now, and end the process */
  await new Promise((done) => setTimeout(done, 100));
  assert.deepEqual((await readdir(lib)).filter((name) => name.includes('cut') || name.endsWith('.importing')), []);
});

test('a picture the app got itself is kept the same way', async () => {
  const path = await takeFromWeb(lib, REFS, { kind: 'picture', url: 'https://closed.example/a', name: 'from the app', page: 'https://closed.example/' }, { ...now(), bytes: jpg });
  assert.equal(path, `saved/${REFS}/from the app.jpg`);
});

test('starred as soon as it is kept, before any listing has it, it is known where it is', async () => {
  const path = await takeFromWeb(lib, REFS, { kind: 'picture', url: 'https://closed.example/b', name: 'one to star', page: 'https://closed.example/' }, { ...now(), bytes: jpg });
  assert.deepEqual(await starredPaths([await savedStarKey(path)]), [path]);
});

test('names every disk takes', () => {
  assert.equal(nameFor('  a/b:c*?"<>|\n d. '), 'a b c d');
  assert.equal(nameFor('...hidden'), 'hidden');
  assert.equal([...nameFor('京'.repeat(200))].length, 70);
});

test('a page however it is written is read in one go', () => {
  const began = performance.now();
  pageAsWritten(`${'<img src=a '.repeat(60_000)}${'<a'.repeat(60_000)}`, 'https://a.example/');
  assert.ok(performance.now() - began < 1500);
});

test('one that shows the page itself is told where things can go, in the Library’s own order, and what is there already', async () => {
  const { catalogListing } = await import('./asset-library.mjs');
  const { writeShelf } = await import('./library-places.mjs');
  for (const folder of ['我的文件/半成品', '客户/第二季/片头', '客户/第十季', '海边', '.hidden', 'OpenFilm Brands/x', 'OpenFilm Packs/y']) await mkdir(join(lib, folder), { recursive: true });
  writeShelf(['saved/海边', 'saved/客户']);
  /* read once by the Library's own page, as its folders below the top ones are */
  await catalogListing('saved', 'all');
  await takeFromWeb(lib, '海边', { kind: 'picture', url: `${web}/b.png`, name: '沙滩', page: `${web}/walk` }, now());
  await takeFromWeb(lib, REFS, { kind: 'video', url: `${web}/cover.jpg`, name: '风', page: `${web}/clip`, length: 1000 }, now());
  const shot = await takeFromWeb(lib, REFS, { kind: 'shot', url: `${web}/empty`, name: '一页', page: `${web}/empty`, site: 'walks' }, { ...now(), bytes: png });
  const { liked, loose, folders, had } = await forPage(lib, [`${web}/b.png`, `${web}/clip`, `${web}/empty`, `${web}/walk`, `${web}/cover.jpg`]);
  assert.deepEqual([liked, loose], ['saved/OpenFilm Inspiration', 'saved/我的文件']);
  assert.deepEqual(folders.map(({ name, deep }) => `${'>'.repeat(deep)}${name}`), ['海边', '客户', ...['第二季', '第十季'].sort(new Intl.Collator().compare).flatMap((name) => (name === '第二季' ? ['>第二季', '>>片头'] : [`>${name}`])), '半成品']);
  /* a picture by its own address, a video by its page's; a picture taken of a page makes neither that page nor its pictures had */
  assert.deepEqual(had, { [`${web}/b.png`]: 'saved/海边/沙滩.png', [`${web}/clip`]: `saved/${REFS}/风.jpg` });
  const { catalog } = await catalogListing('saved', 'all');
  assert.deepEqual(catalog.items[shot]?.from, { credit: '', page: `${web}/empty`, by: 'walks', shot: true });
  assert.equal(await cameFrom(join(lib, shot.slice(6))), `${web}/empty`);
  /* thrown away since, it is not there */
  await rm(join(lib, '海边', '沙滩.png'));
  assert.match((await forPage(lib, [`${web}/b.png`])).had[`${web}/b.png`] ?? '', /OpenFilm Inspiration/);
  await assert.rejects(takeFromWeb(lib, REFS, { kind: 'shot', url: `${web}/empty`, name: 'x' }, now()), /sent with it/);
});

test('the words of what is kept on a page are the same ones in every language, and its folder’s names Studio’s', async () => {
  const { FIRST_FOLDERS, KEEP_WORDS, keepWords } = await import('../../src/i18n/page-keep.mjs');
  const keys = Object.keys(KEEP_WORDS.en).sort();
  for (const [language, words] of Object.entries(KEEP_WORDS)) {
    assert.deepEqual(Object.keys(words).sort(), keys, language);
    for (const key of keys) assert.deepEqual(new Set(/** @type {any} */ (words)[key].match(/\{\w+\}/g)), new Set(/** @type {any} */ (KEEP_WORDS.en)[key].match(/\{\w+\}/g)), `${language} ${key}`);
  }
  assert.equal(keepWords('fr'), KEEP_WORDS.en);
  for (const language of ['en', 'zh-CN', 'ja', 'ko', 'es']) {
    const said = await readFile(new URL(`../ui/src/i18n/${language}.ts`, import.meta.url), 'utf8');
    const name = /firstFolder: ["']([^"']+)["']/.exec(said)?.[1];
    assert.ok(name && FIRST_FOLDERS.includes(name), `${language}: ${name}`);
  }
});
