/**
 * Preserve the notices from the Electron archive actually used for this target.
 * electron-builder renames LICENSE on Windows and Linux. On Mac, both notices
 * sit outside Electron.app and are deleted when it becomes OpenFilm.app.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const require = createRequire(import.meta.url);

/** Called at afterExtract, before electron-builder changes the Mac app. */
export function readElectronLicenses(appOutDir, platform, version = require('electron/package.json').version) {
  const source = readFileSync(new URL('./ELECTRON-SOURCE.txt', import.meta.url), 'utf8');
  if (source.split(/\r?\n/, 1)[0] !== `Electron ${version}` || !source.includes(`/releases/tag/v${version}`)) {
    throw new Error(`Update ELECTRON-SOURCE.txt with the dependencies, patches and build inputs for Electron ${version}.`);
  }
  const license = readFileSync(join(appOutDir, platform === 'darwin' ? 'LICENSE' : 'LICENSE.electron.txt'));
  const credits = readFileSync(join(appOutDir, 'LICENSES.chromium.html'));
  if (!license.includes('Electron contributors') || !license.includes('Permission is hereby granted')) {
    throw new Error('Missing Electron copyright or permission notice in the target distribution.');
  }
  if (!credits.includes('Chromium') || !credits.includes('<pre>') || !credits.includes('Copyright')) {
    throw new Error('Missing or incomplete LICENSES.chromium.html in the target distribution.');
  }
  return {
    'ELECTRON-SOURCE.txt': Buffer.from(source),
    'LICENSE.electron.txt': license,
    'LICENSES.chromium.html': credits,
    'LICENSE.OpenFilm.txt': readFileSync(new URL('../../../LICENSE', import.meta.url)),
  };
}

/** Called at afterPack, before code signing and the Windows file count. */
export function installElectronLicenses(resources, originals) {
  const directory = join(resources, 'licenses');
  mkdirSync(directory, { recursive: true });
  for (const [name, bytes] of Object.entries(originals)) writeFileSync(join(directory, name), bytes);
}

/** Inspect the packaged application after all targets have been built. */
export function verifyElectronLicenses(resources, originals) {
  if (!resources || !originals) throw new Error('Electron license packaging hooks did not run.');
  for (const [name, bytes] of Object.entries(originals)) {
    const file = join(resources, 'licenses', name);
    if (!readFileSync(file).equals(bytes)) throw new Error(`Packaged license differs from its original: ${file}`);
  }
  // Read the installed metadata with electron-builder's own ASAR implementation.
  const builder = createRequire(require.resolve('electron-builder'));
  const { extractFile } = createRequire(builder.resolve('app-builder-lib'))('@electron/asar');
  const manifest = JSON.parse(extractFile(join(resources, 'app.asar'), 'package.json').toString('utf8'));
  if (manifest.license !== 'MIT') throw new Error(`Packaged OpenFilm license must be MIT, got ${manifest.license}.`);
}
