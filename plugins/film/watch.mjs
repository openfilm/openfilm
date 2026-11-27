// @ts-check
/**
 * What Studio's watch of a project follows of the film (studio/server/watch.mjs, plugin-hooks.mjs `watch`): film.html,
 * whose pages hear of it (`film`, with its revision) once a write of someone else's is merged with the person's edits
 * (film.mjs settleProjectFilm), and that it is missing (`film-missing`) while it is not there; and the project's other
 * files written by someone else, the person's edits kept over them too (person-edits.mjs settleFiles), before its pages
 * hear of them.
 */
import { FILM_FILE, readProjectFilm, settleFiles, settleProjectFilm } from './lib/film-core.mjs';

/** @type {import('openfilm/plugin-server').Follow} */
export const watch = {
  file: FILM_FILE,
  read: (root) => readProjectFilm(root),
  settle: (root) => settleProjectFilm(root, { stable: true }),
  event: 'film',
  missing: 'film-missing',
  files: (root, paths) => settleFiles(root, paths),
};
