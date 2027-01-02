// @ts-check
/**
 * Where OpenFilm keeps the person's work on this computer: the projects library (one folder per project, the folders
 * Studio's Projects list shows) and the exports folder. The library has a default and may be moved in Studio's
 * Settings → General: Studio's `prefs.json` (`projectsFolder`), read by Studio and by the `openfilm` command alike, so
 * a project fetched from the command line lands where Studio's go. A Studio with a home of its own (OPENFILM_HOME, as
 * `pnpm dev` and the desktop app's dev and preview builds have) shares the person's library when OPENFILM_SHARED_HOME
 * names the home that keeps it (~/.openfilm). OPENFILM_LIBRARY sets the default (a build, or a Studio kept apart);
 * what the person chose comes first. Exports go to the folder picked when exporting (the export dialog keeps the last
 * one), else to the exports default.
 *
 * Reads no Studio module, so the command can use it.
 */
import { execFileSync } from 'node:child_process';
import { accessSync, constants, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statfsSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep, win32 } from 'node:path';
import { isProjectFolder } from './project-folder.mjs';
import { readObjectStoreSync, readStoreSync } from './store-file.mjs';

/** Studio's own home (its settings and keys, not the person's work): OPENFILM_HOME, else ~/.openfilm. */
export const studioHomeDir = () => process.env.OPENFILM_HOME || join(homedir(), '.openfilm');

/**
 * The Studio home whose prefs.json holds what every OpenFilm on this computer shares (where the library is, the skills
 * turned off): OPENFILM_SHARED_HOME, else Studio's own.
 */
export const sharedHome = () => process.env.OPENFILM_SHARED_HOME || studioHomeDir();

/** One value of the shared prefs.json (`home`: the home that holds it), or undefined. @param {string} key */
export function sharedPref(key, home = sharedHome()) {
  try {
    const raw = JSON.parse(readStoreSync(join(home, 'prefs.json')) ?? '{}');
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw[key] : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Keep one value in the shared prefs.json. The file is shared with every OpenFilm on this computer, older or newer:
 * what this one does not know of it is written back as it was. @param {string} key @param {unknown} value
 */
export function setSharedPref(key, value, home = sharedHome()) {
  setSharedPrefs({ [key]: value }, home);
}

/**
 * Build nested changes from the same successful read that will be written back.
 * @typedef {Record<string, unknown>} SharedPrefs
 * @param {SharedPrefs | ((current: SharedPrefs) => SharedPrefs)} patch
 */
export function setSharedPrefs(patch, home = sharedHome()) {
  const at = join(home, 'prefs.json');
  const kept = readObjectStoreSync(at);
  const changes = typeof patch === 'function' ? patch(kept) : patch;
  mkdirSync(home, { recursive: true });
  writeFileSync(`${at}.${process.pid}.tmp`, `${JSON.stringify({ ...kept, ...changes }, null, 2)}\n`);
  renameSync(`${at}.${process.pid}.tmp`, at);
}

/**
 * A registry export's (`reg export`) text values by name, in its first key (not its subkeys): a REG_SZ value
 * ("D:\\Videos") as it is, a REG_EXPAND_SZ one (hex(2): its UTF-16 bytes) as written (`%USERPROFILE%` not expanded).
 * @param {string} text
 */
export function parseRegExport(text) {
  /** @type {Record<string, string>} */
  const values = {};
  let keys = 0;
  for (const line of String(text ?? '').replace(/^\uFEFF/, '').replace(/\\\r?\n\s*/g, '').split(/\r?\n/)) {
    if (line.startsWith('[') && ++keys > 1) break;
    const m = /^"((?:[^"\\]|\\.)*)"=(?:"((?:[^"\\]|\\.)*)"|hex\(2\):([0-9a-f,]*))\s*$/i.exec(line);
    if (!m) continue;
    const unescape = (/** @type {string} */ t) => t.replace(/\\(.)/g, '$1');
    values[unescape(m[1])] = m[2] !== undefined ? unescape(m[2])
      : Buffer.from(m[3].split(',').filter(Boolean).map((b) => parseInt(b, 16))).toString('utf16le').replace(/\0+$/, '');
  }
  return values;
}

/**
 * A registry key's text values (Windows), or null when it cannot be read. Exported to a file, which reg writes in
 * UTF-16 whatever the console's code page (GBK on a Chinese Windows, where `reg query` garbles a folder named in
 * Chinese), and without changing that code page in the person's own terminal. @param {string} key
 */
export function regValues(key) {
  let dir;
  try {
    dir = mkdtempSync(join(tmpdir(), 'openfilm-reg-'));
    const file = join(dir, 'key.reg');
    execFileSync(win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe'), ['export', key, file, '/y'], { stdio: 'ignore', timeout: 10_000, windowsHide: true });
    return parseRegExport(readFileSync(file, 'utf16le'));
  } catch {
    return null;
  } finally {
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
}

const SHELL_FOLDERS = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer';
/** @type {Map<string, Record<string, string> | null>} */
const shellFolders = new Map();
/** Explorer's `User Shell Folders` or `Shell Folders`, read once. @param {string} key */
const readShellFolders = (key) => {
  if (!shellFolders.has(key)) shellFolders.set(key, regValues(`${SHELL_FOLDERS}\\${key}`));
  return shellFolders.get(key) ?? null;
};

/**
 * One of the person's folders Windows lets them move (its Properties › Location: Videos onto another disk; OneDrive's
 * backup moves the Desktop into OneDrive), where Windows keeps it: Explorer's `User Shell Folders` (its `%USERPROFILE%`
 * and other variables expanded), else its `Shell Folders`, else the folder of that name in the home folder.
 * `read` and `env` are for tests.
 * @param {'My Video' | 'Desktop'} name
 * @param {{ read?: (key: string) => Record<string, string> | null, env?: NodeJS.ProcessEnv, home?: string }} [o]
 */
export function windowsFolder(name, { read = readShellFolders, env = process.env, home = homedir() } = {}) {
  const vars = new Map(Object.entries(env).map(([k, v]) => [k.toLowerCase(), v]));
  for (const key of ['User Shell Folders', 'Shell Folders']) {
    const raw = Object.entries(read(key) ?? {}).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1];
    const path = raw?.replace(/%([^%]+)%/g, (all, v) => vars.get(v.toLowerCase()) ?? all);
    /* a disk's folder (D:\Videos, F:\) or a network one (\\server\share\Videos), every variable known */
    if (path && /^(?:[a-z]:[\\/]|[\\/]{2}[^\\/])/i.test(path) && !path.includes('%')) return win32.normalize(path);
  }
  return win32.join(home, name === 'My Video' ? 'Videos' : 'Desktop');
}

/** Whether an OpenFilm folder holds the person's work: something in its Projects, Saved or Skills. @param {string} folder */
const holdsWork = (folder) => ['Projects', 'Saved', 'Skills'].some((name) => {
  try { return readdirSync(join(folder, name)).some((entry) => !entry.startsWith('.')); } catch { return false; }
});

/** The shared prefs' key keeping, on Windows, the videos folder OpenFilm's folder was put in (videosFolder). */
const VIDEOS_KEPT = 'videosFolder';

/**
 * The person's videos folder, where OpenFilm keeps its folder: ~/Movies on macOS; on Windows the Videos folder where
 * Windows keeps it (windowsFolder). OpenFilm 0.5.1 and before took %USERPROFILE%\Videos whatever Windows said: work
 * already in an OpenFilm folder there stays found there, until the person moves it in Settings. ~/Videos elsewhere.
 *
 * On Windows the folder is decided once and kept (the shared prefs.json, which every OpenFilm on the computer reads:
 * Studio, the `openfilm` command the agents run), never again from whether %USERPROFILE%\Videos\OpenFilm holds
 * anything at the moment. 0.5.2 asked that every time, so with Videos moved (D:\) OpenFilm's folder went back and forth
 * as the last project there was deleted and one put back: new projects, Saved and Skills landed on one disk, then on
 * the other (a person, 2026-12-02: their project's files were gone after closing and opening the app).
 * `kept` and `keep` read and write that choice (for tests).
 * @param {{ platform?: string, home?: string, windows?: () => string, kept?: () => unknown, keep?: (folder: string) => void }} [o]
 */
export function videosFolder({ platform = process.platform, home = homedir(), windows = () => windowsFolder('My Video'),
  kept = () => sharedPref(VIDEOS_KEPT), keep = (folder) => setSharedPref(VIDEOS_KEPT, folder) } = {}) {
  if (platform === 'darwin') return join(home, 'Movies');
  if (platform !== 'win32') return join(home, 'Videos');
  const was = kept();
  if (typeof was === 'string' && win32.isAbsolute(was)) return was;
  const earlier = join(home, 'Videos');
  const folder = holdsWork(join(earlier, 'OpenFilm')) ? earlier : windows();
  try { keep(folder); } catch { /* not kept (a home that cannot be written): decided again next time */ }
  return folder;
}

/** Where new projects go unless the person chose: OPENFILM_LIBRARY, else OpenFilm/Projects in the videos folder (~/Movies on macOS). */
export const libraryDefault = () => process.env.OPENFILM_LIBRARY || join(videosFolder(), 'OpenFilm', 'Projects');

/**
 * Where exports go unless a folder is picked when exporting: OPENFILM_EXPORTS, else `exports` in OPENFILM_HOME when
 * that is set (a Studio kept apart, for work on OpenFilm itself, leaves nothing in the person's own folder), else the
 * Desktop (on Windows where Windows keeps it, as the desktop app's own `app.getPath('desktop')`).
 */
export const exportsDefault = () => process.env.OPENFILM_EXPORTS
  || (process.env.OPENFILM_HOME ? join(process.env.OPENFILM_HOME, 'exports') : '')
  || (process.platform === 'win32' ? windowsFolder('Desktop') : join(homedir(), 'Desktop'));

const savedDefault = () => join(dirname(libraryDefault()), 'Saved');

/**
 * Where Saved goes with the projects folder chosen: beside it in OpenFilm's own layout (a folder named Projects:
 * E:\OpenFilm\Projects keeps it in E:\OpenFilm\Saved, as the default does), inside any other folder (D:\Films keeps it
 * in D:\Films\Saved: nothing is made in a folder above the one the person chose).
 */
export function savedTarget(projects = chosenFolder('projectsFolder')) {
  if (process.env.OPENFILM_SAVED) return process.env.OPENFILM_SAVED;
  /* a place the person chose for it (Settings → Storage): kept there whatever the projects folder does */
  const own = savedOwn();
  return own ?? savedBeside(projects);
}

/** The library's own place, when the person chose one for it (prefs `savedOwn`), or null: it goes with the projects. */
export const savedOwn = () => (sharedPref('savedOwn') === true ? chosenFolder('savedFolder') : null);

/**
 * Where Saved goes with the projects folder, a place of its own not chosen.
 * @param {string | null} projects
 */
export function savedBeside(projects = chosenFolder('projectsFolder')) {
  if (process.env.OPENFILM_SAVED) return process.env.OPENFILM_SAVED;
  if (!projects || !relative(libraryDefault(), projects)) return savedDefault();
  return basename(projects).toLowerCase() === 'projects' ? join(dirname(projects), 'Saved') : join(projects, 'Saved');
}

/** The active library stays readable at its original location until the move finishes. */
export const savedRoot = () => process.env.OPENFILM_SAVED || chosenFolder('savedFolder') || savedDefault();

/**
 * What of the person's Assets OpenFilm keeps in folders of its own, beside their files in the library's folder: their
 * subjects, their brands, their mood boards, and the materials that came from the Community. `before`: where in the
 * shared home each was kept until 0.6.0 (studio/server assets-move.mjs brings it over; the materials in the library's cache).
 */
export const ASSET_FOLDERS = Object.freeze({
  subjects: { name: 'OpenFilm Subjects', before: 'canvas-characters' },
  brands: { name: 'OpenFilm Brands', before: 'brands' },
  boards: { name: 'OpenFilm Boards', before: 'library-boards' },
  materials: { name: 'OpenFilm Materials', before: null },
});
const OWN_NAMES = new Set(Object.values(ASSET_FOLDERS).map(({ name }) => name.toLowerCase()));
/** Whether a place in the library (from its top, `/` between folders) is one of those folders or in one: no file of the person's to list. @param {string} rel */
export const inAssetFolder = (rel) => OWN_NAMES.has(rel.split('/', 1)[0].toLowerCase());

/**
 * The library's folder when those can be kept in it, or null: it is on a disk that is not there, or this is a Studio
 * kept apart (a home of its own, nothing said of where its library is), which leaves nothing in the person's folders.
 * @param {string} [home] the shared home
 */
export function assetsRoot(home = sharedHome()) {
  if (process.env.OPENFILM_SAVED) return process.env.OPENFILM_SAVED;
  const chosen = chosenFolder('savedFolder', home);
  if (chosen) return existsSync(chosen) ? chosen : null;
  return process.env.OPENFILM_LIBRARY || !relative(join(homedir(), '.openfilm'), home) ? savedDefault() : null;
}

/**
 * Where a kind of the person's Assets is kept now: its folder in the library, but where it was before while it has not
 * been brought over, and while the library's disk is not there.
 * @param {'subjects' | 'brands' | 'boards'} kind @param {string} [home] the shared home
 */
export function assetFolder(kind, home = sharedHome()) {
  const { name, before } = ASSET_FOLDERS[kind];
  const was = join(home, before);
  const root = assetsRoot(home);
  if (!root) return was;
  const at = join(root, name);
  return !existsSync(at) && existsSync(was) ? was : at;
}

/** A folder the person chose, as kept in prefs.json (`home`: the home that holds it): an absolute path, or null (none chosen, or not one). */
export function chosenFolder(/** @type {'projectsFolder' | 'savedFolder'} */ key, home = sharedHome()) {
  const value = sharedPref(key, home);
  return typeof value === 'string' && isAbsolute(value) ? resolve(value) : null;
}

/**
 * Keep a folder the person chose (null: back to the default) in the shared prefs.json.
 * @param {'projectsFolder'} key @param {string | null} value
 */
export function chooseFolder(key, value) {
  setSharedPref(key, value);
}

export const libraryRoot = () => chosenFolder('projectsFolder') ?? libraryDefault();

/**
 * The projects in a library, by full path: its folders that are projects (src/project-folder.mjs: Studio's `.openfilm/id`,
 * or a film.html), not hidden ones. Nothing deeper: a project is a folder of the library.
 */
export function libraryProjects(root = libraryRoot(), saved = savedRoot()) {
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
      .map((d) => join(root, d.name))
      .filter((folder) => relative(folder, saved) !== '' && isProjectFolder(folder));
  } catch {
    return [];
  }
}

/** Where exports go when no folder is picked. */
export const exportsRoot = () => exportsDefault();

/** The free space, in bytes, on the disk a folder is on (the folder, or the nearest one above it that is there), or null. */
export function freeSpace(/** @type {string} */ folder) {
  let at = resolve(folder);
  while (!existsSync(at) && dirname(at) !== at) at = dirname(at);
  try {
    const s = statfsSync(at);
    return s.bavail * s.bsize;
  } catch {
    return null;
  }
}

/**
 * The projects folder and its disk space, and the current and intended locations of the personal asset library: where it
 * is, where it should be (`target`), whether it goes with the projects folder or has a place the person chose
 * (`chosen`), where it goes back to (`default`), its disk's free space, and `fixed` when OPENFILM_SAVED sets it.
 */
export function locations() {
  const one = (/** @type {string} */ path, /** @type {string} */ fallback, /** @type {boolean} */ chosen) => ({ path, default: fallback, chosen, free: freeSpace(path), count: libraryProjects(path).length });
  return {
    projects: one(libraryRoot(), libraryDefault(), chosenFolder('projectsFolder') !== null),
    saved: { path: savedRoot(), target: savedTarget(), followsProjects: !process.env.OPENFILM_SAVED && !savedOwn(), chosen: Boolean(savedOwn()),
      default: savedBeside(), free: freeSpace(savedRoot()), fixed: Boolean(process.env.OPENFILM_SAVED) },
  };
}

/** Resolve junctions and links even when the last few components have yet to be created. @param {string} path @returns {string} */
function diskPath(path) {
  const parent = dirname(path);
  try { return realpathSync.native(path); }
  catch { return parent === path ? path : join(diskPath(parent), relative(parent, path)); }
}

/**
 * Refuses a folder inside the installation OPENFILM_INSTALL_DIR names: the Mac app, which an update replaces whole.
 * The Windows app names none: its installer and uninstaller remove the program's own files only.
 */
export function requireOutsideInstallation(/** @type {string} */ path) {
  const installed = process.env.OPENFILM_INSTALL_DIR;
  if (!installed) return;
  const inside = (/** @type {string} */ root, /** @type {string} */ folder) => {
    const back = relative(root, folder);
    return !isAbsolute(back) && back.split(sep)[0] !== '..';
  };
  if (inside(installed, path) || inside(diskPath(resolve(installed)), diskPath(resolve(path)))) {
    throw new Error(`Choose a folder outside the OpenFilm installation directory (${installed}). An update can replace that directory.`);
  }
}

/**
 * A folder offered for new projects, as it will be kept: absolute, not a disk's root, not inside Studio's own
 * home; made if it is not there yet. Throws a sentence the person can read.
 * @param {unknown} value @returns {string}
 */
export function usableFolder(value) {
  if (typeof value !== 'string' || !isAbsolute(value)) throw new Error('Choose a folder by its full path.');
  const path = resolve(value);
  if (dirname(path) === path) throw new Error('Choose a folder on that disk, not the disk itself.');
  requireOutsideInstallation(path);
  for (const home of new Set([resolve(studioHomeDir()), resolve(sharedHome())])) {
    if (path === home || path.startsWith(home + sep)) throw new Error('OpenFilm keeps its own settings there: choose another folder.');
  }
  try {
    mkdirSync(path, { recursive: true });
    accessSync(path, constants.W_OK);
  } catch {
    throw new Error('That folder cannot be written to: choose another one.');
  }
  return path;
}
