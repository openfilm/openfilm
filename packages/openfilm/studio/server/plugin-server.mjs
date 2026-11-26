// @ts-check
/**
 * `openfilm/plugin-server`: what the server code of a plugin of OpenFilm's own imports of Studio's, the one module of
 * Studio's server it is given, beside the `studio` its routes are made with (plugin-servers.mjs) and the hooks Studio
 * reads of it (plugin-hooks.mjs). A plugin's own code imports Node, its own files and `openfilm/…` by name, nothing of
 * the package by its path (scripts/plugin-boundary.test.mjs holds OpenFilm's own to it), so its folder can leave the
 * package as it is.
 *
 *   a project       TOOL_DIR, the folder of a project Studio keeps its own files in (`.film`); projectById,
 *                   listProjects; isProjectFolder
 *   its files       inside (a file of it to write, checked to be in it), readable (to read: a linked one followed),
 *                   inProject, bringIn (files copied or linked in), cleanName; writeAtomic; moveToTrash (the computer's
 *                   trash), recycle (Studio's recycle bin)
 *   its media       probe (a file's facts: its kind, size, length), frame (a picture of a clip at a moment), and how
 *                   each of its files was made (readMediaMade, media-made.mjs)
 *   the person's    sharedHome: Studio's folder of what is the person's in every project (templates, characters)
 *   answering       HttpError, json, readJson (http.mjs)
 */
export { TOOL_DIR, listProjects, projectById } from './projects.mjs';
export { isProjectFolder } from '../../src/project-folder.mjs';
export { bringIn, cleanName, inProject, inside, readable } from './files.mjs';
export { writeAtomic } from './atomic.mjs';
export { moveToTrash } from './trash.mjs';
export { recycle } from './recycle-bin.mjs';
export { frame, probe } from './derived.mjs';
export { readMade as readMediaMade } from './media-made.mjs';
export { sharedHome } from '../../src/locations.mjs';
export { HttpError, json, readJson } from './http.mjs';

/**
 * @typedef {import('./http.mjs').Req} Req   a request, as a route is given it
 * @typedef {import('./http.mjs').Res} Res   its answer
 */
