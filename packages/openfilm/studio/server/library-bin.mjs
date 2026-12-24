// @ts-check
/**
 * What was thrown away in the Library, kept for a month so that it can be had back as it was:
 *
 *   .openfilm-bin/<id>/<its name>   the thing itself, a recording's words beside it
 *   .openfilm-bin/<id>.json         where it was, when it was thrown away, what it looks like
 *
 * It is a folder of the library that no listing goes into, and a thing goes there the way anything is moved in the
 * library (library-files.mjs, asset-library.mjs): it stays what it is, so its star, what was written of it and the films
 * it is in are still its own when it is put back.
 *   · What is in a folder added from another disk stays on that disk, in a bin at the top of that folder, which is gone
 *     again once nothing is in it. While the disk is away, so is what was thrown away there; and once the folder is no
 *     longer the library's, that does not stay in it unseen.
 *   · A film that links to a thing goes on playing it from here. Only as the thing leaves for good is each such film
 *     given its own copy, and where one can not be made the thing stays.
 *   · After KEPT_DAYS it goes to the system's trash: nothing is deleted outright that the person did not say so of.
 *   · A folder that was only pointed at, and what is pointed at and is nowhere any more, lose nothing by it: they are
 *     kept for Undo, and are not among what is shown.
 */
import { randomUUID } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { lstat, mkdir, readdir, readFile, readlink, realpath, rm, rmdir, stat } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { assetCatalog, catalogListing, filmsUsing, forgetAssets, linkedFolders, moveAssets, registerLibraryFolder, registerLibraryLinks, seenFolder, seenUnder } from './asset-library.mjs';
import { writeAtomic } from './atomic.mjs';
import { FileError, inside, isWordsOf, kindOf, moveFile } from './files.mjs';
import { keptFacts } from './library-facts.mjs';
import { carry, copyThere, elsewhere, filmsKeepTheirs, keptAt, named, notOurs, shownAt, upOf } from './library-files.mjs';
import { isThere, linkPresence } from './library-links.mjs';
import { defaultPlace, shelfBack, shelfRemoved, shelfThrown } from './library-places.mjs';
import { mediaFacts } from './media-facts.mjs';
import { libraryBundleEntry, libraryPath, libraryRel } from './saved.mjs';
import { moveToTrash } from './trash.mjs';

const BIN = '.openfilm-bin';
export const KEPT_DAYS = 30;
const DAY_MS = 86_400_000;
const ID = /^[0-9a-f-]{36}$/;

/** A picture, a clip, a recording as a listing has it, and what is known of it (library-facts.mjs Known).
 * @typedef {{ what: string, size: number, mtime: number, w?: number, h?: number, d?: number, t?: number, by?: string, saved?: any }} Looks */
/**
 * `from`: where it was, below the top of the folder its bin is in. `kind`: `link` is one that is not shown. `files`,
 * `cover`: of a folder, how many are in it and the last picture (`rel`, its place in the folder). `after`: what it stood
 * after among the library's folders.
 * @typedef {{ v: 1, name: string, from: string, at: number, kind: 'file' | 'folder' | 'link', size: number, files?: number, after?: string, looks?: Looks, cover?: Looks & { rel: string } }} Item
 */
/** The folder a bin is at the top of, and that folder as a place of the library ('' the library itself). @typedef {{ root: string, within: string }} Home */
/** `path`: the thing itself, by the library's names. @typedef {{ id: string, home: Home, item: Item, path: string }} Kept */

/** One thing at a time: what is thrown away, put back and swept does not meet half way. @type {Promise<unknown>} */
let turn = Promise.resolve();
/** @template T @param {() => Promise<T>} run @returns {Promise<T>} */
function inTurn(run) {
  const mine = turn.then(run);
  turn = mine.catch(() => {});
  return mine;
}

const folderOf = (/** @type {Home} */ { root }, /** @type {string} */ id) => join(root, BIN, id);
const recordOf = (/** @type {Home} */ { root }, /** @type {string} */ id) => join(root, BIN, `${id}.json`);
const placeIn = (/** @type {Home} */ home, /** @type {string} */ id, /** @type {string} */ name) => ({ ...home, rel: `${BIN}/${id}/${name}` });
/** Moved under its own name, to the letter. @type {typeof moveFile} */
const asNamed = (root, from, to, o) => moveFile(root, from, to, { ...o, asNamed: true });
const why = (/** @type {unknown} */ error) => (error instanceof Error ? error.message : String(error));

/** The library, and each folder added to it that is on another disk and is there. @param {string} lib @returns {Promise<Home[]>} */
async function homes(lib) {
  const { dev } = await stat(lib);
  const others = await Promise.all((await linkedFolders()).map(async ({ path, to, missing }) => {
    try {
      if (missing || !await isThere(to)) return [];
      if ((await stat(to)).dev === dev) return [];
      const { root, within } = keptAt(lib, libraryRel(path), { into: true });
      return [{ root, within }];
    } catch { return []; }
  }));
  const seen = new Set([lib]);
  return [{ root: lib, within: '' }, ...others.flat().filter(({ root }) => !seen.has(root) && seen.add(root))];
}

/** What is kept in one of them. @param {Home} home @returns {Promise<Kept[]>} */
async function keptIn(home) {
  const names = await readdir(join(home.root, BIN)).catch(() => /** @type {string[]} */ ([]));
  const all = await Promise.all(names.filter((name) => name.endsWith('.json') && ID.test(name.slice(0, -5))).map(async (name) => {
    const id = name.slice(0, -5);
    try {
      const item = /** @type {Item} */ (JSON.parse(await readFile(recordOf(home, id), 'utf8')));
      if (typeof item?.name !== 'string' || basename(item.name) !== item.name || typeof item.from !== 'string' || !Number.isFinite(item.at)) return [];
      await lstat(join(folderOf(home, id), item.name));
      return [{ id, home, item, path: libraryPath(named({ ...home, rel: '' }, `${BIN}/${id}/${item.name}`)) }];
    } catch { return []; }
  }));
  return all.flat();
}
/** Everything that is kept, of all of them. @param {string} lib */
const everything = async (lib) => (await Promise.all((await homes(lib)).map(keptIn))).flat();
const from = (/** @type {Kept} */ { home, item }) => named({ ...home, rel: '' }, item.from);

/* ── thrown away ── */

/** What is known of a file, so that it is shown the same from here. @param {string} path @param {string} abs @param {{ kind: string, size: number, mtime: number, saved?: any }} file @returns {Promise<Looks>} */
async function looksOf(path, abs, { kind, size, mtime, saved }) {
  const known = saved ? undefined : (await keptFacts([{ path, kind, size, mtime }])).get(path) ?? await mediaFacts(abs).catch(() => null) ?? undefined;
  return { what: kind, size, mtime, ...factsIn(known), ...(saved ? { saved } : {}) };
}
const factsIn = (/** @type {{ w?: number, h?: number, d?: number, t?: number, by?: string } | undefined} */ known) => Object.fromEntries(['w', 'h', 'd', 't', 'by'].flatMap((key) => { const value = /** @type {any} */ (known)?.[key]; return value === undefined ? [] : [[key, value]]; }));

/** What a file system says a folder holds, no link followed. @param {string} dir @returns {Promise<{ files: number, size: number }>} */
async function weigh(dir) {
  let files = 0, size = 0;
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (entry.isDirectory()) { const one = await weigh(join(dir, entry.name)); files += one.files; size += one.size; continue; }
    size += (await lstat(join(dir, entry.name)).catch(() => null))?.size ?? 0;
    if (!entry.name.startsWith('.')) files += 1;
  }
  return { files, size };
}

/** @param {string} path @param {string} abs @param {import('node:fs').Stats} entry @returns {Promise<Pick<Item, 'kind' | 'size' | 'files' | 'looks' | 'cover'>>} */
async function told(path, abs, entry) {
  if (entry.isSymbolicLink()) {
    const to = resolve(dirname(abs), await readlink(abs));
    const presence = await linkPresence(to);
    const info = presence === 'present' ? await stat(abs).catch(() => null) : null;
    if (info ? info.isDirectory() : await seenFolder(path) || presence === 'gone') return { kind: 'link', size: 0 };
    const [seen] = await seenUnder(path);
    const size = info?.size ?? seen?.size ?? 0;
    return { kind: 'file', size, looks: await looksOf(path, abs, { kind: kindOf(path), size, mtime: Math.round(info?.mtimeMs ?? seen?.mtime ?? entry.mtimeMs) }) };
  }
  if (!entry.isDirectory()) return { kind: 'file', size: entry.size, looks: await looksOf(path, abs, { kind: kindOf(path), size: entry.size, mtime: Math.round(entry.mtimeMs) }) };
  const weight = await weigh(abs);
  const bundle = await libraryBundleEntry(path);
  if (bundle) return { kind: 'file', size: weight.size, looks: await looksOf(path, abs, bundle) };
  /* on its front, as on its tile: the last picture in it */
  const pictures = (await seenUnder(path)).filter((file) => (file.kind === 'image' || file.kind === 'video') && !file.saved);
  const facts = await keptFacts(pictures);
  const taken = (/** @type {typeof pictures[number]} */ file) => facts.get(file.path)?.t ?? file.mtime;
  const last = pictures.reduce((/** @type {typeof pictures[number] | undefined} */ best, file) => (!best || taken(file) > taken(best) ? file : best), undefined);
  return { kind: 'folder', ...weight, ...(last ? { cover: { rel: last.path.slice(path.length + 1), what: last.kind, size: last.size, mtime: last.mtime, ...factsIn(facts.get(last.path)) } } : {}) };
}

/** @param {string} lib @param {string} rel @returns {Promise<{ id: string, to: string }>} */
async function throwOne(lib, rel) {
  const at = keptAt(lib, rel);
  const abs = join(at.root, at.rel);
  const entry = at.rel ? lstatSync(abs, { throwIfNoEntry: false }) : undefined;
  if (!entry) throw new FileError(`${rel || 'The library'} is not there to be thrown away`, 404);
  if (!entry.isSymbolicLink()) notOurs(realpathSync.native(inside(at.root, at.rel)));
  const home = at.root === lib || entry.dev !== (await stat(lib)).dev ? { root: at.root, within: at.within } : { root: lib, within: '' };
  const id = randomUUID(), name = basename(abs), path = libraryPath(rel);
  /** @type {Item} */
  const item = { v: 1, name, from: home.root === lib ? rel : at.rel, at: Date.now(), ...await told(path, abs, entry) };
  await mkdir(folderOf(home, id), { recursive: true });
  try {
    await writeAtomic(recordOf(home, id), `${JSON.stringify(item)}\n`);
    await carry(at, placeIn(home, id, name), { move: asNamed });
  } catch (error) {
    /* it is here all the same, when only what follows it did not: then it is thrown away */
    if (!lstatSync(join(folderOf(home, id), name), { throwIfNoEntry: false })) { await clear(home, id); throw error; }
  }
  const to = libraryPath(named({ ...home, rel: '' }, `${BIN}/${id}/${name}`));
  try {
    const after = item.kind === 'file' ? undefined : shelfThrown(path, to);
    if (after !== undefined) await writeAtomic(recordOf(home, id), `${JSON.stringify({ ...item, after })}\n`);
  } catch { /* put back, it stands at the end of the folders */ }
  return { id, to };
}

/** It is not here any more, and neither is the bin when it was the last. `all`: with what is still in its folder. */
async function clear(/** @type {Home} */ home, /** @type {string} */ id, all = false) {
  try { await (all ? rm(folderOf(home, id), { recursive: true, force: true }) : rmdir(folderOf(home, id))); } catch (error) { if (all) throw error; return; }
  await rm(recordOf(home, id), { force: true });
  await rmdir(join(home.root, BIN)).catch(() => {});
}

/** Those of these that are in none of the others: a folder goes with all that is in it. @param {readonly string[]} rels */
const outermost = (rels) => [...new Set(rels)].filter((rel, _, all) => !all.some((other) => rel.startsWith(`${other}/`)));

/**
 * Files and folders of the library thrown away. One that can not go does not keep the others.
 * @param {string} lib @param {readonly string[]} rels @returns {Promise<{ thrown: { id: string, path: string }[], failed: { path: string, error: string }[] }>}
 */
export const throwAway = (lib, rels) => inTurn(async () => {
  /** @type {{ id: string, path: string }[]} */ const thrown = [];
  /** @type {{ path: string, error: string }[]} */ const failed = [];
  /** @type {[string, string][]} */ const moves = [];
  /** @type {Map<string, string>} */ const ids = new Map();
  /* a recording takes its words along: asked for as well they come last, and when they are not there by then they went with it */
  const areWords = (/** @type {string} */ rel) => Number(extname(rel) === '.vtt');
  const tookIt = (/** @type {string} */ rel) => [...ids].find(([other]) => dirname(other) === dirname(rel) && isWordsOf(basename(other, extname(other)), basename(rel)))?.[1];
  for (const rel of outermost(rels).sort((a, b) => areWords(a) - areWords(b))) {
    const path = libraryPath(rel);
    try { const { id, to } = await throwOne(lib, rel); ids.set(rel, id); thrown.push({ id, path }); moves.push([path, to]); } catch (error) {
      const id = areWords(rel) && error instanceof FileError && error.status === 404 ? tookIt(rel) : undefined;
      if (id) thrown.push({ id, path }); else failed.push({ path, error: why(error) });
    }
  }
  await moveAssets(moves, { unlisted: true });
  return { thrown, failed };
});

/* ── what is in it ── */

/**
 * What was thrown away, the last first, as a listing of files (`files`, `facts`, as library-wall.mjs has them) and what
 * each is (`items`): a folder has its picture's path in `cover`. `left`: for how many days yet it is kept.
 * @param {string} lib
 */
export async function libraryBin(lib, now = Date.now()) {
  const all = (await everything(lib)).filter(({ item }) => item.kind !== 'link').sort((a, b) => b.item.at - a.item.at);
  const { items: known } = await assetCatalog();
  const used = await filmsUsing(Object.fromEntries(all.flatMap(({ path }) => (known[path] ? [[path, known[path]]] : []))));
  /** @type {{ path: string, kind: string, size: number, mtime: number, added: number, saved?: any }[]} */ const files = [];
  /** @type {Record<string, unknown[]>} */ const facts = {};
  /** @type {Record<string, { to: string, missing?: true }>} */ const links = {};
  const items = [];
  for (const one of all) {
    const { id, item, path } = one;
    const cover = item.cover ? `${path}/${item.cover.rel}` : undefined;
    const looks = item.looks ?? item.cover;
    if (looks) {
      const at = cover ?? path;
      files.push({ path: at, kind: looks.what, size: looks.size, mtime: looks.mtime, added: item.at, ...(looks.saved ? { saved: looks.saved } : {}) });
      facts[at] = [looks.w ?? null, looks.h ?? null, looks.d ?? null, looks.t ?? null, looks.by ?? null];
    }
    const abs = join(folderOf(one.home, id), item.name);
    const to = item.kind === 'file' && lstatSync(abs, { throwIfNoEntry: false })?.isSymbolicLink() ? resolve(dirname(abs), await readlink(abs)) : '';
    if (to) links[path] = { to, ...(await isThere(to) ? {} : { missing: true }) };
    items.push({ id, path, name: item.name, from: libraryPath(from(one)), at: item.at, left: Math.max(0, Math.ceil((item.at + KEPT_DAYS * DAY_MS - now) / DAY_MS)), folder: item.kind === 'folder', size: to ? 0 : item.size, ...(item.kind === 'folder' ? { files: item.files ?? 0 } : {}), ...(cover ? { cover } : {}) });
  }
  return { items, files, facts, links, used, days: KEPT_DAYS, folders: [], pages: [], catalog: { items: Object.fromEntries(all.flatMap(({ path }) => (known[path] ? [[path, known[path]]] : []))) } };
}

/** These of what is kept, by their ids. @param {string} lib @param {unknown} ids */
async function those(lib, ids) {
  if (!Array.isArray(ids) || !ids.length || ids.length > 100_000 || ids.some((id) => typeof id !== 'string' || !ID.test(id))) throw new FileError('What was thrown away, by its ids.');
  const all = new Map((await everything(lib)).map((one) => [one.id, one]));
  const asked = /** @type {string[]} */ ([...new Set(ids)]);
  return { found: asked.flatMap((id) => all.get(id) ?? []), lost: asked.filter((id) => !all.has(id)) };
}

/* ── put back ── */

/** Whether two files are the same to the byte. */
async function alike(/** @type {string} */ a, /** @type {string} */ b) {
  const [one, other] = await Promise.all([readFile(a), readFile(b)].map((read) => read.catch(() => null)));
  return Boolean(one && other?.equals(one));
}
/**
 * Its name where it is put, with a number when that is taken, by itself or by what is said in it. Words that are there
 * already, the same, are not brought a second time.
 * @param {string} dir @param {Kept} one
 */
async function freeName(dir, { home, id, item: { name, kind } }) {
  const ending = kind === 'file' ? extname(name) : '';
  const stem = basename(name, ending);
  const beside = (await readdir(folderOf(home, id))).filter((other) => other !== name && isWordsOf(stem, other));
  for (let n = 1; ; n += 1) {
    const next = n === 1 ? stem : `${stem} ${n}`;
    if (lstatSync(join(dir, next + ending), { throwIfNoEntry: false })) continue;
    const there = beside.filter((words) => lstatSync(join(dir, next + words.slice(stem.length)), { throwIfNoEntry: false }));
    const same = await Promise.all(there.map((words) => alike(join(folderOf(home, id), words), join(dir, next + words.slice(stem.length)))));
    if (!same.every(Boolean)) continue;
    for (const words of there) await rm(join(folderOf(home, id), words), { force: true });
    return next + ending;
  }
}

/** The folder something is put into, made again when it is gone; the library's own first one when it can not be reached. @param {string} lib @param {string} rel */
async function openedFor(lib, rel) {
  const made = async (/** @type {string} */ place) => {
    const at = keptAt(lib, place, { into: true });
    const dir = at.rel ? inside(at.root, at.rel) : at.root;
    const was = lstatSync(dir, { throwIfNoEntry: false });
    await mkdir(dir, { recursive: true });
    return { at, dir, place, made: !was };
  };
  try { return await made(rel); } catch { return made(libraryRel(await defaultPlace())); }
}

/** @param {string} lib @param {Kept} one @param {string} [into] another folder of the library than the one it was in @returns {Promise<string>} its place in the library now */
async function backOne(lib, one, into) {
  const { at, dir, place, made } = await openedFor(lib, into ?? upOf(from(one)));
  const name = await freeName(dir, one);
  const a = placeIn(one.home, one.id, one.item.name), b = { ...at, rel: at.rel ? `${at.rel}/${name}` : name };
  let rel, copied = false;
  try { rel = named(b, await carry(a, b, { move: asNamed })); } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'EXDEV') throw error;
    /* it was on another disk than the folder it goes to: there first, and then no longer here */
    rel = (await copyThere(a, b)).path;
    copied = true;
    await filmsKeepTheirs(a);
  }
  if (made) await registerLibraryFolder(libraryPath(place));
  await clear(one.home, one.id, copied);
  return rel;
}

/**
 * Put back where they were, or `into` another folder of the library. What is in the way keeps its name: these are given a
 * number then.
 * @param {string} lib @param {unknown} ids @param {string} [into]
 * @returns {Promise<{ back: { id: string, path: string }[], failed: { id: string, error: string }[] }>}
 */
export const putBack = (lib, ids, into) => inTurn(async () => {
  const { found, lost } = await those(lib, ids);
  /** @type {{ id: string, path: string }[]} */ const back = [];
  const failed = lost.map((id) => ({ id, error: 'That is not kept any more.' }));
  /** @type {[string, string][]} */ const moves = [];
  /** @type {(() => Promise<void>)[]} */ const after = [];
  /* a folder before what was thrown out of it earlier: that goes into it again */
  for (const one of found.sort((a, b) => from(a).split('/').length - from(b).split('/').length || Number(b.item.kind !== 'file') - Number(a.item.kind !== 'file'))) {
    try {
      const rel = await backOne(lib, one, into);
      const path = libraryPath(rel);
      back.push({ id: one.id, path });
      moves.push([one.path, path]);
      if (one.item.kind !== 'file') after.push(async () => shelfBack(one.path, path, one.item.after));
      if (one.item.kind === 'link') after.push(() => registerLibraryLinks([path]));
      /* what a folder added from elsewhere has is known by reading it */
      else if (elsewhere(lib, rel)) after.push(async () => { await catalogListing(libraryPath(upOf(rel))); if (one.item.kind === 'folder') await catalogListing(path, 'all'); });
    } catch (error) { failed.push({ id: one.id, error: why(error) }); }
  }
  await moveAssets(moves);
  for (const next of after) await next().catch(() => {});
  return { back, failed };
});

/* ── gone ── */

/** @param {string} lib @param {readonly Kept[]} all @param {boolean} [forGood] deleted, and not into the system's trash @returns {Promise<{ gone: number, failed: { id: string, error: string }[] }>} */
async function letGo(lib, all, forGood = false) {
  /** @type {{ id: string, error: string }[]} */ const failed = [];
  /** @type {string[]} */ const gone = [];
  for (const { id, home, item, path } of all) {
    const dir = folderOf(home, id);
    try {
      await filmsKeepTheirs(placeIn(home, id, item.name));
      if (item.kind === 'link') await emptyUnseen(lib, item.from, join(dir, item.name));
      else if (!forGood && !(await lstat(join(dir, item.name))).isSymbolicLink()) for (const name of await readdir(dir)) await moveToTrash(join(dir, name));
      await clear(home, id, true);
      gone.push(path);
      if (item.kind !== 'file') shelfRemoved(path);
    } catch (error) { failed.push({ id, error: why(error) }); }
  }
  if (gone.length) await forgetAssets(gone);
  return { gone: gone.length, failed };
}
/** A folder that is no longer the library's had a bin of its own: what is in it goes to the system's trash. @param {string} lib @param {string} within @param {string} abs */
async function emptyUnseen(lib, within, abs) {
  if (!await isThere(abs)) return;
  const root = await realpath(abs);
  if (!(await homes(lib)).some((home) => home.root === root)) await letGo(lib, await keptIn({ root, within }));
}
/** Deleted for good: these, or all there is. @param {string} lib @param {unknown} [ids] */
export const deleteForGood = (lib, ids) => inTurn(async () => letGo(lib, ids === undefined ? await everything(lib) : (await those(lib, ids)).found, true));
/** What has been here for its time goes to the system's trash. @param {string} lib */
export const sweepBin = (lib, now = Date.now()) => inTurn(async () => letGo(lib, (await everything(lib)).filter(({ item }) => now - item.at >= KEPT_DAYS * DAY_MS)));

/** Something of the library was given another name or place: what was thrown out of it, when it is a folder, goes back to it there. @param {string} lib @param {string} was @param {string} now */
export const binFollows = (lib, was, now) => inTurn(async () => {
  try { if (!(await stat(shownAt(lib, now))).isDirectory()) return; } catch { return; }
  for (const one of await everything(lib)) {
    const at = from(one);
    if (!at.startsWith(`${was}/`)) continue;
    const next = now + at.slice(was.length), top = one.home.within ? `${one.home.within}/` : '';
    if (next.startsWith(top)) await writeAtomic(recordOf(one.home, one.id), `${JSON.stringify({ ...one.item, from: next.slice(top.length) })}\n`);
  }
});
