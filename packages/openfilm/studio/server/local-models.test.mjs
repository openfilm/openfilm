import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import { createServer } from 'node:http';
import os, { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { after, before, test } from 'node:test';
import { patience } from '../../src/model-download.mjs';

patience.waitsMs = [];

/* the models as the library publishes them, listed with their sums in the package's local-models.json: two
   transcription models, a big one of two files and a small one */
const host = mkdtempSync(join(tmpdir(), 'library-host-'));
const files = { 'models/whisper-large-v3-turbo/encoder.onnx': 'onnx bytes', 'models/whisper-large-v3-turbo/config.json': 'vocab bytes' };
const whisper = { 'models/whisper-small/config.json': '{}' };
for (const [rel, body] of Object.entries({ ...files, ...whisper })) { mkdirSync(join(host, rel, '..'), { recursive: true }); writeFileSync(join(host, rel), body); }
const listed = (/** @type {Record<string, string>} */ some) => Object.entries(some).map(([path, body]) => ({ path, bytes: body.length, sha256: createHash('sha256').update(body).digest('hex') }));
const pkg = mkdtempSync(join(tmpdir(), 'library-package-'));
writeFileSync(join(pkg, 'local-models.json'), JSON.stringify({ version: 1, models: [{ id: 'whisper-small', files: listed(whisper) }, { id: 'whisper-large-v3-turbo', files: listed(files) }] }));
const library = createServer((req, res) => {
  /* only what is in the fake library's folder */
  const at = resolve(host, decodeURIComponent(req.url ?? '').replace(/^\/library\//, ''));
  try {
    if (!at.startsWith(host + sep)) throw new Error('outside');
    res.end(readFileSync(at));
  } catch { res.writeHead(404); res.end(); }
});

/** @type {import('node:http').Server} */
let api;
let base = '';
before(async () => {
  await new Promise((done) => library.listen(0, '127.0.0.1', () => done(undefined)));
  process.env.OPENFILM_LIBRARY_URL = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (library.address()).port}/library`;
  process.env.OPENFILM_LIBRARY_CACHE = mkdtempSync(join(tmpdir(), 'library-cache-'));
  process.env.OPENFILM_BUILT_IN_LIBRARY = pkg;
  /* the choices of Settings → Services, which a model coming or going moves: the test's own */
  process.env.OPENFILM_HOME = mkdtempSync(join(tmpdir(), 'local-models-home-'));
  const { localModelsRoute } = await import('./local-models.mjs');
  const { json } = await import('./http.mjs');
  api = createServer((req, res) => {
    const parts = (req.url ?? '').split('/').filter(Boolean).slice(2);
    localModelsRoute(req, res, parts).catch((/** @type {any} */ e) => json(res, e.status ?? 500, { error: e.message, ...e.extra }));
  });
  await new Promise((done) => api.listen(0, '127.0.0.1', () => done(undefined)));
  base = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (api.address()).port}/api/local-models`;
});
after(() => { library.close(); api.close(); });

const call = async (/** @type {string} */ path, method = 'GET', body = undefined) => {
  const res = await fetch(`${base}${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, .../** @type {{ models?: any[], device?: any, code?: string }} */ (await res.json()) };
};

test('voice input offers the speech models installed and on, SenseVoiceSmall first, which never makes subtitles', async (t) => {
  const { changeSettings, readSettings } = await import('./keys.mjs');
  const { chooseProvider } = await import('./providers/index.mjs');
  const { voiceModels } = await import('./providers/local.mjs');
  const { hearsHere } = await import('./local-voice.mjs');
  const manifest = join(pkg, 'local-models.json');
  const original = readFileSync(manifest, 'utf8');
  const entries = JSON.parse(original);
  for (const id of ['sensevoice-small', 'birefnet-lite']) {
    const path = `models/${id}/model.onnx`;
    entries.models.push({ id, files: listed({ [path]: 'test' }) });
    mkdirSync(join(pkg, path, '..'), { recursive: true });
    writeFileSync(join(pkg, path), 'test');
  }
  writeFileSync(manifest, JSON.stringify(entries));
  t.after(async () => {
    writeFileSync(manifest, original);
    rmSync(join(pkg, 'models'), { recursive: true, force: true });
    rmSync(join(process.env.OPENFILM_LIBRARY_CACHE, 'models'), { recursive: true, force: true });
    await changeSettings((s) => { s.off = []; s.model = {}; s.use = {}; });
    await call('');
  });
  const offered = async () => voiceModels(await readSettings()).map((m) => m.id);
  assert.deepEqual(await offered(), ['sensevoice-small'], 'a model that hears nothing is not among them');
  assert.equal(await chooseProvider('asr'), null, 'it times no word, so it is never chosen for subtitles');
  assert.equal(hearsHere('sensevoice-small', await readSettings()), true);
  assert.equal(hearsHere('birefnet-lite', await readSettings()), false);
  await changeSettings((s) => { s.off = ['local']; });
  assert.deepEqual(await offered(), [], 'none while Local services is off');
  assert.ok((await call('')).models.filter((m) => !m.vision).every((m) => !m.on));
  await call('/sensevoice-small', 'PUT', { on: true });
  assert.deepEqual(await offered(), ['sensevoice-small'], 'turned on, the whole is on again');
  for (const [path, body] of Object.entries({ ...files, ...whisper })) {
    mkdirSync(join(pkg, path, '..'), { recursive: true });
    writeFileSync(join(pkg, path), body);
  }
  assert.deepEqual(await offered(), ['sensevoice-small', 'whisper-small', 'whisper-large-v3-turbo']);
  await call('/sensevoice-small', 'PUT', { on: false });
  assert.deepEqual(await offered(), ['whisper-small', 'whisper-large-v3-turbo']);
  assert.equal((await call('/sensevoice-small/dictate', 'POST')).status, 404);
});

test('SenseVoice can use its pinned conversion before mirroring, without overriding a custom library', async (t) => {
  const { fetchLibrary } = await import('./library.mjs');
  const custom = process.env.OPENFILM_LIBRARY_URL;
  const rel = 'models/sensevoice-small/tokens.txt';
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    calls.push(url);
    return url.startsWith('https://huggingface.co/') ? new Response('tokens') : new Response(null, { status: 404 });
  });
  try {
    assert.equal(await fetchLibrary(rel), null);
    assert.deepEqual(calls, [custom + '/' + rel]);
    delete process.env.OPENFILM_LIBRARY_URL;
    const path = await fetchLibrary(rel);
    assert.equal(readFileSync(path, 'utf8'), 'tokens');
    assert.match(calls.at(-1), /^https:\/\/huggingface\.co\/csukuangfj\/sherpa-onnx-sense-voice-[\w-]+\/resolve\/[a-f0-9]{40}\/tokens\.txt$/);
    assert.equal(await fetchLibrary('models/sensevoice-small/other.txt'), null);
    assert.equal(calls.length, 4);
  } finally {
    process.env.OPENFILM_LIBRARY_URL = custom;
    rmSync(join(process.env.OPENFILM_LIBRARY_CACHE, 'models'), { recursive: true, force: true });
  }
});

test('the catalog uses each cache volume, including a cache that has not been created yet', async (t) => {
  const home = process.env.OPENFILM_HOME;
  const cache = process.env.OPENFILM_LIBRARY_CACHE;
  t.mock.method(fs, 'statfs', async (path) => ({ bavail: path === home ? 1 : 2, bsize: 4096 }));
  const { models, device } = await call('');
  assert.equal(device.platform, process.platform);
  assert.equal(device.arch, process.arch);
  assert.equal(typeof device.cpu, 'string');
  assert.equal(device.totalMemoryBytes, os.totalmem());
  assert.equal(device.freeDiskBytes, 8192);
  assert.equal(device.visionFreeDiskBytes, 4096);
  assert.equal(existsSync(join(cache, 'models')), false);
  assert.equal(existsSync(join(home, 'cache', 'vision')), false);
  const vision = models.filter((m) => m.vision);
  assert.equal(vision.length, 8);
  assert(vision.every((m) => m.requiredDiskBytes === m.bytes && m.compatibility === 'disk'));
  const id = vision[0].id;
  const denied = await call(`/${id}/install`, 'POST');
  assert.deepEqual([denied.status, denied.code], [409, 'disk']);
  assert.equal((await call(`/${id}`, 'PUT', { on: true })).status, 409);
  assert.equal((await call(`/${id}`, 'DELETE')).status, 200);
});

test('install rechecks disk and physical memory before spawning a worker and returns a fresh catalog', async (t) => {
  let free = 21, ram = 16e9;
  t.mock.method(fs, 'statfs', async () => ({ bavail: free, bsize: 1 }));
  t.mock.method(os, 'totalmem', () => ram);
  const turbo = (result) => result.models.find((m) => m.id === 'whisper-large-v3-turbo');
  assert.equal(turbo(await call('')).compatibility, 'ok');
  free = 20;
  const denied = await call('/whisper-large-v3-turbo/install', 'POST');
  assert.deepEqual([denied.status, denied.code, denied.device.freeDiskBytes, turbo(denied).requiredDiskBytes],
    [409, 'disk', 20, 21]);
  free = 1e9;
  ram = 8 * 2 ** 30;
  assert.equal(turbo(await call('')).compatibility, 'tight', 'model fits but leaves little room for the editor');
  ram = 5e9;
  const tooBig = await call('/whisper-large-v3-turbo/install', 'POST');
  assert.deepEqual([tooBig.status, tooBig.code, turbo(tooBig).compatibility], [409, 'memory', 'memory']);
  assert.equal(tooBig.models.find((m) => m.id === 'whisper-small').compatibility, 'ok');
  assert(tooBig.models.filter((m) => m.vision).every((m) => m.compatibility === 'ok'));
  assert(!existsSync(join(process.env.OPENFILM_LIBRARY_CACHE, 'models', 'whisper-large-v3-turbo.json')));
});

test('a cached file counts, a stale partial does not, and a live partial reserves only its remaining bytes', async (t) => {
  const cache = join(process.env.OPENFILM_LIBRARY_CACHE, 'models');
  const dir = join(cache, 'whisper-large-v3-turbo');
  const turbo = (result) => result.models.find((m) => m.id === 'whisper-large-v3-turbo');
  t.mock.method(fs, 'statfs', async () => ({ bavail: 7, bsize: 1 }));
  mkdirSync(dir, { recursive: true });
  try {
    writeFileSync(join(dir, 'config.json'), 'vocab bytes');
    writeFileSync(join(dir, 'encoder.onnx.part-0'), 'stale');
    const waiting = turbo(await call(''));
    assert.deepEqual([waiting.requiredDiskBytes, waiting.compatibility], [10, 'disk']);
    writeFileSync(join(cache, 'whisper-large-v3-turbo.json'), JSON.stringify({ pid: process.pid, at: Date.now() }));
    writeFileSync(join(dir, `encoder.onnx.part-${process.pid}`), 'onnx');
    const running = turbo(await call(''));
    assert.deepEqual([running.installing.bytes, running.requiredDiskBytes, running.compatibility], [15, 6, 'ok']);
    const busy = await call('/whisper-small/install', 'POST');
    assert.deepEqual([busy.status, busy.code], [409, 'disk']);
  } finally { rmSync(cache, { recursive: true, force: true }); }
});

test('unavailable volume information is distinct from a full disk', async (t) => {
  t.mock.method(fs, 'statfs', async () => { throw new Error('unknown'); });
  t.mock.method(os, 'totalmem', () => 8e9);
  const { device, models } = await call('');
  assert.equal(device.freeDiskBytes, null);
  assert.equal(device.visionFreeDiskBytes, null);
  assert(models.every((m) => m.compatibility === 'unknown'));
});

test('a pending effect reserves its volume and cannot be interrupted from the store', async (t) => {
  const effect = (result) => result.models.find((m) => m.id === 'selfie-segmenter');
  const free = effect(await call('')).bytes;
  t.mock.method(fs, 'statfs', async () => ({ bavail: free, bsize: 1 }));
  const request = globalThis.fetch;
  const { promise, resolve } = Promise.withResolvers();
  t.mock.method(globalThis, 'fetch', (url, options) => url.startsWith(base) ? request(url, options) : promise);
  try {
    const result = await call('/selfie-segmenter/install', 'POST');
    assert.equal(result.status, 200);
    assert.equal(effect(result).installing.bytes, 0);
    assert.equal(result.models.find((m) => m.id === 'whisper-small').compatibility, 'disk');
    assert.equal((await call('/selfie-segmenter', 'DELETE')).status, 409);
  } finally { resolve(new Response('offline', { status: 503 })); }
  for (let i = 0; i < 100 && effect(await call('')).installing; i++) await new Promise((done) => setTimeout(done, 10));
  assert.equal(effect(await call('')).failed, true);
  assert.equal((await call('/selfie-segmenter', 'DELETE')).status, 200);
});

test('removing a provider leaves shared files and temporary parts needed by another running download', async () => {
  const manifest = join(pkg, 'local-models.json');
  const original = readFileSync(manifest, 'utf8');
  const entries = JSON.parse(original);
  entries.models[0].files.push(...entries.models[1].files);
  const cache = join(process.env.OPENFILM_LIBRARY_CACHE, 'models');
  const dir = join(cache, 'whisper-large-v3-turbo');
  const part = join(dir, `encoder.onnx.part-${process.pid}`);
  try {
    writeFileSync(manifest, JSON.stringify(entries));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(cache, 'whisper-large-v3-turbo.json'), JSON.stringify({ pid: process.pid, at: Date.now() }));
    writeFileSync(join(dir, 'config.json'), 'vocab bytes');
    writeFileSync(part, 'onnx');
    const result = await call('/whisper-small', 'DELETE');
    assert.equal(result.status, 200);
    assert.equal(result.models.find((m) => m.id === 'whisper-small').requiredDiskBytes, 12);
    assert(existsSync(join(dir, 'config.json')));
    assert(existsSync(part));
  } finally {
    writeFileSync(manifest, original);
    rmSync(cache, { recursive: true, force: true });
  }
});

test('a local model is installed, turned off and on, and uninstalled', async () => {
  let { models } = await call('');
  assert.deepEqual(models?.filter((m) => !m.vision).map((m) => [m.id, m.kind, m.by, m.installed, m.on, m.builtIn]), [
    ['whisper-small', 'asr', 'OpenAI', false, false, false], ['whisper-large-v3-turbo', 'asr', 'OpenAI', false, false, false]]);
  const turbo = () => models?.find((m) => m.id === 'whisper-large-v3-turbo');
  assert.equal(turbo().bytes, 21, 'its files\' size');

  assert.equal((await call('/whisper-large-v3-turbo', 'PUT', { on: true })).status, 409, 'not before it is installed');
  ({ models } = await call('/whisper-large-v3-turbo/install', 'POST'));
  for (let i = 0; i < 100 && !turbo().installed; i++) {
    await new Promise((done) => setTimeout(done, 100));
    ({ models } = await call(''));
  }
  assert.equal(turbo().installed, true, 'fetched and checked, in a process of its own');
  assert.equal(turbo().requiredDiskBytes, 0);
  assert.equal(turbo().on, true);

  ({ models } = await call('/whisper-large-v3-turbo', 'PUT', { on: false }));
  assert.deepEqual([turbo().installed, turbo().on], [true, false], 'kept, not used');
  ({ models } = await call('/whisper-large-v3-turbo', 'PUT', { on: true }));
  assert.equal(turbo().on, true);

  ({ models } = await call('/whisper-large-v3-turbo', 'DELETE'));
  assert.deepEqual([turbo().installed, turbo().on], [false, false]);
  for (const rel of Object.keys(files)) assert.equal(existsSync(join(/** @type {string} */ (process.env.OPENFILM_LIBRARY_CACHE), rel)), false, `${rel} thrown away`);

  assert.equal((await call('/someone-else', 'DELETE')).status, 404);
});

test('a model that is part of the checkout cannot be uninstalled', async () => {
  for (const [rel, body] of Object.entries(files)) { mkdirSync(join(pkg, rel, '..'), { recursive: true }); writeFileSync(join(pkg, rel), body); }
  const { models } = await call('/whisper-large-v3-turbo/install', 'POST');
  const turbo = models?.find((m) => m.id === 'whisper-large-v3-turbo');
  assert.deepEqual([turbo.installed, turbo.builtIn], [true, true]);
  assert.equal((await call('/whisper-large-v3-turbo', 'DELETE')).status, 409);
  /* gone from the checkout again for the next test: not installed, and what it made goes too */
  rmSync(join(pkg, 'models'), { recursive: true, force: true });
  assert.equal((await call('')).models?.find((m) => m.id === 'whisper-large-v3-turbo').installed, false);
});

test('a transcription model installed makes transcripts when nothing else was chosen for them, and uninstalled stops', async () => {
  const { readSettings } = await import('./keys.mjs');
  const { chooseProvider } = await import('./providers/index.mjs');
  assert.equal(await chooseProvider('asr'), null);
  let { models } = await call('/whisper-small/install', 'POST');
  for (let i = 0; i < 100 && !models?.find((m) => m.id === 'whisper-small').installed; i++) {
    await new Promise((done) => setTimeout(done, 100));
    ({ models } = await call(''));
  }
  /* what makes transcripts is worked out as they are made (providers/catalog.mjs), never written as the person's choice */
  assert.equal((await chooseProvider('asr'))?.id, 'local', 'the kind goes to it once it is here');
  assert.equal((await readSettings()).use.asr, undefined, 'and it is not chosen for the person');
  await assert.rejects(chooseProvider('cutout', { via: 'local' }), /No local model for cutout is installed/);

  await call('/whisper-small', 'PUT', { on: false });
  assert.equal(await chooseProvider('asr'), null, 'off: it makes nothing');
  await call('/whisper-small', 'PUT', { on: true });
  assert.equal((await chooseProvider('asr'))?.id, 'local');
  await call('/whisper-small', 'DELETE');
  assert.equal(await chooseProvider('asr'), null);
});

test('a download process that cannot start reports failure without crashing Studio', async () => {
  const executable = process.execPath;
  try {
    process.execPath = join(host, 'missing-node');
    const { models } = await call('/whisper-small/install', 'POST');
    const small = models?.find((m) => m.id === 'whisper-small');
    assert.equal(small.failed, true);
    assert.equal(small.installing, undefined);
    assert.match(small.error, /Could not start|ENOENT/);
    await new Promise((done) => setTimeout(done, 50));
    assert.equal((await call('')).status, 200, 'the spawn error is handled');
  } finally {
    process.execPath = executable;
    await call('/whisper-small', 'DELETE');
  }
});

test('a download process exiting before fetching reports failure instead of leaving a stale progress mark', async () => {
  const options = process.env.NODE_OPTIONS;
  try {
    process.env.NODE_OPTIONS = '--openfilm-invalid-download-option';
    let { models } = await call('/whisper-small/install', 'POST');
    for (let i = 0; i < 100 && !models?.find((m) => m.id === 'whisper-small').failed; i++) {
      await new Promise((done) => setTimeout(done, 50));
      ({ models } = await call(''));
    }
    const small = models?.find((m) => m.id === 'whisper-small');
    assert.equal(small.failed, true);
    assert.equal(small.installing, undefined);
    assert.match(small.error, /Model download process stopped \(exit \d+\)/);
  } finally {
    if (options === undefined) delete process.env.NODE_OPTIONS;
    else process.env.NODE_OPTIONS = options;
    await call('/whisper-small', 'DELETE');
  }
});

test('a model file can be a link to the copy another app keeps, which is never thrown away', async () => {
  const id = 'whisper-large-v3-turbo';
  const cache = /** @type {string} */ (process.env.OPENFILM_LIBRARY_CACHE);
  const folder = join(cache, 'models', id);
  const theirs = mkdtempSync(join(tmpdir(), 'another-app-'));
  const settled = async () => {
    let { models } = await call(`/${id}/install`, 'POST');
    for (let i = 0; i < 100 && models?.find((m) => m.id === id).installing; i++) {
      await new Promise((done) => setTimeout(done, 50));
      ({ models } = await call(''));
    }
    return models?.find((m) => m.id === id);
  };
  const [encoder] = Object.keys(files);
  const copy = join(theirs, 'encoder.onnx');
  const link = join(cache, encoder);
  /* not published meanwhile: only the linked copy can make the model ready */
  renameSync(join(host, encoder), join(host, 'away.onnx'));
  try {
    writeFileSync(copy, files[encoder]);
    mkdirSync(folder, { recursive: true });
    symlinkSync(copy, link);
    assert.equal((await settled()).installed, true, 'the linked file is used');
    assert.equal((await call(`/${id}`, 'DELETE')).status, 200);
    assert.equal(lstatSync(link, { throwIfNoEntry: false }), undefined, 'the link is thrown away');
    assert.equal(readFileSync(copy, 'utf8'), files[encoder], 'and what it pointed at stays');

    writeFileSync(copy, 'other bytes');
    symlinkSync(copy, link);
    const wrong = await settled();
    assert.equal(wrong.installed, false);
    assert.match(wrong.error, /encoder\.onnx: SHA-256 checksum mismatch$/);
    assert.equal(lstatSync(link, { throwIfNoEntry: false }), undefined);
    assert.equal(readFileSync(copy, 'utf8'), 'other bytes', 'another file is refused, not removed');

    /* a linked folder would have its own files thrown away with the model */
    writeFileSync(copy, files[encoder]);
    rmSync(folder, { recursive: true });
    symlinkSync(theirs, folder, 'junction');
    assert.equal((await settled()).installed, false);
    await call(`/${id}`, 'DELETE');
    assert.equal(readFileSync(copy, 'utf8'), files[encoder]);
  } finally {
    renameSync(join(host, 'away.onnx'), join(host, encoder));
    rmSync(folder, { recursive: true, force: true });
    rmSync(theirs, { recursive: true, force: true });
    await call(`/${id}`, 'DELETE');
  }
});

for (const change of ['replace', 'edit', 'remove']) {
  test(`a linked model stops being ready when its owner changes the file (${change})`, async () => {
    const { fetchModel, modelEntry, modelReady, modelFile, removeModel, modelBytesHere } = await import('../../src/local-models.mjs');
    const { libraryFile } = await import('./library.mjs');
    const model = modelEntry('whisper-small');
    assert.ok(model);
    const rel = model.files[0].path;
    const link = join(/** @type {string} */ (process.env.OPENFILM_LIBRARY_CACHE), rel);
    const theirs = mkdtempSync(join(tmpdir(), 'model-owner-'));
    const copy = join(theirs, 'config.json');
    try {
      mkdirSync(join(link, '..'), { recursive: true });
      writeFileSync(copy, '{}');
      symlinkSync(copy, link);
      assert.equal(modelBytesHere(model), model.files[0].bytes, 'the linked file needs no download space');
      assert.equal(modelFile(rel), null, 'verify before first use');
      assert.equal(await fetchModel(model), true);
      assert.equal(modelReady(model), true);
      assert.equal(modelFile(rel), link);
      if (change === 'replace') {
        writeFileSync(copy + '.new', '[]');
        renameSync(copy + '.new', copy);
      } else if (change === 'edit') {
        writeFileSync(copy, 'edited in place');
      } else {
        rmSync(copy);
      }
      assert.equal(modelReady(model), false, 'the old mark no longer applies');
      assert.equal(modelFile(rel), null, 'an unchecked target is not usable');
      assert.equal(libraryFile(rel), null, 'the ordinary library never follows an external link');
      if (change === 'remove') {
        removeModel(model);
        assert.equal(lstatSync(link, { throwIfNoEntry: false }), undefined);
        writeFileSync(copy, '{}');
        assert.equal(modelReady(model), false, 'the removed model stays removed');
      } else if (change === 'replace') {
        assert.equal(await fetchModel(model), false, 'reinstall checks the new bytes');
        assert.equal(readFileSync(copy, 'utf8'), '[]');
        assert.equal(lstatSync(link, { throwIfNoEntry: false }), undefined);
      } else {
        writeFileSync(copy, '{}');
        assert.equal(await fetchModel(model), true);
        assert.equal(modelReady(model), true, 'reinstall revalidates the repaired target');
      }
    } finally {
      removeModel(model);
      rmSync(link, { force: true });
      rmSync(theirs, { recursive: true, force: true });
    }
  });
}

test('a cache sharing the package folder’s name prefix still needs verification', async () => {
  const { fetchModel, modelEntry, modelReady, removeModel } = await import('../../src/local-models.mjs');
  const model = modelEntry('whisper-small');
  assert.ok(model);
  const cache = /** @type {string} */ (process.env.OPENFILM_LIBRARY_CACHE);
  const sibling = mkdtempSync(pkg + '-cache-');
  const link = join(sibling, model.files[0].path);
  const other = join(sibling, 'other.json');
  try {
    process.env.OPENFILM_LIBRARY_CACHE = sibling;
    mkdirSync(join(link, '..'), { recursive: true });
    writeFileSync(other, '[]');
    symlinkSync(other, link);
    assert.equal(modelReady(model), false);
    assert.equal(await fetchModel(model), false);
    assert.equal(readFileSync(other, 'utf8'), '[]');
    assert.equal(lstatSync(link, { throwIfNoEntry: false }), undefined);
  } finally {
    removeModel(model);
    process.env.OPENFILM_LIBRARY_CACHE = cache;
    rmSync(sibling, { recursive: true, force: true });
  }
});

test('install can replace a dangling model link with a verified download', async () => {
  const { fetchModel, modelEntry, modelReady, removeModel } = await import('../../src/local-models.mjs');
  const model = modelEntry('whisper-small');
  assert.ok(model);
  const link = join(/** @type {string} */ (process.env.OPENFILM_LIBRARY_CACHE), model.files[0].path);
  const theirs = mkdtempSync(join(tmpdir(), 'gone-model-'));
  try {
    mkdirSync(join(link, '..'), { recursive: true });
    symlinkSync(join(theirs, 'gone.json'), link);
    assert.equal(await fetchModel(model), true);
    assert.equal(modelReady(model), true);
    assert.ok(lstatSync(link).isFile());
    assert.equal(existsSync(join(theirs, 'gone.json')), false);
  } finally {
    removeModel(model);
    rmSync(link, { force: true });
    rmSync(theirs, { recursive: true, force: true });
  }
});

test('install and cancellation leave missing files and unfinished downloads in another app’s folder alone', async () => {
  const { fetchModel, modelEntry, removeModel } = await import('../../src/local-models.mjs');
  const model = modelEntry('whisper-small');
  assert.ok(model);
  const folder = join(/** @type {string} */ (process.env.OPENFILM_LIBRARY_CACHE), 'models', model.id);
  const theirs = mkdtempSync(join(tmpdir(), 'linked-model-dir-'));
  try {
    mkdirSync(join(folder, '..'), { recursive: true });
    rmSync(folder, { recursive: true, force: true });
    symlinkSync(theirs, folder, 'junction');
    assert.equal(await fetchModel(model), false);
    assert.equal(existsSync(join(theirs, 'config.json')), false);
    const part = join(theirs, 'config.json.part');
    writeFileSync(part, 'in progress');
    removeModel(model);
    assert.equal(readFileSync(part, 'utf8'), 'in progress');
  } finally {
    rmSync(folder, { recursive: true, force: true });
    rmSync(theirs, { recursive: true, force: true });
    removeModel(model);
  }
});

test('a corrupt file is rejected with a reason, and Install retries successfully', async () => {
  const file = join(host, 'models/whisper-small/config.json');
  const original = readFileSync(file);
  let models;
  try {
    writeFileSync(file, 'damaged file');
    ({ models } = await call('/whisper-small/install', 'POST'));
    for (let i = 0; i < 100 && !models?.find((m) => m.id === 'whisper-small').failed; i++) {
      await new Promise((done) => setTimeout(done, 50));
      ({ models } = await call(''));
    }
    const small = models?.find((m) => m.id === 'whisper-small');
    assert.equal(small.failed, true);
    assert.equal(small.installed, false);
    assert.equal(small.installing, undefined);
    assert.match(small.error, /^models\/whisper-small\/config\.json: 127\.0\.0\.1:\d+: a file of another size$/);
    assert.equal(existsSync(join(process.env.OPENFILM_LIBRARY_CACHE, 'models/whisper-small/config.json')), false);
  } finally { writeFileSync(file, original); }
  ({ models } = await call('/whisper-small/install', 'POST'));
  for (let i = 0; i < 100 && !models?.find((m) => m.id === 'whisper-small').installed; i++) {
    await new Promise((done) => setTimeout(done, 50));
    ({ models } = await call(''));
  }
  const small = models?.find((m) => m.id === 'whisper-small');
  assert.equal(small.installed, true);
  assert.equal(small.failed, undefined);
  assert.equal(small.error, undefined);
});
