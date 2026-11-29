import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { startStudio } from '../../../packages/openfilm/studio/server/server.mjs';
import { filmHtml } from '../../../plugins/film/lib/film-doc.mjs';
import { pictureType } from '../../../packages/openfilm/studio/server/cover.mjs';

let studio, scratch;
before(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'of-cover-'));
  process.env.OPENFILM_HOME = join(scratch, 'home');
  process.env.OPENFILM_SHARED_HOME = join(scratch, 'shared');
  process.env.OPENFILM_LIBRARY = join(scratch, 'library');
  process.env.OPENFILM_TRASH_DIR = join(scratch, 'trash');
  mkdirSync(process.env.OPENFILM_TRASH_DIR);
  studio = await startStudio({ port: 0, openBrowser: () => {} });
});
after(() => studio.close());

/** a 1×1 PNG */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

const api = (path, { method = 'GET', body, raw } = {}) => fetch(`${studio.origin}${path}`, {
  method,
  headers: { 'x-studio-key': studio.key, ...(body ? { 'content-type': 'application/json' } : {}), ...(raw ? { 'content-type': 'application/octet-stream' } : {}) },
  body: raw ?? (body ? JSON.stringify(body) : undefined),
});
const make = async (name) => (await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, name) } })).json()).project;
const listed = async (id) => (await (await api('/api/projects')).json()).projects.find((p) => p.id === id);
const poster = async (id) => {
  const res = await api(`/api/projects/${id}/poster`);
  return { status: res.status, type: res.headers.get('content-type'), body: Buffer.from(await res.arrayBuffer()) };
};

test('a picture from this computer becomes the card, even of an empty film; taken off, the film\'s poster again', async () => {
  const project = await make('Uploaded');
  writeFileSync(join(project.path, 'film.html'), filmHtml({ tracks: [{ clips: [] }] }));
  assert.equal((await poster(project.id)).status, 404, 'an empty film has no poster');
  assert.equal((await listed(project.id)).cover, undefined);

  const set = await (await api(`/api/projects/${project.id}/cover`, { method: 'PUT', raw: PNG })).json();
  assert.equal(typeof set.cover, 'number');
  const shown = await poster(project.id);
  assert.equal(shown.status, 200);
  assert.equal(shown.type, 'image/png');
  assert.ok(shown.body.equals(PNG), 'the picture as it was given');
  assert.equal((await listed(project.id)).cover, set.cover, 'the list says when, for the card to ask again');
  assert.deepEqual(readdirSync(join(project.path, '.openfilm')).filter((n) => n.startsWith('cover')), ['cover.png'], 'one copy, in .openfilm');

  assert.deepEqual(await (await api(`/api/projects/${project.id}/cover`, { method: 'DELETE' })).json(), { cover: null });
  assert.equal((await poster(project.id)).status, 404, 'the film\'s own poster again');
  assert.equal((await listed(project.id)).cover, undefined);
});

test('only a picture is a cover: anything else is refused and the cover is kept', async () => {
  const project = await make('Refused');
  await api(`/api/projects/${project.id}/cover`, { method: 'PUT', raw: PNG });
  const res = await api(`/api/projects/${project.id}/cover`, { method: 'PUT', raw: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') });
  assert.equal(res.status, 415);
  assert.ok((await poster(project.id)).body.equals(PNG));
  assert.equal(pictureType(Buffer.from('GIF89a......')), 'gif');
  assert.equal(pictureType(Buffer.from('not a picture')), null);
});

test('a picture of the project becomes the cover; one outside it cannot', async () => {
  const project = await make('FromAssets');
  mkdirSync(join(project.path, 'assets'), { recursive: true });
  writeFileSync(join(project.path, 'assets', 'still.png'), PNG);
  const set = await api(`/api/projects/${project.id}/cover`, { method: 'POST', body: { path: 'assets/still.png' } });
  assert.equal(set.status, 200);
  assert.ok((await poster(project.id)).body.equals(PNG));
  writeFileSync(join(scratch, 'outside.png'), PNG);
  assert.notEqual((await api(`/api/projects/${project.id}/cover`, { method: 'POST', body: { path: '../outside.png' } })).status, 200);
  assert.equal((await api(`/api/projects/${project.id}/cover`, { method: 'POST', body: { path: 'assets/gone.png' } })).status, 404);
});

test('the film at a moment becomes the cover, a JPEG, in place of a picture set before', async () => {
  const project = await make('Moment');
  writeFileSync(join(project.path, 'p.html'), `<!doctype html><body style="margin:0"><div id="b" style="width:1920px;height:1080px"></div><script>
    window.film = { duration: 2, frame(t) { document.getElementById('b').style.background = t < 1 ? '#f00' : '#00f'; } };
  </script></body>`);
  writeFileSync(join(project.path, 'film.html'), filmHtml({ tracks: [{ clips: [{ src: 'p.html' }] }] }));
  await api(`/api/projects/${project.id}/cover`, { method: 'PUT', raw: PNG });
  const set = await api(`/api/plugins/film/projects/${project.id}/cover/frame`, { method: 'POST', body: { ms: 1500 } });
  assert.equal(set.status, 200);
  const shown = await poster(project.id);
  assert.equal(shown.type, 'image/jpeg');
  assert.equal(pictureType(shown.body), 'jpg');
  assert.ok(existsSync(join(project.path, '.openfilm', 'cover.jpg')));
  assert.ok(!existsSync(join(project.path, '.openfilm', 'cover.png')), 'the picture before is gone');
  assert.equal((await api(`/api/plugins/film/projects/${project.id}/cover/frame`, { method: 'POST', body: { ms: -1 } })).status, 400);
});

test('only the main cover confirmed in the editor is available as a designed project poster', async () => {
  const project = await make('Designed');
  const covers = `/api/plugins/film/projects/${project.id}/covers`;
  await api(`/api/projects/${project.id}/cover`, { method: 'PUT', raw: PNG });
  const makeDesign = async (name, color) => {
    const res = await api(covers, { method: 'POST', body: { name, color, stage: { w: 480, h: 320 } } });
    assert.equal(res.status, 200);
    return (await res.json()).folder;
  };
  const blue = await makeDesign('blue', '#0000ff');
  const red = await makeDesign('red', '#ff0000');
  const designedPoster = () => api(`/api/projects/${project.id}/poster?design=1`);
  assert.equal((await listed(project.id)).coverVersion, undefined, 'drafts are not used as project covers');
  assert.equal((await designedPoster()).status, 404, 'the standalone image does not fill the designed cover');
  assert.equal((await api(`${covers}/main`, { method: 'POST', body: { folder: blue } })).status, 200);
  const before = await listed(project.id);
  const first = await poster(project.id);
  assert.equal(first.type, 'image/jpeg');
  assert.equal(typeof before.coverVersion, 'string');

  assert.equal((await api(`${covers}/main`, { method: 'POST', body: { folder: red } })).status, 200);
  assert.notEqual((await listed(project.id)).coverVersion, before.coverVersion);
  const second = await poster(project.id);
  assert.equal(second.type, 'image/jpeg');
  assert.ok(!second.body.equals(first.body), 'the new main cover replaces the previous image');

  for (const folder of [red, blue]) {
    assert.equal((await api(`${covers}/discard`, { method: 'POST', body: { folder } })).status, 200);
  }
  assert.equal((await listed(project.id)).coverVersion, undefined);
  assert.equal((await designedPoster()).status, 404, 'the project card has no cover when the main design is removed');
  assert.ok((await poster(project.id)).body.equals(PNG), 'the generic poster API still serves the legacy picture');
});

test('the project bin draws the confirmed cover after deletion, and preserves older file entries when emptied', async () => {
  const project = await make('RecycledCover');
  const covers = `/api/plugins/film/projects/${project.id}/covers`;
  const made = await api(covers, { method: 'POST', body: { name: 'Main', color: '#e87041', stage: { w: 480, h: 320 } } });
  assert.equal(made.status, 200);
  const { folder } = await made.json();
  assert.equal((await api(`${covers}/main`, { method: 'POST', body: { folder } })).status, 200);
  const { coverVersion } = await listed(project.id);
  assert.ok(coverVersion);

  const oldId = randomUUID();
  const oldDir = join(process.env.OPENFILM_SHARED_HOME, 'recycle', oldId);
  const oldFile = join(oldDir, 'old.txt');
  const oldFrom = join(scratch, 'old.txt');
  mkdirSync(oldDir, { recursive: true });
  writeFileSync(oldFile, 'an earlier file');
  writeFileSync(join(oldDir, 'item.json'), JSON.stringify({ from: oldFrom, at: new Date().toISOString(), kind: 'file' }));

  const removeProject = async () => {
    const trash = process.env.OPENFILM_TRASH_DIR;
    delete process.env.OPENFILM_TRASH_DIR;
    try {
      assert.equal((await api(`/api/projects/${project.id}`, { method: 'DELETE' })).status, 200);
    } finally {
      process.env.OPENFILM_TRASH_DIR = trash;
    }
  };
  const readBin = async () => (await (await api('/api/recycle')).json()).items;
  await removeProject();
  const entries = await readBin();
  assert.equal(entries.length, 1);
  const [entry] = entries;
  assert.equal(entry.projectId, project.id);
  assert.equal(entry.kind, 'project');
  assert.equal(entry.coverVersion, coverVersion);
  assert.equal(entry.path, undefined);
  assert.equal((await api(`/api/recycle/${oldId}/poster`)).status, 404);

  const binPoster = `/api/recycle/${entry.id}/poster`;
  let picture = await api(binPoster);
  for (let attempt = 0; picture.status === 503 && attempt < 10; attempt += 1) {
    await picture.body?.cancel();
    await wait(300);
    picture = await api(binPoster);
  }
  assert.equal(picture.status, 200);
  assert.equal(pictureType(Buffer.from(await picture.arrayBuffer())), 'jpg');

  assert.equal((await api('/api/recycle/restore', { method: 'POST', body: { ids: [entry.id] } })).status, 200);
  assert.ok(existsSync(join(project.path, folder, 'film.html')));
  assert.equal((await listed(project.id)).coverVersion, coverVersion);
  assert.deepEqual(await readBin(), []);
  assert.equal((await api(binPoster)).status, 404);

  await removeProject();
  assert.equal((await readBin()).length, 1);
  assert.equal((await api('/api/recycle/empty', { method: 'POST', body: {} })).status, 200);
  assert.deepEqual(await readBin(), []);
  assert.equal(readFileSync(oldFile, 'utf8'), 'an earlier file');
  assert.equal((await api('/api/recycle/restore', { method: 'POST', body: { ids: [oldId] } })).status, 200);
  assert.equal(readFileSync(oldFrom, 'utf8'), 'an earlier file');
});
