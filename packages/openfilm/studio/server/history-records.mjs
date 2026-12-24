// @ts-check
/**
 * What Studio notes of a project's versions beside the repository they are in (history.mjs), each a small JSON file in
 * `.openfilm/history`:
 *
 *   deleted-versions.json   the versions the person deleted: when, and since when their footage is gone (`purged`)
 *   version-names.json      the names given to versions after they were saved
 *   media.json              how each file of the media store came to be there (history-store.mjs)
 *   lost-versions.json      the versions a branch was at that were not there to be read, and since when (history-open.mjs)
 *   restoring.json          a version being put back in the folder, until it is (history-restore.mjs)
 *   brought-footage.json    the footage going back put in the folder: the only footage going on takes away (history-restore.mjs)
 *   upgrade-waits.json      in a history an earlier Studio made that is not here whole: since when it is waited for (history-migrate.mjs)
 *
 * None of them is worth losing the versions for: one that does not read is put aside, the one before it is read
 * instead (each is kept once more as `….last`), and with neither, there is nothing noted.
 */
import { copyFile, open, readFile, readdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tempPath, whenFree } from './atomic.mjs';
import { macClones } from './clone.mjs';
import { settle } from './git-store.mjs';

const fullId = (/** @type {unknown} */ id) => typeof id === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(id);

/**
 * A record as `of` makes it out of its JSON (which throws at one that is not right); null: none.
 * @template T @param {string} gitDir @param {string} name @param {(raw: any) => T} of @returns {Promise<T | null>}
 */
export async function readRecord(gitDir, name, of) {
  const path = join(gitDir, name);
  for (const at of [path, `${path}.last`]) {
    let text;
    try { text = await readFile(at, 'utf8'); }
    catch (e) {
      if (/** @type {NodeJS.ErrnoException} */ (e).code !== 'ENOENT') throw e;
      /* none: a `.last` of it is of one taken away on purpose */
      if (at === path) return null;
      continue;
    }
    try { return of(JSON.parse(text)); } catch { /* damaged: the one before */ }
  }
  await rename(path, `${path}.damaged-${Date.now()}`).catch(() => {});
  return null;
}

/** Write a record whole, on the disk for good, the one before it kept as `….last`. @param {string} gitDir @param {string} name @param {unknown} value */
export async function writeRecord(gitDir, name, value) {
  const path = join(gitDir, name);
  const tmp = tempPath(path);
  try {
    const handle = await open(tmp, 'wx');
    try { await handle.writeFile(`${JSON.stringify(value)}\n`); await settle(handle); } finally { await handle.close(); }
    await copyFile(path, `${path}.last`).catch(() => {});
    await whenFree(() => rename(tmp, path));
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
}

/** Take a record away. @param {string} gitDir @param {string} name */
export async function dropRecord(gitDir, name) {
  for (const at of [join(gitDir, name), join(gitDir, `${name}.last`)]) await rm(at, { force: true });
}

/** @typedef {{ at: number, parents: string[], purged?: number }} DeletedVersion   `purged`: since when it cannot be recovered */
const DELETED = 'deleted-versions.json';

/** The versions deleted, by id. @param {string} gitDir @returns {Promise<Map<string, DeletedVersion>>} */
export async function readDeletedVersions(gitDir) {
  return await readRecord(gitDir, DELETED, (raw) => {
    if (raw?.format !== 1 || !raw.commits || typeof raw.commits !== 'object' || Array.isArray(raw.commits)) throw new Error('format');
    /** @type {Map<string, DeletedVersion>} */
    const out = new Map();
    for (const [id, entry] of Object.entries(raw.commits)) {
      if (!fullId(id) || !entry || !Number.isFinite(entry.at) || !Array.isArray(entry.parents) || !entry.parents.every(fullId)) throw new Error('record');
      out.set(id, { at: entry.at, parents: [...entry.parents], ...(Number.isFinite(entry.purged) ? { purged: entry.purged } : {}) });
    }
    return out;
  }) ?? new Map();
}

/** @param {string} gitDir @param {Map<string, DeletedVersion>} records */
export const writeDeletedVersions = (gitDir, records) => writeRecord(gitDir, DELETED, { format: 1, commits: Object.fromEntries(records) });

const NAMES = 'version-names.json';

/** The names given to versions after they were saved, by id. @param {string} gitDir @returns {Promise<Map<string, string>>} */
export async function readNames(gitDir) {
  return await readRecord(gitDir, NAMES, (raw) => {
    if (!raw?.names || typeof raw.names !== 'object' || Array.isArray(raw.names)) throw new Error('names');
    return new Map(Object.entries(raw.names).filter(([id, name]) => fullId(id) && typeof name === 'string').map(([id, name]) => [id, String(name)]));
  }) ?? new Map();
}

/** @param {string} gitDir @param {Map<string, string>} names */
export const writeNames = (gitDir, names) => writeRecord(gitDir, NAMES, { names: Object.fromEntries(names) });

/** @typedef {{ at: number, ref: string }} LostVersion   `at`: since when; `ref`: what named it */
const LOST = 'lost-versions.json';
/** How long a version that is not there to be read is waited for. */
export const LOST_MS = 30 * 86_400_000;

/** The versions that were not there to be read when something that names them was looked at, by id. @param {string} gitDir @returns {Promise<Map<string, LostVersion>>} */
export async function readLostVersions(gitDir) {
  return await readRecord(gitDir, LOST, (raw) => {
    if (!raw?.versions || typeof raw.versions !== 'object' || Array.isArray(raw.versions)) throw new Error('lost');
    return new Map(Object.entries(raw.versions).filter(([id, v]) => fullId(id) && Number.isFinite(v?.at) && typeof v.ref === 'string').map(([id, v]) => [id, { at: v.at, ref: v.ref }]));
  }) ?? new Map();
}

/** @param {string} gitDir @param {Map<string, LostVersion>} lost */
export const writeLostVersions = (gitDir, lost) => (lost.size ? writeRecord(gitDir, LOST, { versions: Object.fromEntries(lost) }) : dropRecord(gitDir, LOST));

const BROUGHT = 'brought-footage.json';

/** The footage in the folder that going back to a version put there, by path: as the version has it. @param {string} gitDir @returns {Promise<Map<string, import('./history-store.mjs').Entry>>} */
export async function readBrought(gitDir) {
  return await readRecord(gitDir, BROUGHT, (raw) => {
    if (!raw?.files || typeof raw.files !== 'object' || Array.isArray(raw.files)) throw new Error('brought');
    return new Map(Object.entries(raw.files).filter(([, entry]) => fullId(entry?.oid) && (entry.media || entry.place)));
  }) ?? new Map();
}

/** @param {string} gitDir @param {Map<string, import('./history-store.mjs').Entry>} files */
export const writeBrought = (gitDir, files) => (files.size ? writeRecord(gitDir, BROUGHT, { files: Object.fromEntries(files) }) : dropRecord(gitDir, BROUGHT));

/**
 * The files of a project's media store that take no room of their own, though the disk counts them whole: clones of
 * footage the project still has as it was (history-store.mjs MediaStore), by their names. For whoever says what a project
 * takes (storage.mjs, src/doctor.mjs, history-tidy.mjs). Read from what is noted alone, so it is quick, and nothing of
 * the history is opened: `media.json` says how a file was kept (an earlier Studio noted nothing, and cloned wherever
 * macOS does), and Studio's list of the folder's files which of them hold it still.
 * @param {string} root @returns {Promise<Set<string>>}
 */
export async function clonedMedia(root) {
  const gitDir = join(root, '.openfilm', 'history');
  /** @type {Set<string>} */
  const out = new Set();
  const names = new Set(await readdir(join(gitDir, 'media')).catch(() => /** @type {string[]} */ ([])));
  if (!names.size) return out;
  const json = async (/** @type {string} */ path) => { try { return JSON.parse(await readFile(path, 'utf8')); } catch { return null; } };
  const [noted, listed] = await Promise.all([json(join(gitDir, 'media.json')), json(join(root, '.openfilm', 'cache', 'history-files.json'))]);
  const mac = process.platform === 'darwin' && await macClones(gitDir, gitDir).catch(() => false);
  for (const [rel, ids] of Object.entries(listed?.files ?? {})) {
    const [key, sha] = Array.isArray(ids) ? ids : [];
    if (typeof sha !== 'string' || !names.has(sha) || out.has(sha)) continue;
    const how = noted?.files?.[sha]?.[0];
    if (how ? how !== 'clone' : !mac) continue;
    const st = await stat(join(root, rel), { bigint: true }).catch(() => null);
    if (st && key === `${st.size}:${st.mtimeNs}:${st.ino}`) out.add(sha);
  }
  return out;
}
