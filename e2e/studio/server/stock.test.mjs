// Free footage (studio/server/stock.mjs), in Studio with OpenFilm's own plugins: a collection that takes no key is
// looked at with nothing connected first, its code run in the plugin host; one thing of it is got into the person's
// library or straight into a project, and whose it is goes with it wherever it goes.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'of-stock-')));
for (const [name, dir] of Object.entries({ HOME: 'home', SHARED_HOME: 'shared', LIBRARY: 'projects', SAVED: 'saved' })) process.env[`OPENFILM_${name}`] = join(scratch, dir);
process.env.OPENFILM_NO_UPDATE_CHECK = '1';
mkdirSync(join(scratch, 'saved'), { recursive: true });

/* NASA's library: two pictures, one of them somebody else's; its files */
const seen = [];
let base = '';
const jpeg = (w, h) => Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
const item = (nasa_id, data) => ({ data: [{ nasa_id, center: 'GSFC', ...data }],
  links: [['small', 640], ['large', 1920]].map(([name, width]) => ({ href: `${base}/files/${nasa_id}~${name}.jpg`, width, height: Math.round(width * 0.6) })) });
const nasa = createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  seen.push(url);
  if (url.pathname === '/search') {
    const all = [item('nebula-1', { title: 'The Orion Nebula: stars, dust' }), item('theirs', { title: 'Not free', description: 'Copyright 2020 Somebody' })];
    const id = url.searchParams.get('nasa_id');
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ collection: { items: id ? all.filter((i) => i.data[0].nasa_id === id) : all, links: id ? [] : [{ rel: 'next' }] } }));
  } else { res.writeHead(200, { 'content-type': 'image/jpeg' }); res.end(req.method === 'HEAD' ? undefined : jpeg(1920, 1152)); }
});
await new Promise((done) => nasa.listen(0, '127.0.0.1', done));
base = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (nasa.address()).port}`;
process.env.OPENFILM_NASA_URL = base;
after(() => { nasa.close(); rmSync(scratch, { recursive: true, force: true }); });

const { startStudio } = await import('../../../packages/openfilm/studio/server/server.mjs');

test('free footage: looked at with nothing connected, one got into the library or a film, its author with it', { timeout: 90_000 }, async (t) => {
  const studio = await startStudio({ port: 0, openBrowser: () => {} });
  t.after(() => studio.close());
  const api = async (path, body, method = body ? 'POST' : 'GET') => {
    const res = await fetch(`${studio.origin}/api/${path}`, { method, headers: { 'x-studio-key': studio.key, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, ...await res.json() };
  };
  const { services } = await api('library/stock');
  assert.deepEqual(services.map((s) => [s.id, s.ready]), [['pexels', false], ['pixabay', false], ['wikimedia-commons', true], ['nasa', true], ['internet-archive', true]]);

  const { finds, more } = await api('library/stock/nasa?kind=image&q=nebula&lang=en');
  assert.equal(more, true);
  assert.deepEqual(finds.map((f) => [f.pick, f.title, f.thumb, f.w, f.h]), [['nebula-1', 'The Orion Nebula: stars, dust', `${base}/files/nebula-1~small.jpg`, 1920, 1152]], 'what is somebody else\'s is left out');
  assert.equal(seen.filter((u) => u.pathname.startsWith('/files/')).length, 0, 'nothing is downloaded by looking');
  const asked = seen.length;
  await api('library/stock/nasa?kind=image&q=Nebula&lang=en');
  assert.equal(seen.length, asked, 'the same look again is answered from memory');
  assert.equal((await api('library/stock/pexels?kind=image&q=sea')).status, 404, 'one with no key is not asked');

  /* into the library, named by its title in a folder of its own */
  const got = await api('library/stock/nasa', { kind: 'image', pick: 'nebula-1', q: 'nebula', name: finds[0].title, folder: 'saved/Free footage' });
  assert.equal(got.path, 'saved/Free footage/The Orion Nebula stars dust.jpg');
  assert.ok(existsSync(join(scratch, 'saved', 'Free footage', 'The Orion Nebula stars dust.jpg')));
  const wall = await api('saved/wall');
  assert.deepEqual(wall.catalog.items[got.path].from, { credit: 'NASA/GSFC', license: 'https://www.nasa.gov/nasa-brand-center/images-and-media/', page: 'https://images.nasa.gov/details/nebula-1', by: 'NASA' });

  /* from there into a film: its line is in the film's CREDITS.md */
  const { project: film } = await api('projects', { name: 'Space' });
  const taken = await api(`projects/${film.id}/saved/take`, { path: got.path });
  const credits = readFileSync(join(film.path, 'CREDITS.md'), 'utf8');
  assert.match(credits, /NASA\/GSFC\. https:\/\/images\.nasa\.gov\/details\/nebula-1/);
  assert.ok(credits.includes(taken.path), credits);

  /* and straight into a film, as an agent's find lands */
  const { project: other } = await api('projects', { name: 'Stars' });
  const put = await api(`library/stock/nasa?project=${other.id}`, { kind: 'image', pick: 'nebula-1', q: 'nebula', name: finds[0].title });
  assert.equal(put.path, 'assets/image/The-Orion-Nebula-stars-dust.jpg');
  assert.ok(existsSync(join(other.path, put.path)));
  assert.match(readFileSync(join(other.path, 'CREDITS.md'), 'utf8'), /NASA\/GSFC/);
});
