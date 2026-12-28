import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { encode, renderMovie, checkSession, exists, withProjectLock } from 'openfilm/project-studio';
import { backupShot, createProject, packagesFor } from './project.mjs';
import { requestShot, script } from './session.mjs';
import { validate } from './shot.mjs';

const paths = { map: '/Game/舞台/Studio', sequence: '/Game/镜头/Cut' };
const ref = { ...paths, project: join(tmpdir(), '试片 A', 'Demo.uproject') };
const camera = { name: '机位 A', kind: 'camera', focal_length: 35 };
const cube = { name: 'Cube', kind: 'cube' };
const key = frame => ({ frame, location: [0, 1, 2] });
const cut = frame => ({ frame, camera: camera.name });
const create = { ...ref, actors: [camera, cube], cuts: [cut(0)] };
const fps = { numerator: 24000, denominator: 1001 };
const directoryLink = (target, path) => symlink(target, path, process.platform === 'win32' ? 'junction' : 'dir');

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'OpenFilm UE 镜头 '));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const folder = join(root, 'Test Project');
  return { root, folder, project: join(folder, 'Demo.uproject') };
}

test('nested shot validation rejects unknown fields, missing members and malformed vectors at their exact path', () => {
  const actor = { ...cube, keys: [key(0), key(47)], color: [0, 100, 255] };
  validate('create_shot', { ...create, actors: [camera, actor], fps });
  for (const [fields, error] of [
    [{ actors: [null] }, /Invalid create_shot\.actors\[0\]/],
    [{ actors: [{ name: 'Only' }] }, /Missing create_shot\.actors\[0\]\.kind/],
    [{ actors: [{ ...actor, script: 'unexpected' }] }, /Unknown field create_shot\.actors\[0\]\.script/],
    [{ actors: [{ ...actor, keys: [{ frame: 0 }] }] }, /keys\[0\]\.location/],
    [{ actors: [{ ...actor, keys: [{ ...key(0), extra: true }] }] }, /keys\[0\]\.extra/],
    [{ actors: [{ ...actor, keys: [{ ...key(0), rotation: [0, 1] }] }] }, /keys\[0\]\.rotation/],
    [{ actors: [{ ...actor, location: [0, Infinity, 0] }] }, /location\[1\]/],
    [{ actors: [{ ...actor, color: [0, 256, 1] }] }, /color\[1\]/],
    [{ cuts: [{ ...cut(0), extra: true }] }, /cuts\[0\]\.extra/],
    [{ cuts: [{ frame: 0 }] }, /cuts\[0\]\.camera/],
    [{ fps: { ...fps, units: 'fps' } }, /fps\.units/],
    [{ fps: { ...fps, denominator: 0 } }, /fps\.denominator/],
    [{ fps: { numerator: 241, denominator: 1 } }, /frame rate/],
  ]) assert.throws(() => validate('create_shot', { ...create, ...fields }), error);
});

test('actor identities, type-specific fields and asset package boundaries are enforced', () => {
  for (const [actor, error] of [
    [{ ...cube, name: camera.name.toLowerCase() }, /Duplicate/],
    [{ ...cube, name: 'OF_Sequence' }, /reserved/],
    [{ ...cube, name: 'Bad/Name' }, /name/],
    [{ ...cube, scale: [1, 0, 1] }, /nonzero/],
    [{ ...cube, keys: [{ ...key(0), scale: [0, 1, 1] }] }, /nonzero/],
    [{ ...cube, kind: 'mesh' }, /mesh asset path/],
    [{ ...cube, material: '/Game/Mat', color: [0, 0, 0] }, /material or a color/],
    [{ ...cube, mesh: '/Engine/BasicShapes/Cube' }, /Incompatible/],
    [{ ...cube, intensity: 0 }, /Incompatible/],
    [{ ...cube, focal_length: 35 }, /Incompatible/],
    [{ ...cube, kind: 'camera', focal_length: 3 }, /focal_length/],
    [{ ...cube, kind: 'camera', color: [1, 2, 3] }, /Incompatible/],
    [{ ...cube, kind: 'point_light', material: '/Game/Mat' }, /Incompatible/],
  ]) assert.throws(() => validate('create_shot', { ...create, actors: [camera, actor] }), error);
  for (const map of ['/Engine/Map', paths.sequence.toLowerCase(), '/Game/../Map', '/Game/Map.umap']) {
    assert.throws(() => validate('inspect_shot', { ...ref, map }), /map|package/);
  }
  assert.throws(() => validate('create_shot', { ...create, actors: Array(257).fill(camera) }), /Invalid .*actors/);
});

test('cuts and keys respect zero-based playback, declared lengths, and edit semantics', () => {
  const keyed = keys => ({ ...create, actors: [camera, { ...cube, keys }] });
  validate('create_shot', { ...keyed([key(0), key(2)]), frames: 3, cuts: [cut(0), cut(2)] });
  assert.throws(() => validate('create_shot', keyed(Array(4097).fill(key(0)))), /Invalid .*keys/);
  for (const cuts of [[], Array(1025).fill(cut(0))]) {
    assert.throws(() => validate('create_shot', { ...create, cuts }), /Invalid .*cuts/);
  }
  for (const frames of [[48], [1, 1], [4, 3], [-1], [1.5]]) {
    assert.throws(() => validate('create_shot', keyed(frames.map(key))), /frame/);
    assert.throws(() => validate('create_shot', { ...create, cuts: [cut(0), ...frames.map(cut)] }), /frame/);
  }
  assert.throws(() => validate('create_shot', { ...keyed([key(3)]), frames: 3 }), /within the shot/);
  assert.throws(() => validate('create_shot', { ...create, cuts: [cut(1)] }), /frame zero/);
  assert.throws(() => validate('create_shot', { ...create, cuts: [{ frame: 0, camera: cube.name }] }), /reference a camera/);
  assert.throws(() => validate('edit_shot', ref), /Supply actor/);
  assert.throws(() => validate('edit_shot', { ...keyed([]), frames: 2, cuts: [cut(0), cut(2)] }), /within the shot/);
  assert.throws(() => validate('edit_shot', { ...ref, actors: [cube], frames: 5 }), /full cut list/);
  validate('edit_shot', { ...ref, actors: [{ ...cube, keys: [] }] });
  validate('edit_shot', { ...ref, cuts: [cut(0), cut(60)] });
});

test('render resolution and editor tokens reject invalid requests before dispatch', () => {
  const shot = { ...ref, output: join(tmpdir(), 'assets', 'Take.mp4'), width: 1920, height: 1080 };
  validate('render_shot', shot);
  for (const fields of [{ width: 65 }, { height: 1079 }, { width: 8194 }, { height: 0 }]) {
    assert.throws(() => validate('render_shot', { ...shot, ...fields }), /width|height/);
  }
  for (const session of ['../session', 'a'.repeat(31), 'g'.repeat(32)]) {
    assert.throws(() => validate('close_editor', { project: ref.project, session }), /session/);
  }
});

test('creating a project enables the rendering plugins without reusing an existing folder', async t => {
  const { root, folder, project } = await fixture(t);
  await assert.rejects(createProject(join(folder, 'NUL.uproject'), '5.8'), /project name/);
  await assert.rejects(createProject(project, '4.27'), /Engine 5/);
  assert.equal(await exists(folder), false);
  await assert.rejects(createProject(join(root, 'Other.uproject'), '5.8'), /new project directory/);
  await createProject(project, '5.8');
  const descriptor = JSON.parse(await readFile(project, 'utf8'));
  assert.equal(descriptor.EngineAssociation, '5.8');
  for (const name of ['PythonScriptPlugin', 'SequencerScripting', 'MovieRenderPipeline']) {
    assert.ok(descriptor.Plugins.some(p => p.Name === name && p.Enabled === true));
  }
  const config = join(folder, 'Config', 'DefaultEngine.ini');
  await writeFile(project, 'existing descriptor');
  await writeFile(config, 'existing settings');
  await assert.rejects(createProject(project, '5.7'), /never overwritten/);
  assert.equal(await readFile(project, 'utf8'), 'existing descriptor');
  assert.equal(await readFile(config, 'utf8'), 'existing settings');
});

test('shot package conflicts include either Unreal extension and backups preserve distinct binary takes', async t => {
  const { project, folder } = await fixture(t);
  await createProject(project, '5.8');
  const shot = { ...paths, project };
  const files = await packagesFor('create_shot', shot);
  assert.deepEqual(files, [join(folder, 'Content/舞台/Studio.umap'), join(folder, 'Content/镜头/Cut.uasset')]);
  await assert.rejects(packagesFor('edit_shot', shot), /Missing saved/);
  for (const file of files) {
    await mkdir(dirname(file));
    const collision = file.endsWith('.umap') ? file.replace(/\.umap$/, '.uasset') : file.replace(/\.uasset$/, '.umap');
    await writeFile(collision, 'unrelated');
    await assert.rejects(packagesFor('create_shot', shot), /already exists/);
    assert.equal(await readFile(collision, 'utf8'), 'unrelated');
    await rm(collision);
  }
  const bytes = [Buffer.from([0, 255, 1]), Buffer.from([0, 128, 7])];
  for (const [i, file] of files.entries()) await writeFile(file, bytes[i]);
  await assert.rejects(packagesFor('create_shot', shot), /already exists/);
  const first = await backupShot(project, await packagesFor('edit_shot', shot));
  assert.equal(dirname(first), join(folder, 'Saved/OpenFilm/Backups'));
  await writeFile(files[0], 'second take');
  const second = await backupShot(project, files);
  assert.notEqual(first, second);
  for (const [i, file] of files.entries()) assert.deepEqual(await readFile(join(first, basename(file))), bytes[i]);
  assert.equal(await readFile(join(second, basename(files[0])), 'utf8'), 'second take');
});

test('directory junctions cannot redirect shot writes or backups outside the project', async t => {
  const { root, project, folder } = await fixture(t);
  await createProject(project, '5.8');
  const other = join(root, 'other');
  await mkdir(other);
  await directoryLink(other, join(folder, 'Content', '舞台'));
  await directoryLink(other, join(folder, 'Saved'));
  for (const action of ['create_shot', 'edit_shot']) {
    await assert.rejects(packagesFor(action, { project, ...paths }), /links or junctions/);
  }
  await assert.rejects(backupShot(project, [project]), /links or junctions/);
  assert.deepEqual(await readdir(other), []);
});

test('project lock rejects overlap, allows unrelated work and releases after an exception', async t => {
  const { project } = await fixture(t);
  await withProjectLock(project, async () => {
    await assert.rejects(withProjectLock(project, () => assert.fail('lock overlapped')), /Another operation/);
    assert.equal(await withProjectLock(project + '.other', () => 12), 12);
  });
  await assert.rejects(withProjectLock(project, async () => { throw new Error('failed job'); }), /failed job/);
  assert.equal(await withProjectLock(project, () => 'recovered'), 'recovered');
});

test('a forged, stale or mismatched editor session cannot publish or replace a request', async t => {
  const { project } = await fixture(t);
  const session = randomBytes(16).toString('hex');
  const dir = join(tmpdir(), 'openfilm-studio-' + session);
  await mkdir(dir);
  t.after(() => rm(dir, { recursive: true, force: true }));
  const ready = join(dir, 'ready.json');
  const call = () => requestShot('inspect_shot', { project, ...paths, session }, null, { signal: AbortSignal.timeout(2000) });
  await assert.rejects(call(), /session unavailable/);
  const info = { session, project, pid: process.pid };
  for (const invalid of [{ session: 'forged' }, { project: project + '.other' }, { pid: 0 }]) {
    await writeFile(ready, JSON.stringify({ ...info, ...invalid }));
    await assert.rejects(call(), /Stale editor session or wrong project/);
    assert.deepEqual(await readdir(dir), ['ready.json']);
  }
  await writeFile(ready, JSON.stringify(info));
  assert.deepEqual(await checkSession(session, project), info);
  const working = join(dir, 'working.json');
  await writeFile(working, 'render in progress');
  await assert.rejects(call(), /editor is busy/);
  assert.equal(await readFile(working, 'utf8'), 'render in progress');
  await rm(working);
  const pending = join(dir, 'request.json');
  await writeFile(pending, 'another job');
  await assert.rejects(call(), { code: 'EEXIST' });
  assert.equal(await readFile(pending, 'utf8'), 'another job');
  assert.deepEqual((await readdir(dir)).sort(), ['ready.json', 'request.json']);
});

test('batch commands separate CPU and GPU flags and reject responses belonging to another job', async t => {
  const { project } = await fixture(t);
  for (const action of ['create_shot', 'render_shot']) {
    let input;
    const runEditor = async ({ args, env }) => {
      input = env.OPENFILM_UE_INPUT;
      const request = JSON.parse(await readFile(input, 'utf8'));
      assert.equal(request.project, project);
      assert.equal(request.action, action);
      assert.equal(env.OPENFILM_UE_SCRIPT, script);
      assert.ok(args.includes('-unattended'));
      assert.equal(args.includes('-nullrhi'), action === 'create_shot');
      assert.equal(args.includes('-RenderOffscreen'), action === 'render_shot');
      return { ...request, job_id: 'wrong', source: 'batch', connector: 'unreal-engine' };
    };
    await assert.rejects(requestShot(action, { project, ...paths }, null, { runEditor }), /Unexpected Unreal response/);
    assert.equal(await exists(dirname(input)), false);
  }
});

test('movie export rejects an existing take, reserved names and paths outside assets before rendering', async t => {
  const { root } = await fixture(t);
  const assets = join(root, 'assets');
  await mkdir(assets);
  const file = join(assets, '样片 01.mp4');
  const original = Buffer.from([0, 255, 128, 7]);
  await writeFile(file, original);
  const run = output => renderMovie({ output }, undefined, () => assert.fail('unexpected render'));
  await assert.rejects(run(file), /already exists/);
  for (const path of [join(root, 'take.mp4'), join(assets, 'take.mov'), join(assets, 'CON.mp4')]) {
    await assert.rejects(run(path), /assets folder/);
  }
  assert.deepEqual(await readFile(file), original);
  assert.deepEqual(await readdir(assets), [basename(file)]);
});

test('movie export refuses linked assets and only retains temporary frames for a still-running render', async t => {
  const { root, folder } = await fixture(t);
  // Stand-ins satisfy discovery only. Each render stops before encoding.
  const previous = process.env.PATH;
  t.after(() => { if (previous === undefined) delete process.env.PATH; else process.env.PATH = previous; });
  process.env.PATH = root;
  for (const name of ['ffmpeg', 'ffprobe']) {
    await writeFile(join(root, name + (process.platform === 'win32' ? '.exe' : '')), '');
  }
  const signal = new AbortController().signal;
  await mkdir(folder);
  await directoryLink(folder, join(root, 'assets'));
  await assert.rejects(renderMovie({ output: join(root, 'assets', 'take.mp4') }, signal,
    () => assert.fail('render redirected to linked directory')), /without links/);
  assert.deepEqual(await readdir(folder), []);

  const output = join(folder, 'assets', 'take.mp4');
  for (const keepFrames of [false, true]) {
    let frame;
    const render = async dir => {
      frame = join(dir, 'frame_0000.png');
      await writeFile(frame, 'in progress');
      throw Object.assign(new Error('render interrupted'), { keepFrames });
    };
    await assert.rejects(renderMovie({ output }, signal, render), /render interrupted/);
    assert.equal(await exists(output), false);
    assert.equal(await exists(dirname(frame)), keepFrames);
    if (keepFrames) assert.equal(await readFile(frame, 'utf8'), 'in progress');
  }
});

test('encoder rejects invalid timing, gaps and unexpected output files without invoking FFmpeg', async t => {
  const { root } = await fixture(t);
  const run = report => encode(root, 640, 360, report);
  for (const report of [{ frames: 0, fps }, { frames: 1.5, fps }, { frames: 1_000_001, fps },
    { frames: 1 }, { frames: 1, fps: { ...fps, denominator: 0 } }]) {
    await assert.rejects(run(report), /Invalid render length or frame rate/);
  }
  await writeFile(join(root, 'frame_0000.png'), 'placeholder');
  await writeFile(join(root, 'frame_0002.png'), 'placeholder');
  await assert.rejects(run({ frames: 2, fps }), /Missing movie frame 1/);
  await assert.rejects(run({ frames: 1, fps }), /Unexpected number/);
  await mkdir(join(root, 'frame_0001.png'));
  await assert.rejects(run({ frames: 3, fps }), /Unexpected number/);
});

test('making a shot longer takes the transform sections that ended with it along, and no others', async t => {
  const stub = String.raw`
import importlib.util, sys, types
class Unreal(types.ModuleType):
    def __getattr__(self, name):
        cls = type(name, (), {})
        setattr(self, name, cls)
        return cls
ue = sys.modules["unreal"] = Unreal("unreal")
spec = importlib.util.spec_from_file_location("author", sys.argv[1])
author = importlib.util.module_from_spec(spec)
spec.loader.exec_module(author)
class Section:
    def __init__(self, end): self.end = end
    def has_end_frame(self): return self.end is not None
    def get_end_frame(self): return self.end
def track(cls, *ends):
    made = cls()
    made.get_sections = lambda sections=[Section(e) for e in ends]: sections
    return made
bindings = [types.SimpleNamespace(get_tracks=lambda tracks=tracks: tracks) for tracks in (
    [track(ue.MovieScene3DTransformTrack, 48, 20, None)],
    [track(ue.MovieScene3DTransformTrack, 60), track(ue.MovieSceneAudioTrack, 48)])]
sequence = types.SimpleNamespace(get_bindings=lambda: bindings)
ends = lambda before, frames: [s.end for s in author.ending_early(sequence, before, frames)]
assert ends(48, 96) == [48, 60], ends(48, 96)
assert ends(48, 60) == [48]
assert ends(48, 24) == []
`;
  const windows = process.platform === 'win32';
  const run = spawnSync(windows ? 'python' : 'python3', ['-I', '-B', '-c', stub, join(import.meta.dirname, 'author.py')],
    { encoding: 'utf8', timeout: 10_000, windowsHide: true });
  if (run.error?.code === 'ENOENT' || (windows && run.status === 9009)) return t.skip('Python 3 unavailable');
  assert.equal(run.status, 0, run.stderr);
});
