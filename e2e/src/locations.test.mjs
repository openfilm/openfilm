import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  exportsRoot, libraryDefault, libraryProjects, libraryRoot, locations, parseRegExport, regValues, savedTarget, usableFolder,
  videosFolder, windowsFolder,
} from '../../packages/openfilm/src/locations.mjs';

const KEYS = ['OPENFILM_HOME', 'OPENFILM_LIBRARY', 'OPENFILM_EXPORTS', 'OPENFILM_SHARED_HOME', 'OPENFILM_SAVED', 'OPENFILM_INSTALL_DIR'];
let saved;
let home;
beforeEach(() => {
  saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  home = mkdtempSync(join(tmpdir(), 'of-locations-'));
  process.env.OPENFILM_HOME = home;
  delete process.env.OPENFILM_LIBRARY;
  delete process.env.OPENFILM_EXPORTS;
  delete process.env.OPENFILM_SHARED_HOME;
  delete process.env.OPENFILM_SAVED;
  delete process.env.OPENFILM_INSTALL_DIR;
});
afterEach(() => {
  for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
});
const prefs = (value) => writeFileSync(join(home, 'prefs.json'), JSON.stringify(value));

test('new projects go to the folder chosen, before any default', () => {
  process.env.OPENFILM_LIBRARY = join(home, 'lib');
  assert.equal(libraryRoot(), join(home, 'lib'), 'the default: what the build set');
  const projects = join(tmpdir(), 'D', 'OpenFilm', 'Projects');
  prefs({ proxies: { on: true }, projectsFolder: projects });
  assert.equal(libraryRoot(), projects);
  assert.equal(libraryDefault(), join(home, 'lib'), 'the default stays what it was');
  /* a value that is not a full path is no choice */
  prefs({ projectsFolder: 'relative/folder' });
  assert.equal(libraryRoot(), join(home, 'lib'));
});

test('exports go to the default: no folder kept in prefs.json moves them (the export dialog picks one)', () => {
  process.env.OPENFILM_EXPORTS = join(home, 'out');
  prefs({ exportsFolder: join(tmpdir(), 'D', 'OpenFilm', 'Exports') });
  assert.equal(exportsRoot(), join(home, 'out'));
});

test('without a choice or a build\'s own: a Studio kept apart exports into its home; the person\'s own to the Desktop', () => {
  assert.equal(exportsRoot(), join(home, 'exports'));
  assert.match(libraryRoot(), /OpenFilm[\\/]Projects$/);
});

test('each folder for Settings: where it is, its default, whether chosen, and free space on its disk', () => {
  const projects = join(home, 'work', 'Projects');
  prefs({ projectsFolder: projects });
  const now = locations();
  assert.equal(now.projects.path, projects);
  assert.equal(now.projects.chosen, true);
  assert.notEqual(now.projects.default, projects);
  assert.ok(now.projects.free > 0, 'measured on the disk above a folder not made yet');
  assert.equal(now.saved.target, join(home, 'work', 'Saved'), 'beside the Projects folder, as in the default layout');
  assert.notEqual(now.saved.path, now.saved.target, 'the existing library stays readable until it moves');
});

test('Saved goes beside a folder named Projects, as by default, and inside a folder of any other name (#538)', () => {
  process.env.OPENFILM_LIBRARY = join(home, 'Videos', 'OpenFilm', 'Projects');
  const disk = join(home, 'E');
  assert.equal(savedTarget(join(disk, 'OpenFilm', 'Projects')), join(disk, 'OpenFilm', 'Saved'), "the report's: E:\\OpenFilm\\Projects keeps it in E:\\OpenFilm\\Saved");
  assert.equal(savedTarget(join(disk, 'OpenFilm', 'projects')), join(disk, 'OpenFilm', 'Saved'), 'whatever the case of its name');
  assert.equal(savedTarget(join(disk, 'Films')), join(disk, 'Films', 'Saved'), 'nothing made in a folder above the one chosen');
  assert.equal(savedTarget(null), join(home, 'Videos', 'OpenFilm', 'Saved'), 'no choice: beside the default');
  assert.equal(savedTarget(process.env.OPENFILM_LIBRARY), join(home, 'Videos', 'OpenFilm', 'Saved'), 'the default chosen: the same');
  process.env.OPENFILM_SAVED = join(home, 'Mine');
  assert.equal(savedTarget(join(disk, 'OpenFilm', 'Projects')), join(home, 'Mine'), 'a Saved the build names stays');
});

/* what `reg export` writes for Explorer's folders: a REG_EXPAND_SZ value as its UTF-16 bytes, wrapped as reg wraps them */
const hex2 = (name, value) => {
  const bytes = [...Buffer.from(`${value}\0`, 'utf16le')].map((b) => b.toString(16).padStart(2, '0'));
  const lines = [];
  for (let i = 0; i < bytes.length; i += 25) lines.push(bytes.slice(i, i + 25).join(','));
  return `"${name}"=hex(2):${lines.join(',\\\r\n  ')}`;
};
const PROFILE = ['C:', 'Users', 'someone'].join('\\');
const env = { USERPROFILE: PROFILE };
const EXPORTED = `\uFEFFWindows Registry Editor Version 5.00\r
\r
[HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders]\r
${hex2('AppData', '%USERPROFILE%\\AppData\\Roaming')}\r
${hex2('Desktop', '%USERPROFILE%\\OneDrive\\Desktop')}\r
${hex2('My Video', 'F:\\')}\r
"Quoted \\"name\\""="D:\\\\Some \\"thing\\""\r
"Count"=dword:00000001\r
\r
[HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders\\Sub]\r
${hex2('My Video', 'Z:\\not this')}\r
\r
`;

test("on Windows the Videos folder is where Windows keeps it: a folder moved to another disk is found (#538)", () => {
  const values = parseRegExport(EXPORTED);
  assert.equal(values['My Video'], 'F:\\', 'from its key, not a subkey');
  assert.equal(values.AppData, '%USERPROFILE%\\AppData\\Roaming', 'a value wrapped over lines, as written');
  assert.equal(values['Quoted "name"'], 'D:\\Some "thing"', 'a REG_SZ value, unescaped');
  assert.equal(values.Count, undefined, 'only text values');
  const read = (key) => (key === 'User Shell Folders' ? values : null);
  assert.equal(windowsFolder('My Video', { read, env, home: PROFILE }), 'F:\\', 'moved to the top of a disk, as in the report');
  assert.equal(windowsFolder('Desktop', { read, env, home: PROFILE }), `${PROFILE}\\OneDrive\\Desktop`, "OneDrive's backup moves the Desktop, its %USERPROFILE% expanded");
  /* where it was never moved: %USERPROFILE%\Videos as written, expanded whatever the variable's case */
  const unmoved = { 'My Video': '%userprofile%\\Videos' };
  assert.equal(windowsFolder('My Video', { read: () => unmoved, env, home: PROFILE }), `${PROFILE}\\Videos`);
  /* a folder named in Chinese reads as it is: reg exports in UTF-16, whatever the console's code page */
  const chinese = parseRegExport(`[HKEY_CURRENT_USER\\x]\r\n${hex2('My Video', 'E:\\视频')}\r\n`);
  assert.equal(windowsFolder('My Video', { read: () => chinese, env, home: PROFILE }), 'E:\\视频');
  assert.deepEqual(parseRegExport(''), {});
});

test('on Windows, a Videos folder the registry does not say well falls back to Shell Folders, then to the home folder', () => {
  const shell = { 'My Video': 'D:\\Videos' };
  /* User Shell Folders unreadable, or naming a variable not set: Shell Folders (already expanded) */
  assert.equal(windowsFolder('My Video', { read: (key) => (key === 'Shell Folders' ? shell : null), env, home: PROFILE }), 'D:\\Videos');
  assert.equal(windowsFolder('My Video', {
    read: (key) => (key === 'Shell Folders' ? shell : { 'My Video': '%NOT_SET%\\Videos' }), env, home: PROFILE,
  }), 'D:\\Videos');
  /* a relative or empty value is no folder */
  assert.equal(windowsFolder('My Video', { read: () => ({ 'My Video': 'Videos' }), env, home: PROFILE }), `${PROFILE}\\Videos`);
  assert.equal(windowsFolder('My Video', { read: () => ({ 'My Video': '' }), env, home: PROFILE }), `${PROFILE}\\Videos`);
  /* neither readable: the home folder's, as before */
  assert.equal(windowsFolder('My Video', { read: () => null, env, home: PROFILE }), `${PROFILE}\\Videos`);
  assert.equal(windowsFolder('Desktop', { read: () => null, env, home: PROFILE }), `${PROFILE}\\Desktop`);
  /* a network folder */
  assert.equal(windowsFolder('My Video', { read: () => ({ 'My Video': '\\\\nas\\media\\Videos' }), env, home: PROFILE }), '\\\\nas\\media\\Videos');
});

test("OpenFilm's folder goes in the videos folder: Movies on macOS, where Windows keeps Videos, unless earlier work is in the home's", () => {
  const person = mkdtempSync(join(tmpdir(), 'of-videos-'));
  /* how the folder is first decided (none kept yet) */
  const windows = () => 'F:\\';
  const o = { home: person, windows, kept: () => undefined, keep: () => {} };
  assert.equal(videosFolder({ platform: 'darwin', home: person, windows }), join(person, 'Movies'));
  assert.equal(videosFolder({ platform: 'linux', home: person, windows }), join(person, 'Videos'));
  assert.equal(videosFolder({ platform: 'win32', ...o }), 'F:\\', 'a new install: where Windows keeps it');
  /* folders an earlier OpenFilm made with nothing of the person's in them (a catalog is not a file) */
  const earlier = join(person, 'Videos', 'OpenFilm');
  mkdirSync(join(earlier, 'Projects'), { recursive: true });
  mkdirSync(join(earlier, 'Saved'), { recursive: true });
  writeFileSync(join(earlier, 'Saved', '.openfilm-library.json'), '{}');
  assert.equal(videosFolder({ platform: 'win32', ...o }), 'F:\\');
  /* work an earlier OpenFilm (0.5.1 and before) kept in %USERPROFILE%\Videos stays found there, until moved in Settings */
  for (const kept of ['Projects', 'Saved', 'Skills']) {
    const at = join(earlier, kept, 'something');
    mkdirSync(at, { recursive: true });
    assert.equal(videosFolder({ platform: 'win32', ...o }), join(person, 'Videos'), kept);
    rmSync(at, { recursive: true });
  }
});

test('on Windows the folder decided is kept: emptying or filling %USERPROFILE%\\Videos\\OpenFilm never moves it', () => {
  const person = mkdtempSync(join(tmpdir(), 'of-videos-kept-'));
  const windows = () => 'D:\\';
  const earlierWork = join(person, 'Videos', 'OpenFilm', 'Projects', '神经');
  /* in the shared prefs.json of this test's home, as Studio and the `openfilm` command both read it */
  const at = () => videosFolder({ platform: 'win32', home: person, windows });
  /* 0.5.1's work is there: OpenFilm's folder stays in the home's Videos, and is kept */
  mkdirSync(earlierWork, { recursive: true });
  assert.equal(at(), join(person, 'Videos'));
  /* its last project deleted (0.5.2 then moved OpenFilm's folder to D:\\): it stays */
  rmSync(earlierWork, { recursive: true });
  assert.equal(at(), join(person, 'Videos'), 'new projects, Saved and Skills go on where they went');

  /* a new install puts it where Windows keeps Videos, and work later made in the home's Videos does not bring it back */
  const fresh = mkdtempSync(join(tmpdir(), 'of-videos-fresh-'));
  process.env.OPENFILM_HOME = fresh;
  assert.equal(at(), 'D:\\');
  mkdirSync(earlierWork, { recursive: true });
  assert.equal(at(), 'D:\\');
  /* a folder chosen in Settings comes first, as ever */
  writeFileSync(join(fresh, 'prefs.json'), JSON.stringify({ videosFolder: 'D:\\', projectsFolder: join(person, 'Chosen') }));
  assert.equal(libraryRoot(), join(person, 'Chosen'));
});

test('on Windows, the real registry: a value named in Chinese reads as it is, and Videos is where Windows says', { skip: process.platform !== 'win32' }, () => {
  const key = `HKCU\\Software\\OpenFilm test ${process.pid}`;
  const reg = (...args) => spawnSync('reg.exe', args, { windowsHide: true });
  assert.equal(reg('add', key, '/v', 'My Video', '/t', 'REG_EXPAND_SZ', '/d', 'E:\\视频', '/f').status, 0);
  try {
    assert.equal(regValues(key)?.['My Video'], 'E:\\视频');
  } finally {
    reg('delete', key, '/f');
  }
  /* what Windows itself answers (SHGetFolderPath, as Electron's app.getPath('videos')) */
  const asked = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "[Environment]::GetFolderPath('MyVideos')"], { encoding: 'utf8', windowsHide: true });
  assert.equal(asked.status, 0, asked.stderr);
  assert.equal(windowsFolder('My Video').toLowerCase(), asked.stdout.trim().toLowerCase());
});

test('a folder offered is made and kept by its full path; a disk, Studio\'s own home or a relative path is refused', () => {
  const folder = join(home, '..', `of-pick-${process.pid}`, 'Projects');
  const kept = usableFolder(folder);
  assert.ok(existsSync(kept));
  assert.throws(() => usableFolder('Projects'), /full path/);
  assert.throws(() => usableFolder(process.platform === 'win32' ? 'C:\\' : '/'), /not the disk itself/);
  assert.throws(() => usableFolder(join(home, 'inside')), /own settings/);
});

test('projects storage cannot be in the installed app, even through a junction and before the folder exists', () => {
  const root = mkdtempSync(join(tmpdir(), 'of-install-location-'));
  const installed = join(root, 'OpenFilm');
  const alias = join(root, 'Shortcut');
  mkdirSync(installed);
  symlinkSync(installed, alias, process.platform === 'win32' ? 'junction' : 'dir');
  process.env.OPENFILM_INSTALL_DIR = installed;
  assert.throws(() => usableFolder(installed), /installation directory/);
  assert.throws(() => usableFolder(join(alias, 'new', 'Projects')), /installation directory/);
  assert.equal(existsSync(join(installed, 'new')), false);
  const safe = join(root, 'OpenFilm Projects');
  assert.equal(usableFolder(safe), safe);
});

test('a library\'s projects are its folders that hold a film; Settings counts them', () => {
  const lib = join(home, 'lib');
  process.env.OPENFILM_LIBRARY = lib;
  for (const name of ['One', 'Two', '.hidden']) { mkdirSync(join(lib, name), { recursive: true }); writeFileSync(join(lib, name, 'film.html'), ''); }
  mkdirSync(join(lib, 'Lost its film', '.openfilm'), { recursive: true });
  writeFileSync(join(lib, 'Lost its film', '.openfilm', 'id'), 'abcdef');
  mkdirSync(join(lib, 'Plain'));
  writeFileSync(join(lib, 'notes.txt'), '');
  assert.deepEqual(libraryProjects().map((p) => p.slice(lib.length + 1)).sort(), ['Lost its film', 'One', 'Two']);
  assert.equal(locations().projects.count, 3);
  assert.deepEqual(libraryProjects(join(home, 'none')), [], 'a folder not there holds none');
});

test('with a shared home, the folder chosen there is the library; a folder inside either home is refused', () => {
  const shared = join(home, '..', `of-shared-${process.pid}`);
  process.env.OPENFILM_SHARED_HOME = shared;
  mkdirSync(shared, { recursive: true });
  writeFileSync(join(shared, 'prefs.json'), JSON.stringify({ projectsFolder: join(home, 'X', 'Projects') }));
  prefs({ projectsFolder: join(home, 'Own') });
  assert.equal(libraryRoot(), join(home, 'X', 'Projects'), 'the shared one, not its own');
  assert.throws(() => usableFolder(join(shared, 'inside')), /own settings/);
});
