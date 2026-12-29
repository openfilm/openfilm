// @ts-check
/**
 * Projects: folders, and the list of them (~/.openfilm/studio.json): every project in the library (src/locations.mjs,
 * one folder each, found again at each listing) and the ones opened from elsewhere. Projects removed from the list
 * keep their registration for open editors and can be added back by opening their folder. A project is its folder, and
 * everything about it is in the folder, so moving or copying the folder moves or copies the project. A folder is one
 * once Studio gave it an id (src/project-folder.mjs); it need not have a film: film.html is written when the film is
 * first written (the edit starts it), and a project of boards or notes alone has none:
 *
 *   film.html, its pages and code, assets/   the work
 *   .openfilm/id, .openfilm/subtitles.json           its id (a copy gets its own) and the subtitles' style (captions.mjs)
 *   .openfilm/settings.json                      the editor's settings: its frame rate, its tracks' names (project-settings.mjs)
 *   .openfilm/media.json                         what is known of each media file: its fingerprint, to find it again (media-index.mjs)
 *   .openfilm/media-added.json                   when media came in, where the file's own date can't say (media-added.mjs)
 *   .openfilm/history/                           its versions (history.mjs)
 *   .openfilm/chat/                              an app's conversations about it, with its agent's sessions
 *   .openfilm/logs/                              an app's full record of every turn, for debugging
 *   .openfilm/cache/                             what can be made again: frames, posters, waves, look and render output
 *
 * Each part is a folder of its own, so the project's export (exports.mjs, kind 'project') takes or leaves it.
 */
import { moveToTrash } from './trash.mjs';
import { recycle } from './recycle-bin.mjs';
import { createHmac, randomBytes } from 'node:crypto';
import { constants, existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { chmod, cp, lstat, mkdir, mkdtemp, readFile, readdir, readlink, rename, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { PROJECT_DIR, isProjectFolder, outerProject, projectMarks, projectParts, settleEarlierDir } from '../../src/project-folder.mjs';
import { whenFree, writeAtomic } from './atomic.mjs';
import { CLONE_MIN_BYTES, cloneFile, eachLimited } from './clone.mjs';
import { coverAt } from './cover.mjs';
import { libraryProjects, libraryRoot, requireOutsideInstallation, savedRoot } from '../../src/locations.mjs';
import { holding } from './history-lock.mjs';
import { projectMissing } from './project-presence.mjs';
import { readProjectFacts } from './project-facts.mjs';

export const TOOL_DIR = PROJECT_DIR;

/** What an export of the project may take besides the work, each a folder in `.openfilm/` (see above); never the cache. */
export const PROJECT_PARTS = /** @type {const} */ (['history', 'chat', 'logs']);

export class ProjectError extends Error {
  /** `code`, when the editor says it in its own words ('not-found', 'not-project', 'listed'). @param {string} message @param {number} status @param {string} [code] */
  constructor(message, status = 400, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Where Studio keeps its own state (not projects): ~/.openfilm, or OPENFILM_HOME. */
export const studioHome = () => process.env.OPENFILM_HOME || join(homedir(), '.openfilm');

/**
 * The key this machine's Studio opens with (~/.openfilm/key, readable by this user only), the same at every launch: an
 * address Studio printed, and a page open on it, still work after it restarts (an update, a reboot).
 */
export function studioKey() {
  const file = join(studioHome(), 'key');
  try {
    const key = readFileSync(file, 'utf8').trim();
    if (/^[0-9a-f]{48}$/.test(key)) return key;
  } catch { /* none yet */ }
  const key = randomBytes(24).toString('hex');
  mkdirSync(studioHome(), { recursive: true });
  writeFileSync(file, key, { mode: 0o600 });
  return key;
}

/**
 * The key an agent the app runs reaches Studio with (`openfilm` sends it when OPENFILM_AGENT says an agent ran it),
 * made from Studio's own: it opens all Studio's key does but the person's own say, their security and their money
 * (server.mjs personsSay: their services' keys and accounts, the code let run here, where their work is kept, a
 * question about spending), which only the person answers, in Studio.
 * @param {string} key
 */
export const agentKeyOf = (key) => createHmac('sha256', key).update('openfilm-agent').digest('hex').slice(0, 48);

/** Where new projects go: the folder chosen in Settings, else ~/Movies/OpenFilm/Projects on macOS, OpenFilm/Projects in the Videos folder elsewhere (src/locations.mjs). */
export { libraryRoot };

/**
 * @typedef {{ id: string, path: string, openedAt: number, folderId?: string, unlisted?: boolean }} Recent
 *   `unlisted`: taken off the list, the Projects page's and the desktop sidebar's, which are one (an `offSidebar` an
 *   earlier OpenFilm wrote, for its sidebar alone, is not read)
 * @typedef {{ id: string, name: string, createdAt: number, parentId?: string }} ProjectFolder   a folder of the Projects
 *   list (not on disk); `parentId` the folder it is in (none: the top level)
 * @typedef {{ recent: Recent[], folders: ProjectFolder[] }} StudioState
 */

/* One change of the list at a time in this Studio: each reads the list and writes it back, so two at once (several
   projects deleted together, a project made while another is deleted) would each write over the other's change. */
let stateTurn = Promise.resolve();
/** @template T @param {() => Promise<T>} change @returns {Promise<T>} */
function exclusive(change) {
  const run = stateTurn.then(change, change);
  stateTurn = run.then(() => {}, () => {});
  return run;
}

const statePath = () => join(studioHome(), 'studio.json');

function decodeIndex(/** @type {string | null} */ text) {
  try {
    const raw = text === null ? null : JSON.parse(text);
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
  } catch { return null; }
}

const readIndex = (/** @type {string} */ path) => readFile(path, 'utf8').then(decodeIndex, () => null);

/** The registered projects, including external folders which cannot be rediscovered in the projects directory. */
export async function readState() {
  const path = statePath();
  const raw = await readIndex(path) ?? await readIndex(`${path}.backup`);
  return /** @type {StudioState} */ ({
    recent: Array.isArray(raw?.recent) ? raw.recent : [],
    folders: Array.isArray(raw?.folders) ? raw.folders.filter((/** @type {any} */ f) => f && typeof f.id === 'string' && typeof f.name === 'string') : [],
  });
}

/* the file is shared with every OpenFilm on this computer (`npx openfilm`, the app), older or newer: what this one does
   not know of it is written back as it was */
async function writeState(/** @type {StudioState} */ state) {
  await mkdir(studioHome(), { recursive: true });
  const path = statePath();
  const backup = `${path}.backup`;
  const text = await readFile(path, 'utf8').catch(e => {
    if (e.code !== 'ENOENT') throw e;
    return null;
  });
  const primary = decodeIndex(text);
  if (!primary && text !== null) await writeAtomic(`${path}.${newId()}.damaged`, text);
  const kept = primary ?? await readIndex(backup);
  const contents = `${JSON.stringify({ ...kept, ...state }, null, 2)}\n`;
  await writeAtomic(path, contents);
  await writeAtomic(backup, contents).catch(() => {});
}

/** Folders that are never a project: the disk's root, the home folder, and Studio's own. */
function refuse(/** @type {string} */ folder) {
  const home = homedir();
  if (folder === dirname(folder)) throw new ProjectError('the root of a disk cannot be a project; make a folder for it');
  if (folder === home) throw new ProjectError('your home folder cannot be a project; make a folder for it');
  const own = resolve(studioHome());
  if (folder === own || folder.startsWith(own + sep)) throw new ProjectError('Studio keeps its own files there');
}

function requireNewProjectFolder(/** @type {string} */ folder) {
  try { requireOutsideInstallation(folder); }
  catch (e) { throw new ProjectError(/** @type {Error} */ (e).message, 400); }
}

const newId = () => randomBytes(9).toString('base64url');

/** The folder's project id (`.openfilm/id`), made on first open. A copied folder that brings its original's id gets a new one. */
/** Whether two paths are one folder on disk. */
function sameFolder(/** @type {string} */ a, /** @type {string} */ b) {
  try {
    const x = statSync(a);
    const y = statSync(b);
    return x.dev === y.dev && x.ino === y.ino;
  } catch { return false; }
}

async function folderId(/** @type {string} */ folder, /** @type {StudioState} */ state) {
  settleEarlierDir(folder);
  const file = join(folder, TOOL_DIR, 'id');
  let id = '';
  try { id = (await readFile(file, 'utf8')).trim(); } catch { /* first open */ }
  /* the same id listed at another folder: this one is a copy of it (and needs its own); the same folder by another
     spelling (case, on a disk that ignores it) is not */
  const other = id && state.recent.find((r) => r.id === id && r.path !== folder && !sameFolder(r.path, folder) && existsSync(join(r.path, TOOL_DIR, 'id')));
  if (!/^[\w-]{6,40}$/.test(id) || other) {
    id = newId();
    await mkdir(join(folder, TOOL_DIR), { recursive: true });
    await writeFile(file, `${id}\n`);
  }
  return id;
}

/** A NAS can mark dotfiles hidden. Windows rejects truncating a hidden file, even when its contents are unchanged. */
async function ensureProjectDir(/** @type {string} */ folder) {
  const file = join(folder, TOOL_DIR, '.gitignore');
  const existing = await lstat(file).catch(e => {
    if (e.code !== 'ENOENT') throw e;
    return null;
  });
  if (existing?.isFile()) return;
  await mkdir(dirname(file), { recursive: true });
  /* Another Studio may have created it since the check. Never overwrite it or a link in its place. */
  await writeFile(file, '*\n', { flag: 'wx' }).catch(async e => {
    if (e.code !== 'EEXIST' || !(await lstat(file)).isFile()) throw e;
  });
}

/**
 * Open a folder as a project: it is made when missing, and given an id when it has none (`.openfilm/id`: what makes it a
 * project, src/project-folder.mjs); nothing of the work is written (no film: the edit starts one when the film is first
 * written); `.openfilm/` keeps itself out of the folder's own git. Returns the project and puts it first in the list.
 * `create` false: only a folder that is there and is a project already opens (else 'not-found' or 'not-project', and
 * nothing is written), so the editor can ask before it makes a folder a project.
 * @param {string} path @param {{ create?: boolean }} [options]
 */
export async function openProject(path, { create = true } = {}) {
  const asked = resolve(path);
  refuse(asked);
  const info = statSync(asked, { throwIfNoEntry: false });
  if (info && !info.isDirectory()) throw new ProjectError(`${asked} is a file; a project is a folder`);
  if (!create && !info) throw new ProjectError('That folder does not exist.', 404, 'not-found');
  if (!isProjectFolder(asked)) {
    if (!create) throw new ProjectError('That folder is not a project yet.', 409, 'not-project');
    requireNewProjectFolder(asked);
  }
  if (!info) await mkdir(asked, { recursive: true });
  /* one folder is one project however it is reached (through a link; /var and /private/var on macOS) */
  const folder = realpathSync(asked);
  refuse(folder);
  await ensureProjectDir(folder);
  return exclusive(async () => {
    const state = await readState();
    const id = await folderId(folder, state);
    /* reopened: it stays in its folder of the list */
    const listed = state.recent.find((r) => r.id === id)?.folderId;
    const entry = { id, path: folder, openedAt: Date.now(), ...(listed ? { folderId: listed } : {}) };
    state.recent = [entry, ...state.recent.filter((r) => r.id !== id && r.path !== folder)];
    await writeState(state);
    return describe(entry);
  });
}

/**
 * A new project in the library: "Untitled", "Untitled 2", … never an existing folder. `fill` puts its files in the folder
 * it is given, hidden until it is whole: when that fails, no project is left.
 * @param {string} [name] @param {(folder: string) => Promise<void>} [fill]
 */
export async function createProject(name = 'Untitled', fill) {
  const clean = folderName(name);
  const root = libraryRoot();
  requireNewProjectFolder(root);
  await mkdir(root, { recursive: true });
  const free = () => {
    let candidate = join(root, clean);
    for (let n = 2; existsSync(candidate); n++) candidate = join(root, `${clean} ${n}`);
    return candidate;
  };
  if (!fill) return openProject(free());
  const staging = await mkdtemp(join(root, '.duplicate-'));
  try {
    const folder = join(staging, 'project');
    await mkdir(folder);
    await ensureProjectDir(folder);
    await fill(folder);
    const to = free();
    await whenFree(() => rename(folder, to));
    return await openProject(to);
  } finally {
    await rm(staging, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * A project's folder name: what a person typed, less only what a file system refuses (`/ \ : * ? " < > |` and
 * control characters; a run of them, with the spaces around it, becomes one space). Spaces stay as typed, as the media
 * pane keeps them (files.mjs cleanName). Trimmed, no leading dots, at most 120 characters.
 */
function folderName(/** @type {string} */ name) {
  const clean = String(name).replace(/\s*[/\\:*?"<>|\u0000-\u001f\u007f]+\s*/g, ' ').trim().replace(/^[.\s]+/, '').slice(0, 120).trimEnd();
  if (!clean) throw new ProjectError('a project needs a name');
  return clean;
}

const DUPLICATE_SKIP = new Set(['id', '.gitignore', 'cache', ...PROJECT_PARTS]);

/** True for a relative path still inside its starting folder (including the folder itself). */
function staysInside(/** @type {string} */ back) {
  return !isAbsolute(back) && back.split(sep)[0] !== '..';
}

/** Internal links must point into the copy; external media links keep their existing source. */
async function rebaseCopyLinks(/** @type {string} */ source, /** @type {string} */ copy) {
  /* what a plugin opens (film.html, the edit's) is the project's work: never a link out of it */
  const marks = projectMarks();
  for (const entry of await readdir(copy, { recursive: true, withFileTypes: true })) {
    if (!entry.isSymbolicLink()) continue;
    const path = join(entry.parentPath, entry.name);
    const from = join(source, relative(copy, path));
    const link = await readlink(path);
    const target = resolve(dirname(from), link);
    const back = relative(source, target);
    if (entry.name === TOOL_DIR || (marks.includes(relative(copy, path).split(sep).join('/')) && !staysInside(back))) {
      throw new ProjectError('The project’s editable files must be inside its own folder.', 409);
    }
    const to = staysInside(back) ? relative(dirname(path), join(copy, back)) || '.' : target;
    if (link === to) continue;
    const type = process.platform === 'win32' && (await stat(from).catch(() => null))?.isDirectory() ? 'dir' : 'file';
    await unlink(path);
    await symlink(to, path, type);
  }
}

/** Copy the current work into the library, with fresh version and chat history and its own project id. */
export async function duplicateProject(/** @type {string} */ id, /** @type {string | undefined} */ name) {
  const source = (await readState()).recent.find((r) => r.id === id);
  if (!source) throw new ProjectError('no such project', 404);
  if (projectMissing(source.path) === 'folder') throw new ProjectError('The project is missing.', 410);
  const clean = folderName(name ?? `${basename(source.path)} copy`);
  const root = resolve(libraryRoot());
  requireNewProjectFolder(root);
  if (staysInside(relative(source.path, root))) throw new ProjectError('The projects library cannot be inside the project being copied.', 409);
  await mkdir(root, { recursive: true });
  const library = realpathSync(root);
  if (staysInside(relative(source.path, library))) throw new ProjectError('The projects library cannot be inside the project being copied.', 409);

  /* While large media files are copied, the half-built copy is hidden and the Projects list stays available. */
  const staging = await mkdtemp(join(library, '.duplicate-'));
  try {
    /* On macOS Node's copy writes every byte again even when asked to clone (clone.mjs): the files worth cloning
       (footage, mostly) are left out of the copy and cloned into its folders after it, at once and taking no room. */
    /** @type {{ from: string, to: string }[]} */
    const cloned = [];
    await cp(source.path, staging, {
      recursive: true, preserveTimestamps: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE,
      filter: async (path, to) => {
        const parts = relative(source.path, path).split(sep);
        if (parts.includes('.git') || parts.some((part, i) => part === TOOL_DIR && DUPLICATE_SKIP.has(parts[i + 1]))) return false;
        if (process.platform !== 'darwin') return true;
        const info = await lstat(path).catch(() => null);
        if (!info?.isFile() || info.size < CLONE_MIN_BYTES) return true;
        cloned.push({ from: path, to });
        return false;
      },
    });
    /* the copy gave each folder its original's mode once it was filled: one that may not be written to (a folder of
       footage kept read-only) is opened for the files still to come into it, and closed again after */
    /** @type {Map<string, number>} */
    const closed = new Map();
    for (const { to } of cloned) {
      const folder = dirname(to);
      if (closed.has(folder)) continue;
      const mode = (await stat(folder).catch(() => null))?.mode;
      if (mode != null && !(mode & 0o200)) { closed.set(folder, mode); await chmod(folder, mode | 0o200); }
    }
    try {
      await eachLimited(cloned, 4, ({ from, to }) => cloneFile(from, to));
    } finally {
      for (const [folder, mode] of closed) await chmod(folder, mode).catch(() => {});
    }
    await rebaseCopyLinks(source.path, staging);
    const lost = projectMarks().find((mark) => existsSync(join(source.path, mark)) && !existsSync(join(staging, mark)));
    if (lost) throw new ProjectError(`The project’s ${lost} could not be copied.`, 409);
    await ensureProjectDir(staging);

    return await exclusive(async () => {
      const state = await readState();
      const current = state.recent.find((r) => r.id === id);
      if (current?.path !== source.path || projectMissing(source.path) === 'folder') throw new ProjectError('The project moved or was removed while it was being copied.', 409);
      let path = join(library, clean);
      for (let n = 2; ; n++) {
        try { await mkdir(path); break; }
        catch (e) { if (/** @type {NodeJS.ErrnoException} */ (e).code !== 'EEXIST') throw e; }
        path = join(library, `${clean} ${n}`);
      }
      try {
        /* Reserve the name without replacing anything; make the copy discoverable once its other files are there: what
           a plugin opens at its top (film.html), which makes a folder a project, goes in last. */
        const last = projectMarks().filter((mark) => !mark.includes('/'));
        for (const child of await readdir(staging)) {
          if (!last.includes(child)) await rename(join(staging, child), join(path, child));
        }
        for (const mark of last) if (existsSync(join(staging, mark))) await rename(join(staging, mark), join(path, mark));
        const copyId = await folderId(path, state);
        const group = state.folders.some((f) => f.id === current.folderId) ? current.folderId : undefined;
        const entry = { id: copyId, path, openedAt: Date.now(), ...(group ? { folderId: group } : {}) };
        const project = describe(entry);
        state.recent.unshift(entry);
        await writeState(state);
        return project;
      } catch (e) {
        await rm(path, { recursive: true, force: true }).catch(() => {});
        throw e;
      }
    });
  } finally {
    await rm(staging, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * A project as the API gives it: `missing` when its folder is not there (one without film.html is a project with no
 * film yet, not a missing one); `createdAt` is when its folder was made; `duration` (s) how long its work plays, as a
 * plugin learnt it and while what it learnt it from is unchanged (project-facts.mjs: the film library's film's length,
 * once Studio drew it), else absent; `folderId` its folder in the list; `cover` when the person last set a cover of its
 * own (cover.mjs), else absent.
 */
const describe = (/** @type {Recent} */ r) => {
  const created = statSync(r.path, { throwIfNoEntry: false });
  const gone = projectMissing(r.path) === 'folder';
  const { duration: told } = readProjectFacts(r.path);
  const duration = typeof told === 'number' && Number.isFinite(told) ? told : null;
  const cover = coverAt(r.path);
  return {
    id: r.id, path: r.path, name: basename(r.path), openedAt: r.openedAt, missing: gone,
    ...(gone ? { missingReason: 'folder' } : {}),
    createdAt: created ? Math.round(created.birthtimeMs || created.ctimeMs) : r.openedAt,
    ...(duration != null ? { duration } : {}),
    ...(r.folderId ? { folderId: r.folderId } : {}),
    ...(cover != null ? { cover } : {}),
  };
};

/**
 * The list follows the library: a project folder that came into it (made by an agent, copied in, a library moved here)
 * joins the list, at the time its work last changed, or, when it is a listed project whose folder is gone (moved here
 * outside Studio), the list points at it from now on; one that left it (deleted or moved away outside Studio) leaves
 * the list. Nothing changes while the library's folder is not there (a disk not plugged in). Returns whether it changed.
 * @param {StudioState} state
 */
async function followLibrary(state) {
  const root = libraryRoot();
  if (!existsSync(root)) return false;
  const real = realpathSync(root);
  const before = state.recent.length;
  state.recent = state.recent.filter((r) => r.unlisted || !((dirname(r.path) === real || dirname(r.path) === root) && !existsSync(r.path)));
  let changed = state.recent.length !== before;
  for (const found of libraryProjects(real)) {
    if (state.recent.some((r) => r.path === found)) continue;
    await ensureProjectDir(found);
    const id = await folderId(found, state);
    changed = true;
    /* folderId gave a copy its own id, so a listed one with this id is this project, moved */
    const moved = state.recent.find((r) => r.id === id);
    if (moved) { carryInside(state, moved.path, found); moved.path = found; continue; }
    /* at the time its work last changed: the newest of what its plugins open in it, else its folder */
    const work = projectMarks().map((mark) => statSync(join(found, mark), { throwIfNoEntry: false })).filter((info) => info != null)
      .sort((a, b) => b.mtimeMs - a.mtimeMs)[0] ?? statSync(found);
    state.recent.push({ id, path: found, openedAt: Math.round(work.mtimeMs) });
  }
  if (changed) state.recent.sort((a, b) => b.openedAt - a.openedAt);
  return changed;
}

/** Whether `path` is a folder inside `folder` (not it). @param {string} folder @param {string} path */
function within(folder, path) {
  const rel = relative(folder, path);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/**
 * What is registered inside a project's folder (its parts: a cover's or a timeline's film, opened in an editor of its
 * own) goes where the project goes: to its folder's new place `to`, or (null) off the list with it.
 * @param {StudioState} state @param {string} from @param {string | null} to
 */
function carryInside(state, from, to) {
  if (to == null) state.recent = state.recent.filter((r) => !within(from, r.path));
  else for (const r of state.recent) if (within(from, r.path)) r.path = join(to, relative(from, r.path));
}

/**
 * Where the project a folder is a part of is, or was: out of the folders its plugins say hold parts, to the outermost,
 * whether that project is there or not (outerProject sees only one that is); null when the folder is in none.
 * @param {string} path
 */
function placeOfProject(path) {
  const parts = projectParts();
  let at = path;
  while (parts.includes(basename(dirname(at)))) at = dirname(dirname(at));
  return at === path ? null : at;
}

/**
 * A part (a cover's or a timeline's film) whose project's folder is not there, and its own neither (deleted with it,
 * moved with it, on a disk not plugged in): never listed on its own, where it showed as a missing project nobody made.
 * → its project's place, else null.
 * @param {Recent} r
 */
function strandedPart(r) {
  const at = placeOfProject(r.path);
  return at != null && !existsSync(r.path) && !existsSync(at) ? at : null;
}

/**
 * A stranded part whose project is gone leaves the list (deleted or renamed by an OpenFilm that left its parts behind,
 * or moved outside Studio and forgotten). It stays while its project is listed (a missing one can be found again, its
 * parts with it: locateProject) and while the place its project was in is not there either (a disk not plugged in).
 * Returns whether any left.
 * @param {StudioState} state
 */
function dropPartsOfGoneProjects(state) {
  const before = state.recent.length;
  state.recent = state.recent.filter((r) => {
    const at = strandedPart(r);
    return at == null || !existsSync(dirname(at)) || state.recent.some((o) => o.path === at);
  });
  return state.recent.length !== before;
}

/** Registered projects, most recent first, with missing folders marked. The project browser and recent places show
 * only listed projects. Internal callers still need the full set for media links, storage, and open editors. */
export async function listProjects({ listedOnly = false } = {}) {
  return exclusive(async () => {
    const state = await readState();
    const followed = await followLibrary(state);
    if (dropPartsOfGoneProjects(state) || followed) await writeState(state);
    const folders = new Set(state.folders.map((f) => f.id));
    /* a project in a folder that was deleted is back at the top level; a compound clip's film is reached through
       its project, not listed (parts.mjs) */
    /* a project of an earlier OpenFilm: Studio's folder in it moved to where it is now, before it is described */
    for (const r of state.recent) settleEarlierDir(r.path);
    return state.recent.filter((r) => !(listedOnly && r.unlisted) && outerProject(r.path) === resolve(r.path) && !strandedPart(r)).map((r) => describe(r.folderId && !folders.has(r.folderId) ? { ...r, folderId: undefined } : r));
  });
}

/* ── folders of the Projects list: only a way to group the list, kept in studio.json; nothing moves on disk ── */

/** A folder's name: what a person typed, trimmed (the list shows 40 characters). */
function listFolderName(/** @type {unknown} */ name) {
  const clean = String(name ?? '').replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (!clean) throw new ProjectError('a folder needs a name');
  return clean;
}

/** The list's folders, oldest first. */
export async function listFolders() {
  return (await readState()).folders;
}

/** A new folder in the list: at the top level, or in the folder `parentId`. */
export async function createFolder(/** @type {unknown} */ name, /** @type {unknown} */ parentId = null) {
  return exclusive(async () => {
    const state = await readState();
    const parent = typeof parentId === 'string' && parentId ? parentId : null;
    if (parent && !state.folders.some((f) => f.id === parent)) throw new ProjectError('no such folder', 404);
    const folder = { id: newId(), name: listFolderName(name), createdAt: Date.now(), ...(parent ? { parentId: parent } : {}) };
    state.folders.push(folder);
    await writeState(state);
    return folder;
  });
}

/** Rename a folder of the list. */
export async function renameFolder(/** @type {string} */ id, /** @type {unknown} */ name) {
  return exclusive(async () => {
    const state = await readState();
    const folder = state.folders.find((f) => f.id === id);
    if (!folder) throw new ProjectError('no such folder', 404);
    folder.name = listFolderName(name);
    await writeState(state);
    return folder;
  });
}

/**
 * Move a folder of the list into another (null: the top level), with what is in it. Never into itself or a folder
 * inside it.
 * @param {string} id @param {string | null} parentId
 */
export async function moveFolder(id, parentId) {
  return exclusive(async () => {
    const state = await readState();
    const folder = state.folders.find((f) => f.id === id);
    if (!folder) throw new ProjectError('no such folder', 404);
    if (parentId != null && !state.folders.some((f) => f.id === parentId)) throw new ProjectError('no such folder', 404);
    if (parentId != null && folderTree(state.folders, id).has(parentId)) throw new ProjectError('a folder cannot go inside itself', 400, 'inside-itself');
    if (parentId) folder.parentId = parentId;
    else delete folder.parentId;
    await writeState(state);
    return folder;
  });
}

/** A folder and every folder inside it, at any depth: their ids. @param {ProjectFolder[]} folders @param {string} id */
export function folderTree(folders, id) {
  const ids = new Set([id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const f of folders) if (f.parentId && ids.has(f.parentId) && !ids.has(f.id)) { ids.add(f.id); grew = true; }
  }
  return ids;
}

/**
 * Take a folder off the list, with the folders inside it; their projects become ungrouped. Returns the ids of the
 * listed projects in those folders for the caller to delete (see deleteProject).
 */
export async function deleteFolder(/** @type {string} */ id) {
  return exclusive(async () => {
    const state = await readState();
    if (!state.folders.some((f) => f.id === id)) throw new ProjectError('no such folder', 404);
    const gone = folderTree(state.folders, id);
    state.folders = state.folders.filter((f) => !gone.has(f.id));
    const inside = state.recent.filter((r) => r.folderId && gone.has(r.folderId));
    for (const r of inside) delete r.folderId;
    await writeState(state);
    return inside.filter((r) => !r.unlisted).map((r) => r.id);
  });
}

/** Put a project in a folder of the list, or (null) back at the top level. */
export async function moveProjectToFolder(/** @type {string} */ id, /** @type {string | null} */ folderId) {
  return exclusive(async () => {
    const state = await readState();
    const entry = state.recent.find((r) => r.id === id);
    if (!entry) throw new ProjectError('no such project', 404);
    if (folderId != null && !state.folders.some((f) => f.id === folderId)) throw new ProjectError('no such folder', 404);
    if (folderId) entry.folderId = folderId;
    else delete entry.folderId;
    await writeState(state);
    return describe(entry);
  });
}

async function registeredProject(/** @type {string} */ id) {
  const { recent } = await readState();
  const found = recent.find((r) => r.id === id);
  if (!found) throw new ProjectError('no such project', 404);
  return { found, recent };
}

/** The project with this id, or a 404. */
export async function projectById(/** @type {string} */ id) {
  return describe((await registeredProject(id)).found);
}

/** A part reconnecting after a rename needs the name and path of the surrounding project too. */
export async function projectSnapshot(/** @type {string} */ id) {
  const { found, recent } = await registeredProject(id);
  const outer = outerProject(found.path);
  const parent = outer !== resolve(found.path) && recent.find(r => resolve(r.path) === outer);
  return { project: describe(found), ...(parent ? { parent: describe(parent) } : {}) };
}

/**
 * The person opened the project in Studio (from the Projects window, or by its address): it is the one opened last, as
 * `openProject` makes a project the CLI opens, so `openfilm open` alone comes back to it.
 */
export async function markOpened(/** @type {string} */ id) {
  return exclusive(async () => {
    const state = await readState();
    const entry = state.recent.find((r) => r.id === id);
    if (!entry) throw new ProjectError('no such project', 404);
    if (entry.unlisted) return describe(entry);
    entry.openedAt = Date.now();
    state.recent = [entry, ...state.recent.filter((r) => r !== entry)];
    await writeState(state);
    return describe(entry);
  });
}

/**
 * A project whose folder was moved or renamed outside Studio, found again: the list points at `path` from now on,
 * with the same id, so its place in the list stays (its history is in the folder, and follows it: history.mjs). The
 * folder must be a project (src/project-folder.mjs), and not another project of the list.
 * @param {string} id @param {string} path
 */
export async function locateProject(id, path) {
  return exclusive(async () => {
    const state = await readState();
    const entry = state.recent.find((r) => r.id === id);
    if (!entry) throw new ProjectError('no such project', 404);
    const asked = resolve(path);
    refuse(asked);
    if (!existsSync(asked) || !statSync(asked).isDirectory()) throw new ProjectError('That folder does not exist.', 404, 'not-found');
    const folder = realpathSync(asked);
    refuse(folder);
    if (!isProjectFolder(folder)) throw new ProjectError('That folder is not a project.', 409, 'not-project');
    const other = state.recent.find((r) => r.id !== id && (r.path === folder || sameFolder(r.path, folder)));
    if (other) throw new ProjectError(`That folder is already in the list, as “${basename(other.path)}”.`, 409, 'listed');
    await ensureProjectDir(folder);
    /* the folder carries the project's id: a copy made of it later is told apart from it (folderId) */
    let had = '';
    try { had = (await readFile(join(folder, TOOL_DIR, 'id'), 'utf8')).trim(); } catch { /* none yet */ }
    if (had !== id) await writeFile(join(folder, TOOL_DIR, 'id'), `${id}\n`);
    carryInside(state, entry.path, folder);
    entry.path = folder;
    await writeState(state);
    return describe(entry);
  });
}

/** Windows refuses to rename a folder a process works in (EBUSY) or has a file of open (EPERM, EACCES). */
const HELD = new Set(['EBUSY', 'EPERM', 'EACCES']);
/** how long a held folder is tried again: a process that was just stopped lets go of it within this */
const HELD_RETRY_MS = 3000;
const HELD_STEP_MS = 250;

/**
 * Move a project's folder with `move`. On Windows a folder still held is tried again for a moment, then refused as
 * `folder-busy`; `what` is what was asked for, in the words of the refusal.
 * @param {'rename' | 'delete'} what @param {() => Promise<unknown>} move @param {boolean} win
 */
async function moveHeld(what, move, win) {
  for (const until = Date.now() + HELD_RETRY_MS; ;) {
    try { await move(); return; } catch (e) {
      const code = /** @type {NodeJS.ErrnoException} */ (e).code ?? '';
      if (!win || !HELD.has(code)) throw e;
      if (Date.now() >= until) {
        throw new ProjectError(`Windows would not ${what} the folder (${code}): a program still has it, or a file in it, open. Close what uses it (a terminal or another app showing one of its files), then ${what} the project again.`, 409, 'folder-busy');
      }
      await new Promise((done) => setTimeout(done, HELD_STEP_MS));
    }
  }
}

/**
 * Rename a project: its folder is renamed beside itself (the project's name is its folder's name), once what its version
 * history is doing is done. `release`, called
 * once the rename is sure to happen, lets go of what Studio holds in the folder and its registered parts
 * (an agent's process between turns works there). On Windows a folder still held is tried again for a moment, then refused as `folder-busy`.
 * @param {string} id @param {string} name
 * @param {{ release?: (path: string, parts: { id: string, path: string }[]) => Promise<void> | void, win?: boolean }} [o]
 */
export async function renameProject(id, name, { release, win = process.platform === 'win32' } = {}) {
  for (;;) {
    const { found, recent } = await registeredProject(id);
    const renamed = await holding(withParts(found.path, recent), () => exclusive(async () => {
      const state = await readState();
      const entry = state.recent.find((r) => r.id === id);
      if (!entry) throw new ProjectError('no such project', 404);
      /* renamed by another while this waited: from where it is now */
      if (entry.path !== found.path) return null;
      const to = join(dirname(entry.path), folderName(name));
      if (to === entry.path) return describe(entry);
      /* taken: retrying can't help, so it says so; the same folder in another case (on a disk that ignores it) is not */
      if (existsSync(to) && !sameFolder(to, entry.path)) throw new ProjectError(`the name "${basename(to)}" is taken: there is already a folder by that name beside this project`, 409);
      const parts = state.recent.filter(r => within(entry.path, r.path)).map(({ id, path }) => ({ id, path }));
      await release?.(entry.path, parts);
      await moveHeld('rename', () => rename(entry.path, to), win);
      carryInside(state, entry.path, to);
      entry.path = to;
      await writeState(state);
      return describe(entry);
    }));
    if (renamed) return renamed;
  }
}

/** A project's folder, and those of what is registered inside it: what is kept still while it moves (history-lock.mjs). @param {string} path @param {Recent[]} recent */
const withParts = (path, recent) => [path, ...recent.filter((r) => within(path, r.path)).map((r) => r.path)];

/**
 * Delete a project: its folder goes to the recycle bin (recycle-bin.mjs, where the person can still take it back), and it leaves the
 * list. An unavailable project just leaves the list; any remaining files are kept. `release` and a folder still held on
 * Windows: as for a rename (renameProject).
 * @param {string} id @param {{ release?: (path: string) => Promise<void> | void, win?: boolean }} [o]
 */
export async function deleteProject(id, { release, win = process.platform === 'win32' } = {}) {
  const { found, recent } = await registeredProject(id);
  const canonical = (/** @type {string} */ path) => { try { return realpathSync(path); } catch { return resolve(path); } };
  if ([libraryRoot(), savedRoot()].some(path => canonical(path) === canonical(found.path))) throw new ProjectError('Library roots cannot be deleted.', 403);
  /* there (with a film or none): to the recycle bin; a folder gone is only taken off the list */
  await holding(withParts(found.path, recent), async () => {
    if (projectMissing(found.path) === 'folder') return;
    await release?.(found.path);
    await moveHeld('delete', () => recycle(found.path, 'project'), win);
  });
  await forgetProject(id);
}

/** Hide a project from the list, including when the library finds its folder again. Open editors keep their id. */
export async function unlistProject(/** @type {string} */ id) {
  return exclusive(async () => {
    const state = await readState();
    const entry = state.recent.find((r) => r.id === id);
    if (!entry) throw new ProjectError('no such project', 404);
    if (entry.unlisted) return;
    entry.unlisted = true;
    await writeState(state);
  });
}

/** Drop the registration of a project after deletion, and of what was registered inside its folder (its parts). */
export async function forgetProject(/** @type {string} */ id) {
  return exclusive(async () => {
    const state = await readState();
    const entry = state.recent.find((r) => r.id === id);
    state.recent = state.recent.filter((r) => r.id !== id);
    if (entry) carryInside(state, entry.path, null);
    await writeState(state);
  });
}

/**
 * Move the library: from now on new projects go to `to` (null: the default), and with `move`, the projects in the old
 * library go with it, each folder whole (to "Name 2" when the new library already has a "Name"). Across disks a project
 * is copied, then its old folder goes to the Trash. Anything else in the old folder stays. A project that cannot move
 * stays where it is, in the list, and is named in `failed`. Across disks a project is copied whole and the old folder
 * sent to the trash; an old folder the trash will not take (the Recycle Bin refusing one bigger than it holds, a
 * trash on another disk) stays on the old disk and is named in `left`: the project has moved, the copy being whole.
 * @param {string | null} to @param {{ move?: boolean, choose: (folder: string | null) => void | Promise<void> }} options
 */
export async function moveLibrary(to, { move = false, choose }) {
  const from = libraryRoot();
  const previousSaved = savedRoot();
  await choose(to);
  const into = libraryRoot();
  /** @type {{ name: string, error: string }[]} */
  const failed = [];
  /** @type {{ name: string, path: string, error: string }[]} */
  const left = [];
  let moved = 0;
  if (!move || !relative(from, into) || sameFolder(from, into) || !existsSync(from)) return { moved, failed, left };
  await mkdir(into, { recursive: true });
  const realFrom = realpathSync(from);
  const inIt = (await readState()).recent.map((r) => r.path).filter((path) => within(realFrom, path) || within(from, path));
  return holding(inIt, () => exclusive(async () => {
    const state = await readState();
    for (const folder of libraryProjects(from, previousSaved)) {
      let target = join(into, basename(folder));
      for (let n = 2; existsSync(target); n++) target = join(into, `${basename(folder)} ${n}`);
      try {
        try {
          await rename(folder, target);
        } catch (e) {
          if (/** @type {NodeJS.ErrnoException} */ (e).code !== 'EXDEV') throw e;
          try {
            await cp(folder, target, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true });
          } catch (copying) {
            /* half a copy is no project: it goes, the original stays */
            if (existsSync(target)) await moveToTrash(target).catch(() => {});
            throw copying;
          }
          /* the copy whole, the project is moved; an old folder the trash refuses stays, and is said */
          try { await moveToTrash(folder); }
          catch (e) { left.push({ name: basename(folder), path: folder, error: /** @type {Error} */ (e).message }); }
        }
      } catch (e) {
        failed.push({ name: basename(folder), error: /** @type {Error} */ (e).message });
        continue;
      }
      moved++;
      const real = realpathSync(target);
      const was = join(realFrom, basename(folder));
      for (const r of state.recent) if (r.path === folder || r.path === was) r.path = real;
    }
    await writeState(state);
    return { moved, failed, left };
  }));
}
