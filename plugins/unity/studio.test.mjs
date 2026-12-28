import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { editorError, requireClosed, unityEnv } from './studio.mjs';
import { tools } from './tools.mjs';

const unityVersion = '2022.3.62f3c1';
const scene = 'Assets/Shots/预演 A.unity';
const assets = 'Assets/Shots/预演 A_OpenFilm';
const timeline = assets + '/Shot.playable';
const camera = { name: 'Wide', kind: 'camera' };
const shot = { scene, actors: [camera], cuts: [{ frame: 0, camera: camera.name }] };
const yaml = '%YAML 1.1\n%TAG !u! tag:unity3d.com,2011:\n--- !u!1 &42\nGameObject:\n  m_Name: Wide\n';
const linkDirectory = (target, path) => symlink(target, path, process.platform === 'win32' ? 'junction' : 'dir');

async function fixture(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'OpenFilm Unity 试片 ')));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const project = join(root, 'Unity Project');
  const ctx = {
    app: join(root, unityVersion, 'Editor/Unity.exe'), script: join(import.meta.dirname, 'OpenFilmInspect.cs'),
    signal: new AbortController().signal, runEditor: () => assert.fail('Unexpected Unity launch'),
  };
  const call = (name, fields = {}, options = {}) =>
    tools.find(t => t.name === name).run({ project, ...fields }, { ...ctx, ...options });
  return { root, project, call };
}

async function savedShot(t) {
  const fixtureData = await fixture(t);
  const { project, call } = fixtureData;
  await call('create_project');
  await mkdir(join(project, assets, 'Clips'), { recursive: true });
  const files = new Map([
    [scene, yaml], [scene + '.meta', 'scene metadata'], [assets + '.meta', 'folder metadata'],
    [timeline, 'Timeline'], [timeline + '.meta', 'Timeline metadata'], [assets + '/Clips.meta', 'clip folder metadata'],
    [assets + '/Clips/Wide.anim', 'animation'], [assets + '/Clips/Wide.anim.meta', 'animation metadata'],
  ]);
  for (const [file, data] of files) await writeFile(join(project, file), data);
  return { ...fixtureData, files };
}

test('new Unity templates match the editor, include the bridge and Timeline and never reuse a directory', async t => {
  const { project, call } = await fixture(t);
  await assert.rejects(call('create_project', { engine: '2022.3.62f3' }), /No verified match/);
  const result = await call('create_project');
  assert.equal(result.unityVersion, unityVersion);
  const manifest = JSON.parse(await readFile(join(project, 'Packages/manifest.json'), 'utf8'));
  assert.equal(manifest.dependencies['com.unity.timeline'], '1.7.7');
  assert.equal(manifest.dependencies['com.unity.modules.imageconversion'], '1.0.0');
  for (const name of ['OpenFilmInspect.cs', 'OpenFilmSession.cs', 'OpenFilmShot.cs']) {
    assert.deepEqual(await readFile(join(project, 'Assets/Editor', name)), await readFile(join(import.meta.dirname, name)));
  }
  const script = join(project, 'Assets/Editor/OpenFilmShot.cs');
  await writeFile(script, 'user changes');
  await assert.rejects(call('create_project'), /never overwritten/);
  await assert.rejects(call('create_shot', shot), /Missing or changed/);
  assert.equal(await readFile(script, 'utf8'), 'user changes');
});

test('scene creation rejects unsafe paths, leftover metadata and active Unity projects', async t => {
  const { project, call } = await fixture(t);
  await call('create_project');
  for (const path of ['Assets/Shots/../Bad.unity', 'Assets/Shots//Bad.unity', 'Assets/Other/Bad.unity',
    'Assets/Shots/NUL.unity', 'Assets/Shots/Mixed\\Bad.unity', 'Assets/Shots/X:Bad.unity']) {
    await assert.rejects(call('create_shot', { ...shot, scene: path }), /project-relative/);
  }
  await mkdir(dirname(join(project, scene)));
  await writeFile(join(project, scene + '.meta'), 'existing');
  await assert.rejects(call('create_shot', shot), /already exist/);
  assert.equal(await readFile(join(project, scene + '.meta'), 'utf8'), 'existing');
  await mkdir(join(project, 'Temp'));
  const lock = join(project, 'Temp/UnityLockfile');
  await writeFile(lock, 'locked');
  // Windows tells a lock in use from one left behind (below).
  if (process.platform !== 'win32') await assert.rejects(call('create_shot', shot), /Unity has locked/);
  assert.equal(await readFile(lock, 'utf8'), 'locked');
});

test('directory links cannot redirect a new scene or the contents of a shot backup', async t => {
  const { root, project, call } = await fixture(t);
  await call('create_project');
  const outside = join(root, 'other');
  await mkdir(outside);
  await linkDirectory(outside, join(project, 'Assets/Shots'));
  await assert.rejects(call('create_shot', shot), /junctions/);
  const saved = await savedShot(t);
  await linkDirectory(outside, join(saved.project, assets, 'Clips/linked'));
  await assert.rejects(saved.call('edit_shot', shot), /junctions/);
  assert.deepEqual(await readdir(outside), []);
});

test('an edit backs up the scene, Timeline, nested clips and metadata before invoking the editor', async t => {
  const { project, call, files } = await savedShot(t);
  const backupRoot = join(project, 'OpenFilmBackups');
  let input;
  const report = await call('edit_shot', shot, { runEditor: async ({ args, env }) => {
    input = env.OPENFILM_UNITY_INPUT;
    const request = JSON.parse(await readFile(input, 'utf8'));
    assert.equal(request.action, 'edit_shot');
    assert.ok(args.includes('-batchmode') && args.includes('-nographics') && args.includes('OpenFilmSession.Run'));
    const [take] = await readdir(backupRoot);
    for (const [file, data] of files) {
      assert.equal(await readFile(join(backupRoot, take, file.slice('Assets/Shots/'.length)), 'utf8'), data);
    }
    return { ...request, connector: 'unity', source: 'batch', unityVersion, timeline, bindings: [] };
  } });
  assert.equal(dirname(report.backup), backupRoot);
  assert.equal(await readFile(join(report.backup, basename(scene)), 'utf8'), yaml);
  await assert.rejects(readFile(input), { code: 'ENOENT' });
});

test('inspection and shot commands share the child-only Windows package manager fallback', async t => {
  const { root, call } = await savedShot(t);
  for (const key of ['ALLUSERSPROFILE', 'ProgramData']) {
    const value = process.env[key];
    t.after(() => { if (value === undefined) delete process.env[key]; else process.env[key] = value; });
  }
  process.env.ALLUSERSPROFILE = root;
  process.env.ProgramData = root;
  assert.deepEqual(unityEnv({}), {});
  delete process.env.ALLUSERSPROFILE;
  for (const invalid of ['../relative', '//host/share', '\\\\host\\share']) {
    process.env.ProgramData = invalid;
    assert.deepEqual(unityEnv({}), {});
  }
  process.env.ProgramData = root;
  for (const action of ['inspect_shot', 'inspect_scene']) {
    await assert.rejects(call(action, { scene }, { runEditor: async ({ env }) => {
      assert.equal(env.ALLUSERSPROFILE, process.platform === 'win32' ? root : undefined);
      assert.equal(process.env.ALLUSERSPROFILE, undefined);
      throw new Error('observed launch options');
    } }), /observed launch options/);
  }
});

test('compiler and launch diagnostics omit arbitrary Unity log output', () => {
  for (const [log, expected] of [
    ['Assets/Editor/OpenFilmSession.cs(2,44): error CS0246', /CS0246 in OpenFilmSession\.cs at 2,44/],
    ['Failed to resolve packages: The "path" argument must be of type string. Received undefined.', /ALLUSERSPROFILE/],
    ['another Unity instance', /already open/], ['UnauthorizedAccessException', /permissions/],
    ['executeMethod OpenFilmSession.Run failed', /editor method/],
  ]) {
    const message = editorError('private-user-id', log + ' private-client-detail');
    assert.match(message, expected);
    assert.doesNotMatch(message, /private-/);
  }
});

test('on Windows a lock left behind by an ended Unity does not lock the project, one in use does', async t => {
  const { project, call } = await fixture(t);
  await call('create_project');
  await mkdir(join(project, 'Temp'));
  const lock = join(project, 'Temp/UnityLockfile');
  await writeFile(lock, '');
  const check = (windows, running) => requireClosed(project, undefined, { windows, running: async () => running });
  await check(true, false);
  await assert.rejects(check(true, true), /Unity has locked/);
  await assert.rejects(check(false, false), /Unity has locked/);
  if (process.platform !== 'win32' && process.getuid() !== 0) {
    await chmod(lock, 0);
    await assert.rejects(check(true, false), /Unity has locked/);
  }
  assert.ok((await readdir(join(project, 'Temp'))).includes('UnityLockfile'));
});
