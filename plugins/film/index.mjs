// @ts-check
/**
 * The film library as other plugins have it (`library('film')`, openfilm/plugin-command and openfilm/plugin-server):
 * the film as Node reads and changes it, loading no browser (lib/film-core.mjs: film.html read and written, a
 * project's film changed by ops, the person's edits kept over an agent's writes), a media file's facts as ffprobe
 * tells them (its host's, loaded when first asked), and what draws a film (`drawing()`, lib/drawing.mjs: loaded when
 * asked, with the browser).
 */
export * from './lib/film-core.mjs';

/**
 * A video's or sound's facts as ffprobe tells them: its length, its picture's size, whether it has a sound.
 * @param {string} file
 */
export const mediaFacts = async (file) => (await import('./lib/host.mjs')).mediaFacts(file);

/** What draws a film (lib/drawing.mjs: open, serve, render, a plugin's look), loaded when asked, with the browser. */
export const drawing = () => import('./lib/drawing.mjs');

/** The editing-project planner and writers for plugins that exchange timelines with other editors. */
export const nle = () => import('./server/nle.mjs');

/** @typedef {import('./lib/drawing.mjs').LookArgs} LookArgs   what a plugin's look was asked */
/** The film's markers (`.openfilm/markers.json`), read and written. */
export { readMarkers, writeMarkers } from './markers.mjs';
