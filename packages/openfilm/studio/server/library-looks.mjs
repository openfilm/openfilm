// @ts-check
/**
 * What the library finds out by itself about the person's files, for its wall and its 整理 (studio/ui
 * components/library-page Tidy): pictures taken one after another of the same thing, a file kept twice, what was shot
 * by mistake or came out blurred or dark, and what was moved, with where it is now. It only looks. What is done about
 * any of it is the person's to press.
 *
 * Every file's fingerprint is taken while the file is there: one that is gone tomorrow is told by it wherever it went.
 * How a picture looks (picture-look.mjs) is only worked out for those it can say something of, and kept with the rest
 * of what is known of the file (library-facts.mjs), so it is read once.
 */
import { basename } from 'node:path';
import { fingerprint } from '../../src/media-fingerprint.mjs';
import { catalogListing, filmsUsing, underAny } from './asset-library.mjs';
import { diskOf, goneOf, isThere } from './library-links.mjs';
import { frame } from './derived.mjs';
import { readable } from './files.mjs';
import { activeFileSpace } from './file-spaces.mjs';
import { factsUnder, keepFact, keptFacts, libraryFacts } from './library-facts.mjs';
import { movedTo } from './media-reconnect.mjs';
import { alike, greysOf, lookOf } from './picture-look.mjs';
import { libraryRel, libraryRoot } from './saved.mjs';

/** @typedef {import('./library-facts.mjs').Listed} Listed @typedef {import('./library-facts.mjs').Known} Known */
/**
 * @typedef {{ path: string, name: string, folder: boolean, was: string, to: string | null, away?: string, files: number, films: string[] }} Lost
 *   `to`: where it is now, when that was found; `away`: the disk it is on is not connected, which is not lost
 * @typedef {{ best: string, files: string[], same?: boolean }} Group  `best`: the sharpest of them; `same`: the same bytes
 * @typedef {{ path: string, why: 'blurred' | 'dark' | 'slip' }} Poor
 */

/** Taken within this of the one before, two pictures of a folder may be of the same thing. */
const TOGETHER_MS = 30_000;
/** How alike two such pictures are, at the least (picture-look `alike`): a hundred different photos stay under it in pairs, one's own hands moving never do. */
const ALIKE = 0.86;
/** Sharp nowhere: a photo as it should be is above 12, one as blurred as to be of no use under 5. */
const BLURRED = 5;
/** Its lightest parts are nearly black (of 255). */
const DARK = 36;
/** Shorter than this, a clip was started and stopped by mistake. */
const SLIP_MS = 1000;

/** What a camera or a phone calls its files: what is judged is what was shot, never a drawing or a page. */
const SHOT = /^(IMG|_?MG_|_?DS[CF]|GOPR|G[HX]\d|DJI|MVI|MOV|VID|PXL|HDR|[CPR]\d{4}|\d{8}[_-]\d{6}|WhatsApp|mmexport|微信(图片|视频))/i;
const shot = (/** @type {Listed} */ file, /** @type {Known} */ known) => Boolean(known.by) || SHOT.test(basename(file.path));
const photo = (/** @type {Listed} */ file) => file.kind === 'image' && !file.saved && !/\.(svgz?|gif)$/i.test(file.path);
const folderOf = (/** @type {string} */ path) => path.slice(0, path.lastIndexOf('/'));
/** What has a page of its own in the library, or is a pack of the person's own: no footage. */
const ASIDE = /^saved\/OpenFilm Brands\//;

/* ── found out behind the page ─────────────────────────────────────────── */

const AT_ONCE = 3;
/** @type {{ key: string, run: () => Promise<void> }[]} */
let queue = [];
const queued = new Set();
let working = 0;
/** @type {Set<() => void>} */
const watchers = new Set();
function work() {
  while (working < AT_ONCE && queue.length) {
    const one = /** @type {{ key: string, run: () => Promise<void> }} */ (queue.shift());
    working += 1;
    void one.run().catch(() => {}).finally(() => {
      working -= 1;
      queued.delete(one.key);
      if (!queue.length && !working) for (const tell of [...watchers]) tell();
      work();
    });
  }
}
/** @param {string} key @param {() => Promise<void>} run @param {boolean} [first] */
function later(key, run, first = false) {
  if (queued.has(key)) return;
  queued.add(key);
  if (first) queue.unshift({ key, run }); else queue.push({ key, run });
  work();
}
/** All that is asked for is found out, or `ms` have gone by. @param {number} ms */
function settled(ms) {
  if (!queue.length && !working) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => { clearTimeout(timer); watchers.delete(done); resolve(undefined); };
    const timer = setTimeout(done, ms);
    watchers.add(done);
  });
}

/** @param {string} root @param {Listed} file */
const markOne = (root, file) => later(`f:${file.path}`, async () => {
  const fp = await fingerprint(readable(root, libraryRel(file.path)));
  if (fp) keepFact(file, { f: fp });
});
/** The fingerprint of one that is asked about: as it is kept, else taken now. @param {Listed} file @returns {Promise<string | undefined>} */
export async function printOf(file) {
  const had = (await keptFacts([file])).get(file.path)?.f;
  if (had) return had;
  const fp = await fingerprint(readable(await libraryRoot(), libraryRel(file.path))).catch(() => null);
  if (fp) keepFact(file, { f: fp });
  return fp ?? undefined;
}
/** @param {string} root @param {Listed} file @param {boolean} [first] */
const lookOne = (root, file, first) => later(`k:${file.path}`, async () => {
  try {
    const { grey, w, h } = await greysOf(await frame(root, libraryRel(file.path), 0, 800));
    const look = lookOf(grey, w, h);
    keepFact(file, { k: [look.sharp, look.light, look.range, look.small] });
  } catch { keepFact(file, { k: null }); }
}, first);

/* ── what it says ──────────────────────────────────────────────────────── */

/** Photos of a folder taken within moments of each other, one after the next. @param {readonly Listed[]} files @param {Map<string, Known>} known */
function bursts(files, known) {
  /** @type {Map<string, Listed[]>} */
  const folders = new Map();
  for (const file of files) if (photo(file) && known.has(file.path)) {
    const folder = folderOf(file.path);
    const list = folders.get(folder);
    if (list) list.push(file); else folders.set(folder, [file]);
  }
  const at = (/** @type {Listed} */ file) => known.get(file.path)?.t ?? file.mtime;
  const shape = (/** @type {Listed} */ file) => { const { w = 0, h = 0 } = known.get(file.path) ?? {}; return h ? w / h : 0; };
  /** @type {Listed[][]} */
  const runs = [];
  for (const list of folders.values()) {
    list.sort((a, b) => at(a) - at(b) || a.path.localeCompare(b.path));
    /** @type {Listed[]} */
    let run = [];
    for (const file of list) {
      const last = run.at(-1);
      if (last && (at(file) - at(last) > TOGETHER_MS || Math.abs(shape(file) - shape(last)) > 0.02)) { if (run.length > 1) runs.push(run); run = []; }
      run.push(file);
    }
    if (run.length > 1) runs.push(run);
  }
  return runs;
}
/**
 * The groups among them whose looks are known. @param {Listed[][]} runs @param {Map<string, Known>} known @returns {Group[]}
 */
function groupsOf(runs, known) {
  /** @type {Group[]} */
  const groups = [];
  const look = (/** @type {Listed} */ file) => known.get(file.path)?.k ?? null;
  for (const run of runs) {
    /** @type {Listed[]} */
    let group = [];
    const close = () => { if (group.length > 1) groups.push({ best: [...group].sort((a, b) => (look(b)?.[0] ?? 0) - (look(a)?.[0] ?? 0))[0].path, files: group.map((file) => file.path) }); group = []; };
    for (const file of run) {
      const own = look(file);
      /* like the one before it, or like the group's first: one moves a little from shot to shot */
      if (!own || (group.length && !group.slice(-1).concat(group[0]).some((other) => alike(/** @type {string} */ (look(other)?.[3]), own[3]) >= ALIKE))) close();
      if (own) group.push(file);
    }
    close();
  }
  return groups;
}

/**
 * For the wall: the photos that are nearly the same, as far as they are known by now; what is not is found out behind it,
 * and every file's fingerprint with it. @param {{ files: readonly Listed[] }} listing @returns {Promise<Group[]>}
 */
export async function nearlySame(listing) {
  const root = await libraryRoot();
  const files = listing.files.filter((file) => !ASIDE.test(file.path));
  const known = await keptFacts(files);
  const runs = bursts(files, known);
  for (const file of runs.flat()) if (known.get(file.path)?.k === undefined) lookOne(root, file);
  for (const file of files) { const one = known.get(file.path); if (one && !one.f && !file.saved) markOne(root, file); }
  return groupsOf(runs, known);
}

/** What is known of what they led to: a listing may have none of it any more. @param {any} listing @param {string[]} gone */
function lostLinks(listing, gone) {
  return Promise.all(gone.map(async (path) => {
    const link = /** @type {Record<string, { to: string }>} */ (listing.links)[path];
    const known = await factsUnder(path);
    const inside = [...known].filter(([at]) => at !== path);
    const one = known.get(path);
    const folder = listing.folders.includes(path) || inside.length > 0;
    const wanted = (/** @type {string} */ at, /** @type {Known | undefined} */ is) => ({ path: at, was: folder ? link.to + at.slice(path.length) : link.to, ...(is?.f ? { fp: is.f, size: is.s } : {}) });
    return { path, name: basename(link.to) || basename(path), folder, linked: true, was: link.to, files: folder ? inside.map(([at, is]) => wanted(at, is)) : [wanted(path, one)] };
  }));
}

/** Where moved ones went is looked for once in a while: the search goes through folders. @type {{ key: string, at: number, to: Map<string, string> } | null} */
let sought = null;
const SEEK_AGAIN_MS = 5 * 60_000;

/**
 * All there is to put in order. `wait`: once more of it is known. `left` of `of`: photos not looked at yet.
 * @param {{ wait?: boolean, others?: (at: string) => string[] }} [o]
 * @returns {Promise<{ lost: Lost[], alike: Group[], same: Group[], poor: Poor[], left: number, of: number }>}
 */
export async function libraryTidy({ wait = false, others } = {}) {
  const root = await libraryRoot();
  const { owns } = await activeFileSpace(root);
  const listing = await catalogListing('saved', 'all');
  const files = /** @type {Listed[]} */ (listing.files).filter((file) => owns(file.path) && !ASIDE.test(file.path));
  const { left: unread } = await libraryFacts(/** @type {Listed[]} */ (listing.files), wait ? 6000 : 1500, Object.keys(listing.links));
  let known = await keptFacts(files);
  const gone = (await goneOf(listing.links)).filter(owns);
  const gonePaths = new Set(gone);
  const there = files.filter((file) => !underAny(file.path, gonePaths));
  const runs = bursts(there, known);
  /* the photos: those that may be alike first, then the rest of what was shot, the newest first */
  const near = new Set(runs.flat().map((file) => file.path));
  const judged = there.filter((file) => { const one = known.get(file.path); return one && photo(file) && (near.has(file.path) || shot(file, one)); }).sort((a, b) => Number(near.has(b.path)) - Number(near.has(a.path)) || b.mtime - a.mtime);
  for (const file of judged) if (known.get(file.path)?.k === undefined) lookOne(root, file);
  for (const file of there) { const one = known.get(file.path); if (one && !one.f && !file.saved) markOne(root, file); }
  await settled(wait ? 2500 : 600);
  known = await keptFacts(files);

  const groups = groupsOf(runs, known);
  /** @type {Map<string, Listed[]>} */
  const prints = new Map();
  /* only what lies in the library's own folder: the same file on a disk that is only pointed at may be the backup of it */
  const pointed = new Set(Object.keys(listing.links));
  const ownOnes = there.filter((file) => !underAny(file.path, pointed));
  for (const file of ownOnes) {
    const print = known.get(file.path)?.f;
    if (!print || !['video', 'image', 'audio'].includes(file.kind)) continue;
    const list = prints.get(print);
    if (list) list.push(file); else prints.set(print, [file]);
  }
  const grouped = new Set(groups.flatMap((group) => group.files));
  const same = [...prints.values()].filter((list) => list.length > 1 && !list.every((file) => grouped.has(file.path)))
    .map((list) => { const paths = list.sort((a, b) => a.path.split('/').length - b.path.split('/').length || a.mtime - b.mtime).map((file) => file.path); return { best: paths[0], files: paths, same: true }; });
  /** @type {Poor[]} */
  const poor = [];
  for (const file of there) {
    const one = known.get(file.path);
    if (!one || !shot(file, one)) continue;
    if (file.kind === 'video' && one.d && one.d < SLIP_MS) poor.push({ path: file.path, why: 'slip' });
    if (!photo(file) || !one.k) continue;
    const [sharp, light, range] = one.k;
    if (light < DARK) poor.push({ path: file.path, why: 'dark' });
    else if (sharp < BLURRED && range > 24) poor.push({ path: file.path, why: 'blurred' });
  }
  const missing = await lostLinks(listing, gone);
  /* a disk that is not connected is only away: what is on it is not lost, and is not looked for elsewhere */
  /** @type {Map<string, string>} */
  const away = new Map();
  for (const m of missing) { const disk = diskOf(m.was); if (disk && !await isThere(disk)) away.set(m.path, basename(disk) || disk); }
  const moved = missing.filter((m) => !away.has(m.path));
  const key = moved.map((m) => `${m.path}\0${m.was}`).sort().join('\n');
  if (moved.length && (sought?.key !== key || Date.now() - sought.at > SEEK_AGAIN_MS)) sought = { key, at: Date.now(), to: await movedTo(moved, { not: root, ...(others ? { others } : {}) }).catch(() => new Map()) };
  const used = missing.length ? await filmsUsing(listing.catalog.items) : {};
  return {
    lost: missing.map((m) => ({ path: m.path, name: m.name, folder: m.folder, was: m.was, to: away.has(m.path) ? null : sought?.to.get(m.path) ?? null, ...(away.has(m.path) ? { away: away.get(m.path) } : {}), files: m.files.length, films: [...new Set(Object.entries(used).flatMap(([path, films]) => (path === m.path || path.startsWith(`${m.path}/`) ? films : [])))] })),
    alike: groups, same, poor,
    left: unread + judged.filter((file) => known.get(file.path)?.k === undefined).length, of: judged.length,
  };
}
