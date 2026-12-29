import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { link, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { inspector } from 'openfilm/project-tools';
import { tools } from './tools.mjs';

const scene = 'res://双机位 预演.tscn';
const name = scene.slice(6);
const actors = [{ name: 'Wide', kind: 'camera' }];
const cuts = [{ frame: 0, camera: 'Wide' }];
const shot = { scene, actors, cuts };
const payload = '[gd_scene format=3]\n[node name="Shot" type="Node3D"]\n';

async function fixture(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'OpenFilm Godot 试片 ')));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const project = join(root, 'Godot 项目');
  const app = join(root, 'Godot_v4.8-stable_win64.exe');
  const ctx = { app, signal: new AbortController().signal, runEditor: () => assert.fail('Unexpected Godot invocation') };
  const call = (action, input = {}, options = {}) =>
    tools.find(tool => tool.name === action).run({ project, ...input }, { ...ctx, ...options });
  return { call, app, project, root, file: join(project, name) };
}

function stub(callback) {
  return { runEditor: async options => {
    const request = JSON.parse(await readFile(options.env.OPENFILM_GODOT_INPUT, 'utf8'));
    const patch = await callback(request, options);
    return { ...request, connector: 'godot', source: 'batch', actors, bindings: [], cuts, pid: process.pid, ...patch };
  } };
}

test('the seven studio operations are marked as writes and install a new Godot 4.8 project without overwrite', async t => {
  const { project, call, root } = await fixture(t);
  const listed = inspector({ id: 'godot', tools }).tools;
  assert.equal(listed.length, 11);
  for (const tool of listed.filter(t => /^(?:create_project|(?:open|close)_editor|.+_shot)$/.test(t.name))) {
    assert.equal(tool.annotations.readOnlyHint, false);
  }
  await assert.rejects(call('create_project', { engine: '4.7' }), /engine/);
  for (const filename of ['Godot_v4.7-stable_win64.exe', 'Godot_v4.8-stable_win64_console.exe']) {
    await assert.rejects(call('create_project', {}, { app: join(root, filename) }), /Godot 4\.8/);
  }
  const info = await call('create_project', { engine: '4.8' });
  assert.equal(info.engine, '4.8');
  const settings = join(project, 'project.godot');
  const config = await readFile(settings, 'utf8');
  assert.match(config, /enabled=PackedStringArray\("res:\/\/addons\/openfilm\/plugin\.cfg"\)/);
  assert.match(config, /renderer\/rendering_method="gl_compatibility"/);
  const dir = join(project, 'addons/openfilm');
  assert.match(await readFile(join(dir, 'plugin.cfg'), 'utf8'), /script="session\.gd"/);
  for (const script of ['batch.gd', 'session.gd', 'shot.gd']) {
    assert.deepEqual(await readFile(join(dir, script)), await readFile(join(import.meta.dirname, script)));
  }
  await assert.rejects(call('create_project'), /never overwritten/);
  assert.equal(await readFile(settings, 'utf8'), config);
});

test('batch creation uses a private request, a fixed script, and never passes the scene as a command', async t => {
  const { call, app, project, file } = await fixture(t);
  await call('create_project');
  let input;
  const created = await call('create_shot', shot, stub(async (request, options) => {
    assert.equal(options.app, app);
    assert.equal(options.cwd, project);
    assert.deepEqual(options.args, ['--headless', '--path', project, '--script', 'res://addons/openfilm/batch.gd']);
    input = options.env.OPENFILM_GODOT_INPUT;
    assert.equal(request.scene, scene);
    assert.match(request.job_id, /^[a-f0-9]{32}$/);
    await writeFile(file, payload);
  }));
  assert.equal(created.source, 'batch');
  await assert.rejects(readFile(input), { code: 'ENOENT' });
  await assert.rejects(call('create_shot', shot), /already exists/);
  assert.equal(await readFile(file, 'utf8'), payload);
});

test('invalid scene paths and changed project plugins are rejected before launch', async t => {
  const { call, project, file, root } = await fixture(t);
  await call('create_project');
  for (const target of ['Shot.tscn', 'res://Shot.scn', 'user://Shot.tscn', 'res://../Shot.tscn', 'res://folder/Shot.tscn',
    'res://NUL.tscn', 'res://dir\\Shot.tscn', 'res://.tscn', file]) {
    await assert.rejects(call('create_shot', { ...shot, scene: target }), /project root/);
  }
  await assert.rejects(call('inspect_shot', { scene }), /Missing Godot/);
  await writeFile(file, '');
  await assert.rejects(call('edit_shot', shot), /nonempty/);
  await writeFile(file, payload);
  await link(file, join(root, name));
  await assert.rejects(call('edit_shot', shot), /unlinked/);
  const script = join(project, 'addons/openfilm/shot.gd');
  await writeFile(script, '# local change');
  await assert.rejects(call('inspect_shot', { scene }), /shot\.gd.*create_project.*\.uid/);
  assert.equal(await readFile(script, 'utf8'), '# local change');
});

test('live Godot markers block batch calls and a session cannot operate another project or PID', async t => {
  const { call, project, file, root } = await fixture(t);
  await call('create_project');
  await writeFile(file, payload);
  const dir = join(project, '.godot');
  await mkdir(dir);
  const lock = join(dir, 'openfilm-' + process.pid + '.lock');
  await writeFile(lock, JSON.stringify({ project, pid: process.pid }));
  await assert.rejects(call('inspect_shot', { scene }), /already open/);
  const session = randomBytes(16).toString('hex');
  const temp = join(tmpdir(), 'openfilm-studio-' + session);
  await mkdir(temp);
  t.after(() => rm(temp, { recursive: true, force: true }));
  const ready = join(temp, 'ready.json');
  const state = { session, project, pid: process.pid, launched: true, connector: 'godot' };
  await writeFile(ready, JSON.stringify({ ...state, project: root }));
  await assert.rejects(call('inspect_shot', { scene, session }), /wrong project/);
  await writeFile(ready, JSON.stringify({ ...state, launched: false }));
  await assert.rejects(call('close_editor', { session }), /started by OpenFilm/);
  await writeFile(ready, JSON.stringify(state));
  await writeFile(lock, JSON.stringify({ project, pid: 0 }));
  await assert.rejects(call('close_editor', { session }), /Invalid Godot editor lock/);
  await rm(lock);
  await assert.rejects(call('close_editor', { session }), /no matching project lock/);
});

test('Godot rejects mismatched reports, backs up original scene bytes and keeps backups out of the editor', async t => {
  const { call, project, root, file } = await fixture(t);
  await call('create_project');
  await writeFile(file, payload);
  for (const invalid of [{ project: root }, { job_id: 'x' }, { source: 'editor' }, { action: 'edit_shot' }, { scene: 'res://Other.tscn' }]) {
    await assert.rejects(call('inspect_shot', { scene }, stub(() => invalid)), /Unexpected Godot/);
  }
  const backups = join(project, 'OpenFilmBackups');
  const edited = await call('edit_shot', shot, stub(async () => {
    const [take] = (await readdir(backups)).filter(item => item.startsWith('take-'));
    assert.equal(await readFile(join(backups, '.gdignore'), 'utf8'), '');
    assert.equal(await readFile(join(backups, take, name), 'utf8'), payload);
    await writeFile(file, 'second take');
  }));
  assert.equal(dirname(edited.backup), backups);
  await assert.rejects(call('edit_shot', shot, stub(() => ({ error: 'scene rejected' }))), /scene rejected.*backup/);
  assert.equal(await readFile(join(edited.backup, name), 'utf8'), payload);
  assert.equal(await readFile(file, 'utf8'), 'second take');
});

test('junctions cannot redirect project locks or backup files', async t => {
  const { root, project, file, call } = await fixture(t);
  await call('create_project');
  await writeFile(file, payload);
  const external = join(root, 'external');
  await mkdir(external);
  for (const key of ['OpenFilmBackups', '.godot']) {
    await symlink(external, join(project, key), process.platform === 'win32' ? 'junction' : 'dir');
    await assert.rejects(call('edit_shot', shot), /unlinked/);
    assert.deepEqual(await readdir(external), []);
  }
});

test('render rejects previous takes and requests a real display driver even when FFmpeg is absent', async t => {
  const { root, file, call } = await fixture(t);
  await call('create_project');
  await writeFile(file, payload);
  const output = join(root, 'assets', 'take.mp4');
  await mkdir(dirname(output));
  await writeFile(output, 'original');
  const render = { scene, output, width: 640, height: 360 };
  await assert.rejects(call('render_shot', render), /already exists/);
  assert.equal(await readFile(output, 'utf8'), 'original');
  // Stop in the editor stub before any executable is invoked.
  const previous = process.env.PATH;
  t.after(() => { if (previous === undefined) delete process.env.PATH; else process.env.PATH = previous; });
  process.env.PATH = root;
  for (const cmd of ['ffmpeg', 'ffprobe']) await writeFile(join(root, cmd + (process.platform === 'win32' ? '.exe' : '')), '');
  await assert.rejects(call('render_shot', { ...render, output: join(root, 'assets', 'new.mp4') }, stub(async (request, options) => {
    assert(!options.args.includes('--headless'));
    assert(options.args.includes('gl_compatibility'));
    assert.deepEqual(await readdir(request.output_dir), []);
    return { renderer: 'dummy', display: 'headless', gpu: 'placeholder', renderer_pid: process.pid };
  })), /did not confirm a GPU render/);
  assert.deepEqual(await readdir(dirname(output)), ['take.mp4']);
});
