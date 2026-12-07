// @ts-check
/**
 * The kernel's questions the plugins in the plugin host answer (internal/plugin-spec.md §17.3, §17.6), as the
 * libraries' server code answers them in Studio (plugin-hooks.mjs): what a plugin can do does not depend on who made
 * it. Its manifest's `hooks` says which it answers (src/skills.mjs hooksOf), and the kernel asks its server.mjs in the
 * host (plugin-host.mjs, `POST /h/<name>`, its exports as plugin-host-main.mjs reads them), JSON both ways:
 *
 *   merge       { path, base, ours, theirs } → { text, clash } | null   a file of its `merge` patterns (one it may
 *               write) merged three ways as an agent's turn is undone: `base` the file as the turn left it, `ours` as
 *               it is now, `theirs` as the turn found it; the text is now's with the turn's changes taken out, and
 *               `clash` says something changed since stood over what the turn found (history-turns.mjs mergeFile)
 *   summary     { paths, files: { <path>: { before, after } } } → object | null   what changed of its `summary`
 *               patterns' files, in its terms, merged into the version's summary; `changed: true` in it says that is
 *               worth a version of its own
 *   made        {} → [{ path, make, at, prompt?, via?, model? }]   the files it made and how (media-made.mjs); asked
 *               only of a project holding a file its `made` patterns name, where it keeps that record (as VS Code starts
 *               an extension for a folder that contains its files): a project it never worked in never starts the host
 *   notes       { agent } → { line, id } | null   what the person did by hand in it since that agent last wrote, told
 *               to the agent with its next message; notes-said { id } → { said }: the note was told
 *
 * OpenFilm's own plugins in the host (the canvas) answer so too, from their manifests' `hooks`, as the app's own: on,
 * they run and merge the files they open.
 *
 * Asked only of a plugin on, that the person lets run here (pluginRuns) and, to merge, change the project's files
 * (pluginWrites); `notes` only of one the host has loaded already (one never asked had nothing done in it). One that is
 * not let, does not load or does not answer in time is as if it said nothing: the kernel does as it does without (the
 * lines merged, no summary of its own).
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { listSkills, keeps, pluginRuns, pluginWrites, revocationOf, skillsOff } from '../../src/skills.mjs';
import { pluginStates, pluginsDir } from '../../src/plugins.mjs';
import { namesPath } from '../../src/project-folder.mjs';

/** How long a hook waits for the plugin's answer, by hook (the host not running yet starts first). */
const WAIT_MS = { merge: 30_000, summary: 15_000, made: 15_000, notes: 5_000, 'notes-said': 5_000 };
/** The most of the project's files sent to one summary, in all (a file past it is named without its text). */
const SUMMARY_BYTES = 8 << 20;
/** How long a project's list of answering plugins is kept, as one version's save asks several times. */
const LISTED_MS = 2_000;

/**
 * @typedef {import('./plugin-host.mjs').HostedPlugin} HostedPlugin
 * @typedef {{ id: string, path: string }} Project
 * @typedef {{
 *   fetch: (plugin: HostedPlugin, project: Project | null, path: string, init?: RequestInit) => Promise<Response>,
 *   projectOf: (root: string) => Promise<Project | null>,
 *   running: (uid: string, projectId: string) => boolean,
 * }} Host   Studio's side: its plugin host (plugin-host.mjs startPluginHost) and its projects
 * @typedef {HostedPlugin & { hooks: import('../../src/plugins.mjs').PluginHooks }} Answering
 */

/** @type {Host | null} */
let host = null;

/** Studio's plugin host and projects, for the hooks of the plugins in it (server.mjs); null outside Studio: none asked. @param {Host | null} given */
export function useProgramHooks(given) {
  host = given;
  listed.clear();
}

/** @type {Map<string, { at: number, project: Project | null, plugins: Answering[] }>} */
const listed = new Map();

/** How many entries of a project's folders are read at most to find a pattern's file. */
const LOOKED_MOST = 2000;

/**
 * Whether the project at `root` holds a file one of `patterns` names: a pattern without a wildcard is looked for as it
 * is, one with one in the folder before its first wildcard and under it, LOOKED_MOST entries at most.
 * @param {string} root @param {readonly string[]} patterns
 */
export function holds(root, patterns) {
  let looked = 0;
  /** @param {string} pattern @param {string} folder a folder of the project, `''` its own */
  const under = (pattern, folder) => {
    /** @type {import('node:fs').Dirent[]} */
    let entries = [];
    try { entries = readdirSync(join(root, folder), { withFileTypes: true }); } catch { return false; }
    for (const e of entries) {
      if ((looked += 1) > LOOKED_MOST) return false;
      const path = folder ? `${folder}/${e.name}` : e.name;
      if (e.isFile() && namesPath(pattern, path)) return true;
      if (e.isDirectory() && under(pattern, path)) return true;
    }
    return false;
  };
  return patterns.some((pattern) => {
    if (!/[*?]/.test(pattern)) return existsSync(join(root, pattern));
    const fixed = pattern.slice(0, pattern.search(/[*?]/));
    return under(pattern, fixed.includes('/') ? fixed.slice(0, fixed.lastIndexOf('/')) : '');
  });
}

/** The project at `root` and the plugins in the host there that are on, let run and answer a hook. @param {string} root */
async function answeringIn(root) {
  const had = listed.get(root);
  if (had && Date.now() - had.at < LISTED_MS) return had;
  const project = host ? await host.projectOf(root) : null;
  const off = new Set(skillsOff());
  /** @type {Answering[]} */
  const plugins = !project ? [] : [
    /* OpenFilm's own first, as their server code's hooks come first (plugin-hooks.mjs) */
    ...pluginStates().filter((p) => p.on && p.program && p.hooks).map((p) => ({ uid: `openfilm/${p.id}`, source: 'shipped',
      folder: join(pluginsDir(), p.id), hooks: /** @type {import('../../src/plugins.mjs').PluginHooks} */ (p.hooks) })),
    ...listSkills({ project: root }).filter((k) => k.program && k.hooks && !keeps(off, k) && !revocationOf(k) && pluginRuns(k, project))
      .map((k) => ({ uid: k.uid, source: k.source, folder: k.folder, hooks: /** @type {import('../../src/plugins.mjs').PluginHooks} */ (k.hooks) })),
  ];
  const now = { at: Date.now(), project, plugins };
  /* kept a while only once Studio runs the host: asked before, none answer yet */
  if (host) listed.set(root, now);
  return now;
}

/**
 * Ask a plugin one hook for a project: its answer, or null when it is not let, does not load or answer.
 * @param {Answering} plugin @param {Project} project @param {keyof typeof WAIT_MS} name @param {unknown} body
 */
async function ask(plugin, project, name, body) {
  if (!host) return null;
  try {
    const answer = await host.fetch({ uid: plugin.uid, source: plugin.source, folder: plugin.folder }, project, `h/${name}`, {
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body ?? {}), signal: AbortSignal.timeout(WAIT_MS[name]),
    });
    if (!answer.ok) { await answer.body?.cancel(); return null; }
    return await answer.json();
  } catch (e) {
    console.warn(`plugin ${plugin.uid}: it did not answer ${name} (${e instanceof Error ? e.message : String(e)})`);
    return null;
  }
}

/**
 * The history hooks the plugins in the host answer for the project at `root` (plugin-hooks.mjs
 * historyHooks): their `merge`, for files they may write there, and their `summary`, each with the plugin's uid.
 * @param {string} root @returns {Promise<(import('./plugin-hooks.mjs').HistoryHooks & { id: string })[]>}
 */
export async function programHistoryHooks(root) {
  const { project, plugins } = await answeringIn(root);
  if (!project) return [];
  return plugins.flatMap((plugin) => {
    /** @type {import('./plugin-hooks.mjs').HistoryHooks & { id: string }} */
    const hooks = { id: plugin.uid };
    const { merge, summary } = plugin.hooks;
    if (merge?.length && (plugin.source === 'shipped' || pluginWrites(plugin, project))) {
      /** @type {Record<string, (base: string, ours: string, theirs: string, path?: string) => Promise<{ text: string, clash: boolean } | null>>} */
      const drivers = {};
      for (const pattern of merge) {
        drivers[pattern] = async (base, ours, theirs, path = pattern) => {
          const said = /** @type {any} */ (await ask(plugin, project, 'merge', { path, base, ours, theirs }));
          return said && typeof said.text === 'string' ? { text: said.text, clash: said.clash === true } : null;
        };
      }
      hooks.merge = /** @type {any} */ (drivers);
    }
    if (summary?.length) {
      hooks.summary = async ({ before, after, paths }) => {
        const mine = paths.filter((path) => summary.some((pattern) => namesPath(pattern, path)));
        if (!mine.length) return null;
        /** @type {Record<string, { before: string | null, after: string | null }>} */
        const files = {};
        let sent = 0;
        for (const path of mine) {
          const was = await before(path), is = await after(path);
          sent += (was?.length ?? 0) + (is?.length ?? 0);
          if (sent > SUMMARY_BYTES) break;
          files[path] = { before: was, after: is };
        }
        const said = await ask(plugin, project, 'summary', { paths: mine, files });
        return said && typeof said === 'object' && !Array.isArray(said) ? /** @type {Record<string, unknown>} */ (said) : null;
      };
    }
    return hooks.merge || hooks.summary ? [hooks] : [];
  });
}

/**
 * What the plugins in the host say they made at `root` (plugin-hooks.mjs madeByPlugins), each well
 * formed one, a path in the project.
 * @param {string} root @returns {Promise<import('./plugin-hooks.mjs').PluginMade[]>}
 */
export async function madeByPrograms(root) {
  const { project, plugins } = await answeringIn(root);
  if (!project) return [];
  const out = /** @type {import('./plugin-hooks.mjs').PluginMade[]} */ ([]);
  for (const plugin of plugins.filter((p) => p.hooks.made && holds(root, p.hooks.made))) {
    const said = await ask(plugin, project, 'made', {});
    for (const one of Array.isArray(said) ? said : []) {
      if (!one || typeof one.path !== 'string' || typeof one.make !== 'string' || !Number.isFinite(one.at)) continue;
      if (one.path.startsWith('/') || one.path.split('/').includes('..')) continue;
      out.push({ path: one.path, make: one.make, at: one.at,
        ...(typeof one.prompt === 'string' ? { prompt: one.prompt } : {}), ...(typeof one.via === 'string' ? { via: one.via } : {}),
        ...(typeof one.model === 'string' ? { model: one.model } : {}) });
    }
  }
  return out;
}

/** @type {Map<string, { uid: string, root: string, id: string }>} a note's id as told (uid and its own id) → whose */
const notes = new Map();

/**
 * The note for an agent's next message at `root` from the plugins the host has loaded (plugin-hooks.mjs
 * noteFor): the first one said, its id the plugin's uid and its own, or null.
 * @param {string} root @param {string} agent @returns {Promise<{ line: string, id: string } | null>}
 */
export async function noteFromPrograms(root, agent) {
  const { project, plugins } = await answeringIn(root);
  if (!project || !host) return null;
  for (const plugin of plugins.filter((p) => p.hooks.notes)) {
    if (!host.running(plugin.uid, project.id)) continue;
    const said = /** @type {any} */ (await ask(plugin, project, 'notes', { agent }));
    if (!said || typeof said.line !== 'string' || !said.line || typeof said.id !== 'string') continue;
    const id = `${plugin.uid}#${said.id}`;
    notes.set(id, { uid: plugin.uid, root, id: said.id });
    if (notes.size > 200) notes.delete(/** @type {string} */ (notes.keys().next().value));
    return { line: said.line, id };
  }
  return null;
}

/** A note told its agent (`id`, as noteFromPrograms gave it): its plugin is told; whether it knew it. @param {string} id */
export async function noteSaidByPrograms(id) {
  const whose = notes.get(id);
  if (!whose) return false;
  notes.delete(id);
  const { project, plugins } = await answeringIn(whose.root);
  const plugin = plugins.find((p) => p.uid === whose.uid);
  if (!project || !plugin) return false;
  const said = /** @type {any} */ (await ask(plugin, project, 'notes-said', { id: whose.id }));
  return said?.said === true;
}
