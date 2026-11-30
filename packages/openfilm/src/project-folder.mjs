// @ts-check
/**
 * What makes a folder a project: Studio has it (the id it gave it, `.openfilm/id`, beside the project's history,
 * conversations and what plugins keep), or it holds a file one of the installed plugins opens (its manifest's `opens`:
 * film.html for the edit, a board for the canvas; one cloned or copied, which Studio has not shown yet). With no
 * plugin, Studio's id alone makes one. A project need not have a film: the edit starts one when the person or an agent
 * first writes it, and a project of boards or notes alone never does. Every finder of "the project around here" (the
 * CLI's commands, Studio's) asks this. A `.openfilm/` folder alone is no mark: a look at a page outside any project keeps
 * its pictures in one beside the page.
 */
import { existsSync, lstatSync, readdirSync, renameSync, rmSync, rmdirSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, dirname, join, posix, resolve } from 'node:path';
import { readManifest } from './plugin-manifest.mjs';
import { pluginsDir } from './plugins-dir.mjs';

/** The folder in a project that is Studio's (its id, history, conversations, caches). */
export const PROJECT_DIR = '.openfilm';
/** The project's id as Studio gave it, in its folder: Studio's mark of a project. */
export const PROJECT_ID_FILE = join(PROJECT_DIR, 'id');

/** Studio's folder in a project before OpenFilm 0.5. */
const EARLIER_DIR = '.film';
/** @type {Set<string>} the folders whose earlier folder was looked at in this process */
const settled = new Set();

/**
 * A project made with an earlier OpenFilm keeps Studio's folder as `.film/`: it is moved into PROJECT_DIR the first
 * time the project is met (its id, its history, its conversations, what plugins keep there). What a newer OpenFilm
 * wrote there meanwhile stays where the earlier folder has nothing; where both have a file, the earlier's is kept
 * (its id is the project's, its history and conversations are the person's; its history whole, never mixed with one
 * a newer OpenFilm began). The earlier folder goes once it is
 * empty; one that could not be moved whole is left, and moved the next time. Run before the folder is read.
 * @param {string} dir the project's folder
 */
export function settleEarlierDir(dir) {
  if (settled.has(dir)) return;
  settled.add(dir);
  const from = join(dir, EARLIER_DIR);
  /* `dir` may be no folder at all (a file a project is looked for around): nothing to move */
  let earlier;
  try { earlier = lstatSync(from, { throwIfNoEntry: false }); } catch { return; }
  if (!earlier?.isDirectory()) return;
  const to = join(dir, PROJECT_DIR);
  try {
    if (!existsSync(to)) renameSync(from, to);
    else moveInto(from, to);
  } catch {
    settled.delete(dir);
  }
}

/**
 * Everything in folder `from` moved into folder `to`, `from`'s file in place of `to`'s where both have one; `from`
 * taken away once empty. A repository (a folder with its own `HEAD`: the project's history) is never mixed with
 * another: `from`'s takes the place of `to`'s whole.
 */
function moveInto(/** @type {string} */ from, /** @type {string} */ to) {
  const repository = (/** @type {string} */ dir) => Boolean(lstatSync(join(dir, 'HEAD'), { throwIfNoEntry: false })?.isFile());
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const a = join(from, entry.name), b = join(to, entry.name);
    const there = lstatSync(b, { throwIfNoEntry: false });
    if (!there) renameSync(a, b);
    else if (entry.isDirectory() && there.isDirectory() && !repository(a) && !repository(b)) moveInto(a, b);
    else {
      rmSync(b, { recursive: true, force: true });
      renameSync(a, b);
    }
  }
  rmdirSync(from);
}

/** @type {Map<string, string[]>} by plugins' folder, the files that make a folder a project */
const marksIn = new Map();
/** @type {Map<string, string[]>} by plugins' folder, the files of Studio's folder a project is shared with */
const sharesIn = new Map();
/** @type {Map<string, string[]>} by plugins' folder, the folders of a project that are parts of it */
const partsIn = new Map();

/** What the installed plugins' manifests say under `key` of OpenFilm's part, each list once. @param {string} dir @param {string} key */
function declared(dir, key) {
  /** @type {string[]} */
  let ids = [];
  try { ids = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { /* no folder: none */ }
  return ids.flatMap((id) => {
    const said = readManifest(join(dir, id))?.manifest?.openfilm?.[key];
    return Array.isArray(said) ? said : [];
  });
}

/**
 * The files whose being in a folder makes it a project: what the installed plugins open (their manifests' `opens`),
 * each a plain path in it (a pattern, `stage/**`, marks nothing). Read once for each plugins' folder.
 * @param {string} [dir] the plugins' folder
 */
export function projectMarks(dir = pluginsDir()) {
  let marks = marksIn.get(dir);
  if (!marks) {
    marks = [...new Set(declared(dir, 'opens').filter((path) => typeof path === 'string' && path !== '' && !/[*?[\]{}]/.test(path)
      && !/^[/\\]/.test(path) && !path.split('/').includes('..')))].sort();
    marksIn.set(dir, marks);
  }
  return marks;
}

/**
 * The files a plugin keeps in Studio's folder of a project (PROJECT_DIR) that go with it when it is shared or fetched
 * (its manifest's `shares`, patterns of paths: the film's settings and subtitles' look, the canvas's boards); the rest
 * of that folder (the project's id, history, conversations, caches) never does. Read once for each plugins' folder.
 * @param {string} [dir] the plugins' folder
 */
export function projectShares(dir = pluginsDir()) {
  let shares = sharesIn.get(dir);
  if (!shares) {
    shares = [...new Set(declared(dir, 'shares').filter((path) => typeof path === 'string' && path.startsWith(`${PROJECT_DIR}/`)
      && !path.split('/').includes('..')))].sort();
    sharesIn.set(dir, shares);
  }
  return shares;
}

/**
 * Whether a pattern of paths in a project names `path`: `*` any characters in a name, `**` any in several folders, `?`
 * one; matched against the whole path (as studio/ui lib/links matchesPattern does).
 * @param {string} pattern @param {string} path
 */
export function namesPath(pattern, path) {
  let re = '';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '*' && pattern[i + 1] === '*') { re += '.*'; i++; if (pattern[i + 1] === '/') { re += '(?:^|/)?'; i++; } }
    else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += /[.+^${}()|[\]\\]/.test(c) ? `\\${c}` : c;
  }
  return new RegExp(`^${re}$`).test(path);
}

/** What one plugin's manifest shares of Studio's folder of a project (`shares`, as projectShares reads them). @param {string} id @param {string} [dir] */
export function sharesOf(id, dir = pluginsDir()) {
  const said = readManifest(join(dir, id))?.manifest?.openfilm?.shares;
  return Array.isArray(said) ? said.filter((path) => typeof path === 'string' && path.startsWith(`${PROJECT_DIR}/`) && !path.split('/').includes('..')) : [];
}

/**
 * The files of a project at `root` that `patterns` name (paths, or patterns: `.openfilm/canvases/*.json`), each its
 * path in the project, where it is and its size, in the order of their paths. Only the folders the patterns name are
 * read, as deep as they go (`**`: a few folders), never Studio's history or caches.
 * @param {string} root @param {readonly string[]} patterns @returns {{ name: string, file: string, size: number }[]}
 */
export function filesOf(root, patterns) {
  /** @type {Map<string, { name: string, file: string, size: number }>} */
  const out = new Map();
  const add = (/** @type {string} */ name) => {
    const file = join(root, ...name.split('/'));
    const info = lstatSync(file, { throwIfNoEntry: false });
    if (info?.isFile()) out.set(name, { name, file, size: info.size });
  };
  for (const pattern of patterns) {
    const parts = pattern.split('/');
    const wild = parts.findIndex((part) => /[*?]/.test(part));
    /* a plain path: that file; else walked from the folder before its first pattern */
    if (wild < 0) { add(pattern); continue; }
    const deepest = parts.includes('**') ? 4 : parts.length - wild - 1;
    const walk = (/** @type {string} */ rel, depth = 0) => {
      let entries = /** @type {import('node:fs').Dirent[]} */ ([]);
      try { entries = readdirSync(join(root, ...rel.split('/').filter(Boolean)), { withFileTypes: true }); } catch { return; }
      for (const entry of entries) {
        const name = rel ? `${rel}/${entry.name}` : entry.name;
        if (entry.isDirectory()) { if (depth < deepest && entry.name !== 'history' && entry.name !== 'cache') walk(name, depth + 1); }
        else if (entry.isFile() && namesPath(pattern, name)) add(name);
      }
    };
    walk(parts.slice(0, wild).join('/'));
  }
  return [...out.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/* the most files a state file names that are read, and the largest state file read for them */
const NAMED_MAX = 5000;
const NAMED_READ_MAX = 8 << 20;

/**
 * The project's files that its state files name (`files`, paths in the project: a plugin's, in Studio's folder): every
 * string in one that is JSON that is the path of a file of the project (the pictures and videos a board shows), not
 * one in a dot folder, each once. path → size.
 * @param {string} root @param {readonly string[]} files @returns {Promise<Map<string, number>>}
 */
export async function namedIn(root, files) {
  /** @type {Map<string, number>} */
  const out = new Map();
  for (const path of files) {
    if (!path.endsWith('.json')) continue;
    const at = join(root, ...path.split('/'));
    if ((lstatSync(at, { throwIfNoEntry: false })?.size ?? Infinity) > NAMED_READ_MAX) continue;
    let value;
    try { value = JSON.parse(await readFile(at, 'utf8')); } catch { continue; }
    /** @type {Set<string>} */
    const named = new Set();
    const visit = (/** @type {unknown} */ v) => {
      if (named.size >= NAMED_MAX) return;
      if (typeof v === 'string') { if (/^[^/\\:]+(\/[^/\\]+)*$/.test(v) && !v.split('/').includes('..') && /\.[a-z0-9]{1,8}$/i.test(v)) named.add(posix.normalize(v)); }
      else if (Array.isArray(v)) for (const x of v) visit(x);
      else if (v && typeof v === 'object') for (const x of Object.values(v)) visit(x);
    };
    visit(value);
    for (const ref of named) {
      if (out.has(ref) || ref.split('/').some((part) => part.startsWith('.'))) continue;
      const found = lstatSync(join(root, ...ref.split('/')), { throwIfNoEntry: false });
      if (found?.isFile()) out.set(ref, found.size);
    }
  }
  return out;
}

/**
 * What of a project at `root` is each installed plugin's own when it is shared: the files of Studio's folder its
 * manifest `shares` that are there, and the project's files those name (the canvas's boards and what they show), each
 * a path in the project. In the order of the plugins' folders; one with nothing there is left out.
 * @param {string} root @param {string} [dir] the plugins' folder @returns {Promise<{ plugin: string, files: string[] }[]>}
 */
export async function sharedParts(root, dir = pluginsDir()) {
  /** @type {string[]} */
  let ids = [];
  try { ids = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort(); } catch { /* none */ }
  const out = [];
  for (const plugin of ids) {
    const own = filesOf(root, sharesOf(plugin, dir)).map((f) => f.name);
    if (!own.length) continue;
    out.push({ plugin, files: [...new Set([...own, ...(await namedIn(root, own)).keys()])].sort() });
  }
  return out;
}

/**
 * The files plugins keep as their state in Studio's folder of a project (their manifests' `opens` there, as patterns:
 * the canvas's boards): of that folder, what a version and an agent's turn keep as the project's own.
 * @param {string} [dir] the plugins' folder
 */
export function projectState(dir = pluginsDir()) {
  return [...new Set(declared(dir, 'opens').filter((path) => typeof path === 'string' && path.startsWith(`${PROJECT_DIR}/`)))].sort();
}

/** Whether `dir` is a project: Studio gave it an id (`.openfilm/id`), or a file a plugin opens is in it. @param {string} dir */
export function isProjectFolder(dir) {
  settleEarlierDir(dir);
  return Boolean(statSync(join(dir, PROJECT_ID_FILE), { throwIfNoEntry: false })?.isFile())
    || projectMarks().some((mark) => existsSync(join(dir, mark)));
}

/**
 * The folders of a project that are parts of it, as the installed plugins say (their manifests' `parts`, each a folder
 * of it and `/*`: `parts/*` is every folder in its parts/): a compound clip's film, a cover, each a project folder of
 * its own (it holds a film) and still the project's. Read once for each plugins' folder.
 * @param {string} [dir] the plugins' folder
 */
export function projectParts(dir = pluginsDir()) {
  let parts = partsIn.get(dir);
  if (!parts) {
    parts = [...new Set(declared(dir, 'parts').filter((part) => typeof part === 'string' && /^[^/\\*?[\]{}.][^/\\*?[\]{}]*\/\*$/.test(part))
      .map((part) => part.slice(0, -2)))].sort();
    partsIn.set(dir, parts);
  }
  return parts;
}

/**
 * The project a folder is a part of (in a folder a plugin says holds parts of the project around it), out to the
 * outermost; the folder itself when it is none's. The projects list shows that one, not its parts.
 * @param {string} folder
 */
export function outerProject(folder) {
  const parts = projectParts();
  let at = resolve(folder);
  while (parts.includes(basename(dirname(at))) && isProjectFolder(dirname(dirname(at)))) at = dirname(dirname(at));
  return at;
}

/** The project `from` is in: it, or the nearest folder above it that is one; null when none is. @param {string} from */
export function projectAround(from) {
  for (let up = resolve(from); up !== dirname(up); up = dirname(up)) if (isProjectFolder(up)) return up;
  return null;
}
