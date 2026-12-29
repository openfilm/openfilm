import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { inspector } from 'openfilm/project-tools';
import { tools } from './tools.mjs';

const engine = '22.0.508';
const scene = '场景 A.hipnc';
const actors = [{ name: 'Wide', kind: 'camera' }];
const cuts = [{ frame: 0, camera: 'Wide' }];
const shot = { scene, actors, cuts };
const payload = Buffer.from([0, 255, 0, 10]);

async function fixture(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'OpenFilm Houdini 试片 ')));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const project = join(root, 'Houdini Project');
  const app = join(root, 'Houdini ' + engine, 'bin/hython.exe');
  const ctx = { app, signal: new AbortController().signal, runEditor: () => assert.fail('Unexpected hython launch') };
  const call = (name, fields = {}, options = {}) =>
    tools.find(tool => tool.name === name).run({ project, ...fields }, { ...ctx, ...options });
  return { root, project, app, file: join(project, scene), call };
}

function stub(callback) {
  return { runEditor: async options => {
    const request = JSON.parse(await readFile(options.env.OPENFILM_HOUDINI_INPUT, 'utf8'));
    const patch = await callback(request, options);
    return { ...request, connector: 'houdini', edition: 'Apprentice', nonCommercial: true,
      source: 'batch', actors, cuts, bindings: [], ...patch };
  } };
}

test('Houdini exposes eleven tools, marks studio actions as writes and never reuses an existing project', async t => {
  const { call, project } = await fixture(t);
  const listed = inspector({ id: 'houdini', tools }).tools;
  assert.equal(listed.length, 11);
  for (const tool of listed.filter(t => /_(project|editor|shot)$/.test(t.name))) assert.equal(tool.annotations.readOnlyHint, false);
  await assert.rejects(call('create_project', { engine: '22.0.999' }), /No matching Houdini/);
  const created = await call('create_project', { engine });
  assert.equal(created.engine, engine);
  assert.equal(created.nonCommercial, true);
  const config = join(project, 'OpenFilmState/project.json');
  const original = await readFile(config);
  assert.equal(JSON.parse(original).edition, 'Apprentice');
  await assert.rejects(call('create_project'), /never overwritten/);
  assert.deepEqual(await readFile(config), original);
});

test('batch requests use the packaged bridge and separate preference directory, without putting scene names in code', async t => {
  const { app, call, file, project } = await fixture(t);
  await call('create_project');
  let input;
  const result = await call('create_shot', shot, stub(async (request, options) => {
    assert.equal(options.app, app);
    assert.equal(options.cwd, project);
    assert.deepEqual(options.args, [join(import.meta.dirname, 'session.py')]);
    const env = options.env;
    assert.equal(env.OPENFILM_HOUDINI_PROJECT, project);
    assert.equal(env.OPENFILM_HOUDINI_SHOT, join(import.meta.dirname, 'shot.py'));
    assert.equal(env.HOUDINI_USER_PREF_DIR, join(project, 'OpenFilmState/houdini__HVER__').replaceAll('\\', '/'));
    assert.equal(request.scene, scene);
    assert.match(request.job_id, /^[a-f0-9]{32}$/);
    input = env.OPENFILM_HOUDINI_INPUT;
    await writeFile(file, payload);
  }));
  assert.equal(result.source, 'batch');
  await assert.rejects(readFile(input), { code: 'ENOENT' });
  await assert.rejects(call('create_shot', shot), /already exists/);
  assert.deepEqual(await readFile(file), payload);
});

test('Apprentice accepts only local .hipnc filenames and rejects missing and empty shots before launch', async t => {
  const { call, project, file } = await fixture(t);
  await call('create_project');
  for (const invalid of ['Shot.hip', 'Shot.hiplc', 'NUL.hipnc', '../Shot.hipnc', 'shots/Shot.hipnc',
    'shots\\Shot.hipnc', '$HIP.hipnc', join(project, 'Shot.hipnc')]) {
    await assert.rejects(call('create_shot', { ...shot, scene: invalid }), /filename/);
  }
  await assert.rejects(call('inspect_shot', { scene }), /Missing Houdini scene/);
  await writeFile(file, '');
  await assert.rejects(call('edit_shot', shot), /nonempty/);
});

test('an active editor blocks batch commands and stale or wrong-project reports are discarded', async t => {
  const { call, project, file, root } = await fixture(t);
  await call('create_project');
  await writeFile(file, payload);
  const lock = join(project, 'OpenFilmState/editor.lock');
  await writeFile(lock, JSON.stringify({ project, connector: 'houdini', pid: process.pid }));
  await assert.rejects(call('inspect_shot', { scene }), /already open/);
  await rm(lock);
  for (const invalid of [{ project: root }, { job_id: 'other' }, { source: 'editor' }, { action: 'edit_shot' }]) {
    await assert.rejects(call('inspect_shot', { scene }, stub(() => invalid)), /Unexpected Houdini response/);
  }
  await assert.rejects(call('inspect_shot', { scene }, stub(() => ({ nonCommercial: false }))), /mismatched/);
});

test('editing takes a separate binary backup before launch and reports its location on failure', async t => {
  const { call, project, file } = await fixture(t);
  await call('create_project');
  await writeFile(file, payload);
  const root = join(project, 'OpenFilmBackups');
  const changed = await call('edit_shot', shot, stub(async () => {
    const [take] = await readdir(root);
    assert.deepEqual(await readFile(join(root, take, scene)), payload);
    await writeFile(file, 'second take');
  }));
  assert.equal(dirname(changed.backup), root);
  await assert.rejects(call('edit_shot', shot, stub(() => ({ error: 'editor failure' }))), /editor failure.*backup/);
  assert.equal((await readdir(root)).length, 2);
  assert.deepEqual(await readFile(join(changed.backup, scene)), payload);
  assert.equal(await readFile(file, 'utf8'), 'second take');
});

test('a linked backup directory cannot redirect a Houdini edit', async t => {
  const { call, project, file, root } = await fixture(t);
  await call('create_project');
  await writeFile(file, payload);
  const other = join(root, 'Other');
  await mkdir(other);
  await symlink(other, join(project, 'OpenFilmBackups'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(call('edit_shot', shot), /unlinked local/);
  assert.deepEqual(await readdir(other), []);
});

test('Apprentice rejects 4K and either oversized dimension explicitly, and defaults to 640 by 360', async t => {
  const { call, project, file } = await fixture(t);
  const schema = tools.find(tool => tool.name === 'render_shot').inputSchema;
  assert.deepEqual(schema.required, ['project', 'scene', 'output']);
  assert.deepEqual(['width', 'height'].map(k => schema.properties[k].default), [640, 360]);
  assert.deepEqual(['width', 'height'].map(k => schema.properties[k].maximum), [1920, 1080]);
  const output = join(project, 'assets', 'take.mp4');
  for (const dimensions of [{ width: 3840, height: 2160 }, { width: 1922 }, { height: 1082 }]) {
    await assert.rejects(call('render_shot', { scene, output, ...dimensions }), /Apprentice.*1920×1080.*watermark/);
  }
  await call('create_project');
  await writeFile(file, payload);
  await mkdir(dirname(output));
  await writeFile(output, 'original');
  for (const bounds of [{}, { width: 1920, height: 1080 }]) {
    await assert.rejects(call('render_shot', { scene, output, ...bounds }), /already exists/);
  }
  assert.equal(await readFile(output, 'utf8'), 'original');
});
