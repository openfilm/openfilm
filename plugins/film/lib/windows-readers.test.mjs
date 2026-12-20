import { test } from 'node:test';
import assert from 'node:assert/strict';
import child from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { fitsPair, gpuSample, nv12Readers, runReadPairs, uhdReaders, watchReadBudget } from './windows-readers.mjs';

const gpu = { free: 7100, total: 8192, encoder: 15, decoder: 48 };
const idle = { gpu, available: 12 * 1024 ** 3, load: 0.43 };

test('4K composition charges all overlay and decoder memory, with no overlap on an unverified transform', () => {
  const video = { layer: { kind: 'video', p010Turn: 'clock', own: { w: 3840, h: 2160 } } };
  const still = { layer: { kind: 'still' } };
  const plan = { pieces: [video, still, video], pictures: [{}, {}, {}] };
  const cost = uhdReaders(plan, 1804 * 1024 ** 2);
  assert.equal(cost, 8);
  assert.ok(fitsPair(cost, cost, idle));
  assert.equal(fitsPair(cost, cost, { ...idle, available: 5 * 1024 ** 3 }), false);
  assert.equal(uhdReaders({ pieces: [still] }, 121), 0);
  assert.equal(uhdReaders(plan, NaN), 0);
  video.layer.p010Turn = undefined;
  assert.equal(uhdReaders(plan, 2000), 0);
});

test('Windows dense composition reserves memory for UHD readers, with no guessing on a missing or ambiguous GPU', () => {
  assert.deepEqual(gpuSample('1, 7100, 8192, 15, 48\r\n'), gpu);
  for (const bad of ['2, 7100, 8192, 15, 48', '1, 7100, 8192, [N/A], 48', '', '1, 9000, 8192, 15, 48']) {
    assert.equal(gpuSample(bad), undefined);
  }
  assert.equal(fitsPair(10, 10, idle), true);
  const partial = { ...idle, gpu: { ...gpu, free: 5200 } };
  assert.equal(fitsPair(10, 10, partial), false, 'the first launch must leave room for both graphs');
  assert.equal(fitsPair(10, 10, partial, true), true, 'one graph is already running');
  assert.equal(fitsPair(11, 10, idle), false);
  assert.equal(fitsPair(10, 10, { ...idle, gpu: undefined }), false);
  assert.equal(fitsPair(10, 10, { ...idle, load: 0.83 }), false);
  assert.equal(fitsPair(10, 10, { ...idle, available: 5 * 1024 ** 3 }), false);
  for (const limit of [{ total: 6144, free: 5900 }, { free: 3550 }, { encoder: 80 }, { decoder: 95 }]) {
    assert.equal(fitsPair(10, 10, { ...idle, gpu: { ...gpu, ...limit } }), false);
  }
});

test('Windows reader admission checks memory activity, kernels and the combined decoder footprint', () => {
  assert.deepEqual(gpuSample('1, 7100, 8192, 15, 48, 28, 72'), { ...gpu, compute: 28, memory: 72 });
  assert.deepEqual(gpuSample('1, 7100, 8192, 15, 48, [N/A], N/A'), gpu);
  for (const bad of ['0, 101', '101, 0', ', 36', 'nan, 19']) assert.equal(gpuSample('1, 7100, 8192, 15, 48, ' + bad), undefined);
  for (const load of [{ memory: 86 }, { compute: 90 }]) assert.equal(fitsPair(4, 3, { ...idle, gpu: { ...gpu, ...load } }), false);
  assert.equal(fitsPair(4, 3, { ...idle, gpu: { ...gpu, total: 4096, free: 3500 } }), true);
  assert.equal(fitsPair(12, 12, idle), false);
  assert.equal(fitsPair(12, 12, { ...idle, gpu: { ...gpu, total: 12288, free: 9500 } }), true);
  assert.equal(fitsPair(12, 12, { ...idle, gpu: { ...gpu, total: 12288, free: 7000 } }), false);
});

test('Windows readers share one bounded probe, discard stale samples and stop on the last cancellation', t => {
  let now = 0, killed = 0;
  const replies = [];
  const a = new AbortController(), b = new AbortController();
  t.after(() => {
    a.abort();
    b.abort();
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  t.mock.method(performance, 'now', () => now);
  t.mock.method(child, 'execFile', (_, args, options, reply) => {
    replies.push({ options, reply });
    return { kill: () => { killed++; } };
  });
  syncBuiltinESMExports();
  const first = watchReadBudget(a.signal), second = watchReadBudget(b.signal);
  assert.equal(replies.length, 1);
  assert.equal(replies[0].options.windowsHide, true);
  assert.ok(replies[0].options.timeout > 0);
  assert.equal(first.read().gpu, undefined);
  a.abort();
  first.close();
  assert.equal(killed, 0);
  now = 500;
  replies[0].reply(null, '1, 7100, 8192, 15, 48');
  assert.deepEqual(second.read().gpu, gpu);
  assert.equal(first.read().gpu, undefined);
  now = 3600;
  assert.equal(second.read().gpu, undefined, 'age is measured from probe start');
  second.close();
  watchReadBudget(a.signal);
  assert.equal(replies.length, 1, 'pre-cancelled jobs do not start a new probe');
  watchReadBudget(b.signal);
  assert.equal(replies.length, 2);
  b.abort();
  assert.equal(killed, 1);
});

test('restrict extra Windows work to verified UHD NV12 video without a browser overlay', () => {
  const uhd = { kind: 'video', own: { w: 3840, h: 2160 }, nv12: true };
  const plan = { pictures: [], pieces: Array.from({ length: 10 }, () => ({ layer: uhd })) };
  assert.equal(nv12Readers(plan), 10);
  assert.equal(nv12Readers({ ...plan, pictures: [{}] }), 0);
  for (const extra of [{ p010Turn: 'clock' }, { kind: 'still' }, { nv12: false }, { own: { w: 7680, h: 4320 } }]) {
    assert.equal(nv12Readers({ ...plan, pieces: [...plan.pieces, { layer: { ...uhd, ...extra } }] }), 0);
  }
});

test('Windows readers grow after successful CUDA output, drain under load, and resume in FIFO order', async () => {
  const controller = new AbortController();
  const jobs = Array.from({ length: 7 }, () => Promise.withResolvers());
  const starts = [];
  let proved = false, busy = false, closed = false;
  const run = runReadPairs(jobs.map((_, i) => i), i => {
    starts.push(i);
    return jobs[i].promise;
  }, () => 10, () => proved, controller.signal, {
    read: () => busy ? { ...idle, load: 0.95 } : idle,
    close: () => { closed = true; },
  });
  const finish = async i => {
    jobs[i].resolve();
    await new Promise(resolve => setImmediate(resolve));
  };
  assert.deepEqual(starts, [0]);
  await finish(0);
  assert.deepEqual(starts, [0, 1]);
  proved = true;
  await finish(1);
  assert.deepEqual(starts, [0, 1, 2, 3]);
  busy = true;
  await finish(3);
  assert.equal(starts.length, 4, 'the other active graph keeps running alone');
  await finish(2);
  assert.equal(starts.length, 5);
  busy = false;
  await finish(4);
  assert.deepEqual(starts, [0, 1, 2, 3, 4, 5, 6]);
  await finish(5);
  await finish(6);
  assert.equal(await run, 2);
  assert.equal(closed, true);
});

test('Windows readers do not refill after cancellation, and a failed peer never waits for a slot', { timeout: 2000 }, async () => {
  const controller = new AbortController();
  const starts = [];
  let closed = 0;
  const budget = { read: () => idle, close: () => { closed++; } };
  await runReadPairs([1, 2, 3], async i => {
    starts.push(i);
    if (i === 2) controller.abort();
  }, () => 10, () => true, controller.signal, budget);
  assert.deepEqual(starts, [1, 2]);
  await assert.rejects(runReadPairs([1, 2, 3], async i => {
    if (i === 1) return new Promise(() => {});
    throw new Error('encoder busy');
  }, () => 10, () => true, new AbortController().signal, budget), /encoder busy/);
  assert.equal(closed, 2);
});

const headroom = { ...idle, cores: 24, gpu: { ...gpu, total: 16384, free: 12288, compute: 11, memory: 23 } };

test('Windows readers sample two lanes before a third, reserving newly launched work and draining without interruption', async t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const jobs = Array.from({ length: 8 }, () => Promise.withResolvers());
  const starts = [];
  let sample = { ...headroom, at: 0 };
  const running = runReadPairs(jobs.map((_, i) => i), i => {
    starts.push(i);
    return jobs[i].promise;
  }, () => 10, () => true, new AbortController().signal, { read: () => sample, close() {} });
  const finish = async i => {
    now += 1200;
    jobs[i].resolve();
    await new Promise(resolve => setImmediate(resolve));
  };
  assert.deepEqual(starts, [0, 1]);
  await finish(0);
  assert.equal(starts.length, 3, 'no sample during two active lanes yet');
  sample = { ...headroom, at: 1700, gpu: { ...headroom.gpu, free: 6200 } };
  await finish(1);
  assert.equal(starts.length, 4, 'one refill fits but not two');
  sample = { ...headroom, at: 3200 };
  await finish(2);
  assert.deepEqual(starts, [0, 1, 2, 3, 4, 5]);
  sample = { ...headroom, at: 4300, gpu: { ...headroom.gpu, memory: 99 } };
  await finish(3);
  await finish(4);
  assert.equal(starts.length, 6, 'memory pressure drains two lanes');
  await finish(5);
  assert.equal(starts.length, 7);
  await finish(6);
  await finish(7);
  assert.equal(await running, 5);
});

test('Windows reader growth honours disk limits, CPU, RAM, graphics memory and unavailable counters', async t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const peak = async (extra, limit) => {
    let live = 0, max = 0;
    await runReadPairs([0, 1, 2, 3, 4], async () => {
      max = Math.max(max, ++live);
      await new Promise(resolve => setImmediate(resolve));
      now += 1200;
      live--;
    }, () => 10, () => true, new AbortController().signal, {
      read: () => ({ ...headroom, ...extra, at: now - 100 }), close() {},
    }, limit);
    return max;
  };
  assert.equal(await peak({}), 3);
  assert.equal(await peak({}, 2), 2);
  assert.equal(await peak({}, 1), 1);
  for (const guard of [{ cores: 12 }, { load: 0.6 }, { available: 8 * 1024 ** 3 }, { gpu },
    { gpu: { ...headroom.gpu, memory: undefined } }, { gpu: { ...headroom.gpu, decoder: 70 } }]) {
    assert.equal(await peak(guard), 2);
  }
  assert.equal(await peak({ gpu: undefined }), 1);
});
