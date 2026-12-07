/**
 * The Windows uninstaller removes OpenFilm's program files by name (build/installer.nsh) and leaves everything else in
 * the installation folder where it is. A program file the lists miss would stay behind after every update and
 * uninstall, so the release reads the lists here and compares them with the app it packaged.
 */
import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Where a package says how many files it has, for the installer to check what it unpacked against before it touches
 * the version installed (build/installer.nsh OPENFILM_PACKAGE_RECORD).
 */
export const PACKAGE_RECORD = 'resources\\package-files.txt';
/** What electron-builder adds to the package after it is packed: neither the record nor the installer counts them. */
export const ADDED_AFTER_PACK = ['resources\\elevate.exe', 'resources\\app-update.yml'];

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
