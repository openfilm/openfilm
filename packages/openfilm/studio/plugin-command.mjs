// @ts-check
/**
 * `openfilm/plugin-command`: what a command a plugin of OpenFilm's own brings (its package.json's `bin`,
 * src/plugin-commands.mjs) imports of OpenFilm's, the one module it is given beside what it is run with
 * (`OPENFILM_PROJECT`, the project around the folder it was run in; `OPENFILM_PLUGIN`, its own folder; `OPENFILM_RUN`,
 * how `openfilm` is typed). A plugin's own code imports Node, its own files and `openfilm/…` by name, nothing of the
 * package by its path (scripts/plugin-boundary.test.mjs holds OpenFilm's own to it).
 *
 *   ensureStudio(say)          the Studio running, started when none is: `{ origin, key }`
 *   post(run, path, payload)   POST to it with its key (a plugin's routes are `/api/plugins/<id>/…`), waiting as long as
 *                              it takes, and its answer
 *   agentWho(env)              who runs the command, when an agent does: `{ agent, session? }`, as what it adds is marked
 *   UsageError                 thrown for a command used wrongly
 */
export { agentWho, ensureStudio, post } from './client.mjs';
export { UsageError } from '../src/shared.mjs';
