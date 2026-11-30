/** Another project's media, seen from one open (the drawer's Other projects, the Library's Projects): listed with
    where it is served, a file copied in on Add, and nothing outside its media given out. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startStudio } from '../../../packages/openfilm/studio/server/server.mjs';
import { filmHtml } from '../../../plugins/film/lib/film-doc.mjs';

let studio, scratch;
before(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'of-from-project-'));
  process.env.OPENFILM_HOME = join(scratch, 'home');
  process.env.OPENFILM_LIBRARY = join(scratch, 'library');
  process.env.OPENFILM_TRASH_DIR = join(scratch, 'trash');
  mkdirSync(process.env.OPENFILM_TRASH_DIR);
  studio = await startStudio({ port: 0, openBrowser: () => {} });
});
after(() => studio.close());

const api = (path, { method = 'GET', body } = {}) => fetch(`${studio.origin}${path}`, {
  method, headers: { 'x-studio-key': studio.key, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined,
});
const make = async (name) => {
  const { project } = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, name) } })).json();
  writeFileSync(join(project.path, 'film.html'), filmHtml({ tracks: [{ clips: [] }] }));
  return project;
};

test('another project\'s media is listed with its folder, and a file of it is copied into this one\'s assets', async () => {
  const from = await make('Last week');
  const here = await make('This week');
  mkdirSync(join(from.path, 'assets', 'shots'), { recursive: true });
  writeFileSync(join(from.path, 'assets', 'shots', 'sky.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  const listed = await (await api(`/api/projects/${from.id}/files?folder=1`)).json();
  assert.ok(listed.files.some((f) => f.path === 'assets/shots/sky.svg'));
  assert.match(listed.folder, /^http:\/\/localhost:\d+\/p\//, 'where its files are served');

  const res = await api(`/api/projects/${here.id}/files/from-project`, { method: 'POST', body: { project: from.id, path: 'assets/shots/sky.svg' } });
  assert.equal(res.status, 200);
  const { path } = await res.json();
  assert.match(path, /^assets\/sky\.svg$/);
  assert.equal(readFileSync(join(here.path, path), 'utf8'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  assert.ok(existsSync(join(from.path, 'assets', 'shots', 'sky.svg')), 'the other project keeps its own');
});

test('nothing but a file of another project\'s media is given: not its film, not outside it, not this project\'s own', async () => {
  const from = await make('Elsewhere');
  const here = await make('Here');
  const take = (body) => api(`/api/projects/${here.id}/files/from-project`, { method: 'POST', body });
  assert.equal((await take({ project: from.id, path: 'film.html' })).status, 400);
  assert.equal((await take({ project: from.id, path: 'assets/../film.html' })).status, 400);
  assert.equal((await take({ project: from.id, path: 'assets/none.png' })).status, 404);
  assert.equal((await take({ project: here.id, path: 'assets/x.png' })).status, 404, 'not from itself');
  assert.equal((await take({ project: 'nope', path: 'assets/x.png' })).status, 404);
});
