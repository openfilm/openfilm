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
import { existsSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { readManifest } from './plugin-manifest.mjs';
import { pluginsDir } from './plugins-dir.mjs';

/** The folder in a project that is Studio's (its id, history, conversations, caches). */
export const PROJECT_DIR = '.openfilm';
/** The project's id as Studio gave it, in its folder: Studio's mark of a project. */
export const PROJECT_ID_FILE = join(PROJECT_DIR, 'id');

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

/** Whether `dir` is a project: Studio gave it an id (`.openfilm/id`), or a file a plugin opens is in it. @param {string} dir */
export function isProjectFolder(dir) {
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
