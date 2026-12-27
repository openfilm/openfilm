// @ts-check
/**
 * What is thrown away in the Library goes to the system's trash at once, from where it was, so that the trash can put it
 * back there. The Library has no bin of its own; for a few minutes it only keeps what Undo needs:
 *
 *   .openfilm-bin/<id>/<its name>   the thing itself, a recording's words beside it
 *   .openfilm-bin/<id>.json         where it was, when it was thrown away, whether the trash has it (`trashed`)
 *
 * What is kept is the same file under a second name (a hard link), so it takes no room of its own. It is in a folder of
 * the library that no listing goes into, and goes there the way anything is moved in the library (library-files.mjs,
 * asset-library.mjs): undone, it has its star, what was written of it and the films it is in.
 *   · What is in a folder added from another disk stays on that disk, in a folder at the top of that folder, which is
 *     gone again once nothing is in it.
 *   · What the trash does not take (a network drive on Windows, more than its bin holds) is put back where it was, and
 *     said to have stayed.
 *   · Where a file can not have a second name (exFAT, a share) it goes to the trash once Undo is over, and so does what an
 *     earlier version of the Library had in a bin of its own: nothing is ever deleted outright.
 *   · A film that links to a thing goes on playing it. As the thing leaves for good each such film is given its own
 *     copy, and where one can not be made the thing stays.
 *   · A folder that was only pointed at, and a file that is, lose nothing by it: what is taken away is the way to them.
 */
import { randomUUID } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { link, lstat, mkdir, readdir, readFile, readlink, realpath, rename, rm, rmdir, stat, symlink } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { catalogListing, forgetAssets, linkedFolders, moveAssets, registerLibraryFolder, registerLibraryLinks, seenFolder } from './asset-library.mjs';
import { writeAtomic } from './atomic.mjs';
import { FileError, inside, isWordsOf, moveFile } from './files.mjs';
import { HttpError } from './http.mjs';
import { carry, copyThere, elsewhere, filmsKeepTheirs, keptAt, named, notOurs, shownAt, upOf } from './library-files.mjs';
import { isThere, linkPresence } from './library-links.mjs';
import { defaultPlace, shelfBack, shelfRemoved, shelfThrown } from './library-places.mjs';
import { libraryBundleEntry, libraryPath, libraryRel } from './saved.mjs';
import { moveToTrash, trashEach } from './trash.mjs';

const BIN = '.openfilm-bin';
/** For how long Undo can have it back (ui/src/lib/library-bin.ts says the same). */
export const UNDO_MS = 10 * 60_000;
const ID = /^[0-9a-f-]{36}$/;

/**
 * `from`: where it was, below the top of the folder it is kept in. `kind`: `link` is a folder that was only pointed at, or
 * what is nowhere any more. `after`: what it stood after among the library's folders. `trashed`: the system's trash has it.
 * @typedef {{ v: 1, name: string, from: string, at: number, kind: 'file' | 'folder' | 'link', after?: string, trashed?: boolean }} Item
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

/** @param {string} path @param {string} abs @param {import('node:fs').Stats} entry @returns {Promise<Item['kind']>} */
async function kindIs(path, abs, entry) {
  if (entry.isSymbolicLink()) {
    const presence = await linkPresence(resolve(dirname(abs), await readlink(abs)));
    const info = presence === 'present' ? await stat(abs).catch(() => null) : null;
    return (info ? info.isDirectory() : await seenFolder(path) || presence === 'gone') ? 'link' : 'file';
  }
  return entry.isDirectory() && !await libraryBundleEntry(path) ? 'folder' : 'file';
}

/** Out of the library, and kept. @param {string} lib @param {string} rel @returns {Promise<Kept>} */
async function throwOne(lib, rel) {
  const at = keptAt(lib, rel);
  const abs = join(at.root, at.rel);
  const entry = at.rel ? lstatSync(abs, { throwIfNoEntry: false }) : undefined;
  if (!entry) throw new FileError(`${rel || 'The library'} is not there to be thrown away`, 404);
  if (!entry.isSymbolicLink()) notOurs(realpathSync.native(inside(at.root, at.rel)));
  const home = at.root === lib || entry.dev !== (await stat(lib)).dev ? { root: at.root, within: at.within } : { root: lib, within: '' };
  const id = randomUUID(), name = basename(abs), path = libraryPath(rel);
  /** @type {Item} */
  let item = { v: 1, name, from: home.root === lib ? rel : at.rel, at: Date.now(), kind: await kindIs(path, abs, entry) };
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
    if (after !== undefined) { item = { ...item, after }; await writeAtomic(recordOf(home, id), `${JSON.stringify(item)}\n`); }
  } catch { /* put back, it stands at the end of the folders */ }
  return { id, home, item, path: to };
}

/** The same files under a second name, in folders of their own; nothing is written over. @param {string} a @param {string} b */
async function secondName(a, b) {
  const entry = await lstat(a);
  if (entry.isSymbolicLink()) { await symlink(await readlink(a), b); return; }
  if (!entry.isDirectory()) { await link(a, b); return; }
  await mkdir(b);
  try { for (const name of await readdir(a)) await secondName(join(a, name), join(b, name)); } catch (error) { await rm(b, { recursive: true, force: true }); throw error; }
}
/** Where it was, with the words beside it, for the system's trash to take from there; none where a file can not have two names. @param {Kept} one @returns {Promise<string[]>} */
async function whereItWas({ id, home, item }) {
  const dir = dirname(join(home.root, item.from));
  /** @type {string[]} */ const there = [];
  try {
    for (const name of await readdir(folderOf(home, id))) {
      const at = join(dir, name);
      /* words that are another recording's too are there still: they are that one's */
      if (name !== item.name && lstatSync(at, { throwIfNoEntry: false })) continue;
      await secondName(join(folderOf(home, id), name), at);
      there.push(at);
    }
    return there;
  } catch { for (const at of there) await rm(at, { recursive: true, force: true }); return []; }
}
/** Whether there is something of it to take to the trash: of what is only pointed at there is not. @param {Kept} one */
const isItself = async ({ id, home, item }) => item.kind !== 'link' && !(await lstat(join(folderOf(home, id), item.name))).isSymbolicLink();

/** Into the system's trash, those that are not there yet. Answers those it did not take, and why. @param {readonly Kept[]} all @returns {Promise<Map<Kept, unknown>>} */
async function toTrash(all) {
  const from = /** @type {[Kept, string[]][]} */ ([]);
  for (const one of all) if (!one.item.trashed && await isItself(one)) from.push([one, await whereItWas(one)]);
  const refused = await trashEach(from.flatMap(([, paths]) => paths));
  /** @type {Map<Kept, unknown>} */ const stay = new Map();
  for (const [one, paths] of from) {
    if (!paths.length) continue;
    const not = paths.find((path) => refused.has(path));
    if (not) { stay.set(one, refused.get(not)); for (const path of paths) if (refused.has(path)) await rm(path, { recursive: true, force: true }); continue; }
    one.item = { ...one.item, trashed: true };
    await writeAtomic(recordOf(one.home, one.id), `${JSON.stringify(one.item)}\n`);
  }
  return stay;
}

/** It is not here any more, and neither is the bin when it was the last. `all`: with what is still in its folder. */
async function clear(/** @type {Home} */ home, /** @type {string} */ id, all = false) {
  try { await (all ? rm(folderOf(home, id), { recursive: true, force: true }) : rmdir(folderOf(home, id))); } catch (error) { if (all) throw error; return; }
  await rm(recordOf(home, id), { force: true });
  await rmdir(join(home.root, BIN)).catch(() => {});
}

/** Those of these that are in none of the others: a folder goes with all that is in it. @param {readonly string[]} rels */
const outermost = (rels) => [...new Set(rels)].filter((rel, _, all) => !all.some((other) => rel.startsWith(`${other}/`)));

/** Why it stayed, for the page to say in its own words: what the Recycle Bin of Windows does not take (trash.mjs). */
const told = (/** @type {unknown} */ error) => ({ error: why(error), ...(error instanceof HttpError && error.extra?.code === 'recycle' ? { recycle: error.extra } : {}) });

/**
 * Files and folders of the library into the system's trash. One that can not go does not keep the others.
 * @param {string} lib @param {readonly string[]} rels @returns {Promise<{ thrown: { id: string, path: string }[], failed: { path: string, error: string, recycle?: unknown }[] }>}
 */
export const throwAway = (lib, rels) => inTurn(async () => {
  /** @type {{ id: string, path: string }[]} */ let thrown = [];
  /** @type {{ path: string, error: string, recycle?: unknown }[]} */ const failed = [];
  /** @type {Map<string, Kept>} */ const kept = new Map();
  /* a recording takes its words along: asked for as well they come last, and when they are not there by then they went with it */
  const areWords = (/** @type {string} */ rel) => Number(extname(rel) === '.vtt');
  const tookIt = (/** @type {string} */ rel) => [...kept].find(([other]) => dirname(other) === dirname(rel) && isWordsOf(basename(other, extname(other)), basename(rel)))?.[1].id;
  for (const rel of outermost(rels).sort((a, b) => areWords(a) - areWords(b))) {
    const path = libraryPath(rel);
    try { const one = await throwOne(lib, rel); kept.set(rel, one); thrown.push({ id: one.id, path }); } catch (error) {
      const id = areWords(rel) && error instanceof FileError && error.status === 404 ? tookIt(rel) : undefined;
      if (id) thrown.push({ id, path }); else failed.push({ path, ...told(error) });
    }
  }
  await moveAssets([...kept].map(([rel, one]) => [libraryPath(rel), one.path]), { unlisted: true });
  const stay = await toTrash([...kept.values()]);
  if (stay.size) {
    await backAll(lib, [...stay.keys()]);
    const stayed = new Map([...stay].map(([one, error]) => [one.id, error]));
    failed.push(...thrown.filter(({ id }) => stayed.has(id)).map(({ id, path }) => ({ path, ...told(stayed.get(id)) })));
    thrown = thrown.filter(({ id }) => !stayed.has(id));
  }
  if (thrown.length) setTimeout(() => { void sweepBin(lib).catch(() => {}); }, UNDO_MS + 1000).unref();
  return { thrown, failed };
});

/* ── put back ── */

/** These of what is kept, by their ids. @param {string} lib @param {unknown} ids */
async function those(lib, ids) {
  if (!Array.isArray(ids) || !ids.length || ids.length > 100_000 || ids.some((id) => typeof id !== 'string' || !ID.test(id))) throw new FileError('What was thrown away, by its ids.');
  const all = new Map((await everything(lib)).map((one) => [one.id, one]));
  const asked = /** @type {string[]} */ ([...new Set(ids)]);
  return { found: asked.flatMap((id) => all.get(id) ?? []), lost: asked.filter((id) => !all.has(id)) };
}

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

/** @param {string} lib @param {Kept} one @returns {Promise<string>} its place in the library now */
async function backOne(lib, one) {
  const { at, dir, place, made } = await openedFor(lib, upOf(from(one)));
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
 * Put back where they were. What is in the way keeps its name: these are given a number then.
 * @param {string} lib @param {unknown} ids
 * @returns {Promise<{ back: { id: string, path: string }[], failed: { id: string, error: string }[] }>}
 */
export const putBack = (lib, ids) => inTurn(async () => {
  const { found, lost } = await those(lib, ids);
  const { back, failed } = await backAll(lib, found);
  return { back, failed: [...lost.map((id) => ({ id, error: 'That is not kept any more.' })), ...failed] };
});
/** @param {string} lib @param {readonly Kept[]} found */
async function backAll(lib, found) {
  /** @type {{ id: string, path: string }[]} */ const back = [];
  /** @type {{ id: string, error: string }[]} */ const failed = [];
  /** @type {[string, string][]} */ const moves = [];
  /** @type {(() => Promise<void>)[]} */ const after = [];
  /* a folder before what was thrown out of it earlier: that goes into it again */
  for (const one of [...found].sort((a, b) => from(a).split('/').length - from(b).split('/').length || Number(b.item.kind !== 'file') - Number(a.item.kind !== 'file'))) {
    try {
      const rel = await backOne(lib, one);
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
}

/* ── gone ── */

/** Not kept any longer. What the trash did not have yet goes there first; what it does not take is in the library again. @param {string} lib @param {readonly Kept[]} all @returns {Promise<{ gone: number, failed: { id: string, error: string }[] }>} */
async function letGo(lib, all) {
  /** @type {{ id: string, error: string }[]} */ const failed = [];
  /** @type {string[]} */ const gone = [];
  const stay = await toTrash(all);
  if (stay.size) { await backAll(lib, [...stay.keys()]); for (const [{ id }, error] of stay) failed.push({ id, error: why(error) }); }
  for (const one of all) {
    if (stay.has(one)) continue;
    const { id, home, item, path } = one;
    const dir = folderOf(home, id);
    try {
      await filmsKeepTheirs(placeIn(home, id, item.name));
      if (item.kind === 'link') await emptyUnseen(lib, item.from, join(dir, item.name));
      /* it could have no second name: it is the one there is */
      else if (!one.item.trashed && await isItself(one)) for (const name of await readdir(dir)) await outOf(join(dir, name), join(dirname(join(home.root, item.from)), name));
      await clear(home, id, true);
      gone.push(path);
      if (item.kind !== 'file') shelfRemoved(path);
    } catch (error) { failed.push({ id, error: why(error) }); }
  }
  if (gone.length) await forgetAssets(gone);
  return { gone: gone.length, failed };
}
/** Into the trash from where it was, when that is free and there still; else from where it is kept. @param {string} at @param {string} was */
async function outOf(at, was) {
  const free = !lstatSync(was, { throwIfNoEntry: false }) && await rename(at, was).then(() => true, () => false);
  if (!free) { await moveToTrash(at); return; }
  try { await moveToTrash(was); } catch (error) { await rename(was, at).catch(() => {}); throw error; }
}
/** A folder that is no longer the library's had a bin of its own: what is in it goes to the system's trash. @param {string} lib @param {string} within @param {string} abs */
async function emptyUnseen(lib, within, abs) {
  if (!await isThere(abs)) return;
  const root = await realpath(abs);
  if (!(await homes(lib)).some((home) => home.root === root)) await letGo(lib, await keptIn({ root, within }));
}
/** What Undo is over for is let go of. @param {string} lib */
export const sweepBin = (lib, now = Date.now()) => inTurn(async () => letGo(lib, (await everything(lib)).filter(({ item }) => now - item.at >= UNDO_MS)));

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
