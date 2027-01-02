// @ts-check
/**
 * `openfilm/plugin-command`: what a plugin's action (src/actions.mjs) or command (its package.json's `bin`,
 * src/plugin-commands.mjs) imports of OpenFilm's in Node, the one module it is given beside what it is run with
 * (`OPENFILM_PROJECT`, the project around the folder it was run in; `OPENFILM_PLUGIN`, its own folder; `OPENFILM_RUN`,
 * how `openfilm` is typed). A plugin's own code imports Node, its own files and `openfilm/…` by name, nothing of the
 * package by its path (scripts/plugin-boundary.test.mjs holds OpenFilm's own to it).
 *
 *   running()                  this home's Studio if already running, else null
 *   ensureStudio(say)          the Studio running, started when none is: `{ origin, key }`
 *   openInStudio(folder, o)    a project shown in Studio (started when none runs), as an agent's work opens it
 *   post(run, path, payload)   POST to it with its key (a plugin's routes are `/api/plugins/<id>/…`), waiting as long as
 *                              it takes, and its answer
 *   agentWho(env)              who runs the command, when an agent does: `{ agent, session? }`, as what it adds is marked
 *   UsageError                 thrown for a command used wrongly
 *   projectAround(folder)      the project a folder is in: it, or the nearest folder above it that is one; null
 *   library(id)                a library the plugin requires (its manifest's `requires`): what its package exports, the
 *                              film's (`library('film')`: reading, writing and changing a project's film) or the media's
 *   launch                     a browser launched as OpenFilm launches its own (browser.mjs)
 *   getMedia(words, say)       media got as `openfilm media get` gets it: the person's own, OpenFilm's library, a service
 *   keptNote(from)             what the person changed in Studio since an agent last had it, to say once (`line`, `said()`)
 *   ffmpeg(args, opts), kill   ffmpeg run (a time limit, a folder, its frames counted), a process stopped with its children
 *   OPENFILM_BIN               the `openfilm` command's own file: run with Node (`process.execPath`), it is this
 *                              OpenFilm's command, whichever way `openfilm` is typed here
 */
import { fileURLToPath } from 'node:url';

export { agentName, agentWho, ensureStudio, getMedia, keptNote, openInStudio, post, running } from './client.mjs';
export { UsageError } from '../src/usage-error.mjs';
export { ffmpeg, kill } from '../src/media-tools.mjs';
export { projectAround } from '../src/project-folder.mjs';
export { library } from '../src/plugin-library.mjs';
export { launch } from '../src/browser.mjs';

export const OPENFILM_BIN = fileURLToPath(new URL('../bin/openfilm.mjs', import.meta.url));
