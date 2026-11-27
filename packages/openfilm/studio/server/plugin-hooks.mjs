// @ts-check
/**
 * What the plugins on bring to the kernel's own work on a project's files: their server code's `history` export
 * (`plugins/<id>/server.mjs`, beside the routes plugin-servers.mjs answers). The kernel keeps versions of a folder,
 * takes an agent's turn back and merges three ways; what a kind of file means is the plugin's that opens it, so the
 * kernel names none (internal/plugin-system.md §12):
 *
 *   kept(root)            → Map<path, size>   what a version of the folder keeps for it beyond the kernel's own (the
 *                                            folder's files but media, and the plugins' state): the film library's,
 *                                            film.html and every file it uses, media too
 *   state                 string[]           files of its own state, in Studio's folder: put back with a version, and
 *                                            to the trash when the version had none
 *   summary({ before, after, paths })  → object | null   what changed between two states of the folder, in its terms
 *                                            (the film's: scenes and sounds added, removed, edited); `changed` in it
 *                                            says whether that is worth a version of its own. `before(path)` and
 *                                            `after(path)` read a file's text then (null: there was none)
 *   lost(root, { held })  → boolean          a file it needs is gone though the version checked out holds it
 *                                            (`held(path)`): a version saved now would lose it
 *   restorable            string[]           what may be put back alone from a version when lost
 *   merge                 { [pattern]: (base, ours, theirs) => { text, clash } | null }   how a file it opens merges
 *                                            three ways (`opens`' patterns): a turn undone takes its changes out of
 *                                            what is there now; null when it cannot, and the lines are merged then
 *   settle(root)          before a version is saved: what it has of the folder not settled yet settled (the film
 *                                            library's: an agent's write merged with the person's edits), so the
 *                                            version has them
 *   replaced(root, paths) its files put back as a version had them (`paths`, null: the whole folder): what it kept of
 *                                            them before is let go (the person's edits of the film, kept over agents'
 *                                            writes)
 *
 * Beside `history`, its `watch` (watch.mjs Follow) is a file of the project it follows on its own, which Studio's watch
 * of the project settles and tells its pages of (the film library's film.html), and its `opened(root, { folder })` → object says what it adds to a project as its page opens it, merged
 * into the project's answer (the film library's: the film as it reads now, film.html's revision, whether it is missing,
 * the project a compound clip's film is part of); `folder`: where the project's files are served for its pages. And
 * its `made(root)` → [{ path, make, at, prompt?, via?, model? }] says what it noted of the files it
 * had made (the canvas's nodes), for a file of which Studio keeps no record of its own (media-made.mjs): how it came to
 * be is told from that, as far as it goes.
 *
 * A plugin's hooks are read while it is on (a library while a plugin on needs it). One someone made brings none yet:
 * its program runs apart (plugin-programs.mjs) and would answer the same over its routes.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pluginStates, pluginsDir } from '../../src/plugins.mjs';

/**
 * @typedef {(base: string, ours: string, theirs: string) => { text: string, clash: boolean } | null} MergeDriver
 * @typedef {{
 *   kept?: (root: string) => Promise<Map<string, number>>,
 *   state?: readonly string[],
 *   summary?: (o: { before: (path: string) => Promise<string | null>, after: (path: string) => Promise<string | null>, paths: string[] }) => Promise<Record<string, unknown> | null>,
 *   lost?: (root: string, o: { held: (path: string) => Promise<boolean> }) => Promise<boolean>,
 *   restorable?: readonly string[],
 *   merge?: Record<string, MergeDriver>,
 *   settle?: (root: string) => Promise<unknown>,
 *   replaced?: (root: string, paths: readonly string[] | null) => void,
 * }} HistoryHooks
 */

/**
 * @typedef {{ path: string, make: string, at: number, prompt?: string, via?: string, model?: string }} PluginMade   a
 *   file a plugin had made, as it noted it
 */

/** @type {Map<string, Promise<Record<string, unknown> | null>>} a plugin's server code, once read */
const read = new Map();

/** What a plugin's server code exports, or null (none, or one that does not load). */
function serverOf(/** @type {string} */ folder) {
  const file = join(folder, 'server.mjs');
  const known = read.get(file);
  if (known) return known;
  const loading = existsSync(file)
    ? import(pathToFileURL(file).href).then(
      (m) => /** @type {Record<string, unknown>} */ (m),
      (e) => { console.warn(`plugin ${folder}: its server.mjs did not load (${e.message}): its hooks are not used`); return null; })
    : Promise.resolve(null);
  read.set(file, loading);
  return loading;
}

/** The `history` a plugin's server code exports, or null. */
const hooksIn = async (/** @type {string} */ folder) => {
  const history = (await serverOf(folder))?.history;
  return history && typeof history === 'object' ? /** @type {HistoryHooks} */ (history) : null;
};

/**
 * The history hooks of the plugins on, in their order, each with its plugin's id.
 * @param {string} [home] where the person's switches are (src/plugins.mjs) @returns {Promise<(HistoryHooks & { id: string })[]>}
 */
export async function historyHooks(home) {
  const out = [];
  for (const p of pluginStates(home)) {
    if (!p.on) continue;
    const hooks = await hooksIn(join(pluginsDir(), p.id));
    if (hooks) out.push({ id: p.id, ...hooks });
  }
  return out;
}

/**
 * The files the plugins on follow on their own in a project Studio watches (their server code's `watch`, watch.mjs
 * Follow: a file, how its revision is read and settled, what its pages are told of it and that it is missing, and how
 * the project's other files written by someone else are settled), in their order.
 * @param {string} [home] @returns {Promise<import('./watch.mjs').Follow[]>}
 */
export async function watchedByPlugins(home) {
  /** @type {import('./watch.mjs').Follow[]} */
  const out = [];
  for (const p of pluginStates(home)) {
    if (!p.on) continue;
    const watch = (await serverOf(join(pluginsDir(), p.id)))?.watch;
    if (watch && typeof watch === 'object' && typeof watch.file === 'string' && typeof watch.read === 'function'
      && typeof watch.settle === 'function' && typeof watch.event === 'string') out.push(/** @type {import('./watch.mjs').Follow} */ (watch));
  }
  return out;
}

/**
 * What the plugins on add to the project at `root` as its page opens it (their server code's `opened(root, context)`),
 * each object merged into the project's answer in their order. One that fails fails the answer: a page opened without
 * what it needs would show it wrong.
 * @param {string} root @param {{ folder: string }} context @param {string} [home] @returns {Promise<Record<string, unknown>>}
 */
export async function openedByPlugins(root, context, home) {
  /** @type {Record<string, unknown>} */
  const out = {};
  for (const p of pluginStates(home)) {
    if (!p.on) continue;
    const opened = (await serverOf(join(pluginsDir(), p.id)))?.opened;
    if (typeof opened !== 'function') continue;
    const said = await opened(root, context);
    if (said && typeof said === 'object') Object.assign(out, said);
  }
  return out;
}

/**
 * What the plugins on noted of the files they had made at `root` (their server code's `made`), each plugin's as it
 * says it; one that fails says nothing.
 * @param {string} root @param {string} [home] @returns {Promise<PluginMade[]>}
 */
export async function madeByPlugins(root, home) {
  const out = /** @type {PluginMade[]} */ ([]);
  for (const p of pluginStates(home)) {
    if (!p.on) continue;
    const made = (await serverOf(join(pluginsDir(), p.id)))?.made;
    if (typeof made !== 'function') continue;
    const list = await Promise.resolve().then(() => made(root)).catch(() => []);
    if (Array.isArray(list)) out.push(...list);
  }
  return out;
}
