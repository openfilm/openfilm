import { test } from 'node:test';
import assert from 'node:assert/strict';
import { previewRoom, watchPreviewPressure } from './preview-pressure.mjs';

test('Windows commit pressure can limit previews even while physical memory is available', async () => {
  assert.equal(await previewRoom({ platform: 'win32', getSystemMemoryInfo: () => ({ swapFree: 42 }) }), 42 * 1024);
  assert.equal(await previewRoom({ platform: 'win32', getSystemMemoryInfo: () => ({ swapFree: 0 }) }), 0);
  assert.ok(await previewRoom({ platform: 'win32', getSystemMemoryInfo: () => { throw Error('not available'); } }) > 0);
});

test('projects share a sample, hear only pressure changes, and release the monitor on disconnect', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const GiB = 2 ** 30;
  const room = [0.8, 1.5, undefined, 2, 1.1, 0.5];
  let reads = 0;
  const pressure = watchPreviewPressure(async () => {
    const next = room[reads++];
    if (next === undefined) throw Error('temporary failure');
    return next * GiB;
  });
  const a = [], b = [];
  const tick = async (ms = 4000) => {
    t.mock.timers.tick(ms);
    await new Promise(done => setImmediate(done));
  };
  const leaveA = pressure.subscribe(low => a.push(low));
  await tick(0);
  assert.deepEqual(a, [true]);
  const leaveB = pressure.subscribe(low => b.push(low));
  assert.deepEqual(b, [true]);
  await tick(); await tick();
  assert.equal(reads, 3);
  assert.equal(pressure.low(), true);
  await tick();
  assert.deepEqual(a, [true, false]);
  leaveA();
  await tick(); await tick();
  assert.deepEqual(a, [true, false]);
  assert.deepEqual(b, [true, false, true]);
  leaveB();
  await tick();
  assert.equal(reads, 6);
  assert.equal(pressure.low(), false);
});
