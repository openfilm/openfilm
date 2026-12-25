// @ts-check
/**
 * The film as Node runs it, in Studio's server and in a command: what the film library's server code (server.mjs)
 * and other plugins' code that read or change a film have of it (other plugins as `library('film')`, index.mjs, which
 * gives this). The page's `@openfilm/film/page`, which Node loads in a plugin's tests, is the page's: its model is
 * TypeScript, which Node reads in the repository but not from an installed package. It loads no browser: what draws a
 * film (a browser launched, its pages served, a film rendered) is the film's host and render (host.mjs, render.mjs),
 * and its server pieces that draw (its covers) are film-server.mjs's.
 *
 *   film.html          read and written (film-doc.mjs: FILM_FILE, readFilmFile, filmHtml, a clip's kind, span, fade,
 *                      its source's address, the declarations its look is written in…; FilmDoc, FilmClip, FilmTrack…)
 *   a project's film   read and changed by ops (plugins/film/server/film.mjs readProjectFilm, editProjectFilm, EMPTY_FILM;
 *                      ops.mjs applyOps, EditError, and FilmValue, Track and Op, the film, a track and an edit as ops
 *                      see them; a clip's and a track's kind as the edit shows them)
 *   its files          where an address the film asks for lives on disk (fileOf: in the film's folder, or media the
 *                      person linked)
 *   versions           how two films differ by clip (film-diff.mjs), what a version keeps of one (closure.mjs), a
 *                      three-way merge of two writes (person-merge.mjs merge3), the person's edits kept over another's
 *                      write of the project's other files (person-edits.mjs settleFiles)
 *   its settings       the editor's settings of a project: its frame rate, its tracks' names and heights, motion blur
 *                      (plugins/film/server/project-settings.mjs readProjectSettings, patchProjectSettings, FRAME_RATES)
 *   its parts          a compound clip's film, written under parts/ and read back, and the project a part's or a cover's
 *                      film is in (plugins/film/server/parts.mjs; compound.mjs PARTS, COVERS)
 */
export * from './film-doc.mjs';
export { alike, clipsById, filmDiff, unitsOf } from './film-diff.mjs';
export { EditError, applyOps, studioKind, trackKind } from '../server/ops.mjs';
export { EMPTY_FILM, changeProjectFilm, editProjectFilm, lastGoodInfo, readProjectFilm, restoreLastGoodFilm, settleProjectFilm } from '../server/film.mjs';
export { STUDIO_STATE, clipFile, filmClosure, folderView } from '../server/closure.mjs';
export { merge3 } from '../server/person-merge.mjs';
export { configure as configurePersonEdits, filesWritten, filmReplaced, noteFor, noteSaid, settleFiles, studioWrote } from '../server/person-edits.mjs';
export { FRAME_RATES, patchProjectSettings, readProjectSettings } from '../server/project-settings.mjs';
export { compoundOuter, readPartFilm, writePartFilm } from '../server/parts.mjs';
export { COVERS, PARTS } from '../server/compound.mjs';
export { fileOf } from 'openfilm/kernel/media-links';

/**
 * @typedef {import('../server/ops.mjs').FilmValue} FilmValue   the film as ops change it: its stage, tracks, keyframes
 * @typedef {import('../server/ops.mjs').Track} Track   a track of it
 * @typedef {import('../server/ops.mjs').Op} Op   an edit of it
 */
