import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { editorPaths, matchesExecutable, tools, validReport } from './tools.mjs';

async function folder(t) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'openfilm 双机位 ')));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

const inspect = tools.find(t => t.name === 'inspect_scene');
const scene = 'res://双机位 预演.tscn';
const content = '[gd_scene format=3]\n[node name="Stage" type="Node3D"]\n';
async function fixture(t) {
  const project = await folder(t);
  const file = join(project, scene.slice(6));
  await writeFile(join(project, 'project.godot'), 'config_version=5\n[application]\nrun/main_scene="' + scene + '"\n');
  await writeFile(file, content);
  const report = { connector: 'godot', project, scene, editorVersion: '4.8-stable (official)', source: 'headless',
    root: { name: 'Stage', type: 'Node3D' }, animationPlayers: [], warnings: [],
    cameras: [{ name: 'Wide', path: 'Rig/Wide', type: 'Camera3D', fov: 66 }] };
  return { project, file, report };
}

test('Windows discovery prefers newer stable binaries and excludes console wrappers from automatic launch', async t => {
  const home = await folder(t);
  const names = ['Godot_v4.8-stable_win64.exe', 'Godot_v4.10-stable_win64.exe', 'Godot_v4.10-stable_win64_console.exe'];
  for (const name of names) {
    assert(matchesExecutable(name));
    await writeFile(join(home, name), '');
  }
  const mono = 'Godot_v4.7-stable_mono_win64';
  await mkdir(join(home, mono));
  await writeFile(join(home, mono, mono + '.exe'), '');
  for (const name of ['NotGodot.exe', 'Godot_v3.6-stable_win64.exe', 'Godot.bat', 'Godot.exe.exe', 'Godot_v4.9-beta_win64.exe']) {
    assert(!matchesExecutable(name));
    await writeFile(join(home, name), '');
  }
  assert.deepEqual(await editorPaths({ GODOT_HOME: home }), [join(home, names[1]), join(home, names[0]), join(home, mono, mono + '.exe')]);
});

test('only approved headless inspection can launch Godot and the script and arguments are fixed', async t => {
  const { project, report } = await fixture(t);
  const script = join(project, 'inspector.gd');
  assert.equal(inspect.readOnly, false);
  const result = await inspect.run({ project }, { script, runEditor: async options => {
    assert.deepEqual(options, { args: ['--headless', '--path', project, '--script', script], env: { OPENFILM_SCENE: scene } });
    return report;
  } });
  assert.deepEqual(result, report);
  assert(validReport({ ...report, source: 'editor' }));
  assert(!validReport({ ...report, cameras: [null] }));
  assert(!validReport({ ...report, animationPlayers: [{}] }));
  assert(!validReport({ ...report, editorVersion: '3.6' }));
});

test('bad paths and malformed text or binary headers fail before launch', async t => {
  const { project, file } = await fixture(t);
  let launched = false;
  const ctx = { runEditor: async () => { launched = true; } };
  await writeFile(file, 'invalid');
  await writeFile(join(project, 'bad.scn'), 'invalid');
  for (const target of [scene, 'res://bad.scn', 'res://../escape.tscn', 'res://missing.tscn', 'res://test.gd']) {
    await assert.rejects(inspect.run({ project, scene: target }, ctx));
  }
  assert.equal(launched, false);
});

test('discard wrong editor, scene and project reports and reject a scene modified during inspection', async t => {
  const { project, report, file } = await fixture(t);
  for (const patch of [{ source: 'editor' }, { scene: 'res://wrong.tscn' }, { project: tmpdir() }, { editorVersion: '3.6' }]) {
    await assert.rejects(inspect.run({ project }, { runEditor: async () => ({ ...report, ...patch }) }), /Discarding/);
  }
  await assert.rejects(inspect.run({ project }, { runEditor: async () => {
    await writeFile(file, content.replace('Stage', 'Other'));
    return report;
  } }), /changed during inspection/);
  await writeFile(file, content);
  assert.deepEqual(await inspect.run({ project }, { runEditor: async () => report }), report);
});
