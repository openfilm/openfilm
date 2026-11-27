// @ts-check
/**
 * `openfilm/film-core`: the film as Node runs it, in Studio's server and in a command: what the server code and the
 * commands of OpenFilm's plugins that read or change a film import of the film library, by this one name. The page's
 * `openfilm/film`, which Node loads in a plugin's tests, is the page's: its model is TypeScript, which Node reads in the
 * repository but not from an installed package, so a plugin's code that ships imports the film from here. It loads no
 * browser: what draws a film (a browser launched, its pages served, a film rendered) is `openfilm/plugin-command`'s,
 * and the film library's server pieces that draw (its covers) are `openfilm/film-server`'s.
 *
 *   film.html          read and written (film-doc.mjs: FILM_FILE, readFilmFile, filmHtml, a clip's kind, span, fade,
 *                      its source's address, the declarations its look is written in…; FilmDoc, FilmClip, FilmTrack…)
 *   a project's film   read and changed by ops (studio/server/film.mjs readProjectFilm, editProjectFilm, EMPTY_FILM;
 *                      ops.mjs applyOps, EditError, and FilmValue, Track and Op, the film, a track and an edit as ops
 *                      see them; a clip's and a track's kind as the edit shows them)
 *   its files          where an address the film asks for lives on disk (fileOf: in the film's folder, or media the
 *                      person linked)
 *   versions           how two films differ by clip (film-diff.mjs), what a version keeps of one (closure.mjs), a
 *                      three-way merge of two writes (person-merge.mjs merge3), the person's edits kept over another's
 *                      write of the project's other files (person-edits.mjs settleFiles)
 *   its settings       the editor's settings of a project: its frame rate, its tracks' names and heights, motion blur
 *                      (studio/server/project-settings.mjs readProjectSettings, patchProjectSettings, FRAME_RATES)
 *   its parts          a compound clip's film, written under parts/ and read back, and the project a part's or a cover's
 *                      film is in (studio/server/parts.mjs; compound.mjs PARTS, COVERS)
 */
export * from './film-doc.mjs';
export { alike, clipsById, filmDiff, unitsOf } from './film-diff.mjs';
export { EditError, applyOps, studioKind, trackKind } from '../studio/server/ops.mjs';
export { EMPTY_FILM, changeProjectFilm, editProjectFilm, readProjectFilm, settleProjectFilm } from '../studio/server/film.mjs';
export { STUDIO_STATE, clipFile, filmClosure, folderView } from '../studio/server/closure.mjs';
export { merge3 } from '../studio/server/person-merge.mjs';
export { configure as configurePersonEdits, filmReplaced, noteFor, noteSaid, settleFiles } from '../studio/server/person-edits.mjs';
export { FRAME_RATES, patchProjectSettings, readProjectSettings } from '../studio/server/project-settings.mjs';
export { compoundOuter, readPartFilm, writePartFilm } from '../studio/server/parts.mjs';
export { COVERS, PARTS } from '../studio/server/compound.mjs';
export { fileOf } from './media-links.mjs';

/**
 * @typedef {import('../studio/server/ops.mjs').FilmValue} FilmValue   the film as ops change it: its stage, tracks, keyframes
 * @typedef {import('../studio/server/ops.mjs').Track} Track   a track of it
 * @typedef {import('../studio/server/ops.mjs').Op} Op   an edit of it
 */
