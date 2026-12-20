import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createUpdateController } from './update-controller.mjs';
import { useUpdateChannel } from './update-channel.mjs';
import {
  LINUX_DOWNLOAD_URL,
  createManualFeedUpdater,
  isStagingMatch,
  linuxUpdateMode,
  parseAppUpdateUrl,
  parseFeedDebUrl,
  parseFeedStagingPercentage,
  parseFeedVersion,
  readStagingId,
} from './update-linux.mjs';

const SAMPLE_LINUX_YML = [
  'version: 0.6.0',
  'files:',
  '  - url: OpenFilm-0.6.0-x86_64.AppImage',
  '    sha512: aaa=',
  '    size: 123456',
  '    blockMapSize: 789',
  '  - url: openfilm_0.6.0_amd64.deb',
  '    sha512: bbb=',
  '    size: 234567',
  'path: OpenFilm-0.6.0-x86_64.AppImage',
  "releaseDate: '2026-12-12T00:00:00.000Z'",
].join('\n');

test('LINUX_DOWNLOAD_URL targets openfilm.dev and linuxUpdateMode detects AppImage vs .deb', () => {
  assert.equal(LINUX_DOWNLOAD_URL, 'https://openfilm.dev');
  assert.equal(linuxUpdateMode({ platform: 'linux', env: {} }), 'manual');
  assert.equal(linuxUpdateMode({ platform: 'linux', env: { APPIMAGE: '   ' } }), 'manual');
  assert.equal(linuxUpdateMode({ platform: 'linux', env: { APPIMAGE: '/tmp/OpenFilm.AppImage' } }), 'auto');
  assert.equal(linuxUpdateMode({ platform: 'darwin', env: {} }), 'auto');
  assert.equal(linuxUpdateMode({ platform: 'win32', env: {} }), 'auto');
});

test('parseAppUpdateUrl extracts HTTP/HTTPS feed URLs and rejects invalid ones', () => {
  assert.equal(
    parseAppUpdateUrl('provider: generic\nurl: https://openfilm.dev/download/desktop/linux/x64/\n'),
    'https://openfilm.dev/download/desktop/linux/x64',
  );
  assert.equal(parseAppUpdateUrl('url: "http://127.0.0.1:8080/feed"\n'), 'http://127.0.0.1:8080/feed');
  assert.equal(parseAppUpdateUrl("url: 'https://openfilm.dev/feed'\n"), 'https://openfilm.dev/feed');
  assert.equal(parseAppUpdateUrl('provider: generic\n'), null);
  assert.equal(parseAppUpdateUrl('url: file:///tmp/feed\n'), null);
  assert.equal(parseAppUpdateUrl('url: not a url\n'), null);
});

test('parseFeedVersion, parseFeedDebUrl, and parseFeedStagingPercentage parse Linux feed YAML', () => {
  assert.equal(parseFeedVersion(SAMPLE_LINUX_YML), '0.6.0');
  assert.equal(parseFeedVersion("version: '0.6.1'\n"), '0.6.1');
  assert.equal(parseFeedVersion('files:\n  - url: a.deb\n'), null);

  assert.equal(
    parseFeedDebUrl(SAMPLE_LINUX_YML, 'https://openfilm.dev/download/desktop/linux/x64/'),
    'https://openfilm.dev/download/desktop/linux/x64/openfilm_0.6.0_amd64.deb',
  );
  assert.equal(
    parseFeedDebUrl('version: 0.6.0\nfiles:\n  - url: https://cdn.example/openfilm_0.6.0_amd64.deb\n', 'https://openfilm.dev/feed'),
    'https://cdn.example/openfilm_0.6.0_amd64.deb',
  );
  assert.equal(parseFeedDebUrl('version: 0.6.0\nfiles:\n  - url: OpenFilm.AppImage\n', 'https://openfilm.dev/feed'), null);
  assert.equal(parseFeedDebUrl('version: 0.6.0\nfiles:\n  - url: file:///tmp/a.deb\n', 'https://openfilm.dev/feed'), null);

  assert.equal(parseFeedStagingPercentage(SAMPLE_LINUX_YML), null);
  assert.equal(parseFeedStagingPercentage('version: 0.6.0\nstagingPercentage: 25\n'), 25);
  assert.equal(parseFeedStagingPercentage("version: 0.6.0\nstagingPercentage: '0'\n"), 0);
});

test('stagingPercentage uses a persistent install id and matches electron-updater buckets', () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-staging-'));
  try {
    const first = readStagingId(dir);
    const second = readStagingId(dir);
    assert.equal(first, second, 'same install id across restarts');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  /* last 32 bits = 0x19999999 (~10%), 0xe6666666 (~90%) */
  const lowId = '00000000-0000-4000-8000-000019999999';
  const highId = '00000000-0000-4000-8000-0000e6666666';
  assert.equal(isStagingMatch(null, highId), true);
  assert.equal(isStagingMatch(0, lowId), false);
  assert.equal(isStagingMatch(100, highId), true);
  assert.equal(isStagingMatch(25, lowId), true);
  assert.equal(isStagingMatch(25, highId), false);
});

test('manual feed updater checks latest/beta YAML without downloading or running prepareRestart', async () => {
  const seen = [];
  let prepareCalls = 0;
  let installCalls = 0;
  let body = SAMPLE_LINUX_YML;

  const updater = createManualFeedUpdater({
    feedUrl: 'https://openfilm.dev/download/desktop/linux/x64/',
    currentVersion: '0.5.5',
    fetch: async (url, init) => {
      seen.push({ url, cache: init?.cache });
      return { ok: true, status: 200, text: async () => body };
    },
  });

  const controller = createUpdateController({
    updater,
    version: '0.5.5',
    manual: true,
    onChange: () => {},
    prepareRestart: async () => { prepareCalls++; return { ok: true }; },
    install: async () => { installCalls++; },
  });

  const first = await controller.check();
  assert.deepEqual(seen[0], { url: 'https://openfilm.dev/download/desktop/linux/x64/latest-linux.yml', cache: 'no-store' });
  assert.equal(first.status, 'available');
  assert.equal(first.availableVersion, '0.6.0');
  assert.equal(first.manual, true);

  const opened = await controller.restart();
  assert.deepEqual(opened, { ok: true });
  assert.equal(installCalls, 1);
  assert.equal(prepareCalls, 0);
  assert.equal(controller.snapshot().status, 'available');
  assert.equal(updater.downloadUrl, 'https://openfilm.dev/download/desktop/linux/x64/openfilm_0.6.0_amd64.deb');

  /* Staged rollout excludes installs outside stagingPercentage and clears downloadUrl */
  body = `version: 0.6.1\nstagingPercentage: 10\nfiles:\n  - url: openfilm_0.6.1_amd64.deb\n`;
  const stagedUpdater = createManualFeedUpdater({
    feedUrl: 'https://openfilm.dev/download/desktop/linux/x64/',
    currentVersion: '0.5.5',
    stagingId: '00000000-0000-4000-8000-0000e6666666',
    fetch: async () => ({ ok: true, status: 200, text: async () => body }),
  });
  const stagedController = createUpdateController({
    updater: stagedUpdater,
    version: '0.5.5',
    manual: true,
    onChange: () => {},
    prepareRestart: async () => ({ ok: true }),
    install: async () => {},
  });
  const excluded = await stagedController.check();
  assert.equal(excluded.status, 'current');
  assert.equal(excluded.availableVersion, null);
  assert.equal(stagedUpdater.downloadUrl, null);

  /* Beta feed resolves its own .deb download URL */
  body = 'version: 0.6.1\nfiles:\n  - url: openfilm_0.6.1_amd64.deb\n';
  useUpdateChannel(updater, 'beta');
  controller.setChannel('beta');
  const beta = await controller.check();
  assert.equal(seen[1].url, 'https://openfilm.dev/download/desktop/linux/x64/beta-linux.yml');
  assert.equal(beta.status, 'available');
  assert.equal(updater.downloadUrl, 'https://openfilm.dev/download/desktop/linux/x64/openfilm_0.6.1_amd64.deb');

  /* Feed without a .deb entry falls back to LINUX_DOWNLOAD_URL */
  body = 'version: 0.6.2\nfiles:\n  - url: OpenFilm-0.6.2-x86_64.AppImage\n';
  const noDeb = await controller.check();
  assert.equal(noDeb.status, 'available');
  assert.equal(updater.downloadUrl, LINUX_DOWNLOAD_URL);

  body = 'version: 0.5.5\n';
  useUpdateChannel(updater, 'stable');
  controller.setChannel('stable');
  const back = await controller.check();
  assert.equal(seen[3].url, 'https://openfilm.dev/download/desktop/linux/x64/latest-linux.yml');
  assert.equal(back.status, 'current');
  assert.equal(back.availableVersion, null);
  assert.equal(updater.downloadUrl, null);
});

test('manual feed updater maps HTTP and network errors cleanly', async () => {
  for (const status of [404, 503]) {
    const updater = createManualFeedUpdater({
      feedUrl: 'https://updates.example/linux/x64',
      currentVersion: '0.5.5',
      fetch: async () => ({ ok: false, status, text: async () => '' }),
    });
    const controller = createUpdateController({
      updater,
      version: '0.5.5',
      manual: true,
      onChange: () => {},
      prepareRestart: async () => ({ ok: true }),
      install: async () => {},
    });
    const state = await controller.check();
    assert.deepEqual([state.status, state.error], ['error', 'unavailable']);
  }

  for (const error of [
    Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }),
    Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }),
    Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }),
  ]) {
    const updater = createManualFeedUpdater({
      feedUrl: 'https://updates.example/linux/x64',
      currentVersion: '0.5.5',
      fetch: async () => { throw error; },
    });
    const controller = createUpdateController({
      updater,
      version: '0.5.5',
      manual: true,
      onChange: () => {},
      prepareRestart: async () => ({ ok: true }),
      install: async () => {},
    });
    const state = await controller.check();
    assert.deepEqual([state.status, state.error], ['error', 'offline']);
  }

  const badYaml = createManualFeedUpdater({
    feedUrl: 'https://updates.example/linux/x64',
    currentVersion: '0.5.5',
    fetch: async () => ({ ok: true, status: 200, text: async () => '<html>oops</html>' }),
  });
  const controller = createUpdateController({
    updater: badYaml,
    version: '0.5.5',
    manual: true,
    onChange: () => {},
    prepareRestart: async () => ({ ok: true }),
    install: async () => {},
  });
  const badState = await controller.check();
  assert.deepEqual([badState.status, badState.error], ['error', 'failed']);
});

test('switching to stable during a beta check cannot offer the old package or report its error', async () => {
  for (const fails of [false, true]) {
    const feeds = [], offers = [];
    let finishBeta;
    const beta = new Promise((resolve, reject) => {
      finishBeta = () => fails ? reject(new Error('beta offline')) : resolve('version: 0.7.0\nfiles:\n  - url: beta.deb\n');
    });
    const updater = createManualFeedUpdater({
      feedUrl: 'https://updates.example', currentVersion: '0.5.5', channel: 'beta',
      fetch: async (url) => {
        feeds.push(url);
        return { ok: true, text: () => url.endsWith('/beta-linux.yml') ? beta : 'version: 0.6.0\nfiles:\n  - url: stable.deb\n' };
      },
    });
    const controller = createUpdateController({
      updater, version: '0.5.5', channel: 'beta', manual: true,
      onChange: (state) => { if (state.status === 'available') offers.push(state.availableVersion); },
      prepareRestart: async () => assert.fail('must stay open'), install: async () => {},
    });
    const pending = controller.check();
    useUpdateChannel(updater, 'stable');
    controller.setChannel('stable');
    const second = controller.check();
    finishBeta();
    await Promise.all([pending, second]);
    assert.deepEqual(feeds, ['https://updates.example/beta-linux.yml', 'https://updates.example/latest-linux.yml']);
    assert.deepEqual(offers, ['0.6.0']);
    assert.equal(updater.downloadUrl, 'https://updates.example/stable.deb');
    useUpdateChannel(updater, 'beta');
    controller.setChannel('beta');
    assert.equal(controller.snapshot().availableVersion, null);
    assert.deepEqual(await controller.restart(), { ok: false, error: 'not-ready' });
  }
});
