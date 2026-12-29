import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { NODE_VERSION } from '../apps/desktop/scripts/bundled-node.mjs';
import { shellInfo } from '../apps/desktop/scripts/media-notices.mjs';
import { browserInputs, fetchBrowserGitInput, verifyBrowserPins } from './browser-inputs.mjs';

const require = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const guide = readFileSync(new URL('../apps/desktop/scripts/ELECTRON-SOURCE.txt', import.meta.url), 'utf8');

test('source records match the desktop runtimes and reject independent changes', () => {
  const electron = require('electron/package.json').version;
  const shell = /^Chrome Headless Shell ([\d.]+)/.exec(shellInfo('darwin', 'arm64').source)[1];
  const versions = [electron, shell, NODE_VERSION];
  verifyBrowserPins(...versions);
  versions.forEach((version, index) => {
    assert.ok(guide.includes(version), version);
    const changed = [...versions];
    changed[index] += '.1';
    assert.throws(() => verifyBrowserPins(...changed), /before packaging/);
  });
});

test('two Chromium source trees and a shared FFmpeg revision have distinct source records', () => {
  const names = new Set(browserInputs.map(file => file.name));
  assert.equal(names.size, browserInputs.length);
  for (const file of browserInputs) {
    assert.match(file.name, /^[\w.\-]+$/);
    assert.match(file.sha256, /^[a-f0-9]{64}$/);
    assert.equal(new URL(file.url).protocol, 'https:');
    assert.ok(file.size > 0);
  }
  const pins = browserInputs.filter(file => file.name.endsWith('-DEPS'));
  assert.equal(pins.length, 2);
  for (const pin of pins) {
    const revision = pin.url.split('/').at(-2);
    assert.ok(guide.includes('/' + revision + '/DEPS'));
    for (const record of ['LICENSE', 'chrome-VERSION', 'build-config-chrome_build.gni', 'tools-licenses-licenses.py']) {
      assert.ok(names.has(pin.name.replace(/DEPS$/, record)), record);
    }
  }
  assert.ok(guide.includes(browserInputs.find(file => file.git).url));
});

test('reject unreviewed Git inputs before touching the network', async () => {
  const source = browserInputs.find(file => file.git);
  const altered = { ...source, git: { ...source.git, repo: 'file:///unknown' } };
  await assert.rejects(fetchBrowserGitInput(altered), /Unknown Chromium FFmpeg/);
});
