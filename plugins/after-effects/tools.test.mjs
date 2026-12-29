import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { inspector } from 'openfilm/project-tools';
import { aerenderPath, afterFXPath, editorSpec, tools, validReport } from './tools.mjs';

const script = join(import.meta.dirname, 'OpenFilmInspect.jsx');
const api = inspector({ id: 'after-effects', tools, script, valid: validReport });
const xml = '\uFEFF<?xml version="1.0" encoding="UTF-8"?>' +
  '<AfterEffectsProject xmlns="http://www.adobe.com/products/aftereffects" majorVersion="1" minorVersion="0">' +
  '<ProjectXMPMetadata><![CDATA[<fileReference fullpath="skip"/>]]></ProjectXMPMetadata>' +
  '<Fold><Item><string>Folder</string><Sfdr><Item><string>镜头 &#49; &amp; 2</string><cdta bdata="1122"/>' +
  '<Layr><string><![CDATA[A < B]]></string><tdgp><string>skip</string></tdgp></Layr>' +
  '<Layr><string/><string>comment</string></Layr><CLay><string>Custom View</string></CLay>' +
  '<SLay/><SecL/><string>comment</string></Item></Sfdr></Item>' +
  '<Item><Pin><Als2><fileReference fullpath="C:\\QA\\A&amp;B.mov" platform="Win" target_is_folder="0"/>' +
  '<fileReference fullpath="//server/素材" target_is_folder="1"/><fileReference/></Als2></Pin></Item></Fold></AfterEffectsProject>';

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'of-ae-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return { dir, project: join(dir, '镜头 A.AEPX'), file: join(dir, '报告 A.json') };
}

test('After Effects overrides never launch an unverified editor or renderer and XML stays usable', async t => {
  const { dir, project } = await fixture(t);
  const app = join(await realpath(dir), 'AfterFX.exe');
  const previous = process.env.AFTER_EFFECTS_PATH;
  t.after(() => {
    if (previous === undefined) delete process.env.AFTER_EFFECTS_PATH;
    else process.env.AFTER_EFFECTS_PATH = previous;
  });
  await writeFile(app, 'unsigned placeholder');
  await writeFile(join(dir, 'aerender.exe'), 'unsigned renderer');
  await writeFile(project, xml);
  process.env.AFTER_EFFECTS_PATH = app;
  const testTool = { name: 'test_launch', readOnly: false, inputSchema: { properties: {} },
    run() { assert.fail('An unsigned executable reached the launch tool.'); } };
  const { call } = inspector({ id: 'after-effects', ...editorSpec, script, tools: [...tools, testTool],
    paths() { assert.fail('The override must take precedence.'); } });
  const status = await call('editor_status');
  assert.equal(status.trusted, false);
  assert.equal(status.batch, null);
  assert.equal(status.licenseChecked, false);
  if (process.platform === 'win32') {
    assert.equal(status.editor, app);
    assert.equal(status.mode, 'untrusted_executable');
    assert.notEqual(status.signature.status, 'Valid');
  }
  await assert.rejects(call('test_launch'), /Cannot start|Cannot find/);
  await assert.rejects(aerenderPath(app), /Cannot start aerender/);
  await assert.rejects(afterFXPath(app), /Cannot start AfterFX\.com/);
  assert.equal((await call('inspect_project', { project })).source, 'aepx');
  process.env.AFTER_EFFECTS_PATH = app + ' -r file.jsx';
  assert.equal((await call('editor_status')).editor, null);
});

test('all tools are read-only and reject command arguments', async () => {
  assert.deepEqual(api.tools.map((tool) => tool.name), ['editor_status', 'read_editor_report', 'inspect_project', 'inspect_scene']);
  for (const tool of api.tools) {
    assert.equal(tool.annotations.readOnlyHint, true);
    await assert.rejects(api.call(tool.name, { command: 'unexpected' }), /Invalid or missing/);
  }
});

test('AEPX reads explicit composition layers and path strings, never resolving references or saving the file', async (t) => {
  const { dir, project } = await fixture(t);
  await writeFile(project, xml);
  const report = await api.call('inspect_project', { project });
  assert.deepEqual(report.compositions, [{ name: '镜头 1 & 2', layerCount: 2, layers: [{ name: 'A < B' }, { name: null }] }]);
  assert.deepEqual(report.references, [
    { path: 'C:\\QA\\A&B.mov', platform: 'Win', folder: false },
    { path: '//server/素材', platform: null, folder: true },
  ]);
  assert.equal(report.warnings.length, 2);
  assert.equal(await readFile(project, 'utf8'), xml);
  assert.deepEqual(await readdir(dir), ['镜头 A.AEPX']);
});

test('bad XML, entities, unsupported formats and paths fail without affecting a later valid call', async (t) => {
  const { project } = await fixture(t);
  for (const path of ['relative.aepx', '//server/project.aepx', project + '.aep', null]) {
    await assert.rejects(api.call('inspect_project', { project: path }), /absolute local|Binary/);
  }
  for (const bad of ['RIFX\0binary', '', '<other/>', '<AfterEffectsProject/>', xml.slice(0, -60),
    xml.replace('UTF-8', 'UTF-16'), xml.replace('&#49;', '&unknown;'), xml + '<other/>',
    '<!DOCTYPE project [<!ENTITY example "no">]><AfterEffectsProject><Fold/></AfterEffectsProject>']) {
    await writeFile(project, bad);
    await assert.rejects(api.call('inspect_project', { project }), /XML|UTF-8/);
  }
  await writeFile(project, '<AfterEffectsProject><Fold/></AfterEffectsProject>');
  assert.deepEqual((await api.call('inspect_project', { project })).compositions, []);
});

// Run the exact supplied JSX against an in-memory mock. No Adobe installation,
// user project, or shared global JSON implementation is involved.
async function mockEditor(options = {}) {
  class CompItem {}
  class AVLayer {}
  class CameraLayer {}
  class FootageItem {}
  function layer(Type, index, name, inPoint, outPoint, extra = {}) {
    return Object.freeze(Object.assign(new Type(), {
      index, name, inPoint, outPoint, startTime: inPoint, enabled: true, solo: false, parent: null,
      activeAtTime(time) { return this.enabled && time >= inPoint && time < outPoint; }, ...extra,
    }));
  }
  const layers = [
    layer(CameraLayer, 1, 'Wide', 0, 1),
    layer(CameraLayer, 2, 'Close', 1, 2),
    layer(AVLayer, 3, '测试\n图层 "🎥"', 0, 2, { source: Object.assign(new FootageItem(), {
      name: '素材.mov', file: { fsName: 'D:\\QA\\素材.mov' }, footageMissing: true,
    }) }),
    layer(AVLayer, 4, 'Disabled', 0, 2, { enabled: false }),
  ];
  const activeItem = Object.freeze(Object.assign(new CompItem(), {
    name: 'Sequence', width: 1280, height: 720, frameRate: 30, time: 0.5, duration: 2,
    displayStartTime: 3600, workAreaStart: 0, workAreaDuration: 2, activeCamera: layers[0],
    numLayers: layers.length, layer: (i) => layers[i - 1],
  }));
  const project = Object.freeze({ file: null, activeItem: options.empty ? null : activeItem });
  const output = { alerts: [], writes: 0 };
  class File {
    constructor(path) { this.fsName = path; this.exists = options.exists; }
    open(mode) { assert.equal(mode, 'w'); return !options.denied; }
    write(data) { output.writes++; output.data = data; return true; }
    close() { return !options.closeError; }
  }
  runInNewContext(await readFile(script, 'utf8'), {
    CompItem, AVLayer, CameraLayer, FootageItem, File, ShapeLayer: class {}, LightLayer: class {}, TextLayer: class {},
    JSON: undefined, app: { version: 'mock', project }, Folder: { temp: { fullName: 'D:/Temp' } },
    alert(message) { output.alerts.push(message); },
  });
  return output;
}

test('JSX exports the unsaved composition and both report tools preserve the cut boundary', async (t) => {
  const { file } = await fixture(t);
  const { writes, data, alerts } = await mockEditor();
  assert.equal(writes, 1);
  assert.match(alerts[0], /^OpenFilm report\nD:\/Temp\/openfilm-after-effects-.*\.json$/);
  await writeFile(file, '\uFEFF' + data);
  const { report } = await api.call('read_editor_report', { file });
  assert.equal(report.project, null);
  assert.equal(report.layers[2].name, '测试\n图层 "🎥"');
  assert.equal(report.layers[2].source.file, 'D:\\QA\\素材.mov');
  assert.equal(report.layers[2].source.missing, true);
  const current = await api.call('inspect_scene', { file });
  assert.equal(current.selection, 'editor_snapshot');
  assert.equal(current.cameraName, 'Wide');
  assert.equal(current.frameIndex, 15);
  assert.equal((await api.call('inspect_scene', { file, time: 0.999 })).cameraName, 'Wide');
  const cut = await api.call('inspect_scene', { file, time: 1 });
  assert.equal(cut.selection, 'timing_estimate');
  assert.equal(cut.cameraName, 'Close');
  assert.equal(cut.frameIndex, 30);
  assert.deepEqual(cut.layers.map((layer) => layer.index), [2, 3]);
  assert.equal(await readFile(file, 'utf8'), '\uFEFF' + data);
  report.layers[2].solo = true;
  await writeFile(file, JSON.stringify(report));
  const solo = await api.call('inspect_scene', { file, time: 1.3 });
  assert.equal(solo.cameraName, null);
  assert.deepEqual(solo.layers.map((layer) => layer.index), [3]);
});

test('JSX reports missing selection, filename collision, write permission and close errors', async () => {
  for (const option of ['empty', 'exists', 'denied', 'closeError']) {
    const output = await mockEditor({ [option]: true });
    assert.equal(output.writes, option === 'closeError' ? 1 : 0);
    assert.match(output.alerts[0], /^OpenFilm: /);
  }
});

test('readers fail closed for wrong source, mismatched cameras, invalid layers and impossible requested times', async (t) => {
  const { file } = await fixture(t);
  const { data } = await mockEditor();
  const report = JSON.parse(data);
  await writeFile(file, data);
  for (const time of ['0', -1, 2, null, NaN]) await assert.rejects(api.call('inspect_scene', { file, time }), /time/);
  for (const bad of ['{', 'null', JSON.stringify({ ...report, connector: 'unity' }),
    JSON.stringify({ ...report, layers: [null] }),
    JSON.stringify({ ...report, composition: { ...report.composition, activeCameraIndex: 3 } })]) {
    await writeFile(file, bad);
    for (const name of ['read_editor_report', 'inspect_scene']) await assert.rejects(api.call(name, { file }));
  }
});
