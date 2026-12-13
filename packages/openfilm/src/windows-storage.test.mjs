import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { setImmediate as turn } from 'node:timers/promises';
import test from 'node:test';
import { probeByDisk, storageMap, storageOf } from './windows-storage.mjs';

test('Windows physical disks share partitions, follow file volume IDs and never probe a mapped share', async () => {
  const statted = [];
  const map = await storageMap('4 0 C\r\n4 0 D\r\n3 1 E\r\nN Z\r\ninvalid', async letter => {
    statted.push(letter);
    return { C: 12, D: 13, E: 14 }[letter];
  });
  assert.deepEqual(statted, ['C', 'D', 'E']);
  const of = (path, dev) => storageOf(path, dev, map);
  assert.deepEqual(of('C:\\one'), { kind: 'ssd', device: 'disk:0' });
  assert.deepEqual(of('d:/two'), of('\\\\?\\C:\\one'));
  assert.equal(of('E:\\movie').kind, 'hdd');
  assert.deepEqual(of('C:\\junction\\movie', 14), of('E:\\movie'));
  assert.equal(of('C:\\junction\\unknown', 55).kind, 'unknown');
  for (const path of ['Z:\\test', '\\\\server\\share\\file', '\\\\?\\UNC\\server\\share\\file']) {
    assert.equal(of(path).kind, 'network');
  }
  for (const path of ['\\\\?\\Volume{thing}\\file', '\\\\.\\C:', 'f:\\file', 'C:tmp', 'tmp']) {
    assert.equal(of(path).kind, 'unknown');
  }
});

test('Windows storage rejects ambiguous IDs and partial drive data', async () => {
  const map = await storageMap('4 0 C\n3 1 D\n3 1 F\n4 0 F\n4 O D\nN ABC\n3 1 H', async letter => {
    if (letter === 'H') throw new Error('disconnected');
    return 1;
  });
  assert.equal(storageOf('C:\\clip', 1, map).kind, 'unknown');
  assert.equal(storageOf('F:\\clip', undefined, map).kind, 'unknown');
  assert.equal(storageOf('H:\\clip', 2, map).kind, 'unknown');
});

test('Windows storage coalesces lookups, tolerates timeout and retries only after cooldown', async t => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  const time = t.mock.method(performance, 'now', () => 100);
  let finish;
  const exe = t.mock.method(childProcess, 'execFile', (_file, args, opts, done) => {
    assert.equal(opts.windowsHide, true);
    assert.ok(opts.timeout > 0 && opts.timeout < 5000);
    assert.ok(args.includes('-NoProfile') && args.includes('-NonInteractive'));
    finish = done;
  });
  try {
    Object.defineProperty(process, 'platform', { value: 'win32' });
    syncBuiltinESMExports();
    const { warmWindowsStorage: warm, windowsStorage: of } = await import('./windows-storage.mjs?snapshot');
    const pending = warm();
    assert.equal(pending, warm());
    assert.equal(of('Z:\\data').kind, 'unknown');
    finish(new Error('timeout'), 'N Z');
    await pending;
    await warm();
    assert.equal(exe.mock.callCount(), 1);
    assert.equal(of('Z:\\data').kind, 'unknown');
    time.mock.mockImplementation(() => 32_000);
    const next = warm();
    finish(null, 'N Z');
    await next;
    assert.equal(of('Z:\\data').kind, 'network');
    time.mock.mockImplementation(() => 155_000);
    assert.equal(of('Z:\\data').kind, 'unknown');
  } finally {
    exe.mock.restore();
    Object.defineProperty(process, 'platform', platform);
    syncBuiltinESMExports();
  }
});

test('Windows probes interleave disks and cap reads by medium, CPU and free memory', async () => {
  const group = kind => Array.from({ length: 12 }, () => ({ kind, device: kind }));
  const max = async (kinds, cores = 24, free = 8 * 2 ** 30) => {
    const active = {}, peak = {};
    let total = 0, count = 0, peakTotal = 0;
    await probeByDisk(kinds.flatMap(group), item => item, async ({ device }) => {
      active[device] = (active[device] ?? 0) + 1;
      peak[device] = Math.max(peak[device] ?? 0, active[device]);
      peakTotal = Math.max(peakTotal, ++total);
      await turn();
      active[device]--;
      total--;
      count++;
    }, cores, free);
    assert.equal(count, 12 * kinds.length);
    return { peak, peakTotal };
  };
  assert.deepEqual(await max(['hdd', 'network', 'unknown']), { peak: { hdd: 1, network: 2, unknown: 4 }, peakTotal: 7 });
  assert.equal((await max(['ssd'])).peakTotal, 8);
  assert.equal((await max(['ssd'], 6)).peakTotal, 3);
  assert.equal((await max(['ssd'], 16, 768 * 2 ** 20)).peakTotal, 2);
  assert.equal((await max(['ssd'], 1, 0)).peakTotal, 1);
});

test('a slow volume lookup cannot stall ready probes or flood metadata requests', async () => {
  const arrivals = [];
  let resolve, pending = 0, peak = 0;
  const slow = new Promise(done => { resolve = done; });
  const done = probeByDisk(Array.from({ length: 16 }, (_, i) => i), async i => {
    peak = Math.max(++pending, peak);
    if (i === 0) await slow;
    else await turn();
    pending--;
    return { kind: 'ssd', device: 'disk:1' };
  }, async i => { arrivals.push(i); }, 12, 4 * 2 ** 30);
  await turn();
  assert.ok(arrivals.length > 0 && !arrivals.includes(0));
  resolve();
  await done;
  assert.equal(peak, 4);
  assert.equal(new Set(arrivals).size, 16);
});

test('after a failed probe the active peer drains without launching more files', async () => {
  const started = [];
  let drained = false;
  await assert.rejects(probeByDisk([1, 2, 3, 4], () => ({ kind: 'network', device: 'network' }), async i => {
    started.push(i);
    if (i === 2) throw new Error('timeout');
    await turn();
    drained = true;
  }, 12, 4 * 2 ** 30), /timeout/);
  assert.ok(drained);
  assert.deepEqual(started, [1, 2]);
});
