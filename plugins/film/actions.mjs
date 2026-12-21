// @ts-check
/**
 * The film library's actions (its plugin.json `actions`, src/actions.mjs in openfilm): `look` and `render`, which an
 * agent, a person or a script runs as `openfilm film look` and `openfilm film render`. Each runs the film's own
 * look or render as its command does (`openfilm/plugin-command` runFilmCommand): the project shown in Studio first,
 * ffmpeg needed, the browser fetched once.
 */
import { runFilmCommand } from './lib/film-command.mjs';

/** @typedef {{ run: string, say: (line: string) => void, cwd: string }} Context */

/** The options of an input that are these. @param {Record<string, unknown>} input @param {string[]} names */
const optionsOf = (input, names) => Object.fromEntries(names.filter((n) => input[n] !== undefined).map((n) => [n, input[n]]));
/** What and when, as the command's words. @param {Record<string, unknown>} input */
const wordsOf = (input) => (Array.isArray(input.target) ? input.target.map(String) : []);

/** @param {Record<string, unknown>} input @param {Context} context */
export const look = (input, { run, say, cwd }) => runFilmCommand('look', wordsOf(input), optionsOf(input, ['count', 'full', 'loudness', 'apply']), { run, say, cwd });

/** @param {Record<string, unknown>} input @param {Context} context */
export const render = (input, { run, say, cwd }) => runFilmCommand('render', wordsOf(input),
  optionsOf(input, ['out', 'fps', 'hdr', '4k', 'scale', 'blur', 'samples', 'shutter', 'alpha', 'workers', 'subtitles', 'loudness']), { run, say, cwd });
