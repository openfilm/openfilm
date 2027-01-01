import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { browserLimit, canOverlapRecording, drawingGate, pageQueues, phoneFeedback, phoneLimit, phoneSample, runPhone, sourceBudget, surfaceWorkerLimit } from './windows-schedule.mjs';

const GiB = 2 ** 30;
const gpu = { total: 8151, free: 6000, compute: 20, memory: 22, encoder: 20, decoder: 20 };
const plenty = { gpu, cores: 24, load: 0.35, available: 16 * GiB };
const ssd = { fast: true, limit: 3 };

test('WebCodecs auto sizing uses duration, independent parts and GPU headroom', () => {
  assert.equal(surfaceWorkerLimit(180, 60, 3, plenty), 1);
  assert.equal(surfaceWorkerLimit(120, 30000 / 1001, 2, plenty), 2);
  assert.equal(surfaceWorkerLimit(600, 30, 4, plenty), 2);
  assert.equal(surfaceWorkerLimit(900, 30, 1, plenty), 1);
  assert.equal(surfaceWorkerLimit(900, 30, 2, plenty), 2);
  assert.equal(surfaceWorkerLimit(900, 30, 3, plenty), 3);
  assert.equal(surfaceWorkerLimit(900, 30, 4, plenty), 2, 'three workers would still need two rounds');
  assert.equal(surfaceWorkerLimit(1800, 30, 6, plenty), 3);
  assert.equal(surfaceWorkerLimit(1800, 30, 6, undefined), 2);
  const limit = fields => surfaceWorkerLimit(1800, 30, 6, { ...plenty, gpu: { ...gpu, ...fields } });
  for (const fields of [{ encoder: 80 }, { decoder: 99 }, { compute: 92 }, { memory: 85 }, { free: 1024 }])
    assert.equal(limit(fields), 1);
  for (const fields of [{ encoder: 60 }, { decoder: 70 }, { compute: undefined }, { memory: undefined }, { free: 3000 }])
    assert.equal(limit(fields), 2);
});

test('WebCodecs drawing waits at segment boundaries when the video engines saturate', async () => {
  for (const engine of ['encoder', 'decoder', 'memory']) {
    let load = plenty;
    const gate = drawingGate(2, new AbortController().signal, { read: () => load, close() {} }, true);
    await gate.take();
    // Losing a renderer and admitting its replacement must not add a lane.
    gate.resize(1);
    gate.resize(2);
    await gate.take();
    load = { ...plenty, gpu: { ...gpu, [engine]: 99 } };
    gate.release();
    let entered = false;
    const next = gate.take().then(() => { entered = true; });
    await tick();
    assert.equal(entered, false);
    gate.release();
    await next;
    load = plenty;
    await gate.take();
    gate.release();
    gate.release();
    assert.equal(gate.close(), 1);
  }
});

test('late recordings only overlap when every Windows browser has an independent opening window', () => {
  const chunks = Array.from({ length: 15 }, (_, i) => ({ a: i * 210, b: (i + 1) * 210 }));
  assert.equal(canOverlapRecording(chunks, 5, 30, 8.043), false);
  assert.equal(canOverlapRecording(chunks, 5, 30, 35), true);
  assert.equal(canOverlapRecording(chunks, 5, 30000 / 1001, 35), false);
  assert.equal(canOverlapRecording(chunks.slice(2), 3, 30, 35), true);
  assert.equal(canOverlapRecording(chunks.slice(0, 5), 5, 30, 35), false);
  assert.equal(canOverlapRecording(chunks, 4, 30, NaN), false);
});

test('Windows browser sizing reserves system RAM, GPU headroom and source bandwidth', () => {
  const limit = (fields, disk = ssd) => browserLimit(4, disk, { ...plenty, ...fields }, 1.6 * GiB);
  assert.equal(limit({}), 5);
  assert.equal(limit({ gpu: undefined }), 4);
  assert.equal(limit({ gpu: { ...gpu, total: 6144 } }), 4);
  assert.equal(limit({ gpu: { ...gpu, free: 1200 } }), 3);
  assert.equal(limit({ available: 10 * GiB }), 4);
  assert.equal(limit({ cores: 16 }), 4);
  assert.equal(limit({ load: 0.9 }), 4);
  const kind = file => ({ device: file === 'volume-B' ? 'other' : 'same', kind: file === 'share' ? 'network' : 'hdd' });
  assert.equal(sourceBudget(['volume-A', 'alias'], kind).limit, 1);
  assert.equal(sourceBudget(['volume-A', 'volume-B'], kind).limit, 2);
  assert.equal(limit({}, sourceBudget(['share'], kind)), 2);
  assert.equal(limit({}, sourceBudget([], kind)), 4);
});

test('Windows nested page balancing schedules identical windows once, in increasing order within each browser', () => {
  const chunks = Array.from({ length: 12 }, (_, i) => ({ a: i * 100, b: (i + 1) * 100 }));
  const page = '<section><iframe src="one.html#t=0,12"></iframe></section>';
  const grouped = pageQueues(chunks, 3, 25, page + page);
  assert.equal(grouped.length, 3);
  assert.deepEqual(grouped.flat().sort((a,b) => a.a - b.a), chunks);
  for (const lane of grouped) {
    assert.equal(lane[0].a < 300, true);
    assert.ok(lane.every((c,i) => !i || lane[i-1].a < c.a));
    assert.ok(lane.every(c => chunks.includes(c)));
  }
  assert.equal(pageQueues(chunks, 3, 25, page.replace('0,12','0,48')), undefined);
  assert.equal(pageQueues(chunks, 3, 25, '<section><iframe src="one.html"></iframe></section>'), undefined);
  assert.equal(pageQueues(chunks.slice(0,5), 3, 25, page), undefined);
});

test('Windows drawing pressure drains safely and refills pending browsers when memory returns', async () => {
  let load = plenty, closed = false;
  const gate = drawingGate(4, new AbortController().signal, { read: () => load, close: () => { closed = true; } });
  await gate.take();
  await gate.take();
  load = { ...plenty, available: GiB };
  let next = 0;
  const first = gate.take().then(() => next++);
  const last = gate.take().then(() => next++);
  gate.release();
  await tick();
  assert.equal(next, 0);
  gate.release();
  await first;
  assert.equal(next, 1);
  load = plenty;
  gate.release();
  await last;
  gate.release();
  assert.equal(gate.close(), 2);
  assert.equal(closed, true);
});

test('cancelling a Windows drawing queue releases waiters even when an active tab hangs', async () => {
  const stop = new AbortController();
  const gate = drawingGate(5, stop.signal, { read: () => ({ ...plenty, available: GiB }), close() {} });
  await gate.take();
  const pending = [gate.take(), gate.take()];
  stop.abort();
  await Promise.all(pending);
  assert.ok(stop.signal.aborted);
  assert.equal(gate.close(), 2);
});

test('Windows alternate HEVC input requires the same unmirrored P010 raster and bounded readers', () => {
  const video = (h = 3840) => ({ layer: { kind: 'video', p010Turn: 'clock', own: { w: 2160, h }, file: 'x' } });
  const still = { layer: { kind: 'still' } };
  const plans = (...pieces) => [{ pieces }];
  assert.equal(phoneSample(plans(still,video(),video())), 'x');
  const upright = { layer: { ...video().layer, p010Turn: 'upright' } };
  const reversed = { layer: { ...video().layer, p010Turn: 'reversal' } };
  assert.equal(phoneSample(plans(upright,reversed)), 'x');
  assert.equal(phoneSample(plans(video(),upright)), undefined, 'same display size but different coded axes');
  assert.equal(phoneSample(plans(video(),video(4096))), undefined);
  assert.equal(phoneSample(plans(video(), { layer: { kind: 'video', file: 'y' } })), undefined);
  assert.equal(phoneSample(plans(...Array(5).fill(video()))), undefined);
  assert.equal(phoneLimit(plenty,true), 3);
  assert.equal(phoneLimit(plenty,false), 2);
  assert.equal(phoneLimit({ ...plenty, gpu: { ...gpu, free: 3000 } },true), 2);
  assert.equal(phoneLimit({ ...plenty, gpu: undefined },true), 2);
  assert.equal(phoneLimit({ ...plenty, available: GiB },true), 1);
  assert.equal(phoneLimit({ ...plenty, gpu: { ...gpu, encoder: 98 } },true), 1);
});

test('Windows combines CUDA and D3D11 only after verification, backs off on failure and keeps FIFO', async () => {
  const starts = [], alt = ['-hwaccel','d3d11va'];
  let load = plenty, primary = false, failed = false, closed = 0;
  const run = async (i, device) => {
    starts.push([i, !!device]);
    await tick();
    if (device) { failed = true; load = { ...plenty, available: GiB }; }
    else { primary = true; if (i === 2) load = { ...plenty, gpu: { ...gpu, decoder: 88 } }; }
  };
  const stats = await runPhone([1,2,3,4,5,6,7,8], run, () => ({primary,failed,behind:true,alternateSlower:false}),
    async () => alt, true, new AbortController().signal, () => 1,
    { read: () => load, close: () => closed++ });
  assert.equal(stats.peak, 3);
  assert.ok(stats.throttled);
  assert.deepEqual(starts.map(x => x[0]), [1,2,3,4,5,6,7,8]);
  // The second primary first reports contention, 3 and 4 are already in flight.
  assert.deepEqual(starts.filter(x => x[1]), [[5,true]]);
  assert.equal(closed, 1);
});

test('Windows slow P010 sources never gain another lane and cancellation stops refill without awaiting a probe', async () => {
  const stop = new AbortController(), seen = [];
  const run = async (i, device) => { seen.push([i, device]); await tick(); if (i === 3) stop.abort(); };
  const { peak } = await runPhone([1,2,3,4,5,6], run, () => ({primary:true,failed:false}),
    () => { throw new Error('an idle GPU needs no alternate'); }, false, stop.signal, () => 1, { read: () => plenty, close() {} });
  assert.equal(peak, 2);
  assert.deepEqual(seen.map(x => x[0]), [1,2,3,4]);
  assert.ok(seen.every(x => !x[1]));
});

test('a transient decoder spike never holds up the next CUDA graph or leaves its alternate probe running', async () => {
  const busy = { ...plenty, gpu: { ...gpu, decoder: 93 } };
  const seen = [];
  let probe, tries = 0, closed = 0;
  const result = await runPhone([1,2,3,4,5,6], async (c, device) => {
    assert.equal(device, undefined);
    seen.push(c);
    await tick();
  }, () => ({ primary: seen.length >= 2, failed: false, behind: true, alternateSlower: false }),
  signal => { probe = signal; tries++; return new Promise(() => {}); },
  true, new AbortController().signal, () => 1, { read: () => busy, close() { closed++; } });
  assert.deepEqual(seen, [1,2,3,4,5,6]);
  assert.equal(result.peak, 2);
  assert.equal(tries, 1);
  assert.ok(probe.aborted);
  assert.equal(closed, 1);
});

test('Windows Main10 graphs respect concurrent reader cost even on a large GPU', async () => {
  const huge = { ...plenty, gpu: { ...gpu, total: 24000, free: 21000 } };
  const latch = new AbortController();
  const result = await runPhone([1,2,3,4,5,6,7], tick,
    () => ({ primary: true, failed: false }), async () => [], true, latch.signal, () => 3,
    { read: () => huge, close() {} });
  assert.equal(result.peak, 2);
});

test('a saturated NVDEC engine alone does not cause a slower device handoff', async () => {
  const feedback = phoneFeedback(30);
  const busy = { ...plenty, gpu: { ...gpu, decoder: 99 } };
  for (let i = 0; i < 4; i++) feedback.record(45, 1450, false);
  assert.equal(feedback.read().behind, false);
  let probes = 0;
  const run = () => runPhone([1,2,3,4,5], async () => tick(),
    () => ({ primary: true, failed: false, ...feedback.read() }),
    async () => { probes++; return []; }, true, new AbortController().signal, () => 1,
    { read: () => busy, close() {} });
  await run();
  assert.equal(probes, 0);
  for (let i = 0; i < 4; i++) feedback.record(30, 2400, false);
  assert.equal(feedback.read().behind, true);
  await run();
  assert.equal(probes, 1);
  feedback.record(30, 3000, true);
  assert.equal(feedback.read().alternateSlower, true);
  await run();
  assert.equal(probes, 1);
});
