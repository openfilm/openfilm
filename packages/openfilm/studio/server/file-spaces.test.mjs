import assert from 'node:assert/strict';
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const scratch = await realpath(await mkdtemp(join(tmpdir(), 'of-spaces-')));
for (const key of ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'TRASH_DIR', 'PLUGINS']) {
  const path = join(scratch, key);
  process.env[`OPENFILM_${key}`] = path;
  await mkdir(path);
}
process.env.OPENFILM_NO_UPDATE_CHECK = '1';
const root = process.env.OPENFILM_SAVED;
const { startStudio } = await import('./server.mjs');
const { defaultPlace, writeShelf } = await import('./library-places.mjs');
const { fileSpaces, editFileSpaces } = await import('./file-spaces.mjs');
const studio = await startStudio({ port: 0, openBrowser: () => {} });
test.after(async () => {
  await studio.close();
  await rm(scratch, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
});

async function api(path, body, method = body ? 'POST' : 'GET', status = 200) {
  const response = await fetch(studio.origin + '/api/saved/' + path, {
    method, headers: { 'x-studio-key': studio.key, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result = await response.json();
  assert.equal(response.status, status, JSON.stringify(result));
  return result;
}
const create = async name => (await api('spaces', { action: 'create', name })).spaces.at(-1);
const select = id => api('spaces', { action: 'switch', id });

test('spaces keep existing files and save paths intact, including after a display rename', async () => {
  const original = { id: 'default', name: '', dir: '', location: root };
  await mkdir(join(root, 'test'));
  await writeFile(join(root, 'test', 'notes.txt'), 'original');
  await writeFile(join(root, 'loose.txt'), 'loose');
  assert.deepEqual(await api('spaces'), { active: 'default', spaces: [original] });
  const space = await create(' test ');
  assert.equal(space.name, 'test');
  assert.equal(space.location, join(root, space.dir));
  assert.ok((await lstat(space.location)).isDirectory());
  assert.equal(await readFile(join(root, 'loose.txt'), 'utf8'), 'loose');
  assert.deepEqual(await api('spaces'), { active: space.id, spaces: [original, space] });
  const into = 'saved/' + space.dir;
  assert.equal(await defaultPlace(), into);
  const { path } = await api('files?path=' + encodeURIComponent(into + '/notes.txt'), 'second', 'PUT');
  assert.equal(path, into + '/notes.txt');
  await api('spaces', { action: 'rename', id: space.id, name: '新空间' });
  assert.deepEqual((await api('spaces')).spaces[1], { ...space, name: '新空间' });
  assert.equal(await readFile(join(space.location, 'notes.txt'), 'utf8'), '"second"');
  assert.equal(await readFile(join(root, 'test', 'notes.txt'), 'utf8'), 'original');
  await select('default');
  const places = await api('places?name=Library');
  assert.deepEqual(places.shelf, ['saved/Library']);
  writeShelf([into, into + '/ignored', 'saved/test']);
  assert.equal(await defaultPlace(), 'saved/test');
  assert.equal((await select(space.id)).active, space.id);
  assert.equal(await defaultPlace(), into);
});

test('a space accepts folders, linked directories and smart folders scoped to its root', async () => {
  const space = await create('拍摄');
  const into = 'saved/' + space.dir;
  const source = join(scratch, 'On location');
  await mkdir(source);
  await writeFile(join(source, 'shot.txt'), 'day one');
  const linked = into + '/On location';
  assert.deepEqual((await api('files/bring', { into, paths: [source], mode: 'link' })).landed, [linked]);
  await api('folders', { path: into + '/Day 1' });
  const smart = [{ id: 'one', name: 'Day', conditions: [], words: 'shot', within: into }];
  await api('shelf', { smart }, 'PUT');
  await select('default');
  await select(space.id);
  assert.deepEqual((await api('places')).smart, smart);
  const wall = await api('wall');
  assert.ok(wall.dirs.includes(into + '/Day 1'));
  assert.ok(wall.dirs.includes(linked));
  assert.equal(wall.links[linked].to, source);
  const files = await api('files?view=all&at=' + encodeURIComponent(linked));
  assert.deepEqual(files.files.map(file => file.path), [linked + '/shot.txt']);
});

test('invalid, conflicting or concurrent edits cannot replace an existing space', async () => {
  const before = await api('spaces');
  for (const name of [' ', '../Other', '.hidden', 'one\\two', 'a'.repeat(81)]) {
    await api('spaces', { action: 'create', name }, 'POST', 400);
  }
  await api('spaces', { action: 'switch', id: '../here' }, 'POST', 404);
  await api('spaces', { action: 'delete', id: 'default' }, 'POST', 400);
  assert.deepEqual(await api('spaces'), before);
  const [a, b] = await Promise.all([create('One'), create('Two')]);
  await api('spaces', { action: 'create', name: 'ONE' }, 'POST', 409);
  await api('spaces', { action: 'rename', id: a.id, name: 'two' }, 'POST', 409);
  const spaces = (await api('spaces')).spaces;
  assert.ok(spaces.some(space => space.id === a.id));
  assert.ok(spaces.some(space => space.id === b.id));
  const from = 'saved/' + a.dir;
  await api('files', { from, to: 'saved/moved' }, 'PATCH', 403);
  await api('bin', { paths: [from] }, 'POST', 403);
  await api('files?path=' + encodeURIComponent(from), undefined, 'DELETE', 403);
  assert.ok((await lstat(a.location)).isDirectory());
  await rename(a.location, a.location + '.moved');
  await api('spaces', { action: 'switch', id: a.id }, 'POST', 404);
  assert.deepEqual((await api('spaces')).spaces, spaces);
});

test('a relocated Saved folder keeps its active space and recalculates all paths', async () => {
  const old = join(scratch, 'original');
  const moved = join(scratch, 'relocated');
  await mkdir(old);
  const { active, spaces } = await editFileSpaces(old, { action: 'create', name: 'Work' });
  await rename(old, moved);
  const after = await fileSpaces(moved);
  assert.equal(after.active, active);
  assert.deepEqual(after.spaces, spaces.map(space => ({ ...space, location: join(moved, space.dir) })));
  const manifest = join(moved, '.openfilm-spaces.json');
  await writeFile(manifest, 'unreadable');
  await assert.rejects(editFileSpaces(moved, { action: 'create', name: 'Archive' }), { status: 409 });
  assert.equal(await readFile(manifest, 'utf8'), 'unreadable');
});
