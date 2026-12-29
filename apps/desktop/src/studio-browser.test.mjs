import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { waitForHeadlessInstallation } from 'openfilm/browser';

test('an export at Studio ready waits for the first browser probe, but not its cleanup', { timeout: 10000 }, async (t) => {
  const entry = new URL('./studio-process.mjs', import.meta.url).href;
  const launch = Promise.withResolvers();
  const cleanup = Promise.withResolvers();
  const probing = Promise.withResolvers();
  const closing = Promise.withResolvers();
  const parent = new EventEmitter();
  parent.launch = () => {
    probing.resolve();
    return launch.promise;
  };
  const browser = JSON.stringify(import.meta.resolve('openfilm/browser'));
  const stubs = new Map([
    ['openfilm/server', 'export const startStudio = async () => ({}), vaultSealer = () => {};'],
    ['openfilm/browser', `export { beginHeadlessInstallation } from ${browser}; export const launch = process.parentPort.launch;`],
    ['./ffmpeg-runtime.mjs', 'export const ffmpegInstallation = () => ({}), ffmpegOnPath = () => true, followFfmpeg = async (path, tell) => tell({ found: true });'],
  ]);
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (context.parentURL === entry && stubs.has(name)) {
        return { url: 'data:text/javascript,' + encodeURIComponent(stubs.get(name)), shortCircuit: true };
      }
      return next(name, context);
    },
  });
  const original = process.parentPort;
  const monitors = new Set(process.listeners('uncaughtExceptionMonitor'));
  process.parentPort = parent;
  t.after(() => {
    hooks.deregister();
    if (original === undefined) delete process.parentPort;
    else process.parentPort = original;
    for (const listener of process.listeners('uncaughtExceptionMonitor')) {
      if (!monitors.has(listener)) process.off('uncaughtExceptionMonitor', listener);
    }
  });

  const cancel = new AbortController();
  const results = [];
  parent.postMessage = ({ type }) => {
    if (type === 'secrets:read') parent.emit('message', { data: { type: 'secrets' } });
    if (type === 'ready') {
      void waitForHeadlessInstallation(new AbortController().signal).then(() => results.push('ready'));
      void waitForHeadlessInstallation(cancel.signal).then(() => results.push('second'), e => results.push(e.name));
    }
  };
  const utility = import(entry);
  await Promise.race([probing.promise, utility]);
  cancel.abort();
  await setImmediate();
  const duringProbe = [...results];
  launch.resolve({ close() { closing.resolve(); return cleanup.promise; } });
  await Promise.race([closing.promise, utility]);
  await setImmediate();
  const duringCleanup = [...results];
  cleanup.resolve();
  await utility;
  /* Studio starts the gate on a Mac and on Windows (studio-process.mjs); Linux has none. */
  const gated = process.platform === 'darwin' || process.platform === 'win32';
  assert.deepEqual(duringProbe, gated ? ['AbortError'] : ['ready', 'second']);
  assert.deepEqual(duringCleanup, gated ? ['AbortError', 'ready'] : ['ready', 'second']);
});
