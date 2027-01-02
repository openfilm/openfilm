// @ts-check
/**
 * What the film library tells the kernel's version history (studio/server/plugin-hooks.mjs): which files a version
 * keeps for the film (film.html and every file it uses, media too), its own state in Studio's folder, what changed told
 * as the film (scenes and sounds added, removed, edited), when the film is lost, and how film.html merges three ways, by
 * its clips. Its reading is still Studio's own modules (plugins/film/lib/film-doc.mjs, plugins/film/server/closure.mjs, person-merge.mjs),
 * which move into this folder with the rest of the film (internal/plugin-system.md §12).
 */
import { statSync } from 'node:fs';
import { join } from 'node:path';
import {
  alike, clipFile, FILM_FILE, filmClosure, filmDiff, filmHtml, filmReplaced, folderView, kindOf, merge3, readFilmFile, readProjectFilm, settleFiles, settleProjectFilm,
  STUDIO_STATE, unitsOf,
} from './lib/film-core.mjs';
import { TOOL_DIR } from 'openfilm/plugin-server';

/* what a page may draw with */
const PICTURE = /\.(html?|css|[cm]?js|json|svg|woff2?|ttf|otf|png|jpe?g|gif|webp|avif|mp4|mov|m4v|webm|mp3|m4a|wav|aac|ogg|opus|flac)$/i;

/** A film.html text read (null: none, or one that does not read), and its clips by id: a picture or a sound, its file. */
function clipsOf(/** @type {string} */ text) {
  /** @type {Map<string, { sound: boolean, file: string }>} */
  const clips = new Map();
  const doc = text.trim() ? readFilmFile(text).doc : null;
  for (const track of doc?.tracks ?? []) {
    for (const clip of track.clips) {
      const src = String(clip.src);
      clips.set(clip.id, { sound: kindOf(clip) === 'sound', file: clipFile(src) ?? src });
    }
  }
  return { film: /** @type {import('./lib/film-core.mjs').FilmValue | null} */ (doc), clips };
}

/**
 * @typedef {{ added: number, removed: number, edited: number }} Counts
 * @typedef {{ scenes: Counts, sounds: Counts, stage: boolean, other: boolean, changed: boolean }} FilmSummary
 *   what changed, as the film tells it: its scenes (the clips with a picture) and its sounds, each added, removed or
 *   edited (moved, trimmed, restyled, or its file changed); `stage`: the picture's size; `other`: timed grades or changes
 *   to files no clip names that a page may draw with (its shared code, a font, a picture): the picture may look different though no
 *   clip did. Notes, scripts and Studio's markers change nothing of the picture: `changed` is false for them alone.
 */

/**
 * film.html merged three ways by its clips, as Studio merges an agent's write over the person's edits (merge3): what
 * only `theirs` changed from `base` is theirs, what only `ours` changed is ours, and where both changed one thing ours
 * stands (`clash`, when that thing is one `theirs` changed). Null when one of them does not read as a film.
 * @param {string} base @param {string} ours @param {string} theirs @returns {{ text: string, clash: boolean } | null}
 */
export function mergeFilm(base, ours, theirs) {
  const [b, o, t] = [base, ours, theirs].map((text) => readFilmFile(text).value);
  if (!b || !o || !t) return null;
  try {
    const { value, kept } = merge3(b, o, t);
    /* merge3 names every unit where ours stands over theirs; a clash is one theirs changed too */
    const [left, other] = [unitsOf(b), unitsOf(t)];
    return { text: filmHtml(value, ours), clash: kept.some((k) => !alike(left.get(k), other.get(k))) };
  } catch {
    return null;
  }
}

/** @type {import('openfilm/plugin-server').HistoryHooks} */
export const history = {
  kept: (root) => filmClosure(folderView(root)),
  /* the same, read from a version's files (an earlier Studio's history brought up to date, history-migrate.mjs) */
  keptIn: (view) => filmClosure(view),
  state: STUDIO_STATE,
  /* before a version is saved: a write of an agent's not merged yet is merged first, so the version has the person's
     edits (person-edits.mjs) */
  async settle(root) {
    await settleProjectFilm(root);
    await settleFiles(root);
  },
  /* what a version's folder shows of the film: its doc (the version's film read as the edit reads one) */
  async preview(root) {
    return { doc: (await readProjectFilm(root)).doc };
  },
  /* film.html put back as a version had it: the person's edits kept over agents' writes are let go */
  replaced(root, paths) {
    if (!paths || paths.includes(FILM_FILE)) filmReplaced(root);
  },
  async summary({ before, after, paths }) {
    const was = clipsOf((await before(FILM_FILE)) ?? '');
    const now = clipsOf((await after(FILM_FILE)) ?? '');
    const changed = new Set(paths);
    const counts = () => ({ added: 0, removed: 0, edited: 0 });
    /* by clip, as a merge and an undo tell it (plugins/film/lib/film-diff.mjs); a clip whose file changed is edited too */
    const diff = filmDiff(was.film, now.film);
    const summary = { scenes: counts(), sounds: counts(), stage: diff.stage, other: false };
    const tally = (/** @type {{ sound: boolean } | undefined} */ clip) => (clip?.sound ? summary.sounds : summary.scenes);
    for (const id of diff.added) tally(now.clips.get(id)).added += 1;
    for (const id of diff.removed) tally(was.clips.get(id)).removed += 1;
    const edited = new Set(diff.edited);
    for (const [id, clip] of now.clips) if (was.clips.has(id) && changed.has(clip.file)) edited.add(id);
    for (const id of edited) tally(now.clips.get(id)).edited += 1;
    const files = new Set([...now.clips.values()].map((clip) => clip.file));
    summary.other = diff.colorLayers === true || paths.some((path) => path !== FILM_FILE && !files.has(path) && PICTURE.test(path) && !path.startsWith(`${TOOL_DIR}/`));
    return { ...summary, changed: summary.stage || summary.other || [summary.scenes, summary.sounds].some((c) => c.added || c.removed || c.edited) };
  },
  /* the film is lost: film.html is not there, and the version checked out holds one (a project with no film yet has
     none to lose: its versions hold what it has, its boards, its notes) */
  async lost(root, { held }) {
    if (statSync(join(root, FILM_FILE), { throwIfNoEntry: false })?.isFile()) return false;
    return held(FILM_FILE);
  },
  restorable: [FILM_FILE],
  merge: { [FILM_FILE]: mergeFilm },
};
