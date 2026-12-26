// A project made with the person's files and a template of the library in it (begin.mjs): what the plugins are told, and
// that nothing is left behind of one that did not begin. Run with a library and a plugin made here: what a template is a
// film of is a plugin's to say, so this one writes down what it was told.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'of-begin-')));
const places = { HOME: 'home', SHARED_HOME: 'shared', LIBRARY: 'projects', SKILLS: 'skills', TRASH_DIR: 'trash', PLUGINS: 'plugins', BUILT_IN_LIBRARY: 'things' };
for (const [name, folder] of Object.entries(places)) {
  process.env[`OPENFILM_${name}`] = join(scratch, folder);
  mkdirSync(join(scratch, folder), { recursive: true });
}
process.env.OPENFILM_NO_UPDATE_CHECK = '1';

const put = (/** @type {string} */ path, /** @type {string} */ text) => {
  mkdirSync(join(scratch, path, '..'), { recursive: true });
  writeFileSync(join(scratch, path), text);
  return join(scratch, path);
};
/* a template with music of its own, another page beside it that is no template, and two songs */
put('things/index.json', JSON.stringify({ version: 1, groups: {}, items: [
  { id: 'templates/trip', cid: 'template/trip', cat: 'template', kind: 'group', slots: 2, music: 'songs/own.mp3', name: { en: 'Trip' } },
  { id: 'pages/title', cid: 'page/title', cat: 'text', kind: 'page', name: { en: 'Title' } },
  { id: 'songs/own.mp3', cid: 'music/own', cat: 'music', kind: 'audio', name: { en: 'Own' } },
  { id: 'songs/other.mp3', cid: 'music/other', cat: 'music', kind: 'audio', name: { en: 'Other' } },
] }));
put('things/templates/trip/saved.json', JSON.stringify({ version: 2, kind: 'group', keyframes: { rise: 'from { opacity: 0 }' }, clips: [
  { track: 0, at: 0, clip: { src: 'slot.html', time: [0, 3] } }, { track: 1, at: 0, clip: { src: 'title.html', time: [0, 3] } },
] }));
put('things/templates/trip/files/slot.html', '<p>Picture</p>');
put('things/templates/trip/files/title.html', '<p>Title</p>');
put('things/songs/own.mp3', 'own song');
put('things/songs/other.mp3', 'other song');
const beach = put('mine/beach.jpg', 'a beach'), boat = put('mine/boat.jpg', 'a boat');

/* a library, as the film's is (Studio's own server code), on while a plugin on needs it */
const manifest = (/** @type {string} */ name, /** @type {Record<string, unknown>} */ ours) => put(`plugins/${name}/plugin.json`,
  JSON.stringify({ $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json', name, extensions: { 'dev.openfilm': { title: { en: name }, ...ours } } }));
manifest('maker', { library: true });
manifest('editor', { requires: ['maker'], on: true });
put('plugins/maker/server.mjs', `
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
export default () => ({});
export function created(root, asked) {
  appendFileSync(join(root, 'told.jsonl'), JSON.stringify(asked) + '\\n');
  return asked.begun ? { made: ['made of ' + asked.begun.files.length + ' files'] } : undefined;
}
`);

const { startStudio } = await import('./server.mjs');

/** @type {Awaited<ReturnType<typeof startStudio>>} */
let studio;
before(async () => { studio = await startStudio({ port: 0, openBrowser: () => {} }); });
after(async () => { await studio.close(); rmSync(scratch, { recursive: true, force: true }); });

const post = async (/** @type {string} */ path, /** @type {unknown} */ body) => {
  const res = await fetch(`${studio.origin}/api/${path}`, { method: 'POST', headers: { 'x-studio-key': studio.key, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, json: await res.json().catch(() => null) };
};
const told = (/** @type {string} */ root) => readFileSync(join(root, 'told.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
const projects = () => readdirSync(join(scratch, 'projects'));

test('a project begins with the person\'s files in it and the template taken in with its music, and the plugins hear of both', async () => {
  const { status, json } = await post('projects', { name: 'Our trip', files: [beach, boat], begin: { template: 'template/trip', shape: 'tall' } });
  assert.equal(status, 200, JSON.stringify(json));
  assert.deepEqual(json.files, ['assets/beach.jpg', 'assets/boat.jpg'], 'where each landed, in the order given');
  assert.deepEqual(json.made, ['made of 2 files'], 'what the plugin that made its film says of it, for the agent');
  const root = json.project.path;
  assert.equal(readFileSync(join(root, 'assets/beach.jpg'), 'utf8'), 'a beach');
  const [{ begun }, ...more] = told(root);
  assert.equal(more.length, 0);
  assert.deepEqual(begun.files, ['assets/beach.jpg', 'assets/boat.jpg']);
  assert.deepEqual(begun.clips.map((/** @type {any} */ c) => [c.track, c.at, c.clip.src]), [[0, 0, 'saved/openfilm/templates-trip/slot.html'], [1, 0, 'saved/openfilm/templates-trip/title.html']]);
  for (const { clip } of begun.clips) assert.ok(existsSync(join(root, clip.src)), clip.src);
  assert.deepEqual(begun.keyframes, { rise: 'from { opacity: 0 }' });
  assert.equal(readFileSync(join(root, begun.music), 'utf8'), 'own song');
  assert.equal(begun.shape, 'tall', 'and the shape asked for');
});

test('music named for it plays in place of the template\'s own; one the library does not have is left out', async () => {
  const other = await post('projects', { name: 'Other song', begin: { template: 'template/trip', music: 'music/other' } });
  assert.equal(readFileSync(join(other.json.project.path, told(other.json.project.path)[0].begun.music), 'utf8'), 'other song');
  const none = await post('projects', { name: 'No song', begin: { template: 'template/trip', music: 'music/nowhere', shape: 'round' } });
  assert.equal(none.status, 200);
  assert.equal(told(none.json.project.path)[0].begun.music, null);
  assert.equal(told(none.json.project.path)[0].begun.shape, null, 'no such shape');
});

test('a picture with no path on this computer is sent up once there is a project, and the template waits for it', async () => {
  const { json } = await post('projects', { name: 'Pasted', files: [beach], begin: { template: 'template/trip', later: true } });
  const { id, path: root } = json.project;
  assert.deepEqual(told(root).map((asked) => asked.begun), [undefined], 'nothing made of it yet');
  const sent = await fetch(`${studio.origin}/api/projects/${id}/files?path=${encodeURIComponent('assets/pasted.png')}`, { method: 'PUT', headers: { 'x-studio-key': studio.key }, body: 'a picture pasted' });
  assert.equal(sent.status, 200);
  const { path } = await sent.json();
  /* as the person put them, the pasted one first; what is not in the project is no file of it */
  const done = await post(`projects/${id}/begin`, { begin: { template: 'template/trip' }, files: [path, 'assets/beach.jpg', 'assets/never.png'] });
  assert.equal(done.status, 200, JSON.stringify(done.json));
  assert.deepEqual(told(root)[1].begun.files, [path, 'assets/beach.jpg']);
  assert.deepEqual(done.json, { made: ['made of 2 files'] });
});

test('what could stop it is said before there is a project', async () => {
  const before = projects();
  const refused = async (/** @type {unknown} */ body) => { const { status, json } = await post('projects', body); return [status, json.code]; };
  assert.deepEqual(await refused({ name: 'Gone', files: [join(scratch, 'mine/gone.jpg')] }), [400, 'file-gone']);
  assert.deepEqual(await refused({ name: 'Near', files: ['mine/beach.jpg'] }), [400, 'file-gone'], 'a path from nowhere in particular');
  assert.deepEqual(await refused({ name: 'Many', files: Array.from({ length: 61 }, () => beach) }), [400, 'too-many-files']);
  assert.deepEqual(await refused({ name: 'Unknown', begin: { template: 'template/unknown' } }), [503, 'template-unavailable']);
  assert.deepEqual(await refused({ name: 'A page', begin: { template: 'page/title' } }), [400, 'not-a-template']);
  assert.deepEqual(projects(), before, 'nothing left behind');
});

test('a project asked for with nothing is an empty one', async () => {
  const { json } = await post('projects', { name: 'Empty' });
  assert.equal('files' in json || 'made' in json, false);
  assert.equal(existsSync(join(json.project.path, 'assets')) && readdirSync(join(json.project.path, 'assets')).length > 0, false);
  assert.deepEqual(told(json.project.path), [{ name: 'Empty' }]);
});

test('a home message can mix uploads and links to files and folders, in the order chosen', async () => {
  const copy = put('mixed/note.txt', 'copy');
  const link = put('mixed/keep.txt', 'link');
  const uploadFolder = join(scratch, 'mixed/documents');
  const linkFolder = join(scratch, 'mixed/sources');
  put('mixed/documents/readme.md', 'copy');
  put('mixed/sources/audio.mp3', 'link');
  const { status, json } = await post('projects', {
    name: 'Mixed', files: [copy, link, linkFolder, uploadFolder], fileModes: ['copy', 'link', 'link', 'copy'],
  });
  assert.equal(status, 200, JSON.stringify(json));
  assert.deepEqual(json.files, ['assets/note.txt', 'assets/keep.txt', 'assets/sources', 'assets/documents']);
  const assets = join(json.project.path, 'assets');
  writeFileSync(copy, 'changed');
  writeFileSync(join(uploadFolder, 'readme.md'), 'changed');
  assert.equal(readFileSync(join(assets, 'note.txt'), 'utf8'), 'copy');
  assert.equal(readFileSync(join(assets, 'documents/readme.md'), 'utf8'), 'copy');
  const result = await fetch(`${studio.origin}/api/projects/${json.project.id}/files`, { headers: { 'x-studio-key': studio.key } });
  const { links } = await result.json();
  assert.equal(links['assets/keep.txt'].to, link);
  assert.equal(links['assets/sources'].to, linkFolder);
});
