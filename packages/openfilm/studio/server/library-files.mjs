// @ts-check
/**
 * What the person does to the files of their library (renames, moves, throws away, brings in), done where each is kept.
 *
 * A folder added to the library from this computer is linked and stays where it is. It is the person's as much as one
 * made in the library, shown and put in order with the rest, so a path of the library that goes through such a link is
 * taken to the place it leads to, and what files.mjs does to a project's files is done there, with that place for the
 * root: nothing outside it is reached, and a place the person never linked is not followed. (A link in a project stays
 * read-only: src/media-links.mjs.)
 *
 *   · Within one disk a file moves. To another disk it is copied and the original left alone: what
 *     is on a camera's card or a shared drive goes only when the person throws it away.
 *   · The films follow. One that links to a file which moved is pointed at its new place; one that links to a file
 *     about to be thrown away is given its own copy first.
 */
import { lstatSync, realpathSync } from 'node:fs';
import { readdir, rm, rmdir, stat, utimes } from 'node:fs/promises';
import { basename, dirname, extname, join, sep } from 'node:path';
import { savedRoot, libraryRoot } from '../../src/locations.mjs';
import { linkAllowed, mediaReferences } from '../../src/media-links.mjs';
import { ASSETS, FileError, KEEP, bringIn, cleanName, collect, freezeFrame, importFile, inside, isWordsOf, linkedFiles, moveFile, readable, relink, trashFile } from './files.mjs';
import { listProjects } from './projects.mjs';

/** @typedef {{ root: string, rel: string, within: string }} Kept
 * The place a file is kept in; its path there ('' the place itself); that place as a path of the library ('' the library's own) */

/**
 * Where a path of the library (`rel`, '' its top) is kept. A link the path itself ends at is the thing meant, unless
 * something goes `into` it.
 * @param {string} lib @param {string} rel @param {{ into?: boolean }} [o] @returns {Kept}
 */
export function keptAt(lib, rel, { into = false } = {}) {
  let root = lib, within = '', rest = rel ? rel.split('/') : [];
  for (let n = 1; n <= rest.length - (into ? 0 : 1);) {
    const abs = join(root, ...rest.slice(0, n));
    if (!lstatSync(abs, { throwIfNoEntry: false })?.isSymbolicLink()) { n += 1; continue; }
    const named = [within, ...rest.slice(0, n)].filter(Boolean).join('/');
    let real;
    try { real = realpathSync.native(abs); } catch { throw new FileError(`${named} cannot be reached: its disk is away, or it was moved`, 404); }
    if (!linkAllowed(real)) throw new FileError(`${named} is not a folder you added`);
    root = real; within = named; rest = rest.slice(n); n = 1;
  }
  return { root, rel: rest.join('/'), within };
}
/** What was done at a place, as a path of the library. */
export const named = (/** @type {Kept} */ { within }, /** @type {string} */ path) => (within ? `${within}/${path}` : path);
export const upOf = (/** @type {string} */ rel) => rel.split('/').slice(0, -1).join('/');

/** Where a file or folder really is, for the Finder to show. */
export function shownAt(/** @type {string} */ lib, /** @type {string} */ rel) {
  const at = keptAt(lib, rel, { into: true });
  return at.rel ? inside(at.root, at.rel) : at.root;
}

/* ── the films that link to what is kept in the library ── */

/** @typedef {{ root: string, rel: string, to: string }} FilmLink a link in a film's media, and where it leads */
/** @type {{ at: number, links: Promise<FilmLink[]> } | null} */
let known = null;
/** Many files are put in order one right after another: the films are looked through once for them, and anew after a pause. */
const KNOWN_MS = 250;

async function everyLink() {
  /** @type {FilmLink[]} */
  const out = [];
  for (const { path: root, missing } of await listProjects()) {
    if (missing) continue;
    const add = (/** @type {string} */ rel, /** @type {string} */ abs) => { try { out.push({ root, rel, to: realpathSync.native(abs) }); } catch { /* it leads nowhere now */ } };
    const walk = async (/** @type {string} */ dir) => {
      for (const entry of await readdir(join(root, dir), { withFileTypes: true }).catch(() => [])) {
        if (entry.name.startsWith('.')) continue;
        const rel = `${dir}/${entry.name}`;
        if (entry.isSymbolicLink()) add(rel, join(root, rel)); else if (entry.isDirectory()) await walk(rel);
      }
    };
    await walk(ASSETS);
    for (const reference of mediaReferences(root)) add(reference.name, reference.to);
  }
  return out;
}
/** The films' links to `real` or, a folder, to what is in it. @param {string} real */
async function linksTo(real) {
  if (!known || Date.now() - known.at > KNOWN_MS) known = { at: Infinity, links: everyLink() };
  const one = known;
  try {
    const links = await one.links;
    one.at = Date.now();
    return links.filter(({ to }) => to === real || to.startsWith(real + sep));
  } catch (error) { known = null; throw error; }
}

/* ── what is done ── */

/**
 * A file or folder of the library renamed or moved: { path, copied }. Never over another (409).
 * @param {string} lib @param {string} from @param {string} to @param {{ move?: typeof moveFile, pages?: string[] }} [o]
 * @returns {Promise<{ path: string, copied: boolean }>}
 */
export async function moveLibraryFile(lib, from, to, { move = moveFile, pages } = {}) {
  const a = keptAt(lib, from), b = keptAt(lib, to);
  const own = a.root === lib && b.root === lib;
  const entry = lstatSync(join(a.root, a.rel), { throwIfNoEntry: false });
  if (!entry) throw new FileError(`${from} is not there`, 404);
  /* a link of the library's own (big footage left on its disk) is not put into a folder of the person's: what it leads to is */
  if (entry.isSymbolicLink() && a.root !== b.root) return copyThere(a, b);
  try { return { path: named(b, await carry(a, b, { move, alone: !own, ...(pages ? { pages } : {}) })), copied: false }; }
  catch (error) {
    if (own || /** @type {NodeJS.ErrnoException} */ (error).code !== 'EXDEV') throw error;
    return copyThere(a, b);
  }
}

/**
 * Many at once, each for itself: one that can not go does not keep the rest from it. `taken`: something is there already.
 * @param {string} lib @param {readonly (readonly [from: string, to: string])[]} moves
 * @returns {Promise<{ moved: { from: string, path: string, copied: boolean }[], failed: { from: string, taken: boolean }[] }>}
 */
export async function moveLibraryFiles(lib, moves) {
  /** @type {{ from: string, path: string, copied: boolean }[]} */
  const moved = [];
  /** @type {{ from: string, taken: boolean }[]} */
  const failed = [];
  /* the pages that may show them are looked for once, not for each */
  const pages = await linkedFiles(lib);
  for (const [from, to] of moves) {
    try { moved.push({ from, ...await moveLibraryFile(lib, from, to, { pages }) }); }
    catch (error) { failed.push({ from, taken: /** @type {{ status?: number }} */ (error).status === 409 }); }
  }
  return { moved, failed };
}

/** What is in a folder and nobody put there: the system's own, and what keeps an empty one. */
const NOTHING = new Set([KEEP, '.DS_Store', 'Thumbs.db', 'desktop.ini']);
/** A folder taken away again when there is nothing in it: one with anything of the person's stays. @param {string} lib @param {string} rel @returns {Promise<boolean>} whether it went */
export async function dropEmptyFolder(lib, rel) {
  const at = keptAt(lib, rel);
  const dir = at.rel ? inside(at.root, at.rel) : '';
  if (!dir || !lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return false;
  const left = await readdir(dir);
  if (left.some((name) => !NOTHING.has(name))) return false;
  for (const name of left) await rm(join(dir, name), { force: true });
  return rmdir(dir).then(() => true, () => false);
}

/**
 * What is at `a` moved to `b` on the same disk, a recording's words with it, and the films that link to it, or to what is
 * in it, pointed at its new place. `alone`: no page is written again for it. Answers its path there.
 * @param {Kept} a @param {Kept} b @param {{ move?: typeof moveFile, alone?: boolean, pages?: string[] }} [o] `pages`: files.mjs moveFile
 */
export async function carry(a, b, { move = moveFile, alone = true, pages } = {}) {
  const real = lstatSync(join(a.root, a.rel), { throwIfNoEntry: false })?.isSymbolicLink() ? '' : realpathSync.native(inside(a.root, a.rel));
  const films = real ? await linksTo(real) : [];
  const { path } = await move(a.root, a.rel, b.rel, alone ? { toRoot: b.root, alone } : pages ? { pages } : {});
  if (!films.length) return path;
  known = null;
  const now = realpathSync.native(join(b.root, path));
  for (const film of films) await relink(film.root, film.rel, now + film.to.slice(real.length)).catch(() => {});
  return path;
}

/** A copy of what is at `a` at `b`, whole before it is seen there and dated as it was; a recording's words come along. */
export async function copyThere(/** @type {Kept} */ a, /** @type {Kept} */ b) {
  const name = cleanName(basename(b.rel));
  const dir = upOf(b.rel);
  const rel = dir ? `${dir}/${name}` : name;
  if (lstatSync(inside(b.root, rel), { throwIfNoEntry: false })) throw new FileError(`${named(b, rel)} is already there`, 409);
  const source = realpathSync.native(readable(a.root, a.rel));
  const stem = basename(source, extname(source)), newStem = basename(name, extname(name));
  const words = (await readdir(dirname(source)).catch(() => [])).filter((beside) => beside !== basename(source) && isWordsOf(stem, beside));
  const [landed] = await bringIn(b.root, dir, [source, ...words.map((beside) => join(dirname(source), beside))], 'copy', {
    anywhere: true, sourceName: (path) => (path === source ? name : newStem + basename(path).slice(stem.length)),
  });
  /* when it was shot may be known by nothing else */
  const { atime, mtime } = await stat(source);
  await utimes(join(b.root, landed), atime, mtime).catch(() => {});
  return { path: named(b, landed), copied: true };
}

/**
 * A file or folder of the library into the system's trash (its own disk's); a link is only taken away. A film that
 * links to it has its own copy before it goes: where that cannot be made, it stays.
 * @param {string} lib @param {string} rel
 */
export async function trashLibraryFile(lib, rel) {
  const at = keptAt(lib, rel);
  if (at.rel) await filmsKeepTheirs(at);
  await trashFile(at.root, at.rel);
}

/** Refused for a folder that has the library itself or the projects in it. @param {string} real */
export function notOurs(real) {
  for (const own of [savedRoot(), libraryRoot()]) {
    let base; try { base = realpathSync.native(own); } catch { continue; }
    if (base === real || base.startsWith(real + sep)) throw new FileError('The library and the projects are in this folder: it cannot be thrown away.', 403);
  }
}
/** What is at a place is about to go for good: each film that links to it has its own copy first. A link itself is only taken away. @param {Kept} at */
export async function filmsKeepTheirs(at) {
  if (lstatSync(join(at.root, at.rel), { throwIfNoEntry: false })?.isSymbolicLink()) return;
  const real = realpathSync.native(inside(at.root, at.rel));
  notOurs(real);
  const films = await linksTo(real);
  if (films.length) known = null;
  for (const film of films) {
    try { await collect(film.root, film.rel); }
    catch (error) { throw new FileError(`${basename(film.root)} plays ${basename(real)} from here, and a copy for it could not be made: ${/** @type {Error} */ (error).message}`, 409); }
  }
}

/** A file sent to the library (dropped on it), kept in the folder it was sent to; `onThere`: told when the same one was there. @param {string} lib @param {string} rel @param {NodeJS.ReadableStream} body @param {() => void} [onThere] */
export async function importLibraryFile(lib, rel, body, onThere) {
  const at = keptAt(lib, rel);
  const { path, reused } = await importFile(at.root, at.rel, body);
  if (reused) onThere?.();
  return named(at, path);
}

/**
 * Files or folders of this computer into a folder of the library (bringIn): into one of the person's own elsewhere they
 * are put as files, never as links.
 * @param {string} lib @param {string} into @param {string[]} paths @param {'copy' | 'link' | 'auto'} mode @param {Parameters<typeof bringIn>[4]} o
 */
export async function bringIntoLibrary(lib, into, paths, mode, o) {
  const at = keptAt(lib, into, { into: true });
  if (at.root === lib) return bringIn(lib, into, paths, mode, o);
  if (mode === 'link') throw new FileError('A folder kept elsewhere takes files, not links to them.');
  return (await bringIn(at.root, at.rel, paths, 'copy', o)).map((path) => named(at, path));
}

/** `Waves 0′05″`: the clip a picture is of, and the moment. */
const momentName = (/** @type {string} */ stem, /** @type {number} */ ms, /** @type {number} */ n) => {
  const all = Math.floor(ms / 1000);
  return `${stem} ${Math.floor(all / 60)}′${String(all % 60).padStart(2, '0')}″${n === 1 ? '' : ` ${n}`}`;
};
/**
 * The frame of a clip at `ms` kept as a picture of its own, at its full size, beside the clip; where nothing can be
 * written there (a disk only read from), in the folder `otherwise`. `taken`: when the clip was shot (ms); the picture is
 * dated as its moment was, and stands beside the clip wherever things go by their day.
 * @param {string} lib @param {string} rel @param {number} ms @param {{ taken?: number, otherwise?: string }} [o] @returns {Promise<string>}
 */
export async function keepFrame(lib, rel, ms, { taken, otherwise } = {}) {
  const at = keptAt(lib, rel);
  let to = at;
  let path;
  try { path = await freezeFrame(at.root, at.rel, ms, { name: momentName }); } catch (error) {
    if (otherwise === undefined || !['EACCES', 'EPERM', 'EROFS'].includes(String(/** @type {NodeJS.ErrnoException} */ (error).code))) throw error;
    to = keptAt(lib, otherwise, { into: true });
    path = await freezeFrame(at.root, at.rel, ms, { name: momentName, into: to });
  }
  if (taken !== undefined) await utimes(inside(to.root, path), new Date(), new Date(taken + ms)).catch(() => {});
  return named(to, path);
}

/** Whether a path of the library is kept in a linked folder, whose files are known by reading it (asset-library.mjs), not by asking for all of them. */
export const elsewhere = (/** @type {string} */ lib, /** @type {string} */ rel) => keptAt(lib, rel).root !== lib;
