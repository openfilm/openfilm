// @ts-check
/**
 * What the libraries on bring to the kernel's own work on a project's files: their server code's `history` export
 * (`plugins/<id>/server.mjs`, beside the routes plugin-servers.mjs answers), in Studio's process; every other
 * plugin's server code answers in the plugin host (program-hooks.mjs, plugin-host.mjs), after these. The kernel keeps
 * versions of a folder, takes an agent's turn back and merges three ways; what a kind of file means is the plugin's that opens it, so the
 * kernel names none (internal/plugin-system.md §12):
 *
 *   kept(root)            → Map<path, size>   what a version of the folder keeps for it beyond the kernel's own (the
 *                                            folder's files but media, and the plugins' state): the film library's,
 *                                            film.html and every file it uses, media too
 *   keptIn(view)          → Map<path, size>   the same, read from a view of a version's files (history-view.mjs: an
 *                                            earlier Studio's history brought up to date, history-migrate.mjs)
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
 *   settle(root)          before a version is saved, and before files are put back as one had them: what it has of the
 *                                            folder not settled yet settled (the film library's: an agent's write merged
 *                                            with the person's edits), so what is kept of the folder has them
 *   replaced(root, paths) its files are about to be put back as a version had them (`paths`, null: the whole folder),
 *                                            said right before the first of them is: what it kept of them is let go (the
 *                                            person's edits of the film, kept over agents' writes)
 *   preview(root)         → object            what a version's folder (checked out apart, at `root`) shows of it,
 *                                            merged into the version's preview (the film's: its doc)
 *
 * Beside `history`, its `watch` (watch.mjs Follow) is a file of the project it follows on its own, which Studio's watch
 * of the project settles and tells its pages of (the film library's film.html), and its `opened(root, { folder })` → object says what it adds to a project as its page opens it, merged
 * into the project's answer (the film library's: the film as it reads now, film.html's revision, whether it is missing,
 * the project a compound clip's film is part of); `folder`: where the project's files are served for its pages. And
 * its `made(root)` → [{ path, make, at, prompt?, via?, model? }] says what it noted of the files it
 * had made (the canvas's nodes), for a file of which Studio keeps no record of its own (media-made.mjs): how it came to
 * be is told from that, as far as it goes.
 *
 * And more, each an export of its server code:
 *
 *   prepareRemix(root, options) → object | null   inspect the verified opening file against the manifest, returning
 *                                            a download plan or an issue. A library that does not own it returns null.
 *   verifyRemix(root, base, signal) → string | null   after the download, check dynamic dependencies on a temporary
 *                                            preview origin. Return the first missing file or failed page.
 *   played(root)          → [{ path, time? }]   each use of a media file of the project it plays (the film's clips: a
 *                                            path in the project, and the stretch of it played, seconds, when it is
 *                                            not all): what the preview's proxies and strips are made for first, and
 *                                            what is missing when it is not there
 *   created(root, asked)  a project made new or as a copy, with what the page asked it with (the film's: the subtitle look the
 *                                            person used last, written before its first version); `asked.begun`: a
 *                                            template of the library it begins with, as it landed (begin.mjs), which the
 *                                            film library makes the project's film of, answering `{ made }`: what an
 *                                            agent going on with it is told of it, sentence by sentence
 *   notes                 { for(root, agent) → { line, id } | null, said(id) → boolean }   what the person did by
 *                                            hand since an agent last wrote, told to that agent at its next message
 *                                            (the film's: the person's edits of the film)
 *   close()               Studio stops: what it runs is stopped (the film's: its exports, renders of the preview, pages
 *                                            drawn)
 *   busy(id?)             → { error, code } | null   what it runs that must not be cut off, in the project with that id
 *                                            or any (the film's: an export queued or running); Studio is not stopped,
 *                                            updated or the project renamed or its cache cleared meanwhile
 *   moved(id, path, from) the project with that id is in another folder now (renamed), which was `from`; no `from`
 *                                            for one inside it, which went along
 *   saving                { clip(root, id, o), group(root, ids, o) }   what Saved keeps of what it plays (the film's
 *                                            clips, saved-clips.mjs), each a bundle's path
 *   needs(root, path)     → string[]   the files a page of the project needs: it and what it loads (saved.mjs)
 *   using(root, taken, o) → string[]   how a thing of the library taken into the project is used, as `openfilm media get
 *                                            <verb> --take` says it (the film's: the clip to write in film.html).
 *                                            `taken`: null when it is no file (a fade); `o`: { music, item, tune }, a bed
 *                                            under a voice, the thing as the library's index has it, a template's music
 *                                            as it landed
 *   taken(root, taken)    → taken      a thing of Saved as the project takes it (the film's: the @keyframes it plays
 *                                            under names free there)
 *   derive(root, ask)     → { json } | { picture, changing } | null   what Studio works out of a media file it knows how
 *                                            to (the film's: a web page's facts and frames, a compound clip's sound),
 *                                            before Studio's own; `ask`: { what, path, folder, folderOf, params, look? };
 *                                            `params` with `kept=1`: only what is made already, else an error
 *   projectCover(root)    → { version, draw(folder) } | null   the project's designed cover and its revision
 *   coverSet(root)        a picture was made the project's cover (cover.mjs): it replaces the one shown, so the
 *                                            designed cover steps aside (the film's: none of its designs chosen)
 *   poster(root, folder)  → picture | null | undefined   the project's card when it has no cover of its own (null:
 *                                            being drawn; undefined: nothing to show)
 *   repoint(root, from, to, o) → number   a file of the project moved from `from` to `to` (a folder: what is in it
 *                                            too): what its documents use of it pointed at where it is now (the film's
 *                                            clips' src), and how many uses it moved; `o.by` 'studio' when Studio
 *                                            found the file there by itself, not a move of the person's
 *   written(root, before, after, o)   Studio wrote files of the project for the person (a subtitle edit, a page's
 *                                            links after a move): each one's content before and after, by path (null:
 *                                            no file). Called at once, before the write is seen: the film library keeps
 *                                            the person's edits over an agent's writes so
 *   pages                 string   the module of what it serves of the projects on their origin beside their files
 *                                            (pages.mjs PageSource; the film's: its clock and Studio's bridge in their
 *                                            pages, footage from its proxies, the preview's renders), made in the
 *                                            origin's thread
 *
 * A plugin's hooks are read while it is on (a library while a plugin on needs it). One in the plugin host (anyone's,
 * and OpenFilm's own but the libraries: the canvas) answers `merge`, `summary`, `made` and `notes` there
 * (program-hooks.mjs, internal/plugin-spec.md §17.3, §17.6); the rest are the libraries', which stay in Studio's
 * process (the engine every editor builds on).
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pluginStates, pluginsDir } from '../../src/plugins.mjs';
import { madeByPrograms, noteFromPrograms, noteSaidByPrograms, programHistoryHooks } from './program-hooks.mjs';

/**
 * @typedef {(base: string, ours: string, theirs: string, path?: string) => { text: string, clash: boolean } | null | Promise<{ text: string, clash: boolean } | null>} MergeDriver
 *   `path`: the file's, in the project (a hosted plugin's driver sends it on, program-hooks.mjs)
 * @typedef {{
 *   kept?: (root: string) => Promise<Map<string, number>>,
 *   keptIn?: (view: import('./history-view.mjs').FolderView) => Promise<Map<string, number>>,
 *   state?: readonly string[],
 *   summary?: (o: { before: (path: string) => Promise<string | null>, after: (path: string) => Promise<string | null>, paths: string[] }) => Promise<Record<string, unknown> | null>,
 *   lost?: (root: string, o: { held: (path: string) => Promise<boolean> }) => Promise<boolean>,
 *   restorable?: readonly string[],
 *   merge?: Record<string, MergeDriver>,
 *   settle?: (root: string) => Promise<unknown>,
 *   replaced?: (root: string, paths: readonly string[] | null) => void,
 *   preview?: (root: string) => Promise<Record<string, unknown>>,
 * }} HistoryHooks
 */

/**
 * @typedef {{ path: string, make: string, at: number, prompt?: string, via?: string, model?: string }} PluginMade   a
 *   file a plugin had made, as it noted it
 */

/** @type {Map<string, Promise<Record<string, unknown> | null>>} a plugin's server code, once read */
const read = new Map();
/** @type {Map<string, Record<string, unknown>>} a plugin's server code once it has loaded, for what is told at once (`written`) */
const ready = new Map();

/** What a plugin's server code exports, or null (none, or one that does not load). */
function serverOf(/** @type {string} */ folder) {
  const file = join(folder, 'server.mjs');
  const known = read.get(file);
  if (known) return known;
  const loading = existsSync(file)
    ? import(pathToFileURL(file).href).then(
      (m) => { ready.set(file, /** @type {Record<string, unknown>} */ (m)); return /** @type {Record<string, unknown>} */ (m); },
      (e) => { console.warn(`plugin ${folder}: its server.mjs did not load (${e.message}): its hooks are not used`); return null; })
    : Promise.resolve(null);
  read.set(file, loading);
  return loading;
}

/**
 * A plugin's server code loaded for its routes (plugin-servers.mjs): the same module, known here so its hooks are read
 * of it and it is told when Studio stops.
 * @param {string} file @param {Record<string, unknown>} module
 */
export function loadedServer(file, module) {
  if (!read.has(file)) read.set(file, Promise.resolve(module));
  ready.set(file, module);
}

/** The `history` a plugin's server code exports, or null. */
const hooksIn = async (/** @type {string} */ folder) => {
  const history = (await serverOf(folder))?.history;
  return history && typeof history === 'object' ? /** @type {HistoryHooks} */ (history) : null;
};

/**
 * The history hooks of the plugins on, in their order, each with its plugin's id; for a project (`root`), the ones
 * plugins in the plugin host answer there too, after (program-hooks.mjs: their `merge` and `summary`; the canvas's,
 * those of plugins someone made).
 * @param {string} [home] where the person's switches are (src/plugins.mjs) @param {string} [root] the project's folder
 * @returns {Promise<(HistoryHooks & { id: string })[]>}
 */
export async function historyHooks(home, root) {
  const out = [];
  for (const p of pluginStates(home)) {
    if (!p.on || p.program) continue;
    const hooks = await hooksIn(join(pluginsDir(), p.id));
    if (hooks) out.push({ id: p.id, ...hooks });
  }
  if (root) out.push(...await programHistoryHooks(root).catch(() => []));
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
    if (!p.on || p.program) continue;
    const watch = /** @type {any} */ ((await serverOf(join(pluginsDir(), p.id)))?.watch);
    if (watch && typeof watch === 'object' && typeof watch.file === 'string' && typeof watch.read === 'function'
      && typeof watch.settle === 'function') out.push(/** @type {import('./watch.mjs').Follow} */ (watch));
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
    if (!p.on || p.program) continue;
    const opened = (await serverOf(join(pluginsDir(), p.id)))?.opened;
    if (typeof opened !== 'function') continue;
    const said = await opened(root, context);
    if (said && typeof said === 'object') Object.assign(out, said);
  }
  return out;
}

/**
 * An export of the server code of each plugin on, in their order, with the plugin's id; those that have none left
 * out.
 * @param {string} name @param {string} [home] @returns {Promise<{ id: string, value: any }[]>}
 */
export async function fromPlugins(name, home) {
  const out = [];
  for (const p of pluginStates(home)) {
    if (!p.on || p.program) continue;
    const value = (await serverOf(join(pluginsDir(), p.id)))?.[name];
    if (value != null) out.push({ id: p.id, value });
  }
  return out;
}

/** The designed cover, if a plugin has one for the project. Read the providers once for a list of projects. */
export async function projectCoverReader() {
  /** @typedef {{ version: string, draw: (folder: string, width?: number) => Promise<Buffer | null> }} ProjectCover */
  const hooks = await fromPlugins('projectCover');
  return async (/** @type {string} */ root) => {
    for (const { value } of hooks) {
      if (typeof value !== 'function') continue;
      const cover = /** @type {ProjectCover | null} */ (await value(root));
      if (cover) return cover;
    }
    return null;
  };
}

/**
 * Each use of a media file of the project at `root` the plugins on play (their server code's `played`), all of them;
 * one that fails says none.
 * @param {string} root @param {string} [home] @returns {Promise<{ path: string, time: [number, number] | null }[]>}
 */
export async function playedByPlugins(root, home) {
  const out = [];
  for (const { value } of await fromPlugins('played', home)) {
    if (typeof value !== 'function') continue;
    const list = await Promise.resolve().then(() => value(root)).catch(() => []);
    for (const use of Array.isArray(list) ? list : []) {
      if (!use || typeof use.path !== 'string') continue;
      const time = Array.isArray(use.time) && use.time.length === 2 && use.time.every(Number.isFinite) ? /** @type {[number, number]} */ ([use.time[0], use.time[1]]) : null;
      out.push({ path: use.path, time });
    }
  }
  return out;
}

/**
 * Tell the plugins on, each its server code's export `name` called with `args` when it is a function; one that fails
 * is said in the log, and the rest are told still. What they answered, of those that did.
 * @param {string} name @param {unknown[]} args @param {string} [home] @returns {Promise<any[]>}
 */
export async function tellPlugins(name, args, home) {
  const answers = [];
  for (const { id, value } of await fromPlugins(name, home)) {
    if (typeof value !== 'function') continue;
    const answer = await Promise.resolve().then(() => value(...args)).catch((e) => console.warn(`plugin ${id}: ${name} failed (${e?.message ?? e})`));
    if (answer != null) answers.push(answer);
  }
  return answers;
}

/**
 * The note for an agent's next message in the project at `root` (the plugins' `notes.for`): the first one a plugin
 * on has, or null.
 * @param {string} root @param {string} agent @param {string} [home] @returns {Promise<unknown>}
 */
export async function noteFor(root, agent, home) {
  for (const { value } of await fromPlugins('notes', home)) {
    const note = typeof value?.for === 'function' ? value.for(root, agent) : null;
    if (note) return note;
  }
  /* then a running program's, of a plugin someone made (program-hooks.mjs) */
  return noteFromPrograms(root, agent).catch(() => null);
}

/** A note told its agent (`id`, as noteFor gave it): whether a plugin on knew it. @param {string} id @param {string} [home] */
export async function noteSaid(id, home) {
  for (const { value } of await fromPlugins('notes', home)) if (typeof value?.said === 'function' && value.said(id)) return true;
  return noteSaidByPrograms(id).catch(() => false);
}

/**
 * What a plugin on runs that must not be cut off (its server code's `busy`), in the project with id `id` or in any: the
 * first one said, or null.
 * @param {string} [id] @param {string} [home] @returns {Promise<{ error: string, code: string } | null>}
 */
export async function busyInPlugins(id, home) {
  for (const { value } of await fromPlugins('busy', home)) {
    if (typeof value !== 'function') continue;
    const said = await Promise.resolve().then(() => value(id)).catch(() => null);
    if (said && typeof said.error === 'string') return { error: said.error, code: String(said.code ?? 'busy') };
  }
  return null;
}

/**
 * A file of the project at `root` moved from `from` to `to` (paths in it; a folder: what is in it too): each plugin on
 * points what its documents use of it at where it is now (its server code's `repoint`). How many uses moved, in all.
 * `by: 'studio'`: Studio found the file there by itself (media-reconnect.mjs), no one moved it in Studio.
 * @param {string} root @param {string} from @param {string} to @param {string} [home] @param {{ by?: 'studio' }} [o]
 * @returns {Promise<number>}
 */
export async function repointInPlugins(root, from, to, home, o = {}) {
  let moved = 0;
  for (const { id, value } of await fromPlugins('repoint', home)) {
    if (typeof value !== 'function') continue;
    moved += Number(await Promise.resolve().then(() => value(root, from, to, o)).catch((e) => { console.warn(`plugin ${id}: repoint failed (${e?.message ?? e})`); return 0; })) || 0;
  }
  return moved;
}

/**
 * Studio wrote files of the project at `root` for the person: told at once (before the write is seen) to every plugin
 * whose server code has loaded (its `written`), as the hooks' list says. One that fails is said in the log.
 * @param {string} root @param {Record<string, string | Buffer | null>} before @param {Record<string, string | Buffer | null>} after
 * @param {{ undo?: boolean }} [o]
 */
export function wroteForPerson(root, before, after, o = {}) {
  for (const [file, module] of ready) {
    const written = module.written;
    if (typeof written !== 'function') continue;
    try { written(root, before, after, o); } catch (e) { console.warn(`${file}: written failed (${/** @type {Error} */ (e)?.message ?? e})`); }
  }
}

/**
 * Tell every plugin whose server code was read that Studio stops (its `close`), whether it is on or not now: what it
 * started may still run.
 */
export async function closePlugins() {
  for (const [file, loading] of read) {
    const close = (await loading)?.close;
    if (typeof close === 'function') await Promise.resolve().then(() => close()).catch((e) => console.warn(`${file}: close failed (${e?.message ?? e})`));
  }
}

/**
 * What the plugins on noted of the files they had made at `root` (their server code's `made`), each plugin's as it
 * says it; one that fails says nothing.
 * @param {string} root @param {string} [home] @returns {Promise<PluginMade[]>}
 */
export async function madeByPlugins(root, home) {
  const out = /** @type {PluginMade[]} */ ([]);
  for (const p of pluginStates(home)) {
    if (!p.on || p.program) continue;
    const made = (await serverOf(join(pluginsDir(), p.id)))?.made;
    if (typeof made !== 'function') continue;
    const list = await Promise.resolve().then(() => made(root)).catch(() => []);
    if (Array.isArray(list)) out.push(...list);
  }
  /* and those of the plugins in the plugin host (program-hooks.mjs) */
  out.push(...await madeByPrograms(root).catch(() => []));
  return out;
}
