import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { VISION_MODELS } from '../../src/vision-models.mjs';
import { stopVisionDownloads, visionModel } from '../../src/vision-assets.mjs';
import { patience } from '../../src/model-download.mjs';
import { installVisionModel, removeVisionModel, visionStoreDir, visionStoreModels } from './vision-store.mjs';

patience.waitsMs = [];

function home(t) {
  const path = mkdtempSync(join(tmpdir(), 'vision-store-'));
  const previous = { OPENFILM_HOME: process.env.OPENFILM_HOME, OPENFILM_VISION_MODEL_BASE_URL: process.env.OPENFILM_VISION_MODEL_BASE_URL };
  process.env.OPENFILM_HOME = path;
  delete process.env.OPENFILM_VISION_MODEL_BASE_URL;
  t.after(() => {
    stopVisionDownloads(path);
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(path, { recursive: true, force: true });
  });
  return path;
}

/** Which model an address is of: ours ends in its name, a publisher's is the one listed. */
const nameOf = (url) => Object.keys(VISION_MODELS).find((name) => url === VISION_MODELS[name].url || url.endsWith('/' + name));

// Tiny fixtures exercise the same checksum verification as the editor.
function weights(t, names) {
  const bodies = new Map();
  for (const name of names) {
    const model = VISION_MODELS[name];
    const original = { ...model };
    t.after(() => Object.assign(model, original));
    const bytes = Buffer.from('weight for ' + name);
    model.bytes = bytes.length;
    model.sha256 = createHash('sha256').update(bytes).digest('hex');
    bodies.set(name, bytes);
  }
  return bodies;
}

const find = (id) => visionStoreModels().find((model) => model.id === id);
async function settled(id) {
  for (let i = 0; i < 200; i++) {
    const model = find(id);
    if (!model.installing) return model;
    await delay(10);
  }
  assert.fail('Download did not settle');
}

test('the store lists eight effects without fetching files or creating a cache', (t) => {
  const root = home(t);
  const remote = t.mock.method(globalThis, 'fetch', async () => { throw new Error('offline'); });
  const models = visionStoreModels();
  assert.equal(visionStoreDir(), join(root, 'cache', 'vision', '1'));
  assert.equal(models.length, 8);
  assert.equal(new Set(models.map((model) => model.id)).size, models.length);
  assert.ok(models.every((model) => model.vision && !model.installed && !model.on && !model.builtIn
    && model.bytes === model.requiredDiskBytes && model.memoryMb === null && model.license));
  assert.equal(find('sam2-tiny').bytes, 83165390);
  assert.equal(find('lama').kind, 'erase');
  assert.equal(find('lama').bytes, 208044816);
  assert.equal(models.reduce((n, m) => n + m.bytes, 0), Object.values(VISION_MODELS).reduce((n, m) => n + m.bytes, 0));
  assert.throws(() => installVisionModel('__proto__'), { status: 404 });
  assert.throws(() => removeVisionModel('../face.task'), { status: 404 });
  assert.equal(remote.mock.callCount(), 0);
  assert.equal(existsSync(visionStoreDir()), false);
});

test('LaMa downloads once on demand and clearing it leaves the shared SAM cache intact', async (t) => {
  home(t);
  const bodies = weights(t, ['lama.onnx', 'sam2-constants.json']);
  const remote = t.mock.method(globalThis, 'fetch', async (url) => new Response(bodies.get(nameOf(url))));
  const sam = await visionModel('sam2-constants.json');
  const remaining = find('sam2-tiny').requiredDiskBytes;
  installVisionModel('lama');
  assert.equal((await settled('lama')).installed, true);
  const path = await visionModel('lama.onnx');
  assert.equal(remote.mock.callCount(), 2);
  removeVisionModel('lama');
  assert.equal(existsSync(path), false);
  assert.equal(find('lama').installed, false);
  assert.equal(existsSync(sam), true);
  assert.equal(find('sam2-tiny').requiredDiskBytes, remaining);
});

test('a preview and the store share one transfer, report failures, and can retry and clear the cache', async (t) => {
  home(t);
  const file = 'face.task', id = 'face-landmarker';
  const bodies = weights(t, [file]);
  const remote = t.mock.method(globalThis, 'fetch', async () => new Response('wrong bytes'));
  installVisionModel(id);
  assert.equal(find(id).installing.bytes, 0);
  assert.throws(() => removeVisionModel(id), { status: 409 });
  const failed = await settled(id);
  assert.equal(failed.failed, true);
  assert.match(failed.error, /a file of another size/);
  assert.deepEqual(readdirSync(visionStoreDir()), []);
  remote.mock.mockImplementation(async (url) => new Response(bodies.get(nameOf(url))));
  const fromPreview = visionModel(file);
  installVisionModel(id);
  installVisionModel(id);
  assert.equal(find(id).failed, undefined);
  assert.ok(find(id).installing);
  const path = await fromPreview;
  assert.equal((await settled(id)).installed, true);
  assert.equal(remote.mock.callCount(), 3, 'both addresses while it failed, ours alone when it came');
  writeFileSync(path, 'truncated');
  assert.equal(find(id).installed, false);
  removeVisionModel(id);
  assert.equal(existsSync(path), false);
});

test('SAM groups its six parts, reuses preview files, and retries only the failed part', async (t) => {
  home(t);
  const files = Object.keys(VISION_MODELS).filter((name) => name.startsWith('sam2-'));
  const bodies = weights(t, files);
  const id = 'sam2-tiny';
  const broken = VISION_MODELS[files.at(-1)];
  const remote = t.mock.method(globalThis, 'fetch', async (url) => new Response(nameOf(url) === files.at(-1) ? 'bad' : bodies.get(nameOf(url))));
  await visionModel(files[0]);
  const partial = find(id);
  assert.equal(partial.installed, false);
  assert.equal(partial.requiredDiskBytes, partial.bytes - VISION_MODELS[files[0]].bytes);
  installVisionModel(id);
  assert.equal(find(id).installing.bytes, VISION_MODELS[files[0]].bytes);
  assert.throws(() => removeVisionModel(id), { status: 409 });
  const failed = await settled(id);
  assert.equal(failed.requiredDiskBytes, broken.bytes);
  assert.equal(failed.failed, true);
  assert.equal(remote.mock.callCount(), 7);
  remote.mock.mockImplementation(async (url) => new Response(bodies.get(nameOf(url))));
  installVisionModel(id);
  const ready = await settled(id);
  assert.equal(ready.installed, true);
  assert.equal(ready.requiredDiskBytes, 0);
  assert.equal(remote.mock.callCount(), 8);
  removeVisionModel(id);
  assert.equal(find(id).installed, false);
  assert.deepEqual(readdirSync(visionStoreDir()), []);
});

test('closing Studio immediately after preload stops the whole group before fetching', async (t) => {
  home(t);
  const remote = t.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected fetch'); });
  installVisionModel('sam2-tiny');
  stopVisionDownloads();
  assert.equal((await settled('sam2-tiny')).failed, true);
  assert.equal(remote.mock.callCount(), 0);
});
