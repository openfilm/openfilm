import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { classifyUpdateError, createUpdateController, isNewer } from './update-controller.mjs';

function fixture({ prepareRestart = async () => ({ ok: true }), install, mac = true, failedVersion = null } = {}) {
  const updater = new EventEmitter();
  const nativeUpdater = mac ? new EventEmitter() : null;
  const calls = { check: 0, install: 0, changes: [] };
  let finish;
  updater.checkForUpdates = () => {
    calls.check++;
    updater.emit('checking-for-update');
    return new Promise((resolve) => { finish = resolve; });
  };
  const controller = createUpdateController({
    updater, nativeUpdater, version: '1.0.0', failedVersion, onChange: (state) => calls.changes.push(state), prepareRestart,
    install: async () => { calls.install++; await install?.(); },
  });
  /** the zip downloaded, and (on macOS) Squirrel.Mac done with it */
  const downloaded = (version = '1.1.0') => { updater.emit('update-downloaded', { version }); nativeUpdater?.emit('update-downloaded'); };
  return { controller, updater, nativeUpdater, calls, downloaded, finish: (result) => finish(result) };
}

test('the first check loads the updater once and subscribes before checking, even when two checks race', async () => {
  let loads = 0, checks = 0;
  const updater = new EventEmitter();
  updater.checkForUpdates = async () => {
    checks++;
    updater.emit('checking-for-update');
    updater.emit('update-not-available');
  };
  const controller = createUpdateController({
    loadUpdater: async () => { loads++; return updater; },
    version: '1.0.0', onChange: () => {}, failedVersion: '1.1.0',
    prepareRestart: async () => ({ ok: true }), install: () => {},
  });
  assert.equal(controller.snapshot().status, 'idle');
  assert.equal(loads, 0);
  const first = controller.check();
  controller.setChannel('beta');
  const second = controller.check();
  for (const state of await Promise.all([first, second])) {
    assert.equal(state.status, 'current');
    assert.equal(state.channel, 'beta');
  }
  assert.equal(checks, 1);
  await controller.check();
  assert.equal(checks, 2);
  assert.equal(loads, 1);
  assert.equal(updater.listenerCount('error'), 1);
  assert.equal(updater.autoInstallOnAppQuit, true);
  assert.equal(updater.allowDowngrade, false);
  updater.emit('update-downloaded', { version: '1.1.0' });
  assert.equal(controller.snapshot().error, 'install-failed');
  assert.equal((await controller.restart()).ok, true);
});

test('a startup dependency error is reported at check time and can be retried', async () => {
  let loads = 0;
  const updater = new EventEmitter();
  updater.checkForUpdates = async () => updater.emit('update-not-available');
  const controller = createUpdateController({
    loadUpdater: async () => {
      if (++loads === 1) throw new Error('private installation path');
      return updater;
    },
    version: '1.0.0', onChange: () => {}, prepareRestart: async () => ({ ok: true }), install: () => {},
  });
  assert.equal((await controller.check()).error, 'failed');
  assert.equal((await controller.check()).status, 'current');
  assert.equal(loads, 2);
});

test('a background update download rejecting after the check is handled without an unhandled rejection', async () => {
  const f = fixture({ mac: false });
  let rejectDownload;
  const downloadPromise = new Promise((_, reject) => { rejectDownload = reject; });
  const checking = f.controller.check();
  f.updater.emit('update-available', { version: '1.1.0' });
  f.finish({ downloadPromise });
  await checking;
  assert.equal(f.controller.snapshot().status, 'available', 'checking does not wait for the download');
  rejectDownload(new Error('net::ERR_QUIC_PROTOCOL_ERROR'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.controller.snapshot().status, 'error');
  assert.equal(f.controller.snapshot().error, 'offline');
});

test('QUIC transport failures are network errors in both Electron error forms', () => {
  assert.equal(classifyUpdateError(new Error('net::ERR_QUIC_PROTOCOL_ERROR')), 'offline');
  assert.equal(classifyUpdateError({ code: 'ERR_QUIC_PROTOCOL_ERROR' }), 'offline');
});

test('checks are shared; the updater downloads in the background, installs on quit, never downgrades or takes prereleases', async () => {
  const f = fixture();
  const first = f.controller.check();
  const second = f.controller.check();
  assert.equal(f.calls.check, 1);
  assert.equal(f.updater.autoDownload, true);
  assert.equal(f.updater.autoInstallOnAppQuit, true);
  assert.equal(f.updater.autoRunAppAfterInstall, true);
  assert.equal(f.updater.allowDowngrade, false);
  assert.equal(f.updater.allowPrerelease, false);
  f.updater.emit('update-not-available');
  f.finish();
  await Promise.all([first, second]);
  assert.equal(f.controller.snapshot().status, 'current');
  assert.equal(typeof f.controller.snapshot().checkedAt, 'number');
});

test('on macOS the update is ready only once Squirrel.Mac has it, and checks do not start another download meanwhile', async () => {
  const f = fixture();
  f.updater.emit('update-available', { version: '1.1.0' });
  f.updater.emit('download-progress', { percent: 42.5 });
  assert.deepEqual([f.controller.snapshot().status, f.controller.snapshot().progress], ['downloading', 42.5]);
  f.updater.emit('update-downloaded', { version: '1.1.0' });
  assert.equal(f.controller.snapshot().status, 'staging');
  assert.equal((await f.controller.restart()).ok, false);
  await f.controller.check();
  assert.equal(f.calls.check, 0);
  f.nativeUpdater.emit('update-downloaded');
  assert.equal(f.controller.snapshot().status, 'ready');
  assert.equal((await f.controller.restart()).ok, true);
  assert.equal(f.calls.install, 1);
  /* Squirrel saying it again while the app quits changes nothing */
  f.nativeUpdater.emit('update-downloaded');
  assert.equal(f.controller.snapshot().status, 'installing');
});

test('on Windows the installer is ready as soon as it is downloaded', () => {
  const f = fixture({ mac: false });
  f.updater.emit('update-downloaded', { version: '1.1.0' });
  assert.equal(f.controller.snapshot().status, 'ready');
});

test('an update the installer could not install last time is ready again, saying it could not install', () => {
  for (const mac of [false, true]) {
    const f = fixture({ mac, failedVersion: '1.1.0' });
    f.downloaded('1.1.0');
    assert.deepEqual([f.controller.snapshot().status, f.controller.snapshot().error], ['ready', 'install-failed']);
    /* a newer one than that is new */
    const g = fixture({ mac, failedVersion: '1.1.0' });
    g.downloaded('1.2.0');
    assert.deepEqual([g.controller.snapshot().status, g.controller.snapshot().error], ['ready', null]);
  }
});

test('a cached download of this version or an older one is not offered', () => {
  const f = fixture();
  for (const version of ['1.0.0', '0.9.0', 'not-a-version']) {
    f.downloaded(version);
    assert.notEqual(f.controller.snapshot().status, 'ready');
    assert.notEqual(f.controller.snapshot().status, 'staging');
  }
});

test('a restart refused (an agent working, an export running) installs nothing and leaves the update ready with the reason', async () => {
  const f = fixture({ prepareRestart: async () => ({ ok: false, error: 'agent-busy' }) });
  f.downloaded();
  assert.deepEqual(await f.controller.restart(), { ok: false, error: 'agent-busy' });
  assert.equal(f.calls.install, 0);
  assert.deepEqual([f.controller.snapshot().status, f.controller.snapshot().error], ['ready', 'agent-busy']);
});

test('Restart clicked twice prepares and installs once', async () => {
  let release;
  let prepared = 0;
  const f = fixture({ prepareRestart: async () => { prepared++; await new Promise((r) => { release = r; }); return { ok: true }; } });
  f.downloaded();
  const first = f.controller.restart();
  assert.equal((await f.controller.restart()).ok, false);
  assert.equal(prepared, 1);
  release();
  await first;
  assert.equal(f.calls.install, 1);
});

test('an installer that fails leaves the update ready, with a code and nothing of its own message', async () => {
  const f = fixture({ install: async () => { throw new Error('/Users/someone/Library/Caches/private-detail'); } });
  f.downloaded();
  const result = await f.controller.restart();
  assert.deepEqual(result, { ok: false, error: 'install-failed' });
  assert.equal(f.controller.snapshot().status, 'ready');
  assert.doesNotMatch(JSON.stringify(f.calls.changes), /private-detail/);
});

test('a failed check is an error, not "up to date", and never carries the updater\'s message', async () => {
  const f = fixture();
  f.updater.checkForUpdates = async () => { throw new Error('https://openfilm.dev/private-feed-detail'); };
  const state = await f.controller.check();
  assert.deepEqual([state.status, state.error, state.checkedAt], ['error', 'failed', null]);
  assert.doesNotMatch(JSON.stringify(f.calls.changes), /private-feed-detail/);
});

test('a check that throws at once is still an error', async () => {
  const f = fixture();
  f.updater.checkForUpdates = () => { throw new Error('sync'); };
  assert.equal((await f.controller.check()).status, 'error');
});

test('a missing feed or a busy host is "unavailable"; the network is "offline"', () => {
  assert.equal(classifyUpdateError(Object.assign(new Error('x'), { code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND' })), 'unavailable');
  assert.equal(classifyUpdateError(Object.assign(new Error('x'), { statusCode: 503 })), 'unavailable');
  assert.equal(classifyUpdateError(Object.assign(new Error('x'), { code: 'ENOTFOUND' })), 'offline');
  assert.equal(classifyUpdateError(new Error('net::ERR_INTERNET_DISCONNECTED')), 'offline');
  assert.equal(classifyUpdateError(new Error('something else')), 'failed');
  const f = fixture();
  f.updater.emit('error', Object.assign(new Error('private-host'), { code: 'ECONNREFUSED' }));
  assert.equal(f.controller.snapshot().error, 'offline');
});

test('versions compare by number, not as text', () => {
  assert.equal(isNewer('1.10.0', '1.9.9'), true);
  assert.equal(isNewer('1.0.0', '1.0.0'), false);
  assert.equal(isNewer('0.9.10', '1.0.0'), false);
  assert.equal(isNewer('1.1.0-beta.1', '1.0.0'), false);
});

test('manual mode disables auto-download, clears stale availableVersion, and opens download via install without prepareRestart', async () => {
  const updater = new EventEmitter();
  let prepared = 0;
  let installed = 0;
  updater.checkForUpdates = async () => {};
  const controller = createUpdateController({
    updater,
    version: '1.0.0',
    manual: true,
    onChange: () => {},
    prepareRestart: async () => { prepared++; return { ok: true }; },
    install: async () => { installed++; },
  });

  assert.equal(updater.autoDownload, false);
  assert.equal(updater.autoInstallOnAppQuit, false);
  assert.equal(updater.autoRunAppAfterInstall, false);
  assert.equal(controller.snapshot().manual, true);
  assert.deepEqual(await controller.restart(), { ok: false, error: 'not-ready' });

  updater.emit('update-available', { version: '1.0.0' });
  assert.equal(controller.snapshot().status, 'current');
  assert.equal(controller.snapshot().availableVersion, null);

  updater.emit('update-available', { version: '1.1.0' });
  assert.equal(controller.snapshot().status, 'available');
  assert.equal(controller.snapshot().availableVersion, '1.1.0');

  assert.deepEqual(await controller.restart(), { ok: true });
  assert.equal(installed, 1);
  assert.equal(prepared, 0);
  assert.equal(controller.snapshot().status, 'available');

  updater.emit('update-not-available');
  assert.equal(controller.snapshot().status, 'current');
  assert.equal(controller.snapshot().availableVersion, null);
});
