// @ts-check
/**
 * Plugins: what OpenFilm can do, each a folder in `plugins/` of this package, listed in Studio's Community window (as workbenches, or as skills when they have none).
 * What every project stands on is no plugin and has no switch: the conversation, the project's folder and the system
 * prompt. No skill is: the skills an agent is given are those the plugins on bring and require (src/skills.mjs
 * ownSkills), so with only the canvas on it is not told how a film is written.
 *
 * A plugin's folder is an Agent Plugin (src/plugin-manifest.mjs): its `plugin.json`, with what OpenFilm reads of it
 * under `extensions["dev.openfilm"]`, the fields a skill's openfilm.json has: how people see it (`title` and `summary`
 * by language, an `icon`, its `order` in the list), what an agent reads of it while it is off (`about`, a few English
 * words), and what it brings: a `workbench` (a whole surface of its own in Studio, named: the edit, the canvas, and any
 * other, which Studio shows in their place when picked; Motion, a view of the edit's timeline), a `tab` (a tab of the
 * library drawer, after its own, showing the element its package.json's `browser` brings: `{ "icon": …, "title": {…} }`,
 * each optional, the plugin's own when left out), `opens` (the files of a project its workbench shows, as patterns:
 * a link to one opens it there) and `requires` (the skills it builds on, by name, as a package names its dependencies:
 * `film`, how a film is written; `media`). Its skills are its folder's `skills/<name>/SKILL.md` (the Agent Skills
 * layout: pluginSkillDir; none when it adds no way of writing, only a way of seeing). Its commands are its
 * package.json's `bin` (src/plugin-commands.mjs), so a plugin is one package: its folder holds all of it.
 *
 *   `library` a library: what other plugins build on (the film's format, its player and engine), with no switch, no
 *             workbench and no place in the person's list; it is on while a plugin on requires it (`requires` names
 *             it as it names a skill), and its skills go to agents then
 *   `start`, `view`, `kept`, `web`   where Studio's page has its workbench (placingOf): the one a project opens on, a
 *             view of another's, one kept in a box of its own, one Studio in a browser offers too
 *   `on`      whether it is on until the person says (the edit and the canvas are, Motion is not)
 *   `details` a few lines on what it is for, by language, on its page
 *   `category`, `difficulty`, `ease`, `audience`, `cost`   how it is listed and rated for people (profileOf)
 *   `beta`    still being made good
 *   `soon`    listed so the whole of OpenFilm is in sight, but not made yet: never on, with no switch, and no agent is
 *             told of it
 *
 * A connector is a plugin that links the agent to an outside service: its folder's `mcp.json` (Agent Plugins':
 * `{ "$schema": …, "mcpServers": { "<name>": { "type": "streamable-http", "url": "https://…" } } }`, or a program run
 * on this computer, `{ "type": "stdio", "command", "args", "env" }`) names its MCP servers (connectorServers). The
 * person signs in to a remote one once in the desktop app, and every agent's session has it as a command, `openfilm
 * <connector> <tool>`, through the app's door (src/connector-cli.mjs), never as tools; a program is an app's own on this
 * computer (Blender's), connected there once too and run by the app while agents use it (`local`,
 * src/local-connector.mjs). An editor is one with a `workbench`.
 *
 * A plugin is one thing OpenFilm can do, in its two halves: what an agent knows of it (its skills) and where the
 * person sees and adjusts it (its workbench, its part of the library), under one switch. No plugin is on for good, as
 * no skill of an agent's is. Turned off, a plugin's workbench is not shown and its skills are offered to no agent, so
 * a person who only cuts films has nothing else in the way, and an agent reads nothing it has no use for. It never changes what a film is:
 * one made with a plugin plays and renders the same with the plugin off.
 *
 * The choice is kept in the shared prefs.json (`plugins`: id → on), so the desktop app, Studio in a browser and the
 * CLI agree; only what the person chose is kept, so a plugin's default can change in a later version. Every plugin
 * can be off at once: no workbench is shown then, and the agent is a plain one in a folder with the person, given no
 * skill of OpenFilm's own. A plugin that is off is never named to an agent: what the person turned off, or has not got,
 * is not the agent's to use, and naming every plugin there is would grow without end.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pluginsDir } from './plugins-dir.mjs';
import { setSharedPref, setSharedPrefs, sharedPref } from './locations.mjs';
import { readBlocks } from './plugin-blocks.mjs';
import { readManifest, readMcpServers } from './plugin-manifest.mjs';
import { NAME, namesOf, UID } from './plugin-rules.mjs';
import { actionsOf } from './actions.mjs';
import { serviceOf } from './service-manifest.mjs';
import { localOf } from './local-connector.mjs';
import { signInOf, userConfigOf } from './user-config.mjs';

export { readMcpServers };

/* the plugins that come with OpenFilm, each a folder (plugins-dir.mjs) */
export { pluginsDir };

/** Where one of a plugin's skills is: `skills/<name>/` in its folder. @param {string} id @param {string} skill its name @param {string} [dir] */
export const pluginSkillDir = (id, skill, dir = pluginsDir()) => join(dir, id, 'skills', skill);

/** A workbench's name: its plugin's (`cut`, `canvas`), as a plugin's manifest says it; a name as every name is (src/plugin-rules.mjs). */
const WORKBENCH = NAME;

/**
 * @typedef {{ start?: true, view?: string, kept?: true, web?: true, fixedLayout?: true, history?: true, home?: true }} Placing
 *   where Studio's page has a workbench, as its manifest says (each optional; without any, it is laid out among the
 *   page's panels in its blocks once it is first shown, or takes the panes' place whole without blocks): `start`, a
 *   project opens on it when none was chosen there (the first on that says so, in the person's order; else the first
 *   on), and its element is put in the page with the page, not when first shown; `view`, the workbench it is a view
 *   of: drawn by that one's element (one element for both, in the page as that one's is), in an arrangement of its own,
 *   and shown as that one to the rest of the page (`shown`, a link to a file both show); `kept`, its element is put in a
 *   box of its own over the panes once the project has opened and the page is idle, and kept there hidden while
 *   another workbench is shown, so showing it never loads it again and the panes stay laid out under it (its
 *   arrangement places the box); `web`, Studio in a browser offers it too (without it, only the desktop app does);
 *   `fixedLayout`, its panels stay where it declares them, never rearranged by hand (its layout menu offers them as
 *   declared, the vertical films' shapes and the saved layouts; the canvas says so, Cut no longer does); `history`, the top bar has the
 *   project's Version history while it is shown (the editor whose work the versions keep); `home`, the app's home offers
 *   a project started on it, beside starting with words (the canvas)
 */

/**
 * The workbenches a plugin adds to (its manifest's `extends`, their names), through the plug-in points each opens to
 * others (Cut's: a tab of its inspector, rows under the clip in hand, a view of it; plugins/cut/src/extend). While the
 * plugin is on and one of them is in the page, Studio loads the plugin's page module (its package.json's `browser`),
 * which adds what it brings as it loads.
 * @param {Record<string, any> | null | undefined} raw @returns {string[]}
 */
export const extendsOf = (raw) => (Array.isArray(raw?.extends) ? [...new Set(raw.extends.filter((/** @type {unknown} */ w) => typeof w === 'string' && WORKBENCH.test(w)))].slice(0, 8) : []);

/**
 * Where Studio's page has a workbench (Placing), from a manifest's fields; anything else left out.
 * @param {Record<string, any> | null | undefined} raw @returns {Placing}
 */
export function placingOf(raw) {
  /** @type {Placing} */
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  if (raw.start === true) out.start = true;
  if (typeof raw.view === 'string' && WORKBENCH.test(raw.view) && raw.view !== raw.workbench) out.view = raw.view;
  if (raw.kept === true) out.kept = true;
  if (raw.web === true) out.web = true;
  if (raw.fixedLayout === true) out.fixedLayout = true;
  if (raw.history === true) out.history = true;
  if (raw.home === true) out.home = true;
  return out;
}

/**
 * @typedef {{
 *   id: string, title: Record<string, string>, summary: Record<string, string>, details?: Record<string, string>, needs?: Record<string, string>, examples?: Record<string, Example[]>, showcase?: Showcase, profile?: Profile, icon?: string, about: string,
 *   workbench?: string, chat?: true, blocks?: string | (import('./plugin-blocks.mjs').BlockDecl | string)[], tab?: PluginTab, opens?: readonly string[], skills: readonly string[], requires: readonly string[], on: boolean, beta?: true, soon?: true,
 *   mcpServers?: Record<string, McpServer>, commandLine?: string, version?: string, license?: string, repository?: string, library?: true, extends?: string[], actions?: import('./actions.mjs').Action[],
 *   shortcuts?: Shortcuts, formerly?: string[], service?: import('./service-manifest.mjs').ServiceDecl, program?: string, hooks?: PluginHooks,
 *   local?: import('./local-connector.mjs').LocalDecl, userConfig?: Record<string, import('./user-config.mjs').Ask>, signIn?: false | import('./user-config.mjs').SignIn,
 * } & Placing} Plugin
 * @typedef {{ merge?: string[], summary?: string[], made?: string[], notes?: true }} PluginHooks   the kernel's questions a
 *   plugin's server code answers (hooksOf)
 * @typedef {import('./plugin-manifest.mjs').McpServer} McpServer
 *   `id`: its folder's name; `needs`: what it needs beyond OpenFilm (by language), as a skill says it;
 *   `commandLine`: a connector with no server the app can sign in to works through the company's own command line on this
 *   computer, which its skill teaches; this is that program's name (read for OpenFilm's own only);
 *   `workbench`: the way of working it shows; `chat`: that one is what the app's Chat shows of
 *   a project, whether Studio offers it among its editors or not: its switch is Studio's alone (read for
 *   OpenFilm's own only); `blocks`: the blocks its workbench is laid out in
 *   (src/plugin-blocks.mjs); `tab`: the library's tab it shows; `opens`: the files its workbench shows, as patterns of
 *   paths in a project; `skills`: its own skills (by name), each a folder of its `skills/`; `requires`: the skills it
 *   builds on (by name); `on`: whether it is on until the person says; `formerly`: the ids it had before (its manifest's
 *   `formerly`), read as its own where one was kept (the person's order of the workbenches, a shared film's parts); the
 *   uid of one from the Community (`owner/name`) too: OpenFilm's own took its place (`tookPlaceOf`)
 * @typedef {string | { say: string, does?: string }} Example
 *   what a person could say to use it, and what the agent then does (its page shows them as a conversation)
 * @typedef {{ highlights?: Record<string, { icon: string, title: string, text: string }[]>, keys?: (string | { keys: string[], label: Record<string, string> })[], video?: { src: string, poster?: string }, pictures?: string[] }} Showcase
 *   its page's highlights by language (a mark's name, a few words, a line), and the keys it is used with: a keymap
 *   action's id (its keys as the person set them), or keys of its own with what they do by language
 * @typedef {{ title?: Record<string, string>, icon?: string }} PluginTab
 *   a tab of the library drawer: its name by language and its mark's name, the plugin's own where left out
 */

/** What a plugin or a skill is for, as Studio orders them: each is one of these. */
export const CATEGORIES = Object.freeze(['material', 'edit', 'picture', 'sound', 'recipe', 'tool']);

/**
 * @typedef {{
 *   category?: 'material' | 'edit' | 'picture' | 'sound' | 'recipe' | 'tool',
 *   difficulty?: number, ease?: number, audience?: Record<string, string>, cost?: 'free' | 'generation',
 * }} Profile
 *   how people are told what a plugin or a skill is before they turn it on (its openfilm.json, each optional):
 *   `category` what it helps make (material: shots, pictures, sets; edit: cutting and reviewing; picture: color,
 *   motion, compositing; sound; recipe: a whole way of making a kind of film; tool: anything else), `difficulty` how
 *   hard it is to start with (1 anyone at once … 5 a professional's), `ease` how little work a result takes once
 *   started, much of it being the agent's (1 all by hand … 5 a sentence), `audience` who it is for (by language),
 *   `cost` whether using it costs money (`generation`: it makes media with a paid service) or not
 */

/**
 * A profile from an openfilm.json's fields (anything missing or wrong left out; none at all: undefined).
 * @param {Record<string, unknown> | null | undefined} raw @param {(v: unknown) => Record<string, string>} words
 * @returns {Profile | undefined}
 */
export function profileOf(raw, words) {
  if (!raw || typeof raw !== 'object') return undefined;
  /** @type {Profile} */
  const out = {};
  if (typeof raw.category === 'string' && CATEGORIES.includes(raw.category)) out.category = /** @type {Profile['category']} */ (raw.category);
  const rating = (/** @type {unknown} */ v) => (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 5 ? v : undefined);
  const difficulty = rating(raw.difficulty), ease = rating(raw.ease);
  if (difficulty) out.difficulty = difficulty;
  if (ease) out.ease = ease;
  const audience = words(raw.audience);
  if (Object.keys(audience).length) out.audience = audience;
  if (raw.cost === 'free' || raw.cost === 'generation') out.cost = raw.cost;
  return Object.keys(out).length ? out : undefined;
}

/** One of `examples`: words to say, or `{ say, does }`; anything else is none. @param {unknown} w @returns {Example | null} */
function exampleOf(w) {
  if (typeof w === 'string') return w.trim() ? w.trim().slice(0, 200) : null;
  if (!w || typeof w !== 'object') return null;
  const { say, does } = /** @type {{ say?: unknown, does?: unknown }} */ (w);
  if (typeof say !== 'string' || !say.trim()) return null;
  return typeof does === 'string' && does.trim() ? { say: say.trim().slice(0, 200), does: does.trim().slice(0, 200) } : say.trim().slice(0, 200);
}

/**
 * What a person could say to use a plugin or a skill (`examples`), a few in each language: the page offers each to put
 * in the chat. Anything not so is left out; none at all: undefined. @param {unknown} raw @returns {Record<string, Example[]> | undefined}
 */
export function examplesOf(raw) {
  if (!raw || typeof raw !== 'object') return undefined;
  const examples = Object.fromEntries(Object.entries(raw)
    .filter(([lang, list]) => /^[a-z]{2}(-[A-Za-z]{2,4})?$/.test(lang) && Array.isArray(list))
    .map(([lang, list]) => [lang, /** @type {unknown[]} */ (list).map(exampleOf).filter((/** @type {Example | null} */ e) => e != null).slice(0, 4)])
    .filter(([, list]) => list.length));
  return Object.keys(examples).length ? /** @type {Record<string, Example[]>} */ (examples) : undefined;
}

/**
 * A plugin's or a skill's page's highlights, keys and video (`showcase`): up to four highlights in each language, each a
 * mark's name, a title and a line; up to twelve keys; a recording of it at work (`video`: `src`, a poster, files in its
 * folder); up to six pictures of it at work (`pictures`, files in its folder: the store shows the first large).
 * Anything not so is left out. @param {unknown} raw @returns {Showcase | undefined}
 */
export function showcaseOf(raw) {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = /** @type {{ highlights?: unknown, keys?: unknown, video?: unknown, pictures?: unknown }} */ (raw);
  /* as long as the standard lets them be (openfilm.schema.json: a title a line, a text 300), never cut shorter here */
  const text = (/** @type {unknown} */ v, max = 300) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
  /** @type {Showcase} */
  const out = {};
  if (r.highlights && typeof r.highlights === 'object') {
    const highlights = Object.fromEntries(Object.entries(r.highlights)
      .filter(([lang, list]) => /^[a-z]{2}(-[A-Za-z]{2,4})?$/.test(lang) && Array.isArray(list))
      .map(([lang, list]) => [lang, /** @type {unknown[]} */ (list).flatMap((h) => {
        const o = /** @type {{ icon?: unknown, title?: unknown, text?: unknown }} */ (h ?? {});
        const icon = typeof o.icon === 'string' && ICON.test(o.icon) ? o.icon : null, title = text(o.title, 200), line = text(o.text);
        return icon && title && line ? [{ icon, title, text: line }] : [];
      }).slice(0, 4)])
      .filter(([, list]) => list.length));
    if (Object.keys(highlights).length) out.highlights = highlights;
  }
  /* a short recording of the editor at work, and its first picture: files in the plugin's own folder */
  if (r.video && typeof r.video === 'object') {
    const v = /** @type {{ src?: unknown, poster?: unknown }} */ (r.video);
    const file = (/** @type {unknown} */ n, /** @type {RegExp} */ ext) => (typeof n === 'string' && /^[\w-]+(\.[\w-]+)*$/.test(n) && ext.test(n) ? n : null);
    const src = file(v.src, /\.(mp4|webm)$/i), poster = file(v.poster, /\.(jpe?g|png|webp)$/i);
    if (src) out.video = { src, ...(poster ? { poster } : {}) };
  }
  /* pictures of it at work (its interface, what it made): files in its own folder too */
  if (Array.isArray(r.pictures)) {
    const pictures = r.pictures.filter((/** @type {unknown} */ n) => typeof n === 'string' && /^[\w-]+(\.[\w-]+)*$/.test(n) && /\.(jpe?g|png|webp)$/i.test(n)).slice(0, 6);
    if (pictures.length) out.pictures = /** @type {string[]} */ (pictures);
  }
  if (Array.isArray(r.keys)) {
    const keys = r.keys.flatMap((/** @type {unknown} */ k) => /** @type {(string | { keys: string[], label: Record<string, string> })[]} */ ((() => {
      if (typeof k === 'string') return /^[a-z][a-z0-9-]{0,40}$/.test(k) ? [k] : [];
      const o = /** @type {{ keys?: unknown, label?: unknown }} */ (k ?? {});
      const caps = Array.isArray(o.keys) ? o.keys.filter((c) => typeof c === 'string' && c.trim() && c.length <= 12).slice(0, 4) : [];
      const label = o.label && typeof o.label === 'object' ? Object.fromEntries(Object.entries(o.label).filter(([l, w]) => /^[a-z]{2}(-[A-Za-z]{2,4})?$/.test(l) && typeof w === 'string' && w.trim()).map(([l, w]) => [l, String(w).trim().slice(0, 60)])) : {};
      return caps.length && Object.keys(label).length ? [{ keys: caps, label }] : [];
    })())).slice(0, 12);
    if (keys.length) out.keys = keys;
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * @typedef {readonly string[] | { mac: readonly string[], other: readonly string[] }} Binding
 * @typedef {{
 *   tabs?: { id: string, order: number, title: Record<string, string> }[],
 *   actions?: { id: string, tab: string, keys: string[], premiere?: Binding, fcp?: Binding, formerly?: string[][], title: Record<string, string> }[],
 *   fixed?: { id: string, tab?: string, keys?: string[], held?: [string, string][], title: Record<string, string> }[],
 * }} Shortcuts
 *   a plugin's keyboard shortcuts (`shortcuts`): tabs of Settings › Keyboard shortcuts, each listed by its order (the
 *   editor's: player 20, basic 30, other 40); actions, each in a tab, with its keys in OpenFilm's scheme and in
 *   Premiere Pro's and Final Cut Pro X's where those apps have it (one list, or one for a Mac and one for the rest),
 *   and the keys it had in OpenFilm's scheme before (`formerly`, up to 4 lists: a custom scheme copied then and still
 *   holding one follows OpenFilm's keys now); keys that are always the same (`keys`, or `held`: one action's key held,
 *   then another's). Each named by language.
 *   Studio's page reads them (studio/ui lib/keymap), so Settings lists them without loading the plugin's code.
 */

/**
 * A plugin's keyboard shortcuts, in shape: up to 8 tabs, 200 actions and 40 fixed keys, each with an id (`a-z`, digits,
 * `-`), its words by language, and keys as strings of up to 40 characters, 8 at most (the page checks each is a
 * combination). Anything not so is left out. @param {unknown} raw @returns {Shortcuts | undefined}
 */
export function shortcutsOf(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = /** @type {{ tabs?: unknown, actions?: unknown, fixed?: unknown }} */ (raw);
  const ID = /^[a-z][a-z0-9-]{0,39}$/;
  const list = (/** @type {unknown} */ v, /** @type {number} */ max) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object' && !Array.isArray(x)).slice(0, max) : []);
  const combos = (/** @type {unknown} */ v) => (Array.isArray(v) ? v.filter((c) => typeof c === 'string' && c.length > 0 && c.length <= 40).slice(0, 8) : null);
  const binding = (/** @type {unknown} */ v) => {
    const one = combos(v);
    if (one) return one;
    const b = /** @type {{ mac?: unknown, other?: unknown } | null} */ (v && typeof v === 'object' ? v : null);
    const mac = combos(b?.mac), other = combos(b?.other);
    return mac && other ? { mac, other } : undefined;
  };
  /** @type {Shortcuts} */
  const out = {};
  const tabs = list(r.tabs, 8).flatMap((/** @type {any} */ t) => (ID.test(t.id) && Number.isFinite(t.order) && Object.keys(byLanguage(t.title, 40)).length
    ? [{ id: t.id, order: t.order, title: byLanguage(t.title, 40) }] : []));
  if (tabs.length) out.tabs = tabs;
  const actions = list(r.actions, 200).flatMap((/** @type {any} */ a) => {
    const title = byLanguage(a.title, 80), keys = combos(a.keys) ?? [];
    if (!ID.test(a.id) || typeof a.tab !== 'string' || !ID.test(a.tab) || !Object.keys(title).length) return [];
    const premiere = binding(a.premiere), fcp = binding(a.fcp);
    const formerly = Array.isArray(a.formerly) ? a.formerly.flatMap((/** @type {unknown} */ v) => { const k = combos(v); return k?.length ? [k] : []; }).slice(0, 4) : [];
    return [{ id: a.id, tab: a.tab, keys, ...(premiere ? { premiere } : {}), ...(fcp ? { fcp } : {}), ...(formerly.length ? { formerly } : {}), title }];
  });
  if (actions.length) out.actions = actions;
  const fixed = list(r.fixed, 40).flatMap((/** @type {any} */ f) => {
    const title = byLanguage(f.title, 120), keys = combos(f.keys);
    const held = Array.isArray(f.held) ? f.held.filter((/** @type {unknown} */ pair) => Array.isArray(pair) && pair.length === 2 && pair.every((id) => typeof id === 'string' && ID.test(id))).slice(0, 4) : [];
    if (!ID.test(f.id) || !Object.keys(title).length || (!keys?.length && !held.length)) return [];
    return [{ id: f.id, ...(typeof f.tab === 'string' && ID.test(f.tab) ? { tab: f.tab } : {}), ...(keys?.length ? { keys } : {}), ...(held.length ? { held } : {}), title }];
  });
  if (fixed.length) out.fixed = fixed;
  return Object.keys(out).length ? out : undefined;
}

/** A mark's name, as `icon` gives one. */
const ICON = /^[a-z][a-z0-9-]{0,23}$/;
/* a program as it is typed to run it */
const PROGRAM = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/**
 * The library's tab a plugin's (or a skill's) openfilm.json asks for: `tab` true, or `{ icon, title }`, each optional;
 * anything else is none. @param {unknown} raw @param {(v: unknown) => Record<string, string>} words @returns {PluginTab | undefined}
 */
export function tabOf(raw, words) {
  if (raw === true) return {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const t = /** @type {{ title?: unknown, icon?: unknown }} */ (raw);
  const title = words(t.title);
  return { ...(Object.keys(title).length ? { title } : {}), ...(typeof t.icon === 'string' && ICON.test(t.icon) ? { icon: t.icon } : {}) };
}

/** The words of a field by language (`en`, `zh-CN`…), each up to `max` characters; anything else is none. */
const byLanguage = (/** @type {unknown} */ v, max = 300) => (v && typeof v === 'object'
  ? Object.fromEntries(Object.entries(v).filter(([k, w]) => /^[a-z]{2}(-[A-Za-z]{2,4})?$/.test(k) && typeof w === 'string' && w.trim()).map(([k, w]) => [k, String(w).trim().slice(0, max)])) : {});

/** Skills by name, as an openfilm.json lists them (`skills`, `requires`); anything else left out. @param {unknown} raw @returns {string[]} */
export const skillNames = (raw) => namesOf(raw);

/**
 * The files a workbench shows, as patterns of paths in a project (`film.html`, `.openfilm/canvas.json`, `**` + `/*.cube`):
 * up to 20, each a path in the project (no `..`, not from the disk's root). @param {unknown} raw @returns {string[]}
 */
export const opensOf = (raw) => (Array.isArray(raw) ? raw.filter((p) => typeof p === 'string' && p.length <= 200 && /^[^/\\]/.test(p) && !p.split('/').includes('..')).slice(0, 20) : []);

/**
 * A plugin's server code: its folder's `server.mjs`, which the plugin host runs (studio/server/plugin-host.mjs;
 * internal/plugin-spec.md §17.6), OpenFilm's own and anyone's alike: its routes, the kernel's questions it answers
 * (`hooks`), what it does on this computer. A library's (the film
 * library, the media library: the engine every editor builds on) runs in Studio's
 * process instead (plugin-servers.mjs), and only one OpenFilm comes with is a library. None: undefined.
 * @param {string} folder @returns {string | undefined}
 */
export function programIn(folder) {
  return existsSync(join(folder, 'server.mjs')) ? 'server.mjs' : undefined;
}

/**
 * The kernel's questions a plugin's server code answers in the plugin host (its manifest's `hooks`; internal/plugin-spec.md
 * §17.3, §17.6), as the libraries' answer them in Studio (studio/server/plugin-hooks.mjs): `merge` and `summary` name the
 * project's files, as patterns, whose three-way merge (an agent's turn undone) and whose changes said in its terms (a
 * version's summary) are its; `made` names the files it keeps its record of what it made in, also as patterns, and is
 * asked only of a project holding one; `notes` is `true`: what the person did by hand in it since an agent last wrote,
 * told to that agent. A file it merges is one it may write (`permissions.files`, `writes`;
 * an OpenFilm plugin's, the files its workbench `opens`):
 * a pattern that is not one of those is left out, as an unknown hook is. None: undefined.
 * @param {unknown} raw @param {readonly string[]} writes @returns {PluginHooks | undefined}
 */
export function hooksOf(raw, writes) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const given = /** @type {Record<string, unknown>} */ (raw);
  /** @type {PluginHooks} */
  const out = {};
  const merge = opensOf(given.merge).filter((p) => writes.includes(p));
  if (merge.length) out.merge = merge;
  const summary = opensOf(given.summary);
  if (summary.length) out.summary = summary;
  const made = opensOf(given.made);
  if (made.length) out.made = made;
  if (given.notes === true) out.notes = true;
  return Object.keys(out).length ? out : undefined;
}

/**
 * The plugin in one folder of `dir` (its plugin.json, src/plugin-manifest.mjs), or null when it has none, its name is
 * not its folder's, or OpenFilm's part of it has no title. @param {string} dir @param {string} id
 */
function readPlugin(dir, id) {
  const read = readManifest(join(dir, id));
  if (!read?.manifest || read.manifest.name !== id) return null;
  const { manifest } = read;
  const raw = /** @type {Record<string, any>} */ (manifest.openfilm);
  const title = byLanguage(raw?.title);
  if (!NAME.test(id) || !Object.keys(title).length) return null;
  const soon = raw.soon === true;
  /** @type {Plugin & { order: number }} */
  const plugin = {
    id, title, summary: byLanguage(raw.summary), about: typeof raw.about === 'string' ? raw.about.trim().slice(0, 200) : '',
    skills: manifest.skills, requires: skillNames(raw.requires),
    on: !soon && raw.on === true, order: Number.isFinite(raw.order) ? raw.order : 1000,
    ...(manifest.version ? { version: manifest.version } : {}), ...(manifest.license ? { license: manifest.license } : {}),
    ...(manifest.repository ? { repository: manifest.repository } : {}),
  };
  if (typeof raw.icon === 'string' && ICON.test(raw.icon)) plugin.icon = raw.icon;
  /* as long as its author needs: the page reads it whole */
  const details = byLanguage(raw.details, Infinity);
  if (Object.keys(details).length) plugin.details = details;
  const needs = byLanguage(raw.needs, 300);
  if (Object.keys(needs).length) plugin.needs = needs;
  /* what a person could say to use it, a few in each language: the page offers each to put in the chat */
  const examples = examplesOf(raw.examples);
  if (examples) plugin.examples = examples;
  const showcase = showcaseOf(raw.showcase);
  if (showcase) plugin.showcase = showcase;
  const shortcuts = soon ? undefined : shortcutsOf(raw.shortcuts);
  if (shortcuts) plugin.shortcuts = shortcuts;
  const profile = profileOf(raw, byLanguage);
  /* a service it brings (src/service-manifest.mjs): Studio's providers run OpenFilm's own from its folder, Settings ›
     Services shows it (not among the plugins) */
  if (raw.service !== undefined && !soon) {
    const read = serviceOf(raw.service);
    if ('service' in read) plugin.service = read.service;
  }
  if (profile) plugin.profile = profile;
  const formerly = Array.isArray(raw.formerly) ? [...new Set(raw.formerly.filter((/** @type {unknown} */ w) => typeof w === 'string' && (NAME.test(w) || UID.test(w)) && w !== id))].slice(0, 8) : [];
  if (formerly.length) plugin.formerly = formerly;
  if (typeof raw.workbench === 'string' && WORKBENCH.test(raw.workbench)) plugin.workbench = raw.workbench;
  const blocks = plugin.workbench && !soon ? readBlocks(raw.blocks) : undefined;
  if (blocks) plugin.blocks = blocks;
  const tab = soon ? undefined : tabOf(raw.tab, byLanguage);
  if (tab) plugin.tab = tab;
  const opens = plugin.workbench && !soon ? opensOf(raw.opens) : [];
  if (opens.length) plugin.opens = opens;
  if (plugin.workbench && !soon) Object.assign(plugin, placingOf(raw));
  if (plugin.workbench && !soon && raw.chat === true) plugin.chat = true;
  const extend = soon ? [] : extendsOf(raw);
  if (extend.length) plugin.extends = extend;
  const servers = soon ? null : readMcpServers(join(dir, id), { here: true });
  if (servers) plugin.mcpServers = servers;
  /* a connector through a company's own command line: its skill is all it brings */
  if (!soon && !servers && plugin.skills.length && typeof raw.commandLine === 'string' && PROGRAM.test(raw.commandLine)) plugin.commandLine = raw.commandLine;
  /* a connector on this computer: how Connect finds and readies its app (src/local-connector.mjs) */
  const local = servers && Object.values(servers).some((s) => s.type === 'stdio') ? localOf(raw.local, join(dir, id)) : undefined;
  if (local) plugin.local = local;
  /* what a remote one asks for in place of a sign-in (a key the service gives: src/user-config.mjs) */
  const userConfig = servers && Object.values(servers).some((s) => s.type === 'http') ? userConfigOf(raw.userConfig) : undefined;
  if (userConfig) plugin.userConfig = userConfig;
  /* a remote one signed in to otherwise than its server says: not at all (`false`, so its page says so before it is
     connected), for some of the permissions it offers (`scopes`), or by OpenFilm's client document (`document`) */
  const signIn = servers && !userConfig && Object.values(servers).some((s) => s.type === 'http') ? signInOf(raw.signIn) : undefined;
  if (signIn !== undefined) plugin.signIn = signIn;
  /* its server code, which the plugin host runs as anyone's (a library's runs in Studio: plugin-servers.mjs), and the
     kernel's questions it answers by it (`hooks`: what it merges, among the files it opens) */
  const program = soon || raw.library === true ? undefined : programIn(join(dir, id));
  if (program) {
    plugin.program = program;
    const hooks = hooksOf(raw.hooks, plugin.opens ?? []);
    if (hooks) plugin.hooks = hooks;
  }
  /* what it does for others (src/actions.mjs): run here, as OpenFilm's own */
  const actions = soon ? [] : actionsOf(raw.actions, id, join(dir, id), { own: true });
  if (actions.length) plugin.actions = actions;
  if (raw.beta === true) plugin.beta = true;
  if (soon) plugin.soon = true;
  /* a library: what others build on, with no workbench, tab or switch of its own */
  if (raw.library === true && !soon) {
    plugin.library = true;
    delete plugin.workbench; delete plugin.chat; delete plugin.blocks; delete plugin.tab; delete plugin.opens;
    delete plugin.start; delete plugin.view; delete plugin.kept; delete plugin.web; delete plugin.fixedLayout; delete plugin.history; delete plugin.home;
    plugin.on = false;
  }
  return plugin;
}

/** The plugins in a folder of them, in their order. @param {string} [dir] @returns {readonly Plugin[]} */
export function readPlugins(dir = pluginsDir()) {
  /** @type {string[]} */
  let names = [];
  try { names = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { /* no folder: none */ }
  return Object.freeze(names.map((id) => readPlugin(dir, id)).filter((p) => p != null)
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id)).map(({ order: _order, ...p }) => Object.freeze(p)));
}

/** OpenFilm's own plugins, in the order they are listed. */
export const PLUGINS = readPlugins();

const known = (/** @type {string} */ id) => PLUGINS.find((p) => p.id === id);
/** One the person turns on and off: it is made, and no library (on while a plugin needs it). */
const chosenBy = (/** @type {Plugin} */ p) => !p.soon && !p.library;

/**
 * Whether a plugin from the Community is one OpenFilm brings itself now (its manifest's `formerly`): a copy installed
 * before is in no list any more, nor offered there, so there are never two of it.
 * @param {string} uid
 */
export const tookPlaceOf = (uid) => PLUGINS.some((p) => p.formerly?.includes(uid));

/** What the person chose, by id (only plugins they can turn, only true or false). @param {string} [home] @returns {Record<string, boolean>} */
function chosen(home) {
  const raw = sharedPref('plugins', home);
  /** @type {Record<string, boolean>} */
  const out = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [id, on] of Object.entries(raw)) { const p = known(id); if (p && chosenBy(p) && typeof on === 'boolean') out[id] = on; }
  }
  return out;
}

/**
 * Every plugin with whether it is on.
 * @param {string} [home] @returns {(Plugin & { on: boolean, installed: boolean, builtIn: boolean })[]}
 */
export function pluginStates(home) {
  const said = chosen(home);
  /* got as an app's extensions are: one on from the start comes with OpenFilm (`builtIn`: turned off, never removed);
     any other is there once the person got it (said on or off), and removed it is back to never got */
  const states = PLUGINS.map((p) => ({ ...p, on: chosenBy(p) ? said[p.id] ?? p.on : false,
    installed: chosenBy(p) && (p.on || said[p.id] !== undefined), builtIn: chosenBy(p) && p.on }));
  /* a library is on while a plugin on requires it, as a package is there while one needs it, and comes with OpenFilm */
  const needed = librariesNeeded(states.filter((p) => p.on));
  return states.map((p) => (p.library ? { ...p, on: needed.has(p.id), installed: true, builtIn: true } : p));
}

/**
 * The libraries the plugins on need, by id: each a library one of them requires, and those such a library requires,
 * each once (a library requiring itself through others is taken once, not followed again).
 * @param {readonly Plugin[]} on @returns {Set<string>}
 */
function librariesNeeded(on) {
  const libraries = new Map(PLUGINS.filter((p) => p.library).map((p) => [p.id, p]));
  const needed = new Set();
  const visit = (/** @type {string} */ id) => {
    const library = libraries.get(id);
    if (!library || needed.has(id)) return;
    needed.add(id);
    for (const next of library.requires) visit(next);
  };
  for (const p of on) for (const id of p.requires) visit(id);
  return needed;
}

/** The libraries a plugin builds on (its `requires` that are libraries, and theirs), by id. @param {string} id */
export const librariesOf = (id) => [...librariesNeeded(PLUGINS.filter((p) => p.id === id))];

/**
 * Update only the requested choices, including when an older OpenFilm cannot list all saved plugins.
 * @param {(choices: Record<string, unknown>) => void} edit @param {string} [home]
 */
export function editPluginChoices(edit, home) {
  setSharedPrefs(({ plugins }) => {
    if (plugins !== undefined && (!plugins || typeof plugins !== 'object' || Array.isArray(plugins))) {
      throw new Error('Invalid plugin preferences. The file was left unchanged.');
    }
    const choices = { ...plugins };
    edit(choices);
    return { plugins: choices };
  }, home);
}

/**
 * Turn a plugin on or off. Throws for one there is not, and for one not made yet.
 * @param {string} id @param {boolean} on @param {string} [home]
 */
export function setPluginOn(id, on, home) {
  const state = known(id);
  if (!state) throw new Error(`There is no plugin "${id}".`);
  if (state.soon) throw new Error(`The ${id} plugin is not made yet.`);
  if (state.library) throw new Error(`The ${id} plugin is a library: it is on while a plugin that needs it is.`);
  editPluginChoices((choices) => { choices[id] = on; }, home);
}

/**
 * Remove a plugin the person got: back to never got, as if it was never there. One that comes with OpenFilm is turned
 * off instead, never removed. Throws for one there is not, and for one that comes with OpenFilm.
 * @param {string} id @param {string} [home]
 */
export function removePlugin(id, home) {
  const state = known(id);
  if (!state) throw new Error(`There is no plugin "${id}".`);
  if (state.library) throw new Error(`The ${id} plugin is a library: it goes when nothing needs it.`);
  if (chosenBy(state) && state.on) throw new Error(`The ${id} plugin comes with OpenFilm: turn it off instead.`);
  editPluginChoices((choices) => { delete choices[id]; }, home);
}

/**
 * The order the person put the workbenches in (Community › Mine): plugin ids and the uids of plugins someone made,
 * first to last. What it leaves out keeps its own place after them. Kept in the shared prefs, as the switches are.
 * @param {string} [home] @returns {string[]}
 */
export const workbenchOrder = (home) => orderOf(sharedPref('workbenchOrder', home));

const workbenchId = (/** @type {unknown} */ id) => typeof id === 'string' && /^[a-z0-9][a-z0-9./_-]{0,127}$/i.test(id);
/** An order as kept: ids, each once, an id a plugin had before (its `formerly`) read as its own. @param {unknown} raw @returns {string[]} */
const orderOf = (raw) => {
  if (!Array.isArray(raw)) return [];
  const now = new Map(PLUGINS.flatMap((p) => (p.formerly ?? []).map((was) => [was, p.id])));
  return [...new Set(raw.filter(workbenchId).map((id) => now.get(id) ?? id))].slice(0, 200);
};

/** Keep the order the person put the workbenches in. Throws for what is no list. @param {unknown} ids @param {string} [home] */
export function setWorkbenchOrder(ids, home) {
  if (!Array.isArray(ids)) throw new Error('order: a list of ids');
  setSharedPref('workbenchOrder', orderOf(ids), home);
}

/**
 * The default startup editor of one who never picked one: the first workbench that comes with OpenFilm, in its
 * manifests' order, which is Cut (River, 2026-12-10: "make the first default plugin Cut again instead of none"). Read
 * from the manifests, as the kernel names no workbench (scripts/plugin-boundary.mjs).
 */
export const WORKBENCH_START = PLUGINS.find((p) => p.workbench)?.workbench ?? null;

/**
 * The editor to open when a project has no remembered choice: the one the person picked, null when they picked none
 * (无, kept as null), Cut when they never picked (no key in prefs.json). @param {string} [home]
 */
export function workbenchStart(home) {
  const name = sharedPref('workbenchStart', home);
  if (name === undefined) return WORKBENCH_START;
  if (!workbenchId(name)) return null;
  /* one picked under an id its plugin had before is that plugin's */
  return PLUGINS.find((p) => p.formerly?.includes(name))?.workbench ?? name;
}

/** @param {unknown} name @param {string} [home] */
export function setWorkbenchStart(name, home) {
  if (name !== null && !workbenchId(name)) throw new Error('start: an editor id or null');
  setSharedPref('workbenchStart', name, home);
}

/**
 * A list in the person's order: those they placed first, as placed, then the rest as they were.
 * @template {{ id: string }} T @param {readonly T[]} list @param {readonly string[]} order @returns {T[]}
 */
export const inPersonsOrder = (list, order) => {
  const at = new Map(order.map((id, i) => [id, i]));
  return list.map((item, i) => ({ item, i, o: at.get(item.id) ?? order.length + i })).sort((a, b) => a.o - b.o || a.i - b.i).map((x) => x.item);
};

/** The plugin one of OpenFilm's own skills goes with (its id), or undefined. @param {string} skill its name */
export const pluginOfSkill = (skill) => PLUGINS.find((p) => p.skills.includes(skill))?.id;

/** Studio's workbenches on, in the person's order. @param {string} [home] */
export const workbenchesOn = (home) => inPersonsOrder(pluginStates(home), workbenchOrder(home)).flatMap((p) => (p.workbench && p.on ? [p.workbench] : []));

/**
 * The MCP servers of the connectors on, for an agent's session: each by its name (a second of a name, by its plugin's
 * too), what it is and where, and the plugin it comes from.
 * @param {string} [home]
 * @returns {({ name: string, plugin: string } & McpServer)[]}
 */
export function connectorServers(home) {
  const seen = new Set();
  return pluginStates(home).filter((p) => p.on && p.mcpServers).flatMap((p) => Object.entries(p.mcpServers ?? {}).map(([name, server]) => {
    const unique = seen.has(name) ? `${p.id}-${name}` : name;
    seen.add(unique);
    return { name: unique, plugin: p.id, ...server };
  }));
}
