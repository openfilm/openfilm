import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { editorPaths, tools } from './tools.mjs';

const projectTool = tools.find((t) => t.name === 'inspect_project');
const sequenceTool = tools.find((t) => t.name === 'inspect_sequence');
const editor = (root, version) => join(root, version, 'Engine', 'Binaries', 'Win64', 'UnrealEditor-Cmd.exe');

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'OpenFilm UE 试片 '));
  t.after(() => rm(root, { recursive: true, force: true }));
  const project = join(root, 'Short Film.uproject');
  await writeFile(project, '\uFEFF' + JSON.stringify({
    FileVersion: 3, EngineAssociation: '5.6', Modules: [{ Name: 'Shots' }],
    Plugins: [{ Name: 'SequencerScripting', Enabled: true }, { Name: 'Disabled', Enabled: false }],
  }));
  return { root, project };
}

test('Epic per-user and legacy inventories ignore incomplete installs, non-engine records and launch commands', async (t) => {
  const { root } = await fixture(t);
  const v2 = join(root, 'com.epicgames.eglv2');
  const legacy = join(root, 'Epic', 'UnrealEngineLauncher');
  const custom = join(root, '用户目录', 'Epic Games', 'UE_5.8');
  const partial = join(root, 'Epic Games', 'UE_5.9');
  await mkdir(partial, { recursive: true });
  await mkdir(legacy, { recursive: true });
  await mkdir(v2);
  await writeFile(join(legacy, 'LauncherInstalled.dat'), JSON.stringify({
    InstallationList: [{ AppName: 'UE_5.6', InstallLocation: join(root, 'UE_5.6') }],
  }));
  const entry = { namespace: 'ue', platform: 'Windows', artifactId: 'UE_5.8', dir: custom,
    complete: true, launchExecutable: 'ignored.exe', launchCommand: 'ignored' };
  const records = [
    { ...entry, dir: partial, artifactId: 'UE_5.9', complete: false },
    { ...entry, dir: join(root, 'game'), namespace: 'other' },
    { ...entry, dir: '//host/share' }, { ...entry, dir: '../unsafe' },
    { ...entry, dir: join(root, 'unknown'), complete: 'false' }, entry,
  ];
  const manifest = join(v2, 'installations.jsonl');
  await writeFile(manifest, '\uFEFF' + records.map((r) => JSON.stringify(r)).join('\r\n') + '\r\n{');
  const env = { ProgramFiles: root, ProgramData: root, LOCALAPPDATA: root };
  const paths = await editorPaths(env);
  assert.equal(paths.length, 2);
  assert.ok(paths.includes(editor(root, 'UE_5.6')));
  assert.ok(paths.includes(editor(join(root, '用户目录', 'Epic Games'), 'UE_5.8')));
});

test('offline inspection distinguishes declared settings from map files and leaves the descriptor unchanged', async (t) => {
  const { root, project } = await fixture(t);
  const original = await readFile(project);
  await mkdir(join(root, 'Config'));
  await writeFile(join(root, 'Config', 'DefaultEngine.ini'), [
    '[/Script/EngineSettings.GameMapsSettings]', 'GameDefaultMap=/Game/Old', ';GameDefaultMap=/Game/Ignored',
    'GameDefaultMap = "/Game/Maps/Intro.Intro"', 'EditorStartupMap=/Game/Preview.Preview',
    '[Other]', 'GameDefaultMap=/Game/Other',
  ].join('\r\n'));
  const maps = join(root, 'Content', 'Maps');
  await mkdir(maps, { recursive: true });
  await writeFile(join(maps, 'Intro.umap'), '');
  await writeFile(join(maps, 'Shot.uasset'), '');
  assert.equal(projectTool.readOnly, true);
  const result = await projectTool.run({ project });
  assert.equal(result.engine_association, '5.6');
  assert.deepEqual(result.modules, ['Shots']);
  assert.deepEqual(result.plugins, [{ name: 'SequencerScripting', enabled: true }, { name: 'Disabled', enabled: false }]);
  assert.deepEqual(result.maps, { GameDefaultMap: '/Game/Maps/Intro.Intro', EditorStartupMap: '/Game/Preview.Preview' });
  assert.deepEqual(result.map_assets, ['/Game/Maps/Intro']);
  assert.equal(result.truncated, false);
  assert.deepEqual(await readFile(project), original);
});

test('a minimal descriptor works without Content, Config, an engine association or an editor', async (t) => {
  const { project } = await fixture(t);
  await writeFile(project, '{"FileVersion":3}');
  const result = await projectTool.run({ project });
  assert.deepEqual([result.engine_association, result.maps, result.map_assets, result.plugins], [null, {}, [], []]);
  await assert.rejects(sequenceTool.run({ project, sequence: '/Game/Shot' }, { app: null }), /UnrealEditor-Cmd/);
});

test('invalid projects and non-asset inputs fail before an editor can launch', async (t) => {
  const { project } = await fixture(t);
  const ctx = { app: 'UnrealEditor-Cmd.exe', runEditor: () => assert.fail('unexpected editor launch') };
  for (const sequence of ['Shot', '/Game/../Shots', '/Game/Shot.uasset', '/Game/Shot.Other', '/Game/Shot -exec=bad', '/Game/Shot\n', '/Engine/Shot']) {
    await assert.rejects(sequenceTool.run({ project, sequence }, ctx), /asset path/);
  }
  for (const path of ['Demo.uproject', '//host/share/x.uproject', project + '.ini']) {
    await assert.rejects(projectTool.run({ project: path }), /local/);
  }
  for (const text of ['{', '{}', '{"FileVersion":3,"Plugins":[{}]}']) {
    await writeFile(project, text);
    await assert.rejects(projectTool.run({ project }), /Invalid/);
    await assert.rejects(sequenceTool.run({ project, sequence: '/Game/Shot' }, ctx), /Invalid/);
  }
});

test('the native tool is marked as a write and keeps user input out of Python code', async (t) => {
  const { project, root } = await fixture(t);
  assert.equal(sequenceTool.readOnly, false);
  const script = join(root, 'openfilm_inspect.py');
  for (const sequence of ['/Game/镜头/航拍', '/Game/Cinematics/AB.AB']) {
    const ctx = { app: editor(root, 'UE_5.6'), script, requireClosed: async () => {}, runEditor: async (options) => options };
    const { args, env, cwd, exitMessage } = await sequenceTool.run({ project, sequence }, ctx);
    const log = 'LogPython: Error: Expected a Level Sequence at ' + sequence + '\n' + 'other editor logs'.repeat(150);
    assert.match(exitMessage(log, ''), /Content Browser/);
    assert.match(exitMessage('', log), /Content Browser/);
    assert.equal(exitMessage('Another error', ''), undefined);
    assert.equal(args[0], project);
    assert.ok(args.includes('-run=pythonscript') && args.includes('-unattended'));
    assert.ok(args.find((a) => a.startsWith('-script=')).includes('OPENFILM_UE_SCRIPT'));
    assert.ok(args.every((a) => !a.includes(sequence) && !a.includes(script)));
    assert.deepEqual(env, { OPENFILM_UE_SCRIPT: script, OPENFILM_UE_SEQUENCE: sequence });
    assert.equal(cwd, root);
  }
});

test('multiple editors use the project version, with build metadata taking precedence over directory names', async (t) => {
  const { project, root } = await fixture(t);
  const first = editor(root, 'UE_5.10');
  const second = editor(root, 'UE_5.6');
  const third = editor(root, 'Other installation');
  const args = { project, sequence: '/Game/Test' };
  const ctx = { app: first, candidates: [first, second, third], requireClosed: async () => {}, runEditor: async ({ app }) => app };
  assert.equal(await sequenceTool.run(args, ctx), second);
  for (const [name, minor] of [['UE_5.6', 5], ['Other installation', 6]]) {
    const dir = join(root, name, 'Engine', 'Build');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'Build.version'), JSON.stringify({ MajorVersion: 5, MinorVersion: minor }));
  }
  assert.equal(await sequenceTool.run(args, ctx), third);
  await assert.rejects(sequenceTool.run(args, { ...ctx, candidates: [first, second] }), /needs Unreal Engine 5\.6/);
});

test('a source build requires an explicit override, which cannot override a known mismatch', async (t) => {
  const { project, root } = await fixture(t);
  const saved = process.env.UNREAL_EDITOR_CMD;
  t.after(() => { if (saved === undefined) delete process.env.UNREAL_EDITOR_CMD; else process.env.UNREAL_EDITOR_CMD = saved; });
  const app = editor(root, 'UE_5.5');
  const ctx = { app, candidates: [app], requireClosed: async () => {}, runEditor: async (options) => options.app };
  const args = { project, sequence: '/Game/Test' };
  process.env.UNREAL_EDITOR_CMD = app;
  await assert.rejects(sequenceTool.run(args, ctx), /needs Unreal Engine 5\.6/);
  for (const association of ['', '{CUSTOM-GUID}']) {
    await writeFile(project, JSON.stringify({ FileVersion: 3, EngineAssociation: association }));
    delete process.env.UNREAL_EDITOR_CMD;
    await assert.rejects(sequenceTool.run(args, ctx), /UNREAL_EDITOR_CMD/);
    process.env.UNREAL_EDITOR_CMD = app;
    assert.equal(await sequenceTool.run(args, ctx), app);
  }
});
