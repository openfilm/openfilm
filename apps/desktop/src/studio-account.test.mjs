import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { accountId, forgetAccount, signedIn, useAccount } from '../../../packages/openfilm/studio/server/accounts.mjs';
import { changeSettings } from '../../../packages/openfilm/studio/server/keys.mjs';

test('Studio reports each switch and discards stale reads even when the same account is back before a read finishes', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'of-account-notices-'));
  const was = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = home;
  t.after(async () => {
    if (was === undefined) delete process.env.OPENFILM_HOME;
    else process.env.OPENFILM_HOME = was;
    await rm(home, { recursive: true, force: true });
  });
  const a = { key: 'fixture-a', email: 'a@example.test' };
  const b = { key: 'fixture-b', email: 'b@example.test' };
  await changeSettings(s => {
    signedIn(s, 'openfilm', b);
    signedIn(s, 'openfilm', a, { add: true });
  });

  // Wire the real Studio message handlers together, holding account reads instead of reaching a service.
  const entry = new URL('./studio-process.mjs', import.meta.url).href;
  const main = new URL('./studio.mjs', import.meta.url).href;
  const parent = new EventEmitter();
  const child = new EventEmitter();
  const reads = [], notices = [], resets = [], retired = [];
  const utility = Promise.withResolvers();
  parent.fork = () => { utility.resolve(import(entry)); return child; };
  parent.postMessage = message => {
    if (message.type === 'account:changed') notices.push(message);
    child.emit('message', message);
  };
  child.postMessage = data => {
    if (data.type === 'account:read') reads.push(data);
    else parent.emit('message', { data });
  };
  const stubs = new Map([
    ['electron', 'export const utilityProcess = { fork: process.parentPort.fork };'],
    ['openfilm/server', 'export const startStudio = async () => ({}), vaultSealer = () => {};'],
    ['openfilm/browser', 'export const beginHeadlessInstallation = () => null, launch = async () => ({ close: async () => {} });'],
    ['./ffmpeg-runtime.mjs', 'export const ffmpegInstallation = () => ({}), ffmpegOnPath = () => true, followFfmpeg = async (path, tell) => tell({ found: true });'],
  ]);
  const hooks = registerHooks({
    resolve(name, context, next) {
      if ([entry, main].includes(context.parentURL) && stubs.has(name)) {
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
  const { startWindowStudio } = await import(main);
  const ready = startWindowStudio({ home, env: {}, onBrowser() {}, onExit() {}, onAccountChanged: (...args) => resets.push(args),
    onAccountRemoved: id => retired.push(id) });
  const [studio] = await Promise.all([ready, utility.promise]);

  const pending = studio.readAccount({ fresh: true });
  await Promise.all([b, a].map(person => changeSettings(s => useAccount(s, 'openfilm', accountId(person.key)))));
  assert.deepEqual(notices, [{ type: 'account:changed' }, { type: 'account:changed' }]);
  assert.deepEqual(resets, [[], []]);
  assert.deepEqual(retired, [], 'switching keeps the old credential');
  assert.equal(reads.length, 3);
  assert.equal(reads[2].fresh, true);
  for (const [i, read] of reads.entries()) child.emit('message', { type: 'account', id: read.id, account: { i } });
  assert.deepEqual(await pending, { i: 2 });

  await changeSettings(s => useAccount(s, 'openfilm', accountId(a.key)));
  await changeSettings(s => forgetAccount(s, 'openfilm', accountId(b.key)));
  await changeSettings(s => { s.keys.other = 'another-provider'; });
  await assert.rejects(changeSettings(s => { delete s.keys.openfilm; throw new Error('cancelled'); }), /cancelled/);
  assert.equal(resets.length, 2, 'the active account did not change');
  assert.deepEqual(retired, [accountId(b.key)], 'removing a background credential retires its own work');
  await changeSettings(s => signedIn(s, 'openfilm', { ...a, key: 'fixture-a-reissued' }));
  assert.equal(resets.length, 3, 'signing in again to the same account replaced the credential');
  await changeSettings(s => forgetAccount(s, 'openfilm', null));
  assert.equal(resets.length, 4, 'sign-out');
  assert.deepEqual(retired, [accountId(b.key), accountId(a.key), accountId('fixture-a-reissued')]);
  child.emit('exit', 1);
  assert.equal(retired.at(-1), null);
  assert.equal(resets.length, 5, 'loss of the private process channel');
});
