// @ts-check
/**
 * A connector on this computer (internal/plugin-spec.md §16.4): an app's own MCP server run here as a program (its
 * mcp.json's `{ "type": "stdio", … }`), Blender's or DaVinci Resolve's, which the app's door starts when an agent first
 * uses it and stops when it has been idle (apps/desktop/src/local-programs.mjs). What its plugin.json says of it, under
 * `extensions["dev.openfilm"].local`, is how Connect makes it ready for the person:
 *
 *   `app`      the app's name, as people know it ("Blender")
 *   `find`     where the app is, by system (`darwin`, `win32`, `linux`): paths, `~` the person's home, `${ProgramFiles}`
 *              and the like the system's folders, one `*` in a path's segment any (the highest version wins); a bare
 *              name a program on the PATH. Found, it is `${APP}` in its mcp.json and its setup
 *   `bundle`   macOS: `{ id, program }`, its bundle id and its program inside it, so it is found wherever it was put
 *   `systems`  the systems it works on (`["win32"]`), when not on every one: on any other, Connect says so and stops
 *   windowsShortcut    Windows: a Start Menu link relative to Programs, its target app, the companion program in
 *                      the same directory and the exact Authenticode publisher names accepted for both files
 *   `version`  `{ args, min }`: the words that make it print its version, and the least that serves; with no words, what
 *              its bundle says (macOS), for an app that would open if it were run
 *   `download` where people get it (https)
 *   `needs`    other programs its server runs on, each `{ command, name, download, install }`, looked for on the PATH;
 *              `install`, by system, its maker's own installer (a command and its words), run on Connect after the yes
 *              when it is not there (uv's, for one)
 *   `integrity`  its server is an npm package (its mcp.json runs `npx -y <name>@<exact version>`, as any agent would):
 *              that version's checksum, as npm says it (`sha512-…`). The app then fetches the package itself, after the
 *              yes, keeps it only when it is that one, and runs it on the Node it has, so the person needs no Node.js
 *              (`packageOf`). For a package that brings all it runs on: no dependencies are fetched
 *   `setup`    what Connect runs first, once, each a command and its words (`${APP}`, `${PLUGIN_ROOT}`): its add-on put
 *              in, for one
 *   `consent`  what the person says yes to on Connect, by language (one string: English): what the agent may then do
 *              in the app and what connecting installs. An application target also needs the person’s grant.
 *   `tools`    the only tools exposed and callable through the connector, including after a server update
 *   `target`   a required string argument naming the target, and other argument names that could override it
 *
 * A connector with a program and no `local` is one too: its command is found on the PATH, and the person is shown it
 * on Connect. Nothing runs until they connect.
 */
import { unpacked } from './node-program.mjs';

/**
 * @typedef {{ darwin?: string[], win32?: string[], linux?: string[] }} Places
 * @typedef {{ command: string, name: string, download?: string, install?: { darwin?: string[], win32?: string[], linux?: string[] } }} Need
 * @typedef {{ app: string, find: Places, bundle?: { id: string, program: string }, version?: { args: string[], min: string },
 *   systems?: ('darwin' | 'win32' | 'linux')[], windowsShortcut?: { link: string, app: string, program: string, publisher: string, publisherAliases?: string[] },
 *   download?: string, needs?: Need[], integrity?: string, setup?: string[][], consent?: Record<string, string>,
 *   tools?: string[], target?: { key: string, exclude: string[], scope?: 'application' } }} LocalDecl
 * @typedef {{ name: string, version: string, integrity: string, args: string[] }} NpmPackage   an app's server as an npm
 *   package: its name, its exact version, that version's checksum, and the words it is run with
 */

const SYSTEMS = /** @type {const} */ (['darwin', 'win32', 'linux']);
const PROGRAM = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,59}$/;
const TOOL = /^[A-Za-z0-9_.-]{1,128}$/;
const LANGUAGE = /^[a-z]{2}(-[A-Z]{2})?$/;
const BUNDLE = /^[A-Za-z0-9.-]{3,155}$/;
const MIN = /^\d{1,4}(\.\d{1,4}){0,2}$/;
const INTEGRITY = /^sha512-[A-Za-z0-9+/]{86}==$/;
/* an npm package at one exact version, `@scope/name@1.2.3` */
const PACKAGE = /^((?:@[a-z0-9][a-z0-9._-]{0,99}\/)?[a-z0-9][a-z0-9._-]{0,99})@(\d{1,6}\.\d{1,6}\.\d{1,6}(?:-[0-9A-Za-z.-]{1,60})?)$/;

/** @param {unknown} v @param {number} [n] @param {number} [len] @returns {string[]} */
const strings = (v, n = 8, len = 300) => (Array.isArray(v) ? v.filter((s) => typeof s === 'string' && s && s.length <= len).slice(0, n) : []);
/** @param {unknown} v */
const https = (v) => (typeof v === 'string' && /^https:\/\/[^\s]{4,300}$/.test(v) ? v : undefined);

/**
 * What a plugin's `local` says, checked (anything not as above left out), or undefined when it says nothing usable.
 * @param {unknown} raw @param {string} folder the plugin's folder (`${PLUGIN_ROOT}`)
 * @returns {LocalDecl | undefined}
 */
export function localOf(raw, folder) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = /** @type {Record<string, any>} */ (raw);
  const app = typeof r.app === 'string' ? r.app.trim().slice(0, 60) : '';
  if (!app) return undefined;
  const root = (/** @type {string} */ s) => s.replaceAll('${PLUGIN_ROOT}', folder);
  /** @type {Places} */
  const find = {};
  for (const system of SYSTEMS) { const places = strings(r.find?.[system]); if (places.length) find[system] = places; }
  /** @type {LocalDecl} */
  const out = { app, find };
  const systems = SYSTEMS.filter((system) => strings(r.systems).includes(system));
  if (systems.length) out.systems = systems;
  const shortcut = r.windowsShortcut;
  const executable = (/** @type {unknown} */ value) => typeof value === 'string' && PROGRAM.test(value) && /\.exe$/i.test(value);
  const validPublisher = (/** @type {unknown} */ value) => typeof value === 'string' && value.length <= 160 && /\S/.test(value) && !/[\0\r\n]/.test(value);
  const aliases = shortcut?.publisherAliases;
  if (shortcut && executable(shortcut.app) && executable(shortcut.program) &&
      typeof shortcut.link === 'string' && shortcut.link.length <= 240 && /\.lnk$/i.test(shortcut.link) &&
      shortcut.link.split('/').every((/** @type {string} */ segment) => /^[\p{L}\p{N}][\p{L}\p{N} ._()+-]*$/u.test(segment) && !/[ .]$/.test(segment)) &&
      validPublisher(shortcut.publisher) && (aliases === undefined || (Array.isArray(aliases) && aliases.length <= 8 && aliases.every(validPublisher)))) {
    out.windowsShortcut = { link: shortcut.link, app: shortcut.app, program: shortcut.program, publisher: shortcut.publisher.trim() };
    if (aliases?.length) out.windowsShortcut.publisherAliases = aliases.map((/** @type {string} */ name) => name.trim());
  }
  if (r.bundle && typeof r.bundle.id === 'string' && BUNDLE.test(r.bundle.id) && typeof r.bundle.program === 'string'
    && /^[^/][^\0]{0,200}$/.test(r.bundle.program) && !r.bundle.program.split('/').includes('..')) out.bundle = { id: r.bundle.id, program: r.bundle.program };
  if (r.version && typeof r.version.min === 'string' && MIN.test(r.version.min)) out.version = { args: strings(r.version.args, 4, 40), min: r.version.min };
  const download = https(r.download);
  if (download) out.download = download;
  const needs = (Array.isArray(r.needs) ? r.needs : []).slice(0, 4).flatMap((/** @type {any} */ n) => {
    if (!n || typeof n.command !== 'string' || !PROGRAM.test(n.command)) return [];
    /** @type {Need['install']} */
    const install = {};
    for (const system of SYSTEMS) { const step = strings(n.install?.[system], 12, 400); if (step.length) install[system] = step; }
    return [{ command: n.command, name: typeof n.name === 'string' && n.name.trim() ? n.name.trim().slice(0, 60) : n.command,
      ...(https(n.download) ? { download: https(n.download) } : {}), ...(Object.keys(install).length ? { install } : {}) }];
  });
  if (needs.length) out.needs = needs;
  if (typeof r.integrity === 'string' && INTEGRITY.test(r.integrity)) out.integrity = r.integrity;
  const setup = (Array.isArray(r.setup) ? r.setup : []).slice(0, 4).map((/** @type {unknown} */ c) => strings(c, 24, 400).map(root)).filter((c) => c.length);
  if (setup.length) out.setup = setup;
  const said = typeof r.consent === 'string' ? { en: r.consent } : r.consent && typeof r.consent === 'object' ? r.consent : {};
  const consent = Object.fromEntries(Object.entries(said)
    .filter(([k, v]) => LANGUAGE.test(k) && typeof v === 'string' && v.trim()).map(([k, v]) => [k, v.trim().slice(0, 1000)]));
  if (Object.keys(consent).length) out.consent = consent;
  // A broken restriction must never give access to all tools.
  if ('tools' in r) out.tools = [...new Set(strings(r.tools, 128, 128).filter((t) => TOOL.test(t)))];
  if ('target' in r) {
    const { key, exclude = [], scope } = r.target ?? {};
    if ((scope === undefined || scope === 'application') && typeof key === 'string' && TOOL.test(key) && Array.isArray(exclude) && exclude.length <= 64 &&
        exclude.every((/** @type {unknown} */ k) => typeof k === 'string' && TOOL.test(k) && k !== key)) {
      out.target = { key, exclude: [...new Set(exclude)] };
      if (scope === 'application') out.target.scope = scope;
    } else out.tools = [];
  }
  return out;
}

/**
 * The npm package a server's command runs, for the app to fetch and run itself: `npx`, its options, then the package at
 * one exact version, with that version's checksum (`local.integrity`). Undefined: it is run as its command says.
 * @param {{ command: string, args?: string[] }} server @param {string | undefined} integrity @returns {NpmPackage | undefined}
 */
export function packageOf(server, integrity) {
  if (!integrity || server.command !== 'npx') return undefined;
  const args = server.args ?? [];
  const at = args.findIndex((a) => !a.startsWith('-'));
  const [, name, version] = PACKAGE.exec(args[at] ?? '') ?? [];
  return name && version ? { name, version, integrity, args: args.slice(at + 1) } : undefined;
}

/**
 * A program with no `local`: found by its command alone (a bare name on the PATH, or a path), so it is connected as
 * any other, its command shown on Connect.
 * @param {{ command: string }} server @returns {LocalDecl}
 */
export const plainLocal = (server) => {
  const name = server.command.split(/[\\/]/).pop() || server.command;
  return { app: name, find: {} };
};

/**
 * A program and what readies it, with the files they name as another program finds them: Python, Blender and the app's
 * own Node read no app.asar, so a file of a plugin that comes with the installed app is named where it was unpacked.
 * @template {LocalDecl & { server: { command: string, args?: string[], env?: Record<string, string>, cwd?: string }, folder: string }} T
 * @param {T} local @returns {T}
 */
export const onDisk = (local) => {
  const { server, setup } = local;
  return { ...local, folder: unpacked(local.folder), ...(setup ? { setup: setup.map((step) => step.map(unpacked)) } : {}),
    server: { ...server, command: unpacked(server.command), ...(server.args ? { args: server.args.map(unpacked) } : {}),
      ...(server.env ? { env: Object.fromEntries(Object.entries(server.env).map(([k, v]) => [k, unpacked(v)])) } : {}),
      ...(server.cwd ? { cwd: unpacked(server.cwd) } : {}) } };
};
