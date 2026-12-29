/**
 * The Windows uninstaller removes OpenFilm's program files by name (build/installer.nsh) and leaves everything else in
 * the installation folder where it is. A program file the lists miss would stay behind after every update and
 * uninstall, so the release reads the lists here and compares them with the app it packaged.
 */
import { copyFileSync, lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { windowsHeadlessShell } from '../../../packages/openfilm/src/windows-headless-shell.mjs';

/**
 * Where a package says how many files it has, for the installer to check what it unpacked against before it touches
 * the version installed (build/installer.nsh OPENFILM_PACKAGE_RECORD).
 */
export const PACKAGE_RECORD = 'resources\\package-files.txt';
/** What electron-builder adds to the package after it is packed: neither the record nor the installer counts them. */
export const ADDED_AFTER_PACK = ['resources\\elevate.exe', 'resources\\app-update.yml'];

/**
 * electron-builder already omits .d.ts. Omit the other declaration formats and
 * source maps of third-party packages too. Each unpacked file costs a separate
 * extraction and verification during Windows installation. Keep OpenFilm's own
 * package intact, including the declarations shipped with its plugins.
 */
export const WINDOWS_DEPENDENCY_EXCLUDE = '!node_modules/!(openfilm)/**/*.{d.mts,d.cts,d.ts.map,d.cts.map,d.mts.map,js.map,mjs.map,cjs.map}';

/** The programs that draw exports on a graphics chip of a Windows computer: no other system's package carries their 7 MB. */
export const WINDOWS_ONLY_EXCLUDE = '!node_modules/openfilm/src/native-{compose/**,grade/*.exe}';

/** These programs run outside app.asar. Check the same paths in win-unpacked and the installer's inner archive. */
export const WINDOWS_PROGRAMS = ['preview', 'grade', 'compose'].map(kind => {
  const program = `native-${kind}/openfilm-${kind}.exe`;
  return { program, resource: `app.asar.unpacked/node_modules/openfilm/src/${program}` };
});

/** The Windows build edits the main executable only. Each helper must match the repository byte for byte.
 * @param {string} resources */
export function verifyWindowsPrograms(resources) {
  for (const { program, resource } of WINDOWS_PROGRAMS) {
    const file = join(resources, resource);
    const entry = lstatSync(file, { throwIfNoEntry: false });
    const expected = readFileSync(new URL(`../../../packages/openfilm/src/${program}`, import.meta.url));
    if (!entry?.isFile() || !entry.size || entry.size !== expected.length || !readFileSync(file).equals(expected)) {
      throw new Error(`Missing or changed Windows program: ${file}`);
    }
  }
}

/**
 * The methods the installer's 7-Zip plugin unpacks. electron-builder's NSIS brings Nsis7z 19.00, made from 7-Zip 19.00,
 * and a file packed with a later method (ARM64, from 7-Zip 23) is left out without an error. electron-builder packs
 * with its own 7-Zip, 24.09, which picks the ARM64 filter for any ARM program it finds: pi-tui's three ARM prebuilds
 * never reached a Windows computer from 0.5.3's installer, and 0.5.4's, which counts what it unpacked, stopped every
 * installation ("15422/15425", 2026-12-07).
 */
export const INSTALLER_7Z_METHODS = ['Copy', 'Delta', 'BCJ', 'BCJ2', 'PPC', 'IA64', 'ARM', 'ARMT', 'SPARC', 'LZMA', 'LZMA2', 'PPMD', 'BZip2', 'Deflate', 'Deflate64'];

/**
 * The filter every file of the Windows package is packed with (ELECTRON_BUILDER_7Z_FILTER, scripts/release.mjs), in
 * place of one 7-Zip picks file by file: BCJ2, the one it picks for Windows programs. The package grows by 0.09%
 * (0.5.4's: 393.07 → 393.41 MB).
 */
export const PACKAGE_FILTER = 'BCJ2';

/**
 * The files of a 7z package the installer could not unpack (INSTALLER_7Z_METHODS), from 7-Zip's technical listing of
 * it (`7za l -slt`).
 * @param {string} listing @returns {{ path: string, method: string }[]}
 */
export function undecodableFiles(listing) {
  const entries = listing.split(/\r?\n-{10}\r?\n/)[1];
  if (entries === undefined) throw new Error('not a technical listing of 7-Zip (l -slt)');
  /** @type {{ path: string, method: string }[]} */
  const found = [];
  for (const entry of entries.split(/\r?\n\r?\n/)) {
    const path = /^Path = (.*)$/m.exec(entry)?.[1];
    const method = /^Method = (.*)$/m.exec(entry)?.[1].trim() ?? '';
    if (path === undefined || !method) continue;
    if (method.split(/\s+/).some((step) => !INSTALLER_7Z_METHODS.includes(step.split(':')[0]))) found.push({ path, method });
  }
  return found;
}

/**
 * The paths a list macro of installer.nsh names (`!macro <name> DO`, a line `!insertmacro ${DO} "<path>"` each), as
 * paths in the installation folder (backslashes, lower case: Windows names do not tell case apart). `exe`: the
 * program's own file, which the script names by a definition.
 * @param {string} nsh @param {string} macro @param {string} [exe] @returns {string[]}
 */
export function namedIn(nsh, macro, exe = '') {
  const body = new RegExp(`^[ \\t]*!macro ${macro} DO\\r?\\n([\\s\\S]*?)^[ \\t]*!macroend`, 'm').exec(nsh)?.[1];
  if (body === undefined) throw new Error(`installer.nsh has no ${macro} macro`);
  return [...body.matchAll(/^[ \t]*!insertmacro \$\{DO\} "([^"]+)"/gm)]
    .map((line) => line[1].replace('${APP_EXECUTABLE_FILENAME}', exe).toLowerCase());
}

/**
 * The files and folders installer.nsh names as OpenFilm's program files, which its uninstaller removes.
 * @param {string} nsh @param {string} exe @returns {{ files: string[], folders: string[] }}
 */
export function programFiles(nsh, exe) {
  return { files: namedIn(nsh, 'OpenFilmProgramFiles', exe), folders: namedIn(nsh, 'OpenFilmProgramFolders', exe) };
}

/**
 * What a packaged app (`dir`, electron-builder's win-unpacked) has that the lists do not cover: files not named, and
 * folders that are neither named nor on the way to something named.
 * @param {string} dir @param {{ files: string[], folders: string[] }} lists @returns {string[]}
 */
export function unlistedProgramFiles(dir, { files, folders }) {
  const leadsToListed = (/** @type {string} */ path) => [...files, ...folders].some((name) => name.startsWith(`${path}\\`));
  /** @type {string[]} */
  const unlisted = [];
  const walk = (/** @type {string} */ at, /** @type {string} */ prefix) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const path = `${prefix}${entry.name}`;
      const key = path.toLowerCase();
      if (!entry.isDirectory()) {
        if (!files.includes(key)) unlisted.push(path);
      } else if (!folders.includes(key)) {
        if (leadsToListed(key)) walk(join(at, entry.name), `${path}\\`);
        else unlisted.push(`${path}\\`);
      }
    }
  };
  walk(dir, '');
  return unlisted;
}

/**
 * The files of a packaged app (`dir`) the installer counts once it has unpacked them: all but those electron-builder
 * adds later (ADDED_AFTER_PACK), the record included.
 * @param {string} dir @returns {number}
 */
export function countPackageFiles(dir) {
  const skipped = [...ADDED_AFTER_PACK, PACKAGE_RECORD];
  let count = 0;
  const walk = (/** @type {string} */ at, /** @type {string} */ prefix) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const path = `${prefix}${entry.name}`;
      if (entry.isDirectory()) walk(join(at, entry.name), `${path}\\`);
      else if (!skipped.includes(path.toLowerCase())) count++;
    }
  };
  walk(dir, '');
  return count + 1;
}

/**
 * Writes the package's record (PACKAGE_RECORD): the count of its files, one line, as the installer reads it.
 * @param {string} dir electron-builder's win-unpacked @param {number} [count] @returns {number} the count written
 */
export function writePackageRecord(dir, count = countPackageFiles(dir)) {
  writeFileSync(join(dir, ...PACKAGE_RECORD.split('\\')), `${count}\r\n`);
  return count;
}

/**
 * Puts Electron's shader compiler beside the headless browser of a packaged app (`dir`, electron-builder's
 * win-unpacked), which Playwright's download lacks: with it an export runs the models that cut people out on the
 * graphics chip, as the app's own window does (packages/openfilm/src/browser.mjs dawnSwitches).
 * @param {string} dir @param {string} [playwright] The copy whose CLI installed the browser.
 */
export function addShaderCompiler(dir, playwright) {
  const browsers = join(dir, 'resources', 'runtime', 'ms-playwright');
  const shell = windowsHeadlessShell(browsers, playwright);
  if (!shell) throw new Error(`no headless browser in ${browsers}`);
  copyFileSync(join(dir, 'dxcompiler.dll'), join(shell, 'dxcompiler.dll'));
}
