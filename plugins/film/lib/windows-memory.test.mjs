// @ts-check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tellCommitAvailable, watchWindowsMemory, windowsCommitAvailable } from './windows-memory.mjs';

const MiB = 2 ** 20;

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

test('a process that can\'t read it goes by what Studio last told it', () => {
  try {
    tellCommitAvailable(3 * 2 ** 30);
    assert.equal(windowsCommitAvailable({ platform: 'win32' }), 3 * 2 ** 30);
    assert.equal(windowsCommitAvailable({ platform: 'win32', getSystemMemoryInfo: () => ({ swapFree: 5 }) }), 5 * 1024, 'its own reading first');
    assert.equal(windowsCommitAvailable({ platform: 'darwin' }), undefined);
    tellCommitAvailable(0);
    assert.equal(windowsCommitAvailable({ platform: 'win32' }), 0);
  } finally { tellCommitAvailable(undefined); }
});

test('short memory is noted, and remembered for a while; a render is never stopped for it', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
  /** @type {{ free: number, commit?: number }} */
  let sample = { free: 8192 * MiB, commit: 4096 * MiB };
  const watch = watchWindowsMemory({ read: () => sample });
  t.mock.timers.tick(5000);
  assert.equal(watch.short(), false);
  /* plenty of RAM free, and nothing more may be allocated (#675) */
  sample = { free: 13000 * MiB, commit: 100 * MiB };
  t.mock.timers.tick(500);
  assert.equal(watch.short(), true);
  sample = { free: 480 * MiB, commit: 6000 * MiB };
  t.mock.timers.tick(500);
  sample = { free: 13000 * MiB, commit: 6000 * MiB };
  t.mock.timers.tick(89_000);
  assert.equal(watch.short(), true, 'a page it left unable to go on says so a minute later');
  t.mock.timers.tick(2000);
  assert.equal(watch.short(), false);
  assert.deepEqual(watch.stats, {
    freeMemoryAtStartBytes: 8192 * MiB, minFreeMemoryBytes: 480 * MiB,
    commitAvailableAtStartBytes: 4096 * MiB, minCommitAvailableBytes: 100 * MiB,
  });
  watch.stop();
  sample = { free: 1 };
  t.mock.timers.tick(5000);
  assert.equal(watch.stats.minFreeMemoryBytes, 480 * MiB, 'no longer read');
});

test('there was plenty only when both were read and neither came near its end', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
  /** @type {{ free: number, commit?: number }} */
  let sample = { free: 11000 * MiB, commit: 10600 * MiB };
  const watch = watchWindowsMemory({ read: () => sample });
  t.mock.timers.tick(5000);
  assert.equal(watch.plenty(), true);
  sample = { free: 11000 * MiB, commit: 3000 * MiB };
  t.mock.timers.tick(500);
  sample = { free: 11000 * MiB, commit: 10600 * MiB };
  t.mock.timers.tick(500);
  assert.equal(watch.plenty(), false, 'little could be committed for a moment');
  watch.stop();
  const unread = watchWindowsMemory({ read: () => ({ free: 11000 * MiB }) });
  assert.equal(unread.plenty(), false, 'what can be committed is not known');
  unread.stop();
});

test('physical RAM alone is read where commit headroom can\'t be', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
  const watch = watchWindowsMemory({ read: () => ({ free: 700 * MiB }) });
  assert.equal(watch.short(), true);
  assert.deepEqual(watch.stats, { freeMemoryAtStartBytes: 700 * MiB, minFreeMemoryBytes: 700 * MiB });
  watch.stop();
});
