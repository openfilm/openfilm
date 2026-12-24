// @ts-check
/**
 * `openfilm/service`: what a service's code imports, the one module of OpenFilm's server it is given. A service (a
 * Provider, contract.mjs) is code that makes media, finds it or searches the web with a service the person connects:
 * OpenFilm's own in `plugins/<id>/` (their code, for now, beside this file), and any plugin that brings one. It
 * imports nothing else of OpenFilm (an import-boundary test holds OpenFilm's own to it), so it can be published on its
 * own as it is.
 *
 *   service(definition)   its Provider: what it makes, how its key is used (`key`: where it goes, its shape), and
 *                         `run`, which is given `ctx.door` and never the key (door.mjs)
 *   withDoor(ctx, def)    the context a function it exports runs with, when a caller hands it a key instead of a
 *                         door (OpenFilm's cloud runs these modules with its own keys)
 *   call(...)             a request through its door: said again while the service cannot be reached or is
 *                         restarting, and what went wrong said plainly, the key blanked out
 *   and what runs share   flags as values, where results land, word timings, WAV and picture sizes, pictures and
 *                         clips found on the web, voices cloned from a recording, subtitle translation's prompt, the
 *                         web search services' page reading (common.mjs, web.mjs)
 *
 * The door itself (door.mjs) is not here: the kernel opens it with the person's key and gives it to each run.
 */
export * from './common.mjs';
export { wordSeparator } from '../../../src/webvtt.mjs';
export * from './web.mjs';
export { service, withDoor } from './door.mjs';

/**
 * @typedef {import('./contract.mjs').Provider} Provider
 * @typedef {import('./contract.mjs').RunContext} RunContext
 * @typedef {import('./contract.mjs').RunResult} RunResult
 * @typedef {import('./contract.mjs').Find} Find
 * @typedef {import('./contract.mjs').Verb} Verb
 * @typedef {import('./contract.mjs').ModelSpec} ModelSpec
 * @typedef {import('./door.mjs').Door} Door
 * @typedef {import('./door.mjs').KeySpec} KeySpec
 */
