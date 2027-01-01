// @ts-check
/**
 * Saved: the person's own library, one for every project, kept as a folder (src/locations.mjs savedRoot,
 * ~/Movies/OpenFilm/Saved). Anything can go in it, in folders of the person's: files of any kind, uploaded or added from
 * a project, and what Studio saves from a film, each as a folder of its own holding what it needs (a bundle):
 *
 *   <bundle>/saved.json   { version, savedAt, kind: 'clip' | 'group' | 'page', clip | clips | path, durationMs?, w?,
 *                           h?, keyframes?, whole? }   a clip as the film has it (its place, its look, the changes made in its page, the
 *                           properties it offers; no time, no id), clips saved together (each one's track from the top
 *                           one they had and `at` seconds from the first), or a page of a project with what it loads;
 *                           `keyframes`: the film's @keyframes they play, by name, so they still move where they are put
 *   <bundle>/files/…      the clip's file and what it loads (closure.mjs), at the places they had in its project, so a
 *                         page's own references still find what they name
 *   <bundle>/poster.jpg   its picture, when one could be drawn
 *
 * A bundle is named as the person reads it (its folder's name), and moved, renamed and taken away as any folder is.
 * The API names what is in the library from `saved/` (LIBRARY), as a project's media is named from `assets/`, so the
 * media pane shows both the same way. Used in a project, a thing is a copy: a file is imported into its assets/ as one
 * from the computer is (the same bytes there already are that file), a bundle's files go to `saved/<its place>/` there
 * once (taken again, what is there is used). Changing one never changes the other. A page clip saved with
 * properties (its `data-props`, lib/component-props) is a component: every clip taken from it offers them.
 */
import { existsSync, createReadStream, realpathSync } from 'node:fs';
import { copyFile, cp, lstat, mkdir, mkdtemp, readFile, readdir, readlink, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, posix, sep } from 'node:path';
import { clipKind } from '../../src/media-kind.mjs';
import { chosenFolder, inAssetFolder, savedRoot } from '../../src/locations.mjs';
import { readableLink } from '../../src/media-links.mjs';
import { HttpError } from './http.mjs';
import { addCredits } from './credits.mjs';
import { bringIn, byPath, cleanName, importFile, inProject, inside, kindOf, listingEntries, readable } from './files.mjs';
import { BUILT_IN, builtInRoot, fetchLibrary, libraryIndex } from './library.mjs';
import { fromPlugins } from './plugin-hooks.mjs';
import { activeFileSpace, requireSpace } from './file-spaces.mjs';
import { removeFile, whenFree } from './atomic.mjs';
import { ensureConfiguredSaved } from './saved-location.mjs';

/** `text` without the runs at its ends of the characters `edge` takes, one pass each way (an end-anchored regex such as `-+$` scans every run again: quadratic on a long one) */
const trimEnds = (/** @type {string} */ text, /** @type {(c: string) => boolean} */ edge) => {
  let a = 0, b = text.length;
  while (a < b && edge(text[a])) a += 1;
  while (b > a && edge(text[b - 1])) b -= 1;
  return text.slice(a, b);
};

export class SavedError extends Error {
  /** @param {string} message @param {number} status */
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

/** OpenFilm's line of words, in its library (the studio's lib/library TEXT_COMPONENT). */
export const TEXT_COMPONENT = 'text/text';
/** The fonts a person added to a project for its lines of words (project-fonts addTextFont): its own, never the library's. */
export const TEXT_OWN_FONTS = 'fonts/own.css';
/**
 * A filter of the library on a track of its own (the studio's lib/library FILTER_LAYER): its see-through page, taken
 * into a project under the filter's own name (`saved/openfilm/filters-warm-film/`), the clip's style grading what is
 * under it.
 */
export const FILTER_LAYER = 'filters/layer';
const VERSION = 2;
/** What the API calls the library's top folder: its paths are `saved/<place in the library>`. */
export const LIBRARY = 'saved';
/** The file that makes a folder of the library a bundle. */
const BUNDLE = 'saved.json';

/**
 * The library's folder, made when it is not there yet. It is the person's own media (Mine): what they save comes to its
 * top, and they make their folders in it.
 */
export async function libraryRoot() {
  const root = savedRoot();
  if (!process.env.OPENFILM_SAVED && chosenFolder('savedFolder')) {
    if (!await ensureConfiguredSaved(root)) throw new HttpError(409, `The asset library is unavailable at ${root}. Reconnect its disk and try again.`);
  } else {
    await mkdir(root, { recursive: true });
  }
  return root;
}

/** A library path (`saved/<rel>`, `saved` for the top) as its place in the library ('' for the top). */
export function libraryRel(/** @type {unknown} */ path) {
  if (path === LIBRARY || path === '') return '';
  if (typeof path !== 'string' || !path.startsWith(`${LIBRARY}/`)) throw new SavedError('a place in Saved, please', 400);
  return path.slice(LIBRARY.length + 1);
}

/** A place in the library as the API names it. */
export const libraryPath = (/** @type {string} */ rel) => (rel ? `${LIBRARY}/${rel}` : LIBRARY);

/**
 * The library as the media pane lists a project's media (files.mjs listFiles): its files and folders, any depth, by
 * their `saved/` paths. A bundle is one entry, of the kind of its (top) file, with what it is in `saved`.
 */
/**
 * Read one directory. Recursive reads are reserved for an explicit search; directory links are never traversed
 * merely because they appear in a listing. Known link kinds avoid stat/realpath calls into unopened NAS folders.
 * @param {{ at?: string; recursive?: boolean; skipFolder?: string; known?: { folders: string[]; files: { path: string; kind: string; size: number; mtime: number; added: number; saved?: object }[]; links: Record<string, { to: string; missing?: true }> } | null }} [options]
 */
export async function listLibrary({ at = '', recursive = false, skipFolder, known = null } = {}) {
  const root = await libraryRoot();
  const rel = libraryRel(at);
  /** @type {{ path: string, kind: string, size: number, mtime: number, added: number, saved?: object }[]} */ const files = [];
  /** @type {string[]} */ const folders = [];
  /** @type {Record<string, { to: string, missing?: true }>} */ const links = {};
  const knownFolders = new Set(known?.folders ?? []);
  // Only a symbolic link needs its previous file entry. Most local walks see none.
  /** @type {Map<string, typeof files[number]> | undefined} */
  let knownFiles;
  let missing = false;
  const external = Object.keys(known?.links ?? {}).some(path => knownFolders.has(path) && (libraryPath(rel) === path || libraryPath(rel).startsWith(`${path}/`)));
  async function walk(/** @type {string} */ here) {
    const absDir = here ? join(root, here) : root;
    const entries = await readdir(absDir, { withFileTypes: true });
    const visit = async (/** @type {import('node:fs').Dirent} */ entry, /** @type {import('node:fs').Stats | null | undefined} */ found = undefined) => {
      if (entry.name.startsWith('.')) return;
      const path = here ? `${here}/${entry.name}` : entry.name;
      /* the folders OpenFilm keeps their subjects, boards and materials in have places of their own in Assets */
      if (inAssetFolder(path)) return;
      const key = libraryPath(path);
      const abs = join(root, path);
      if (entry.isSymbolicLink()) {
        const to = await readlink(abs).catch(() => '');
        const target = isAbsolute(to) ? to : join(dirname(abs), to);
        knownFiles ??= new Map((known?.files ?? []).map(file => [file.path, file]));
        const oldFile = knownFiles.get(key);
        const oldLink = known?.links[key];
        // App-created connections are registered at creation. Legacy unclassified links need one kind lookup.
        const info = knownFolders.has(key) || oldFile ? null : readableLink(root, abs) ? await stat(abs).catch(() => null) : null;
        const own = await lstat(abs).catch(() => null);
        links[key] = { to: target, ...(oldLink?.to === target && oldLink.missing || !oldFile && !knownFolders.has(key) && !info ? { missing: true } : {}) };
        if (knownFolders.has(key) || info?.isDirectory()) { folders.push(key); return; }
        if (own) files.push(oldFile ? { ...oldFile, added: Math.round(own.mtimeMs) } : { path: key, kind: kindOf(entry.name), size: info?.size ?? 0, mtime: Math.round((info ?? own).mtimeMs), added: Math.round(own.mtimeMs) });
        return;
      }
      if (entry.isDirectory()) {
        const bundle = external ? null : await readBundle(abs);
        if (bundle) { files.push(bundleEntry(path, bundle)); return; }
        folders.push(key);
        if (recursive && path !== skipFolder) await walk(path);
        return;
      }
      if (!entry.isFile()) return;
      const info = found === undefined ? await stat(abs).catch(() => null) : found;
      if (info) files.push({ path: key, kind: kindOf(entry.name), size: info.size, mtime: Math.round(info.mtimeMs), added: Math.round(info.birthtimeMs || info.mtimeMs) });
    };
    if (recursive) {
      for await (const { entry, info } of listingEntries(absDir, entries)) await visit(entry, info);
      return;
    }
    let next = 0;
    const worker = async () => { while (next < entries.length) await visit(entries[next++]); };
    await Promise.all(Array.from({ length: Math.min(8, entries.length) }, worker));
  }
  try { if (rel) await stat(readable(root, rel)); await walk(rel); }
  catch (error) {
    const code = /** @type {NodeJS.ErrnoException} */ (error).code;
    if (!['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'EIO', 'ENOTCONN', 'ESTALE'].includes(code ?? '') && !Object.keys(known?.links ?? {}).some(path => libraryPath(rel) === path || libraryPath(rel).startsWith(`${path}/`))) throw error;
    missing = true;
  }
  files.sort(byPath);
  folders.sort();
  return { files, folders, made: folders, pages: [], links, at: libraryPath(rel), missing };
}

/**
 * The files a page of the project at `root` needs: it and what it loads, as the plugins on read it (their server code's
 * `needs(root, path)`: the film library reads it as the film would); the page alone when none says.
 * @param {string} root @param {string} rel @returns {Promise<string[]>}
 */
async function pageNeeds(root, rel) {
  for (const { value } of await fromPlugins('needs')) {
    const files = typeof value === 'function' ? await value(root, rel) : null;
    if (Array.isArray(files)) return files.includes(rel) ? files : [rel, ...files];
  }
  return [rel];
}

/**
 * What is taken from Saved into the project at `root`, as the plugins on fit it there (their server code's
 * `taken(root, taken)`: the film library gives the @keyframes it plays names free in the film); as it is when none does.
 * @template T @param {string} root @param {T} taken @returns {Promise<T>}
 */
async function takenByPlugins(root, taken) {
  let out = taken;
  for (const { value } of await fromPlugins('taken')) if (typeof value === 'function') out = await value(root, out) ?? out;
  return out;
}

/** A bundle's saved.json, or null when the folder is no bundle. @param {string} dir */
async function readBundle(dir) {
  const raw = await readFile(join(dir, BUNDLE), 'utf8').catch(() => null);
  if (!raw) return null;
  let item;
  try { item = JSON.parse(raw); } catch { return null; }
  if (!item || typeof item !== 'object') return null;
  /* a page of a project was 'file' before */
  if (item.kind === 'file') item.kind = 'page';
  if (item.kind === 'clip' && typeof item.clip?.src === 'string') return item;
  if (item.kind === 'group' && Array.isArray(item.clips) && item.clips.length && item.clips.every((/** @type {any} */ c) => typeof c?.clip?.src === 'string')) return item;
  if (item.kind === 'page' && typeof item.path === 'string') return item;
  return null;
}

/** Its main file: the clip's, a group's top one, the page. */
const mainOf = (/** @type {any} */ item) => (item.kind === 'clip' ? item.clip.src : item.kind === 'group' ? item.clips[0].clip.src : item.path);

/** A bundle as the listing shows it. @param {string} rel @param {any} item */
function bundleEntry(rel, item) {
  const kind = kindOf(mainOf(item));
  /* a page saved, or a page clip: where its page is in the library, and how its clip had it (its size, the changes
     made in it), so the media pane's viewer plays it as the film did */
  const clip = item.kind === 'clip' && kind === 'page' ? item.clip : null;
  const size = clip?.size?.w > 0 && clip?.size?.h > 0 ? { w: clip.size.w, h: clip.size.h } : null;
  /* a component: how many properties it offers (its clip's data-props) */
  const props = (() => {
    try { const list = JSON.parse(item.kind === 'clip' ? item.clip.attrs?.['data-props'] ?? '[]' : '[]'); return Array.isArray(list) ? list.length : 0; } catch { return 0; }
  })();
  const overrides = Array.isArray(clip?.overrides) && clip.overrides.some((/** @type {any} */ o) => o && typeof o === 'object' && 'at' in o) ? clip.overrides : null;
  const num = (/** @type {unknown} */ v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : undefined);
  const savedAt = Date.parse(item.savedAt) || 0;
  const saved = {
    kind: item.kind,
    ...(item.kind === 'group' ? { count: item.clips.length } : {}),
    ...(props ? { props } : {}),
    ...(num(item.durationMs) ? { durationMs: num(item.durationMs) } : {}),
    ...(num(item.w) ? { w: num(item.w) } : {}),
    ...(num(item.h) ? { h: num(item.h) } : {}),
    ...(kind === 'page' && item.kind !== 'group' ? { page: `${rel}/files/${mainOf(item)}` } : {}),
    /* a clip of a sound, a video or a picture: its file, by its `saved/` path, which the pane plays and pictures */
    ...(item.kind === 'clip' && ['audio', 'video', 'image'].includes(kind) ? { file: libraryPath(`${rel}/files/${mainOf(item)}`) } : {}),
    ...(size ? { size } : {}),
    ...(overrides ? { overrides } : {}),
  };
  return { path: libraryPath(rel), kind: kind === 'page' ? 'page' : kind, size: 0, mtime: savedAt, added: savedAt, saved };
}

/** Describe an explicitly created/copied bundle without scanning any of its dependency folders. */
export async function libraryBundleEntry(/** @type {string} */ path) {
  const rel = libraryRel(path);
  const bundle = await readBundle(join(await libraryRoot(), rel));
  return bundle ? bundleEntry(rel, bundle) : null;
}

/** A bundle's picture, or null. */
export async function bundlePoster(/** @type {unknown} */ path) {
  const root = await libraryRoot();
  const file = join(inside(root, libraryRel(path)), 'poster.jpg');
  return existsSync(file) ? file : null;
}

/** A name that is free in folder `dir`: `name`, else `name 2`, `name 3`… */
function freeName(/** @type {string} */ dir, /** @type {string} */ name, ext = '') {
  for (let n = 1; ; n++) {
    const candidate = (n === 1 ? name : `${name} ${n}`) + ext;
    if (!existsSync(join(dir, candidate))) return candidate;
  }
}

/**
 * A new bundle in the library folder `into` ('' its top), named `name` (a number after it when taken): `files` of
 * project `root` copied in, what it is written, its picture drawn. Returns its path.
 * @param {string} root @param {string[]} files @param {Record<string, unknown>} about @param {string} name @param {string} into
 * @param {(() => Promise<Buffer | null>) | null} poster
 */
export async function keepBundle(root, files, about, name, into, poster) {
  const lib = await libraryRoot();
  const parent = into ? inside(lib, into) : lib;
  await mkdir(parent, { recursive: true });
  const folder = freeName(parent, cleanName(name) || 'Saved');
  const dir = join(parent, folder);
  await mkdir(join(dir, 'files'), { recursive: true });
  for (const rel of files) {
    const to = join(dir, 'files', rel);
    await mkdir(dirname(to), { recursive: true });
    await copyFile(readable(root, rel), to);
  }
  const picture = poster ? await poster().catch(() => null) : null;
  if (picture) await writeFile(join(dir, 'poster.jpg'), picture);
  await writeFile(join(dir, BUNDLE), `${JSON.stringify({ version: VERSION, ...about, savedAt: new Date().toISOString() }, null, 2)}\n`);
  return libraryPath(into ? `${into}/${folder}` : folder);
}

/** Sizes as asked, when they are some. */
export const bundleSizes = (/** @type {{ durationMs?: number, w?: number, h?: number }} */ o) => Object.fromEntries(
  /** @type {const} */ (['durationMs', 'w', 'h']).flatMap((k) => (typeof o[k] === 'number' && Number.isFinite(o[k]) && /** @type {number} */ (o[k]) > 0 ? [[k, Math.round(/** @type {number} */ (o[k]))]] : [])),
);

/**
 * `whole`: clips saved together to go in as one where they are taken (a preset), said in the bundle as `whole: true`.
 * @typedef {{ name?: string, into?: string, durationMs?: number, w?: number, h?: number, whole?: boolean,
 *   poster?: (clip: Record<string, unknown> & { src: string }) => Promise<Buffer | null> }} SaveOptions
 */

/**
 * Saves the file `rel` of the project at `root` into the library: a page as a bundle, with what it loads; any other
 * file as itself (the same bytes there already are that file). Returns its path.
 * @param {string} root @param {string} rel @param {Omit<SaveOptions, 'poster'> & { poster?: () => Promise<Buffer | null> }} [o]
 */
export async function saveFile(root, rel, o = {}) {
  const save = await prepareSaveFile(root, rel, o);
  return save();
}

/**
 * Resolve every source before publishing the first item in a batch. Keep the
 * copy lazy so a bad file or page dependency leaves its valid siblings alone.
 * @param {string} root @param {string} rel @param {Omit<SaveOptions, 'poster'> & { poster?: () => Promise<Buffer | null> }} [o]
 */
export async function prepareSaveFile(root, rel, o = {}) {
  if (typeof rel !== 'string' || !rel || rel.startsWith('/') || rel.split('/').includes('..')) throw new SavedError('a file of the project, please', 400);
  const source = inProject(root, rel);
  const info = source ? await stat(source).catch(() => null) : null;
  if (!source || !info?.isFile()) throw new SavedError('That file is not in the project any more.', 404);
  if (!info.size) throw new SavedError('the file is empty', 400);
  const into = libraryRel(o.into ?? LIBRARY);
  if (clipKind(rel) === 'page') {
    const files = await pageNeeds(root, rel);
    if (!files.includes(rel)) files.unshift(rel);
    const name = o.name?.trim() || rel.split('/').pop()?.replace(/\.[^.]+$/, '') || rel;
    for (const file of files) {
      if (!(await stat(readable(root, file)).catch(() => null))?.isFile()) throw new SavedError('A file of that page is missing.', 404);
    }
    return () => keepBundle(root, files, { kind: 'page', path: rel, ...bundleSizes(o) }, name, into, o.poster ?? null);
  }
  if (!cleanName(basename(rel))) throw new SavedError('a name, please', 400);
  return async () => {
    const lib = await libraryRoot();
    const { path } = await importFile(lib, into ? `${into}/${basename(rel)}` : basename(rel), createReadStream(source));
    return libraryPath(path);
  };
}

/**
 * A thing of OpenFilm's library or a Community pack (`openfilm/<its place>`, fetched first when it has to be) copied
 * into the person's library folder `into` ('' its top): a file as itself, a page (a bundle) with what it loads, as it is
 * kept there, under its own name or `as` (a file's, its extension kept). A look or a line's style is no file: refused.
 * Returns its place in the library.
 * @param {unknown} from @param {string} into @param {unknown} [as]
 */
export async function copyFromLibrary(from, into, as) {
  const rel = typeof from === 'string' && from.startsWith(`${BUILT_IN}/`) ? from.slice(BUILT_IN.length + 1) : '';
  if (!rel || rel.split('/').some((part) => !part || part === '..' || part === '.')) throw new SavedError('a thing of the library, please', 400);
  const at = (await fetchLibrary(rel)) ?? readable(builtInRoot(), rel);
  const info = await stat(at).catch(() => null);
  if (!info) throw new SavedError('That is not in the library, or could not be fetched.', 404);
  if (info.isDirectory() && !(await readBundle(at))) throw new SavedError('That cannot be kept in a folder: put it in a film, then save it from there.', 409);
  const lib = await libraryRoot();
  const parent = into ? inside(lib, into) : lib;
  await mkdir(parent, { recursive: true });
  /* `as`: the name it is kept under (a media file of the Community's, by its name), its extension kept */
  const named = typeof as === 'string' && cleanName(as) && info.isFile() ? `${cleanName(as)}${posix.extname(at)}` : basename(at);
  const name = freeName(parent, named);
  await cp(at, join(parent, name), { recursive: true });
  const dest = into ? `${into}/${name}` : name;
  if (info.isFile() && rel.startsWith('community/')) {
    const { items, packs } = /** @type {Pick<import('./community-library.mjs').Catalog, 'items' | 'packs'>} */ (libraryIndex());
    const item = items.find((it) => it.id === rel);
    if (item) await rememberCredit(dest, item, packs.find((p) => p.id === item.group));
  }
  return dest;
}

const PACK_ON_ITS_WAY = '.openfilm-pack-';
/** The folders of packs whose copying was cut short (the app closed, the power gone), a day later. @param {string} parent */
async function sweepPacks(parent) {
  for (const entry of await readdir(parent, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory() || !entry.name.startsWith(PACK_ON_ITS_WAY)) continue;
    const at = join(parent, entry.name);
    const info = await stat(at).catch(() => null);
    if (info && Date.now() - info.mtimeMs > 24 * 3_600_000) await rm(at, { recursive: true, force: true }).catch(() => {});
  }
}

/** A name somebody else gave, as every system takes it: Windows opens no folder ending in a dot or named as a device. */
function anywhere(/** @type {string} */ name) {
  const clean = cleanName(name).replace(/[. ]+$/, '');
  return /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(clean) ? `_${clean}` : clean;
}

/**
 * A pack of the Community's media (footage, pictures, recordings) kept as a folder of the person's own: a new folder at
 * the top of the active file space, named after the pack, with each of its files fetched and copied in under its name
 * (in `lang`, else English). Each section gets its own subfolder. Make the folder visible only once all its files
 * have arrived so a retry after a failed download does not leave half a pack in the library.
 * @param {unknown} packId @param {unknown} lang
 */
export async function savePack(packId, lang) {
  const index = /** @type {Pick<import('./community-library.mjs').Catalog, 'items' | 'packs'>} */ (libraryIndex());
  const pack = index.packs.find((p) => p.id === packId);
  if (!pack || pack.retired) throw new SavedError('There is no such pack.', 404);
  const said = (/** @type {Record<string, string>} */ words) => (typeof lang === 'string' && words[lang]) || words.en || Object.values(words)[0] || '';
  const files = (pack.items ?? []).map((id) => index.items.find((it) => it.id === id)).filter((it) => it?.kind === 'file');
  if (!files.length) throw new SavedError('That pack has no media to keep in a folder.', 409);
  const lib = await libraryRoot();
  const space = await activeFileSpace(lib);
  await requireSpace(lib, space.dir);
  const parent = join(lib, space.dir);
  await sweepPacks(parent);
  const dir = await mkdtemp(join(parent, PACK_ON_ITS_WAY));
  const copies = [];
  let name;
  try {
    const sections = new Map();
    for (const section of pack.sections ?? []) {
      const folder = freeName(dir, anywhere(said(section.name)) || section.id);
      await mkdir(join(dir, folder));
      for (const id of section.items) sections.set(id, folder);
    }
    for (const item of files) {
      if (!item) continue;
      const at = await fetchLibrary(item.id);
      if (!at) throw new SavedError('A file of that pack could not be fetched: check the connection and try again.', 502);
      const folder = sections.get(item.id) ?? '';
      const file = freeName(join(dir, folder), anywhere(said(item.name)) || 'Media', posix.extname(item.id));
      const path = posix.join(folder, file);
      await copyFile(at, join(dir, path));
      copies.push({ item, path });
    }
    name = posix.join(space.dir, freeName(parent, anywhere(said(pack.name)) || 'Media'));
    /* on Windows a scanner may still be reading what was just written */
    const to = join(lib, name);
    await whenFree(() => rename(dir, to));
  } catch (error) {
    await removeFile(dir, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
  for (const { item, path } of copies) await rememberCredit(`${name}/${path}`, item, pack);
  return name;
}

/** A place made a name a page's address takes as it is, part by part. */
export const placeName = (/** @type {string} */ rel) => rel.split('/').map((part) => trimEnds(part.normalize('NFKC').replace(/[^\p{L}\p{N}._-]+/gu, '-'), (c) => c === '-') || 'saved').join('/');

/**
 * `files` (places in folder `from`) copied to the same places in folder `to`. A file there already (copied before,
 * maybe changed since in that project) stays as it is.
 * @param {string} from @param {string[]} files @param {string} to
 */
export async function copyIn(from, files, to, fresh = false) {
  for (const rel of files) {
    const dest = join(to, rel);
    const there = (await stat(dest).catch(() => null))?.isFile();
    /* `fresh`: one there that is not the library's as it is now is written again, but the project's own fonts */
    if (there && (!fresh || rel === TEXT_OWN_FONTS || (await readFile(dest)).equals(await readFile(join(from, rel))))) continue;
    await mkdir(dirname(dest), { recursive: true });
    await copyFile(join(from, rel), dest);
  }
}

/**
 * What a project needs to use a thing of the library (`path`, a `saved/` path, or an `openfilm/` one for a thing of
 * OpenFilm's own library, library.mjs): a file imported into its assets/ (as one from the computer is), or a bundle's
 * files copied to `saved/<its place>/` there (a file there already is kept as it is, but OpenFilm's line of words) and
 * the clip, a group's clips or the page, with their files' places there. OpenFilm's things go to `saved/openfilm/<its place, one name>/`.
 * `film`: the project whose film it is for, when `root` is not it (tried.mjs: tried on the film, nothing credited).
 * `as`: what a file of the person's that is heard is for in the film (SOUND_PLACES): a film tells its music by where it is.
 * @param {string} root @param {unknown} path
 * @param {{ mode?: 'copy' | 'link' | 'auto', film?: string, as?: 'music' | 'sfx' | undefined }} [options]
 * @returns {Promise<{ clip: Record<string, unknown> & { src: string }, keyframes?: Record<string, string> } | { clips: { track: number, at: number, clip: Record<string, unknown> & { src: string } }[], keyframes?: Record<string, string> } | { path: string }>}
 */
export async function takeSaved(root, path, options = {}) {
  const taken = await takeOnce(root, path, options);
  if (!options.film) await creditTaken(root, path);
  return taken;
}

/**
 * Keep the supplied credit. For CC BY, include the source and licence even when the catalog has no custom credit.
 * Record changes separately when editing the work. An import alone tells us nothing about those changes.
 * @param {string} root @param {unknown} path
 */
export async function creditTaken(root, path) {
  if (typeof path !== 'string' || !path.startsWith(`${BUILT_IN}/community/`)) return;
  const rel = path.slice(BUILT_IN.length + 1);
  const { items, packs } = /** @type {Pick<import('./community-library.mjs').Catalog, 'items' | 'packs'>} */ (libraryIndex());
  const item = items.find((it) => it.id === rel);
  if (!item) return;
  const pack = packs.find((p) => p.id === item.group);
  const source = communityCredit(item, pack);
  if (!source) return;
  const of = `${creditText(item.name.en ?? item.cid ?? rel)} (${item.cid ?? rel})`;
  let says = source.credit;
  for (const link of [source.page, source.license === CC_BY ? CC_BY : null]) {
    if (link && !says.split(/\s+/).includes(link)) says += ` ${link}`;
  }
  await addCredits(root, [{ of, says }]);
}

const CC_BY = 'https://creativecommons.org/licenses/by/4.0/';
/** Community metadata is text, not markup in a project's shared Markdown file. */
const creditText = (/** @type {string} */ text) => text.replace(/\s+/g, ' ').trim().replace(/[\\`*\[\]<>~|]/g, '\\$&');

/** Only copy public links to the credits, never a signed URL or one containing credentials. */
function sourcePage(/** @type {unknown} */ url) {
  if (typeof url !== 'string' || !/^https?:\/\/[^\s<>`\\\[\]]+$/i.test(url) || !URL.canParse(url)) return null;
  const link = new URL(url);
  if (link.username || link.password) return null;
  for (const key of [...link.searchParams.keys(), ...new URLSearchParams(link.hash.slice(1)).keys()]) {
    if (/(?:token|secret|password|credential|signature|api[-_]?key|^key$|^sig$|^auth$)/i.test(key)) return null;
  }
  return link.href;
}

/** @param {import('./community-library.mjs').Item} item @param {import('./community-library.mjs').Pack | undefined} pack */
function communityCredit(item, pack) {
  const license = item.license ?? pack?.license;
  const credit = item.credit?.trim();
  if (!credit && license !== 'CC-BY-4.0') return null;
  const by = `@${item.by}`;
  const line = creditText(`${credit || by}${license ? ` — ${license}` : ''}`);
  if (license !== 'CC-BY-4.0') return { by, credit: line, license };
  /* Share uses the same address for individual items and packs (work-links.ts). */
  const page = sourcePage(item.source?.url) ?? (pack ? `https://openfilm.dev/packs/${pack.id.split('/').map(encodeURIComponent).join('/')}` : undefined);
  return { by, credit: line, page, license: CC_BY };
}

/** Keep the credit on media saved to the personal library for later import (asset-library.mjs sourceLine).
 * @param {string} path @param {import('./community-library.mjs').Item} item @param {import('./community-library.mjs').Pack | undefined} pack */
async function rememberCredit(path, item, pack) {
  const source = communityCredit(item, pack);
  const picture = item.media === 'image' || item.media === 'video';
  if (!source && !picture) return;
  const { noteSource } = await import('./asset-library.mjs');
  await noteSource(libraryPath(path), source ? { ...source, community: true } : undefined, picture ? item.id : undefined);
}

/** Where a project keeps a sound that is said to be music, or an effect (film-doc.mjs soundRole reads it so). */
const SOUND_PLACES = { music: 'assets/audio/music', sfx: 'assets/audio/sfx' };

/** takeSaved's taking, before its credit. @param {string} root @param {unknown} path @param {{ mode?: 'copy' | 'link' | 'auto', film?: string, as?: 'music' | 'sfx' | undefined }} options */
async function takeOnce(root, path, options) {
  const builtIn = typeof path === 'string' && path.startsWith(`${BUILT_IN}/`);
  const lib = builtIn ? builtInRoot() : await libraryRoot();
  const rel = builtIn ? /** @type {string} */ (path).slice(BUILT_IN.length + 1) : libraryRel(path);
  if (!rel) throw new SavedError('a thing in Saved, please', 400);
  /* a filter (a look, no page of its own): the filter layer's page, under the filter's name. OpenFilm's own were
     `filters/<name>`; the Community's are any place the library lists as a look (#582: every filter is one now) */
  const filter = builtIn && rel !== FILTER_LAYER && !existsSync(inside(lib, rel)) && (/^filters\/[\w-]+$/.test(rel)
    || /** @type {{ items: { id: string, kind: string }[] }} */ (libraryIndex()).items.some((it) => it.id === rel && it.kind === 'look'));
  /* OpenFilm's own: in the package, or a published part fetched now (library.mjs) */
  const at = filter ? inside(lib, FILTER_LAYER) : (builtIn ? await fetchLibrary(rel) : null) ?? readable(lib, rel);
  const info = await stat(at).catch(() => null);
  if (!info) throw new SavedError('That is not in Saved any more.', 404);
  const place = (options.as && !builtIn && SOUND_PLACES[options.as]) || 'assets';
  if (info.isFile() && !builtIn && options.mode) {
    const [landed] = await bringIn(root, place, [at], options.mode);
    if (!landed) throw new SavedError('That is not in Saved any more.', 404);
    return { path: landed };
  }
  /* a file the person linked into Saved (kept on another disk, often big) comes in as media from this computer does:
     taking no room where the disk allows, big media from another disk linked where it is */
  if (info.isFile() && !builtIn && !realpathSync.native(at).startsWith(`${realpathSync.native(lib)}${sep}`)) {
    const [landed] = await bringIn(root, place, [at], 'auto');
    if (!landed) throw new SavedError('That is not in Saved any more.', 404);
    return { path: landed };
  }
  if (info.isFile()) return { path: (await importFile(root, `${place}/${basename(rel)}`, createReadStream(at))).path };
  const item = await readBundle(at);
  if (!item) throw new SavedError('That is a folder: open it and pick what is in it.', 400);
  /* its place in the project: the library's, made a name a page's address takes as it is */
  /* OpenFilm's things one folder each under saved/openfilm/ (`effects-snow`), so their pages are no deeper than a
     project's pages are looked for (files.mjs listFiles) */
  const base = `saved/${placeName(builtIn ? `${BUILT_IN}/${rel.replaceAll('/', '-')}` : rel)}`;
  const from = join(at, 'files');
  const files = [];
  for (const entry of await readdir(from, { recursive: true, withFileTypes: true }).catch(() => [])) {
    if (entry.isFile()) files.push(join(entry.parentPath ?? entry.path, entry.name).slice(from.length + 1));
  }
  /* the library's line of words (its text component) is one page every text of a project shares, changed only through
     its variables: a project's copy follows the library's (its motions kept within its box, say), never kept as it was */
  await copyIn(from, files, join(root, base), builtIn && rel === TEXT_COMPONENT);
  if (item.kind === 'page') return { path: `${base}/${item.path}` };
  /* what they play beside them (the film's @keyframes) is the plugins' to fit into the project (plugin-hooks.mjs
     `taken`), under names free there */
  const keyframes = item.keyframes && typeof item.keyframes === 'object' ? { keyframes: item.keyframes } : {};
  /* `whole`: clips saved to go in as one (a preset), which the plugin that plays them puts in so */
  if (item.kind === 'group') return takenByPlugins(options.film ?? root, { clips: item.clips.map((/** @type {any} */ c) => ({ track: c.track, at: c.at, clip: { ...c.clip, src: `${base}/${c.clip.src}` } })), ...keyframes, ...(item.whole === true ? { whole: true } : {}) });
  return takenByPlugins(options.film ?? root, { clip: { ...item.clip, src: `${base}/${item.clip.src}` }, ...keyframes });
}
