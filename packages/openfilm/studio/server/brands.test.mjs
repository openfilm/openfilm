/* The person's brands (brands.mjs): made of a logo, a site or a name, changed with a way back, one of them worn by new
   films, and put in a film as pages it can use. No site is asked: what one says is given. */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

const base = realpathSync(mkdtempSync(join(tmpdir(), 'of-brands-')));
process.env.OPENFILM_HOME = join(base, 'home');
delete process.env.OPENFILM_SHARED_HOME;
process.env.OPENFILM_LIBRARY = join(base, 'projects');
process.env.OPENFILM_SAVED = join(base, 'saved');
process.env.OPENFILM_TRASH_DIR = join(base, 'trash');
after(() => rmSync(base, { recursive: true, force: true }));

const { addBrandFile, brandInto, brandsDir, brandsRoute, bringBrandBack, changeBrand, dropBrand, keepBrand, listBrands, wearBrand } = await import('./brands.mjs');
const { createProject } = await import('./projects.mjs');

const here = join(base, 'pictures');
mkdirSync(here);
const file = (/** @type {string} */ name, words = name) => { const path = join(here, name); writeFileSync(path, words); return path; };
const LOGO = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><path d="M0 0h9v9z"/></svg>';
const logo = file('logo.svg', LOGO);
const filesOf = (/** @type {string} */ id) => readdirSync(join(brandsDir(), id, 'files')).sort();
const SITE = { site: 'https://shanye.cn/', name: '山野咖啡', line: 'shanye.cn', said: ['#c8643b', '#1f3b2d'], often: ['#1f3b2d', '#c8643b'], ground: '#f3e9d8', words: '#14140f', title: { family: 'Source Han Serif' }, mark: { bytes: Buffer.from(LOGO), ext: '.svg' } };

/** @param {string} method @param {string[]} parts @param {unknown} [body] */
async function call(method, parts, body) {
  const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { method });
  const res = { status: 0, /** @type {Record<string, string>} */ headers: {}, body: /** @type {any} */ (null), setHeader(/** @type {string} */ k, /** @type {string} */ v) { res.headers[k] = v; }, writeHead(/** @type {number} */ s, /** @type {any} */ h) { res.status = s; Object.assign(res.headers, h); }, end(/** @type {any} */ x) { res.body = x; } };
  await brandsRoute(/** @type {any} */ (req), /** @type {any} */ (res), parts);
  return { status: res.status, headers: res.headers, body: res.headers['content-type']?.startsWith('application/json') ? JSON.parse(res.body) : res.body };
}

test('one is made of a logo, of a site, or of a name alone; the first is worn by new films', async () => {
  await assert.rejects(keepBrand({}), /has a name/);
  await assert.rejects(keepBrand({ name: 'X', path: file('notes.txt') }), /cannot be read/);
  assert.deepEqual(readdirSync(brandsDir()), [], 'nothing half made is left');
  const { brand: mine } = await keepBrand({ name: ' 我的频道 ', path: logo });
  assert.match(mine.id, /^brand-[0-9a-f]{6}$/);
  assert.deepEqual([mine.name, mine.mark, mine.inks], ['我的频道', { file: 'mark-1.svg' }, []]);
  assert.equal((await listBrands()).worn, mine.id);
  await assert.rejects(keepBrand({ site: 'not an address' }), (/** @type {any} */ e) => e.status === 400 && e.extra.code === 'not-an-address');
  await assert.rejects(keepBrand({ site: 'shanye.cn' }, { read: async () => { throw new Error('it answered 403.'); } }), (/** @type {any} */ e) => e.status === 502 && e.extra.code === 'cannot-read' && /403/.test(e.message));
  const asked = /** @type {string[]} */ ([]);
  const { brand: cafe, found } = await keepBrand({ site: 'shanye.cn' }, { read: async (at) => { asked.push(at); return SITE; } });
  assert.deepEqual(asked, ['https://shanye.cn/']);
  assert.deepEqual(cafe.inks.map((ink) => ink.hex), ['#c8643b', '#1f3b2d', '#f3e9d8']);
  assert.deepEqual([cafe.name, cafe.line, cafe.site, cafe.title, cafe.text, cafe.mark], ['山野咖啡', 'shanye.cn', 'https://shanye.cn/', { family: 'Source Han Serif', weight: 700 }, undefined, { file: 'mark-1.svg' }]);
  assert.deepEqual(found?.said, SITE.said);
  const now = await listBrands();
  assert.deepEqual([now.brands.map((brand) => brand.name), now.worn], [['我的频道', '山野咖啡'], mine.id], 'the one worn stays the one worn');
  assert.equal(await wearBrand(null), null);
  await assert.rejects(wearBrand('nobody'), /no such brand/);
  await wearBrand(cafe.id);
  const svg = await call('GET', [cafe.id, 'files', 'mark-1.svg']);
  assert.match(svg.headers['content-security-policy'], /default-src 'none'.*sandbox/, 'a drawing runs nothing');
  await assert.rejects(call('GET', [cafe.id, 'files', 'brand.json']), /no such API/);
  for (const brand of now.brands) await dropBrand(brand.id);
});

test('what it is changed to is kept as far as it means something, and a file taken out can be put back', async () => {
  const { brand } = await keepBrand({ name: 'Northpeak', path: logo });
  const { id } = brand;
  const next = await changeBrand(id, {
    line: 'Open daily\nnorthpeak.com', inks: [{ hex: '#FF5A1F', name: 'Ember' }, { hex: 'red' }, { hex: '#ff5a1f' }, { hex: '#111111' }], title: { family: 'Avenir "Next";', weight: 800 }, text: { family: '' },
    ways: { opening: 'full', ending: 'sideways' }, voice: { key: 'voice:doubao/a', name: 'A' }, music: { path: 'openfilm/community/music/x.mp3', name: 'X' }, seen: { file: 'mark-1.svg', clear: true, edge: '#111111', ratio: 1 },
  });
  assert.deepEqual({ ...next, created: 0 }, { id, name: 'Northpeak', line: 'Open daily\nnorthpeak.com', inks: [{ hex: '#ff5a1f', name: 'Ember' }, { hex: '#111111' }], title: { family: 'Avenir Next', weight: 800 }, ways: { opening: 'full' },
    voice: { key: 'voice:doubao/a', name: 'A' }, music: { path: 'openfilm/community/music/x.mp3', name: 'X' }, mark: { file: 'mark-1.svg', clear: true, edge: '#111111', ratio: 1 }, created: 0 });
  assert.deepEqual((await listBrands()).brands[0], next, 'read back as it was told');
  assert.equal((await changeBrand(id, { music: { path: '../../etc/passwd' }, voice: null, line: '' })).music, undefined);
  const other = await addBrandFile(id, { of: 'mark', path: file('b.PNG') });
  assert.deepEqual(other.mark, { file: 'mark-2.png' }, 'another logo is looked at again');
  assert.deepEqual((await changeBrand(id, { seen: { file: 'mark-1.svg', clear: true } })).mark, { file: 'mark-2.png' }, 'what was seen of the one before is not of this one');
  assert.deepEqual((await changeBrand(id, { mark: next.mark })).mark, next.mark, 'put back');
  assert.deepEqual((await addBrandFile(id, { of: 'opening', path: file('mine.MOV') })).films, { opening: 'opening-3.mov' });
  assert.equal((await changeBrand(id, { films: { opening: null } })).films, undefined);
  assert.deepEqual((await changeBrand(id, { films: { opening: 'opening-3.mov', ending: 'ending-9.mp4' } })).films, { opening: 'opening-3.mov' }, 'only what is there');
  await assert.rejects(addBrandFile(id, { of: 'ending', path: file('notes.txt') }), /cannot be read/);
  await assert.rejects(addBrandFile(id, { of: 'mark', path: 'logo.svg' }), /cannot be read/, 'a whole path');
  assert.deepEqual(filesOf(id), ['mark-1.svg', 'mark-2.png', 'opening-3.mov']);
  await dropBrand(id);
});

test('one deleted can be put back, and is worn again if it was', async () => {
  const { brand: a } = await keepBrand({ name: 'A', path: logo });
  const { brand: b } = await keepBrand({ name: 'B' });
  await wearBrand(a.id);
  await dropBrand(a.id);
  assert.deepEqual([(await listBrands()).brands.map((brand) => brand.name), (await listBrands()).worn], [['B'], null]);
  assert.equal((await bringBrandBack(a.id)).name, 'A');
  assert.equal((await listBrands()).worn, a.id);
  await dropBrand(a.id);
  await dropBrand(b.id);
  assert.ok(existsSync(join(base, 'trash', a.id)));
  await assert.rejects(bringBrandBack(a.id), /no such brand/);
});

test('in a film: its logo, a page for each part, and a note of what a film of it keeps to', async () => {
  const one = await createProject('New year');
  assert.ok(one.path.startsWith(base), 'never among the person\'s own');
  const { brand } = await keepBrand({ name: '山野咖啡', path: logo });
  await changeBrand(brand.id, { inks: [{ hex: '#1f3b2d', name: '森林' }, { hex: '#f3e9d8' }], line: '永康路 12 号', voice: { key: 'voice:doubao/zh_1', name: '知性女声' }, seen: { file: 'mark-1.svg', clear: true, edge: '#1f3b2d', ratio: 1 } });
  const { body } = await call('POST', [brand.id, 'into'], { project: one.id, says: { person: '姓名', role: '身份' } });
  const at = 'assets/brand/山野咖啡';
  assert.deepEqual(body.files, { logo: `${at}/logo.svg`, opening: `${at}/opening.html`, ending: `${at}/ending.html`, corner: `${at}/corner.html`, strap: `${at}/name.html` });
  assert.deepEqual(body.fresh, [...Object.values(body.files), `${at}/BRAND.md`]);
  const page = (/** @type {string} */ name) => readFileSync(join(one.path, at, name), 'utf8');
  assert.match(page('opening.html'), /<img class="mark" src="logo\.svg"[\s\S]*山野咖啡[\s\S]*window\.film = \{ duration: 2\.5/);
  assert.ok(page('ending.html').includes('永康路 12 号'));
  assert.match(page('name.html'), /姓名[\s\S]*身份/);
  assert.match(page('BRAND.md'), /^# 山野咖啡\n[\s\S]*#1f3b2d 森林 \(the main one\), #f3e9d8\. Words on #1f3b2d are #f3e9d8\.[\s\S]*::cue \{ font: 600 [\s\S]*--voice zh_1 --via doubao/);
  assert.deepEqual((await brandInto(one.path, brand.id, { says: { person: '姓名', role: '身份' } })).fresh, [], 'put in once');
  /* changed since: what is in the film stays, the new one is beside it */
  await changeBrand(brand.id, { ways: { ending: 'side' } });
  const again = await brandInto(one.path, brand.id, { parts: ['ending'] });
  assert.deepEqual([again.files.ending, again.fresh], [`${at}/ending 2.html`, [`${at}/ending 2.html`]]);
  /* one's own in place of the drawn one, and only the parts asked for */
  await addBrandFile(brand.id, { of: 'opening', path: file('mine.mp4') });
  const other = await createProject('Other');
  assert.deepEqual((await brandInto(other.path, brand.id, { parts: ['opening', 'nothing'] })).fresh, [`${at}/logo.svg`, `${at}/opening.mp4`]);
  await assert.rejects(call('POST', [brand.id, 'into'], { project: 'nope' }), /no such project/);
  await dropBrand(brand.id);
});

test('a ready-made one comes whole, and is not worn for that; its logo waits in the library to be shared, a drawing as a picture', async () => {
  const wore = (await listBrands()).worn;
  const { brand } = await keepBrand({ name: '山行咖啡', line: '山里来的咖啡', inks: [{ hex: '#1d3b2f' }], title: { family: 'Songti SC', weight: 900 }, of: 'ready:shanxing' });
  const kept = (await listBrands()).brands.find((one) => one.id === brand.id);
  assert.deepEqual([kept?.of, kept?.line, kept?.title, kept?.mark], ['ready:shanxing', '山里来的咖啡', { family: 'Songti SC', weight: 900 }, undefined]);
  assert.equal((await listBrands()).worn, wore);
  await assert.rejects(call('POST', [brand.id, 'share'], {}), { status: 400 });
  const picture = `data:image/png;base64,${Buffer.from('drawn').toString('base64')}`;
  const { body } = await call('POST', [brand.id, 'share'], { picture });
  assert.equal(body.path, `saved/.sharing/${brand.id}/01.png`);
  assert.equal(readFileSync(join(base, 'saved', '.sharing', brand.id, '01.png'), 'utf8'), 'drawn');
  await addBrandFile(brand.id, { of: 'mark', path: file('plain.png') });
  await call('POST', [brand.id, 'share'], { picture });
  assert.equal(readFileSync(join(base, 'saved', '.sharing', brand.id, '01.png'), 'utf8'), 'plain.png', 'its own file goes when it can');
  await assert.rejects(keepBrand({ name: 'X', item: 'community/media/none.png' }), { status: 502 });
});
