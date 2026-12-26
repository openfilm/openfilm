/* The person's roles (roles.mjs): kept from files of this computer or one drawn for them, changed with a way back, put
   in a film once, and the same ones the canvas keeps. No service is asked: a drawing is made by a stand-in. */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

const base = realpathSync(mkdtempSync(join(tmpdir(), 'of-roles-')));
process.env.OPENFILM_HOME = join(base, 'home');
delete process.env.OPENFILM_SHARED_HOME;
process.env.OPENFILM_LIBRARY = join(base, 'projects');
process.env.OPENFILM_TRASH_DIR = join(base, 'trash');
process.env.OPENFILM_SAVED = join(base, 'saved');
after(() => rmSync(base, { recursive: true, force: true }));

const { addPictures, bringBack, changeRole, cutPicture, drawMore, drawRole, dropRole, filmsOf, keepRole, listRoles, readRole, roleInto, rolesDir, rolesRoute, sayWith, shareRole, tryIt } = await import('./roles.mjs');
const { createProject } = await import('./projects.mjs');
const { lacks, looksOf } = await import('../../src/role-parts.mjs');

const photos = join(base, 'photos');
mkdirSync(photos);
const photo = (/** @type {string} */ name, words = name) => { const path = join(photos, name); writeFileSync(path, words); return path; };
const filesOf = (/** @type {string} */ id) => readdirSync(join(rolesDir(), id, 'files')).sort();

/** @param {string} method @param {string[]} parts @param {unknown} [body] @param {string} [query] */
async function call(method, parts, body, query = '') {
  const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { method });
  const res = { status: 0, type: '', body: /** @type {any} */ (null), writeHead(/** @type {number} */ s, /** @type {any} */ h) { res.status = s; res.type = h['content-type']; }, end(/** @type {any} */ x) { res.body = x; } };
  await rolesRoute(/** @type {any} */ (req), /** @type {any} */ (res), parts, new URL(`http://x/${query}`));
  return { status: res.status, type: res.type, body: res.type?.startsWith('application/json') ? JSON.parse(res.body) : res.body };
}
const settled = async (/** @type {string} */ id) => { for (;;) { const { body } = await call('GET', ['draw', id]); if (!body.left) return body.pictures; await new Promise((go) => setTimeout(go, 5)); } };

test('one is kept with its pictures, its look and its voice; what is no picture is not', async () => {
  await assert.rejects(keepRole({ name: ' ', paths: [photo('a.png')] }), /has a name/);
  await assert.rejects(keepRole({ name: 'Mia' }), /has a picture/);
  await assert.rejects(keepRole({ name: 'Mia', paths: [photo('notes.txt'), join(photos, 'gone.png'), 'a.png'] }), /can be read/);
  assert.deepEqual(readdirSync(rolesDir()), [], 'nothing half made is left');
  const mia = await keepRole({ name: ' 小满 ', kind: 'person', about: '二十出头\n棕色长发', real: true, voice: { key: 'voice:doubao/zh_female_1', name: '邻家女孩' }, paths: [photo('a.png'), photo('b.JPG'), photo('notes.txt')] });
  assert.match(mia.id, /^role-[0-9a-f]{6}$/);
  assert.equal(mia.name, '小满');
  assert.equal(mia.about, '二十出头\n棕色长发', 'its lines are kept');
  assert.deepEqual([mia.real, mia.drawn, mia.voice], [true, undefined, { key: 'voice:doubao/zh_female_1', name: '邻家女孩' }]);
  assert.deepEqual(mia.pictures.map((p) => [p.role, p.file]), [['face', 'face-1.png'], ['other', 'other-2.jpg']]);
  assert.deepEqual((await listRoles()).map((role) => role.name), ['小满']);
  assert.equal((await call('GET', [mia.id, 'files', 'face-1.png'])).body.toString(), 'a.png');
  assert.equal((await changeRole(mia.id, { voice: { key: 'file:///etc/passwd', name: 'x' } })).voice, undefined, 'a voice is one of the library or one\'s own');
  assert.equal((await keepRole({ name: 'Lamp', kind: 'robot', paths: [photo('a.png')] })).kind, 'person');
  for (const role of await listRoles()) await dropRole(role.id);
});

test('subject subtypes survive edits and remain compatible with canvas kinds', async () => {
  const product = await keepRole({ name: 'Lamp', kind: 'object', subtype: 'product', paths: [photo('lamp.png')] });
  assert.equal(product.subtype, 'product');
  await changeRole(product.id, { about: 'Blue' });
  assert.equal((await readRole(product.id))?.subtype, 'product');
  assert.equal((await changeRole(product.id, { subtype: 'style' })).kind, 'object');
  assert.equal((await readRole(product.id))?.subtype, 'style');
  assert.equal((await changeRole(product.id, { subtype: null })).subtype, undefined);
  assert.equal((await changeRole(product.id, { subtype: 'avatar' })).subtype, undefined);
  assert.equal((await changeRole(product.id, { kind: 'person', subtype: 'avatar' })).subtype, 'avatar');
  assert.equal((await changeRole(product.id, { kind: 'place' })).subtype, undefined);
  await dropRole(product.id);
});

test('its pictures change with a way back, and a new one never takes the address of an old one', async () => {
  const { id } = await keepRole({ name: 'Mia Chen', paths: [photo('a.png'), photo('b.png')] });
  assert.match(id, /^mia-chen-[0-9a-f]{6}$/);
  assert.deepEqual((await changeRole(id, { files: ['other-2.png', 'face-1.png'] })).pictures.map((p) => p.file), ['other-2.png', 'face-1.png'], 'another one first');
  assert.deepEqual((await changeRole(id, { files: ['face-1.png'] })).pictures.map((p) => p.file), ['face-1.png']);
  assert.deepEqual((await addPictures(id, [photo('c.webp')])).pictures.map((p) => p.file), ['face-1.png', 'other-3.webp'], 'the number of the one taken out is not used again');
  assert.deepEqual((await changeRole(id, { files: ['face-1.png', 'other-2.png', 'other-3.webp', '../../x.png'] })).pictures.map((p) => p.file), ['face-1.png', 'other-2.png', 'other-3.webp'], 'put back');
  await assert.rejects(changeRole(id, { files: [] }), /has a picture/);
  await assert.rejects(addPictures(id, [photo('notes.txt')]), /can be read/);
  /* several at once are all kept, one after another */
  await Promise.all(['d.png', 'e.png', 'f.png'].map((name) => addPictures(id, [photo(name)])));
  assert.equal((await readRole(id))?.pictures.length, 6);
  assert.equal(new Set(filesOf(id)).size, 6);
  await dropRole(id);
});

test('one deleted can be put back; deleted for longer, it is in the trash', async () => {
  const a = await keepRole({ name: 'Ann', about: 'red coat', paths: [photo('a.png')] });
  const b = await keepRole({ name: 'Bob', paths: [photo('b.png')] });
  await dropRole(a.id);
  assert.deepEqual((await listRoles()).map((role) => role.name), ['Bob']);
  assert.equal((await bringBack(a.id)).about, 'red coat');
  assert.equal((await listRoles()).length, 2);
  await dropRole(a.id);
  await dropRole(b.id);
  assert.ok(existsSync(join(base, 'trash', a.id)), 'the one before is in the trash');
  await assert.rejects(bringBack(a.id), /no such role/);
  assert.equal((await bringBack(b.id)).name, 'Bob');
  await dropRole(b.id);
});

test('put in a film once, and the film is known by it', async () => {
  const one = await createProject('New year');
  const other = await createProject('Other');
  assert.ok(one.path.startsWith(base), 'never among the person\'s own');
  const { id } = await keepRole({ name: '小满', paths: [photo('a.png', 'the first picture'), photo('b.png', 'another picture')] });
  assert.deepEqual(await filmsOf(id), []);
  const into = await roleInto(one.path, id);
  assert.deepEqual(into.fresh, ['assets/characters/小满/小满-face.png', 'assets/characters/小满/小满-other.png']);
  assert.equal(readFileSync(join(one.path, into.fresh[0]), 'utf8'), 'the first picture');
  await addPictures(id, [photo('c.png', 'a third')]);
  const again = await roleInto(one.path, id);
  assert.deepEqual(again.fresh, ['assets/characters/小满/小满-other-2.png'], 'only what was not there');
  assert.equal(again.pictures.length, 3);
  assert.deepEqual((await filmsOf(id)).map((film) => film.id), [one.id]);
  const { body } = await call('POST', [id, 'into'], { project: other.id });
  assert.equal(body.fresh.length, 3);
  assert.deepEqual((await call('GET', [id, 'films'])).body.films.map((/** @type {any} */ film) => film.name).sort(), ['New year', 'Other']);
  await assert.rejects(call('POST', [id, 'into'], { project: 'nope' }), /no such project/);
  await dropRole(id);
});

test('four are drawn from the words, each there as it comes; the one chosen is kept', async () => {
  /** @type {any[]} */
  const asked = [];
  const run = /** @type {any} */ (async (/** @type {string} */ root, /** @type {string} */ verb, /** @type {any} */ args) => {
    asked.push({ verb, ...args });
    if (args.out === 'look-3') throw new Error('refused by the service');
    writeFileSync(join(root, 'assets', 'image', `${args.out}.png`), `drawn ${args.out}`);
    return '';
  });
  await assert.rejects(drawRole({ kind: 'person', look: ' ' }, { run }), /how it looks/);
  const drawing = await drawRole({ kind: 'person', look: '短发，黄色雨衣' }, { run });
  const pictures = await settled(drawing);
  assert.equal(asked.length, 4);
  assert.ok(asked.every((one) => one.verb === 'image' && one.ratio === '2:3' && one.prompt.includes('短发，黄色雨衣')));
  assert.equal(new Set(asked.map((one) => one.prompt)).size, 4, 'four takes, not one four times');
  assert.deepEqual(pictures[2], { failed: 'failed', why: 'refused by the service' });
  assert.equal((await call('GET', ['draw', drawing, '1'])).body.toString(), 'drawn look-2');
  await assert.rejects(keepRole({ name: 'Rain', drawn: { id: drawing, at: 2 } }), /gone/);
  const rain = await keepRole({ name: '雨衣', kind: 'person', about: '短发，黄色雨衣', drawn: { id: drawing, at: 1 } });
  assert.equal(rain.drawn, true);
  assert.equal(readFileSync(join(rolesDir(), rain.id, 'files', 'face-1.png'), 'utf8'), 'drawn look-2');
  /* more of it: with its own picture to go by, each added as it is made */
  asked.length = 0;
  await settled(await drawMore(rain.id, { run }));
  assert.ok(asked.every((one) => one.ref.length === 1 && one.prompt.includes('短发，黄色雨衣')));
  assert.deepEqual((await readRole(rain.id))?.pictures.map((p) => p.role), ['face', 'other', 'other'], 'the one refused is not there');
  await dropRole(rain.id);
  /* a drawing nobody has: no such thing */
  await assert.rejects(call('GET', ['draw', 'nope']), /no such API/);
});

/* a picture of `size` dots: `ground` all over it, and `on` where `at` says so */
const pictured = (/** @type {string} */ name, /** @type {(x: number, y: number) => readonly number[]} */ at, size = 200) => {
  const data = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) data.set([...at(x, y), 255].slice(0, 4), (y * size + x) * 4);
  const path = join(photos, name);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${size}x${size}`, '-i', 'pipe:0', '-frames:v', '1', path], { input: data });
  return path;
};
const WHITE = [250, 250, 248];
const figure = (/** @type {readonly number[]} */ of, bottom = 170) => (/** @type {number} */ x, /** @type {number} */ y) => (x > 70 && x < 130 && y > 30 && y < bottom ? of : WHITE);

test('what stands on an even ground is taken out of it, and the colors are its own; a photo stays whole', async () => {
  const red = pictured('red.png', figure([200, 40, 30]));
  const half = pictured('half.png', figure([30, 60, 200], 200));
  const photoOf = pictured('noise.png', (x, y) => [(x * 7919 + y * 104729) % 255, (x * 31 + y * 7) % 255, (x * y) % 255]);
  const one = await keepRole({ name: 'Red', kind: 'person', views: ['front', 'side', 'nonsense'], paths: [red, half, photoOf] });
  assert.deepEqual(one.pictures.map(({ view, cut, half: only, ratio }) => [view, cut, only, ratio]), [['front', 'face-1-cut.png', undefined, 1], ['side', 'other-2-cut.png', true, 1], [undefined, undefined, undefined, 1]]);
  assert.match(String(one.pictures[0].cutUrl), /face-1-cut\.png$/);
  assert.equal((await call('GET', [one.id, 'files', 'face-1-cut.png'])).type, 'image/png');
  assert.deepEqual(one.inks, ['#c8281e'], 'the ground is not one of its colors');
  await dropRole(one.id);
});

test('it comes in looks, each picture says what it shows, and in a film the files are called so', async () => {
  const { id } = await keepRole({ name: 'Mia', kind: 'person', paths: [photo('a.png', 'one'), photo('b.png', 'two'), photo('c.png', 'three')], views: ['front', 'side', 'front'], note: 'talks little', facts: { tall: '168 cm', nothing: 'x' } });
  const looks = [{ id: 'a', name: '平常' }, { id: 'b', name: 'Raincoat' }];
  const said = await changeRole(id, { looks: [...looks, { id: 'b', name: 'twice' }, { id: 'c' }], pictures: [{ file: 'face-1.png', view: 'front' }, { file: 'other-2.png', view: 'side' }, { file: 'other-3.png', view: 'front', look: 'b', name: 'wet', plain: true }] });
  assert.deepEqual([said.looks, said.note, said.facts], [looks, 'talks little', { tall: '168 cm' }]);
  assert.deepEqual(looksOf(said).map((look) => [look.name, look.pictures.map(({ file, shows }) => `${file} ${shows}`)]), [['平常', ['face-1.png front', 'other-2.png side']], ['Raincoat', ['other-3.png front']]]);
  assert.deepEqual(lacks('person', looksOf(said)[1].pictures), ['three', 'side', 'back']);
  const film = await createProject('Rain');
  const { pictures } = await roleInto(film.path, id);
  assert.deepEqual(pictures.map(({ path, shows, look }) => [path.split('/').at(-1), shows, look]), [['mia-front.png', 'front', '平常'], ['mia-side.png', 'side', '平常'], ['mia-raincoat-front.png', 'wet', 'Raincoat']]);
  /* another one first: the film still has the picture from before */
  assert.deepEqual(await filmsOf(id), [{ id: film.id, name: 'Rain' }]);
  await addPictures(id, [photo('d.png', 'the new one')], 'other', { view: 'front' });
  await changeRole(id, { files: ['other-4.png', 'other-2.png', 'other-3.png'] });
  assert.deepEqual(await filmsOf(id), [{ id: film.id, name: 'Rain', old: true }]);
  assert.deepEqual((await changeRole(id, { facts: { tall: '', owner: 'Ann' } })).facts, { owner: 'Ann' });
  await dropRole(id);
});

test('the views it lacks are drawn, another look from its own pictures, a face by its name, and a style is tried', async () => {
  /** @type {any[]} */
  const asked = [];
  const run = /** @type {any} */ (async (/** @type {string} */ root, /** @type {string} */ verb, /** @type {any} */ args) => {
    asked.push({ verb, ...args });
    if (verb === 'cutout') { copyFileSync(pictured('lifted.png', figure([1, 90, 40])), join(root, 'assets', 'image', `${args.out}.png`)); return ''; }
    writeFileSync(join(root, 'assets', 'image', `${args.out}.png`), `${args.prompt}`);
    return '';
  });
  const { id } = await keepRole({ name: 'Mia', kind: 'person', paths: [photo('a.png', 'one')], views: ['front'] });
  await settled(await drawMore(id, { run }));
  assert.deepEqual((await readRole(id))?.pictures.map((p) => p.view).sort(), ['back', 'front', 'side', 'three']);
  await assert.rejects(drawMore(id, { run }), /nothing is missing/);
  await changeRole(id, { looks: [{ id: 'a', name: '平常' }, { id: 'b', name: '雨衣' }] });
  asked.length = 0;
  await settled(await drawMore(id, { run, views: ['front'], look: 'b', words: '黄色长雨衣' }));
  assert.match(asked[0].prompt, /Only this is another now: 雨衣, 黄色长雨衣/);
  assert.equal(asked[0].ref.length, 3);
  await settled(await drawMore(id, { run, views: ['expression'], name: '惊讶' }));
  assert.match(asked[1].prompt, /this expression: 惊讶/);
  const role = await readRole(id);
  assert.deepEqual(role?.pictures.slice(-2).map(({ view, look, name }) => [view, look, name]), [['front', 'b', undefined], ['expression', 'a', '惊讶']]);
  const lifted = await cutPicture(id, 'face-1.png', { run });
  assert.equal(lifted.pictures[0].cut, 'face-1-cut.png');
  await dropRole(id);
  const style = await keepRole({ name: 'Clay', kind: 'object', subtype: 'style', paths: [photo('a.png'), photo('b.png')], views: ['light', 'texture'] });
  asked.length = 0;
  const [made] = await settled(await tryIt(style.id, '一只猫坐在窗边', { run }));
  assert.ok('url' in made);
  assert.match(asked[0].prompt, /一只猫坐在窗边[\s\S]*from picture 1 its light, from picture 2 its texture/);
  assert.equal((await readRole(style.id))?.pictures.length, 2, 'only tried: not kept yet');
  await changeRole(style.id, { facts: { light: '傍晚的侧光', avoid: '文字' } });
  await settled(await tryIt(style.id, '一条街', { run }));
  assert.match(asked[1].prompt, /Its light: 傍晚的侧光\. What it never has: 文字\./);
  await dropRole(style.id);
  /* with someone kept in it, in the look one is at */
  const mia = await keepRole({ name: 'Mia', kind: 'person', paths: [photo('a.png', 'one')], views: ['front'] });
  await settled(await tryIt(mia.id, 'Mia 在雨里跑', { run }));
  assert.match(asked[2].prompt, /Mia 在雨里跑[\s\S]*Mia in it is the same character/);
  assert.equal(asked[2].ref.length, 1);
  await dropRole(mia.id);
});

test('a line is said by the voice it has, and heard where it is answered; without one there is nobody to say it', async () => {
  const quiet = await keepRole({ name: 'Quiet', paths: [photo('quiet.png')] });
  await assert.rejects(sayWith(quiet.id, { words: 'Hello' }), { status: 409 });
  const host = await keepRole({ name: 'Host', paths: [photo('host.png')], voice: { key: 'voice:doubao/warm', name: 'Warm' } });
  await assert.rejects(sayWith(host.id, { words: '  ' }), { status: 400 });
  /** @type {any[]} */
  const asked = [];
  const url = await sayWith(host.id, { words: ' Welcome back. ', via: 'openfilm' }, { run: /** @type {any} */ (async (/** @type {string} */ dir, /** @type {string} */ task, /** @type {any} */ what, /** @type {any} */ how) => {
    asked.push({ task, ...what, ...how });
    mkdirSync(join(dir, 'assets', 'audio', 'vo'), { recursive: true });
    writeFileSync(join(dir, 'assets', 'audio', 'vo', 'said.mp3'), 'sound');
  }) });
  assert.deepEqual(asked, [{ task: 'tts', text: 'Welcome back.', voice: 'warm', out: 'said', via: 'openfilm' }]);
  const heard = await call('GET', url.split('/').slice(4));
  assert.equal(heard.type, 'audio/mpeg');
  assert.equal(String(heard.body), 'sound');
  await assert.rejects(sayWith(host.id, { words: 'Hi' }, { run: /** @type {any} */ (async () => { throw new Error('no line'); }) }), { status: 502 });
});

test('the examples of the app, sent whole, are kept as any other; what is no picture is not', async () => {
  const webp = `data:image/webp;base64,${Buffer.from('cafe').toString('base64')}`;
  const { status, body } = await call('POST', [], { name: 'Café', kind: 'place', images: [webp, webp], views: ['wide', 'detail'] });
  assert.equal(status, 200);
  assert.deepEqual(body.role.pictures.map((/** @type {any} */ one) => one.view), ['wide', 'detail']);
  assert.equal(filesOf(body.role.id).filter((file) => file.endsWith('.webp')).length, 2);
  assert.equal((await call('POST', [], { name: 'None', images: ['data:text/html;base64,PGI+'] }).catch((e) => e)).status, 400);
});

test('a ready-made one comes with what each picture shows, its looks and colors, and which it is', async () => {
  const [day, night] = ['day', 'night'].map((name) => `data:image/webp;base64,${Buffer.from(name).toString('base64')}`);
  const { body: { role } } = await call('POST', [], {
    name: 'Alley', kind: 'place', images: [day, night], says: [{ view: 'wide', look: 'l0' }, { view: 'wide', look: 'l1' }], looks: [{ id: 'l0', name: '白天' }, { id: 'l1', name: '夜晚' }],
    inks: ['#112233', 'red'], facts: { weather: '小雨', secret: 'no' }, of: 'ready:alley',
  });
  const kept = await readRole(role.id);
  assert.deepEqual([kept?.of, kept?.inks, kept?.facts, kept?.looks?.map(({ name }) => name)], ['ready:alley', ['#112233'], { weather: '小雨' }, ['白天', '夜晚']]);
  assert.deepEqual(looksOf(/** @type {any} */ (kept)).map((look) => look.pictures.map(({ shows }) => shows)), [['wide'], ['wide']]);
  assert.equal((await keepRole({ name: 'B', paths: [photo('b.png')], of: '../x y' })).of, undefined);
  await assert.rejects(keepRole({ name: 'C', items: ['community/media/none.webp'] }), { status: 502 });
});

test('copies of its pictures wait in the library to be shared; a real person and one\'s own voice never do', async () => {
  const library = join(base, 'saved');
  const { id } = await keepRole({ name: 'Lamp', kind: 'object', paths: [photo('lamp.png'), photo('lamp-2.jpg')] });
  const { body } = await call('POST', [id, 'share'], {});
  assert.deepEqual(body.pictures.map((/** @type {any} */ one) => one.path), [`saved/.sharing/${id}/01.png`, `saved/.sharing/${id}/02.jpg`]);
  assert.equal(readFileSync(join(library, '.sharing', id, '01.png'), 'utf8'), 'lamp.png');
  /* asked again with one fewer: what is there is what it has now */
  await changeRole(id, { files: (await readRole(id))?.pictures.slice(1).map((p) => p.file) });
  assert.deepEqual((await shareRole(id, library)).map((one) => one.path.split('/').at(-1)), ['01.jpg']);
  assert.deepEqual(readdirSync(join(library, '.sharing', id)), ['01.jpg']);
  await changeRole(id, { kind: 'person', voice: { key: 'my:abc', name: 'Me' } });
  await assert.rejects(shareRole(id, library), { status: 403, extra: { code: 'own-voice' } });
  await changeRole(id, { voice: null, real: true });
  await assert.rejects(shareRole(id, library), { status: 403, extra: { code: 'real' } });
});
