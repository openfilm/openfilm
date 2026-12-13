// @ts-check
/** The library's record, kept with Saved: each file's identity (what a project took from it remembers it by) and the
 * folders seen last. File bytes remain under Saved's existing access rules. */
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, readlink, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, isAbsolute, join } from 'node:path';
import { libraryRoot, libraryRel, libraryBundleEntry, listLibrary, takeSaved } from './saved.mjs';
import { kindOf, readable, relink } from './files.mjs';
import { writeAtomic } from './atomic.mjs';
import { HttpError } from './http.mjs';
import { listProjects, TOOL_DIR } from './projects.mjs';
import { playedByPlugins } from './plugin-hooks.mjs';

/** What the library knows of a file of it: its identity (what a project took from it remembers it by), and what the
 * person said of it (its tags, its stars, a note).
 * @typedef {{ id: string, path: string, tags?: string[], rating?: number, note?: string }} AssetMeta */
/** A collection of the library: files gathered by hand (their identities), or a smart one (`rule`, applied as the
 * page's filters are, on the page); `pack`: a pack of the person's own (the Library's Assets).
 * @typedef {{ id: string, name: string, ids: string[], rule?: Record<string, unknown>, pack?: boolean, createdAt: string }} Collection */
/** @typedef {Awaited<ReturnType<typeof listLibrary>>} Listing */
/** `folderIds`: a folder's identity by its place, given the first time it is starred (its star is kept by it, as a
 * file's is by its item's), following it as it moves.
 * @typedef {{ version: 1, items: Record<string, AssetMeta>, snapshot: Listing | null, collections?: Collection[], folderIds?: Record<string, string> }} Catalog */
/** @returns {Catalog} */
const empty = () => ({ version: 1, items: {}, snapshot: null });
const beneath = (/** @type {string} */ path, /** @type {string} */ parent) =>
  path === parent || path.startsWith(`${parent}/`);
const catalogFile = async () => join(await libraryRoot(), '.openfilm-library.json');
/** @type {{ file: string; mtime: number; size: number; catalog: Catalog; json: string } | null} */
let memo = null;
/** @returns {Promise<Catalog>} */
async function readCatalog() {
  const file = await catalogFile();
  try {
    const info = await stat(file);
    if (memo?.file === file && memo.mtime === info.mtimeMs && memo.size === info.size) return memo.catalog;
    const raw = JSON.parse(await readFile(file, 'utf8'));
    if (raw.version !== 1 || !raw.items) return empty();
    memo = { file, mtime: info.mtimeMs, size: info.size, catalog: raw, json: JSON.stringify(raw) };
    return raw;
  } catch { return empty(); }
}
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
    const previous = await readCatalog();
    const catalog = structuredClone(previous);
    const before = memo?.catalog === previous ? memo.json : JSON.stringify(previous);
    const result = await run(catalog);
    const after = JSON.stringify(catalog);
    if (after !== before) {
      const file = await catalogFile();
      await writeAtomic(file, `${after}\n`);
      const info = await stat(file);
      memo = { file, mtime: info.mtimeMs, size: info.size, catalog, json: after };
    }
    return result;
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
  await update(async catalog => {
    const snapshot = catalog.snapshot ?? emptyListing();
    for (const entry of entries) {
      if (!entry) continue;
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
  await update(async catalog => { const snapshot = catalog.snapshot ?? emptyListing(); if (!snapshot.folders.includes(path)) snapshot.folders.push(path); catalog.snapshot = snapshot; });
}

/** @param {string} path */
export async function forgetLibraryPath(path) {
  await update(async catalog => { if (!catalog.snapshot) return; catalog.snapshot.files = catalog.snapshot.files.filter(file => !beneath(file.path, path)); catalog.snapshot.folders = catalog.snapshot.folders.filter(folder => !beneath(folder, path)); catalog.snapshot.links = Object.fromEntries(Object.entries(catalog.snapshot.links).filter(([link]) => !beneath(link, path))); });
}

/** Read exactly one requested directory, or an explicitly requested search. Aggregate views use the visited index.
 * @param {string} [at] @param {string} [view] @param {string} [query] */
export async function catalogListing(at = '', view = '', query = '') {
  const rel = libraryRel(at);
  const scope = rel ? `saved/${rel}` : 'saved';
  let currentMissing = false;
  /* `all`: every file under the place, however deep (the desktop library page's "All" and its kinds), read afresh; and,
     each of every file too: `unused` (taken into no project), `duplicates` (the same bytes more than once),
     `collection:<id>` (gathered by hand), `tag:<tag>` */
  const collection = view.startsWith('collection:') ? view.slice('collection:'.length) : null;
  const tagged = view.startsWith('tag:') ? view.slice('tag:'.length) : null;
  const all = view === 'all' || view === 'unused' || view === 'duplicates' || Boolean(collection) || Boolean(tagged);
  const catalog = view && !all ? await readCatalog() : await update(async catalog => {
    const previous = catalog.snapshot ?? emptyListing();
    const live = await listLibrary({ at, known: previous, recursive: Boolean(query.trim()) || all });
    currentMissing = live.missing;
    const livePaths = new Set([...live.files.map(file => file.path), ...live.folders]);
    const removed = live.missing ? [] : [...previous.files.map(file => file.path), ...previous.folders].filter(path => parentOf(path) === scope && !livePaths.has(path));
    const keep = (/** @type {string} */ path) => !removed.some(root => beneath(path, root));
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
    Object.assign(links, live.links);
    const source = Object.keys(links).filter(path => beneath(scope, path) && dirs.has(path)).sort((a, b) => a.length - b.length)[0];
    if (source) links[source] = { to: links[source].to, ...(live.missing ? { missing: true } : {}) };
    catalog.snapshot = { ...live, files: [...files.values()], folders: [...dirs], links, at: 'saved', missing: false, made: [] };
    return catalog;
  });
  const snapshot = catalog.snapshot ?? emptyListing();
  const sourceRoots = Object.keys(snapshot.links).filter(path => snapshot.folders.includes(path)).filter(path => !Object.keys(snapshot.links).some(parent => parent !== path && snapshot.folders.includes(parent) && beneath(path, parent)));
  const inScope = (/** @type {string} */ path) => query.trim() ? beneath(path, scope) : parentOf(path) === scope;
  const named = (/** @type {string} */ path) => !query.trim() || path.split('/').at(-1)?.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
  let files = snapshot.files.filter(file => {
    if (view === 'computer' || view === 'recent') return true;
    if (all) return beneath(file.path, scope) && named(file.path);
    return inScope(file.path) && named(file.path);
  });
  if (view === 'computer' || view === 'recent') files = files.sort((a, b) => b.added - a.added || b.mtime - a.mtime).slice(0, 40);
  const idOf = (/** @type {string} */ path) => catalog.items[path]?.id;
  if (collection) { const ids = new Set(catalog.collections?.find((c) => c.id === collection)?.ids ?? []); files = files.filter((file) => ids.has(idOf(file.path) ?? '')); }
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
  const visible = new Set(files.map(file => file.path));
  const links = Object.fromEntries(Object.entries(snapshot.links).filter(([path]) => sourceRoots.includes(path) || visible.has(path)));
  return {
    ...snapshot, files, folders: [...dirs], made: [...dirs], links, at: scope, missing: currentMissing, ...(dupes ? { dupes } : {}),
    scanned: view && !all ? [] : [scope],
    catalog: { items: Object.fromEntries(files.flatMap(file => catalog.items[file.path] ? [[file.path, catalog.items[file.path]]] : [])) },
  };
}

/** A tag as it is kept: its words, single-spaced, 40 characters at most. */
const cleanTag = (/** @type {unknown} */ tag) => String(tag ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
/** A collection's name as it is kept. */
const cleanName = (/** @type {unknown} */ name) => String(name ?? '').trim().replace(/\s+/g, ' ').slice(0, 80);
const RULE_KEYS = ['kind', 'minRating', 'tags', 'orientation', 'duration', 'starred', 'unused', 'query'];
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
  const files = catalog.snapshot?.files ?? [];
  const live = new Set(files.map((file) => file.path));
  const known = Object.values(catalog.items).filter((item) => live.has(item.path));
  const ids = new Set(known.map((item) => item.id));
  const pathOf = new Map(known.map((item) => [item.id, item.path]));
  const counts = new Map();
  for (const item of known) for (const tag of item.tags ?? []) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return {
    tags: [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    collections: (catalog.collections ?? []).map((c) => (c.rule ? { id: c.id, name: c.name, rule: c.rule, createdAt: c.createdAt }
      : { id: c.id, name: c.name, ids: c.ids.filter((id) => ids.has(id)), count: c.ids.filter((id) => ids.has(id)).length, createdAt: c.createdAt,
        /* a pack of the person's own, with its first file (its cover) */
        ...(c.pack ? { pack: true, first: c.ids.map((id) => pathOf.get(id)).find(Boolean) } : {}) })),
    total: { files: files.length, bytes: files.reduce((n, file) => n + (Number(file.size) || 0), 0) },
  };
}

/** What the person says of files of the library, many at once: tags added, taken off or set; stars (0 none); a note. */
export async function editAssets(/** @type {unknown} */ body) {
  const { paths, tags, rating, note } = /** @type {{ paths?: unknown, tags?: { add?: unknown, remove?: unknown, set?: unknown }, rating?: unknown, note?: unknown }} */ (body ?? {});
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
/** @type {{ at: number, ids: Set<string> } | null} */
let usedMemo = null;
async function usedAssetIds() {
  if (usedMemo && Date.now() - usedMemo.at < 10_000) return usedMemo.ids;
  const ids = new Set();
  for (const project of await listProjects()) {
    if (project.missing) continue;
    for (const binding of await bindingsOf(project.path)) ids.add(binding.assetId);
  }
  usedMemo = { at: Date.now(), ids };
  return ids;
}

/* the same bytes: files of one size, then the same first and last 64 KB (and size); each file of a group by its key */
const HEAD = 64 * 1024;
async function fingerprint(/** @type {string} */ file, /** @type {number} */ size) {
  const handle = await open(file, 'r');
  try {
    const hash = createHash('sha1').update(String(size));
    const head = Buffer.alloc(Math.min(HEAD, size));
    await handle.read(head, 0, head.length, 0);
    hash.update(head);
    if (size > HEAD) { const tail = Buffer.alloc(Math.min(HEAD, size - HEAD)); await handle.read(tail, 0, tail.length, size - tail.length); hash.update(tail); }
    return hash.digest('hex');
  } finally { await handle.close(); }
}
async function duplicatesOf(/** @type {{ path: string, size?: number }[]} */ files) {
  const root = await libraryRoot();
  const bySize = new Map();
  for (const file of files) { const size = Number(file.size) || 0; if (size > 0) bySize.set(size, [...(bySize.get(size) ?? []), file]); }
  /** @type {Record<string, string>} */
  const groups = {};
  for (const [size, same] of bySize) {
    if (same.length < 2) continue;
    const byPrint = new Map();
    for (const file of same) {
      const print = await fingerprint(join(root, libraryRel(file.path)), size).catch(() => null);
      if (print) byPrint.set(print, [...(byPrint.get(print) ?? []), file.path]);
    }
    for (const [print, paths] of byPrint) if (paths.length > 1) for (const path of paths) groups[path] = print;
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
 * made the first time one not yet seen is asked for; a folder's the first time it is starred).
 * @param {unknown} path
 */
export async function savedStarKey(path) {
  if (typeof path !== 'string' || !path.startsWith('saved/')) throw new HttpError(400, 'A file or folder from the personal library.');
  let catalog = await readCatalog();
  if (!catalog.items[path] && !catalog.snapshot?.folders.includes(path)) { await catalogListing(parentOf(path)); catalog = await readCatalog(); }
  if (catalog.snapshot?.folders.includes(path)) return `saved:${catalog.folderIds?.[path] ?? await update(async (next) => ((next.folderIds ??= {})[path] ??= randomUUID()))}`;
  const meta = catalog.items[path];
  if (!meta) throw new HttpError(404, 'Asset not found.');
  return `saved:${meta.id}`;
}

/** The places of the person's own folders and files starred (the folders first). @param {readonly string[]} favorites */
export async function starredPaths(favorites) {
  const { folders, files } = await starredListing(favorites);
  return [...folders, ...files.map((file) => file.path)];
}

/** Keep each file's (and starred folder's) identity through the library's physical rename/move operation. */
export async function moveAssetCatalog(/** @type {string} */ from, /** @type {string} */ to) {
  await update(async (catalog) => {
    for (const [path, item] of Object.entries(catalog.items))
      if (beneath(path, from)) {
        const next = to + path.slice(from.length);
        catalog.items[next] = { ...item, path: next };
        delete catalog.items[path];
      }
    if (catalog.snapshot) {
      for (const file of catalog.snapshot.files)
        if (beneath(file.path, from)) file.path = to + file.path.slice(from.length);
      catalog.snapshot.links = Object.fromEntries(Object.entries(catalog.snapshot.links).map(([path, link]) => [beneath(path, from) ? to + path.slice(from.length) : path, link]));
      catalog.snapshot.folders = catalog.snapshot.folders.map((path) =>
        beneath(path, from) ? to + path.slice(from.length) : path,
      );
    }
    /* a folder starred keeps its identity at its new place */
    if (catalog.folderIds) catalog.folderIds = Object.fromEntries(Object.entries(catalog.folderIds).map(([path, id]) => [beneath(path, from) ? to + path.slice(from.length) : path, id]));
  });
  await refreshLibraryReferences(to, from);
}

/** @typedef {Awaited<ReturnType<typeof takeSaved>>} Taken */
/** @typedef {{ assetId: string, source: string, mode: 'copy' | 'link', taken: Taken }} Binding */
/** @param {string} root @returns {Promise<Binding[]>} */
async function bindingsOf(root) {
  try {
    return JSON.parse(await readFile(join(root, TOOL_DIR, 'library-assets.json'), 'utf8')).bindings ?? [];
  } catch {
    return [];
  }
}

/** Keep recorded project references connected after moving library files or reconnecting an external directory.
 * Project copies remain independent. Unavailable project files can be added again when their locations are available.
 * @param {string} to @param {string} [from]
 */
export async function refreshLibraryReferences(to, from = to) {
  return editBindings(async () => {
    const lib = await libraryRoot();
    for (const project of await listProjects()) {
      if (project.missing) continue;
      const bindings = await bindingsOf(project.path);
      let changed = false;
      for (const binding of bindings) {
        if (!beneath(binding.source, from)) continue;
        const source = to + binding.source.slice(from.length);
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
    for (const binding of await bindingsOf(root)) {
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
/** Add files and reusable bundles without inserting any timeline clips. Repeat additions reuse the project binding. */
export async function addLibraryAsset(
  /** @type {string} */ root,
  /** @type {unknown} */ source,
  /** @type {unknown} */ mode,
) {
  if (typeof source !== 'string' || !source.startsWith('saved/'))
    throw new HttpError(400, 'A file from the personal library.');
  if (mode !== 'copy' && mode !== 'link') throw new HttpError(400, 'Choose copy or link.');
  return editBindings(async () => {
    let catalog = await assetCatalog();
    if (!catalog.items[source]) { await catalogListing(parentOf(source)); catalog = await assetCatalog(); }
    const meta = catalog.items[source];
    if (!meta) throw new HttpError(404, 'Asset not found.');
    const bindings = await bindingsOf(root);
    const existing = bindings.find((binding) => binding.assetId === meta.id);
    if (existing && await takenPresent(root, existing.taken)) return existing;
    const taken = await takeSaved(root, source, { mode });
    const binding = { assetId: meta.id, source, mode, taken };
    const file = join(root, TOOL_DIR, 'library-assets.json');
    await mkdir(join(root, TOOL_DIR), { recursive: true });
    await writeAtomic(
      file,
      JSON.stringify({ version: 1, bindings: [...bindings.filter((b) => b.assetId !== meta.id), binding] }),
    );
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
    const binding = (await bindingsOf(project.path)).find((b) => b.assetId === meta.id);
    if (!binding) continue;
    const paths = new Set(takenPaths(binding.taken));
    /* how many times the project's documents play it (the film's clips: plugin-hooks.mjs played) */
    const uses = (await playedByPlugins(project.path)).filter((use) => paths.has(use.path)).length;
    projects.push({ id: project.id, name: project.name, uses, mode: binding.mode, present: await takenPresent(project.path, binding.taken) });
  }
  return { projects };
}
