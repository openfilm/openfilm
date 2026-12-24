import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const stub = source => 'data:text/javascript,' + encodeURIComponent(source);

test('opening the agent catalogue and browser installation gate loads neither runtime', async (t) => {
  const requested = [];
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (name === '@agentclientprotocol/sdk' || name === 'playwright-core') {
        requested.push(name);
        throw new Error('runtime requested');
      }
      return next(name, context);
    },
  });
  t.after(() => hooks.deregister());
  const { AGENTS } = await import('./agents.mjs');
  assert.ok(Object.keys(AGENTS).length);
  const { beginHeadlessInstallation, launch } = await import('openfilm/browser');
  beginHeadlessInstallation()(null);
  assert.deepEqual(requested, []);
  await assert.rejects(launch(), /runtime requested/);
  assert.deepEqual(requested, ['playwright-core']);
});

test('a packaged Windows launch defers the updater and honors a channel change during the first check', {
  skip: process.platform !== 'win32',
}, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'of-updater-'));
  const previous = process.resourcesPath;
  process.resourcesPath = dir;
  writeFileSync(join(dir, 'app-update.yml'), 'provider: generic\nurl: https://updates.invalid/\n');
  const electron = stub(`
    import { EventEmitter } from 'node:events';
    export const app = { isPackaged: true, getVersion: () => '1.0.0' }, powerMonitor = new EventEmitter();
    export const BrowserWindow = null, autoUpdater = null, dialog = null, nativeTheme = null, net = null, shell = null;
  `);
  const updater = stub(`
    import { EventEmitter } from 'node:events';
    export const autoUpdater = new EventEmitter();
    autoUpdater.httpExecutor = {};
    autoUpdater.checkForUpdates = async () => {
      autoUpdater.checked = autoUpdater.channel;
      autoUpdater.emit('update-not-available');
    };
    export default { autoUpdater };
  `);
  let loads = 0;
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (name === 'electron') return { url: electron, shortCircuit: true };
      if (name === 'electron-updater') {
        loads++;
        return { url: updater, shortCircuit: true };
      }
      return next(name, context);
    },
  });
  let updates;
  t.after(() => {
    updates?.close();
    hooks.deregister();
    if (previous === undefined) delete process.resourcesPath;
    else process.resourcesPath = previous;
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  const { startUpdates } = await import('./updates.mjs');
  updates = startUpdates({ dataDir: dir, onState: () => {} });
  assert.equal((await updates.installAtLaunch()).installing, false);
  assert.equal(updates.snapshot().status, 'idle');
  assert.equal(loads, 0);
  const check = updates.check();
  updates.setChannel('beta');
  assert.equal((await check).status, 'current');
  const { autoUpdater } = await import(updater);
  assert.equal(autoUpdater.checked, 'beta');
  assert.equal(typeof autoUpdater.httpExecutor.addTimeOutHandler, 'function');
  updates.setChannel('stable');
  await updates.check();
  assert.equal(autoUpdater.checked, 'latest');
  assert.equal(autoUpdater.allowDowngrade, false);
  assert.equal(loads, 1);
});
