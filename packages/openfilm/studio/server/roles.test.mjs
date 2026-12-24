/* The person's roles (roles.mjs): kept from files of this computer or one drawn for them, changed with a way back, put
   in a film once, and the same ones the canvas keeps. No service is asked: a drawing is made by a stand-in. */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

const base = realpathSync(mkdtempSync(join(tmpdir(), 'of-roles-')));
process.env.OPENFILM_HOME = join(base, 'home');
delete process.env.OPENFILM_SHARED_HOME;
process.env.OPENFILM_LIBRARY = join(base, 'projects');
process.env.OPENFILM_TRASH_DIR = join(base, 'trash');
after(() => rmSync(base, { recursive: true, force: true }));

const { addPictures, bringBack, changeRole, drawMore, drawRole, dropRole, filmsOf, keepRole, listRoles, readRole, roleInto, rolesDir, rolesRoute } = await import('./roles.mjs');
const { createProject } = await import('./projects.mjs');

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
  assert.ok(asked.every((one) => one.verb === 'image' && one.ratio === '3:4' && one.prompt.includes('短发，黄色雨衣')));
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
