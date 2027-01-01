// @ts-check
/**
 * The films that changed since a moment, over every project of the list: what the creator studio's New films shows a
 * person of the work done while they were away. A film is one that reads and has something on it; a file half written
 * (its agent still at it) is left for the next time it is asked.
 */
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { FILM_FILE, readFilmFile } from '../lib/film-doc.mjs';

/** @typedef {{ id: string, name: string, path: string, duration?: number | null, missing?: boolean }} Listed */
/** @typedef {{ id: string, name: string, changed: number, stage: { w: number, h: number }, duration: number | null }} NewFilm */

/** How many are told at once: more than anyone goes through in one sitting. */
const MOST = 40;

/** @param {number} since ms @param {Listed[]} projects */
async function datedFilms(since, projects) {
  const dated = await Promise.all(projects.filter((p) => !p.missing).map(async (project) => {
    const info = await stat(join(project.path, FILM_FILE)).catch(() => null);
    const changed = info?.isFile() ? Math.round(info.mtimeMs) : 0;
    return changed > since ? { project, changed } : null;
  }));
  return dated.filter((d) => d !== null).sort((a, b) => b.changed - a.changed || a.project.id.localeCompare(b.project.id));
}

/** Only modification times. Windows can exclude seen and busy projects before any film.html is read.
 * @param {number} since @param {Listed[]} projects */
export async function filmChanges(since, projects) {
  return (await datedFilms(since, projects)).map(({ project, changed }) => ({ id: project.id, changed }));
}

/** @param {number} since ms @param {Listed[]} projects @param {string[]} ids
 * @returns {Promise<NewFilm[]>} newest first */
export async function newFilms(since, projects, ids = []) {
  const wanted = new Set(ids);
  const changed = await datedFilms(since, wanted.size ? projects.filter(p => wanted.has(p.id)) : projects);
  /** @type {NewFilm[]} */
  const films = [];
  for (const { project, changed: at } of changed) {
    if (films.length >= MOST) break;
    const text = await readFile(join(project.path, FILM_FILE), 'utf8').catch(() => '');
    const { doc } = readFilmFile(text);
    if (!doc?.tracks.some((/** @type {{ hidden?: boolean, clips: unknown[] }} */ t) => !t.hidden && t.clips.length)) continue;
    films.push({
      id: project.id, name: project.name, changed: at, stage: { w: doc.stage.w, h: doc.stage.h }, duration: project.duration ?? null,
    });
  }
  return films;
}
