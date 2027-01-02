// @ts-check
/**
 * The film library's actions (its plugin.json `actions`, src/actions.mjs in openfilm), which an agent, a person or a
 * script runs as `openfilm film look`, `openfilm film render`…. `look` and `render` run the film's own look or render as
 * its command does (`openfilm/plugin-command` runFilmCommand): a new terminal project shown in Studio first, ffmpeg
 * needed, the browser fetched once. `export` and `history` are Studio's Export and Version history
 * (lib/export-command.mjs).
 */
import { runFilmCommand } from './lib/film-command.mjs';

/** @typedef {{ run: string, say: (line: string) => void, cwd: string, signal?: AbortSignal }} Context */

/** The options of an input that are these. @param {Record<string, unknown>} input @param {string[]} names */
const optionsOf = (input, names) => Object.fromEntries(names.filter((n) => input[n] !== undefined).map((n) => [n, input[n]]));
/** What and when, as the command's words. @param {Record<string, unknown>} input */
const wordsOf = (input) => (Array.isArray(input.target) ? input.target.map(String) : []);

/** The pictures it draws are said by their paths, and given whole (`pictures`) to an agent that cannot open a path. @param {Record<string, unknown>} input @param {Context} context */
export async function look(input, { run, say, cwd }) {
  const answer = await runFilmCommand('look', wordsOf(input), optionsOf(input, ['check', 'count', 'frames', 'full', 'loudness', 'apply', 'noStudio']), { run, say, cwd });
  const files = /** @type {{ files?: string[] }} */ (answer).files;
  return files?.length ? { ...answer, pictures: files } : answer;
}

/** @param {Record<string, unknown>} input @param {Context} context */
export const render = (input, { run, say, cwd, signal }) => runFilmCommand('render', wordsOf(input),
  optionsOf(input, ['out', 'fps', 'hdr', '4k', 'scale', 'blur', 'samples', 'shutter', 'alpha', 'workers', 'subtitles', 'loudness', 'review', 'noStudio']), { run, say, cwd, signal });

export { exportFilm, history } from './lib/export-command.mjs';

/** @param {Record<string, unknown>} input @param {Context} context */
export async function track(input, { cwd, say, signal }) {
  const { projectAround } = await import('openfilm/kernel/project-folder');
  const root = projectAround(cwd);
  if (!root) return { ok: false, lines: ['Run film track inside an OpenFilm project.'] };
  const { trackCutout } = await import('./lib/track-cutout.mjs');
  let total = 0;
  const result = await trackCutout(root, input, {
    signal,
    progress: (/** @type {{ total?: number, done?: number }} */ state) => {
      if (state.total) total = state.total;
      if (state.done && (state.done === total || state.done % 30 === 0)) say(`Tracking ${state.done}/${total}`);
    },
  });
  const path = 'cutouts/' + result.id + '.ofmask';
  const style = `--of-cutout: 1; --of-cutout-mode: 5; --of-cutout-track: ${result.id};`;
  return { ok: true, lines: [path, style], data: { path, style }, written: result.cached ? [] : [path] };
}

/** @param {Record<string, unknown>} input @param {Context} context */
export async function captions(input, { cwd }) {
  const { projectAround } = await import('openfilm/kernel/project-folder');
  const root = projectAround(cwd);
  if (!root) return { ok: false, lines: ['Run film captions inside an OpenFilm project.'] };
  const { captionsOf } = await import('./server/caption-write.mjs');
  return captionsOf(root, input, cwd);
}

/** @param {Record<string, unknown>} _input @param {Context} context */
export async function markers(_input, { cwd }) {
  const { projectAround } = await import('openfilm/kernel/project-folder');
  const root = projectAround(cwd);
  if (!root) return { ok: false, lines: ['Run film markers inside an OpenFilm project.'] };
  const { markersOf } = await import('./server/marker-list.mjs');
  return markersOf(root);
}
