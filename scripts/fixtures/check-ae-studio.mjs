// Opt-in Windows test with an activated, signed After Effects. A fresh batch session is the default.
// node scripts/fixtures/check-ae-studio.mjs <Sync.mp4> <new folder> [--desktop]
// --desktop requires an empty project. It leaves the new, edited composition open for review.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { isDeepStrictEqual, parseArgs, promisify } from 'node:util';
import { createConnectors } from '../../apps/desktop/src/connectors.mjs';
import { osEnvironment } from '../../apps/desktop/src/environment.mjs';
import { hash } from '../check-cut-bridge.mjs';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { desktop: { type: 'boolean' } } });
assert.equal(process.platform, 'win32');
assert.equal(positionals.length, 2, 'Usage: node scripts/fixtures/check-ae-studio.mjs <Sync.mp4> <new folder> [--desktop]');
const source = realpathSync.native(positionals[0]), home = resolve(positionals[1]);
assert.ok(statSync(source).isFile() && /\.mp4$/i.test(source));
mkdirSync(dirname(home), { recursive: true });
mkdirSync(home);
const mode = values.desktop ? 'editor' : 'batch';
const id = 'after-effects', repo = resolve(import.meta.dirname, '../..');
const cli = join(repo, 'packages/openfilm/bin/openfilm.mjs');
// Keep Adobe's actual Windows profile and activation environment. Isolate OpenFilm's state.
const env = { ...osEnvironment(), PATH: process.env.PATH, OPENFILM_HOME: home };
if (process.env.AFTER_EFFECTS_PATH) env.AFTER_EFFECTS_PATH = process.env.AFTER_EFFECTS_PATH;
process.env.OPENFILM_PLUGINS = join(repo, 'plugins');
const { listConnectors } = await import('../../packages/openfilm/src/connector-list.mjs');
const def = listConnectors({ home, mine: home }).find(d => d.id === id);
assert.equal(realpathSync(def.local.folder), realpathSync(join(repo, 'plugins', id)));
const writes = ['create_shot', 'edit_shot', 'render_shot'];
const log = { mode, source, sourceHash: hash(source), approvals: [], calls: [], passed: false };
const save = () => writeFileSync(join(home, 'results.json'), JSON.stringify(log, null, 2) + '\n');
let expected, session;
const connectors = createConnectors({
  dataDir: home, env: () => env, defs: () => [def], seal: s => Buffer.from(s), unseal: b => b.toString(),
  openExternal: () => assert.fail('Unexpected browser launch'),
  confirmLocal: async q => q.id === id && !q.setup && !q.installs,
  confirm: async q => {
    if (q.id !== id || q.tool !== expected?.tool || !isDeepStrictEqual(q.input, expected.input)) return 'no';
    log.approvals.push(q.tool);
    expected = undefined;
    return 'once';
  },
});
const exec = promisify(execFile);
async function call(tool, input = {}) {
  const start = performance.now();
  if (writes.includes(tool)) expected = { tool, input };
  try {
    const { stdout } = await exec(process.execPath, [cli, id, tool, '--json', JSON.stringify(input)], {
      cwd: home, env: session, windowsHide: true, timeout: 310000, maxBuffer: 5 << 20,
    });
    assert.equal(expected, undefined, 'Missing tool approval for ' + tool);
    const ms = Math.round(performance.now() - start);
    log.calls.push({ tool, ms });
    console.log(tool, ms + 'ms');
    return JSON.parse(stdout);
  } catch (error) {
    const detail = [error.stdout, error.stderr].filter(Boolean).join(' ').trim();
    throw new Error(tool + ' failed. ' + (detail || error.message).slice(-1800));
  } finally {
    expected = undefined;
    save();
  }
}

function generated(output, file) {
  assert.ok(isAbsolute(file) && statSync(file).isFile() && statSync(file).size > 0, 'Expected a nonempty file');
  const path = relative(realpathSync.native(output), realpathSync.native(file));
  assert.ok(!isAbsolute(path) && !path.startsWith('..'), 'Unexpected file outside the new output folder');
}

async function verify(result, request, cutFrame) {
  const { project, report, video } = result;
  generated(request.output, project);
  generated(request.output, report);
  assert.equal(project, join(request.output, 'OpenFilm.aep'));
  if (request.render) generated(request.output, video);
  else assert.equal(video, null);
  const snapshot = await call('read_editor_report', { file: report });
  assert.equal(snapshot.source, 'saved_report');
  const data = snapshot.report;
  assert.deepEqual(data, JSON.parse(readFileSync(report, 'utf8').replace(/^\uFEFF/, '')));
  for (const metadata of [result, data]) {
    assert.equal(metadata.cutFrame, cutFrame);
    assert.equal(metadata.title, request.title);
    assert.equal(metadata.enterFrames, request.enterFrames ?? 8);
  }
  assert.equal(realpathSync.native(data.project), realpathSync.native(project));
  assert.equal(data.projectHash, hash(project));
  const c = data.composition;
  assert.deepEqual([c.width, c.height, c.duration, c.frameRate, c.time], [1920, 1080, 3, 24, 0]);
  assert.deepEqual([data.frames, data.hasAudio, data.rendered], [72, true, request.render]);
  assert.deepEqual(data.layers.map(l => l.name).sort(), ['Accent', 'Camera A', 'Camera B', 'Plate', 'Source', 'Title']);
  assert.equal(data.layers.find(l => l.name === 'Title').type, 'text');
  assert.equal(data.layers.filter(l => l.type === 'shape').length, 2);
  const media = data.layers.find(l => l.name === 'Source').source;
  assert.ok(media.type === 'footage' && !media.missing && media.file);
  assert.equal(hash(media.file), log.sourceHash);
  const cameras = [];
  for (const frame of [0, cutFrame - 1, cutFrame, 71]) {
    const shot = await call('inspect_scene', { file: report, time: frame / 24 });
    assert.equal(shot.selection, frame ? 'timing_estimate' : 'editor_snapshot');
    assert.equal(shot.frameIndex, frame);
    assert.equal(shot.cameraName, frame < cutFrame ? 'Camera A' : 'Camera B');
    cameras.push({ frame, name: shot.cameraName, selection: shot.selection });
  }
  return { projectHash: data.projectHash, cameras };
}

console.log('After Effects', mode, home);
try {
  const connected = await connectors.connect(id);
  assert.ok(connected.ok, connected.error);
  const tools = (await connectors.states())[0].tools;
  assert.deepEqual(tools.filter(t => !t.readOnly).map(t => t.name).sort(), writes);
  const doors = await connectors.forSession([{ plugin: id, name: id, type: 'stdio' }]);
  assert.equal(doors.length, 1);
  session = { ...env, OPENFILM_CONNECTORS: JSON.stringify(doors) };
  log.status = await call('editor_status');
  assert.equal(log.status.trusted, true, 'After Effects is unavailable or its executable signature did not verify');
  const create = { source, output: join(home, 'Original'), title: 'OPENFILM  /  MOTION', accent: '#33C0F0', mode, render: true };
  log.original = await call('create_shot', create);
  log.first = await verify(log.original, create, 36);
  const edit = { project: log.original.project, output: join(home, 'Revised'), title: 'OPENFILM  /  SECOND CUT',
    accent: '#FF9557', cutFrame: 24, enterFrames: 12, mode, render: false };
  log.revised = await call('edit_shot', edit);
  log.second = await verify(log.revised, edit, 24);
  assert.notEqual(log.first.projectHash, log.second.projectHash);
  const render = { project: log.revised.project, output: join(home, 'Render') };
  log.render = await call('render_shot', render);
  assert.equal(log.render.project, render.project);
  generated(render.output, log.render.video);
  assert.notEqual(hash(log.render.video), hash(log.original.video));
  assert.equal(hash(log.original.project), log.first.projectHash, 'The original project was overwritten');
  assert.equal(hash(log.revised.project), log.second.projectHash, 'Rendering modified the revised project');
  assert.equal(hash(source), log.sourceHash, 'Source media was overwritten');
  assert.deepEqual(log.approvals, writes);
  const finished = hash(log.render.video);
  await assert.rejects(call('render_shot', render), /EEXIST|already exists/i);
  assert.equal(hash(log.render.video), finished, 'Repeated output was overwritten');
  log.refusedOverwrite = true;
  if (values.desktop) {
    // The revised shot is still open. A late request targeting the older
    // version must not replace the active project or discard any changes.
    await assert.rejects(call('edit_shot', { ...edit, output: join(home, 'WrongProject') }), /exact OpenFilm project/);
    assert.equal(hash(log.revised.project), log.second.projectHash);
    log.refusedWrongProject = true;
  }
  connectors.disconnect(id);
  assert.equal((await connectors.states())[0].connected, false);
  log.passed = true;
  console.log('PASS', log.original.video, log.render.video);
} catch (error) {
  log.error = error.message;
  throw error;
} finally {
  save();
  await connectors.close();
}
