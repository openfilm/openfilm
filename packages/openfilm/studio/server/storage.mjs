// @ts-check
/**
 * The room the person's projects take on disk, and the part of it that can be given back.
 *
 * A project's folder holds its work (film.html, its pages, assets/) and, hidden in `.openfilm/`, what Studio keeps for
 * it: versions, conversations and logs, and a cache. The cache is what can be made again from the work: frames and
 * waveforms for the timeline, lighter copies of heavy footage for the preview, copies a render seeks in, the parts of
 * a render, what `look` drew. It grows unseen (half an hour of footage can leave gigabytes of it), so Settings says
 * how much there is and clears it. Whatever is cleared is made again the next time it is needed, and nothing else is
 * touched: not the work, not the versions, not what a conversation keeps to undo a turn (`turn-files`, in the cache
 * folder too).
 *
 * The largest of it goes by itself: the copies of footage a render seeks in and the preview plays are kept for as long
 * as they are used, and swept away once no one used them for a month, or their footage changed (sweepProjectCopies).
 * And all of it together is kept under a budget, and a disk with projects on it keeps some room free: the least lately
 * used goes first, what was used in the last hours never (keepWithin). When a disk is short of room all the same, the
 * desktop sidebar says so and clears it in one press (storageHint).
 *
 * Media kept elsewhere and linked (src/media-links.mjs) takes no room in the project: a link is not followed.
 *
 * The library (Saved) keeps a cache of its own the same way: the pictures, waveforms and copies made of the person's
 * own media, the pictures of their HEIC photos among them. It is counted, cleared and kept within the budget with the
 * projects' (cacheHomes).
 */
import { lstat, readdir, rm, stat, statfs } from 'node:fs/promises';
import { basename, dirname, join, relative, isAbsolute, resolve } from 'node:path';
import { USED } from '../../src/cache-sweep.mjs';
import { taken, walkRoom } from '../../src/folder-room.mjs';
import { ASSET_FOLDERS, assetFolder, libraryRoot, savedRoot, setSharedPref, sharedHome, sharedPref, studioHomeDir } from '../../src/locations.mjs';
import { sweepSeek } from '../../src/seekable.mjs';
import { mySkillsDir, skillsIn } from '../../src/skills.mjs';
import { fileSpaces } from './file-spaces.mjs';
import { clonedMedia } from './history-records.mjs';
import { KEEP_DAYS, tidyHistory } from './history-tidy.mjs';
import { communityCache, libraryCache } from './library.mjs';
import { PACKS } from './own-packs.mjs';
import { TOOL_DIR, listProjects } from './projects.mjs';
import { sweepProxies } from './proxies.mjs';
import { binDelete, binList } from './recycle-bin.mjs';

/**
 * The cache's folders that hold only what can be made again: among them where a draft's drawn clips went, for the next
 * draft to clone them from there (draft-media), the timeline's strips of footage pictures (strips), what pages were
 * found to be (pagefacts) and the pictures made of HEIC photos (heic), which were kept for good before.
 */
const CLEARABLE = new Set(['audio', 'frames', 'look', 'pageframes', 'posters', 'preview', 'probe', 'render', 'seek', 'waves', 'proxies', 'playable', 'commits', 'export',
  'draft-media', 'strips', 'pagefacts', 'heic']);
/** The ones a render, an export or an agent at work reads back before it is done: left alone while one may be running. */
const IN_USE = new Set(['render', 'seek', 'export', 'look', 'draft-media', 'heic']);
/** Written this recently, a render's parts are a render under way (one started from a terminal is not Studio's to know of). */
const RECENT = 15 * 60_000;

/**
 * @typedef {{ total: number, media: number, cache: number, clearable: number, history: number, talk: number }} Usage
 *   bytes: all of the folder; its assets/; its cache, and the part of it that can be cleared; its versions; its
 *   conversations and logs
 */

/** The folders that keep a cache of what can be made again: every listed project that is there, and the library. */
async function cacheHomes() {
  const homes = (await listProjects()).filter((p) => !p.missing).map((p) => p.path);
  const saved = savedRoot();
  return homes.some((path) => resolve(path) === resolve(saved)) ? homes : [...homes, saved];
}

/** What a project takes on disk. @param {string} root @returns {Promise<Usage>} */
export async function projectUsage(root) {
  const usage = { total: 0, media: 0, cache: 0, clearable: 0, history: 0, talk: 0 };
  /* a version's footage that is the project's own, cloned: the disk counts it whole, and it takes no room */
  const cloned = await clonedMedia(root);
  const count = (/** @type {string[]} */ below, /** @type {number} */ bytes, /** @type {string} */ name) => {
    if (cloned.has(name) && below[1] === 'history' && below[2] === 'media') return;
    usage.total += bytes;
    if (below[0] === 'assets') usage.media += bytes;
    if (below[0] !== TOOL_DIR) return;
    if (below[1] === 'cache') {
      usage.cache += bytes;
      if (CLEARABLE.has(below[2] ?? '')) usage.clearable += bytes;
    } else if (below[1] === 'history') usage.history += bytes;
    else if (below[1] === 'chat' || below[1] === 'logs') usage.talk += bytes;
  };
  /* the work first: a link to it that a conversation keeps to undo a turn takes no room of its own */
  /** @type {Set<string>} */
  const seen = new Set();
  await walkRoom(root, count, { seen, skip: TOOL_DIR });
  await walkRoom(join(root, TOOL_DIR), count, { below: [TOOL_DIR], seen });
  return usage;
}

/** Whether something was written in `dir`, or in a folder of it, within {@link RECENT}. */
async function written(/** @type {string} */ dir, /** @type {number} */ now) {
  const fresh = async (/** @type {string} */ at) => { const info = await stat(at).catch(() => null); return Boolean(info && now - info.mtimeMs < RECENT); };
  if (await fresh(dir)) return true;
  for (const name of await readdir(dir).catch(() => [])) if (await fresh(join(dir, name))) return true;
  return false;
}

/**
 * Clear what a project's cache holds that can be made again. `busy`: an export of Studio's or an agent is at work in
 * it, so what a render reads back is left; it is left too when a render wrote there a moment ago. A file that
 * cannot be removed (open in a player, on Windows) stays. Returns the bytes given back.
 * @param {string} root @param {{ busy?: boolean, now?: number }} [o]
 */
export async function clearProjectCache(root, { busy = false, now = Date.now() } = {}) {
  const cache = join(root, TOOL_DIR, 'cache');
  const before = (await projectUsage(root)).clearable;
  const rendering = busy || await written(join(cache, 'render'), now) || await written(join(cache, 'export'), now);
  for (const name of await readdir(cache).catch(() => [])) {
    if (!CLEARABLE.has(name) || (rendering && IN_USE.has(name))) continue;
    await rm(join(cache, name), { recursive: true, force: true }).catch(() => {});
  }
  hinted = null;
  return Math.max(0, before - (await projectUsage(root)).clearable);
}

/**
 * Sweep the copies of footage of every listed project that is there (src/cache-sweep.mjs): the copies a render seeks
 * in (src/seekable.mjs sweepSeek) and the preview's proxies (proxies.mjs sweepProxies) that no one used for a month,
 * and after a day those of footage changed since. A project is swept whether it is open or not: one not opened for
 * months would keep its copies for good otherwise. Each folder once a day (`force`: now). Returns the bytes given back.
 * @param {{ now?: number, force?: boolean }} [options]
 */
export async function sweepProjectCopies(options) {
  let bytes = 0;
  for (const home of await cacheHomes()) {
    bytes += (await sweepSeek(home, options)).bytes + (await sweepProxies(home, options)).bytes;
  }
  return bytes;
}

/** The bytes a folder takes, links not followed (0: not there). @param {string} dir */
async function folderSize(dir) {
  let bytes = 0;
  await walkRoom(dir, (_, n) => { bytes += n; });
  return bytes;
}

/** The bytes several folders take together. @param {string[]} dirs */
const sizes = async (dirs) => (await Promise.all(dirs.map(folderSize))).reduce((a, b) => a + b, 0);

/**
 * What is the person's in Assets and is still in the shared home, not in the library's folder: brought over as Studio
 * starts (assets-move.mjs), it stays while that folder's disk is not there, or while it could not be moved.
 * @returns {[key: 'subjects' | 'brands' | 'boards' | 'fetched', dir: string][]}
 */
const keptApart = () => {
  const home = sharedHome();
  return [...(/** @type {const} */ (['subjects', 'brands', 'boards'])).map((key) => /** @type {[typeof key, string]} */ ([key, join(home, ASSET_FOLDERS[key].before)])),
    ['fetched', communityCache()]];
};
/** The bytes such a folder takes with the things in it, each a folder (beside them: which brand is worn, the Community's catalog); `any`: one of them is not deleted. @param {string} dir */
async function apartSize(dir) {
  let [bytes, any] = [0, false];
  await walkRoom(dir, (below, n) => { if (!below.length) return; bytes += n; any ||= !below[0].startsWith('.'); });
  return { bytes, any };
}
const apartSizes = async () => (await Promise.all(keptApart().map(([, dir]) => apartSize(dir)))).reduce((sum, { bytes }) => sum + bytes, 0);
/** What nothing reads any more of what OpenFilm fetched before 0.6.0 (its own sounds, stickers and examples, which come from the Community now). */
const outdated = () => ['audio', 'stickers', 'examples'].map((name) => join(libraryCache(), name));

/** The folders adding a skill was cut off in the middle of (src/skills-cli.mjs): no skill of the person's, and of no use to anyone. */
async function halfAdded() {
  const mine = mySkillsDir();
  return (await readdir(mine).catch(() => /** @type {string[]} */ ([]))).filter((name) => name.startsWith('.adding-')).map((name) => join(mine, name));
}

/** The person's skills, those half added left out. */
async function skillsSize() {
  let bytes = 0;
  await walkRoom(mySkillsDir(), (below, n) => { if (!below[0]?.startsWith('.adding-')) bytes += n; });
  return bytes;
}

const inside = (/** @type {string} */ root, /** @type {string} */ path) => { const r = relative(root, path); return r === '' || (!r.startsWith('..') && !isAbsolute(r)); };

/**
 * Every listed project that is there, with what it takes, the biggest first (`linked`: a folder elsewhere, opened in
 * place, not in the projects' folder), and the sums; and the room OpenFilm's other folders take: the person's Assets
 * (assetParts; the library's own cache apart: `savedCache`) and skills, and what the app keeps for itself (models, the
 * library it downloaded, its logs).
 *
 * Not the exports: a film exported is the person's own file, in a folder of theirs (the Desktop, unless they pick
 * another), among everything else they keep there, and that folder is not OpenFilm's to count (#539).
 * @param {string} root @param {string} savedPath
 * @returns {Promise<{ projects: ({ id: string, name: string, path: string, linked: boolean } & Usage)[], total: number, clearable: number,
 *   places: { saved: number, skills: number, app: number }, savedCache: { cache: number, clearable: number } }>}
 */
async function measure(root, savedPath) {
  const projects = [];
  for (const p of (await listProjects()).filter((p) => !p.missing)) projects.push({ id: p.id, name: p.name || basename(p.path), path: p.path, linked: !inside(root, p.path), ...await projectUsage(p.path) });
  projects.sort((a, b) => b.total - a.total);
  const homes = [...new Set([studioHomeDir(), sharedHome()])];
  const [saved, kept, skills, left, ...app] = await Promise.all([projectUsage(savedPath), apartSizes(), skillsSize(),
    sizes(await halfAdded()), ...homes.map(folderSize)]);
  return {
    projects, total: projects.reduce((sum, p) => sum + p.total, 0), clearable: projects.reduce((sum, p) => sum + p.clearable, 0) + saved.clearable,
    /* the library's own cache is the cache's, apart from the person's media; what of Assets is still in the app's home is Assets too */
    places: { saved: saved.total - saved.cache + kept, skills, app: app.reduce((a, b) => a + b, 0) - kept + left },
    savedCache: { cache: saved.cache, clearable: saved.clearable },
  };
}

/* measured once for every window that asks at the same time, and kept a little: the card opens at once when it is
   opened again, and a walk of every project's folder never runs twice side by side */
const KEEP = 30_000;
/** @type {{ key: string, at: number, value: Awaited<ReturnType<typeof measure>> } | null} */
let kept = null;
/** @type {Map<string, ReturnType<typeof measure>>} */
const measuring = new Map();

/** What OpenFilm takes on disk (see measure). `fresh`: measured again now (after a clear). */
export async function storage({ fresh = false } = {}) {
  const root = libraryRoot();
  const saved = savedRoot();
  const key = JSON.stringify([studioHomeDir(), sharedHome(), root, saved]);
  if (!fresh && kept?.key === key && Date.now() - kept.at < KEEP) return kept.value;
  let run = measuring.get(key);
  if (!run) {
    run = measure(root, saved).then((value) => { kept = { key, at: Date.now(), value }; return value; }).finally(() => { measuring.delete(key); });
    measuring.set(key, run);
  }
  return run;
}

/**
 * The person's Assets, part by part, the biggest first: each of their file libraries (`id`, `name`: '' for the first
 * until it is given one), what they made to use in films (`materials`, own-packs.mjs), the materials that came from the
 * Community (`fetched`), their subjects, brands and mood boards; each with the folder it is in. The library's cache is
 * not in them, so they add up to the area.
 * @returns {Promise<{ key: 'files' | 'materials' | 'fetched' | 'subjects' | 'brands' | 'boards', id?: string, name?: string, bytes: number, path: string }[]>}
 */
export async function assetParts() {
  const root = savedRoot();
  /* one library, with everything in it, when their list can not be read */
  const { spaces } = await fileSpaces(root).catch(() => ({ spaces: [{ id: 'default', name: '', dir: '', location: root }] }));
  const files = spaces.map(({ id, name, dir, location }) => ({ key: /** @type {const} */ ('files'), id, name, dir, bytes: 0, path: location }));
  const materials = { key: /** @type {const} */ ('materials'), bytes: 0, path: join(root, PACKS) };
  const own = (/** @type {const} */ (['fetched', 'subjects', 'brands', 'boards'])).map((key) => ({ key, bytes: 0, any: false, path: key === 'fetched' ? join(root, ASSET_FOLDERS.materials.name) : assetFolder(key), top: ASSET_FOLDERS[key === 'fetched' ? 'materials' : key].name }));
  const count = (/** @type {string[]} */ [top, under], /** @type {number} */ bytes) => {
    if (top === TOOL_DIR && under === 'cache') return;
    const one = own.find((part) => part.top === top);
    /* one deleted waits there for its way back (kept-things.mjs): a kind with nothing else is not said */
    if (one) { one.bytes += bytes; one.any ||= Boolean(under) && !under.startsWith('.'); }
    else if (top === PACKS) materials.bytes += bytes;
    else (files.find((space) => space.dir && space.dir === top) ?? files[0]).bytes += bytes;
  };
  /* as projectUsage goes through it, so that a file of two names is counted in the same place */
  /** @type {Set<string>} */
  const seen = new Set();
  await walkRoom(root, count, { seen, skip: TOOL_DIR });
  await walkRoom(join(root, TOOL_DIR), count, { below: [TOOL_DIR], seen });
  for (const [key, dir] of keptApart()) {
    const [{ bytes, any }, one] = [await apartSize(dir), own.find((part) => part.key === key)];
    /* shown where most of it is */
    if (one && bytes) { if (bytes > one.bytes) one.path = dir; one.bytes += bytes; one.any ||= any; }
  }
  return [...files.map(({ dir: _, ...space }) => space), ...[materials].filter((part) => part.bytes), ...own.flatMap(({ top: _, any, ...one }) => (any ? [one] : []))].sort((a, b) => b.bytes - a.bytes);
}

/** The person's own skills, each with what it takes and its folder (`title`: what it is called in each language it says), the biggest first. @returns {Promise<{ name: string, title?: Record<string, string>, bytes: number, path: string }[]>} */
export async function skillParts() {
  const mine = await Promise.all(skillsIn(mySkillsDir(), 'mine').map(async (skill) => ({ name: skill.name, ...(skill.shown ? { title: skill.shown.title } : {}), bytes: await folderSize(skill.folder), path: skill.folder })));
  return mine.sort((a, b) => b.bytes - a.bytes);
}

/*
 * What OpenFilm keeps for itself (the "app" area), in parts the person can tell apart, by the top folders of its
 * home(s): the projects deleted and kept to put back (recycle-bin.mjs), what it fetched from its library (models,
 * voices, the Community's catalog; library.mjs), what it keeps to show examples and pictures again quickly, the
 * skills' catalogue and installs, unpublished Community drafts, its logs, and the rest (settings, keys, the account).
 * Every top folder is in one part, but for what is the person's Assets (keptApart), so the parts add up to the area.
 * What was left of a skill half added, and what is fetched no more (outdated), is with the cache, and is cleared with it.
 */
const APP_PARTS = /** @type {const} */ ([
  ['recycle', ['recycle']],
  ['library', ['library']],
  ['cache', ['cache']],
  ['skills', ['skill-catalog', 'skills-installed', 'skills-previous']],
  ['drafts', ['drafts']],
  ['logs', ['logs']],
]);
/** The cache's folders made again when next needed (an example fetched again, a picture drawn again, a video taken apart again). */
const APP_CLEARABLE = ['examples', 'looks', 'community-pictures', 'watched'];

/**
 * The app area's parts, the biggest first: each its key, bytes, the folders it is (`paths`), what it holds (`items`:
 * its folders' own entries, for library and cache) and, for the cache, the part that can be cleared.
 * @returns {Promise<{ key: string, bytes: number, paths: string[], clearable?: number, items?: { name: string, bytes: number }[] }[]>}
 */
export async function appParts() {
  const homes = [...new Set([studioHomeDir(), sharedHome()])];
  /** @type {Map<string, { key: string, bytes: number, paths: string[], clearable?: number, items?: { name: string, bytes: number }[] }>} */
  const parts = new Map();
  const part = (/** @type {string} */ key) => {
    let p = parts.get(key);
    if (!p) parts.set(key, p = { key, bytes: 0, paths: [] });
    return p;
  };
  const theirs = keptApart().map(([, dir]) => dir);
  const old = outdated();
  /** What a folder of the home takes, without what is said elsewhere. @param {string} at */
  const own = async (at) => await folderSize(at) - await sizes(old.filter((dir) => inside(at, dir)))
    - (await Promise.all(theirs.filter((dir) => inside(at, dir)).map(apartSize))).reduce((sum, { bytes }) => sum + bytes, 0);
  for (const home of homes) {
    for (const name of await readdir(home).catch(() => /** @type {string[]} */ ([]))) {
      const at = join(home, name);
      const key = APP_PARTS.find(([, names]) => /** @type {readonly string[]} */ (names).includes(name))?.[0] ?? 'other';
      const p = part(key);
      const info = await lstat(at).catch(() => null);
      const bytes = info?.isDirectory() ? await own(at) : info ? taken(info) : 0;
      p.bytes += bytes;
      if (key !== 'other') p.paths.push(at);
      if (key === 'library' || key === 'cache') {
        p.items ??= [];
        for (const entry of await readdir(at, { withFileTypes: true }).catch(() => [])) {
          if (entry.name.startsWith('.') || old.includes(join(at, entry.name))) continue;
          const size = entry.isDirectory() ? await own(join(at, entry.name)) : await lstat(join(at, entry.name)).then(taken, () => 0);
          const had = p.items.find((i) => i.name === entry.name);
          if (had) had.bytes += size; else p.items.push({ name: entry.name, bytes: size });
          if (key === 'cache' && APP_CLEARABLE.includes(entry.name)) p.clearable = (p.clearable ?? 0) + size;
        }
        p.items.sort((a, b) => b.bytes - a.bytes);
      }
    }
  }
  const useless = [...await halfAdded(), ...old];
  const left = await sizes(useless);
  if (left) {
    const cache = part('cache');
    cache.bytes += left;
    cache.clearable = (cache.clearable ?? 0) + left;
    if (!cache.paths.length) cache.paths.push(dirname(useless[0]));
  }
  if (homes.length) part('other').paths.push(homes[0]);
  return [...parts.values()].sort((a, b) => b.bytes - a.bytes);
}

/** Clear what OpenFilm keeps to show examples and pictures again quickly (made again when next needed). → bytes freed. */
export async function clearAppCache() {
  let freed = 0;
  for (const home of new Set([studioHomeDir(), sharedHome()])) {
    for (const name of APP_CLEARABLE) {
      const at = join(home, 'cache', name);
      const bytes = await folderSize(at);
      await rm(at, { recursive: true, force: true }).then(() => { freed += bytes; }, () => {});
    }
  }
  /* what is fetched no more, and what was left of a skill half added; one being added this moment is left */
  const half = await halfAdded();
  for (const at of [...outdated(), ...half]) {
    if (half.includes(at) && await written(at, Date.now())) continue;
    const bytes = await folderSize(at);
    await rm(at, { recursive: true, force: true }).then(() => { freed += bytes; }, () => {});
  }
  kept = null;
  hinted = null;
  return freed;
}

/*
 * Cleaning by itself, so what can be made again or was thrown away does not grow for good (Settings → Storage, on
 * unless the person turns it off: the shared prefs' `autoClean`). Never the work, a version not deleted, the
 * conversations, the library or anything downloaded to use:
 *   - in every listed project's cache, what can be made again (CLEARABLE) and was not written for AUTO.cacheDays
 *     (the preview's renders of stretches of a film, one for every version of it, frames, waveforms…); what a render
 *     reads back is left in a project an export or an agent is at work in;
 *   - the projects in OpenFilm's recycle bin deleted more than AUTO.binDays ago, as a system's trash does;
 *   - the versions deleted more than AUTO.versionDays ago, and those made on their own before that but the last of each day
 *     (history-tidy.mjs, which tidies the rest of a history too: that goes on with this turned off);
 *   - the examples and pictures OpenFilm keeps to show again quickly, not fetched for AUTO.appCacheDays.
 * Run with the copies' sweep (sweepProjectCopies), a few times a day; what it freed last is kept to say.
 */
export const AUTO = { cacheDays: 14, binDays: 30, appCacheDays: 30, versionDays: KEEP_DAYS };
const DAY = 864e5;

export const autoCleanOn = () => sharedPref('autoClean') !== false;
/** @param {boolean} on */
export const setAutoClean = (on) => setSharedPref('autoClean', on);
/** What the last clean gave back, and when (or null). */
export function lastAutoClean() {
  const last = sharedPref('autoCleaned');
  return last && typeof last === 'object' && typeof last.at === 'string' && typeof last.freed === 'number' ? /** @type {{ at: string, freed: number }} */ (last) : null;
}

/** Remove the files under `dir` not written since `before`, and folders left empty. → bytes freed. */
async function removeOlder(/** @type {string} */ dir, /** @type {number} */ before) {
  let freed = 0;
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return 0; }
  for (const entry of entries) {
    const at = join(dir, entry.name);
    if (entry.isDirectory()) {
      freed += await removeOlder(at, before);
      if (!(await readdir(at).catch(() => ['x'])).length) await rm(at, { recursive: true, force: true }).catch(() => {});
      continue;
    }
    const info = await lstat(at).catch(() => null);
    if (info && info.mtimeMs < before) await rm(at, { force: true }).then(() => { freed += taken(info); }, () => {});
  }
  return freed;
}

/**
 * Clean by itself (see above), unless turned off (`force`: whether or not). `busy(path)`: an export or an agent at
 * work in that project. → bytes freed.
 * @param {{ now?: number, force?: boolean, busy?: (path: string) => boolean | Promise<boolean> }} [o]
 */
export async function autoClean({ now = Date.now(), force = false, busy = () => false } = {}) {
  if (!force && !autoCleanOn()) return 0;
  let freed = 0;
  for (const home of await cacheHomes()) {
    const cache = join(home, TOOL_DIR, 'cache');
    const working = await busy(home);
    for (const name of await readdir(cache).catch(() => /** @type {string[]} */ ([]))) {
      /* the copies of footage have their own sweep, by when they were last used */
      if (!CLEARABLE.has(name) || name === 'seek' || name === 'proxies' || (working && IN_USE.has(name))) continue;
      freed += await removeOlder(join(cache, name), now - AUTO.cacheDays * DAY);
    }
  }
  const old = (await binList().catch(() => [])).filter((item) => Date.parse(item.at) < now - AUTO.binDays * DAY);
  if (old.length) {
    await binDelete(old.map((item) => item.id)).then(() => { freed += old.reduce((n, item) => n + item.size, 0); }, () => {});
  }
  for (const home of new Set([studioHomeDir(), sharedHome()])) {
    for (const name of APP_CLEARABLE) freed += await removeOlder(join(home, 'cache', name), now - AUTO.appCacheDays * DAY);
  }
  for (const { path } of (await listProjects()).filter((p) => !p.missing)) {
    if (!(await busy(path))) freed += await tidyHistory(path, { now }).catch(() => 0) ?? 0;
  }
  /* and within its budget, each disk keeping its room (below) */
  freed += await keepWithin({ now, busy });
  if (freed) kept = null;
  try { setSharedPref('autoCleaned', { at: new Date(now).toISOString(), freed }); } catch { /* not kept */ }
  return freed;
}

/*
 * The cache kept within bounds by itself, on top of the days above: people saw it fill their disk in a day of work,
 * long before anything in it was a fortnight old (a person's report, 2026-12-09: "every time it fills my whole disk").
 * All of every listed project's cache that can be made again stays under a budget (the shared prefs' `cacheBudget`, in
 * gigabytes; CACHE_BUDGET_GB unless the person set another), and a disk with projects on it keeps some room free
 * (roomFor). The least lately used file goes first: a copy of footage by the note of its last use beside it
 * (src/cache-sweep.mjs), anything else by when it was written. What was used in the last hours (HELD_MS) never goes by
 * itself, nor what a render reads back in a project at work: a disk still short of room is then the sidebar's to say
 * (storageHint), and the person's to clear.
 */
/** A gigabyte as disks are sold and Settings says them (StorageGroup size). */
const GB = 1e9;
export const CACHE_BUDGET_GB = 20;
/** Used this recently, a file of the cache is in use: the preview plays it, an export reads it. */
const HELD_MS = 2 * 3600_000;

/** The most the caches keep by themselves, in bytes. */
export function cacheBudget() {
  const gb = sharedPref('cacheBudget');
  return (typeof gb === 'number' && Number.isFinite(gb) && gb > 0 ? gb : CACHE_BUDGET_GB) * GB;
}

/** The room a disk of `size` bytes keeps free: a twentieth of it, 5 GB at least and 20 GB at most. @param {number} size */
export const roomFor = (size) => Math.min(20 * GB, Math.max(5 * GB, size / 20));

/**
 * A disk's free room (what can be written there) and the room it is to keep, by a path on it. A disk that cannot be
 * read is never short. @param {string} path @returns {Promise<{ free: number, keep: number }>}
 */
export async function diskRoom(path) {
  try {
    const s = await statfs(path);
    return { free: s.bavail * s.bsize, keep: roomFor(s.blocks * s.bsize) };
  } catch { return { free: Infinity, keep: 0 }; }
}

/** Each file under `dir` (links not followed), with what lstat says of it and the names beside it. */
async function eachFile(/** @type {string} */ dir, /** @type {(at: string, info: import('node:fs').Stats, beside: Set<string>) => void | Promise<void>} */ visit) {
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
  const beside = new Set(entries.map((e) => e.name));
  for (const entry of entries) {
    const at = join(dir, entry.name);
    if (entry.isDirectory()) await eachFile(at, visit);
    else if (entry.isFile()) {
      const info = await lstat(at).catch(() => null);
      if (info) await visit(at, info, beside);
    }
  }
}

/**
 * Every file of every listed project's cache that can be made again: what it takes, when it was last used, the
 * project it is in and the disk that is on (`dev`), and whether it is `held` (used in the last hours, or what a render
 * reads back in a project an export or an agent is at work in: `busy`). A copy's note of use goes with the copy.
 * @param {{ now?: number, busy?: (path: string) => boolean | Promise<boolean> }} [o]
 * @returns {Promise<{ path: string, bytes: number, last: number, dev: number, root: string, held: boolean }[]>}
 */
async function cacheFiles({ now = Date.now(), busy = () => false } = {}) {
  /** @type {{ path: string, bytes: number, last: number, dev: number, root: string, held: boolean }[]} */
  const files = [];
  for (const home of await cacheHomes()) {
    const cache = join(home, TOOL_DIR, 'cache');
    const names = (await readdir(cache).catch(() => /** @type {string[]} */ ([]))).filter((name) => CLEARABLE.has(name));
    if (!names.length) continue;
    const dev = (await stat(home).catch(() => null))?.dev;
    if (dev === undefined) continue;
    const working = await busy(home);
    for (const name of names) {
      await eachFile(join(cache, name), async (at, info, beside) => {
        const own = basename(at);
        if (own.endsWith(USED) || own === '.swept') return;
        const used = beside.has(`${own}${USED}`) ? (await lstat(`${at}${USED}`).catch(() => null))?.mtimeMs ?? 0 : 0;
        const last = Math.max(info.mtimeMs, used);
        files.push({ path: at, bytes: taken(info), last, dev, root: home, held: now - last < HELD_MS || (working && IN_USE.has(name)) });
      });
    }
  }
  return files;
}

/**
 * Keep every listed project's cache under `budget` and each disk with projects on it its room (diskRoom): its least
 * lately used file first, a copy's note of use with it, until both hold or what is left is held (see above). A file
 * that cannot be removed (Windows, while a player reads it) stays. → bytes freed.
 * @param {{ now?: number, busy?: (path: string) => boolean | Promise<boolean>, budget?: number, roomOf?: (path: string) => Promise<{ free: number, keep: number }> }} [o]
 */
export async function keepWithin({ now = Date.now(), busy = () => false, budget = cacheBudget(), roomOf = diskRoom } = {}) {
  const files = await cacheFiles({ now, busy });
  let total = files.reduce((n, f) => n + f.bytes, 0);
  /** @type {Map<number, { free: number, keep: number }>} each disk's room, by its device */
  const disks = new Map();
  for (const f of files) if (!disks.has(f.dev)) disks.set(f.dev, await roomOf(f.root));
  const short = (/** @type {number} */ dev) => { const d = disks.get(dev); return Boolean(d && d.free < d.keep); };
  let freed = 0;
  for (const f of files.filter((x) => !x.held).sort((a, b) => a.last - b.last)) {
    if (total <= budget && !short(f.dev)) {
      if (![...disks.keys()].some(short)) break;
      continue;
    }
    if (!(await rm(f.path, { force: true }).then(() => true, () => false))) continue;
    await rm(`${f.path}${USED}`, { force: true }).catch(() => {});
    total -= f.bytes;
    freed += f.bytes;
    const disk = disks.get(f.dev);
    if (disk) disk.free += f.bytes;
  }
  if (freed) { kept = null; hinted = null; }
  return freed;
}

/** Whether a disk with listed projects or the library on it is short of its room (diskRoom): asked often, so a cheap look. */
export async function roomShort({ roomOf = diskRoom } = {}) {
  const seen = new Set();
  for (const home of await cacheHomes()) {
    const dev = (await stat(home).catch(() => null))?.dev;
    if (dev === undefined || seen.has(dev)) continue;
    seen.add(dev);
    const room = await roomOf(home);
    if (room.free < room.keep) return true;
  }
  return false;
}

/** @type {Promise<number> | null} */
let checking = null;

/**
 * The look between two cleans (autoClean, hours apart): a day's work on a long film can make many times the budget, and
 * an export fill a disk in an hour. With a project open in Studio (`working`), whose cache may be growing, the caches
 * are kept within their budget and the disks' room at once (keepWithin). With none, only the disks are looked at, which
 * is cheap, and the caches when one is short. One look at a time: counting files on a slow disk may outlast the wait for
 * the next. → bytes freed.
 * @param {{ working?: boolean, busy?: (path: string) => boolean | Promise<boolean>, roomOf?: (path: string) => Promise<{ free: number, keep: number }> }} [o]
 */
export function checkRoom({ working = false, busy, roomOf = diskRoom } = {}) {
  if (!autoCleanOn()) return Promise.resolve(0);
  checking ??= (async () => (working || await roomShort({ roomOf }) ? keepWithin({ busy, roomOf }) : 0))()
    .finally(() => { checking = null; });
  return checking;
}

/**
 * @typedef {{ clearable: number, budget: number, auto: boolean, low: { free: number, keep: number, clearable: number } | null }} StorageHint
 *   What the desktop sidebar says of the room OpenFilm takes (StorageNotice): how much of the caches can be cleared
 *   (every listed project's and OpenFilm's own), the budget they are kept under and whether they are (autoClean), and
 *   the disk with projects on it shortest of room when one is short (`low`: its free room, the room it keeps, how much
 *   of the projects' caches is on it)
 */
const HINT_KEEP = 60_000;
/** @type {{ at: number, value: StorageHint } | null} */
let hinted = null;
/** @type {Promise<StorageHint> | null} */
let hinting = null;

/**
 * What the desktop sidebar says of the room OpenFilm takes (StorageHint): measured once for every window that asks at
 * the same time, kept a minute (`fresh`: measured again now, after a clear).
 * @param {{ fresh?: boolean, roomOf?: (path: string) => Promise<{ free: number, keep: number }> }} [o]
 * @returns {Promise<StorageHint>}
 */
export async function storageHint({ fresh = false, roomOf = diskRoom } = {}) {
  if (!fresh && hinted && Date.now() - hinted.at < HINT_KEEP) return hinted.value;
  if (hinting && !fresh) return hinting;
  const run = (async () => {
    const files = await cacheFiles();
    /** @type {Map<number, { root: string, bytes: number }>} */
    const byDisk = new Map();
    for (const f of files) {
      const disk = byDisk.get(f.dev);
      if (disk) disk.bytes += f.bytes; else byDisk.set(f.dev, { root: f.root, bytes: f.bytes });
    }
    let low = /** @type {StorageHint['low']} */ (null);
    for (const { root, bytes } of byDisk.values()) {
      const room = await roomOf(root);
      if (room.free < room.keep && (!low || room.free < low.free)) low = { free: room.free, keep: room.keep, clearable: bytes };
    }
    let app = 0;
    for (const home of new Set([studioHomeDir(), sharedHome()])) for (const name of APP_CLEARABLE) app += await folderSize(join(home, 'cache', name));
    /** @type {StorageHint} */
    const value = { clearable: files.reduce((n, f) => n + f.bytes, 0) + app, budget: cacheBudget(), auto: autoCleanOn(), low };
    hinted = { at: Date.now(), value };
    return value;
  })();
  hinting = run;
  try { return await run; } finally { if (hinting === run) hinting = null; }
}
