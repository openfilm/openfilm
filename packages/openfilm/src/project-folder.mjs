// @ts-check
/**
 * What makes a folder a project: Studio has it (the id it gave it, `.film/id`, beside the project's history,
 * conversations and what plugins keep), or it holds a film (film.html: one cloned or copied, which Studio has not
 * shown yet). A project need not have a film: the edit starts one when the person or an agent first writes it, and a
 * project of boards or notes alone never does. Every finder of "the project around here" (the CLI's commands,
 * Studio's) asks this. A `.film/` folder alone is no mark: a look at a page outside any project keeps its pictures in
 * one beside the page.
 */
import { existsSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { FILM_FILE } from './film-doc.mjs';

/** The folder in a project that is Studio's (its id, history, conversations, caches). */
export const PROJECT_DIR = '.film';
/** The project's id as Studio gave it, in its folder: Studio's mark of a project. */
export const PROJECT_ID_FILE = join(PROJECT_DIR, 'id');

/** Whether `dir` is a project: Studio gave it an id (`.film/id`), or film.html is in it. @param {string} dir */
export function isProjectFolder(dir) {
  return Boolean(statSync(join(dir, PROJECT_ID_FILE), { throwIfNoEntry: false })?.isFile()) || existsSync(join(dir, FILM_FILE));
}

/** The project `from` is in: it, or the nearest folder above it that is one; null when none is. @param {string} from */
export function projectAround(from) {
  for (let up = resolve(from); up !== dirname(up); up = dirname(up)) if (isProjectFolder(up)) return up;
  return null;
}
