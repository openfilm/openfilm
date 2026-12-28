import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { serve } from '../../plugins/film/lib/host.mjs';
import { createHash } from 'node:crypto';
import { VISION_MODELS } from '../../packages/openfilm/src/vision-models.mjs';
import { visionModel, visionModelStatus, visionModelUrls, stopVisionDownloads } from '../../packages/openfilm/src/vision-assets.mjs';
import { patience } from '../../packages/openfilm/src/model-download.mjs';
patience.waitsMs = [];

test('closing local vision aborts optional downloads and removes partial files without removing verified models', async (t) => {
  const root = mkdtempSync(join(tmpdir(),'of-model-stop-')), before = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = root;
  let started; const waiting = new Promise((resolve)=>{started=resolve});
  t.mock.method(globalThis,'fetch',async (_url,{signal})=>{started();return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(new Error('download stopped')),{once:true}))});
  try {
    const download = visionModel('subject.onnx'); await waiting; stopVisionDownloads();
    await assert.rejects(download,/download stopped/);
    assert.deepEqual(readdirSync(join(root,'cache/vision/1')),[]);
  } finally { if(before===undefined)delete process.env.OPENFILM_HOME;else process.env.OPENFILM_HOME=before;rmSync(root,{recursive:true,force:true}); }
});

test('vision assets are allowlisted, versioned and never keep a failed model download', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-vision-assets-'));
  const before = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = join(root, 'home'); mkdirSync(process.env.OPENFILM_HOME);
  const remote = t.mock.method(globalThis, 'fetch', async () => new Response('<html>not a model</html>'));
  let site;
  const call = (path, method = 'GET') => new Promise((resolve, reject) => {
    const req = request(`${site.url}${path}`, { method }, (res) => {
      const chunks = []; res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    }); req.on('error', reject); req.end();
  });
  try {
    site = await serve(root);
    const script = await call('/__film/vision-analyzer.mjs');
    assert.equal(script.status, 200); assert.match(script.body.toString(), /vision\/1\.2\.2\/vision_bundle/);
    assert.equal(script.headers['cache-control'], 'no-store');
    for (const name of ['vision-preview','vision-cache','vision-input-cache']) assert.equal((await call(`/__film/${name}.mjs`)).status,200);
    const wasm = await call('/__film/vision/1.2.2/wasm/vision_wasm_module_internal.wasm', 'HEAD');
    assert.equal(wasm.status, 200); assert.equal(wasm.headers['content-type'], 'application/wasm'); assert.equal(wasm.body.length, 0);
    assert.equal((await call('/__film/vision/package.json')).status, 404);
    assert.equal((await call('/__film/vision/__proto__')).status, 404);
    assert.equal((await call('/__film/vision/1.2.2/vision_bundle.mjs', 'POST')).status, 405);
    for (let n = 0; n < 2; n++) {
      const bad = await call('/__film/vision/subject.onnx');
      assert.equal(bad.status, 503); assert.match(bad.body.toString(), /openfilm\.dev: a file of another size; huggingface\.co: a file of another size/);
    }
    assert.equal(remote.mock.callCount(), 4, 'a failed download can be retried, at our host and at the publisher');
    assert.deepEqual(readdirSync(join(process.env.OPENFILM_HOME, 'cache/vision/1')), [], 'unverified bytes are never cached');
    const models = JSON.parse((await call('/__film/vision/models.json')).body);
    for (const [name, model] of Object.entries(VISION_MODELS)) {
      assert.equal(models[name].bundled, false);
      assert.equal(models[name].ready, false);
      const head = await call('/__film/vision/' + name, 'HEAD');
      assert.equal(head.status, 200);
      assert.equal(Number(head.headers['content-length']), model.bytes);
    }
    assert.equal(remote.mock.callCount(), 4, 'listing and probing models never starts a download');
    for (const name of ['person.tflite', 'face.task', 'portrait.onnx']) {
      const failed = await call('/__film/vision/' + name);
      assert.equal(failed.status, 503);
      assert.deepEqual(remote.mock.calls.slice(-2).map((c) => c.arguments[0]), visionModelUrls(name));
      assert.equal(visionModelUrls(name)[0], `https://openfilm.dev/library/models/vision/${VISION_MODELS[name].sha256}/${name}`);
      assert.equal(visionModelUrls(name)[1], VISION_MODELS[name].url);
    }
    assert.deepEqual(readdirSync(join(process.env.OPENFILM_HOME, 'cache/vision/1')), []);
    assert.equal((await call('/__film/vision/ort-1.31.1/ort.webgpu.bundle.min.mjs', 'HEAD')).status, 200);
    assert.equal((await call('/__film/vision/ort-1.31.1/ort-wasm-simd-threaded.asyncify.wasm', 'HEAD')).status, 200);
  } finally {
    await site?.close();
    if (before === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = before;
    rmSync(root, { recursive: true, force: true });
  }
});

test('a model downloads once, works offline and is checked again after replacement', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'of-vision-download-'));
  const before = process.env.OPENFILM_HOME;
  const name = 'portrait.onnx';
  const model = VISION_MODELS[name];
  const original = { ...model };
  t.after(() => {
    Object.assign(model, original);
    if (before === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = before;
    rmSync(home, { recursive: true, force: true });
  });
  process.env.OPENFILM_HOME = home;
  // Stand in for the upstream file without downloading real weights in the test.
  const data = Buffer.from('test portrait model');
  model.bytes = data.length;
  model.sha256 = createHash('sha256').update(data).digest('hex');
  const remote = t.mock.method(globalThis, 'fetch', async () => new Response(data));
  const [file, other] = await Promise.all([visionModel(name), visionModel(name)]);
  assert.equal(file, join(home, 'cache/vision/1', name));
  assert.equal(file, other);
  assert.deepEqual(readFileSync(file), data);
  assert.equal(visionModelStatus()[name].ready, true);
  remote.mock.mockImplementation(async () => { throw new Error('offline'); });
  assert.equal(await visionModel(name), file);
  assert.equal(remote.mock.callCount(), 1);
  writeFileSync(file, Buffer.alloc(data.length));
  await assert.rejects(visionModel(name), /offline/);
  assert.equal(visionModelStatus()[name].ready, false);
  assert.equal(visionModelStatus()[name].error, 'openfilm.dev: offline; huggingface.co: offline');
  remote.mock.mockImplementation(async () => new Response(data));
  assert.equal(await visionModel(name), file);
  assert.equal(visionModelStatus()[name].ready, true);
  assert.equal(visionModelStatus()[name].error, undefined);
  assert.deepEqual(readFileSync(file), data);
  assert.deepEqual(readdirSync(join(home, 'cache/vision/1')), [name]);
});

test('a stale R2 object falls back to the pinned publisher and an intact mirror works by itself', async t => {
  const home = mkdtempSync(join(tmpdir(), 'of-vision-mirror-'));
  const name = 'sam2-constants.json', model = VISION_MODELS[name];
  const original = { ...model };
  const saved = { OPENFILM_HOME: process.env.OPENFILM_HOME, OPENFILM_VISION_MODEL_BASE_URL: process.env.OPENFILM_VISION_MODEL_BASE_URL };
  t.after(() => {
    Object.assign(model, original);
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(home, { recursive: true, force: true });
  });
  const data = Buffer.from('model');
  model.bytes = data.length;
  model.sha256 = createHash('sha256').update(data).digest('hex');
  process.env.OPENFILM_HOME = home;
  process.env.OPENFILM_VISION_MODEL_BASE_URL = 'https://models.example.org/vision/';
  const mirror = 'https://models.example.org/vision/' + model.sha256 + '/' + name;
  const remote = t.mock.method(globalThis, 'fetch', async url => new Response(url === mirror ? 'stale' : data));
  const file = await visionModel(name);
  assert.deepEqual(remote.mock.calls.map(call => call.arguments[0]), [mirror, model.url]);
  assert.deepEqual(readFileSync(file), data);
  rmSync(file);
  remote.mock.mockImplementation(async () => new Response(data));
  await visionModel(name);
  assert.equal(remote.mock.callCount(), 3);
  assert.equal(remote.mock.calls[2].arguments[0], mirror);
  assert.deepEqual(readdirSync(join(home, 'cache/vision/1')), [name]);
});
