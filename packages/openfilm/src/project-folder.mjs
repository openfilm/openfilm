// @ts-check
/**
 * What makes a folder a project: Studio has it (the id it gave it, `.film/id`, beside the project's history,
 * conversations and what plugins keep), or it holds a file one of the installed plugins opens (its manifest's `opens`:
 * film.html for the edit, a board for the canvas; one cloned or copied, which Studio has not shown yet). With no
 * plugin, Studio's id alone makes one. A project need not have a film: the edit starts one when the person or an agent
 * first writes it, and a project of boards or notes alone never does. Every finder of "the project around here" (the
 * CLI's commands, Studio's) asks this. A `.film/` folder alone is no mark: a look at a page outside any project keeps
 * its pictures in one beside the page.
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { readManifest } from './plugin-manifest.mjs';
import { pluginsDir } from './plugins-dir.mjs';

/** The folder in a project that is Studio's (its id, history, conversations, caches). */
export const PROJECT_DIR = '.film';
/** The project's id as Studio gave it, in its folder: Studio's mark of a project. */
export const PROJECT_ID_FILE = join(PROJECT_DIR, 'id');

/** @type {Map<string, string[]>} by plugins' folder, the files that make a folder a project */
const marksIn = new Map();

/**
 * The files whose being in a folder makes it a project: what the installed plugins open (their manifests' `opens`),
 * each a plain path in it (a pattern, `stage/**`, marks nothing). Read once for each plugins' folder.
 * @param {string} [dir] the plugins' folder
 */
export function projectMarks(dir = pluginsDir()) {
  let marks = marksIn.get(dir);
  if (!marks) {
    /** @type {string[]} */
    let ids = [];
    try { ids = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { /* no folder: none */ }
    const opens = ids.flatMap((id) => {
      const said = readManifest(join(dir, id))?.manifest?.openfilm?.opens;
      return Array.isArray(said) ? said : [];
    });
    marks = [...new Set(opens.filter((path) => typeof path === 'string' && path !== '' && !/[*?[\]{}]/.test(path)
      && !/^[/\\]/.test(path) && !path.split('/').includes('..')))].sort();
    marksIn.set(dir, marks);
  }
  return marks;
}

/** Whether `dir` is a project: Studio gave it an id (`.film/id`), or a file a plugin opens is in it. @param {string} dir */
export function isProjectFolder(dir) {
  return Boolean(statSync(join(dir, PROJECT_ID_FILE), { throwIfNoEntry: false })?.isFile())
    || projectMarks().some((mark) => existsSync(join(dir, mark)));
}

/** The project `from` is in: it, or the nearest folder above it that is one; null when none is. @param {string} from */
export function projectAround(from) {
  for (let up = resolve(from); up !== dirname(up); up = dirname(up)) if (isProjectFolder(up)) return up;
  return null;
}
