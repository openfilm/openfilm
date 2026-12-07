import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ownNode } from '../src/node-runtime.mjs';
import { ADDED_AFTER_PACK, PACKAGE_RECORD, countPackageFiles, namedIn, programFiles, unlistedProgramFiles, writePackageRecord } from './installer-files.mjs';
import { NODE_ENTRIES } from './node-programs.mjs';

const nsh = readFileSync(new URL('../build/installer.nsh', import.meta.url), 'utf8');
const words = readFileSync(new URL('../build/i18n/installer.nsh', import.meta.url), 'utf8');
/** a function of installer.nsh, from `Function <name>` to its `FunctionEnd` */
const fn = (/** @type {string} */ name) => new RegExp(`Function ${name.replace('.', '\\.')}\\r?\\n([\\s\\S]*?)FunctionEnd`).exec(nsh)?.[1] ?? '';

test('the installer script names OpenFilm\'s program files, and a packaged file it misses is found', async (t) => {
  const lists = programFiles(nsh, 'OpenFilm.exe');
  for (const file of ['openfilm.exe', 'ffmpeg.dll', 'resources.pak', 'resources\\app.asar', 'resources\\app-update.yml', 'resources\\elevate.exe']) {
    assert.ok(lists.files.includes(file), file);
  }
  assert.deepEqual(lists.folders, ['locales', 'resources\\app.asar.unpacked', 'resources\\runtime\\ffmpeg', 'resources\\runtime\\ms-playwright', 'resources\\runtime\\node']);

  /* a packaged app with every listed file, as electron-builder lays it out */
  const app = await mkdtemp(join(tmpdir(), 'of-installer-files-'));
  t.after(() => rm(app, { recursive: true, force: true }));
  const put = async (/** @type {string} */ path) => {
    const file = join(app, ...path.split('\\'));
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, 'bundled');
  };
  for (const file of lists.files) await put(file === 'openfilm.exe' ? 'OpenFilm.exe' : file);
  for (const folder of lists.folders) await put(`${folder}\\deep\\file.bin`);
  assert.deepEqual(unlistedProgramFiles(app, lists), []);

  /* what a later Electron or a new bundled program would add */
  for (const added of ['new.dll', 'plugins\\one.dll', 'resources\\extra.bin', 'resources\\runtime\\python\\python.exe']) await put(added);
  assert.deepEqual(unlistedProgramFiles(app, lists).sort(), ['new.dll', 'plugins\\', 'resources\\extra.bin', 'resources\\runtime\\python\\']);
});

test('installing deletes folders whole only where they are OpenFilm\'s own, and asks for no other program', () => {
  /* the installation folder, resources and resources\runtime may hold a person's files: never `RMDir /r` on them */
  const recursive = nsh.split(/\r?\n/).filter((line) => /^\s*RMDir\s+\/r\b/.test(line)).map((line) => line.trim());
  assert.deepEqual(recursive, ['RMDir /r "$INSTDIR\\${NAME}"', 'RMDir /r $0']);
  /* the installer's is OpenFilmRemove's, on a folder of its own only, and given only its own folders or a program file */
  assert.match(fn('OpenFilmRemove'), /Call OpenFilmIsOwnFolder\s+Pop \$1\s+\$\{If\} \$1 == 1\s+RMDir \/r \$0/);
  const removed = [...nsh.matchAll(/Push (\S+)\r?\n\s*Call OpenFilmRemove\b/g)].map((m) => m[1]);
  assert.ok(removed.length > 0);
  for (const path of removed) assert.ok(['$OpenFilmStage', '$OpenFilmPrevious', '"$INSTDIR\\$0"'].includes(path), path);
  for (const name of ['OpenFilmMoveBack', 'OpenFilmRestoreOne']) assert.match(fn(name), /Push "\$INSTDIR\\\$0"\s+Call OpenFilmRemove/);
  /* a check that needs PowerShell stops the installation where a policy or a virus scanner blocks it */
  assert.doesNotMatch(nsh, /powershell|nsExec/i);
});

test('the installer asks nothing: it stops only once nothing installed has changed, and then says why', () => {
  /* one message, which only informs, and none in a silent run; electron-builder's Retry/Cancel after the old version
     was deleted is not used at all (installApplicationFiles stays out: customInstallFiles) */
  const boxes = nsh.split(/\r?\n/).filter((line) => /\bMessageBox\b/.test(line)).map((line) => line.trim());
  assert.deepEqual(boxes, ['MessageBox MB_OK|MB_ICONEXCLAMATION "$OpenFilmWords" /SD IDOK']);
  const quits = nsh.split(/\r?\n/).filter((line) => /^\s*Quit\b/.test(line));
  assert.equal(quits.length, 1);
  assert.match(fn('OpenFilmFail'), /MessageBox[\s\S]*Call OpenFilmOpenInstalled\s+SetErrorLevel 2\s+Quit/);
  /* every reason has its words in each of the app's languages */
  for (const reason of ['space', 'busy', 'unpack']) assert.equal(words.split(`$OpenFilmFailure == "${reason}"`).length - 1, 5, reason);
  assert.equal(words.split('${Else}\n        StrCpy $1').length - 1, 5, 'folder');
});

test('an update asks nothing: it keeps how the app was installed, shows its progress and opens the new version', () => {
  /* electron-builder skips its licence and folder pages on an update, not the one asking for whom to install */
  const mode = /!macro customInstallMode\r?\n([\s\S]*?)!macroend/.exec(nsh)?.[1] ?? '';
  assert.match(mode, /\$\{If\} \$\{isUpdated\}[\s\S]*StrCpy \$isForceMachineInstall "1"[\s\S]*StrCpy \$isForceCurrentInstall "1"/);
  /* nor its last page, whose Finish would wait for a click */
  const finish = /!macro customFinishPage\r?\n([\s\S]*?)!macroend/.exec(nsh)?.[1] ?? '';
  assert.match(finish, /Function OpenFilmSkipFinishAfterUpdate\s+\$\{If\} \$\{isUpdated\}\s+Call OpenFilmStartApp\s+Abort/);
  assert.match(finish, /!define MUI_PAGE_CUSTOMFUNCTION_PRE OpenFilmSkipFinishAfterUpdate[\s\S]*!insertmacro MUI_PAGE_FINISH/);
  /* the app starts the installer with its window (src/updates.mjs), so that it shows its progress */
  const updates = readFileSync(new URL('../src/updates.mjs', import.meta.url), 'utf8');
  assert.match(updates, /autoUpdater\.quitAndInstall\(\);/);
});

test('the new version is unpacked and checked beside the installed one before the installed one is touched', () => {
  const install = fn('OpenFilmInstallFiles');
  const order = ['Call OpenFilmRestore', 'Call OpenFilmUnpack', 'Call OpenFilmSwap', 'Call OpenFilmFail', '${OPENFILM_REPLACED}" w', 'Push $OpenFilmPrevious\n      Call OpenFilmRemove'];
  let at = -1;
  for (const step of order) {
    const next = install.indexOf(step, at + 1);
    assert.ok(next > at, step);
    at = next;
  }
  /* unpacked on the installation's drive, never through the system's temporary folder */
  const unpack = fn('OpenFilmUnpack');
  assert.match(unpack, /File "\/oname=\$OpenFilmStage\\app\.7z" "\$\{APP_64\}"/);
  assert.match(unpack, /SetOutPath "\$OpenFilmStage\\app"\s+Nsis7z::Extract "\$OpenFilmStage\\app\.7z"/);
  assert.doesNotMatch(nsh, /\$PLUGINSDIR\\app-|7z-out|CopyFiles \/SILENT "\$PLUGINSDIR/);
  /* room for it checked first, then its files against the package's own count, then what it cannot start without */
  assert.ok(unpack.indexOf('Call OpenFilmFreeKilobytes') < unpack.indexOf('File "/oname='));
  assert.ok(unpack.indexOf('${GetSize}') > unpack.indexOf('Nsis7z::Extract'));
  assert.ok(unpack.indexOf('!insertmacro OpenFilmNeededFiles OpenFilmFindMissing') > unpack.indexOf('${GetSize}'));
  /* the swap puts back what moved when a rename fails */
  const swap = fn('OpenFilmSwap');
  assert.ok(swap.indexOf('OpenFilmSetAsideEntry') < swap.indexOf('OpenFilmMoveInEntry'));
  assert.match(swap, /OpenFilmMoveBackEntry[\s\S]*Call OpenFilmRestore/);
  /* and an installation that stops on an error after it began puts it back too */
  assert.match(fn('.onInstFailed'), /Call OpenFilmRestore/);
});

test('the installer checks what OpenFilm cannot start without in the package it unpacked', () => {
  const needed = namedIn(nsh, 'OpenFilmNeededFiles', 'OpenFilm.exe');
  assert.deepEqual(needed, ['openfilm.exe', 'resources\\app.asar', 'resources\\app.asar.unpacked\\node_modules\\openfilm\\package.json', 'resources\\runtime\\node\\node.exe']);
  /* the `openfilm` package is left out of the archive, beside it (asarUnpack, scripts/release.mjs) */
  assert.ok(NODE_ENTRIES.packages.includes('openfilm'));
  /* where the app looks for its own Node */
  assert.equal(ownNode('resources', 'win32').split(/[\\/]/).join('\\').toLowerCase(), needed[3]);
  /* each is among the program files an update and an uninstall remove */
  const { files, folders } = programFiles(nsh, 'OpenFilm.exe');
  for (const file of needed) assert.ok(files.includes(file) || folders.some((folder) => file.startsWith(`${folder}\\`)), file);
  assert.match(nsh, /!macro OpenFilmFindMissing NAME[\s\S]*?\$\{FileExists\} "\$OpenFilmStage\\app\\\$\{NAME\}"/);
});

test('a package records how many files it has, which the installer counts the same way', async (t) => {
  assert.match(nsh, new RegExp(`!define OPENFILM_PACKAGE_RECORD "${PACKAGE_RECORD.replace(/\\/g, '\\\\').replace('.', '\\.')}"`));
  assert.ok(programFiles(nsh, 'OpenFilm.exe').files.includes(PACKAGE_RECORD));
  /* what electron-builder adds after the count, left out on both sides */
  const subtracted = [...fn('OpenFilmUnpack').matchAll(/FileExists\} "\$OpenFilmStage\\app\\([^"]+)"\r?\n\s*IntOp \$3 \$3 - 1/g)].map((m) => m[1]);
  assert.deepEqual(subtracted, ADDED_AFTER_PACK);

  const app = await mkdtemp(join(tmpdir(), 'of-package-record-'));
  t.after(() => rm(app, { recursive: true, force: true }));
  const put = async (/** @type {string} */ path) => {
    const file = join(app, ...path.split('\\'));
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, 'bundled');
  };
  for (const file of ['OpenFilm.exe', 'locales\\en-US.pak', 'resources\\app.asar', 'resources\\runtime\\node\\node.exe']) await put(file);
  /* four files and the record itself */
  assert.equal(writePackageRecord(app), 5);
  assert.equal(await readFile(join(app, ...PACKAGE_RECORD.split('\\')), 'utf8'), '5\r\n');
  /* written again, the record counts itself once; what electron-builder adds later is not counted */
  for (const file of ADDED_AFTER_PACK) await put(file);
  assert.equal(countPackageFiles(app), 5);
});

test('electron-builder runs OpenFilm\'s installation in place of its own (patches/app-builder-lib)', () => {
  const require = createRequire(require_resolve_builder());
  const section = readFileSync(require.resolve('app-builder-lib/templates/nsis/installSection.nsh'), 'utf8');
  assert.match(section, /!ifmacrodef customInstallFiles\r?\n\s*!insertmacro customInstallFiles\r?\n!else\r?\n!insertmacro uninstallOldVersion SHELL_CONTEXT[\s\S]*!insertmacro installApplicationFiles\r?\n!endif/);
  assert.match(nsh, /!macro customInstallFiles\r?\n\s*Call OpenFilmInstallFiles/);
  /* makensis on Windows finds no file by a path with forward slashes (CI, 2026-12-05); on macOS it reads either */
  const includes = [...nsh.matchAll(/^\s*!include\b.*$/gm)].map((m) => m[0]);
  assert.ok(includes.length > 0);
  for (const line of includes) assert.doesNotMatch(line, /"[^"]*\/[^"]*"/, line);
  /* the patch is for the electron-builder the app builds with */
  const desktop = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const root = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'));
  assert.equal(root.pnpm.patchedDependencies[`app-builder-lib@${desktop.devDependencies?.['electron-builder'] ?? desktop.dependencies['electron-builder']}`],
    `patches/app-builder-lib@${desktop.devDependencies?.['electron-builder'] ?? desktop.dependencies['electron-builder']}.patch`);
});

/** where electron-builder resolves its own app-builder-lib from */
function require_resolve_builder() {
  return createRequire(new URL('../package.json', import.meta.url)).resolve('electron-builder/package.json');
}
