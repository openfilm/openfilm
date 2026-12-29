// Opt-in Windows end-to-end test. Creates new native and OpenFilm projects in .dev only.
// Requires an installed and activated editor, a GPU, ffmpeg and ffprobe.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { osEnvironment } from '../apps/desktop/src/environment.mjs';
import { createConnectors } from '../apps/desktop/src/connectors.mjs';


const { values, positionals } = parseArgs({ allowPositionals: true, options: { editor: { type: 'boolean' }, hd: { type: 'boolean' } } });
assert.equal(process.platform, 'win32');
const [id] = positionals;
assert(positionals.length === 1 && ['unreal-engine', 'unity', 'houdini', 'godot'].includes(id),
  'Usage: node scripts/check-shot.mjs <unreal-engine|unity|houdini|godot> [--editor] [--hd]');
const name = id === 'unreal-engine' ? 'unreal' : id;
const { create, edit } = await import('./fixtures/' + name + '-shot.mjs');
const root = resolve(import.meta.dirname, '..');
const base = join(root, '.dev/connector-qa');
mkdirSync(base, { recursive: true });
const source = values.editor ? 'editor' : 'batch';
const home = mkdtempSync(join(base, name + '-' + source + '-'));
const film = join(home, 'Film');
const folder = join(home, 'Test Shot');
const { project, engine, targets, packages, content } = {
  'unreal-engine': {
    project: join(folder, values.editor ? 'SculptureView.uproject' : 'SculptureBatch.uproject'), engine: '5.8',
    targets: { map: '/Game/Stage/Studio', sequence: '/Game/Stage/Kinetic' },
    packages: ['Studio.umap', 'Kinetic.uasset'], content: join(folder, 'Content/Stage'),
  },
  unity: {
    project: folder, engine: '2022.3.62f3c1', targets: { scene: 'Assets/Shots/Scene.unity' },
    packages: ['Scene.unity', 'Scene_OpenFilm/Shot.playable'], content: join(folder, 'Assets/Shots'),
  },
  houdini: {
    project: folder, engine: '22.0.508', targets: { scene: 'Studio.hipnc' },
    packages: ['Studio.hipnc'], content: folder,
  },
  godot: {
    project: folder, engine: '4.8', targets: { scene: 'res://Shot.tscn' },
    packages: ['Shot.tscn'], content: folder,
  },
}[id];
const output = join(film, 'assets', 'shot.mp4');
const digest = file => createHash('sha256').update(readFileSync(file)).digest('hex');
function hashes(dir) {
  const files = [...packages];
  if (id === 'unity') {
    const assets = 'Scene_OpenFilm';
    files.push('Scene.unity.meta', assets + '.meta', ...readdirSync(join(dir, assets), { recursive: true, withFileTypes: true })
      .filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name).slice(dir.length + 1)));
  }
  return Object.fromEntries([...new Set(files.map(f => f.replaceAll('\\', '/')))].sort().map(f => [f, digest(join(dir, f))]));
}
const env = { ...osEnvironment(), PATH: process.env.PATH, OPENFILM_HOME: home };
for (const key of ['UE_ROOT', 'UNREAL_EDITOR_CMD', 'UNITY_EDITOR_PATH', 'HOUDINI_HYTHON', 'HFS', 'GODOT_HOME', 'GODOT_EDITOR']) {
  if (process.env[key]) env[key] = process.env[key];
}
process.env.OPENFILM_PLUGINS = join(root, 'plugins');
const { listConnectors } = await import('../packages/openfilm/src/connector-list.mjs');
const def = listConnectors({ home, mine: home }).find(d => d.id === id);
const log = { source, project, approvals: [], calls: [], passed: false };
const write = (name, data) => writeFileSync(join(home, name + '.json'), JSON.stringify(data, null, 2) + '\n');
let allowed = false, session, doors;
const connectors = createConnectors({
  dataDir: home, env: () => env, defs: () => [def], seal: s => Buffer.from(s), unseal: b => b.toString(),
  openExternal: () => assert.fail(), confirmLocal: async q => q.id === id && !q.installs && !q.setup,
  confirm: async q => {
    assert.equal(q.input.project, project);
    if (q.input.output) assert.equal(q.input.output.startsWith(join(film, 'assets') + '\\'), true);
    log.approvals.push({ name: q.tool, allowed });
    return allowed ? 'once' : 'no';
  },
});
const exec = promisify(execFile);
async function connect() {
  const result = await connectors.connect(id);
  assert(result.ok, result.error);
  doors = await connectors.forSession([{ plugin: id, type: 'stdio', name: id }]);
  const tools = (await connectors.states())[0].tools;
  assert.equal(tools.length, 11);
  const reader = id === 'houdini' ? 'check_cache' : 'inspect_project';
  assert.deepEqual(tools.filter(t => t.readOnly).map(t => t.name).sort(), ['editor_status', reader, 'read_editor_report'].sort());
}
async function call(tool, args, error) {
  const start = performance.now();
  let value;
  try {
    const res = await exec(process.execPath, [join(root, 'packages/openfilm/bin/openfilm.mjs'), id, tool, '--json', JSON.stringify(args)], {
      env: { ...env, OPENFILM_CONNECTORS: JSON.stringify(doors) }, cwd: home, timeout: 300000, maxBuffer: 5 << 20, windowsHide: true,
    });
    value = JSON.parse(res.stdout);
  } catch (e) {
    const message = (e.stdout + ' ' + e.stderr).trim().slice(-1700);
    if (!error || e.code !== 1) throw new Error(tool + ' failed. ' + message);
    assert.match(message, error);
    log.calls.push({ tool, refused: message });
    return;
  }
  assert(!error, tool + ' unexpectedly succeeded');
  const ms = Math.round(performance.now() - start);
  log.calls.push({ tool, ms, pid: value.pid, renderer_pid: value.renderer_pid, source: value.source });
  console.log(tool, value.source ?? '', ms + 'ms');
  return value;
}
function verify(r, modified, expectedSource) {
  assert.equal(r.source, expectedSource);
  const expected = new Map();
  for (const a of [...create.actors, ...(modified ? edit.actors : [])]) expected.set(a.name, { ...expected.get(a.name), ...a });
  assert.deepEqual(r.actors.map(a => a.name).sort(), [...expected.keys()].sort());
  assert.deepEqual(r.frame_rate, { numerator: 24, denominator: 1 });
  assert.equal(r.end_frame_exclusive, 48);
  const cut = modified ? 24 : 20;
  assert.deepEqual(r.cuts.map(c => [c.start_frame, c.end_frame_exclusive, c.camera_name, c.active]),
    [[0, cut, 'Wide', true], [cut, 48, 'Detail', true]]);
  assert.deepEqual(r.actors.find(a => a.name === 'Orb').color, modified ? [255, 158, 56] : [225, 80, 60]);
  const near = (a, b, label, angle = false) => {
    assert(Number.isFinite(a) && Math.abs(angle ? (a - b) - 360 * Math.round((a - b) / 360) : a - b) < 0.002,
      label + ' expected ' + b + ', found ' + a);
  };
  expected.get('Prism').location.forEach((v, i) => near(r.actors.find(a => a.name === 'Prism').location[i], v, 'Prism'));
  near(r.actors.find(a => a.name === 'Detail').focal_length, expected.get('Detail').focal_length, 'Detail lens');
  for (const actor of expected.values()) {
    if (!actor.keys) continue;
    const keys = r.bindings.find(b => b.actor === actor.name).keys;
    assert.deepEqual(keys.map(k => k.frame), actor.keys.map(k => k.frame));
    for (const [i, key] of actor.keys.entries()) {
      for (const field of ['location', 'rotation', 'scale']) {
        key[field]?.forEach((v, axis) => near(keys[i][field][axis], v, actor.name + ' ' + field + ' key ' + i, field === 'rotation'));
      }
    }
  }
}

// This fixture has strong edges at the cut. A residual motion vector from the
// previous camera can blur the first frame even when timing and frame count pass.
async function checkCut(file) {
  const { stdout } = await exec('ffmpeg', ['-nostdin', '-v', 'error', '-i', file,
    '-vf', "select='between(n,24,26)',scale=640:360", '-fps_mode', 'passthrough',
    '-pix_fmt', 'gray', '-f', 'rawvideo', 'pipe:1'],
  { encoding: 'buffer', windowsHide: true, env, timeout: 30000, maxBuffer: 2 << 20 });
  const w = 640, h = 360;
  assert.equal(stdout.length, 3 * w * h);
  const edges = [0, 1, 2].map(f => {
    let total = 0;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = f * w * h + y * w + x;
      total += (stdout[i - 1] - stdout[i + 1]) ** 2 + (stdout[i - w] - stdout[i + w]) ** 2;
    }
    return total / (w * h);
  });
  (log.cutChecks ??= []).push({ file, edges });
  assert(edges[0] > 100 && edges[0] > 0.8 * Math.min(edges[1], edges[2]), 'Blur at the second camera cut');
}
async function closeEditor() {
  if (!session) return;
  const old = session;
  await call('close_editor', { project, session });
  session = undefined;
  await call('inspect_shot', { project, ...targets, session: old }, /session unavailable/i);
}
console.log('QA', home);
try {
  mkdirSync(film);
  await connect();
  const status = await call('editor_status', {});
  assert.equal(status.mode, 'executable_found');
  await call('create_project', { project, engine }, /did not allow/i);
  assert(!existsSync(project));
  allowed = true;
  await call('create_project', { project, engine });
  if (values.editor) {
    const opened = await call('open_editor', { project });
    session = opened.session;
    assert(session && opened.launched);
    log.editorPid = opened.pid;
    await call('inspect_shot', { project, ...targets }, /already open|locked this project/i);
  }
  const ref = { project, session, ...targets };
  const first = await call('create_shot', { ...ref, ...create });
  write('created', first);
  verify(first, false, source);
  if (id === 'godot' && session) assert.equal(first.active_scene, targets.scene);
  const before = hashes(content);
  await call('create_shot', { ...ref, ...create }, /already exists?/i);
  allowed = false;
  await call('edit_shot', { ...ref, ...edit }, /did not allow/i);
  allowed = true;
  assert.deepEqual(hashes(content), before);
  const changed = await call('edit_shot', { ...ref, ...edit });
  write('edited', changed);
  verify(changed, true, source);
  if (id === 'godot' && session) assert.equal(changed.active_scene, targets.scene);
  assert.deepEqual(hashes(changed.backup), before);
  const saved = hashes(content);
  for (const file of packages) assert.notEqual(saved[file], before[file], 'No change to ' + file);
  log.hashes = { before, saved };
  // A new server must be able to reconnect to a window that was already open.
  connectors.disconnect(id);
  await connect();
  const inspection = await call('inspect_shot', ref);
  verify(inspection, true, source);
  if (session) assert.equal(inspection.pid, log.editorPid);
  const render = { ...ref, output, width: 640, height: 360 };
  if (id === 'houdini') {
    await call('render_shot', { ...render, width: 3840, height: 2160 }, /1920|Apprentice/i);
    assert(!existsSync(output));
  }
  const r = await call('render_shot', render);
  assert.equal(r.source, source);
  assert.equal(r.frames, 48);
  assert.deepEqual(r.fps, { numerator: 24, denominator: 1 });
  assert.equal(r.output, output);
  if (id === 'houdini') {
    assert.equal(r.nonCommercial, true);
    assert.equal(r.edition, 'Apprentice');
    assert(r.renderer_pid > 0);
    if (session) assert.notEqual(r.renderer_pid, log.editorPid);
  }
  if (id === 'godot') {
    assert.equal(r.renderer, 'gl_compatibility');
    assert(r.renderer_pid > 0);
    if (session) assert.notEqual(r.renderer_pid, log.editorPid);
  }
  await checkCut(output);
  const hash = digest(output);
  await call('render_shot', render, /already exists?/i);
  assert.equal(hash, digest(output));
  if (values.hd) {
    const file = join(film, 'assets', 'Preview1080.mp4');
    const hd = await call('render_shot', { ...render, width: 1920, height: 1080, output: file });
    assert.equal(hd.frames, 48);
    assert.equal(hd.width, 1920);
    if (id === 'houdini') {
      assert(hd.renderer_pid > 0);
      if (session) assert.notEqual(hd.renderer_pid, log.editorPid);
      assert.equal(hd.nonCommercial, true);
    }
    if (id === 'godot') {
      assert.equal(hd.renderer, 'gl_compatibility');
      assert(hd.renderer_pid > 0);
      if (session) assert.notEqual(hd.renderer_pid, log.editorPid);
    }
    log.preview = hd;
    await checkCut(file);
  }
  if (session) {
    const stillOpen = await call('inspect_shot', ref);
    verify(stillOpen, true, 'editor');
    assert.equal(stillOpen.pid, log.editorPid);
    assert.deepEqual(hashes(content), saved);
    if (id === 'houdini' || id === 'godot') {
      // A second render with a new resolution must leave the actual window usable.
      // Add, read back and then restore one post-render transform before closing.
      const pearl = edit.actors.find(a => a.name === 'Pearl');
      const moved = { name: pearl.name, kind: pearl.kind, location: [0, 0.75, 0] };
      const changed = await call('edit_shot', { ...ref, actors: [moved] });
      assert.deepEqual(hashes(changed.backup), saved);
      const checked = await call('inspect_shot', ref);
      assert.equal(checked.pid, log.editorPid);
      assert.deepEqual(checked.actors.find(a => a.name === moved.name).location, moved.location);
      const restored = await call('edit_shot', { ...ref, actors: [pearl] });
      verify(restored, true, 'editor');
      assert.deepEqual(restored.actors.find(a => a.name === pearl.name).location, pearl.location);
      log.postRenderEdit = true;
      log.hashes.restored = hashes(content);
    }
    await closeEditor();
    const reloaded = await call('inspect_shot', { project, ...targets });
    verify(reloaded, true, 'batch');
    write('reloaded', reloaded);
  }
  assert.deepEqual(hashes(content), log.hashes.restored ?? saved);
  if (id === 'godot') {
    // An independent playback pass must switch the actual main-scene camera on its own.
    const { stdout } = await exec(status.editor, ['--headless', '--fixed-fps', '24', '--path', project,
      '--script', join(import.meta.dirname, 'fixtures/check-godot-play.gd')],
    { cwd: home, env, windowsHide: true, timeout: 30000 });
    const samples = JSON.parse(stdout.match(/^OPENFILM_PLAY (.+)$/m)?.[1] ?? '[]');
    write('playback', samples);
    assert(samples.length >= 43, 'AnimationPlayer did not play the main scene');
    const runs = samples.filter((s, i) => !i || s.camera !== samples[i - 1].camera);
    assert.equal(runs.length, 2, 'Expected one automatic camera change');
    assert(Math.abs(runs[1].time - 1) < 1 / 24 + 0.001, 'Unexpected camera change time');
    for (const run of runs) {
      const view = samples.filter(s => s.camera === run.camera);
      assert(view.length >= 18 && Math.abs(view[0].x - view.at(-1).x) > 0.5, 'Stationary camera');
    }
    log.playback = runs;
    assert.deepEqual(hashes(content), log.hashes.restored ?? saved);
  }
  const clips = [[output, values.hd ? join(home, 'Cut') : film]];
  if (values.hd) clips.push([log.preview.output, join(home, 'Cut1080')]);
  log.roundtrip = [];
  for (const [video, target] of clips) {
    const cut = await exec(process.execPath, [join(import.meta.dirname, 'fixtures/check-shot-edit.mjs'), video, target, '24'],
      { cwd: home, env, windowsHide: true, timeout: 240000 });
    console.log(cut.stdout);
    const result = JSON.parse(readFileSync(join(target, 'report.json'), 'utf8'));
    assert(result.passed);
    log.roundtrip.push({ video, target, checks: result.runs.map(r => r.metrics) });
  }
  assert.equal(digest(output), hash);
  log.passed = true;
} finally {
  try { await closeEditor(); } finally {
    await connectors.close();
    write('verification', log);
  }
}
