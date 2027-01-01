import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsPromises from 'node:fs/promises';
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startStudio } from '../../../packages/openfilm/studio/server/server.mjs';

async function fixture(run, { followProjects = false } = {}) {
  const scratch = await mkdtemp(join(tmpdir(), 'of-assets-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'TRASH_DIR'];
  const before = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  if (followProjects) delete process.env.OPENFILM_SAVED;
  const saved = process.env.OPENFILM_SAVED || join(scratch, 'Saved');
  let studio;
  try {
    await mkdir(saved, { recursive: true });
    await mkdir(process.env.OPENFILM_TRASH_DIR, { recursive: true });
    await writeFile(
      join(saved, 'logo.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40" fill="teal"/></svg>',
    );
    studio = await startStudio({ port: 0, openBrowser: () => {} });
    const call = async (path, method = 'GET', body, expected = 200) => {
      const response = await fetch(`${studio.origin}/api/${path}`, {
        method,
        headers: { 'x-studio-key': studio.key, ...(body ? { 'content-type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const value = await response.json();
      assert.equal(response.status, expected, `${method} ${path}: ${JSON.stringify(value)}`);
      return value;
    };
    await run({ call, scratch, saved, studio });
  } finally {
    await studio?.close();
    for (const [key, value] of before) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

test('an existing custom projects folder can bring along the old asset library without losing favorites or references', async (t) =>
  fixture(async ({ call, scratch, saved }) => {
    const otherDisk = process.env.OPENFILM_TEST_OTHER_DISK;
    const destination = otherDisk ? await mkdtemp(join(otherDisk, 'of-assets-target-')) : scratch;
    if (otherDisk) {
      t.after(() => rm(destination, { recursive: true, force: true }));
      assert.notEqual((await lstat(scratch)).dev, (await lstat(destination)).dev);
    }
    const projects = join(destination, 'Other drive');
    const target = join(projects, 'Saved');
    await mkdir(process.env.OPENFILM_SHARED_HOME);
    await writeFile(join(process.env.OPENFILM_SHARED_HOME, 'prefs.json'), JSON.stringify({ projectsFolder: projects }));
    const where = (await call('locations')).saved;
    assert.deepEqual({ path: where.path, target: where.target, followsProjects: where.followsProjects, chosen: where.chosen }, { path: saved, target, followsProjects: true, chosen: false });
    const { project } = await call('projects', 'POST', { name: 'Existing' });
    const { taken } = await call(`projects/${project.id}/library/add`, 'POST', { path: 'saved/logo.svg', mode: 'link' });
    const { project: offline } = await call('open', 'POST', { path: join(scratch, 'Linked project'), fallback: 0 });
    const { taken: offlineAsset } = await call(`projects/${offline.id}/library/add`, 'POST', { path: 'saved/logo.svg', mode: 'link' });
    await rename(offline.path, `${offline.path}-offline`);
    const { ids } = await call('saved/star', 'PUT', { path: 'saved/logo.svg', on: true });
    await call('saved/folders', 'POST', { path: 'saved/Clips' });
    await call('saved/shelf', 'PUT', { shelf: ['saved/Clips'] });
    const external = join(scratch, 'External');
    await mkdir(external);
    await writeFile(join(external, 'source.svg'), '<svg/>');
    await call('saved/files/bring', 'POST', { into: 'saved', paths: [external], mode: 'link' });
    await rename(external, `${external}-offline`);

    const temporary = ['000000000000', '000000000001', 'abcdef123456'].map(id => `.openfilm-library.json.${id}.tmp`);
    for (const name of temporary) await writeFile(join(saved, name), 'temporary');
    const moved = await call('locations/saved', 'PUT');
    assert.equal(moved.locations.saved.path, target);
    assert.deepEqual(moved.savedMove, { from: saved, recycled: true });
    for (const name of temporary) await assert.rejects(lstat(join(target, name)), { code: 'ENOENT' });
    await assert.rejects(lstat(saved), { code: 'ENOENT' });
    assert.equal((await lstat(join(target, 'External'))).isSymbolicLink(), true);
    assert.deepEqual((await call('saved/places')).shelf, ['saved/Clips']);
    assert.deepEqual((await call('saved/star')).paths, ['saved/logo.svg']);
    assert.ok((await call('library/favorites')).ids.includes(ids[0]));
    assert.deepEqual(await call(`projects/${project.id}/saved/take`, 'POST', { path: 'saved/logo.svg' }), taken);
    assert.equal((await call('saved/usage?path=saved%2Flogo.svg')).projects[0].present, true);
    await rename(`${offline.path}-offline`, offline.path);
    await call(`projects/${offline.id}`);
    assert.deepEqual(await call(`projects/${offline.id}/saved/take`, 'POST', { path: 'saved/logo.svg' }), offlineAsset);
    await rename(`${external}-offline`, external);
    assert.equal(await readFile(join(target, 'External', 'source.svg'), 'utf8'), '<svg/>');
    assert.equal((await call('locations/saved', 'PUT')).savedMove, null);
  }, { followProjects: true }));

test('changing projects storage moves the library even when projects stay, and a failed copy leaves the original active', async (t) =>
  fixture(async ({ call, scratch, saved }) => {
    const { project } = await call('projects', 'POST', { name: 'Stays' });
    const projects = join(scratch, 'Other drive');
    const target = join(projects, 'Saved');
    const existing = join(target, 'existing.svg');
    await mkdir(target, { recursive: true });
    await writeFile(existing, '<svg/>');
    await call('locations/projects', 'PUT', { path: projects, move: false }, 409);
    assert.equal((await call('locations')).saved.path, saved);
    assert.equal((await call('locations')).projects.path, process.env.OPENFILM_LIBRARY);
    assert.equal(await readFile(existing, 'utf8'), '<svg/>');
    await rm(existing);

    const copy = t.mock.method(fsPromises, 'cp', async (_from, part) => {
      await mkdir(part, { recursive: true });
      await writeFile(join(part, 'partial'), 'incomplete');
      throw new Error('Disk full');
    });
    syncBuiltinESMExports();
    try {
      const failed = await call('locations/projects', 'PUT', { path: projects, move: false }, 409);
      assert.match(failed.error, /Disk full/);
    } finally {
      copy.mock.restore();
      syncBuiltinESMExports();
    }
    assert.deepEqual(await readdir(projects), ['Saved'], 'the staging folder is cleaned up');
    assert.equal((await call('locations')).saved.path, saved);

    const moved = await call('locations/projects', 'PUT', { path: projects, move: false });
    assert.equal(moved.locations.saved.path, target);
    assert.equal(moved.moved, 0);
    assert.equal((await call(`projects/${project.id}`)).project.path, project.path);
    await call('saved/folders', 'POST', { path: 'saved/New folder' });
    assert.ok((await lstat(join(target, 'New folder'))).isDirectory());
    await rename(projects, `${projects}-offline`);
    await call('saved/files', 'GET', undefined, 409);
    await assert.rejects(lstat(projects), { code: 'ENOENT' });
    await rename(`${projects}-offline`, projects);

    const restored = await call('locations/projects', 'PUT', { path: null, move: false });
    assert.equal(restored.locations.saved.path, saved);
    assert.ok((await lstat(join(saved, 'New folder'))).isDirectory());
  }, { followProjects: true }));

test('concurrent library reads recreate a missing managed Saved directory inside an online projects folder', async () =>
  fixture(async ({ call, scratch }) => {
    const projects = join(scratch, 'My films');
    const path = join(projects, 'Saved');
    const offline = join(scratch, 'Offline');
    await call('locations/projects', 'PUT', { path: projects, move: false });
    await rename(path, offline);
    const [listing] = await Promise.all([call('saved/files'), call('saved/places'), call('saved/files')]);
    assert.deepEqual(listing.files, []);
    assert.ok((await lstat(path)).isDirectory());
    assert.equal((await call('locations')).saved.path, path);
    await call('saved/folders', 'POST', { path: 'saved/Clips' });
    assert.ok((await lstat(join(path, 'Clips'))).isDirectory());
    assert.ok((await readFile(join(offline, 'logo.svg'), 'utf8')).includes('teal'));
  }, { followProjects: true }));

test('a permission failure is not treated as a missing Saved folder', async (t) =>
  fixture(async ({ call, scratch }) => {
    const projects = join(scratch, 'Films');
    const path = join(projects, 'Saved');
    await call('locations/projects', 'PUT', { path: projects, move: false });
    await rename(path, join(scratch, 'Offline'));
    const original = fsPromises.lstat;
    const denied = t.mock.method(fsPromises, 'lstat', async (at, ...options) => {
      if (at === path) throw Object.assign(new Error('Permission denied'), { code: 'EACCES' });
      return original(at, ...options);
    });
    syncBuiltinESMExports();
    try { await call('saved/files', 'GET', undefined, 409); }
    finally { denied.mock.restore(); syncBuiltinESMExports(); }
    await assert.rejects(lstat(path), { code: 'ENOENT' });
  }, { followProjects: true }));

test('library reads leave offline storage, protected paths, files, broken links and manually chosen libraries alone', async () =>
  fixture(async ({ call, scratch }) => {
    const drive = join(scratch, 'Drive');
    const projects = join(drive, 'Projects');
    const path = join(drive, 'Saved');
    const offline = join(scratch, 'Offline');
    const refused = () => call('saved/files', 'GET', undefined, 409);
    await call('locations/projects', 'PUT', { path: projects, move: false });
    await rename(path, offline);
    await rename(projects, `${projects}-offline`);
    await refused();
    await rename(drive, `${drive}-offline`);
    await refused();
    await assert.rejects(lstat(drive), { code: 'ENOENT' });
    await rename(`${drive}-offline`, drive);
    await rename(`${projects}-offline`, projects);

    const installed = process.env.OPENFILM_INSTALL_DIR;
    try {
      process.env.OPENFILM_INSTALL_DIR = drive;
      await refused();
    } finally {
      if (installed === undefined) delete process.env.OPENFILM_INSTALL_DIR;
      else process.env.OPENFILM_INSTALL_DIR = installed;
    }
    await writeFile(path, 'keep me', { flag: 'wx' });
    await refused();
    assert.equal(await readFile(path, 'utf8'), 'keep me');
    await rm(path);
    await fsPromises.symlink(join(scratch, 'Missing'), path, 'junction');
    await refused();
    assert.ok((await lstat(path)).isSymbolicLink());
    await rm(path);

    await rename(offline, path);
    await call('locations/saved', 'PUT', { path });
    await rename(path, offline);
    await refused();
    await assert.rejects(lstat(path), { code: 'ENOENT' });
  }, { followProjects: true }));

test('Saved stays beside a projects folder named Projects when the projects location changes, and one left inside by 0.5.1 moves back beside it (#538)', async () =>
  fixture(async ({ call, scratch, saved }) => {
    const openfilm = join(scratch, 'E', 'OpenFilm');
    const projects = join(openfilm, 'Projects');
    const beside = join(openfilm, 'Saved');
    assert.equal((await call('locations')).saved.target, saved);
    const moved = await call('locations/projects', 'PUT', { path: projects, move: false });
    assert.equal(moved.locations.projects.path, projects);
    assert.equal(moved.locations.saved.path, beside, 'E:\\OpenFilm\\Saved, not E:\\OpenFilm\\Projects\\Saved');
    assert.equal(moved.locations.saved.target, beside);
    assert.deepEqual((await readdir(openfilm)).sort(), ['Projects', 'Saved'], 'siblings, and no staging folder left');
    assert.deepEqual(await readdir(projects), []);
    assert.ok((await readFile(join(beside, 'logo.svg'), 'utf8')).includes('teal'));

    /* what 0.5.1 left: the library moved into the Projects folder */
    const inside = join(projects, 'Saved');
    await rename(beside, inside);
    const prefsFile = join(process.env.OPENFILM_SHARED_HOME, 'prefs.json');
    await writeFile(prefsFile, JSON.stringify({ ...JSON.parse(await readFile(prefsFile, 'utf8')), savedFolder: inside }));
    const before = (await call('locations')).saved;
    assert.deepEqual({ path: before.path, target: before.target, followsProjects: before.followsProjects }, { path: inside, target: beside, followsProjects: true }, 'Settings offers to move it beside');
    const back = await call('locations/saved', 'PUT');
    assert.equal(back.locations.saved.path, beside);
    assert.deepEqual(back.savedMove, { from: inside, recycled: true });
    assert.deepEqual(await readdir(projects), []);
    assert.ok((await readFile(join(beside, 'logo.svg'), 'utf8')).includes('teal'));
  }, { followProjects: true }));

test('library renames preserve asset identity', async () =>
  fixture(async ({ call }) => {
    await call('saved/files');
    const assetId = (await call('saved/catalog')).items['saved/logo.svg'].id;
    await call('saved/files', 'PATCH', { from: 'saved/logo.svg', to: 'saved/brand.svg' });
    assert.equal((await call('saved/catalog')).items['saved/brand.svg'].id, assetId);
  }));

test('a file of the library starred is under 收藏 wherever it moves, and no longer once unstarred', async () =>
  fixture(async ({ call }) => {
    await call('saved/files');
    const starred = await call('saved/star', 'PUT', { path: 'saved/logo.svg', on: true });
    const assetId = (await call('saved/catalog')).items['saved/logo.svg'].id;
    assert.ok(starred.ids.includes(`saved:${assetId}`));
    assert.deepEqual(starred.paths, ['saved/logo.svg']);
    await call('saved/folders', 'POST', { path: 'saved/Brand' });
    await call('saved/files', 'PATCH', { from: 'saved/logo.svg', to: 'saved/Brand/logo.svg' });
    assert.deepEqual((await call('saved/star')).paths, ['saved/Brand/logo.svg']);
    const listing = await call('saved/files?view=starred');
    assert.deepEqual(listing.files.map((f) => f.path), ['saved/Brand/logo.svg']);
    assert.deepEqual(listing.folders, []);
    assert.ok((await call('library/favorites')).ids.includes(`saved:${assetId}`));
    const unstarred = await call('saved/star', 'PUT', { path: 'saved/Brand/logo.svg', on: false });
    assert.deepEqual(unstarred.paths, []);
    assert.deepEqual((await call('saved/files?view=starred')).files, []);
  }));

test('a folder of the library starred is under 收藏 with the files, follows renames and moves, and is gone once deleted', async () =>
  fixture(async ({ call }) => {
    await call('saved/folders', 'POST', { path: 'saved/Shoot' });
    await call('saved/folders', 'POST', { path: 'saved/Archive' });
    await call('saved/files');
    const starred = await call('saved/star', 'PUT', { path: 'saved/Shoot', on: true });
    assert.deepEqual(starred.paths, ['saved/Shoot']);
    const key = starred.ids.find((id) => id.startsWith('saved:'));
    assert.ok(key);
    assert.ok((await call('library/favorites')).ids.includes(key));
    await call('saved/star', 'PUT', { path: 'saved/logo.svg', on: true });
    const listing = await call('saved/files?view=starred');
    assert.deepEqual(listing.folders, ['saved/Shoot']);
    assert.deepEqual(listing.files.map((f) => f.path), ['saved/logo.svg']);
    assert.deepEqual((await call('saved/star')).paths, ['saved/Shoot', 'saved/logo.svg']);
    /* renamed, moved into another folder, then that folder renamed: starred still, where it is now */
    await call('saved/files', 'PATCH', { from: 'saved/Shoot', to: 'saved/Day 1' });
    await call('saved/files', 'PATCH', { from: 'saved/Day 1', to: 'saved/Archive/Day 1' });
    await call('saved/files', 'PATCH', { from: 'saved/Archive', to: 'saved/Old' });
    assert.deepEqual((await call('saved/files?view=starred')).folders, ['saved/Old/Day 1']);
    /* unstarred and starred again where it is: the same identity */
    assert.deepEqual((await call('saved/star', 'PUT', { path: 'saved/Old/Day 1', on: false })).paths, ['saved/logo.svg']);
    assert.ok((await call('saved/star', 'PUT', { path: 'saved/Old/Day 1', on: true })).ids.includes(key));
    /* deleted: no longer listed */
    await call(`saved/files?path=${encodeURIComponent('saved/Old/Day 1')}`, 'DELETE');
    assert.deepEqual((await call('saved/files?view=starred')).folders, []);
    assert.deepEqual((await call('saved/star')).paths, ['saved/logo.svg']);
  }));

test('the first look makes the shelf: loose things move into its first place, folders and links stay places', async () =>
  fixture(async ({ call, scratch }) => {
    const saved = process.env.OPENFILM_SAVED;
    await mkdir(join(saved, 'Brand'));
    await writeFile(join(saved, 'Brand', 'mark.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
    await mkdir(join(saved, 'clip'));
    await writeFile(join(saved, 'clip', 'saved.json'), '{}');
    const outside = join(scratch, 'shoot');
    await mkdir(outside);
    await call('saved/files/bring', 'POST', { paths: [outside], into: 'saved', mode: 'link' });
    await call('saved/files');
    const assetId = (await call('saved/catalog')).items['saved/logo.svg'].id;
    const { places, shelf } = await call('saved/places?name=素材库');
    assert.deepEqual(shelf, ['saved/素材库']);
    assert.deepEqual(places.map((p) => p.path).sort(), ['saved/Brand', 'saved/shoot', 'saved/素材库']);
    assert.equal(places.find((p) => p.path === 'saved/shoot').link.to, realpathSync.native(outside));
    assert.deepEqual((await readdir(join(saved, '素材库'))).sort(), ['clip', 'logo.svg']);
    assert.equal((await call('saved/catalog')).items['saved/素材库/logo.svg'].id, assetId);
    /* made once: another name later changes nothing */
    assert.deepEqual((await call('saved/places?name=Library')).shelf, ['saved/素材库']);
    await call('saved/shelf', 'PUT', { shelf: ['saved/Brand', 'saved/素材库', 'saved/../x'] });
    await call('saved/files', 'PATCH', { from: 'saved/Brand', to: 'saved/Logos' });
    assert.deepEqual((await call('saved/places')).shelf, ['saved/Logos', 'saved/素材库']);
    await call('saved/files?path=saved%2FLogos', 'DELETE');
    assert.deepEqual((await call('saved/places')).shelf, ['saved/素材库']);
  }));

test('disconnected folders keep last-seen media, reconnect under the same identity, and disconnect without deleting originals', async () =>
  fixture(async ({ call, scratch }) => {
    const external = join(scratch, 'Footage');
    await mkdir(join(external, 'Day 1'), { recursive: true });
    await writeFile(join(external, 'Day 1', 'frame.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
    await call('saved/files/bring', 'POST', { into: 'saved', paths: [external], mode: 'link' });
    const rootOnly = await call('saved/files');
    assert.equal(rootOnly.files.some(file => file.path.startsWith('saved/Footage/')), false);
    const connected = await call('saved/files?at=saved%2FFootage%2FDay%201');
    const path = 'saved/Footage/Day 1/frame.svg';
    assert.ok(connected.files.some((file) => file.path === path));
    const identity = (await call('saved/catalog')).items[path].id;
    const moved = join(scratch, 'Renamed drive');
    await rename(external, moved);
    const offline = await call('saved/files?at=saved%2FFootage%2FDay%201');
    assert.equal(offline.links['saved/Footage'].missing, true);
    assert.ok(offline.files.some((file) => file.path === path));
    assert.ok(offline.folders.includes('saved/Footage'));
    assert.ok(
      !offline.files.some((file) => file.path === 'saved/Footage'),
      'a disconnected directory is not a fake file',
    );
    await call('saved/relink', 'POST', { path: 'saved/Footage', to: moved });
    assert.equal((await call('saved/catalog')).items[path].id, identity);
    assert.equal((await call('saved/files')).links['saved/Footage'].missing, undefined);
    await call('saved/files?path=saved%2FFootage', 'DELETE');
    assert.ok((await readFile(join(moved, 'Day 1', 'frame.svg'), 'utf8')).includes('<svg'));
    assert.ok(!(await call('saved/files')).files.some((file) => file.path === path));
  }));

test('a sound added as the film\'s music, or as an effect, lies where the film knows it for one; asked for as the other, it is taken again', async () =>
  fixture(async ({ call }) => {
    const { project } = await call('projects', 'POST', { name: 'Sounds' });
    await writeFile(join(process.env.OPENFILM_SAVED, 'rain.mp3'), 'rain');
    const add = async (as) => (await call(`projects/${project.id}/library/add`, 'POST', { path: 'saved/rain.mp3', mode: 'copy', ...(as ? { as } : {}) })).taken.path;
    const music = await add('music');
    assert.match(music, /^assets\/audio\/music\/rain[^/]*\.mp3$/);
    assert.equal(await add('music'), music, 'there already');
    assert.equal(await add(), music, 'as whatever it was taken for before');
    const effect = await add('sfx');
    assert.match(effect, /^assets\/audio\/sfx\/rain[^/]*\.mp3$/);
    assert.equal(await readFile(join(project.path, effect), 'utf8'), 'rain');
    assert.equal(await add('anything'), effect, 'a kind there is not says nothing');
  }));

test('adding an asset is idempotent, leaves the timeline unchanged, and the editor reuses the chosen copy', async () =>
  fixture(async ({ call }) => {
    const { project } = await call('projects', 'POST', { name: 'Library test' });
    /* a new project has no film yet (src/project-folder.mjs): taking a thing of the library writes none */
    const film = await readFile(join(project.path, 'film.html'), 'utf8').catch(() => null);
    const first = await call(`projects/${project.id}/library/add`, 'POST', { path: 'saved/logo.svg', mode: 'copy' });
    assert.ok(first.taken.path.startsWith('assets/'));
    assert.equal((await lstat(join(project.path, first.taken.path))).isSymbolicLink(), false);
    const again = await call(`projects/${project.id}/library/add`, 'POST', { path: 'saved/logo.svg', mode: 'link' });
    assert.deepEqual(again, first, 'an existing binding is not silently changed from copy to reference');
    assert.deepEqual(await call(`projects/${project.id}/saved/take`, 'POST', { path: 'saved/logo.svg' }), first.taken);
    assert.equal(await readFile(join(project.path, 'film.html'), 'utf8').catch(() => null), film);
    assert.equal((await readdir(join(project.path, 'assets'))).filter((name) => name.endsWith('.svg')).length, 1);
    const usage = await call('saved/usage?path=saved%2Flogo.svg');
    assert.deepEqual(
      usage.projects.map((item) => [item.id, item.uses, item.mode]),
      [[project.id, 0, 'copy']],
    );
  }));

test('OpenFilm\'s own things are taken while the asset library chosen is away: only Saved\'s own need it', async () =>
  fixture(async ({ call, scratch }) => {
    const { project } = await call('projects', 'POST', { name: 'Away test' });
    /* the library chosen on a disk that is not there (River's: a test folder deleted since) */
    delete process.env.OPENFILM_SAVED;
    await mkdir(process.env.OPENFILM_SHARED_HOME, { recursive: true });
    await writeFile(join(process.env.OPENFILM_SHARED_HOME, 'prefs.json'), JSON.stringify({ savedFolder: join(scratch, 'Gone', 'Saved') }));
    const taken = await call(`projects/${project.id}/saved/take`, 'POST', { path: 'openfilm/text/text' });
    assert.ok(taken.clip?.src?.startsWith('saved/'), JSON.stringify(taken));
    await call(`projects/${project.id}/saved/take`, 'POST', { path: 'saved/logo.svg' }, 409);
  }));

test('project references follow library moves and reconnections; a deleted project copy can be added again', async () =>
  fixture(async ({ call, scratch }) => {
    const { project } = await call('projects', 'POST', { name: 'References' });
    const first = await call(`projects/${project.id}/library/add`, 'POST', { path: 'saved/logo.svg', mode: 'link' });
    assert.equal((await lstat(join(project.path, first.taken.path))).isSymbolicLink(), true);
    await call('saved/files', 'PATCH', { from: 'saved/logo.svg', to: 'saved/renamed.svg' });
    assert.ok((await readFile(join(project.path, first.taken.path), 'utf8')).includes('<svg'));
    const external = join(scratch, 'Camera');
    await mkdir(external);
    await writeFile(join(external, 'frame.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
    await call('saved/files/bring', 'POST', { into: 'saved', paths: [external], mode: 'link' });
    const reference = await call(`projects/${project.id}/library/add`, 'POST', { path: 'saved/Camera/frame.svg', mode: 'link' });
    const moved = join(scratch, 'Moved camera');
    await rename(external, moved);
    assert.equal((await call('saved/usage?path=saved%2FCamera%2Fframe.svg')).projects[0].present, false);
    await call('saved/relink', 'POST', { path: 'saved/Camera', to: moved });
    assert.ok((await readFile(join(project.path, reference.taken.path), 'utf8')).includes('<svg'));
    assert.equal((await call('saved/usage?path=saved%2FCamera%2Fframe.svg')).projects[0].present, true);
    await rm(join(project.path, first.taken.path));
    assert.equal((await call('saved/usage?path=saved%2Frenamed.svg')).projects[0].present, false);
    const repaired = await call(`projects/${project.id}/library/add`, 'POST', { path: 'saved/renamed.svg', mode: 'copy' });
    assert.ok((await readFile(join(project.path, repaired.taken.path), 'utf8')).includes('<svg'));
    assert.equal((await lstat(join(project.path, repaired.taken.path))).isSymbolicLink(), false);
  }));

test('saved clip ranges remain reusable and do not make the project binding appear missing', async () =>
  fixture(async ({ call }) => {
    const bundle = join(process.env.OPENFILM_SAVED, 'Trimmed clip');
    await mkdir(join(bundle, 'files'), { recursive: true });
    await writeFile(join(bundle, 'files', 'take.mp4'), 'media bytes');
    await writeFile(join(bundle, 'saved.json'), JSON.stringify({ kind: 'clip', clip: { kind: 'video', src: 'take.mp4#t=1,3', duration: 2000 } }));
    const { project } = await call('projects', 'POST', { name: 'Clip ranges' });
    const first = await call(`projects/${project.id}/library/add`, 'POST', { path: 'saved/Trimmed clip', mode: 'copy' });
    assert.ok(first.taken.clip.src.endsWith('#t=1,3'));
    assert.deepEqual(await call(`projects/${project.id}/library/add`, 'POST', { path: 'saved/Trimmed clip', mode: 'copy' }), first);
    assert.equal((await call('saved/usage?path=saved%2FTrimmed%20clip')).projects[0].present, true);
  }));

test('library file operations copy or link connected entries, preserve originals, and reject recursive or external destinations', async () =>
  fixture(async ({ call, scratch }) => {
    const source = join(scratch, 'NAS footage');
    await mkdir(join(source, 'Day 1'), { recursive: true });
    await writeFile(join(source, 'Day 1', 'shot.txt'), 'original bytes');
    await call('saved/files/bring', 'POST', { paths: [source], into: 'saved', mode: 'link' });
    await call('saved/folders', 'POST', { path: 'saved/Selected' });
    const original = 'saved/NAS footage/Day 1/shot.txt';
    const copied = await call('saved/files/transfer', 'POST', { paths: [original], into: 'saved/Selected', mode: 'copy' });
    assert.equal(copied.landed.length, 1);
    const copyPath = join(process.env.OPENFILM_SAVED, copied.landed[0].slice(6));
    assert.equal((await lstat(copyPath)).isSymbolicLink(), false);
    await writeFile(copyPath, 'changed copy');
    assert.equal(await readFile(join(source, 'Day 1', 'shot.txt'), 'utf8'), 'original bytes', 'a copy does not become a hard link to the NAS original');
    const linked = await call('saved/files/transfer', 'POST', { paths: [original], into: 'saved/Selected', mode: 'link' });
    const linkedPath = join(process.env.OPENFILM_SAVED, linked.landed[0].slice(6));
    assert.equal((await lstat(linkedPath)).isSymbolicLink(), true);
    assert.notEqual(linked.landed[0], copied.landed[0], 'existing destination files are preserved');
    await call('saved/files', 'PATCH', { from: linked.landed[0], to: 'saved/Selected/Named shot.txt' });
    await call('saved/folders', 'POST', { path: 'saved/Other' });
    const alias = await call('saved/files/transfer', 'POST', { paths: ['saved/Selected/Named shot.txt'], into: 'saved/Other', mode: 'copy' });
    assert.equal(alias.landed[0], 'saved/Other/Named shot.txt', 'the displayed alias name is preserved');
    const folder = await call('saved/files/transfer', 'POST', { paths: ['saved/NAS footage/Day 1', original], into: 'saved/Other', mode: 'copy' });
    assert.equal(folder.landed.length, 1, 'a selected folder includes its children once');
    assert.equal(await readFile(join(process.env.OPENFILM_SAVED, 'Other/Day 1/shot.txt'), 'utf8'), 'original bytes');
    await call('saved/files/transfer', 'POST', { paths: [original], into: 'saved/NAS footage', mode: 'copy' }, 400);
    await call('saved/files/transfer', 'POST', { paths: ['saved/Other'], into: 'saved/Other/nested', mode: 'copy' }, 400);
    await call('saved/files/transfer', 'POST', { paths: ['saved/../private'], into: 'saved', mode: 'copy' }, 400);
    await call('saved/files/transfer', 'POST', { paths: ['saved'], into: 'saved', mode: 'copy' }, 400);
    await call(`saved/files?path=${encodeURIComponent('saved/Selected/Named shot.txt')}`, 'DELETE');
    assert.equal(await readFile(join(source, 'Day 1', 'shot.txt'), 'utf8'), 'original bytes');
  }));

test('unopened connections do no directory or media work; only the requested level is enumerated', async () =>
  fixture(async ({ call, scratch }) => {
    const fs = await import('node:fs');
    const { syncBuiltinESMExports } = await import('node:module');
    const source = join(scratch, 'Unopened NAS');
    const alias = join(process.env.OPENFILM_SAVED, 'Unopened NAS');
    await mkdir(join(source, 'Day 1', 'Nested'), { recursive: true });
    await writeFile(join(source, 'Day 1', 'frame.svg'), '<svg/>');
    await writeFile(join(source, 'Day 1', 'Nested', 'hidden.mp4'), 'video');
    await call('saved/files/bring', 'POST', { paths: [source], into: 'saved', mode: 'link' });
    const beforeRead = fs.promises.readdir;
    const beforeStat = fs.promises.stat;
    const reads = [];
    const stats = [];
    fs.promises.readdir = (...args) => { if (String(args[0]).startsWith(source) || String(args[0]).startsWith(alias)) reads.push(String(args[0])); return beforeRead(...args); };
    fs.promises.stat = (...args) => { if (String(args[0]).startsWith(source) || String(args[0]).startsWith(alias)) stats.push(String(args[0])); return beforeStat(...args); };
    syncBuiltinESMExports();
    try {
      for (let n = 0; n < 3; n++) {
        const root = await call('saved/files');
        assert.ok(root.folders.includes('saved/Unopened NAS'));
        assert.equal(root.navStats.folders['Unopened NAS'].count, 0);
        assert.equal(root.files.some(file => file.path.startsWith('saved/Unopened NAS/')), false);
        await call('saved/catalog');
        await call('saved/files?view=computer');
      }
      assert.deepEqual(reads, [], 'linking and reopening root/This PC never enumerates the source');
      assert.deepEqual(stats, [], 'unopened source entries are not probed or statted');
      const firstLevel = await call('saved/files?at=saved%2FUnopened%20NAS');
      assert.deepEqual(firstLevel.files, []);
      assert.deepEqual(firstLevel.navStats.folders['Unopened NAS'], { count: 0, hasChildren: true });
      assert.ok(firstLevel.folders.includes('saved/Unopened NAS/Day 1'));
      assert.deepEqual(reads, [alias], 'opening one level does not enumerate a child directory');
      const secondLevel = await call('saved/files?at=saved%2FUnopened%20NAS%2FDay%201');
      assert.deepEqual(secondLevel.navStats.folders['Unopened NAS'], { count: 1, hasChildren: true });
      assert.ok(secondLevel.files.some(file => file.path.endsWith('/frame.svg')));
      assert.equal(secondLevel.files.some(file => file.path.endsWith('/hidden.mp4')), false);
      assert.deepEqual(reads, [alias, join(alias, 'Day 1')]);
    } finally {
      fs.promises.readdir = beforeRead;
      fs.promises.stat = beforeStat;
      syncBuiltinESMExports();
    }
  }));

test('project and asset library roots cannot be deleted, even if registered as projects', async () =>
  fixture(async ({ call }) => {
    await call('saved/files?path=saved', 'DELETE', undefined, 403);
    for (const root of [process.env.OPENFILM_LIBRARY, process.env.OPENFILM_SAVED]) {
      await mkdir(root, { recursive: true });
      await writeFile(join(root, 'film.html'), '<!doctype html><html></html>');
      const { project } = await call('projects', 'POST', { path: root });
      await call(`projects/${project.id}`, 'DELETE', undefined, 403);
      assert.ok(await readFile(join(root, 'film.html'), 'utf8'));
    }
  }));

test('the library page: tags, stars and notes; collections; by tag, collection, unused and duplicates', async () => {
  await fixture(async ({ call, saved }) => {
    await mkdir(join(saved, 'Shots'), { recursive: true });
    await writeFile(join(saved, 'Shots', 'a.png'), Buffer.alloc(2048, 7));
    await writeFile(join(saved, 'Shots', 'a copy.png'), Buffer.alloc(2048, 7));
    await call('saved/files?at=saved&view=all');
    await call('saved/meta', 'PATCH', { paths: ['saved/Shots/a.png', 'saved/logo.svg'], tags: { add: ['Brand ', 'blue'] }, rating: 4 });
    await call('saved/meta', 'PATCH', { paths: ['saved/logo.svg'], tags: { remove: ['blue'] }, note: 'the round one' });
    const shelf = await call('saved/shelf');
    assert.deepEqual(shelf.tags.map((tag) => [tag.name, tag.count]), [['Brand', 2], ['blue', 1]]);
    const all = await call('saved/files?at=saved&view=all');
    assert.deepEqual(all.catalog.items['saved/logo.svg'].tags, ['Brand']);
    assert.equal(all.catalog.items['saved/logo.svg'].note, 'the round one');
    assert.equal(all.catalog.items['saved/Shots/a.png'].rating, 4);
    /* the page of the web it is of: an address, or none */
    for (const [url, kept] of [['https://example.com/logo', 'https://example.com/logo'], ['javascript:alert(1)', undefined], ['http://example.com', 'http://example.com/'], ['', undefined]]) {
      await call('saved/meta', 'PATCH', { paths: ['saved/logo.svg'], url });
      assert.equal((await call('saved/files?at=saved&view=all')).catalog.items['saved/logo.svg'].url, kept);
    }
    const byTag = await call('saved/files?at=saved&view=tag:blue');
    assert.deepEqual(byTag.files.map((file) => file.path), ['saved/Shots/a.png']);
    const { id } = await call('saved/collections', 'POST', { op: 'create', name: ' Picks ', paths: ['saved/logo.svg'] });
    await call('saved/collections', 'POST', { op: 'add', id, paths: ['saved/Shots/a.png'] });
    await call('saved/collections', 'POST', { op: 'remove', id, paths: ['saved/logo.svg'] });
    const picks = await call(`saved/files?at=saved&view=collection:${id}`);
    assert.deepEqual(picks.files.map((file) => file.path), ['saved/Shots/a.png']);
    assert.deepEqual((await call('saved/shelf')).collections.map((c) => [c.name, c.count]), [['Picks', 1]]);
    await call('saved/collections', 'POST', { op: 'create', name: 'Four stars', rule: { minRating: 4, nonsense: 1 } });
    assert.deepEqual((await call('saved/shelf')).collections[1].rule, { minRating: 4 });
    const twins = await call('saved/files?at=saved&view=duplicates');
    assert.deepEqual(twins.files.map((file) => file.path).sort(), ['saved/Shots/a copy.png', 'saved/Shots/a.png']);
    assert.equal(twins.dupes['saved/Shots/a.png'], twins.dupes['saved/Shots/a copy.png']);
    const unused = await call('saved/files?at=saved&view=unused');
    assert.equal(unused.files.length, 3);
    await call('saved/meta', 'PATCH', { paths: ['../escape'] }, 400);
  });
});

test('file navigation counts indexed descendants, loose files and untagged files independently of the view', async () =>
  fixture(async ({ call, saved }) => {
    await mkdir(join(saved, 'Shots', 'Day 1'), { recursive: true });
    await mkdir(join(saved, 'constructor', 'Empty'), { recursive: true });
    await writeFile(join(saved, 'Shots', 'frame.jpg'), 'frame');
    await writeFile(join(saved, 'Shots', 'Day 1', 'scene.mp4'), 'scene');
    const all = await call('saved/files?view=files');
    assert.deepEqual(all.navStats, {
      total: 3, unfiled: 1, untagged: 3,
      folders: {
        Shots: { count: 2, hasChildren: true },
        'Shots/Day 1': { count: 1, hasChildren: false },
        constructor: { count: 0, hasChildren: true },
        'constructor/Empty': { count: 0, hasChildren: false },
      },
    });
    await call('saved/meta', 'PATCH', { paths: ['saved/Shots/frame.jpg'], tags: { add: ['Blue', 'Sky'] } });
    const expected = { ...all.navStats, untagged: 2 };
    for (const path of ['saved/files?view=tag:Blue', 'saved/files?at=saved%2FShots']) {
      const filtered = await call(path);
      assert.equal(filtered.files.length, 1);
      assert.deepEqual(filtered.navStats, expected);
    }
    const stored = JSON.parse(await readFile(join(saved, '.openfilm-library.json'), 'utf8'));
    assert.ok(!('navStats' in stored.snapshot));
  }));

test('pack contents keep their metadata but stay out of Files counts, tags and duplicate groups', async () =>
  fixture(async ({ call, saved }) => {
    const pack = await call('saved/packs', 'POST', { op: 'create', name: 'Brand', kind: 'media' });
    const logo = await readFile(join(saved, 'logo.svg'));
    const packed = `${pack.path}/Icons/logo.svg`;
    await mkdir(join(saved, 'OpenFilm Packs', pack.id, 'Icons'));
    await writeFile(join(saved, 'OpenFilm Packs', pack.id, 'Icons', 'logo.svg'), logo);
    await call('saved/files?at=saved&view=all');
    await call('saved/meta', 'PATCH', { paths: ['saved/logo.svg', packed], tags: { add: ['Blue'] } });
    await call('saved/meta', 'PATCH', { paths: [packed], tags: { add: ['Pack only'] } });
    await call('saved/collections', 'POST', { op: 'create', name: 'Picks', paths: ['saved/logo.svg', packed] });
    await call('saved/collections', 'POST', { op: 'create', name: 'Legacy pack', paths: [packed], pack: true });

    const shelf = await call('saved/shelf');
    assert.deepEqual(shelf.total, { files: 1, bytes: logo.length });
    assert.deepEqual(shelf.tags, [{ name: 'Blue', count: 1 }]);
    assert.equal(shelf.collections[0].count, 1);
    assert.equal(shelf.collections[1].first, packed);
    assert.equal(shelf.collections[1].count, 1);
    for (const collection of shelf.collections) {
      const listing = await call(`saved/files?at=saved&view=collection:${collection.id}`);
      assert.deepEqual(listing.files.map(f => f.path), [collection.pack ? packed : 'saved/logo.svg']);
    }
    const files = await call('saved/files?at=saved&view=files');
    assert.deepEqual(files.files.map(file => file.path), ['saved/logo.svg']);
    assert.deepEqual(files.navStats, { total: 1, unfiled: 1, untagged: 0, folders: {} });
    assert.ok(!files.folders.includes('saved/OpenFilm Packs'));
    assert.ok(!files.catalog.items[packed]);
    const tagged = await call('saved/files?at=saved&view=tag:Blue');
    assert.deepEqual(tagged.files.map(f => f.path), ['saved/logo.svg']);
    const copies = await call('saved/files?at=saved&view=duplicates');
    assert.deepEqual(copies.files, []);
    assert.deepEqual(copies.dupes, {});

    // A similarly named user folder is still part of Files.
    await mkdir(join(saved, 'OpenFilm Packs backup'));
    await writeFile(join(saved, 'OpenFilm Packs backup', 'logo.svg'), logo);
    const duplicates = await call('saved/files?at=saved&view=duplicates');
    assert.deepEqual(Object.keys(duplicates.dupes).sort(), ['saved/OpenFilm Packs backup/logo.svg', 'saved/logo.svg']);
    assert.deepEqual((await call('saved/shelf')).total, { files: 2, bytes: logo.length * 2 });
    const listing = await call(`saved/files?at=${encodeURIComponent(pack.path)}&view=all`);
    assert.equal(listing.navStats, undefined);
    assert.deepEqual(listing.files.map(f => f.path), [packed]);
    assert.deepEqual(listing.catalog.items[packed].tags, ['Blue', 'Pack only']);
    assert.equal((await call('saved/packs')).packs[0].cover, packed);
  }));

test('duplicate files with matching ends are grouped only when the entire contents match', async () =>
  fixture(async ({ call, saved }) => {
    const shots = join(saved, 'Takes');
    await mkdir(shots);
    // All files have the same length and the same first and last 64 KiB. Only a byte deep in the file changes.
    const bytes = Buffer.alloc(2 * 1024 * 1024 + 1, 7);
    for (const [name, value] of [['a', 1], ['a-copy', 1], ['b', 2], ['b-copy', 2], ['unique', 3]]) {
      bytes[1024 * 1024] = value;
      await writeFile(join(shots, `${name}.mp4`), bytes);
    }
    const { files, dupes } = await call('saved/files?at=saved&view=duplicates');
    const paths = ['a', 'a-copy', 'b', 'b-copy'].map((name) => `saved/Takes/${name}.mp4`);
    assert.deepEqual(files.map((file) => file.path).sort(), [...paths].sort());
    assert.equal(dupes[paths[0]], dupes[paths[1]]);
    assert.equal(dupes[paths[2]], dupes[paths[3]]);
    assert.notEqual(dupes[paths[0]], dupes[paths[2]]);
    assert.equal(dupes['saved/Takes/unique.mp4'], undefined);
  }));

test('a sound in Saved that no browser plays as it is (Apple Lossless, as Voice Memos keeps a lossless recording) reaches a preview as a WAV, made once', async () =>
  fixture(async ({ saved, studio }) => {
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.5', '-c:a', 'alac', join(saved, 'memo.m4a')]);
    const file = () => fetch(`${studio.origin}/api/saved/file?path=${encodeURIComponent('saved/memo.m4a')}`, { headers: { 'x-studio-key': studio.key } });
    for (const _ of [1, 2]) {
      const res = await file();
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('content-type'), 'audio/wav');
      assert.equal(Buffer.from(await res.arrayBuffer()).subarray(0, 4).toString(), 'RIFF');
    }
    assert.equal((await readdir(join(saved, '.openfilm', 'cache', 'playable'))).filter((f) => f.endsWith('.wav')).length, 1);
  }));

test('the asset library can have a place of its own, which a new projects folder leaves alone, and go back beside the projects', async () =>
  fixture(async ({ call, scratch, saved }) => {
    const own = join(scratch, 'Media drive');
    const moved = await call('locations/saved', 'PUT', { path: own });
    const there = join(own, 'Saved');
    assert.equal(moved.locations.saved.path, there);
    assert.equal(moved.locations.saved.chosen, true);
    assert.equal(moved.locations.saved.followsProjects, false);
    assert.equal(await readFile(join(there, 'logo.svg'), 'utf8').then((svg) => svg.includes('teal')), true);
    await assert.rejects(lstat(saved), { code: 'ENOENT' });

    /* a new projects folder: the library stays where it was put */
    const projects = join(scratch, 'Other drive');
    const after = await call('locations/projects', 'PUT', { path: projects, move: false });
    assert.equal(after.locations.saved.path, there);
    assert.equal(after.savedMove, null);

    /* a folder inside a project is refused */
    const { project } = await call('projects', 'POST', { name: 'Film' });
    await call('locations/saved', 'PUT', { path: join(project.path, 'assets') }, 400);

    /* back beside the projects */
    const back = await call('locations/saved', 'PUT', { path: null });
    assert.equal(back.locations.saved.path, join(projects, 'Saved'));
    assert.equal(back.locations.saved.chosen, false);
    assert.equal(back.locations.saved.followsProjects, true);
    assert.equal(await readFile(join(projects, 'Saved', 'logo.svg'), 'utf8').then((svg) => svg.includes('teal')), true);
  }, { followProjects: true }));

test('a library that is not where it was is used where it is once pointed at, or an empty one begun; the old one is never touched', async () =>
  fixture(async ({ call, scratch }) => {
    await call('locations/saved', 'PUT', { path: join(scratch, 'Drive') });
    const there = join(scratch, 'Drive', 'Saved');
    const { project } = await call('projects', 'POST', { name: 'Film' });
    const { taken } = await call(`projects/${project.id}/library/add`, 'POST', { path: 'saved/logo.svg', mode: 'link' });
    const inFilm = () => readFile(join(project.path, taken.path), 'utf8').then((svg) => svg.includes('teal'), () => false);
    await call('saved/wall');
    assert.equal(await inFilm(), true);
    /* while it is there it is moved, not replaced */
    await call('locations/saved', 'PUT', { path: join(scratch, 'Elsewhere'), lost: 'fresh' }, 409);

    /* its disk away: said, and nothing is made in its place */
    await rename(join(scratch, 'Drive'), join(scratch, 'Drive 1'));
    await call('saved/wall', 'GET', undefined, 409);
    await assert.rejects(lstat(there), { code: 'ENOENT' });
    assert.equal(await inFilm(), false);
    /* a folder that is no library is not taken for it */
    await mkdir(join(scratch, 'Photos'));
    await call('locations/saved', 'PUT', { path: join(scratch, 'Photos'), lost: 'find' }, 404);
    await call('saved/wall', 'GET', undefined, 409);
    /* the disk under its new name, pointed at from outside or at the library itself */
    const found = await call('locations/saved', 'PUT', { path: join(scratch, 'Drive 1'), lost: 'find' });
    assert.equal(found.locations.saved.path, join(scratch, 'Drive 1', 'Saved'));
    assert.equal(found.savedMove, null);
    assert.deepEqual((await call('saved/wall')).files.map((file) => file.path), ['saved/logo.svg']);
    assert.equal(await inFilm(), true);
    /* moved by hand, under a name of its own */
    await rename(join(scratch, 'Drive 1', 'Saved'), join(scratch, 'My media'));
    assert.equal((await call('locations/saved', 'PUT', { path: join(scratch, 'My media'), lost: 'find' })).locations.saved.path, join(scratch, 'My media'));
    assert.deepEqual((await call('saved/wall')).files.map((file) => file.path), ['saved/logo.svg']);

    /* gone for good: an empty one begun, what was in the folder left alone; the old one comes back as it was */
    await rename(join(scratch, 'My media'), join(scratch, 'Old disk'));
    await writeFile(join(scratch, 'Photos', 'mine.jpg'), 'mine');
    const fresh = await call('locations/saved', 'PUT', { path: join(scratch, 'Photos'), lost: 'fresh' });
    assert.equal(fresh.locations.saved.path, join(scratch, 'Photos', 'Saved'));
    assert.deepEqual((await call('saved/wall')).files, []);
    assert.equal(await readFile(join(scratch, 'Photos', 'mine.jpg'), 'utf8'), 'mine');
    assert.equal(await readFile(join(scratch, 'Old disk', 'logo.svg'), 'utf8').then((svg) => svg.includes('teal')), true);
  }, { followProjects: true }));

test('what was in the library before is told apart from what comes in, so Undo leaves it', async () =>
  fixture(async ({ call, scratch, studio }) => {
    const external = join(scratch, 'Footage');
    await mkdir(external);
    const bring = () => call('saved/files/bring', 'POST', { into: 'saved', paths: [external], mode: 'link', each: true });
    const came = [{ stays: await realpath(external) }];
    assert.deepEqual(await bring(), { landed: ['saved/Footage'], came });
    assert.deepEqual(await bring(), { landed: ['saved/Footage'], came, there: ['saved/Footage'] });
    const send = async (words) => (await fetch(`${studio.origin}/api/saved/files?path=saved/note.txt`, { method: 'PUT', headers: { 'x-studio-key': studio.key }, body: words })).json();
    assert.deepEqual(await send('one'), { path: 'saved/note.txt' });
    assert.deepEqual(await send('one'), { path: 'saved/note.txt', there: true });
    assert.deepEqual(await send('two'), { path: 'saved/note 2.txt' });
  }));

test('of several brought in at once, one that can not come is answered for by its name and keeps none of the rest out', async () =>
  fixture(async ({ call, scratch, saved }) => {
    await writeFile(join(scratch, 'one.txt'), 'one');
    await writeFile(join(scratch, 'two.txt'), 'two');
    const paths = [join(scratch, 'one.txt'), join(scratch, 'gone.txt'), join(scratch, 'two.txt')];
    const { landed, failed } = await call('saved/files/bring', 'POST', { into: 'saved', paths, each: true });
    assert.deepEqual(landed, ['saved/one.txt', 'saved/two.txt']);
    assert.deepEqual(failed.map(({ name }) => name), ['gone.txt']);
    assert.match(failed[0].error, /^ENOENT/);
    assert.deepEqual((await readdir(saved)).filter((name) => name.endsWith('.txt')).sort(), ['one.txt', 'two.txt']);
    /* not asked for each, the first that can not come is the answer */
    await call('saved/files/bring', 'POST', { into: 'saved', paths: [paths[1]] }, 500);
  }));

/** `path` cannot be read the first `times` times, as while another program has it open on Windows. */
function heldFor(t, path, times, platform = 'win32') {
  const { readFile: read } = fsPromises;
  /* A macOS temporary folder may be spelled /var here and /private/var by Studio. */
  const target = realpathSync.native(path);
  const matches = (file) => {
    if (String(file) === path) return true;
    try { return realpathSync.native(file) === target; } catch { return false; }
  };
  let failures = 0;
  const was = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...was, value: platform });
  t.mock.method(fsPromises, 'readFile', async (file, ...rest) => {
    if (failures < times && matches(file)) {
      failures++;
      throw Object.assign(new Error('the file is held'), { code: 'EBUSY' });
    }
    return read(file, ...rest);
  });
  syncBuiltinESMExports();
  const letGo = () => { t.mock.restoreAll(); syncBuiltinESMExports(); Object.defineProperty(process, 'platform', was); };
  t.after(letGo);
  return () => {
    letGo();
    assert.ok(failures >= (Number.isFinite(times) ? times : 1), 'the expected store reads were intercepted');
  };
}

test('the library opened while another program holds its record keeps its tags, stars and collections', async (t) => {
  await fixture(async ({ call, saved }) => {
    const file = join(realpathSync(saved), '.openfilm-library.json');
    await call('saved/files?at=saved');
    await call('saved/meta', 'PATCH', { paths: ['saved/logo.svg'], tags: { add: ['Brand'] }, rating: 5 });
    await call('saved/collections', 'POST', { op: 'create', name: 'Picks', paths: ['saved/logo.svg'] });
    const said = async () => { const c = JSON.parse(await readFile(file, 'utf8')); return [c.items['saved/logo.svg']?.id, c.items['saved/logo.svg']?.tags, c.items['saved/logo.svg']?.rating, c.collections?.map((one) => one.name)]; };
    const before = await said();
    assert.deepEqual(before.slice(1), [['Brand'], 5, ['Picks']]);
    /* read afresh, as after a restart: what Studio keeps of it in memory is known by the file's time */
    let stamp = Date.now();
    const restarted = () => utimes(file, new Date(), new Date(stamp += 2000));
    await restarted();
    let letGo = heldFor(t, file, 2);
    await call('saved/files?at=saved');
    letGo();
    assert.deepEqual(await said(), before);
    await restarted();
    letGo = heldFor(t, file, Infinity, 'linux');
    await call('saved/files?at=saved', 'GET', undefined, 500);
    letGo();
    assert.deepEqual(await said(), before);
    assert.deepEqual((await call('saved/files?at=saved')).catalog.items['saved/logo.svg'].tags, ['Brand'], 'and it opens the next time');
  });
});

test('a library file added to a film while another program holds the film\'s record of them keeps the others', async (t) => {
  await fixture(async ({ call, saved }) => {
    await writeFile(join(saved, 'second.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
    const { project } = await call('projects', 'POST', { name: 'Film' });
    const add = (path) => call(`projects/${project.id}/library/add`, 'POST', { path, mode: 'copy' });
    await add('saved/logo.svg');
    const record = join(project.path, '.openfilm', 'library-assets.json');
    let letGo = heldFor(t, record, 2);
    await add('saved/second.svg');
    letGo();
    letGo = heldFor(t, record, Infinity, 'linux');
    assert.equal((await call('saved/files?at=saved&view=unused')).files.length, 2, 'the library still opens');
    assert.deepEqual((await call('saved/usage?path=saved/logo.svg')).projects, []);
    letGo();
    const { items } = await call(`saved/in-project?project=${project.id}`);
    assert.deepEqual(items.map((item) => item.path).sort(), ['saved/logo.svg', 'saved/second.svg']);
  });
});
