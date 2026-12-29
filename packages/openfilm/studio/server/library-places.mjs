// @ts-check
/**
 * The library is one folder (saved.mjs libraryRoot): each folder at its top is one of the person's, made here or linked
 * from elsewhere (another disk, a NAS). The library drawer's side bar lists those beside the packs of the Community
 * (OpenFilm's own among them), in the person's order: the shelf, entries `saved/<folder>` and `pack:<group>`, with the
 * packs taken out of it (`hidden`, OpenFilm's own ones: the Community's are taken out by not being added). Kept in the
 * library folder itself (SHELF_FILE), so every OpenFilm on the computer that shares the library shows the same. What is
 * saved without a folder asked for goes to the first of the person's folders in that order.
 *
 * Kept there too, because they are the library's and not this computer's: the colour a folder was given (`colors`, by
 * its path, however deep), what the person wrote of one (`notes`, the same way), the folders that fill themselves
 * (`smart`): a name, what a file has to be to be in one, as the page's search has it, and the folder it has to be in, if
 * any (`within`); and the websites the person looks for material on (`sites`). What another version of OpenFilm wrote
 * beside them is left as it is.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { lstat, mkdir, readdir, rename, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { inAssetFolder, savedRoot } from '../../src/locations.mjs';
import { cleanName, inside } from './files.mjs';
import { activeFileSpace, protectSpaces, requireSpace } from './file-spaces.mjs';
import { PACKS } from './own-packs.mjs';
import { LIBRARY, libraryPath, libraryRoot } from './saved.mjs';

const SHELF_FILE = '.openfilm-shelf.json';
/** The first place's name when no window has said the person's word for it yet. */
const FALLBACK = 'Library';
/** What a folder can be coloured. */
const COLORS = new Set(['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink']);

/** A folder that fills itself: `conditions` by their ids, `words` as they were typed. @typedef {{ id: string, name: string, conditions: string[], words: string, within?: string }} Smart */

/** A website: where it is, what the person calls it, and its own mark once it is known (a picture as a data address). @typedef {{ url: string, name: string, icon?: string }} Site */

const beneath = (/** @type {string} */ path, /** @type {string} */ parent) => path === parent || path.startsWith(`${parent}/`);
const PACK = /^pack:[\w.@/-]{1,200}$/;
const validPath = (/** @type {unknown} */ path) => typeof path === 'string' && path.startsWith(`${LIBRARY}/`) && !path.slice(LIBRARY.length + 1).split('/').some((part) => !part || part === '.' || part === '..');
const valid = (/** @type {unknown} */ entry) => validPath(entry) || (typeof entry === 'string' && PACK.test(entry));
const refused = (/** @type {string} */ why) => Object.assign(new Error(why), { status: 400 });

/** @returns {{ shelf?: unknown, hidden?: unknown, smart?: unknown, colors?: unknown, notes?: unknown, sites?: unknown } | null} */
function readFile() {
  try { return JSON.parse(readFileSync(join(savedRoot(), SHELF_FILE), 'utf8')); } catch { return null; }
}
/** What is given written over what was there, the rest of it kept. @param {{ shelf?: string[], hidden?: string[], smart?: Smart[], colors?: Record<string, string>, notes?: Record<string, string>, sites?: Site[] }} change */
function keep(change) {
  const root = savedRoot();
  mkdirSync(root, { recursive: true });
  const file = join(root, SHELF_FILE);
  writeFileSync(`${file}.${process.pid}.tmp`, `${JSON.stringify({ ...readFile(), version: 1, ...change }, null, 2)}\n`);
  renameSync(`${file}.${process.pid}.tmp`, file);
}

/** The order of the side bar's folders and packs, or null when it was never made (the library is as older versions left it). @returns {string[] | null} */
export function readShelf() {
  const raw = readFile()?.shelf;
  return Array.isArray(raw) ? [...new Set(raw.filter(valid).map(String))] : null;
}

/** The packs taken out of the side bar (`pack:<id>`). @returns {string[]} */
export function readHidden() {
  const raw = readFile()?.hidden;
  return Array.isArray(raw) ? [...new Set(raw.filter((e) => typeof e === 'string' && PACK.test(e)))] : [];
}

/** @param {unknown} entries @param {unknown} [hidden] kept as it is when not given */
export function writeShelf(entries, hidden) {
  const bad = (/** @type {unknown} */ list) => !Array.isArray(list) || list.length > 2000;
  if (bad(entries) || (hidden !== undefined && bad(hidden))) throw refused('A list of library folders and packs, please.');
  const next = /** @type {string[]} */ ([...new Set(/** @type {unknown[]} */ (entries).filter(valid))]);
  const out = hidden === undefined ? readHidden() : [...new Set(/** @type {unknown[]} */ (hidden).filter((e) => typeof e === 'string' && PACK.test(e)))];
  keep({ shelf: next, hidden: /** @type {string[]} */ (out) });
  return next;
}

/** One that can be kept, or null: a name, and at least something a file has to be. @param {unknown} raw @returns {Smart | null} */
function smartOf(raw) {
  const { id, name, conditions, words, within } = /** @type {Record<string, unknown>} */ (raw && typeof raw === 'object' ? raw : {});
  if (typeof id !== 'string' || !/^[\w-]{1,40}$/.test(id) || typeof name !== 'string' || !name.trim()) return null;
  const has = Array.isArray(conditions) ? [...new Set(conditions.filter((one) => typeof one === 'string' && /^(?:[\w:#-]{1,60}|tag:[^\x00-\x1f]{1,120})$/.test(one)))].slice(0, 40) : [];
  const said = typeof words === 'string' ? words.trim().slice(0, 200) : '';
  return has.length || said ? { id, name: name.trim().slice(0, 80), conditions: has, words: said, ...(validPath(within) ? { within: /** @type {string} */ (within) } : {}) } : null;
}
/** The folders that fill themselves, in the person's order. @returns {Smart[]} */
export function readSmart() {
  const raw = readFile()?.smart;
  /** @type {Map<string, Smart>} */
  const all = new Map();
  for (const one of Array.isArray(raw) ? raw : []) { const smart = smartOf(one); if (smart && !all.has(smart.id)) all.set(smart.id, smart); }
  return [...all.values()];
}
/** @param {unknown} list all of them */
export function writeSmart(list) {
  if (!Array.isArray(list) || list.length > 200 || list.some((one) => !smartOf(one))) throw refused('A list of folders with a name and what is in them, please.');
  keep({ smart: /** @type {Smart[]} */ (list.map(smartOf)) });
  return readSmart();
}

/** The colours of the person's folders, by their paths. @returns {Record<string, string>} */
export function readColors() {
  const raw = readFile()?.colors;
  return Object.fromEntries(Object.entries(raw && typeof raw === 'object' ? raw : {}).filter(([path, color]) => validPath(path) && COLORS.has(color)));
}
/** @param {unknown} change by path, a colour or null for none; the others stay as they are */
export function writeColors(change) {
  if (!change || typeof change !== 'object' || Array.isArray(change)) throw refused('Folders and their colours, please.');
  const colors = readColors();
  for (const [path, color] of Object.entries(change)) {
    if (!validPath(path) || (color !== null && !COLORS.has(color))) throw refused('Folders and their colours, please.');
    if (color === null) delete colors[path]; else colors[path] = color;
  }
  keep({ colors });
  return colors;
}

/** The most that is kept of a folder's note. */
const NOTE = 2000;
/** What the person wrote of their folders, by their paths. @returns {Record<string, string>} */
export function readNotes() {
  const raw = readFile()?.notes;
  return Object.fromEntries(Object.entries(raw && typeof raw === 'object' ? raw : {}).flatMap(([path, note]) => (validPath(path) && typeof note === 'string' && note.trim() ? [[path, note.slice(0, NOTE)]] : [])));
}
/** @param {unknown} change by path, what is written of it, or nothing; the others stay as they are */
export function writeNotes(change) {
  if (!change || typeof change !== 'object' || Array.isArray(change) || Object.entries(change).some(([path, note]) => !validPath(path) || typeof note !== 'string')) throw refused('Folders and what is written of them, please.');
  const notes = readNotes();
  for (const [path, note] of Object.entries(change)) { const said = note.trim().slice(0, NOTE); if (said) notes[path] = said; else delete notes[path]; }
  keep({ notes });
  return notes;
}

/** One that can be kept, or null. @param {unknown} raw @returns {Site | null} */
function siteOf(raw) {
  const { url, name, icon } = /** @type {Record<string, unknown>} */ (raw && typeof raw === 'object' ? raw : {});
  if (typeof url !== 'string' || url.length > 2000 || typeof name !== 'string') return null;
  try {
    const at = new URL(url);
    if (at.protocol !== 'https:' && at.protocol !== 'http:') return null;
    at.username = '';
    at.password = '';
    return { url: at.href, name: name.trim().slice(0, 80) || at.hostname, ...(typeof icon === 'string' && icon.length < 200_000 && /^data:image\/(?:png|jpeg|webp|gif|x-icon|vnd\.microsoft\.icon|svg\+xml)[;,]/.test(icon) ? { icon } : {}) };
  } catch { return null; }
}
/** The person's websites, in their order; null: never changed, so those that are offered. @returns {Site[] | null} */
export function readSites() {
  const raw = readFile()?.sites;
  if (!Array.isArray(raw)) return null;
  /** @type {Map<string, Site>} */
  const all = new Map();
  for (const one of raw) { const site = siteOf(one); if (site && !all.has(site.url)) all.set(site.url, site); }
  return [...all.values()];
}
/** @param {unknown} list all of them */
export function writeSites(list) {
  if (!Array.isArray(list) || list.length > 300 || list.some((one) => !siteOf(one))) throw refused('A list of websites, please.');
  keep({ sites: /** @type {Site[]} */ (list.map(siteOf)) });
  return readSites();
}

/** A library folder renamed or moved: the shelf follows it, and so do the colours and notes, its own and those of the folders in it, and what fills itself from it. */
export function shelfMoved(/** @type {string} */ from, /** @type {string} */ to) {
  const now = (/** @type {string} */ path) => (beneath(path, from) ? to + path.slice(from.length) : path);
  const shelf = readShelf();
  if (shelf?.some((path) => beneath(path, from))) writeShelf(shelf.map(now));
  const colors = readColors();
  if (Object.keys(colors).some((path) => beneath(path, from))) keep({ colors: Object.fromEntries(Object.entries(colors).map(([path, color]) => [now(path), color])) });
  const notes = readNotes();
  if (Object.keys(notes).some((path) => beneath(path, from))) keep({ notes: Object.fromEntries(Object.entries(notes).map(([path, note]) => [now(path), note])) });
  const smart = readSmart();
  if (smart.some(({ within }) => within && beneath(within, from))) keep({ smart: smart.map((one) => (one.within ? { ...one, within: now(one.within) } : one)) });
}

/**
 * A library folder thrown away (library-bin.mjs) from `from` to `to`: off the shelf, its colour and those in it kept with
 * it. Answers what it stood after there, '' for the first; undefined: it was not on it.
 * @param {string} from @param {string} to @returns {string | undefined}
 */
export function shelfThrown(from, to) {
  const shelf = readShelf() ?? [];
  const at = shelf.indexOf(from);
  if (shelf.some((path) => beneath(path, from))) writeShelf(shelf.filter((path) => !beneath(path, from)));
  shelfMoved(from, to);
  return at < 0 ? undefined : shelf[at - 1] ?? '';
}
/** Had back: where it stood on the shelf, else at its end. @param {string} from @param {string} to @param {string | undefined} after */
export function shelfBack(from, to, after) {
  shelfMoved(from, to);
  const shelf = readShelf();
  if (!shelf || after === undefined || to.split('/').length !== 2 || shelf.includes(to)) return;
  const at = after ? shelf.indexOf(after) + 1 || shelf.length : 0;
  writeShelf([...shelf.slice(0, at), to, ...shelf.slice(at)]);
}

/** A library folder taken away: off the shelf, its colour and its note with it. */
export function shelfRemoved(/** @type {string} */ path) {
  const shelf = readShelf();
  if (shelf?.some((p) => beneath(p, path))) writeShelf(shelf.filter((p) => !beneath(p, path)));
  const colors = readColors();
  if (Object.keys(colors).some((p) => beneath(p, path))) keep({ colors: Object.fromEntries(Object.entries(colors).filter(([p]) => !beneath(p, path))) });
  const notes = readNotes();
  if (Object.keys(notes).some((p) => beneath(p, path))) keep({ notes: Object.fromEntries(Object.entries(notes).filter(([p]) => !beneath(p, path))) });
}

const isBundle = async (/** @type {string} */ dir) => Boolean(await stat(join(dir, 'saved.json')).catch(() => null));

/**
 * The first time: the library's top made places only. A folder `name` (the person's word for the media library) is
 * made, or the one of that name used, and what lay loose at the top (files, saved clips, links to files) moves into it;
 * folders and linked folders already there are places as they are. The shelf then holds that one place.
 * `moved(from, to)` is told of each thing moved, by library paths (so what remembers them follows).
 * @param {string} [name] @param {(from: string, to: string) => Promise<void>} [moved]
 */
export async function ensureShelf(name, moved) {
  const kept = readShelf();
  if (kept) return kept;
  const root = await libraryRoot();
  const place = cleanName(name ?? '') || FALLBACK;
  await protectSpaces(root, [place]);
  const dir = join(root, place);
  const there = await lstat(dir).catch(() => null);
  if (!there?.isDirectory() || await isBundle(dir)) {
    if (there) throw Object.assign(new Error(`${place} is already there and is not a folder.`), { status: 409 });
    await mkdir(dir);
  }
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === place) continue;
    const abs = join(root, entry.name);
    const folder = entry.isSymbolicLink() ? (await stat(abs).catch(() => null))?.isDirectory() ?? true : entry.isDirectory() && !await isBundle(abs);
    if (folder) continue;
    let free = entry.name;
    for (let n = 2; await lstat(join(dir, free)).catch(() => null); n++) free = entry.name.replace(/(\.[^.]*)?$/, ` ${n}$1`);
    // eslint-disable-next-line no-await-in-loop
    await rename(abs, join(dir, free));
    // eslint-disable-next-line no-await-in-loop
    await moved?.(libraryPath(entry.name), libraryPath(`${place}/${free}`));
  }
  const shelf = readShelf();
  return shelf ?? writeShelf([libraryPath(place)]);
}

/**
 * Where a thing is saved when no place was asked for: the active file space. In the original
 * space use the first shelf folder, another top-level folder or a new one, as before.
 * @param {(from: string, to: string) => Promise<void>} [moved]
 */
export async function defaultPlace(moved) {
  const root = await libraryRoot();
  const space = await activeFileSpace(root);
  if (space.dir) {
    await requireSpace(root, space.dir);
    return space.top;
  }
  const shelf = await ensureShelf(undefined, moved);
  for (const path of shelf.filter(validPath)) {
    if (!space.owns(path)) continue;
    // eslint-disable-next-line no-await-in-loop
    const info = await stat(inside(root, path.slice(LIBRARY.length + 1))).catch(() => null);
    if (info?.isDirectory()) return path;
  }
  for (const entry of await readdir(root, { withFileTypes: true })) {
    // eslint-disable-next-line no-await-in-loop
    if (!entry.name.startsWith('.') && !inAssetFolder(entry.name) && entry.name !== PACKS && space.owns(libraryPath(entry.name)) && entry.isDirectory() && !await isBundle(join(root, entry.name))) return libraryPath(entry.name);
  }
  await mkdir(join(root, FALLBACK), { recursive: true });
  return libraryPath(FALLBACK);
}
