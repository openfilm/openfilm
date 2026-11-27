// @ts-check
/**
 * `openfilm/plugin-command`: what a plugin's action (src/actions.mjs) or command (its package.json's `bin`,
 * src/plugin-commands.mjs) imports of OpenFilm's in Node, the one module it is given beside what it is run with
 * (`OPENFILM_PROJECT`, the project around the folder it was run in; `OPENFILM_PLUGIN`, its own folder; `OPENFILM_RUN`,
 * how `openfilm` is typed). A plugin's own code imports Node, its own files and `openfilm/…` by name, nothing of the
 * package by its path (scripts/plugin-boundary.test.mjs holds OpenFilm's own to it).
 *
 *   ensureStudio(say)          the Studio running, started when none is: `{ origin, key }`
 *   post(run, path, payload)   POST to it with its key (a plugin's routes are `/api/plugins/<id>/…`), waiting as long as
 *                              it takes, and its answer
 *   agentWho(env)              who runs the command, when an agent does: `{ agent, session? }`, as what it adds is marked
 *   UsageError                 thrown for a command used wrongly
 *   projectAround(folder)      the project a folder is in: it, or the nearest folder above it that is one; null
 *   lookProject, runLook       a plugin's look run as the convention says (`openfilm <plugin> look …`): the project it
 *                              works on, and the look given what was asked (LookArgs), its findings printed
 *   launch, serve, open        a browser launched as OpenFilm draws films, a film's folder served to it, and a film
 *                              opened in one once it is ready (browser.mjs, host.mjs; shared.mjs's open)
 *   render(args, opts)         a film rendered to a video, as `openfilm render` renders one (render.mjs)
 *   runFilmCommand(cmd, args, opts, o)   the film's look or render as its command runs it: the project shown in
 *                              Studio first, ffmpeg needed, the browser fetched once (src/film-command.mjs)
 *   getMedia(words, say)       media got as `openfilm get` gets it: the person's own, OpenFilm's library, a service
 *   keptNote(from)             what the person changed in Studio while an agent worked, to say once (`line`, `said()`)
 *   mediaFacts(file)           a media file's facts, as ffprobe tells them: its length, its picture's size, its sound
 *   ffmpeg(args, opts), kill   ffmpeg run (a time limit, a folder, its frames counted), a process stopped with its children
 *   OPENFILM_BIN               the `openfilm` command's own file: run with Node (`process.execPath`), it is this
 *                              OpenFilm's command, whichever way `openfilm` is typed here
 *
 * What a command reads or changes of the film itself is `openfilm/film-core`'s.
 */
import { fileURLToPath } from 'node:url';

export { agentWho, ensureStudio, getMedia, keptNote, post } from './client.mjs';
export { runFilmCommand } from '../src/film-command.mjs';
export { UsageError, ffmpeg, kill, open } from '../src/shared.mjs';
export { projectAround } from '../src/project-folder.mjs';
export { lookProject, runLook } from '../src/plugin-look.mjs';
export { launch } from '../src/browser.mjs';
export { mediaFacts, serve } from '../src/host.mjs';
export { render } from '../src/render.mjs';

export const OPENFILM_BIN = fileURLToPath(new URL('../bin/openfilm.mjs', import.meta.url));

/** @typedef {import('../src/plugin-look.mjs').LookArgs} LookArgs   what `openfilm <plugin> look …` was asked */
