// @ts-check
/** The library's record, kept with Saved: each file's identity (what a project took from it remembers it by) and the
 * folders seen last. File bytes remain under Saved's existing access rules. */
import { createHash, randomUUID } from 'node:crypto';
import { copyFile, lstat, mkdir, open, readlink, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { savedRoot } from '../../src/locations.mjs';
import { libraryRoot, libraryRel, libraryBundleEntry, listLibrary, takeSaved } from './saved.mjs';
import { PACKS } from './own-packs.mjs';
import { kindOf, readable, relink } from './files.mjs';
import { holding, readStore, writeAtomic } from './atomic.mjs';
import { HttpError } from './http.mjs';
import { listProjects, TOOL_DIR } from './projects.mjs';
import { playedByPlugins } from './plugin-hooks.mjs';

/** What the library knows of a file of it: its identity (what a project took from it remembers it by), and what the
 * person said of it (its tags, its stars, a note, the page of the web it is of: `url`, '' when that of `from` is not to be said).
 * `from`: whose it is, for one got from a free collection or a page of the web (noteSource).
 * @typedef {{ id: string, path: string, tags?: string[], rating?: number, note?: string, url?: string, from?: Source, communityItem?: string }} AssetMeta */
/** A collection of the library: files gathered by hand (their identities), or a smart one (`rule`, applied as the
 * page's filters are, on the page); `pack`: a pack of the person's own (the Library's Assets).
 * @typedef {{ id: string, name: string, ids: string[], rule?: Record<string, unknown>, pack?: boolean, createdAt: string }} Collection */
/** @typedef {Awaited<ReturnType<typeof listLibrary>>} Listing */
/** `folderIds`: a folder's identity by its place, given the first time it is starred (its star is kept by it, as a
 * file's is by its item's), following it as it moves.
 * `leftOut`: files and folders in a folder kept elsewhere that the person took out of the library and left on the disk:
 * nothing lists them, until that folder is connected again.
 * @typedef {{ version: 1, items: Record<string, AssetMeta>, snapshot: Listing | null, collections?: Collection[], folderIds?: Record<string, string>, leftOut?: string[] }} Catalog */
/** @returns {Catalog} */
const empty = () => ({ version: 1, items: {}, snapshot: null });
const beneath = (/** @type {string} */ path, /** @type {string} */ parent) =>
  path === parent || path.startsWith(`${parent}/`);
const inOwnPack = (/** @type {string} */ path) => beneath(path, `saved/${PACKS}`);
const catalogFile = async () => join(await libraryRoot(), '.openfilm-library.json');
/** @type {{ file: string; mtime: number; size: number; catalog: Catalog; json: string } | null} */
let memo = null;
/** @returns {Promise<Catalog>} */
async function readCatalog(/** @type {string | undefined} */ file = undefined, /** @type {boolean} */ fresh = false) {
  file ??= await catalogFile();
  const info = await stat(file).catch(() => null);
  if (!fresh && info && memo?.file === file && memo.mtime === info.mtimeMs && memo.size === info.size) return memo.catalog;
  /* throws while it cannot be read: only one that is not there, or is damaged, is an empty record */
  const text = await readStore(file);
  if (text === null) return empty();
  try {
    const raw = JSON.parse(text);
    if (raw.version !== 1 || !raw.items) return unread();
    if (info) memo = { file, mtime: info.mtimeMs, size: info.size, catalog: raw, json: JSON.stringify(raw) };
    return raw;
  } catch { return unread(); }
}
/* records taken as empty because their file made no sense: a copy of it is kept before it is written over */
const damaged = new WeakSet();
const unread = () => { const catalog = empty(); damaged.add(catalog); return catalog; };
let queue = Promise.resolve();
let adding = Promise.resolve();
/** @template T @param {() => Promise<T>} run @returns {Promise<T>} */
function editBindings(run) {
  const result = adding.then(run);
  adding = result.then(() => {}, () => {});
  return result;
}
/** @template T @param {(catalog: Catalog) => Promise<T>} run @returns {Promise<T>} */
function update(run) {
  const next = queue.then(async () => {
    const file = await catalogFile();
    return holding(file, async () => {
      /* another OpenFilm may have written this catalog since it was last read here */
      const previous = await readCatalog(file, true);
      const catalog = structuredClone(previous);
      const before = memo?.catalog === previous ? memo.json : JSON.stringify(previous);
      const result = await run(catalog);
      const after = JSON.stringify(catalog);
      if (after !== before) {
        if (damaged.has(previous)) await copyFile(file, `${file}.damaged-${Date.now()}`);
        await writeAtomic(file, `${after}\n`);
        const info = await stat(file);
        memo = { file, mtime: info.mtimeMs, size: info.size, catalog, json: after };
      }
      return result;
    });
  });
  queue = next.then(
    () => {},
    () => {},
  );
  return next;
}

const parentOf = (/** @type {string} */ path) => path.slice(0, path.lastIndexOf('/'));
/** @returns {Listing} */
const emptyListing = () => ({ files: [], folders: [], made: [], pages: [], links: {}, at: 'saved', missing: false });

/** Metadata reads never walk the filesystem. Listing a directory registers its own immediate children. */
export async function assetCatalog() {
  return { items: (await readCatalog()).items };
}

/** Register newly created aliases while their source is explicitly being connected, not on later sidebar reads.
 * @param {string[]} paths */
export async function registerLibraryLinks(paths) {
  const root = await libraryRoot();
  const entries = await Promise.all(paths.map(async path => {
    const rel = libraryRel(path);
    const abs = join(root, rel);
    const own = await lstat(abs).catch(() => null);
    if (!own) return null;
    const target = own.isSymbolicLink() ? await readlink(abs) : null;
    const info = target ? await stat(abs).catch(() => null) : own;
    const bundle = !target && own.isDirectory() ? await libraryBundleEntry(path) : null;
    return { path, to: target ? isAbsolute(target) ? target : join(dirname(abs), target) : null, info, own, bundle };
  }));
  if (!entries.some(Boolean)) return;
  invalidateScans(paths);
  await update(async catalog => {
    const snapshot = catalog.snapshot ?? emptyListing();
    for (const entry of entries) {
      if (!entry) continue;
      if (catalog.leftOut) catalog.leftOut = catalog.leftOut.filter(path => !beneath(path, entry.path));
      if (entry.to) snapshot.links[entry.path] = { to: entry.to, ...(entry.info ? {} : { missing: true }) };
      if (entry.info?.isDirectory() && !entry.bundle) {
        if (!snapshot.folders.includes(entry.path)) snapshot.folders.push(entry.path);
      } else {
        const file = entry.bundle ?? { path: entry.path, kind: kindOf(entry.path), size: entry.info?.size ?? 0, mtime: Math.round((entry.info ?? entry.own).mtimeMs), added: Math.round(entry.own.mtimeMs) };
        snapshot.files = [...snapshot.files.filter(file => file.path !== entry.path), file];
        catalog.items[entry.path] ??= { id: randomUUID(), path: entry.path };
      }
    }
    catalog.snapshot = snapshot;
  });
}

/** @param {string} path */
export async function registerLibraryFolder(path) {
  invalidateScans([path]);
  await update(async catalog => { const snapshot = catalog.snapshot ?? emptyListing(); if (!snapshot.folders.includes(path)) snapshot.folders.push(path); catalog.snapshot = snapshot; });
}

/** The library as it is known, its top folder read now and none below it: every folder, the links among them, and what is on record of its files. */
export async function libraryKnown() {
  await catalogListing('saved');
  const { items, ...catalog } = await readCatalog();
  const snapshot = listed({ items, ...catalog });
  return { folders: snapshot?.folders ?? [], links: snapshot?.links ?? {}, items };
}

/** The library's links as they were last seen, by their paths. @returns {Promise<Listing['links']>} */
export const libraryLinks = async () => (await readCatalog()).snapshot?.links ?? {};
/** Those of them that lead to folders. @returns {Promise<{ path: string, to: string, missing?: true }[]>} */
export async function linkedFolders() {
  const { folders = [], links = {} } = (await readCatalog()).snapshot ?? {};
  return folders.flatMap((path) => (links[path] ? [{ path, ...links[path] }] : []));
}
/** What these links lead to went away (true), or is back (library-links.mjs). @param {Record<string, boolean>} gone */
export async function markLinks(gone) {
  // A local scan preserves current link health when publishing. Only reads behind these links are stale.
  invalidateScans(Object.keys(gone), false);
  await update(async (catalog) => {
    const links = catalog.snapshot?.links;
    if (links) for (const [path, away] of Object.entries(gone)) if (links[path]) links[path] = { to: links[path].to, ...(away ? { missing: true } : {}) };
  });
}

/** @param {string} path */
export async function forgetLibraryPath(path) {
  invalidateScans([path]);
  await update(async catalog => { if (!catalog.snapshot) return; catalog.snapshot.files = catalog.snapshot.files.filter(file => !beneath(file.path, path)); catalog.snapshot.folders = catalog.snapshot.folders.filter(folder => !beneath(folder, path)); catalog.snapshot.links = Object.fromEntries(Object.entries(catalog.snapshot.links).filter(([link]) => !beneath(link, path))); });
}

/** Files navigation reflects the entire index even in a filtered view. Never open a linked folder to count it.
 * @param {Listing} snapshot @param {Catalog['items']} items */
function navigationStats(snapshot, items) {
  // Folder names such as "constructor" and "__proto__" must be ordinary keys.
  /** @type {Record<string, { count: number, hasChildren: boolean }>} */
  const folders = Object.create(null);
  const folder = (/** @type {string} */ path) => folders[path.slice('saved/'.length)] ??= { count: 0, hasChildren: false };
  for (const path of snapshot.folders) {
    if (inOwnPack(path)) continue;
    folder(path);
    const parent = parentOf(path);
    if (parent !== 'saved') folder(parent).hasChildren = true;
  }
  let total = 0, unfiled = 0, untagged = 0;
  for (const file of snapshot.files) {
    if (inOwnPack(file.path)) continue;
    total++;
    if (!items[file.path]?.tags?.length) untagged++;
    const parent = parentOf(file.path);
    if (parent === 'saved') unfiled++;
    for (let dir = parent; dir.startsWith('saved/'); dir = parentOf(dir)) folder(dir).count++;
  }
  return { total, unfiled, untagged, folders };
}

/* The only serialized work is publishing a scan into the current catalog. No disk walk (especially a
   linked NAS) holds the writer queue. Readers of one scope and depth share the in-flight walk. */
/** @type {Map<string, {scope: string, run: Promise<{catalog: Catalog, missing: boolean}>}>} */
const scans = new Map();
/** A move, deletion or reconnect invalidates observations at or below the old place and its parents.
 * @param {readonly string[]} paths */
function invalidateScans(paths, parents = true) {
  for (const [key, scan] of scans) {
    if (paths.some(path => beneath(scan.scope, path) || (parents && beneath(path, scan.scope)))) scans.delete(key);
  }
}

/** Walk one asset's ancestors instead of comparing every file with every link or removal.
 * @param {string} path @param {ReadonlySet<string>} roots */
export function underAny(path, roots) {
  if (!roots.size) return false;
  for (let at = path; at && at !== 'saved'; at = parentOf(at)) if (roots.has(at)) return true;
  return false;
}

/** What is known of the library without what was taken out of it. @param {Catalog} catalog @returns {Listing | null} */
function listed({ snapshot, leftOut }) {
  if (!snapshot || !leftOut?.length) return snapshot;
  const out = new Set(leftOut);
  return { ...snapshot, files: snapshot.files.filter(file => !underAny(file.path, out)), folders: snapshot.folders.filter(path => !underAny(path, out)) };
}

/**
 * Take files or folders out of the library and leave them on the disk where they are (`out`), or list them again. Only
 * what lies in a folder kept elsewhere is left so: anything else is the library's own, and is thrown away.
 * @param {readonly string[]} paths @param {boolean} out
 */
export const leaveOut = (paths, out) => update(async catalog => {
  const links = new Set(Object.keys(catalog.snapshot?.links ?? {}));
  const those = paths.filter(path => underAny(parentOf(path), links));
  const now = new Set(catalog.leftOut);
  for (const path of those) if (out) now.add(path); else now.delete(path);
  if (now.size) catalog.leftOut = [...now]; else delete catalog.leftOut;
  return { left: those };
});

/** `skipped`: a folder the scan did not open; what is known of its contents stays.
 * @param {Catalog} catalog @param {Listing} live @param {string} scope @param {boolean} recursive @param {string} [skipped] */
function publish(catalog, live, scope, recursive, skipped) {
  const previous = catalog.snapshot ?? emptyListing();
  const livePaths = new Set([...live.files.map(file => file.path), ...live.folders]);
  /* what was read just now: the folder itself, or everything under it but what is behind a link (never opened for a
     listing). What it no longer has is gone, however deep it was */
  const linked = new Set(live.folders.filter(path => live.links[path]));
  const read = (/** @type {string} */ path) => skipped && path !== skipped && beneath(path, skipped) ? false : recursive ? path !== scope && beneath(path, scope) && !underAny(parentOf(path), linked) : parentOf(path) === scope;
  const removed = new Set(live.missing ? [] : [...previous.files.map(file => file.path), ...previous.folders].filter(path => read(path) && !livePaths.has(path)));
  const keep = (/** @type {string} */ path) => !underAny(path, removed);
  const files = new Map(previous.files.filter(file => keep(file.path)).map(file => [file.path, file]));
  const dirs = new Set(previous.folders.filter(keep));
  const links = Object.fromEntries(Object.entries(previous.links).filter(([path]) => keep(path)));
  for (const file of live.files) {
    files.set(file.path, file); dirs.delete(file.path);
    catalog.items[file.path] ??= { id: randomUUID(), path: file.path };
  }
  for (const folder of live.folders) { dirs.add(folder); files.delete(folder); }
  // Preserve ancestors so a pinned or remembered deep directory can be opened directly.
  for (let path = scope; path !== 'saved'; path = parentOf(path)) dirs.add(path);
  for (const [path, link] of Object.entries(live.links)) {
    // A concurrent check of this disk can be newer than the local directory entry.
    if (links[path]?.to !== link.to) links[path] = link;
  }
  let source;
  for (let path = scope; path !== 'saved'; path = parentOf(path)) if (links[path] && dirs.has(path)) source = path;
  if (source) links[source] = { to: links[source].to, ...(live.missing ? { missing: true } : {}) };
  catalog.snapshot = { ...live, files: [...files.values()], folders: [...dirs], links, at: 'saved', missing: false, made: [] };
}

/** @param {string} scope @param {boolean} recursive @param {string} [skipFolder] by its place in the library */
async function scanCatalog(scope, recursive, skipFolder) {
  const root = savedRoot();
  const key = JSON.stringify([root, scope, recursive, skipFolder]);
  const pending = scans.get(key);
  if (pending) return pending.run;
  const run = async () => {
    await queue;
    const known = (await readCatalog()).snapshot;
    const live = await listLibrary({ at: scope, known, recursive, skipFolder });
    const refresh = async (/** @type {Catalog} */ catalog) => {
      if (root !== savedRoot()) throw new HttpError(409, 'The library location changed. Refresh the Library.');
      // A forgotten or replaced link must never be resurrected by a slow read, even if it has the same name.
      let current = scans.get(key) === scan;
      // A separate scan may have observed an external removal or a new destination in the meantime.
      for (let at = scope; current && at !== 'saved'; at = parentOf(at)) {
        current = known?.links[at]?.to === catalog.snapshot?.links[at]?.to;
      }
      if (current) publish(catalog, live, scope, recursive, skipFolder && `saved/${skipFolder}`);
      return { catalog, missing: current && live.missing };
    };
    try { return await update(refresh); }
    catch (error) {
      // Browsing a read-only library still works. Refresh a private snapshot only for this response.
      // Metadata edits use update directly and must never report success without writing.
      if (!['EACCES', 'EPERM', 'EROFS', 'EBUSY'].includes(/** @type {NodeJS.ErrnoException} */ (error).code ?? '')) throw error;
      return refresh(structuredClone(await readCatalog(undefined, true)));
    }
  };
  /** @type {{scope: string, run: Promise<{catalog: Catalog, missing: boolean}>}} */
  const scan = { scope, run: run() };
  scans.set(key, scan);
  try { return await scan.run; } finally { if (scans.get(key) === scan) scans.delete(key); }
}

/** Read exactly one requested directory, or an explicitly requested search. Aggregate views use the visited index.
 * @param {string} [at] @param {string} [view] @param {string} [query] @param {{ snapshot?: boolean }} [options] */
export async function catalogListing(at = '', view = '', query = '', { snapshot: reuse = false } = {}) {
  const rel = libraryRel(at);
  const scope = rel ? `saved/${rel}` : 'saved';
  /* `all`: every file under the place, however deep (the desktop library page's "All" and its kinds), read afresh; and,
     each of every file too: `unused` (taken into no project), `duplicates` (the same bytes more than once),
     `collection:<id>` (gathered by hand), `tag:<tag>` */
  const collection = view.startsWith('collection:') ? view.slice('collection:'.length) : null;
  const tagged = view.startsWith('tag:') ? view.slice('tag:'.length) : null;
  // A global Files request never needs to index pack contents. Keep the pack directory
  // in the shared snapshot so opening Files cannot evict data used by other tabs.
  const globalFiles = view === 'files' || view === 'duplicates' || Boolean(tagged);
  const all = globalFiles || view === 'all' || view === 'unused' || Boolean(collection);
  const indexed = Boolean(view) && !all;
  const cached = indexed || reuse ? await readCatalog() : null;
  const { catalog, missing: currentMissing } = cached && (indexed || cached.snapshot)
    ? { catalog: cached, missing: false } : await scanCatalog(scope, Boolean(query.trim()) || all, globalFiles ? PACKS : undefined);
  const snapshot = listed(catalog) ?? emptyListing();
  const folderLinks = new Set(snapshot.folders.filter(path => snapshot.links[path]));
  const sourceRoots = new Set([...folderLinks].filter(path => !underAny(parentOf(path), folderLinks)));
  const inScope = (/** @type {string} */ path) => query.trim() ? beneath(path, scope) : parentOf(path) === scope;
  const named = (/** @type {string} */ path) => !query.trim() || path.split('/').at(-1)?.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
  const group = collection ? catalog.collections?.find(c => c.id === collection) : null;
  // Keep the shared catalog intact for pack browsing. Exclude pack members before grouping
  // duplicates so a file whose only copy is in a pack never appears as a duplicate.
  const filesOnly = globalFiles || (collection && !group?.pack);
  let files = snapshot.files.filter(file => {
    if (filesOnly && inOwnPack(file.path)) return false;
    if (view === 'computer' || view === 'recent') return true;
    if (all) return beneath(file.path, scope) && named(file.path);
    return inScope(file.path) && named(file.path);
  });
  if (view === 'computer' || view === 'recent') files = files.sort((a, b) => b.added - a.added || b.mtime - a.mtime).slice(0, 40);
  const idOf = (/** @type {string} */ path) => catalog.items[path]?.id;
  if (collection) { const ids = new Set(group?.ids ?? []); files = files.filter((file) => ids.has(idOf(file.path) ?? '')); }
  if (tagged) files = files.filter((file) => catalog.items[file.path]?.tags?.includes(tagged));
  if (view === 'unused') { const used = await usedAssetIds(); files = files.filter((file) => !used.has(idOf(file.path) ?? '')); }
  /** @type {Record<string, string> | undefined} */
  let dupes;
  if (view === 'duplicates') {
    dupes = await duplicatesOf(files);
    files = files.filter((file) => dupes?.[file.path]).sort((a, b) => (dupes?.[a.path] ?? '').localeCompare(dupes?.[b.path] ?? '') || a.path.localeCompare(b.path));
  }
  const dirs = new Set(snapshot.folders.filter(path => parentOf(path) === 'saved' || parentOf(path) === scope));
  for (const path of sourceRoots) dirs.add(path);
  for (let path = scope; path !== 'saved'; path = parentOf(path)) dirs.add(path);
  if (filesOnly) for (const dir of dirs) if (inOwnPack(dir)) dirs.delete(dir);
  const visible = new Set(files.map(file => file.path));
  const links = Object.fromEntries(Object.entries(snapshot.links).filter(([path]) => (!filesOnly || !inOwnPack(path)) && (sourceRoots.has(path) || visible.has(path))));
  return {
    ...snapshot, files, folders: [...dirs], made: [...dirs], links, at: scope, missing: currentMissing, ...(dupes ? { dupes } : {}),
    ...(!inOwnPack(scope) && (!view || filesOnly || view === 'unused') ? { navStats: navigationStats(snapshot, catalog.items) } : {}),
    /* every folder under the place, however deep, the empty ones too */
    ...(all ? { dirs: snapshot.folders.filter(path => path !== scope && beneath(path, scope)) } : {}),
    scanned: indexed ? [] : [scope],
    catalog: { items: Object.fromEntries(files.flatMap(file => catalog.items[file.path] ? [[file.path, catalog.items[file.path]]] : [])) },
  };
}

/** A tag as it is kept: its words, single-spaced, 40 characters at most. */
const cleanTag = (/** @type {unknown} */ tag) => String(tag ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
/** A collection's name as it is kept. */
const cleanName = (/** @type {unknown} */ name) => String(name ?? '').trim().replace(/\s+/g, ' ').slice(0, 80);
const RULE_KEYS = ['kind', 'color', 'minRating', 'tags', 'orientation', 'duration', 'starred', 'unused', 'query'];
/** A smart collection's rule, kept to what the page filters by. */
function cleanRule(/** @type {unknown} */ rule) {
  if (!rule || typeof rule !== 'object') return undefined;
  const kept = Object.fromEntries(Object.entries(rule).filter(([key, value]) => RULE_KEYS.includes(key) && value !== null && value !== undefined && value !== ''));
  return JSON.stringify(kept).length <= 2000 ? kept : undefined;
}
const isLibraryPath = (/** @type {unknown} */ path) => typeof path === 'string' && (path === 'saved' || path.startsWith('saved/')) && !path.split('/').includes('..');

/**
 * The library's shelf for its page: its tags with how many files have each, its collections (a hand-made one with how
 * many of its files are there, and their identities), how many files it knows and how much they weigh.
 */
export async function libraryShelf() {
  const catalog = await readCatalog();
  /** @type {Map<string, string>} */
  const pathOf = new Map();
  const total = { files: 0, bytes: 0 };
  const counts = new Map();
  for (const file of catalog.snapshot?.files ?? []) {
    const item = catalog.items[file.path];
    if (item) pathOf.set(item.id, file.path);
    if (inOwnPack(file.path)) continue;
    total.files++;
    total.bytes += Number(file.size) || 0;
    for (const tag of item?.tags ?? []) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return {
    tags: [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    collections: (catalog.collections ?? []).map((c) => {
      const base = { id: c.id, name: c.name, createdAt: c.createdAt };
      if (c.rule) return { ...base, rule: c.rule };
      const ids = c.ids.filter(id => {
        const path = pathOf.get(id);
        return path && (c.pack || !inOwnPack(path));
      });
      return { ...base, ids, count: ids.length, ...(c.pack ? { pack: true, first: pathOf.get(ids[0]) } : {}) };
    }),
    total,
  };
}

/** The address of a page of the web; '' for what is none. */
function webPage(/** @type {unknown} */ url) {
  try { const page = new URL(String(url ?? '').trim()); return /^https?:$/.test(page.protocol) && page.href.length <= 2000 ? page.href : ''; } catch { return ''; }
}

/** What the person says of files of the library, many at once: tags added, taken off or set; stars (0 none); a note; the page of the web they are of. */
export async function editAssets(/** @type {unknown} */ body) {
  const { paths, tags, rating, note, url } = /** @type {{ paths?: unknown, tags?: { add?: unknown, remove?: unknown, set?: unknown }, rating?: unknown, note?: unknown, url?: unknown }} */ (body ?? {});
  if (!Array.isArray(paths) || !paths.length || paths.length > 2000 || !paths.every(isLibraryPath)) throw new HttpError(400, 'Name the library\'s files.');
  await update(async (catalog) => {
    for (const path of /** @type {string[]} */ (paths)) {
      const item = catalog.items[path] ??= { id: randomUUID(), path };
      if (tags && typeof tags === 'object') {
        const now = new Set(Array.isArray(tags.set) ? [] : item.tags ?? []);
        for (const tag of [...(Array.isArray(tags.set) ? tags.set : []), ...(Array.isArray(tags.add) ? tags.add : [])]) { const kept = cleanTag(tag); if (kept) now.add(kept); }
        for (const tag of Array.isArray(tags.remove) ? tags.remove : []) now.delete(cleanTag(tag));
        if (now.size) item.tags = [...now].slice(0, 50); else delete item.tags;
      }
      if (rating !== undefined) { const stars = Math.max(0, Math.min(5, Math.round(Number(rating) || 0))); if (stars) item.rating = stars; else delete item.rating; }
      if (note !== undefined) { const words = String(note ?? '').slice(0, 2000); if (words.trim()) item.note = words; else delete item.note; }
      if (url !== undefined) { const page = webPage(url); if (page || item.from?.page) item.url = page; else delete item.url; }
    }
  });
  return {};
}

/**
 * A collection made, renamed, taken away, given or relieved of files, or given its rule (a smart one).
 * @returns {Promise<{ id?: string }>}
 */
export async function editCollection(/** @type {unknown} */ body) {
  const { op, id, name, paths, rule, pack } = /** @type {{ op?: unknown, id?: unknown, name?: unknown, paths?: unknown, rule?: unknown, pack?: unknown }} */ (body ?? {});
  const files = Array.isArray(paths) ? paths : [];
  if (files.length > 2000 || !files.every(isLibraryPath)) throw new HttpError(400, 'Name the library\'s files.');
  return update(async (catalog) => {
    const list = catalog.collections ??= [];
    const idsOf = () => files.map((path) => (catalog.items[path] ??= { id: randomUUID(), path }).id);
    if (op === 'create') {
      const kept = cleanRule(rule);
      /* a pack of the person's own (the Library's Assets: their files made one thing to use, as a saved pack is) */
      const made = { id: randomUUID(), name: cleanName(name) || 'Collection', ids: idsOf(), ...(kept ? { rule: kept } : pack === true ? { pack: true } : {}), createdAt: new Date().toISOString() };
      list.push(made);
      return { id: made.id };
    }
    const one = list.find((c) => c.id === id);
    if (!one) throw new HttpError(404, 'No such collection.');
    if (op === 'rename') one.name = cleanName(name) || one.name;
    else if (op === 'delete') catalog.collections = list.filter((c) => c !== one);
    else if (op === 'add') one.ids = [...new Set([...one.ids, ...idsOf()])];
    else if (op === 'remove') { const gone = new Set(idsOf()); one.ids = one.ids.filter((x) => !gone.has(x)); }
    else if (op === 'rule') { const kept = cleanRule(rule); if (kept) one.rule = kept; }
    else throw new HttpError(400, 'Say what to do with the collection.');
    return { id: one.id };
  });
}

/* the identities projects took from the library (each project's record of what it took), read again after a while */
/** @type {{ at: number, films: Map<string, string[]> } | null} */
let usedMemo = null;
/** The projects each of the library's files is in, by the file's identity (asked again at most every ten seconds). */
async function filmsByAsset() {
  if (usedMemo && Date.now() - usedMemo.at < 10_000) return usedMemo.films;
  /** @type {Map<string, string[]>} */
  const films = new Map();
  for (const project of await listProjects()) {
    if (project.missing) continue;
    /* one project's record that cannot be read does not keep the others' from being seen */
    for (const { assetId, taken } of await bindingsOf(project.path).catch(() => /** @type {Binding[]} */ ([]))) {
      if (!await stillTaken(project.path, taken)) continue;
      const had = films.get(assetId);
      if (!had) films.set(assetId, [project.id]); else if (!had.includes(project.id)) had.push(project.id);
    }
  }
  usedMemo = { at: Date.now(), films };
  return films;
}
/* what was taken and thrown out of the project since is no longer in it; one linked from a disk that is away still is */
async function stillTaken(/** @type {string} */ root, /** @type {Parameters<typeof takenPaths>[0]} */ taken) {
  for (const path of takenPaths(taken)) try { await lstat(join(root, path)); } catch { return false; }
  return true;
}
/** A project's own files changed: which films a file is in is looked at anew. */
export const usesChanged = () => { usedMemo = null; };
const usedAssetIds = async () => new Set((await filmsByAsset()).keys());
/** Which projects each of these files is in, by its path, those in none left out. @param {Record<string, { id: string }>} items */
export async function filmsUsing(items) {
  const films = await filmsByAsset();
  return Object.fromEntries(Object.entries(items).flatMap(([path, { id }]) => { const used = films.get(id); return used ? [[path, used]] : []; }));
}

/* A size and two matching samples only identify candidates. Small files already fit in the two samples. */
const HEAD = 64 * 1024;
async function fingerprint(/** @type {string} */ file, /** @type {number} */ size, /** @type {boolean} */ full) {
  const handle = await open(file, 'r');
  try {
    const hash = createHash('sha256').update(String(size));
    if (full) {
      const stream = handle.createReadStream({ autoClose: false, highWaterMark: 512 * 1024, end: size - 1 });
      for await (const chunk of stream) hash.update(chunk);
      if (stream.bytesRead !== size || (await handle.stat()).size !== size) return null;
    } else {
      const head = Buffer.alloc(Math.min(HEAD, size));
      if ((await handle.read(head, 0, head.length, 0)).bytesRead !== head.length) return null;
      hash.update(head);
      if (size > HEAD) {
        const tail = Buffer.alloc(Math.min(HEAD, size - HEAD));
        if ((await handle.read(tail, 0, tail.length, size - tail.length)).bytesRead !== tail.length) return null;
        hash.update(tail);
      }
    }
    return hash.digest('hex');
  } finally { await handle.close(); }
}
async function duplicatesOf(/** @type {{ path: string, size?: number }[]} */ files) {
  const root = await libraryRoot();
  /** @type {Map<number, string[]>} */
  const bySize = new Map();
  for (const file of files) {
    const size = Number(file.size);
    if (!(size > 0)) continue;
    const bucket = bySize.get(size);
    if (bucket) bucket.push(file.path); else bySize.set(size, [file.path]);
  }
  /* Keep one file open at a time, including on linked drives. Skip paths that went offline during the scan. */
  const partition = async (/** @type {string[]} */ paths, /** @type {number} */ size, /** @type {boolean} */ full) => {
    /** @type {Map<string, string[]>} */
    const buckets = new Map();
    for (const path of paths) {
      const print = await fingerprint(join(root, libraryRel(path)), size, full).catch(() => null);
      if (!print) continue;
      const bucket = buckets.get(print);
      if (bucket) bucket.push(path); else buckets.set(print, [path]);
    }
    return buckets;
  };
  /** @type {Record<string, string>} */
  const groups = {};
  for (const [size, same] of bySize) {
    if (same.length < 2) continue;
    const samples = await partition(same, size, false);
    for (const [sample, candidates] of samples) {
      if (candidates.length < 2) continue;
      if (size <= 2 * HEAD) {
        for (const path of candidates) groups[path] = sample;
        continue;
      }
      const verified = await partition(candidates, size, true);
      for (const [print, paths] of verified) if (paths.length > 1) for (const path of paths) groups[path] = print;
    }
  }
  return groups;
}

/**
 * The person's own files and folders starred (`saved:<id>` among `favorites`), as one flat list, each where it is now
 * (an identity follows its file or folder as it moves; one deleted is no longer listed). Only those a listing has seen
 * are known, as a star is given from one.
 * @param {readonly string[]} favorites
 */
export async function starredListing(favorites) {
  const ids = new Set(favorites.filter((id) => id.startsWith('saved:')).map((id) => id.slice('saved:'.length)));
  const catalog = await readCatalog();
  const snapshot = catalog.snapshot ?? emptyListing();
  const files = snapshot.files.filter((file) => ids.has(catalog.items[file.path]?.id ?? ''));
  const folders = snapshot.folders.filter((path) => ids.has(catalog.folderIds?.[path] ?? ''));
  const visible = new Set([...files.map((file) => file.path), ...folders]);
  const links = Object.fromEntries(Object.entries(snapshot.links).filter(([path]) => visible.has(path)));
  return {
    ...snapshot, files, folders, made: [], links, at: 'saved', missing: false, scanned: [],
    catalog: { items: Object.fromEntries(files.flatMap((file) => catalog.items[file.path] ? [[file.path, catalog.items[file.path]]] : [])) },
  };
}

/**
 * What a file or folder of the person's library is starred by among the favorites: `saved:<its identity>` (a file's
 * made the first time one not yet seen is asked for; a folder's the first time it is starred). One kept a moment ago
 * may have its identity and be in no listing yet: its folder is listed, as starred ones are looked for there.
 * @param {unknown} path
 */
export async function savedStarKey(path) {
  if (typeof path !== 'string' || !path.startsWith('saved/')) throw new HttpError(400, 'A file or folder from the personal library.');
  let catalog = await readCatalog();
  const listed = catalog.snapshot?.folders.includes(path) || (catalog.items[path] && catalog.snapshot?.files.some((file) => file.path === path));
  if (!listed) { await catalogListing(parentOf(path)); catalog = await readCatalog(); }
  if (catalog.snapshot?.folders.includes(path)) return `saved:${catalog.folderIds?.[path] ?? await update(async (next) => ((next.folderIds ??= {})[path] ??= randomUUID()))}`;
  const meta = catalog.items[path];
  if (!meta) throw new HttpError(404, 'Asset not found.');
  return `saved:${meta.id}`;
}

/**
 * Who these files of the person's library are (`saved/…` → identity), for what names them and is to find them again once
 * they are moved; one not known yet is given its identity as its folder is listed. What is not there is not in the answer.
 * @param {readonly string[]} paths @returns {Promise<Map<string, string>>}
 */
export async function identitiesOf(paths) {
  const own = paths.filter((path) => path.startsWith('saved/'));
  let { items } = await readCatalog();
  const late = new Set(own.filter((path) => !items[path]).map(parentOf));
  for (const dir of late) await catalogListing(dir).catch(() => {});
  if (late.size) ({ items } = await readCatalog());
  return new Map(own.flatMap((path) => { const id = items[path]?.id; return id ? [[path, id]] : []; }));
}
/** Where these are now, by their identities; one gone for good is not in the answer. @param {readonly string[]} ids @returns {Promise<Map<string, string>>} */
export async function placesOf(ids) {
  if (!ids.length) return new Map();
  const wanted = new Set(ids);
  return new Map(Object.entries((await readCatalog()).items).flatMap(([path, { id }]) => (wanted.has(id) ? [[id, path]] : [])));
}

/** The places of the person's own folders and files starred (the folders first). @param {readonly string[]} favorites */
export async function starredPaths(favorites) {
  const { folders, files } = await starredListing(favorites);
  return [...folders, ...files.map((file) => file.path)];
}

/** A place of the library before and after a move. @typedef {readonly [from: string, to: string]} Moved */
/** Where a path is after these moves; null: none of them took it anywhere. @param {readonly Moved[]} moves @returns {(path: string) => string | null} */
function afterMoves(moves) {
  const to = new Map(moves);
  return (path) => {
    for (let at = path; at; at = at.slice(0, Math.max(0, at.lastIndexOf('/')))) { const now = to.get(at); if (now !== undefined) return now + path.slice(at.length); }
    return null;
  };
}

/**
 * Keep each file's (and starred folder's) identity through the library's physical moves, and with it all that is kept by
 * it: its star, what the person wrote of it, the projects it is in. `unlisted`: to where nothing is listed
 * (library-bin.mjs), so they are no longer among the files seen last.
 * @param {readonly Moved[]} moves @param {{ unlisted?: boolean }} [o]
 */
export async function moveAssets(moves, { unlisted = false } = {}) {
  if (!moves.length) return;
  const after = afterMoves(moves);
  invalidateScans(moves.flat());
  await update(async (catalog) => {
    const moved = Object.entries(catalog.items).flatMap(([was, item]) => { const path = after(was); return path === null ? [] : [{ was, item: { ...item, path } }]; });
    for (const { was } of moved) delete catalog.items[was];
    for (const { item } of moved) catalog.items[item.path] = item;
    const { snapshot } = catalog;
    if (snapshot) {
      const now = (/** @type {string} */ path) => { const next = after(path); return next === null ? path : unlisted ? '' : next; };
      snapshot.files = snapshot.files.flatMap((file) => { const path = now(file.path); return path ? [{ ...file, path }] : []; });
      snapshot.folders = snapshot.folders.map(now).filter(Boolean);
      snapshot.links = Object.fromEntries(Object.entries(snapshot.links).map(([path, link]) => [now(path), link]).filter(([path]) => path));
    }
    /* a folder starred keeps its identity at its new place */
    if (catalog.folderIds) catalog.folderIds = Object.fromEntries(Object.entries(catalog.folderIds).map(([path, id]) => [after(path) ?? path, id]));
  });
  await refreshReferences(moves);
}
export const moveAssetCatalog = (/** @type {string} */ from, /** @type {string} */ to) => moveAssets([[from, to]]);

/** The files seen last at or under a place of the library. @param {string} path */
export const seenUnder = async (path) => (await readCatalog()).snapshot?.files.filter((file) => beneath(file.path, path)) ?? [];
/** Whether a place was a folder when it was seen last: one that is linked, and is away now. @param {string} path */
export const seenFolder = async (path) => (await readCatalog()).snapshot?.folders.includes(path) ?? false;
/** These are gone for good: nothing is known of them any more. @param {readonly string[]} paths */
export async function forgetAssets(paths) {
  const gone = afterMoves(paths.map((path) => /** @type {Moved} */ ([path, ''])));
  invalidateScans(paths);
  await update(async (catalog) => {
    for (const path of Object.keys(catalog.items)) if (gone(path) !== null) delete catalog.items[path];
    if (catalog.folderIds) catalog.folderIds = Object.fromEntries(Object.entries(catalog.folderIds).filter(([path]) => gone(path) === null));
  });
}

/** @typedef {Awaited<ReturnType<typeof takeSaved>>} Taken */
/** @typedef {{ assetId: string, source: string, mode: 'copy' | 'link', taken: Taken }} Binding */
/** @param {string} root @returns {Promise<Binding[]>} */
async function bindingsOf(root) {
  const text = await readStore(join(root, TOOL_DIR, 'library-assets.json'));
  try {
    return JSON.parse(text ?? '').bindings ?? [];
  } catch {
    return [];
  }
}

/** Keep recorded project references connected after moving library files or reconnecting an external directory.
 * Project copies remain independent. Unavailable project files can be added again when their locations are available.
 * @param {string} path
 */
export const refreshLibraryReferences = (path) => refreshReferences([[path, path]]);
/** @param {readonly Moved[]} moves */
async function refreshReferences(moves) {
  const after = afterMoves(moves);
  return editBindings(async () => {
    const lib = await libraryRoot();
    for (const project of await listProjects()) {
      if (project.missing) continue;
      /* one project's record that cannot be read now does not stop the others' */
      const bindings = await bindingsOf(project.path).catch(() => /** @type {Binding[]} */ ([]));
      let changed = false;
      for (const binding of bindings) {
        const source = after(binding.source);
        if (source === null) continue;
        if (binding.mode === 'link' && 'path' in binding.taken) {
          try { await relink(project.path, binding.taken.path, readable(lib, libraryRel(source))); }
          catch { /* Removed project files are reported by usage; adding them again repairs them. */ }
        }
        if (binding.source !== source) { binding.source = source; changed = true; }
      }
      if (changed) await writeAtomic(join(project.path, TOOL_DIR, 'library-assets.json'), JSON.stringify({ version: 1, bindings }));
    }
  });
}
/** @param {Taken} taken */
function takenPaths(taken) {
  return 'path' in taken
    ? [taken.path]
    : 'clip' in taken
    ? [taken.clip.src.split('#')[0]]
    : taken.clips.map((c) => String(c.clip.src).split('#')[0]);
}

/** @param {string} root @param {Taken} taken */
async function takenPresent(root, taken) {
  const present = await Promise.all(takenPaths(taken).map(async (path) => {
    try { await stat(readable(root, path)); return true; } catch { return false; }
  }));
  return present.every(Boolean);
}

/** Reconnect a project that was offline when its library moved. An existing file or working link stays in use. */
export async function repairLibraryReferences(/** @type {string} */ root) {
  return editBindings(async () => {
    for (const binding of await bindingsOf(root).catch(() => /** @type {Binding[]} */ ([]))) {
      if (binding.mode !== 'link' || !('path' in binding.taken) || await takenPresent(root, binding.taken)) continue;
      try { await relink(root, binding.taken.path, readable(await libraryRoot(), libraryRel(binding.source))); }
      catch { /* A deleted link or an offline source cannot be reconnected. */ }
    }
  });
}

/** Existing library additions are also reused by the editor's usual drag/insert path. */
export async function existingLibraryAsset(/** @type {string} */ root, /** @type {unknown} */ source) {
  /* only a thing of the person's own library is bound to a project: OpenFilm's own (`openfilm/…`) never reads it, so
     one is taken while that library's disk is away (River, 2026-12-09: a sticker on a cover failed with "The asset
     library is unavailable at …/Saved") */
  if (typeof source !== 'string' || !source.startsWith('saved/')) return null;
  const meta = (await readCatalog()).items[source];
  if (!meta) return null;
  const binding = (await bindingsOf(root)).find((item) => item.assetId === meta.id);
  if (!binding) return null;
  return await takenPresent(root, binding.taken) ? binding.taken : null;
}
/**
 * Whose a file got from a free collection or a page of the web is, where it is from and under what (stock.mjs,
 * web-finds.mjs): kept with the file wherever it is moved to, shown with it, and written in the CREDITS.md of a project
 * it is put into (`credit`). `file`: the address of the file itself, on a page with many; `video`: this is the cover of
 * the video at `page`, which lasts so long (ms; 0: not known); `shot`: it was taken of that page, as it was seen.
 * @typedef {{ credit: string, license?: string, page?: string, by?: string, file?: string, video?: number, shot?: true, community?: true }} Source
 */
/** The versioned item id follows a Community copy across renames, even when it has no credit. */
export async function noteSource(/** @type {string} */ path, /** @type {Source | undefined} */ from, /** @type {string | undefined} */ communityItem = undefined) {
  await update(async (catalog) => {
    const item = catalog.items[path] ??= { id: randomUUID(), path };
    if (from) item.from = from; else delete item.from;
    if (communityItem) item.communityItem = communityItem; else delete item.communityItem;
  });
}
/** Its line for a project's CREDITS.md, or none: as `landed`, its path there. @param {unknown} path @param {string | undefined} landed */
export async function sourceLine(path, landed, { communityOnly = false } = {}) {
  if (typeof path !== 'string' || !landed) return [];
  const from = (await readCatalog()).items[path]?.from;
  // A Community author can supply a credit even without publishing a licence. A web bookmark is private.
  if (!from?.credit || (!from.community && (communityOnly || !from.license))) return [];
  const licence = from.license && /^https?:/.test(from.license) ? from.license : '';
  return [{ of: landed, says: [`${from.credit}.`, from.page, licence].filter(Boolean).join(' ') }];
}
/** Add files and reusable bundles without inserting any timeline clips. Repeat additions reuse the project binding; `as`:
 * a sound said to be the film's music, or an effect, which one taken before as something else is taken again for. */
export async function addLibraryAsset(
  /** @type {string} */ root,
  /** @type {unknown} */ source,
  /** @type {unknown} */ mode,
  /** @type {unknown} */ role = undefined,
) {
  if (typeof source !== 'string' || !source.startsWith('saved/'))
    throw new HttpError(400, 'A file from the personal library.');
  if (mode !== 'copy' && mode !== 'link') throw new HttpError(400, 'Choose copy or link.');
  const as = role === 'music' || role === 'sfx' ? role : undefined;
  return editBindings(async () => {
    let catalog = await assetCatalog();
    if (!catalog.items[source]) { await catalogListing(parentOf(source)); catalog = await assetCatalog(); }
    const meta = catalog.items[source];
    if (!meta) throw new HttpError(404, 'Asset not found.');
    const bindings = await bindingsOf(root);
    const existing = bindings.find((binding) => binding.assetId === meta.id);
    if (existing && await takenPresent(root, existing.taken) && (!as || !('path' in existing.taken) || existing.taken.path.startsWith(`assets/audio/${as}/`))) return existing;
    const taken = await takeSaved(root, source, { mode, as });
    const binding = { assetId: meta.id, source, mode, taken };
    const file = join(root, TOOL_DIR, 'library-assets.json');
    await mkdir(join(root, TOOL_DIR), { recursive: true });
    await writeAtomic(
      file,
      JSON.stringify({ version: 1, bindings: [...bindings.filter((b) => b.assetId !== meta.id), binding] }),
    );
    usedMemo = null;
    return binding;
  });
}

/** What of the library one film has taken (its project's id): each library file's place, and the film's files it became
 * there (the Library page marks the first "In this film"; the chat's Assets marks the second "Library").
 * @param {unknown} projectId */
export async function projectAssets(projectId) {
  const project = (await listProjects()).find((p) => p.id === projectId && !p.missing);
  if (!project) return { items: [] };
  const catalog = await readCatalog();
  const pathOf = new Map(Object.values(catalog.items ?? {}).map((item) => [item.id, item.path]));
  const items = [];
  for (const binding of await bindingsOf(project.path)) {
    const path = pathOf.get(binding.assetId) ?? binding.source;
    if (path) items.push({ path, taken: takenPaths(binding.taken) });
  }
  return { items };
}

/** Known additions and timeline uses, read only for the selected asset. */
export async function assetUsage(/** @type {unknown} */ source) {
  const meta = typeof source === 'string' ? (await readCatalog()).items[source] : null;
  if (!meta) return { projects: [] };
  const projects = [];
  for (const project of await listProjects()) {
    if (project.missing) continue;
    const binding = (await bindingsOf(project.path).catch(() => /** @type {Binding[]} */ ([]))).find((b) => b.assetId === meta.id);
    if (!binding) continue;
    const paths = new Set(takenPaths(binding.taken));
    /* how many times the project's documents play it (the film's clips: plugin-hooks.mjs played) */
    const uses = (await playedByPlugins(project.path)).filter((use) => paths.has(use.path)).length;
    projects.push({ id: project.id, name: project.name, uses, mode: binding.mode, present: await takenPresent(project.path, binding.taken) });
  }
  return { projects };
}
