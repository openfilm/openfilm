// @ts-check
/**
 * What OpenFilm exported into a project's own folder (#707). An export goes wherever the person picks, the project's
 * folder too, and a project export takes that folder's files as its work: what was exported into it went into the next
 * project export, an earlier project zip with it, each zip twice the one before. So each export written inside a
 * project is noted in its `.openfilm/exported.json` (which no export takes), and a project export leaves it out
 * (exports.mjs projectFiles) unless a timeline uses it. A project zip made before there was a note is known by what it
 * holds: everything in one folder, a film.html at its top.
 */
import { statSync } from 'node:fs';
import { open, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, isAbsolute, join, relative, sep } from 'node:path';
import { outerProject } from 'openfilm/kernel/project-folder';
import { TOOL_DIR } from 'openfilm/kernel/server/projects';
import { FILM_FILE } from '../lib/film-doc.mjs';

/** The note, in the project's folder ('/' between folders). */
export const EXPORTED_FILE = `${TOOL_DIR}/exported.json`;
/** How many exports the note keeps, the latest: one gone from the folder is dropped from it as it is written again. */
const KEPT = 1000;
/** A zip whose list of files is larger than this is not read through to tell whether it is a project. */
const DIRECTORY_MOST = 64 << 20;

/**
 * An export written into a project: its place in it ('/' between folders), and a file's size as it was written (a file
 * put at that place since, of another size, is the person's own) or a folder.
 * @typedef {{ path: string, size: number } | { path: string, folder: true }} Exported
 */

/** Where `file` is in the folder `root` ('/' between folders), null when it is not in it. @param {string} root @param {string} file */
function placeIn(root, file) {
  const rel = relative(root, file);
  return rel && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel) ? rel.split(sep).join('/') : null;
}

/** As placeIn, also when the two are named by different paths to the same place (a link to a folder, a drive's alias). */
async function placeInReal(/** @type {string} */ root, /** @type {string} */ file) {
  return placeIn(root, file) ?? placeIn(await realpath(root).catch(() => root), await realpath(file).catch(() => file));
}

const noteOf = (/** @type {string} */ root) => join(root, ...EXPORTED_FILE.split('/'));

/** Whether a noted export is still in the folder as it was written. @param {string} root @param {Exported} e */
function stillThere(root, e) {
  const info = statSync(join(root, ...e.path.split('/')), { throwIfNoEntry: false });
  return 'folder' in e ? Boolean(info?.isDirectory()) : Boolean(info?.isFile() && info.size === e.size);
}

/**
 * The exports noted in the project at `root` (its outermost folder), as noted: none when there is no note, or one that
 * cannot be read.
 * @param {string} root @returns {Promise<Exported[]>}
 */
export async function exportedIn(root) {
  const text = await readFile(noteOf(root), 'utf8').catch(() => null);
  /** @type {unknown} */
  let read = null;
  try { read = text ? JSON.parse(text) : null; } catch { /* not a note */ }
  const list = read && typeof read === 'object' && Array.isArray(/** @type {{ exports?: unknown }} */ (read).exports)
    ? /** @type {unknown[]} */ (/** @type {{ exports: unknown[] }} */ (read).exports) : [];
  /** @type {Exported[]} */
  const noted = [];
  for (const item of list) {
    const e = /** @type {{ path?: unknown, size?: unknown, folder?: unknown }} */ (item ?? {});
    if (typeof e.path !== 'string' || !e.path || isAbsolute(e.path) || e.path.split('/').some((part) => !part || part === '.' || part === '..')) continue;
    if (e.folder === true) noted.push({ path: e.path, folder: true });
    else if (typeof e.size === 'number' && Number.isSafeInteger(e.size) && e.size >= 0) noted.push({ path: e.path, size: e.size });
  }
  return noted;
}

/** The note of each project being written, so two exports ending together each keep the other's. @type {Map<string, Promise<void>>} */
const writing = new Map();

/**
 * Note what an export wrote (`files`, each a file or a folder) that is in the project at `project` (a timeline's or a
 * compound clip's folder is its project's). Never fails: an export without its note is only packed as before.
 * @param {string} project @param {readonly string[]} files @returns {Promise<void>}
 */
export function noteExported(project, files) {
  const root = outerProject(project);
  const next = (writing.get(root) ?? Promise.resolve()).then(async () => {
    /* a folder that is no project (no Studio folder in it) is not made one by a note */
    if (!files.length || !statSync(join(root, TOOL_DIR), { throwIfNoEntry: false })?.isDirectory()) return;
    /** @type {Exported[]} */
    const written = [];
    for (const file of files) {
      const path = await placeInReal(root, file);
      /* Studio's own folder is never in an export: nothing written there needs noting */
      if (!path || path === TOOL_DIR || path.startsWith(`${TOOL_DIR}/`)) continue;
      const info = await stat(file).catch(() => null);
      if (info?.isDirectory()) written.push({ path, folder: true });
      else if (info?.isFile()) written.push({ path, size: info.size });
    }
    if (!written.length) return;
    const kept = (await exportedIn(root)).filter((e) => !written.some((w) => w.path === e.path) && stillThere(root, e));
    const note = noteOf(root);
    const draft = `${note}.${process.pid}.${Date.now()}.tmp`;
    try {
      await writeFile(draft, `${JSON.stringify({ exports: [...kept, ...written].slice(-KEPT) }, null, 1)}\n`);
      await rename(draft, note);
    } catch (e) {
      await rm(draft, { force: true }).catch(() => {});
      throw e;
    }
  }).catch(() => {});
  writing.set(root, next);
  void next.then(() => { if (writing.get(root) === next) writing.delete(root); });
  return next;
}

/**
 * Whether `name` (in the project at `root`, '/' between folders, among `names`) is a film's own render: `<folder>.mp4`
 * beside its film.html, as `openfilm film render` and Publish write it (community-film.mjs isRenderOf). Publish makes it
 * as an export into the project's folder, and the film's page in the Community plays it: it is the project's, never
 * an export left out of it.
 * @param {string} root @param {string} name @param {ReadonlySet<string>} names
 */
export function isFilmRender(root, name, names) {
  const slash = name.lastIndexOf('/');
  const folder = slash < 0 ? '' : name.slice(0, slash);
  const kind = /\.(mp4|webm|mov|m4v)$/i.exec(name);
  return Boolean(kind) && name.slice(slash + 1, -(/** @type {RegExpExecArray} */ (kind))[0].length) === basename(folder || root)
    && names.has(folder ? `${folder}/${FILM_FILE}` : FILM_FILE);
}

/**
 * Whether the zip at `file` is a project as OpenFilm exports one (exports.mjs exportProject): every entry in one folder,
 * a film.html at its top. Read from its end, its list of files only, never what is in them; zip64 too.
 * @param {string} file @returns {Promise<boolean>}
 */
export async function isProjectZip(file) {
  const handle = await open(file, 'r').catch(() => null);
  if (!handle) return false;
  try {
    const { size } = await handle.stat();
    if (size < 22) return false;
    /* the end record: the last 22 bytes, or before a comment of up to 64 KB */
    const tail = Buffer.alloc(Math.min(size, 22 + 0xffff));
    await handle.read(tail, 0, tail.length, size - tail.length);
    const end = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (end < 0 || end + 22 > tail.length) return false;
    let count = tail.readUInt16LE(end + 10);
    let listSize = tail.readUInt32LE(end + 12);
    let listAt = tail.readUInt32LE(end + 16);
    if (count === 0xffff || listSize === 0xffffffff || listAt === 0xffffffff) {
      /* zip64: its locator, just before the end record, says where its own end record is */
      if (end < 20 || tail.readUInt32LE(end - 20) !== 0x07064b50) return false;
      const record = Buffer.alloc(56);
      const { bytesRead } = await handle.read(record, 0, 56, Number(tail.readBigUInt64LE(end - 12)));
      if (bytesRead < 56 || record.readUInt32LE(0) !== 0x06064b50) return false;
      count = Number(record.readBigUInt64LE(32));
      listSize = Number(record.readBigUInt64LE(40));
      listAt = Number(record.readBigUInt64LE(48));
    }
    if (!count || listSize > DIRECTORY_MOST || listAt + listSize > size) return false;
    const list = Buffer.alloc(listSize);
    const { bytesRead } = await handle.read(list, 0, listSize, listAt);
    if (bytesRead < listSize) return false;
    /** @type {string | null} */
    let top = null;
    let film = false;
    for (let at = 0, n = 0; n < count; n++) {
      if (at + 46 > listSize || list.readUInt32LE(at) !== 0x02014b50) return false;
      const length = list.readUInt16LE(at + 28);
      /* the names as bytes: only their first folder is compared, and film.html is the same in any encoding */
      const name = list.toString('latin1', at + 46, at + 46 + length);
      const slash = name.indexOf('/');
      if (slash <= 0) return false;
      const first = name.slice(0, slash);
      if (top === null) top = first;
      else if (first !== top) return false;
      if (name.slice(slash + 1) === FILM_FILE) film = true;
      at += 46 + length + list.readUInt16LE(at + 30) + list.readUInt16LE(at + 32);
    }
    return film;
  } catch {
    return false;
  } finally {
    await handle.close().catch(() => {});
  }
}
