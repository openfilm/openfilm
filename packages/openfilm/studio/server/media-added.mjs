// @ts-check
/**
 * When media came into a project, where the file's own date can't say so. A file is dated as it comes in (files.mjs
 * bringIn), but one that came in as a second name for the original shares its date with it, and that date is the
 * original's to keep: Windows' own disks, which make no clones, bring in everything on them this way. Without this the
 * media pane listed such files by when they were filmed or saved, not in the order they were brought in.
 *
 * Kept in the project, `.openfilm/media-added.json`, by project path, so a copy of the project has it too. An entry
 * holds only for the file it was written for (its size and date): another one put at that path is dated by itself.
 * What left the project stays noted, so a file put back from the bin is listed where it was.
 */
import { readFileSync, statSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { PROJECT_DIR } from '../../src/project-folder.mjs';
import { writeAtomic } from './atomic.mjs';

/** @typedef {{ size: number, mtime: number, added: number }} Added   `mtime`, `added`: in whole milliseconds */
/** @typedef {Map<string, Added & { path: string }>} AddedRecord   by the path's key (keyOf) */

const recordFile = (/** @type {string} */ root) => join(root, PROJECT_DIR, 'media-added.json');
/** Windows takes `Assets/A.mp4` and `assets/a.mp4` for one file. */
const keyOf = (/** @type {string} */ path) => (process.platform === 'win32' ? path.toLowerCase() : path);

/** @type {Map<string, { stamp: string, record: AddedRecord }>} */
const records = new Map();
/** @type {AddedRecord} */
const NONE = new Map();

/** A project's record as it is on disk; none, or one that can't be read, is an empty one. @param {string} root @returns {AddedRecord} */
export function addedRecord(root) {
  const at = recordFile(root);
  try {
    const info = statSync(at, { bigint: true });
    const stamp = `${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`;
    const known = records.get(at);
    if (known?.stamp === stamp) return known.record;
    /** @type {AddedRecord} */
    const record = new Map();
    for (const [path, e] of Object.entries(JSON.parse(readFileSync(at, 'utf8'))?.files ?? {})) {
      if (e && [e.size, e.mtime, e.added].every(Number.isFinite)) record.set(keyOf(path), { path, size: e.size, mtime: e.mtime, added: e.added });
    }
    if (records.size >= 64) records.delete(records.keys().next().value ?? '');
    records.set(at, { stamp, record });
    return record;
  } catch { records.delete(at); return NONE; }
}

/**
 * When the file at `path` came in: as noted, else its own date. @param {AddedRecord} record @param {string} path
 * @param {{ size: number, mtimeMs: number }} info
 */
export function addedAt(record, path, info) {
  const mtime = Math.round(info.mtimeMs);
  const noted = record.size ? record.get(keyOf(path)) : undefined;
  return noted && noted.size === info.size && noted.mtime === mtime ? noted.added : mtime;
}

/** @type {Map<string, Promise<void>>} a project's changes, one after another: each reads the record the last one wrote */
const changes = new Map();

/**
 * Change a project's record. It is only the pane's order: one that can't be written is said in the log, and never
 * fails the import or the move it is for.
 * @param {string} root @param {(record: AddedRecord) => AddedRecord} update   the same record: nothing to write
 */
function change(root, update) {
  const next = (changes.get(root) ?? Promise.resolve()).then(async () => {
    const before = addedRecord(root);
    const after = update(before);
    if (after === before) return;
    const files = Object.fromEntries([...after.values()].map(({ path, ...e }) => [path, e]));
    await mkdir(dirname(recordFile(root)), { recursive: true });
    await writeAtomic(recordFile(root), `${JSON.stringify({ version: 1, files }, null, 1)}\n`);
  }).catch((e) => { console.warn('when media was added:', e); });
  changes.set(root, next);
  next.then(() => { if (changes.get(root) === next) changes.delete(root); });
  return next;
}

/** Note when files came in. @param {string} root @param {(Added & { path: string })[]} files */
export async function noteAdded(root, files) {
  if (files.length) await change(root, (record) => new Map([...record, ...files.map((f) => /** @type {const} */ ([keyOf(f.path), f]))]));
}

/** Follow files that moved: `where` says a path's new one. @param {string} root @param {(path: string) => string} where */
export async function moveAdded(root, where) {
  if (!addedRecord(root).size && !changes.has(root)) return;
  await change(root, (record) => {
    const moved = [...record.values()].filter((e) => where(e.path) !== e.path);
    if (!moved.length) return record;
    const next = new Map(record);
    for (const e of moved) next.delete(keyOf(e.path));
    for (const e of moved) next.set(keyOf(where(e.path)), { ...e, path: where(e.path) });
    return next;
  });
}
