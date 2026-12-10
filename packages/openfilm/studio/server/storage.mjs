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
 *
 * Media kept elsewhere and linked (src/media-links.mjs) takes no room in the project: a link is not followed.
 */
import { lstat, readdir, rm, stat } from 'node:fs/promises';
import { basename, join, relative, isAbsolute } from 'node:path';
import { libraryRoot, savedRoot, setSharedPref, sharedHome, sharedPref, studioHomeDir } from '../../src/locations.mjs';
import { sweepSeek } from '../../src/seekable.mjs';
import { mySkillsDir } from '../../src/skills.mjs';
import { TOOL_DIR, listProjects } from './projects.mjs';
import { sweepProxies } from './proxies.mjs';
import { binDelete, binList } from './recycle-bin.mjs';

/** The cache's folders that hold only what can be made again. */
const CLEARABLE = new Set(['audio', 'frames', 'look', 'pageframes', 'posters', 'preview', 'probe', 'render', 'seek', 'waves', 'proxies', 'playable', 'commits', 'export']);
/** The ones a render, an export or an agent at work reads back before it is done: left alone while one may be running. */
const IN_USE = new Set(['render', 'seek', 'export', 'look']);
/** Written this recently, a render's parts are a render under way (one started from a terminal is not Studio's to know of). */
const RECENT = 15 * 60_000;

/**
 * @typedef {{ total: number, media: number, cache: number, clearable: number, history: number, talk: number }} Usage
 *   bytes: all of the folder; its assets/; its cache, and the part of it that can be cleared; its versions; its
 *   conversations and logs
 */

/** What a file takes on disk: its size, or its blocks when they are a whole block or more fewer (a file with a hole in
    it, which the disk keeps unwritten: a copy of some parts of a long video, src/seekable.mjs asBigAs). Windows gives
    the blocks rounded down: a small file kept in the disk's own index (700 bytes) shows one block of 512, and has no
    hole. A file with none here (kept in iCloud alone) counts its size: it comes back to the disk once it is opened.
    @param {import('node:fs').Stats} info */
const taken = (info) => (info.blocks > 0 && (info.blocks + 1) * 512 <= info.size ? info.blocks * 512 : info.size);

/** The bytes under `dir`, links not followed, given to `count` with each file's path below `dir` as its folders. */
async function walk(/** @type {string} */ dir, /** @type {string[]} */ below, /** @type {(below: string[], bytes: number) => void} */ count) {
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    const at = join(dir, entry.name);
    if (entry.isDirectory()) await walk(at, [...below, entry.name], count);
    else {
      const info = await lstat(at).catch(() => null);
      if (info) count(below, taken(info));
    }
  }
}

/** What a project takes on disk. @param {string} root @returns {Promise<Usage>} */
export async function projectUsage(root) {
  const usage = { total: 0, media: 0, cache: 0, clearable: 0, history: 0, talk: 0 };
  await walk(root, [], (below, bytes) => {
    usage.total += bytes;
    if (below[0] === 'assets') usage.media += bytes;
    if (below[0] !== TOOL_DIR) return;
    if (below[1] === 'cache') {
      usage.cache += bytes;
      if (CLEARABLE.has(below[2] ?? '')) usage.clearable += bytes;
    } else if (below[1] === 'history') usage.history += bytes;
    else if (below[1] === 'chat' || below[1] === 'logs') usage.talk += bytes;
  });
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
  for (const p of (await listProjects()).filter((p) => !p.missing)) {
    bytes += (await sweepSeek(p.path, options)).bytes + (await sweepProxies(p.path, options)).bytes;
  }
  return bytes;
}

/** The bytes a folder takes, links not followed (0: not there). @param {string} dir */
async function folderSize(dir) {
  let bytes = 0;
  await walk(dir, [], (_, n) => { bytes += n; });
  return bytes;
}

const inside = (/** @type {string} */ root, /** @type {string} */ path) => { const r = relative(root, path); return r === '' || (!r.startsWith('..') && !isAbsolute(r)); };

/**
 * Every listed project that is there, with what it takes, the biggest first (`linked`: a folder elsewhere, opened in
 * place, not in the projects' folder), and the sums; and the room OpenFilm's other folders take: the person's own media
 * and skills, and what the app keeps for itself (models, the library it downloaded, its logs).
 *
 * Not the exports: a film exported is the person's own file, in a folder of theirs (the Desktop, unless they pick
 * another), among everything else they keep there, and that folder is not OpenFilm's to count (#539).
 * @param {string} root @param {string} savedPath
 * @returns {Promise<{ projects: ({ id: string, name: string, path: string, linked: boolean } & Usage)[], total: number, clearable: number,
 *   places: { saved: number, skills: number, app: number } }>}
 */
async function measure(root, savedPath) {
  const projects = [];
  for (const p of (await listProjects()).filter((p) => !p.missing)) projects.push({ id: p.id, name: p.name || basename(p.path), path: p.path, linked: !inside(root, p.path), ...await projectUsage(p.path) });
  projects.sort((a, b) => b.total - a.total);
  const homes = [...new Set([studioHomeDir(), sharedHome()])];
  const [saved, skills, ...app] = await Promise.all([folderSize(savedPath), folderSize(mySkillsDir()), ...homes.map(folderSize)]);
  return {
    projects, total: projects.reduce((sum, p) => sum + p.total, 0), clearable: projects.reduce((sum, p) => sum + p.clearable, 0),
    places: { saved, skills, app: app.reduce((a, b) => a + b, 0) },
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

/*
 * What OpenFilm keeps for itself (the "app" area), in parts the person can tell apart, by the top folders of its
 * home(s): the projects deleted and kept to put back (recycle-bin.mjs), what it fetched from its library and the
 * Community (models, voices, packs; library.mjs), what it keeps to show examples and pictures again quickly, the
 * skills' catalogue and installs, unpublished Community drafts, its logs, and the rest (settings, keys, the account).
 * Every top folder is in one part, so the parts add up to the area.
 */
const APP_PARTS = /** @type {const} */ ([
  ['recycle', ['recycle']],
  ['library', ['library']],
  ['cache', ['cache']],
  ['skills', ['skill-catalog', 'skills-installed', 'skills-previous']],
  ['drafts', ['drafts']],
  ['logs', ['logs']],
]);
/** The cache's folders made again when next needed (an example fetched again, a picture drawn again). */
const APP_CLEARABLE = ['examples', 'looks', 'community-pictures'];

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
  for (const home of homes) {
    for (const name of await readdir(home).catch(() => /** @type {string[]} */ ([]))) {
      const at = join(home, name);
      const key = APP_PARTS.find(([, names]) => /** @type {readonly string[]} */ (names).includes(name))?.[0] ?? 'other';
      const p = part(key);
      const info = await lstat(at).catch(() => null);
      const bytes = info?.isDirectory() ? await folderSize(at) : info ? taken(info) : 0;
      p.bytes += bytes;
      if (key !== 'other') p.paths.push(at);
      if (key === 'library' || key === 'cache') {
        p.items ??= [];
        for (const entry of await readdir(at, { withFileTypes: true }).catch(() => [])) {
          if (entry.name.startsWith('.')) continue;
          const size = entry.isDirectory() ? await folderSize(join(at, entry.name)) : await lstat(join(at, entry.name)).then(taken, () => 0);
          const had = p.items.find((i) => i.name === entry.name);
          if (had) had.bytes += size; else p.items.push({ name: entry.name, bytes: size });
          if (key === 'cache' && APP_CLEARABLE.includes(entry.name)) p.clearable = (p.clearable ?? 0) + size;
        }
        p.items.sort((a, b) => b.bytes - a.bytes);
      }
    }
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
  kept = null;
  return freed;
}

/*
 * Cleaning by itself, so what can be made again or was thrown away does not grow for good (Settings → Storage, on
 * unless the person turns it off: the shared prefs' `autoClean`). Never the work, the versions, the conversations, the
 * library or anything downloaded to use:
 *   - in every listed project's cache, what can be made again (CLEARABLE) and was not written for AUTO.cacheDays
 *     (the preview's renders of stretches of a film, one for every version of it, frames, waveforms…); what a render
 *     reads back is left in a project an export or an agent is at work in;
 *   - the projects in OpenFilm's recycle bin deleted more than AUTO.binDays ago, as a system's trash does;
 *   - the examples and pictures OpenFilm keeps to show again quickly, not fetched for AUTO.appCacheDays.
 * Run with the copies' sweep (sweepProjectCopies), a few times a day; what it freed last is kept to say.
 */
export const AUTO = { cacheDays: 14, binDays: 30, appCacheDays: 30 };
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
  for (const p of (await listProjects()).filter((p) => !p.missing)) {
    const cache = join(p.path, TOOL_DIR, 'cache');
    const working = await busy(p.path);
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
  if (freed) kept = null;
  try { setSharedPref('autoCleaned', { at: new Date(now).toISOString(), freed }); } catch { /* not kept */ }
  return freed;
}
