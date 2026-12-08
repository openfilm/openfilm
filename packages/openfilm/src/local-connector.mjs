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
 *   `version`  `{ args, min }`: the words that make it print its version, and the least that serves
 *   `download` where people get it (https)
 *   `needs`    other programs its server runs on, each `{ command, name, download, install }`, looked for on the PATH;
 *              `install`, by system, its maker's own installer (a command and its words), run on Connect after the yes
 *              when it is not there (uv's, for one)
 *   `setup`    what Connect runs first, once, each a command and its words (`${APP}`, `${PLUGIN_ROOT}`): its add-on put
 *              in, for one
 *   `consent`  what the person says yes to on Connect, by language (one string: English): what the agent may then do
 *              in the app and what connecting puts in
 *   `allow`    the tools that yes covers, never asked again (Resolve's sandboxed `run_script`); any other that may
 *              change something is asked as a remote connector's is
 *
 * A connector with a program and no `local` is one too: its command is found on the PATH, and the person is shown it
 * on Connect. Nothing runs until they connect.
 */
/**
 * @typedef {{ darwin?: string[], win32?: string[], linux?: string[] }} Places
 * @typedef {{ command: string, name: string, download?: string, install?: { darwin?: string[], win32?: string[], linux?: string[] } }} Need
 * @typedef {{ app: string, find: Places, bundle?: { id: string, program: string }, version?: { args: string[], min: string },
 *   download?: string, needs?: Need[], setup?: string[][], consent?: Record<string, string>, allow?: string[] }} LocalDecl
 */

const SYSTEMS = /** @type {const} */ (['darwin', 'win32', 'linux']);
const PROGRAM = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,59}$/;
const TOOL = /^[A-Za-z0-9_.-]{1,128}$/;
const LANGUAGE = /^[a-z]{2}(-[A-Z]{2})?$/;
const BUNDLE = /^[A-Za-z0-9.-]{3,155}$/;
const MIN = /^\d{1,4}(\.\d{1,4}){0,2}$/;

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
  const setup = (Array.isArray(r.setup) ? r.setup : []).slice(0, 4).map((/** @type {unknown} */ c) => strings(c, 24, 400).map(root)).filter((c) => c.length);
  if (setup.length) out.setup = setup;
  const said = typeof r.consent === 'string' ? { en: r.consent } : r.consent && typeof r.consent === 'object' ? r.consent : {};
  const consent = Object.fromEntries(Object.entries(said)
    .filter(([k, v]) => LANGUAGE.test(k) && typeof v === 'string' && v.trim()).map(([k, v]) => [k, v.trim().slice(0, 1000)]));
  if (Object.keys(consent).length) out.consent = consent;
  const allow = strings(r.allow, 32, 128).filter((t) => TOOL.test(t));
  if (allow.length) out.allow = allow;
  return out;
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
