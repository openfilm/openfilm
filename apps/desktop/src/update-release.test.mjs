import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createUpdateController } from './update-controller.mjs';
import { createReleaseStatus } from './update-release.mjs';

function fixture(t, platform = 'darwin') {
  const dataDir = mkdtempSync(join(tmpdir(), 'openfilm-release-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const requests = [];
  const feeds = { stable: '0.6.1', beta: '0.6.2' };
  const fetch = async (url) => {
    requests.push(url);
    const value = url.includes('/beta') ? feeds.beta : feeds.stable;
    if (!value) throw new Error('offline');
    return { ok: true, text: async () => `version: ${value}\n` };
  };
  const open = (version) => createReleaseStatus({ dataDir, version, feedUrl: 'https://updates.example', fetch, platform });
  return { open, requests, feeds, dataDir };
}

test('the running version gets the badge only after the beta is installed, until that same release goes stable', async t => {
  const { open, feeds, requests } = fixture(t);
  const updater = new EventEmitter();
  updater.checkForUpdates = async () => {
    const info = { version: feeds.beta };
    updater.emit('update-available', info);
    return { updateInfo: info };
  };
  const controller = createUpdateController({
    version: '0.6.1', channel: 'beta', updater, release: open('0.6.1'), onChange() {},
  });
  assert.equal(controller.snapshot().isBetaBuild, false);
  assert.equal((await controller.check()).isBetaBuild, false);
  updater.emit('update-downloaded', { version: '0.6.2' });
  assert.equal(controller.snapshot().status, 'ready');
  assert.equal(controller.snapshot().isBetaBuild, false);
  assert.deepEqual(requests, ['https://updates.example/latest-mac.yml']);

  const installed = open('0.6.2');
  assert.equal(installed.isBetaBuild, true, 'known before the first check after restarting');
  feeds.stable = null;
  await installed.refresh('beta', '0.6.2');
  assert.equal(installed.isBetaBuild, true, 'keep the last confirmation offline');
  feeds.stable = '0.6.2';
  await installed.refresh('beta', '0.6.2');
  assert.equal(installed.isBetaBuild, false);
  assert.equal(open('0.6.2').isBetaBuild, false);
});

test('a subscription or a rollback cannot turn a release into a beta', async t => {
  const { open, feeds, requests } = fixture(t, 'win32');
  const release = open('0.6.2');
  await release.refresh('stable', '0.6.2');
  assert.deepEqual(requests, [], 'ordinary stable checks need no second request');
  await release.refresh('beta', '0.6.2');
  assert.equal(release.isBetaBuild, false, 'already released even if stable was rolled back');
  feeds.stable = '0.6.2';
  await release.refresh('beta', '0.6.3');
  assert.equal(release.isBetaBuild, false);
  assert.equal(requests.at(-1), 'https://updates.example/latest.yml');
  assert.equal(open('0.6.3').isBetaBuild, true);
  feeds.stable = '0.6.3';
  await release.refresh();
  assert.equal(open('0.6.3').isBetaBuild, false, 'the pending build went stable before restart');
});

test('a manually installed beta is identified on stable and survives a channel change and a newer pending beta', async t => {
  const { open, feeds, requests } = fixture(t, 'linux');
  const updater = new EventEmitter();
  let checks = 0;
  updater.checkForUpdates = async () => {
    checks++;
    const info = { version: checks === 1 ? feeds.stable : feeds.beta };
    updater.emit(checks === 1 ? 'update-not-available' : 'update-available', info);
    return { updateInfo: info };
  };
  const controller = createUpdateController({ version: '0.6.2', updater, release: open('0.6.2'), onChange() {} });
  assert.equal((await controller.check()).isBetaBuild, true);
  assert.deepEqual(requests, ['https://updates.example/beta-linux.yml']);
  controller.setChannel('beta');
  feeds.beta = '0.6.3';
  assert.equal((await controller.check()).isBetaBuild, true);
  updater.emit('update-downloaded', { version: '0.6.3' });
  controller.setChannel('stable');
  assert.equal(controller.snapshot().isBetaBuild, true);
  feeds.stable = '0.6.2';
  const state = await controller.check();
  assert.deepEqual([state.status, state.availableVersion, state.isBetaBuild], ['ready', '0.6.3', false]);
  assert.equal(checks, 2, 'checking the badge does not start another download');
  assert.equal(open('0.6.3').isBetaBuild, true);
});

test('unknown or malformed release information does not label an unconfirmed build or fail a check', async t => {
  const { open, feeds, dataDir } = fixture(t);
  writeFileSync(join(dataDir, 'update-releases.json'), 'not json');
  const updater = new EventEmitter();
  updater.checkForUpdates = async () => {
    const info = { version: '0.6.2' };
    updater.emit('update-not-available', info);
    return { updateInfo: info };
  };
  const controller = createUpdateController({
    version: '0.6.2', channel: 'beta', updater, release: open('0.6.2'), onChange() {},
  });
  for (const latest of [null, 'garbage', '0.6.2', '0.6.10']) {
    feeds.stable = latest;
    const state = await controller.check();
    assert.deepEqual([state.status, state.isBetaBuild], ['current', false]);
  }
  const unrelated = open('0.6.12');
  feeds.beta = '0.6.13';
  await unrelated.refresh('stable', '0.6.10');
  assert.equal(unrelated.isBetaBuild, false, 'being ahead of stable is insufficient');
});

test('switching channels can check the new feed while the previous label lookup is in flight', async t => {
  const { open } = fixture(t);
  const release = open('0.6.2');
  const { promise, resolve } = Promise.withResolvers();
  const refresh = release.refresh;
  release.refresh = async (channel, offered) => {
    if (channel === 'beta') await promise;
    await refresh(channel, offered);
  };
  const updater = new EventEmitter();
  let checks = 0;
  updater.checkForUpdates = async () => {
    checks++;
    const info = { version: '0.6.2' };
    updater.emit('update-not-available', info);
    return { updateInfo: info };
  };
  const controller = createUpdateController({
    version: '0.6.2', channel: 'beta', manual: true, updater, release, onChange() {},
  });
  const first = controller.check();
  await new Promise(resolve => setImmediate(resolve));
  controller.setChannel('stable');
  const second = controller.check();
  resolve();
  await Promise.all([first, second]);
  assert.equal(checks, 2);
  assert.equal(controller.snapshot().status, 'current');
  assert.equal(controller.snapshot().isBetaBuild, false, 'late replies cannot undo a stable release');
});
