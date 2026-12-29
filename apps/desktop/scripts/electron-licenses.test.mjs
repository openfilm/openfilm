import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { installElectronLicenses, readElectronLicenses, verifyElectronLicenses } from './electron-licenses.mjs';

const require = createRequire(import.meta.url);
const builder = createRequire(require.resolve('electron-builder'));
const { createPackage } = createRequire(builder.resolve('app-builder-lib'))('@electron/asar');
const electron = join(dirname(require.resolve('electron/package.json')), 'LICENSE');

async function fixture(t, platform, license = require('../package.json').license) {
  const out = mkdtempSync(join(tmpdir(), 'of-electron-licenses-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const stage = join(out, 'stage');
  mkdirSync(stage);
  writeFileSync(join(stage, 'package.json'), JSON.stringify({ license }));
  const resources = platform === 'darwin' ? join(out, 'OpenFilm.app', 'Contents', 'Resources') : join(out, 'resources');
  mkdirSync(resources, { recursive: true });
  await createPackage(stage, join(resources, 'app.asar'));
  const name = platform === 'darwin' ? 'LICENSE' : 'LICENSE.electron.txt';
  copyFileSync(electron, join(out, name));
  const credits = Buffer.from(`<html><div>Chromium</div><pre>Copyright ${platform}</pre></html>\r\n`);
  writeFileSync(join(out, 'LICENSES.chromium.html'), credits);
  const originals = readElectronLicenses(out, platform);
  if (platform === 'darwin') {
    rmSync(join(out, name));
    rmSync(join(out, 'LICENSES.chromium.html'));
  }
  installElectronLicenses(resources, originals);
  return { out, resources, originals, credits };
}

for (const platform of ['darwin', 'win32', 'linux']) {
  test(`${platform} keeps its own Electron and Chromium notices and MIT metadata in the packaged app`, async (t) => {
    const { resources, originals, credits } = await fixture(t, platform);
    verifyElectronLicenses(resources, originals);
    const installed = join(resources, 'licenses');
    assert.deepEqual(readFileSync(join(installed, 'ELECTRON-SOURCE.txt')), readFileSync(new URL('./ELECTRON-SOURCE.txt', import.meta.url)));
    assert.deepEqual(readFileSync(join(installed, 'LICENSE.OpenFilm.txt')), readFileSync(new URL('../../../LICENSE', import.meta.url)));
    assert.deepEqual(readFileSync(join(installed, 'LICENSE.electron.txt')), readFileSync(electron));
    assert.deepEqual(readFileSync(join(installed, 'LICENSES.chromium.html')), credits);
    writeFileSync(join(installed, 'LICENSES.chromium.html'), 'credits from a different build');
    assert.throws(() => verifyElectronLicenses(resources, originals), /LICENSES\.chromium\.html/);
  });
}

test('rejects omitted hooks, missing or invalid upstream files and stale desktop metadata', async (t) => {
  const { out, resources, originals } = await fixture(t, 'win32', 'UNLICENSED');
  assert.throws(() => readElectronLicenses(out, 'win32', '0.0.1'), /Update ELECTRON-SOURCE/);
  assert.throws(() => verifyElectronLicenses(), /hooks/);
  assert.throws(() => verifyElectronLicenses(resources, originals), /must be MIT/);
  writeFileSync(join(out, 'LICENSES.chromium.html'), '<html></html>');
  assert.throws(() => readElectronLicenses(out, 'win32'), /LICENSES\.chromium\.html/);
  writeFileSync(join(out, 'LICENSE.electron.txt'), 'MIT');
  assert.throws(() => readElectronLicenses(out, 'win32'), /copyright or permission/);
  rmSync(join(out, 'LICENSE.electron.txt'));
  assert.throws(() => readElectronLicenses(out, 'win32'), /LICENSE\.electron\.txt/);
});
