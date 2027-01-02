// @ts-check
/**
 * `openfilm/plugin-server`: what the server code of a plugin of OpenFilm's own imports of Studio's, the one module of
 * Studio's server it is given, beside the `studio` its routes are made with (plugin-servers.mjs) and the hooks Studio
 * reads of it (plugin-hooks.mjs). A plugin's own code imports Node, its own files and `openfilm/…` by name, nothing of
 * the package by its path (scripts/plugin-boundary.test.mjs holds OpenFilm's own to it), so its folder can leave the
 * package as it is.
 *
 *   a project       TOOL_DIR, the folder of a project Studio keeps its own files in (`.openfilm`); projectById,
 *                   listProjects; openProject (a folder opened as a project, `{ create: false }`: one that is
 *                   one already); forgetProject (one whose folder the plugin deleted, a part of a project: Studio
 *                   lists it no more); isProjectFolder; outerProject (the project a folder is a part of: a timeline's,
 *                   a compound clip's film's, as projectParts names the folders that hold parts), projectParts
 *   its files       inside (a file of it to write, checked to be in it), readable (to read: a linked one followed),
 *                   inProject, bringIn (files copied or linked in), cleanName; writeAtomic, and readStore (a file
 *                   to change and write back: null when there is none, waited for and never taken for none while
 *                   another program holds it); moveToTrash (the computer's trash), recycle (Studio's recycle bin)
 *   its media       probe (a file's facts: its kind, size, length), frame (a picture of a clip at a moment), and how
 *                   each of its files was made (readMediaMade, media-made.mjs)
 *   the person's    sharedHome: Studio's folder of what is the person's in every project (templates);
 *                   assetFolder(kind), where their Assets of a kind are kept (their subjects);
 *                   exportsRoot, where exports go when none is picked; reveal(file), a file shown in the system's file
 *                   manager
 *   the library     libraryIndex (the Library's items: the editor's own and the Community's), resolveLibraryId (an
 *                   item by its place or its name in the Community), refreshCommunity (the Community's catalog read again)
 *   answering       HttpError, json, readJson (http.mjs)
 *   its cover       readCover, setCover (the project's own picture for its card, cover.mjs), COVER_FRAME_W, CoverError
 *   its pages       servable(root, path): whether the project's pages origin serves that file (pages.mjs)
 *   its versions    keepAside(root, files): files kept aside in the project's version history, the state a person's
 *                   edits were merged from, so they can be told back (history.mjs)
 *   its list        writeProjectFacts(root, facts, of): what it learnt of the project for the projects list (the film's
 *                   length, `duration`), told while the files it learnt it from (`of`, each with its stat then) are unchanged
 *   commands        OPENFILM_BIN, the `openfilm` command's own file: run with Node (`process.execPath`) in a project,
 *                   it is this Studio's OpenFilm's command
 *
 * Its routes are written with PluginStudio and PluginHandler, the history hooks it exports with HistoryHooks (the
 * types below); what it reads or changes of the film itself is the film library's (`library`, below: `library('film')`).
 */
import { fileURLToPath } from 'node:url';

export { TOOL_DIR, forgetProject, listProjects, openProject, projectById } from './projects.mjs';
export { isProjectFolder, outerProject, projectParts } from '../../src/project-folder.mjs';
export { bringIn, cleanName, inProject, inside, readable } from './files.mjs';
export { readStore, writeAtomic } from './atomic.mjs';
export { moveToTrash } from './trash.mjs';
export { recycle } from './recycle-bin.mjs';
export { frame, probe } from './derived.mjs';
export { readMade as readMediaMade } from './media-made.mjs';
export { assetFolder, exportsRoot, sharedHome } from '../../src/locations.mjs';
export { reveal } from './reveal.mjs';
export { HttpError, json, readJson } from './http.mjs';
export { libraryIndex, refreshCommunity, resolveLibraryId } from './library.mjs';
export { writeProjectFacts } from './project-facts.mjs';
export { keepAside } from './history.mjs';
export { COVER_FRAME_W, CoverError, readCover, setCover } from './cover.mjs';
export { servable } from './pages.mjs';
export { beginScreening } from './screening-upload.mjs';
export { previewPressure } from './preview-pressure.mjs';
/* a library the plugin requires, as its package exports it (the film's: `library('film')`) */
export { library } from '../../src/plugin-library.mjs';
export { trashFile } from './files.mjs';

export const OPENFILM_BIN = fileURLToPath(new URL('../../bin/openfilm.mjs', import.meta.url));

/**
 * @typedef {import('./http.mjs').Req} Req   a request, as a route is given it
 * @typedef {import('./http.mjs').Res} Res   its answer
 */

/**
 * @typedef {import('./plugin-servers.mjs').PluginStudio} PluginStudio   what a plugin's routes are made with
 * @typedef {import('./plugin-servers.mjs').PluginHandler} PluginHandler   one of its routes
 * @typedef {import('./plugin-hooks.mjs').HistoryHooks} HistoryHooks   what Studio's history asks of a plugin's files
 * @typedef {import('./watch.mjs').Follow} Follow   a file of a project a plugin follows on its own, as Studio's watch of it
 */
