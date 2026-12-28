import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runEditor } from 'openfilm/project-tools';
import { tools } from './tools.mjs';

const offline = tools.find((t) => t.name === 'inspect_project');
const editor = tools.find((t) => t.name === 'inspect_scene');
const script = join(import.meta.dirname, 'OpenFilmInspect.cs');
const scene = 'Assets/Scenes/测试 camera.unity';
const guid = 'abcdef0123456789abcdef0123456789';
const yaml = [
  '%YAML 1.1', '%TAG !u! tag:unity3d.com,2011:',
  '--- !u!20 &31', 'Camera:', '  m_GameObject: {fileID: 9223372036854775800}',
  '  m_Enabled: 1', '  field of view: 42.5', '  orthographic: 0', '  m_Depth: -1',
  '--- !u!1 &9223372036854775800', 'GameObject:', '  m_Name: "\\u6444\\u50cf Camera"',
  '--- !u!320 &33', 'PlayableDirector:', '  m_GameObject: {fileID: 9223372036854775800}',
  '  m_Enabled: 0', '  m_PlayableAsset: {fileID: 1, guid: ' + guid + ', type: 2}',
  '--- !u!95 &32', 'Animator:', '  m_GameObject: {fileID: 9223372036854775800}', '  m_Enabled: 1',
  '  m_Controller: {fileID: 0}', '--- !u!1001 &35', 'PrefabInstance:',
].join('\r\n');

async function fixture(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'of-unity-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const project = join(root, '演示 project');
  const settings = join(project, 'ProjectSettings');
  const companion = join(project, 'Assets', 'Editor', 'OpenFilmInspect.cs');
  await mkdir(settings, { recursive: true });
  await mkdir(join(project, 'Assets', 'Scenes'), { recursive: true });
  await writeFile(join(settings, 'ProjectVersion.txt'), '\uFEFFm_EditorVersion: 2022.3.62f3c1\r\n');
  await writeFile(join(project, scene), yaml);
  const app = join(root, 'Hub', 'Editor', '2022.3.62f3c1', 'Editor', 'Unity.exe');
  return { root, project, companion, app, settings };
}

test('offline checks preserve build order, large IDs and Unicode without writes', async (t) => {
  const { project, settings } = await fixture(t);
  assert.equal(offline.readOnly, true);
  assert.equal((await offline.run({ project })).hasBuildSettings, false);
  await writeFile(join(settings, 'EditorBuildSettings.asset'), [
    '%YAML 1.1', 'EditorBuildSettings:', '  m_Scenes:', '  - enabled: 1', '    path: "' + scene + '"',
    '    guid: ' + guid, '  - enabled: 0', '    path: Assets/Old.unity', '    guid: ' + guid,
    '  m_configObjects: {}', '    path: Not a build scene',
  ].join('\r\n'));
  const result = await offline.run({ project, scene });
  assert.equal(result.unityVersion, '2022.3.62f3c1');
  assert.deepEqual(result.buildScenes, [{ path: scene, enabled: true, guid }, { path: 'Assets/Old.unity', enabled: false, guid }]);
  assert.deepEqual(result.cameras, [{ gameObjectId: '9223372036854775800', enabled: true,
    name: '摄像 Camera', depth: -1, fieldOfView: 42.5, orthographic: false }]);
  assert.equal(result.directors[0].assetGuid, guid);
  assert.equal(result.directors[0].enabled, false);
  assert.equal(result.animators[0].controllerGuid, null);
  assert.equal(result.prefabInstances, 1);
  assert.deepEqual(await offline.run({ project, scene: join(project, scene) }), result);
  assert.deepEqual(await readdir(join(project, 'Assets')), ['Scenes']);
  assert.equal(await readFile(join(project, scene), 'utf8'), yaml);
});

test('invalid inputs, binary scenes and foreign directories are rejected', async (t) => {
  const { root, project, settings } = await fixture(t);
  for (const bad of ['outside.unity', 'Assets/../other.unity', 'Assets/x.exe', null, false, '']) {
    await assert.rejects(offline.run({ project, scene: bad }));
  }
  await assert.rejects(offline.run({ project: '../project' }), /absolute local path/);
  await writeFile(join(project, scene), Buffer.of(0, 1, 2));
  await assert.rejects(offline.run({ project, scene }), /text-serialized/);
  const outside = join(root, 'external');
  await mkdir(outside);
  await writeFile(join(outside, 'Shot.unity'), yaml);
  await symlink(outside, join(project, 'Assets', 'external'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(offline.run({ project, scene: 'Assets/external/Shot.unity' }), /inside the Unity project/);
  await writeFile(join(settings, 'ProjectVersion.txt'), 'unrelated');
  await assert.rejects(offline.run({ project }), /editor version/);
});

test('saved Timeline inspection follows ordered children, clips and muted tracks without an editor', async (t) => {
  const { project } = await fixture(t);
  const timeline = 'Assets/Sequence.playable';
  const contents = [
    '%YAML 1.1', '--- !u!114 &30', 'MonoBehaviour:', '  m_Name: Shot A',
    '  m_Muted: 1', '  m_Children: []', '  m_Clips:', '  - m_Version: 1',
    '    m_Start: 3.25', '    m_Duration: 0.75', '    m_DisplayName: "One: two"',
    '--- !u!114 &1', 'MonoBehaviour:', '  m_Name: Test sequence', '  m_Tracks:',
    '  - {fileID: -9223372036854775800}', '  m_EditorSettings:', '    m_Framerate: 29.97',
    '--- !u!114 &-9223372036854775800', 'MonoBehaviour:', '  m_Name: Group',
    '  m_Children:', '  - {fileID: 30}', '  m_Clips: []',
  ].join('\r\n');
  await writeFile(join(project, timeline), contents);
  const result = await offline.run({ project, scene, timeline });
  assert.equal(result.cameras.length, 1);
  assert.equal(result.timeline.frameRate, 29.97);
  assert.equal(result.timeline.clipCount, 1);
  assert.deepEqual(result.timeline.tracks.map((track) => track.name), ['Group', 'Shot A']);
  const [, shot] = result.timeline.tracks;
  assert.equal(shot.parentId, '-9223372036854775800');
  assert.equal(shot.muted, true);
  assert.deepEqual(shot.clips, [{ name: 'One: two', start: 3.25, duration: 0.75 }]);
  await assert.rejects(offline.run({ project, timeline: scene }), /timeline path/);
  await writeFile(join(project, timeline), contents.replace('fileID: 30', 'fileID: -9223372036854775800'));
  await assert.rejects(offline.run({ project, timeline }), /repeated track/);
  await writeFile(join(project, timeline), yaml);
  await assert.rejects(offline.run({ project, timeline }), /Timeline asset/);
});

test('director bindings use both the Timeline GUID and track ID and never treat asset references as local cameras', async (t) => {
  const { project } = await fixture(t);
  const timeline = 'Assets/Cameras.playable';
  const old = 'f'.repeat(32);
  const bindings = [
    '  m_SceneBindings:',
    '  - key: {fileID: 80, guid: ' + old + ', type: 2}', '    value: {fileID: 32}',
    '  - key: {fileID: 80, guid: ' + guid + ', type: 2}', '    value: {fileID: 31}',
    '  - key: {fileID: 81, guid: ' + guid + ', type: 2}', '    value: {fileID: 0}',
    '  - key: {fileID: 82, guid: ' + guid + ', type: 2}', '    value: {fileID: 31, guid: ' + old + ', type: 3}',
  ];
  await writeFile(join(project, scene), yaml.replace('--- !u!95', [...bindings, '--- !u!95'].join('\r\n')));
  await writeFile(join(project, timeline), [
    '%YAML 1.1', '--- !u!114 &1', 'MonoBehaviour:', '  m_Tracks:', '  - {fileID: 80}',
    '--- !u!114 &80', 'MonoBehaviour:', '  m_Name: Shot A', '  m_Clips: []',
  ].join('\n'));
  const read = () => offline.run({ project, scene, timeline });
  assert.equal((await read()).directors[0].bindings[0].trackName, undefined);
  await writeFile(join(project, timeline + '.meta'), 'guid: ' + old);
  assert.equal((await read()).directors[0].bindings[0].trackName, undefined);
  await writeFile(join(project, timeline + '.meta'), 'guid: ' + guid + '\r\n');
  const result = await read();
  assert.equal(result.timeline.guid, guid);
  assert.deepEqual(result.directors[0].bindings, [
    { trackId: '80', targetId: '31', targetGuid: null, targetName: '摄像 Camera', targetType: 'Camera', trackName: 'Shot A' },
    { trackId: '81', targetId: null, targetGuid: null, trackName: null },
    { trackId: '82', targetId: '31', targetGuid: old, trackName: null },
  ]);
});

test('batch refuses missing or changed companions and never installs a script', async (t) => {
  const { project, app, companion } = await fixture(t);
  const ctx = { app, script, runEditor: () => assert.fail('must not launch') };
  assert.equal(editor.readOnly, false);
  await assert.rejects(editor.run({ project, scene }, { ...ctx, app: null }), /licensed/);
  await assert.rejects(editor.run({ project }, ctx), /scene path/);
  await assert.rejects(editor.run({ project, scene }, ctx), /trusted project copy/);
  assert.deepEqual(await readdir(join(project, 'Assets')), ['Scenes']);
  await mkdir(join(project, 'Assets/Editor'));
  await writeFile(companion, 'unrelated');
  await assert.rejects(editor.run({ project, scene }, ctx), /trusted project copy/);
  assert.equal(await readFile(companion, 'utf8'), 'unrelated');
});

test('batch rejects mismatched and unknown editor versions before launch', async (t) => {
  const { root, project, app, companion } = await fixture(t);
  await mkdir(join(project, 'Assets/Editor'));
  await copyFile(script, companion);
  for (const bad of [join(root, 'Editor', 'Unity.exe'), app.replace('2022.3.62f3c1', '2022.3.62f3')]) {
    await assert.rejects(editor.run({ project, scene }, {
      app: bad, script, runEditor: () => assert.fail('must not launch'),
    }), /No verified match for Unity 2022\.3\.62f3c1.*UNITY_EDITOR_PATH/);
  }
});

test('unrecognized .unity files cannot be imported as empty scenes by the editor', async (t) => {
  const { project, app, companion } = await fixture(t);
  await mkdir(join(project, 'Assets/Editor'));
  await copyFile(script, companion);
  const file = join(project, scene);
  const ctx = { app, script, runEditor: () => assert.fail('must reject before import') };
  const prefix = '%YAML 1.1\n%TAG !u! tag:unity3d.com,2011:\n--- !u!1 &42\n';
  for (const bytes of [
    '', '\n  ', 'not a Unity scene file', prefix + 'not a Unity object\n', prefix + 'GameObject:\n',
    yaml + '\0', Buffer.alloc(64), Buffer.from('000000000000000000000016', 'hex'),
  ]) {
    await writeFile(file, bytes);
    await assert.rejects(editor.run({ project, scene }, ctx), /scene header.*not started/);
    await assert.rejects(offline.run({ project, scene }), /text-serialized/);
    assert.deepEqual(await readFile(file), Buffer.from(bytes));
  }
});

test('batch accepts a serialized file envelope and rejects truncated data or incorrect offsets', async (t) => {
  const { project, app, companion } = await fixture(t);
  await mkdir(join(project, 'Assets/Editor'));
  await copyFile(script, companion);
  const file = join(project, scene);
  const ctx = { app, script, runEditor: async () => ({ scene }) };
  for (const version of [17, 22]) {
    const bytes = Buffer.alloc(128);
    bytes.writeUInt32BE(version, 8);
    if (version === 22) {
      bytes.writeUInt32BE(32, 20);
      bytes.writeBigUInt64BE(128n, 24);
      bytes.writeBigUInt64BE(80n, 32);
    } else {
      bytes.writeUInt32BE(32, 0);
      bytes.writeUInt32BE(128, 4);
      bytes.writeUInt32BE(64, 12);
    }
    await writeFile(file, bytes);
    assert.equal((await editor.run({ project, scene }, ctx)).scene, scene);
    await writeFile(file, bytes.subarray(0, 127));
    await assert.rejects(editor.run({ project, scene }, ctx), /scene header/);
    bytes.writeUInt32BE(2, version === 22 ? 36 : 12);
    await writeFile(file, bytes);
    await assert.rejects(editor.run({ project, scene }, ctx), /scene header/);
  }
});

test('a stale report or a scene changed during import cannot pass a batch inspection', async (t) => {
  const { project, app, companion } = await fixture(t);
  await mkdir(join(project, 'Assets/Editor'));
  await copyFile(script, companion);
  const file = join(project, scene);
  await writeFile(file, '\uFEFF' + yaml);
  for (const result of [{ scene: 'Assets/Other.unity' }, { scene, unityVersion: '6000.0.1f1' }]) {
    await assert.rejects(editor.run({ project, scene }, { app, script, runEditor: async () => result }), /different scene or editor/);
  }
  await assert.rejects(editor.run({ project, scene }, {
    app, script, runEditor: async () => {
      await writeFile(file, '\uFEFF' + yaml.replace('42.5', '31.5'));
      return { scene };
    },
  }), /changed during inspection/);
  // Do not overwrite an edit made concurrently by the user.
  assert.match(await readFile(file, 'utf8'), /31\.5/);
});

test('a missing Unity license gives an actionable message without exposing client logs', async (t) => {
  const { project, app, companion } = await fixture(t);
  await mkdir(join(project, 'Assets/Editor'));
  await copyFile(script, companion);
  for (const stream of ['stdout', 'stderr']) {
    await assert.rejects(editor.run({ project, scene }, {
      app, script, runEditor: ({ exitMessage }) => runEditor({ executable: 'Unity.exe' }, process.execPath, {
        exitMessage,
        args: ['-e', `process.${stream}.write('No valid Unity Editor license found. Please activate your license.');` +
          "console.error('x'.repeat(1200) + 'private-client-detail');process.exitCode=1;"],
      }, new AbortController().signal),
    }), (error) => {
      assert.match(error.message, /Unity Hub.*Licenses.*If eligible.*Get a free personal license.*no serial number.*inspect_project/);
      assert.doesNotMatch(error.message, /private-client-detail/);
      return true;
    });
  }
});

test('batch chooses the matching editor and passes the verified scene out of band', async (t) => {
  const { project, app, companion } = await fixture(t);
  await mkdir(join(project, 'Assets/Editor'));
  await copyFile(script, companion);
  const newest = app.replace('2022.3.62f3c1', '6000.3.0f1');
  const report = { connector: 'unity', scene };
  let calls = 0;
  const result = await editor.run({ project, scene: join(project, scene) }, {
    app: newest, candidates: [newest, app], script,
    runEditor: async (options) => {
      calls++;
      assert.equal(options.app, app);
      assert.equal(options.cwd, project);
      assert.deepEqual(options.env, { OPENFILM_SCENE: scene });
      assert.deepEqual(options.args, ['-batchmode', '-nographics', '-quit', '-projectPath', project,
        '-executeMethod', 'OpenFilmInspect.Run', '-logFile', '-']);
      return report;
    },
  });
  assert.equal(calls, 1);
  assert.equal(result, report);
});
