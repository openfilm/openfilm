import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { visionModel, visionModelStatus } from 'openfilm/kernel/vision-assets';
import { inpaintBackground } from './erase-inpaint.mjs';

const pixels = 512 * 512;

test('invalid inputs and empty holes never start a model transfer', async () => {
  const rgb = Buffer.alloc(3 * pixels, 18), mask = new Uint8Array(pixels);
  const options = { progress: () => assert.fail('unexpected transfer') };
  await assert.rejects(inpaintBackground(rgb.subarray(1), mask, options), /512/);
  await assert.rejects(inpaintBackground(rgb, new Float32Array(pixels), options), /byte mask/);
  await assert.rejects(inpaintBackground(rgb, mask.subarray(1), options), /byte mask/);
  const kept = await inpaintBackground(rgb, mask, options);
  assert.deepEqual(kept, Uint8Array.from(rgb));
  assert.notEqual(kept.buffer, rgb.buffer);
});

test('cancelling before the transfer leaves the original frame and mask usable', async () => {
  const rgb = new Uint8Array(3 * pixels), mask = new Uint8Array(pixels).fill(255);
  const controller = new AbortController();
  const options = { signal: controller.signal, progress: () => controller.abort() };
  await assert.rejects(inpaintBackground(rgb, mask, options), { name: 'AbortError' });
  await assert.rejects(inpaintBackground(rgb, mask, options), { name: 'AbortError' });
  assert.equal(rgb.length, 3 * pixels);
  assert.equal(mask[0], 255);
});

test('cancelling a fill leaves the shared download running and invalid bytes never reach the worker', async t => {
  const home = mkdtempSync(join(tmpdir(), 'of-erase-')), before = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = home;
  t.after(() => {
    if (before === undefined) delete process.env.OPENFILM_HOME;
    else process.env.OPENFILM_HOME = before;
    rmSync(home, { recursive: true, force: true });
  });
  const controller = new AbortController(), progress = [], transfer = Promise.withResolvers();
  t.mock.method(globalThis, 'fetch', async () => {
    controller.abort();
    await transfer.promise;
    return new Response('invalid model');
  });
  const fill = inpaintBackground(new Uint8Array(3 * pixels), new Uint8Array(pixels).fill(255), {
    signal: controller.signal, progress: state => progress.push(state),
  });
  const shared = visionModel('lama.onnx');
  await assert.rejects(fill, { name: 'AbortError' });
  const status = visionModelStatus()['lama.onnx'];
  transfer.resolve();
  await assert.rejects(shared, /a file of another size/);
  assert.equal(status.downloading, true);
  assert.deepEqual(progress[0], { bytes: status.bytes, received: 0 });
  assert.equal(visionModelStatus()['lama.onnx'].ready, false);
});

const local = process.env.OPENFILM_VISION_TEST_LAMA === '1' && visionModelStatus()['lama.onnx'].ready;
test('local LaMa fills only the selected pixels, preserves RGB order and can be interrupted', {
  skip: local ? false : 'set OPENFILM_VISION_TEST_LAMA=1 with lama.onnx cached',
}, async () => {
  const rgb = Buffer.alloc(3 * pixels + 20).subarray(10, -10), mask = new Uint8Array(pixels);
  const color = [48, 78, 100];
  for (let i = 0; i < pixels; i++) {
    if ((i % 512 - 256) ** 2 + ((i >> 9) - 256) ** 2 <= 48 ** 2) mask[i] = 255;
    else rgb.set(color, i * 3);
  }
  const controller = new AbortController();
  const progress = ({ bytes }) => { if (bytes === 0) setTimeout(() => controller.abort(), 200); };
  await assert.rejects(inpaintBackground(rgb, mask, { signal: controller.signal, progress }), { name: 'AbortError' });

  const before = Buffer.from(rgb);
  const out = await inpaintBackground(rgb, mask);
  assert.deepEqual(rgb, before);
  assert.ok(out instanceof Uint8Array);
  assert.equal(out.length, rgb.length);
  let error = 0, count = 0;
  for (let i = 0; i < out.length; i++) {
    if (mask[Math.floor(i / 3)]) {
      error += Math.abs(out[i] - color[i % 3]);
      count++;
    } else assert.equal(out[i], rgb[i]);
  }
  assert.ok(error / count < 12, `mean channel error ${error / count}`);
});
