// @ts-check
/**
 * Media kept elsewhere (a NAS, another disk), linked into a project rather than copied: a link in its assets/ folder
 * that points at the file or folder, so the film names it by a project path like any other.
 *
 * A link out of a project is followed only to a place the person linked on this computer, kept in Studio's home
 * (`links.json`): a project from elsewhere (a download, a zip) can carry a link to any of the person's files, and the
 * pages in it are code that could read what it reaches. Only reading goes through a link; nothing is written there.
 * The person's own library is the exception: a folder they added to it is put in order where it is kept
 * (studio/server/library-files.mjs).
 */
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { savedRoot } from './locations.mjs';

/** Studio's home: OPENFILM_HOME, else ~/.openfilm (studio/server/projects.mjs studioHome). */
const home = () => process.env.OPENFILM_HOME || join(homedir(), '.openfilm');
const file = () => join(home(), 'links.json');

/** @type {{ at: string, mtime: number, places: string[] } | null} */
let kept = null;

/** The places the person linked, as real paths. */
export function linkedPlaces() {
  const at = file();
  let mtime = -1;
  try { mtime = statSync(at).mtimeMs; } catch { /* none yet */ }
  if (kept && kept.at === at && kept.mtime === mtime) return kept.places;
  /** @type {string[]} */
  let places = [];
  try {
    const raw = JSON.parse(readFileSync(at, 'utf8'));
    places = Array.isArray(raw?.places) ? raw.places.filter((/** @type {unknown} */ p) => typeof p === 'string' && isAbsolute(p)) : [];
  } catch { /* none, or unreadable: none */ }
  kept = { at, mtime, places };
  return places;
}

/** Remember places the person linked (files or folders, followed to where they really are). @param {string[]} paths */
export function addLinkedPlaces(paths) {
  const places = new Set(linkedPlaces());
  for (const path of paths) {
    try { places.add(realpathSync.native(path)); } catch { /* gone meanwhile: nothing to allow */ }
  }
  const at = file();
  mkdirSync(dirname(at), { recursive: true });
  const tmp = `${at}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify({ places: [...places].sort() }, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, at);
  kept = null;
}

/** Whether `real` (a real path) is a place the person linked, or inside one. @param {string} real */
export function linkAllowed(real) {
  return linkedPlaces().some((place) => {
    const back = relative(place, real);
    return !back || (back.split(sep)[0] !== '..' && !isAbsolute(back));
  });
}

/**
 * Whether a project path that leads out of the project may be read: it is in the project's assets/ folder (or anywhere
 * in Saved, the person's own library, which is all media), and where it really leads is a place the person linked.
 * `abs` is the path as written; the project, or Saved, is `root`.
 * @param {string} root @param {string} abs
 */
export function readableLink(root, abs) {
  const back = relative(root, abs);
  if ((back.split(sep)[0] !== 'assets' && resolve(root) !== resolve(savedRoot())) || !back || back.startsWith('..') || isAbsolute(back)) return false;
  try { return linkAllowed(realpathSync.native(abs)); } catch { return false; }
}

/** @param {unknown} error */
const unsupported = error => ['ENOSYS', 'ENOTSUP', 'EINVAL'].includes(/** @type {NodeJS.ErrnoException} */ (error)?.code ?? '');

/** @param {string} base @param {string} real */
const contained = (base, real) => real === base || real.startsWith(base.endsWith(sep) ? base : base + sep);

/** Check both paths in the same namespace. Windows resolves a mapped drive
 * and its junctions in one system call, without walking every SMB component.
 * Some providers do not support normalized names. Never retry a denial.
 * @param {string} root @param {string} file */
export function readableFile(root, file) {
  let base, real;
  if (process.platform === 'win32') {
    try { base = realpathSync.native(root); real = realpathSync.native(file); }
    catch (error) {
      if (!unsupported(error)) throw error;
    }
  }
  if (base == null || real == null) {
    base = realpathSync(root);
    real = realpathSync(file);
  }
  return contained(base, real) || readableLink(root, file);
}

/**
 * Windows' native path lookups can each cost a full network round trip. Issue both for
 * this request, then verify that the file wasn't replaced while the share answered.
 * No authorization or canonical path is shared between requests or across a remux.
 * @param {string} root @param {string} file
 */
export async function readableMedia(root, file) {
  if (process.platform !== 'win32') return readableFile(root, file);
  const before = statSync(file, { bigint: true });
  if (!before.ino || !before.isFile()) return readableFile(root, file);
  const [base, real] = await Promise.allSettled([realpath(root), realpath(file)]);
  if (base.status === 'rejected' || real.status === 'rejected') {
    for (const result of [base, real]) {
      if (result.status === 'rejected' && !unsupported(result.reason)) throw result.reason;
    }
    return contained(realpathSync(root), realpathSync(file)) || readableLink(root, file);
  }
  const after = statSync(file, { bigint: true });
  if (before.dev !== after.dev || before.ino !== after.ino || before.ctimeNs !== after.ctimeNs
    || before.mtimeNs !== after.mtimeNs || before.size !== after.size) return false;
  return contained(base.value, real.value) || readableLink(root, file);
}

/* Some Windows shares accept ordinary files but refuse reparse points. Keep those links in the project metadata.
   A project from elsewhere still cannot approve a source: that permission lives in Studio's local links.json. */
/** @typedef {{ name: string, to: string, directory: boolean, added: number }} MediaReference */
/** @type {Map<string, { stamp: string, entries: MediaReference[] }>} */
const references = new Map();
/** @type {MediaReference[]} */
const noReferences = [];
const referenceFile = (/** @type {string} */ root) => join(root, '.openfilm', 'media-links.json');
const pathKey = (/** @type {string} */ name) => process.platform === 'win32' ? name.toLowerCase() : name;
const referenceName = (/** @type {unknown} */ name) => typeof name === 'string' && name.startsWith('assets/')
  && name.split('/').every((part) => part && !part.startsWith('.') && !/[:\\\0]/.test(part) && !/[. ]$/.test(part));

/** @param {string} root @returns {MediaReference[]} */
export function mediaReferences(root) {
  const at = referenceFile(root);
  try {
    const stat = statSync(at, { bigint: true });
    const stamp = `${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
    const cached = references.get(at);
    if (cached?.stamp === stamp) return cached.entries;
    const data = JSON.parse(readFileSync(at, 'utf8'));
    const entries = Array.isArray(data) ? data.filter((e) => referenceName(e?.name) && typeof e.to === 'string' && isAbsolute(e.to)
      && typeof e.directory === 'boolean' && Number.isFinite(e.added)) : [];
    if (references.size >= 64) references.delete(references.keys().next().value ?? '');
    references.set(at, { stamp, entries });
    return entries;
  } catch { references.delete(at); return noReferences; }
}

/** @param {string} root @param {(entries: MediaReference[]) => MediaReference[]} update */
export function changeMediaReferences(root, update) {
  const at = referenceFile(root);
  const before = mediaReferences(root);
  const next = update(before);
  if (next === before) return;
  mkdirSync(dirname(at), { recursive: true });
  const tmp = `${at}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
    renameSync(tmp, at);
  } finally { rmSync(tmp, { force: true }); }
  references.delete(at);
}

// Index only names. Access checks, local overrides and target resolution still run on each read.
// A changed metadata file replaces its entries array and thus invalidates the index.
/** @type {WeakMap<MediaReference[], Map<string, number>>} */
const aliasPositions = new WeakMap();

/** The alias covering this path, even while its source is offline. @param {string} root @param {string} abs */
export function mediaReference(root, abs) {
  const name = relative(root, abs).split(sep).join('/');
  if (!referenceName(name)) return null;
  const key = pathKey(name);
  const entries = mediaReferences(root);
  if (!entries.length) return null;
  let positions = aliasPositions.get(entries);
  if (!positions) {
    positions = new Map();
    for (let i = 0; i < entries.length; i++) {
      const path = pathKey(entries[i].name);
      if (!positions.has(path)) positions.set(path, i);
    }
    aliasPositions.set(entries, positions);
  }
  // Existing projects can have overlapping aliases. As with Array.find, the first one wins.
  let first = entries.length;
  for (let path = key; path.includes('/'); path = path.slice(0, path.lastIndexOf('/'))) {
    const index = positions.get(path);
    if (index !== undefined && index < first) first = index;
  }
  const entry = entries[first];
  return entry ? { entry, tail: name.slice(entry.name.length).split('/').filter(Boolean) } : null;
}

/** An alias's actual source for reading. A local file restored at this path takes precedence. */
export function referenceSource(/** @type {string} */ root, /** @type {string} */ abs) {
  const match = mediaReference(root, abs);
  if (!match) return null;
  const { entry, tail } = match;
  try {
    if (lstatSync(abs, { throwIfNoEntry: false }) || (tail.length && !entry.directory) || !linkAllowed(entry.to)) return null;
    const base = realpathSync.native(entry.to);
    const target = realpathSync.native(join(base, ...tail));
    const back = relative(base, target);
    if (isAbsolute(back) || back.split(sep).some((part) => part.startsWith('.') || part.includes(':')) || !linkAllowed(target)) return null;
    if (!tail.length && statSync(target).isDirectory() !== entry.directory) return null;
    return target;
  } catch { return null; }
}

/**
 * Where an address the film asks for (a sound's `src`, resolved from the entry as the browser would; a clip's src made
 * one by film-doc's srcHref) lives on disk. The file is inside the film's folder; a link out of it is followed only to
 * media the person linked (`readableLink`, above), as the file server does.
 */
export function fileOf(/** @type {string} */ root, /** @type {string} */ entry, /** @type {unknown} */ src) {
  const path = new URL(String(src), `http://film/${entry}`).pathname
    .replace(/(?:%[0-9a-f]{2})+/gi, (m) => { try { return decodeURIComponent(m); } catch { return m; } });
  /* the URL takes care of `..` before the path is decoded: `%2F` decoded after it is a `/` the join resolves, so
     the file is checked to be inside the folder, and, when it is there, not a link out of it */
  const home = resolve(root);
  const file = resolve(join(root, path));
  if (file !== home && !file.startsWith(home + sep)) throw new Error(`${src}: outside the film's folder`);
  const linked = referenceSource(home, file);
  if (linked) return linked;
  if (existsSync(file) && !readableFile(home, file)) throw new Error(`${src}: a link out of the film's folder`);
  return file;
}
