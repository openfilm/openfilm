import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { importsOf, nodeProgramFiles, NODE_ENTRIES } from '../scripts/node-programs.mjs';
import { INSTALL_INCOMPLETE_WORDS } from './i18n/install-incomplete.mjs';
import { LANGUAGES } from './i18n/language.mjs';
import { installFolder, installerAddress, missingInstalledFile } from './install-incomplete.mjs';

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const notFound = (message) => Object.assign(new Error(message), { code: 'ERR_MODULE_NOT_FOUND' });

test('an installation missing what its archive left beside it is told from the error the app stopped on', () => {
  /* a person's Windows installation, 2026-12-02: app.asar there, app.asar.unpacked not */
  const windows = notFound("Cannot find module 'C:\\Program Files\\OpenFilm\\resources\\app.asar\\node_modules\\openfilm\\problems' imported from C:\\Program Files\\OpenFilm\\resources\\app.asar\\src\\main.mjs");
  assert.equal(missingInstalledFile(windows), 'C:\\Program Files\\OpenFilm\\resources\\app.asar\\node_modules\\openfilm\\problems');
  /* a package the archive does not list at all */
  const mac = notFound("Cannot find package 'openfilm' imported from /Applications/OpenFilm.app/Contents/Resources/app.asar/src/studio-process.mjs");
  assert.equal(missingInstalledFile(mac), 'openfilm');
});

test('any other error is not taken for a missing installation', () => {
  /* from source nothing is installed: a module missing there is the code's own mistake, shown as it is */
  assert.equal(missingInstalledFile(notFound("Cannot find module '/Users/me/openfilm/apps/desktop/src/gone.mjs' imported from /Users/me/openfilm/apps/desktop/src/main.mjs")), null);
  assert.equal(missingInstalledFile(Object.assign(new Error("Cannot find module 'C:\\OpenFilm\\resources\\app.asar\\x.mjs' imported from C:\\OpenFilm\\resources\\app.asar\\y.mjs"), { code: 'EACCES' })), null);
  assert.equal(missingInstalledFile(new SyntaxError('Unexpected token')), null);
  assert.equal(missingInstalledFile(null), null);
  assert.equal(missingInstalledFile('Cannot find module'), null);
});

test('the person is told the folder they installed in and given the installer for their computer', () => {
  assert.equal(installFolder('C:\\Program Files\\OpenFilm\\resources', 'win32'), 'C:\\Program Files\\OpenFilm');
  assert.equal(installFolder('/Applications/OpenFilm.app/Contents/Resources', 'darwin'), '/Applications/OpenFilm.app');
  assert.equal(installerAddress('win32', 'x64'), 'https://openfilm.dev/download/desktop/win/x64/OpenFilm-Setup-x64.exe');
  assert.equal(installerAddress('win32', 'arm64'), 'https://openfilm.dev/download/desktop/win/x64/OpenFilm-Setup-x64.exe');
  assert.equal(installerAddress('darwin', 'arm64'), 'https://openfilm.dev/download/desktop/mac/arm64/OpenFilm-arm64.dmg');
  assert.equal(installerAddress('darwin', 'x64'), 'https://openfilm.dev/download/desktop/mac/x64/OpenFilm-x64.dmg');
});

test('the message is in each of the app\'s languages', () => {
  const keys = Object.keys(INSTALL_INCOMPLETE_WORDS.en).sort();
  for (const language of LANGUAGES) {
    const words = INSTALL_INCOMPLETE_WORDS[language];
    assert.ok(words, language);
    assert.deepEqual(Object.keys(words).sort(), keys, language);
    assert.ok(words.detail.includes('{folder}'), language);
    assert.ok(words.missing.includes('{missing}'), language);
  }
});

test('the app starts from boot.mjs, which loads with nothing beside the archive', () => {
  const pkg = JSON.parse(readFileSync(join(desktop, 'package.json'), 'utf8'));
  assert.equal(pkg.main, 'src/boot.mjs');
  /* the installed app's package names the same first module */
  assert.match(readFileSync(join(desktop, 'scripts/release.mjs'), 'utf8'), /\n {2}main: pkg\.main,\n/);

  /* what the release leaves out of the archive for the app's own Node (scripts/node-programs.mjs) */
  const unpacked = new Set(nodeProgramFiles(desktop, { scripts: NODE_ENTRIES.scripts, packages: [] }).files);
  const builtin = (spec) => spec.startsWith('node:') || builtinModules.includes(spec);
  /** boot.mjs and every file it imports, but main.mjs, which it starts inside its `try` */
  const seen = new Set();
  const walk = (file) => {
    const name = relative(desktop, file).split('\\').join('/');
    if (seen.has(name)) return;
    seen.add(name);
    assert.ok(!unpacked.has(name), `${name} is left out of the archive, so boot.mjs would not load without it`);
    for (const spec of importsOf(readFileSync(file, 'utf8'))) {
      if (file.endsWith('boot.mjs') && spec === './main.mjs') continue;
      if (spec.startsWith('.')) walk(resolve(dirname(file), spec));
      else assert.ok(spec === 'electron' || builtin(spec), `${name} imports ${spec}, a package that may be left out of the archive`);
    }
  };
  walk(join(desktop, 'src/boot.mjs'));
  assert.ok(seen.has('src/install-incomplete.mjs'));
  /* the check itself: a file the release does leave out is caught */
  assert.ok(unpacked.has('src/pi-agent.mjs'));
});
