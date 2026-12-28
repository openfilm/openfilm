// Opt-in integration check. Needs Blender 5.1+, uvx, ffmpeg and ffprobe.
// Installs the real add-on in a disposable profile. Keeps the project and results in .dev.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createConnection, createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs, promisify } from 'node:util';
import { createConnectors } from '../apps/desktop/src/connectors.mjs';
import { findApp } from '../apps/desktop/src/local-programs.mjs';
import { runConnectorCommand } from '../packages/openfilm/src/connector-cli.mjs';

const exec = promisify(execFile);
const { values: flags } = parseArgs({ options: {
  window: { type: 'boolean' }, stress: { type: 'boolean' }, cpu: { type: 'boolean' }, repair: { type: 'boolean' },
  alpha: { type: 'boolean' },
} });
const engine = flags.cpu ? 'CYCLES' : 'BLENDER_EEVEE';
process.env.OPENFILM_PLUGINS = resolve(import.meta.dirname, '../plugins');
const { listConnectors } = await import('../packages/openfilm/src/connector-list.mjs');
const base = resolve(import.meta.dirname, '../.dev/connector-qa');
mkdirSync(base, { recursive: true });
const project = realpathSync(mkdtempSync(join(base, 'blender-')));
const file = join(project, 'blender', '双机位 demo.blend');
const movie = join(project, 'assets', 'shot.mp4');
const title = join(project, 'blender', 'title.blend');
const home = join(project, 'profile');
for (const dir of ['blender', 'assets', 'profile']) mkdirSync(join(project, dir));
console.log('QA project', project);
const def = listConnectors({ home, mine: home }).find((d) => d.id === 'blender');
assert.ok(def?.local, 'Blender plugin required');
assert.equal(realpathSync(def.local.folder), realpathSync(join(process.env.OPENFILM_PLUGINS, 'blender')));
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  /^(PATH|PATHEXT|SYSTEMROOT|COMSPEC|WINDIR|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|OS|SYSTEMDRIVE|ProgramFiles(\(x86\))?|LOCALAPPDATA|LANG|DISPLAY|WAYLAND_DISPLAY|XDG_RUNTIME_DIR|UV_CACHE_DIR|UV_PYTHON_INSTALL_DIR|PLAYWRIGHT_BROWSERS_PATH)$/i.test(key)));
Object.assign(env, { HOME: home, USERPROFILE: home, OPENFILM_HOME: home });
for (const key of ['BLENDER_USER_RESOURCES', 'BLENDER_USER_CONFIG', 'BLENDER_USER_SCRIPTS', 'BLENDER_USER_EXTENSIONS', 'APPDATA', 'TMP', 'TEMP', 'TMPDIR']) {
  env[key] = join(home, key);
  mkdirSync(env[key]);
}
const found = await findApp(def.local, { env });
assert.ok(found.ok, found.error);
const report = { os: process.platform, arch: process.arch, blender: found.version, engine, node: process.version,
  window: false, stress: false, repair: false, background: false, render: false, edit: false, alpha: false };
const record = (done = {}) => {
  Object.assign(report, done);
  writeFileSync(join(project, 'checks.json'), JSON.stringify(report, null, 2) + '\n');
};
console.log('Blender', found.version, found.app, process.platform, process.arch, engine);
record();
const probe = createServer().listen(0, '127.0.0.1');
await once(probe, 'listening');
const port = String(probe.address().port);
await new Promise((done) => probe.close(done));
Object.assign(env, { BLENDER_MCP_HOST: '127.0.0.1', BLENDER_MCP_PORT: port });

let allow = false;
let requests = 0;
let session;
const connectors = createConnectors({
  dataDir: home, env: () => env, defs: () => [def], seal: (s) => Buffer.from(s), unseal: (b) => b.toString(),
  openExternal: () => assert.fail('No browser expected'), idleMs: 2500, log: console.log,
  confirmLocal: async (ask) => ask.id === 'blender' && !ask.installs,
  confirm: async (ask) => {
    requests++;
    const permitted = ['execute_blender_code', 'execute_blender_code_for_cli', 'render_thumbnail_to_path', 'render_viewport_to_path'];
    return allow && ask.id === 'blender' && permitted.includes(ask.tool) ? 'once' : 'no';
  },
});
const cli = resolve(import.meta.dirname, '../packages/openfilm/bin/openfilm.mjs');
const state = async () => (await connectors.states())[0];
async function connect() {
  const result = await connectors.connect('blender');
  assert.ok(result.ok, result.error);
  const doors = await connectors.forSession([{ plugin: 'blender', name: 'blender', type: 'stdio' }]);
  assert.equal(doors.length, 1);
  session = { ...env, OPENFILM_CONNECTORS: JSON.stringify(doors) };
}

const exercised = new Set();
async function run(tool, args = {}, expectedError) {
  const words = tool ? [tool, '--json', JSON.stringify(args)] : [];
  try {
    const { stdout } = await exec(process.execPath, [cli, 'blender', ...words],
      { env: session, cwd: project, timeout: tool?.startsWith('render_') ? 120_000 : 30_000, windowsHide: true });
    assert.equal(expectedError, undefined, 'Unexpected success: ' + tool);
    if (!tool) return stdout.trim();
    const reply = tool.endsWith('_as_image') ? stdout.trim() : JSON.parse(stdout);
    exercised.add(tool);
    return reply;
  } catch (e) {
    if (!expectedError || e.code !== 1) throw e;
    assert.match(e.stdout + e.stderr, expectedError);
  }
}

let blender;
const token = randomUUID();
async function start(fileToOpen, windowed = false) {
  // Do not force online access. The add-on must start using the settings saved by Connect.
  const mode = windowed ? ['--window-geometry', '10', '10', '1000', '640'] : ['--background'];
  const args = [...mode, ...(fileToOpen ? [fileToOpen] : []),
    '--python-exit-code', '1', '--python-expr', 'import bpy; bpy.app.driver_namespace["qa"] = ' + JSON.stringify(token),
    ...(windowed ? [] : ['--command', 'blender_mcp', '--port', port])];
  blender = spawn(found.app, args, { cwd: project, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  const keep = (chunk) => { log = (log + chunk).slice(-4000); };
  blender.stdout.on('data', keep);
  blender.stderr.on('data', keep);
  for (let n = 0; n < 200 && blender.exitCode === null; n++) {
    // Blender's console can be buffered until shutdown.
    const ready = await new Promise((done) => {
      const socket = createConnection(Number(port), '127.0.0.1', () => { socket.destroy(); done(true); });
      socket.on('error', () => done(false));
    });
    if (ready) return;
    await delay(100);
  }
  throw new Error('Blender did not start its MCP bridge. ' + log);
}
async function stop() {
  if (!blender || blender.exitCode !== null || blender.signalCode) return;
  const closed = once(blender, 'close');
  blender.kill();
  await closed;
}
const guard = 'import bpy\nassert bpy.app.driver_namespace.get("qa") == ' + JSON.stringify(token) + '\n';
const execute = (code, failure) => run('execute_blender_code', { code: guard + code }, failure);
const disk = (tool) => run(tool + '_for_cli', { blend_file: file });
const summary = async () => {
  const r = await run('get_objects_summary');
  assert.deepEqual([r.status, r.result.status], ['ok', 'ok']);
  return r.result;
};

async function stress() {
  // Exercise real MCP calls without measuring the overhead of launching 1,000 Node processes.
  const records = [];
  for (const [parallel, groups] of [[1, 40], [4, 60], [8, 90]]) {
    const times = [];
    for (let i = 0; i < groups; i++) {
      await Promise.all(Array.from({ length: parallel }, async (_, index) => {
        const name = ['Wide', 'Detail', 'OpenFilm Camera'][(i + index) % 3];
        const output = [];
        const start = performance.now();
        const code = await runConnectorCommand(['blender', 'get_object_detail_summary', '--name', name], 'openfilm',
          { env: session, cwd: project, out: (line) => output.push(line) });
        times.push(performance.now() - start);
        assert.equal(code, 0, output.join('\n'));
        const r = JSON.parse(output.join('\n'));
        assert.deepEqual([r.status, r.result.status, r.result.name], ['ok', 'ok', name]);
      }));
    }
    times.sort((a, b) => a - b);
    const percentile = (p) => Math.round(times[Math.ceil(times.length * p) - 1]);
    records.push({ parallel, count: times.length, p50ms: percentile(0.5), p95ms: percentile(0.95), maxMs: percentile(1) });
  }
  writeFileSync(join(project, 'stress.json'), JSON.stringify(records, null, 2) + '\n');
  console.log('PASS: 1,000 scene reads', records);
}

async function checkWindow() {
  await stop();
  // Configure only the new QA profile. Let the GUI add-on start itself on our isolated port.
  const setup = [
    'import bpy', 'prefs = bpy.context.preferences', 'mcp = prefs.addons["bl_ext.blender_lab.mcp"].preferences',
    'assert bpy.app.online_access and mcp.use_autostart', 'mcp.port = ' + port, 'prefs.view.show_splash = False', 'bpy.ops.wm.save_userpref()',
  ];
  await exec(found.app, ['--background', '--python-exit-code', '1', '--python-expr', setup.join('\n')],
    { cwd: project, env, windowsHide: true, timeout: 30_000 });
  const original = readFileSync(file);
  const savedFiles = readdirSync(join(project, 'blender')).sort();
  await start(file, true);
  const active = await execute('result = {"background": bpy.app.background, "online": bpy.app.online_access, "file": bpy.data.filepath}');
  assert.deepEqual(active.result, { background: false, online: true, file });
  const layout = (await run('get_screenshot_of_window_as_json')).result;
  assert.ok(layout.areas.some((area) => area.type === 'VIEW_3D'));
  assert.equal((await run('jump_to_tab_by_space_type', { space_type: 'VIEW_3D' })).result.space_type, 'VIEW_3D');
  assert.equal((await run('jump_to_tab_by_name', { name: layout.workspace })).result.workspace, layout.workspace);
  const data = (await execute('result = {"mesh": bpy.data.objects["OpenFilm Camera"].data.name}')).result;
  assert.equal((await run('jump_to_view3d_object_data_by_name', { name: data.mesh })).result.object, 'OpenFilm Camera');
  assert.equal((await run('jump_to_view3d_object_by_name', { name: 'OpenFilm Camera' })).result.status, 'ok');
  const initial = (await run('get_blendfile_summary_datablocks')).result.datablock_counts.objects;
  const edit = await execute([
    'bpy.ops.mesh.primitive_cube_add(size=0.04, location=(0,0,1))', 'bpy.context.object.name = "未保存对象"',
    'bpy.ops.ed.undo_push(message="QA only")', 'result = {"dirty": bpy.data.is_dirty}',
  ].join('\n'));
  assert.ok(edit.result.dirty);
  assert.equal((await disk('get_blendfile_summary_datablocks')).datablock_counts.objects, initial + 1);
  const current = (await run('get_blendfile_summary_path_info')).result;
  assert.equal(current.filepath, file);
  assert.ok(current.is_dirty);
  assert.ok(original.equals(readFileSync(file)));
  assert.deepEqual(readdirSync(join(project, 'blender')).sort(), savedFiles);
  const { checkPreviews } = await import('./fixtures/check-blender-previews.mjs');
  await checkPreviews({ run, execute });
  assert.ok(original.equals(readFileSync(file)));
  console.log('PASS: window, workspaces, focus, unsaved changes, original preserved, screenshots and previews');
}

try {
  await connect();
  if (flags.repair) {
    const { checkRepair } = await import('./fixtures/check-blender-repair.mjs');
    await checkRepair({ home, env, app: found.app, local: def.local });
    record({ repair: true });
  }
  assert.match(await run(), /execute_blender_code_for_cli/);
  for (const tool of ['search_api_docs', 'search_manual_docs']) {
    const { hits } = await run(tool, { query: 'camera', max_results: 2 });
    assert.equal(hits.length, 2, tool);
    assert.match(JSON.stringify(hits), /camera/i);
  }
  for (const identifier of ['bpy.types.Scene', 'bpy.types.Scene.frame_current', 'bpy.types.Camera.lens']) {
    const docs = await run('get_python_api_docs', { identifier });
    assert.equal(docs.found, true, identifier);
    assert.ok(docs.content.includes(identifier.split('.').at(-1)));
  }
  assert.equal((await run('get_python_api_docs', { identifier: 'bpy.types.Camera.no_such_lens' })).found, false);
  await run('get_objects_summary', {}, /cannot connect to Blender/i);
  await start();
  const original = await summary();
  await execute('bpy.context.scene.name = "Denied"', /did not allow/);
  assert.equal((await summary()).scene_name, original.scene_name);
  assert.equal(requests, 1);
  allow = true;
  await run('get_object_detail_summary', { name: 'Missing' }, /Missing.*not found/);
  await execute('raise ValueError("QA failure")', /QA failure/);
  assert.deepEqual((await execute('result = {"status":"error"}')).result, { status: 'error' });
  const fixture = readFileSync(new URL('./fixtures/blender-shot.py', import.meta.url), 'utf8');
  const inputs = 'blend_path = ' + JSON.stringify(file) + '\nengine = ' + JSON.stringify(engine) + '\n';
  assert.equal((await execute(inputs + fixture)).result.saved, file);
  assert.equal(requests, 4, 'Each write needs its own approval');
  const db = await disk('get_blendfile_summary_datablocks');
  assert.equal(db.datablock_counts.cameras, 2);
  assert.equal(db.render_engine, engine);
  await run('get_blendfile_summary_datablocks_for_cli', { blend_file: join(project, 'missing.blend') }, /missing\.blend/);
  assert.deepEqual((await disk('get_blendfile_summary_missing_files')).missing_files, []);
  assert.equal((await disk('get_blendfile_summary_path_info')).filepath, file);
  for (const read of [run, disk]) {
    const libraries = await read('get_blendfile_summary_of_linked_libraries');
    assert.equal((libraries.result ?? libraries).total_library_count, 0);
    const usage = await read('get_blendfile_summary_usage_guess');
    assert.ok(Object.keys((usage.result ?? usage).usage_guesses).length);
  }
  await stop();
  await run('get_objects_summary', {}, /cannot connect to Blender/i);
  const check = await run('execute_blender_code_for_cli', { blend_file: file, code: [
    'import bpy', 's=bpy.context.scene', 'views=[]', 'for n in (1,30,31,60):',
    '    s.frame_set(n)', '    views.append(s.camera.name)',
    'result={"views":views, "fps":s.render.fps, "range":[s.frame_start,s.frame_end]}',
  ].join('\n') });
  assert.deepEqual(check, { views: ['Wide', 'Wide', 'Detail', 'Detail'], fps: 30, range: [1, 60] });
  if (flags.alpha) {
    const script = readFileSync(new URL('./fixtures/blender-title.py', import.meta.url), 'utf8');
    const original = readFileSync(file);
    const saved = await run('execute_blender_code_for_cli', {
      blend_file: file, code: 'title_path = ' + JSON.stringify(title) + '\n' + script,
    });
    assert.equal(saved.saved, title);
    assert.ok(original.equals(readFileSync(file)));
  }
  await start(file);
  const names = ['Wide', 'Detail', 'OpenFilm Camera', 'Wide'];
  for (let i = 0; i < 6; i++) {
    const details = await Promise.all(names.map((name) => run('get_object_detail_summary', { name })));
    assert.deepEqual(details.map((d) => d.result.name), names);
  }
  await delay(3000);
  assert.equal((await state()).running, false);
  assert.match(JSON.stringify(await summary()), /OpenFilm Camera/);
  connectors.disconnect('blender');
  assert.equal((await state()).connected, false);
  await run('get_objects_summary', {}, /connect|reach|sign|fetch/i);
  await connect();
  assert.equal((await run('get_blendfile_summary_path_info')).result.filepath, file);
  console.log('PASS: permissions, errors, API docs, live scene, background file, 24 reads, restart and reconnect');
  record({ background: true, tools: (await state()).tools.length });
  if (flags.stress) { await stress(); record({ stress: true }); }
  if (flags.window) { await checkWindow(); record({ window: true }); }
  const advertised = (await state()).tools.map((t) => t.name).sort();
  record({ exercised: [...exercised].sort() });
  if (flags.window) assert.deepEqual(report.exercised, advertised);
  console.log('PASS:', exercised.size, 'of', advertised.length, 'tools exercised');
} finally {
  await stop();
  await connectors.close();
}

async function render(scene, log) {
  const result = await exec(found.app, ['--background', scene, '--python-exit-code', '1', '-a'],
    { env, cwd: project, windowsHide: true, timeout: flags.cpu ? 900_000 : 360_000, maxBuffer: 8 << 20 });
  writeFileSync(join(project, 'blender', log), result.stdout + result.stderr);
}
if (flags.alpha) {
  await render(title, 'title.log');
  const { stdout } = await exec('ffmpeg', [
    '-v', 'error', '-nostdin', '-c:v', 'libvpx-vp9', '-i', join(project, 'assets', 'title.webm'),
    '-vf', 'alphaextract', '-pix_fmt', 'gray', '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1',
  ], { env, cwd: project, windowsHide: true, timeout: 30_000, encoding: 'buffer', maxBuffer: 4 << 20 });
  const size = 640 * 360;
  assert.equal(stdout.length, size * 8);
  for (let i = 0; i < 8; i++) {
    const frame = stdout.subarray(i * size, (i + 1) * size);
    assert.ok(frame[0] < 8 && frame.some((a) => a > 247), 'Missing transparency or text in frame ' + i);
  }
  assert.ok(!stdout.subarray(0, size).equals(stdout.subarray(-size)), 'Title did not move');
  record({ alpha: true });
  console.log('PASS: transparent animated title, all 8 VP9 alpha frames');
}
await render(file, 'render.log');
record({ render: true });
const edit = resolve(import.meta.dirname, 'fixtures/check-blender-edit.mjs');
const { stdout } = await exec(process.execPath, [edit, movie, ...(flags.alpha ? [join(project, 'assets', 'title.webm')] : [])],
  { cwd: project, env, windowsHide: true, timeout: 420_000 });
console.log(stdout);
record({ edit: true });
console.log('PASS: Blender render, OpenFilm edits, XML and video exports');
