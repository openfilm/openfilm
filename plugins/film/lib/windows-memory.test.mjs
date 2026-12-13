// @ts-check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderWithWindowsMemory, watchWindowsMemory, windowsCommitAvailable } from './windows-memory.mjs';

const MiB = 2 ** 20;

test('a parallel render stops on sustained pressure and retries once after cleanup with one browser', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let commit = 6144 * MiB;
  const first = commit;
  /** @type {(string | (number | undefined)[])[]} */
  const events = [];
  const result = await renderWithWindowsMemory(async ({ workers, signal, onWorkerLimit, commitAvailableBytes }) => {
    assert.equal(signal.aborted, false);
    assert.equal(commitAvailableBytes, commit);
    if (workers === 1) {
      onWorkerLimit(1);
      assert.equal(commit, 4096 * MiB);
      return 'done';
    }
    assert.equal(workers, undefined);
    onWorkerLimit(4);
    commit = 768 * MiB;
    t.mock.timers.tick(500);
    t.mock.timers.tick(500);
    assert.equal(signal.aborted, true);
    commit = 4096 * MiB;
    events.push('closed');
    throw new Error('cancelled');
  }, { auto: true, signal: new AbortController().signal, read: () => ({ free: 8192 * MiB, commit }),
    retrying: () => events.push('retry'), record: (stats, n) => events.push([n, stats.commitAvailableAtStartBytes, stats.minCommitAvailableBytes]) });
  assert.equal(result, 'done');
  assert.deepEqual(events, ['closed', [4, first, 768 * MiB], 'retry', [1, commit, commit]]);
});

test('retry only parallel Auto failures with evidence of memory pressure, never a cancellation', async () => {
  const oom = Object.assign(new Error('ffmpeg ran out of memory'), { code: 'ENCODER_OOM' });
  const timeout = new Error('frame(0) did not finish within 60 s (the page is still running code: a loop that never ends?)');
  for (const { error, workers, manual, cancel, tight, expected } of [
    { error: oom, workers: 4, expected: 2 }, { error: oom, workers: 4, manual: true, expected: 1 },
    { error: oom, workers: 1, expected: 1 }, { error: oom, workers: 4, cancel: true, expected: 1 },
    { error: timeout, workers: 4, expected: 1 }, { error: timeout, workers: 4, tight: true, expected: 2 },
    { error: new Error('missing file'), workers: 4, tight: true, expected: 1 },
  ]) {
    let attempts = 0;
    const controller = new AbortController();
    await assert.rejects(renderWithWindowsMemory(async options => {
      attempts++;
      if (attempts > 1) assert.equal(options.workers, 1);
      options.onWorkerLimit(options.workers ?? workers);
      if (cancel) controller.abort();
      throw error;
    }, { auto: !manual, signal: controller.signal, read: () => ({ free: 12000 * MiB, commit: tight ? 1600 * MiB : undefined }), record() {}, retrying() {} }),
    cancel ? { name: 'AbortError' } : error);
    assert.equal(attempts, expected);
  }
});

test('only Windows Electron reports commit headroom, in KiB, including zero', () => {
  const runtime = { platform: 'win32', getSystemMemoryInfo: () => ({ swapFree: 123 }) };
  assert.equal(windowsCommitAvailable(runtime), 123 * 1024);
  assert.equal(windowsCommitAvailable({ ...runtime, platform: 'linux' }), undefined);
  assert.equal(windowsCommitAvailable({ platform: 'win32' }), undefined);
  assert.equal(windowsCommitAvailable({ ...runtime, getSystemMemoryInfo: () => { throw new Error('unavailable'); } }), undefined);
  for (const swapFree of [0, -1, NaN, Infinity]) {
    assert.equal(windowsCommitAvailable({ ...runtime, getSystemMemoryInfo: () => ({ swapFree }) }), swapFree === 0 ? 0 : undefined);
  }
});

test('a shortage at startup stops the export immediately without scheduling another check', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const sample of [{ free: 8192 * MiB, commit: 0 }, { free: 511 * MiB }]) {
    let calls = 0;
    const watch = watchWindowsMemory(error => {
      calls++;
      assert.equal(error.code, 'EXPORT_MEMORY_LOW');
      assert.match(error.message, /low on memory/);
      assert.doesNotMatch(error.message, /^ffmpeg/);
    }, { read: () => sample });
    assert.equal(calls, 1);
    assert.equal(watch.stats.minCommitAvailableBytes, sample.commit);
    t.mock.timers.tick(1000);
    assert.equal(calls, 1);
    watch.stop();
  }
});

test('two consecutive low samples stop once and preserve the minimum RAM and commit readings', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let sample = { free: 1024 * MiB, commit: 2048 * MiB };
  let calls = 0;
  const watch = watchWindowsMemory(() => calls++, { read: () => sample });
  sample = { free: 480 * MiB, commit: 2048 * MiB };
  t.mock.timers.tick(500);
  sample = { free: 512 * MiB, commit: 1024 * MiB };
  t.mock.timers.tick(500);
  sample = { free: 2048 * MiB, commit: 1000 * MiB };
  t.mock.timers.tick(500);
  assert.equal(calls, 0);
  sample.commit = 900 * MiB;
  t.mock.timers.tick(500);
  t.mock.timers.tick(1000);
  assert.equal(calls, 1);
  assert.deepEqual(watch.stats, {
    freeMemoryAtStartBytes: 1024 * MiB, minFreeMemoryBytes: 480 * MiB,
    commitAvailableAtStartBytes: 2048 * MiB, minCommitAvailableBytes: 900 * MiB,
  });
});

test('an imminent commit failure stops at the first critical sample', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let commit = 8192 * MiB, calls = 0;
  const watch = watchWindowsMemory(() => calls++, { read: () => ({ free: 4096 * MiB, commit }) });
  commit = 128 * MiB;
  t.mock.timers.tick(500);
  assert.equal(calls, 1);
  watch.stop();
});

test('physical RAM alone protects plain Node and stopping the watch cancels the next sample', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const cancel of [true, false]) {
    let calls = 0, free = 4096 * MiB;
    const watch = watchWindowsMemory(() => calls++, { read: () => ({ free }) });
    free = 400 * MiB;
    t.mock.timers.tick(500);
    if (cancel) watch.stop();
    free = 350 * MiB;
    t.mock.timers.tick(500);
    assert.equal(calls, cancel ? 0 : 1);
    assert.deepEqual(watch.stats, { freeMemoryAtStartBytes: 4096 * MiB, minFreeMemoryBytes: (cancel ? 400 : 350) * MiB });
  }
});
