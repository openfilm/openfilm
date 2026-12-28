import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { tools } from './tools.mjs';

const script = fileURLToPath(new URL('./openfilm_inspect.py', import.meta.url));
const check = tools.find((tool) => tool.name === 'check_cache');
const scene = tools.find((tool) => tool.name === 'inspect_scene');

async function folder(t) {
  const dir = await mkdtemp(join(tmpdir(), 'of-houdini-缓存 '));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}

test('cache checks separate missing, zero-byte and non-file frames without changing the folder', async (t) => {
  const dir = await folder(t);
  const path = (token) => join(dir, '烟 雾.' + token + '.bgeo.sc');
  await writeFile(path('0001'), 'one');
  await writeFile(path('0003'), '');
  await mkdir(path('0004'));
  await writeFile(path('0005'), 'five');
  const before = await readdir(dir);
  assert.equal(check.readOnly, true);
  for (const token of ['$F4', '${F4}', '####']) {
    const pattern = path(token);
    const report = await check.run({ pattern, start: 1, end: 5 });
    assert.deepEqual(report, { pattern, start: 1, end: 5, step: 1, expected: 5, present: 2,
      complete: false, missing: [2], empty: [3], invalid: [{ frame: 4, reason: 'not a regular file' }] });
    assert.equal((await check.run({ pattern, start: 1, end: 5, step: 4 })).complete, true);
  }
  assert.deepEqual(await readdir(dir), before);
  assert.equal(await readFile(path('0003'), 'utf8'), '');
});

test('padded negative frames, zero, unpadded sequences and an end between steps', async (t) => {
  const dir = await folder(t);
  for (const frame of ['-002', '0000', '0002', '2', '4']) await writeFile(join(dir, frame + '.vdb'), 'vdb');
  const negative = await check.run({ pattern: join(dir, '$F4.vdb'), start: -2, end: 3, step: 2 });
  assert.equal(negative.complete, true);
  assert.equal(negative.expected, 3);
  const plain = await check.run({ pattern: join(dir, '$F.vdb'), start: 2, end: 4, step: 2 });
  assert.equal(plain.present, 2);
});

test('cache checks reject ambiguous patterns, unsafe paths, invalid ranges and excessive work', async (t) => {
  const dir = await folder(t);
  const request = { pattern: join(dir, 'sim.$F4.bgeo'), start: 1, end: 3 };
  for (const pattern of ['relative.$F4', '//host/share/test.####', ...[
    'no-frame', '$F4.####', '$F2.$F', '$HIP.$F4', '$FF', '$F0', '$F99', '`chs("file")`.$F', '*/cache.$F',
  ].map((name) => join(dir, name))]) {
    await assert.rejects(check.run({ ...request, pattern }), /path|token|padding/i);
  }
  for (const args of [{ start: 4 }, { step: 0 }, { step: -1 }, { start: '1' }, { end: 1.5 }, { end: 10001 }]) {
    await assert.rejects(check.run({ ...request, ...args }), /integer|10,000/);
  }
  await assert.rejects(check.run({ ...request, pattern: join(dir, 'gone', 'sim.$F4') }), /ENOENT/);
  const link = join(dir, 'link');
  const target = join(dir, 'target');
  await mkdir(target);
  await symlink(target, link, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(check.run({ ...request, pattern: join(link, 'sim.$F4') }), /cache folder/);
  await assert.rejects(check.run(request, { signal: AbortSignal.abort() }), /aborted/);
});

test('only a non-empty trusted HIP file is passed to the fixed inspection script after approval', async (t) => {
  const dir = await folder(t);
  const ctx = { script, app: 'hython.exe', runEditor: (options) => options };
  assert.equal(scene.readOnly, false);
  for (const extension of ['hip', 'HIPNC', 'hiplc']) {
    const file = join(dir, '镜头 & 模拟.' + extension);
    await writeFile(file, 'test');
    const { exitMessage, ...options } = await scene.run({ file }, ctx);
    assert.deepEqual(options, { args: [script], env: { OPENFILM_HOUDINI_SCENE: file } });
    assert.equal(typeof exitMessage, 'function');
    await assert.rejects(scene.run({ file }, { app: null }), /hython/);
  }
  const empty = join(dir, 'empty.hip');
  await writeFile(empty, '');
  await assert.rejects(scene.run({ file: empty }, ctx), /empty/);
  await assert.rejects(scene.run({ file: empty + '.py' }, ctx), /hip/);
  await assert.rejects(scene.run({ file: 'relative.hip' }, ctx), /absolute/);
  await mkdir(join(dir, 'folder.hip'));
  await assert.rejects(scene.run({ file: join(dir, 'folder.hip') }, ctx), /regular/);
});

test('hython license failures explain local services and offline fallback without forwarding client details', async (t) => {
  const file = join(await folder(t), 'example.hip');
  await writeFile(file, 'test');
  const { exitMessage } = await scene.run({ file }, { script, app: 'hython.exe', runEditor: options => options });
  for (const message of [
    exitMessage('No licenses could be found to run this application.', 'private-server'),
    exitMessage('', 'Please check for a valid license server host private-server'),
  ]) {
    assert.match(message, /License Administrator.*HoudiniServer.*HoudiniLicenseServer.*check_cache/);
    assert.doesNotMatch(message, /private-server/);
  }
  assert.equal(exitMessage('', 'Failed to load scene'), undefined);
  const rejected = exitMessage('', 'Traceback ... private-path\nError:       Invalid .hip file header');
  assert.match(rejected, /invalid \.hip file header.*complete scene/);
  assert.doesNotMatch(rejected, /Traceback|private-path/);
});

test('Python inspector with a stub hou module reads raw templates and never replaces a GUI scene', async (t) => {
  const dir = await folder(t);
  // Only the allowed calls exist. Cooking, saving or evaluating any expression fails this test.
  const stub = String.raw`
import os, runpy, sys, tempfile
from types import SimpleNamespace as NS
script, directory = sys.argv[1:]
tempfile.tempdir = directory
events = []
class WarningOnLoad(Exception): pass
def load(path, ignore_load_warnings):
    assert not ignore_load_warnings and path == os.environ["OPENFILM_HOUDINI_SCENE"]
    events.append("load")
    raise WarningOnLoad("missing asset")
kind = NS(name=lambda: "filecache::2.0", nameComponents=lambda: ("", "", "filecache", "2.0"),
          category=lambda: NS(name=lambda: "Sop"))
node = NS(type=lambda: kind, path=lambda: "/obj/cache",
          parm=lambda n: NS(rawValue=lambda: "$HIP/geo/sim.$F4.bgeo.sc") if n == "file" else None)
def children(recurse_in_locked_nodes, sync_delayed_definition):
    assert not recurse_in_locked_nodes and not sync_delayed_definition
    return (node,)
hou = NS(hipFile=NS(path=lambda: "open.hip" if gui else os.environ["OPENFILM_HOUDINI_SCENE"], load=load),
         isUIAvailable=lambda: gui, fps=lambda: 25, frame=lambda: 4.5, applicationVersionString=lambda: "test",
         node=lambda path: NS(allSubChildren=children), LoadWarning=WarningOnLoad,
         playbar=NS(frameRange=lambda: (1, 120), playbackRange=lambda: (4, 20)),
         updateMode=NS(Manual="manual"), setUpdateMode=events.append)
sys.modules["hou"] = hou
for gui in (False, True, True):
    runpy.run_path(script, run_name="__main__")
    assert events == ["manual", "load"]
`;
  const file = join(dir, '测试 文件.hip');
  const report = join(dir, 'inspection.json');
  const windows = process.platform === 'win32';
  const run = spawnSync(windows ? 'python' : 'python3', ['-I', '-B', '-c', stub, script, dir], {
    env: { ...process.env, OPENFILM_HOUDINI_SCENE: file, OPENFILM_REPORT: report },
    encoding: 'utf8', timeout: 10_000, windowsHide: true,
  });
  if (run.error?.code === 'ENOENT' || (windows && run.status === 9009)) return t.skip('Python 3 unavailable');
  assert.equal(run.status, 0, run.stderr);
  const files = await readdir(dir);
  assert.equal(files.length, 3);
  for (const name of files) {
    const data = JSON.parse(await readFile(join(dir, name), 'utf8'));
    const gui = name !== 'inspection.json';
    assert.equal(data.connector, 'houdini');
    assert.equal(data.mode, gui ? 'gui' : 'hython');
    assert.equal(data.source, gui ? 'open.hip' : file);
    assert.deepEqual(data.warnings, gui ? [] : ['missing asset']);
    assert.deepEqual([data.fps, data.frame, data.frameRange, data.playbackRange], [25, 4.5, [1, 120], [4, 20]]);
    assert.deepEqual(data.nodes, [{ path: '/obj/cache', type: 'filecache::2.0', category: 'Sop' }]);
    assert.deepEqual(data.cacheTemplates, [{ node: '/obj/cache', parameter: 'file', template: '$HIP/geo/sim.$F4.bgeo.sc' }]);
  }
});
