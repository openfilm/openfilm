// @ts-check
/**
 * A plugin's manifest, as Agent Plugins 1.0 writes one (https://agent-plugins.org/specification): `plugin.json` at the
 * root of its folder, its skills each a folder of `skills/` with a SKILL.md (Agent Skills), its MCP servers in
 * `mcp.json`. What OpenFilm adds (how people see it, its workbench, the blocks it is laid out in, the files it shows,
 * what it may do) is under `extensions["dev.openfilm"]`, the namespace the specification gives a client, with the
 * fields a skill's openfilm.json has (openfilm.schema.json, the one standard: src/plugin-check.mjs). So an OpenFilm plugin is a valid Agent Plugin:
 * another agent that reads Agent Plugins takes its skills and MCP servers and leaves the rest.
 *
 * A plugin made for another agent is read too, for what it gives any agent (its skills and MCP servers): an Agent
 * Plugins one without OpenFilm's namespace, and a Claude Code (`.claude-plugin/plugin.json`) or Codex
 * (`.codex-plugin/plugin.json`) one, whose MCP servers are in `.mcp.json` (`type: "http"` for a remote one).
 *
 * Reads files only; checks what the specification says a client must (`$schema`, `name`), reports the rest and leaves it
 * out. Pure otherwise, so `node --test` runs it (plugin-manifest.test.mjs).
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { NAME } from './plugin-rules.mjs';

/** The manifest schema this is written for. */
export const PLUGIN_SCHEMA = 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json';
/** The MCP configuration schema of the same version. */
export const MCP_SCHEMA = 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json';
/** OpenFilm's namespace in a manifest's `extensions`. */
export const EXTENSION = 'dev.openfilm';

/** A plugin's name: a name as every name is (src/plugin-rules.mjs; Agent Plugins allows dots too, OpenFilm does not). */
export const PLUGIN_NAME = NAME;
const TOP = new Set(['$schema', 'name', 'version', 'description', 'author', 'homepage', 'repository', 'license', 'keywords', 'extensions']);

/**
 * @typedef {{
 *   name: string, version?: string, description?: string, author?: { name?: string, email?: string, url?: string },
 *   homepage?: string, repository?: string, license?: string, keywords?: string[],
 *   openfilm: Record<string, unknown>, skills: string[], from: 'agent-plugins' | 'claude' | 'codex',
 * }} Manifest
 *   `openfilm`: its `extensions["dev.openfilm"]` (empty for one that has none); `skills`: the names of its skills, each a
 *   folder of `skills/` with a SKILL.md; `from`: which kind of manifest it was read from
 * @typedef {{ type: 'http', url: string, headers?: Record<string, string> } | { type: 'stdio', command: string, args?: string[], env?: Record<string, string>, cwd?: string }} McpServer
 *   one of a plugin's MCP servers: a remote one (Streamable HTTP, at an https address) or a program to run
 */

const text = (/** @type {unknown} */ v, max = 2000) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
const readJson = (/** @type {string} */ file) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return undefined; } };

/**
 * The skills of a plugin's folder, by name: each folder right under `skills/` with a file named SKILL.md (no deeper, as
 * the specification says), in the order of their names.
 * @param {string} folder @returns {string[]}
 */
export function skillsIn(folder) {
  let names = [];
  try { names = readdirSync(join(folder, 'skills'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { return []; }
  return names.filter((name) => NAME.test(name) && existsSync(join(folder, 'skills', name, 'SKILL.md'))).sort();
}

/**
 * The manifest of the plugin in `folder`, and what was wrong with it (`problems`, each said in a line; a problem that
 * makes it no plugin leaves `manifest` null): its `plugin.json`, else a Claude Code or Codex plugin's. Null when the
 * folder has none of them.
 * @param {string} folder @returns {{ manifest: Manifest | null, problems: string[] } | null}
 */
export function readManifest(folder) {
  /** @type {string[]} */
  const problems = [];
  const own = join(folder, 'plugin.json');
  const others = /** @type {const} */ ([['claude', join(folder, '.claude-plugin', 'plugin.json')], ['codex', join(folder, '.codex-plugin', 'plugin.json')]]);
  /** @type {Manifest['from']} */
  let from = 'agent-plugins';
  let raw;
  if (existsSync(own)) {
    raw = readJson(own);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { manifest: null, problems: ['plugin.json is not a JSON object'] };
    if (raw.$schema !== PLUGIN_SCHEMA) return { manifest: null, problems: [`plugin.json's $schema is not ${PLUGIN_SCHEMA}`] };
    for (const key of Object.keys(raw)) if (!TOP.has(key)) problems.push(`plugin.json has a field Agent Plugins does not: ${key} (left out)`);
  } else {
    const found = others.find(([, file]) => existsSync(file));
    if (!found) return null;
    from = found[0];
    raw = readJson(found[1]);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { manifest: null, problems: [`${found[1].slice(folder.length + 1)} is not a JSON object`] };
  }
  const name = typeof raw.name === 'string' ? raw.name : '';
  if (!name || !PLUGIN_NAME.test(name)) return { manifest: null, problems: [...problems, `its name is not one a plugin may have (lowercase letters and digits, words joined by single hyphens, at most 64): ${JSON.stringify(raw.name ?? null)}`] };
  /** @type {Manifest} */
  const manifest = { name, openfilm: {}, skills: skillsIn(folder), from };
  for (const key of /** @type {const} */ (['version', 'description', 'homepage', 'repository', 'license'])) {
    const value = text(raw[key]);
    if (value) manifest[key] = value;
  }
  if (raw.author && typeof raw.author === 'object' && !Array.isArray(raw.author)) {
    const author = Object.fromEntries(['name', 'email', 'url'].flatMap((k) => { const v = text(raw.author[k], 300); return v ? [[k, v]] : []; }));
    if (Object.keys(author).length) manifest.author = author;
  } else if (from !== 'agent-plugins' && text(raw.author, 300)) manifest.author = { name: /** @type {string} */ (text(raw.author, 300)) };
  if (Array.isArray(raw.keywords)) manifest.keywords = raw.keywords.filter((/** @type {unknown} */ k) => typeof k === 'string' && k.trim()).map((/** @type {string} */ k) => k.trim().slice(0, 60)).slice(0, 20);
  /* a Claude Code plugin's own: what it asks the person for (src/user-config.mjs), read as ours */
  if (from === 'claude' && raw.userConfig && typeof raw.userConfig === 'object' && !Array.isArray(raw.userConfig)) manifest.openfilm = { userConfig: raw.userConfig };
  if (from === 'agent-plugins' && raw.extensions !== undefined) {
    if (!raw.extensions || typeof raw.extensions !== 'object' || Array.isArray(raw.extensions)) problems.push('plugin.json\'s extensions is not an object (left out)');
    else {
      const ours = raw.extensions[EXTENSION];
      if (ours !== undefined && (!ours || typeof ours !== 'object' || Array.isArray(ours))) problems.push(`extensions["${EXTENSION}"] is not an object (left out)`);
      else if (ours) manifest.openfilm = ours;
    }
  }
  return { manifest, problems };
}

const SERVER_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;
/* an app's own server on this computer, by its port */
const HERE = /^http:\/\/127\.0\.0\.1:\d{2,5}\/[^\s]*$/;
const strings = (/** @type {unknown} */ v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([k, w]) => k && typeof w === 'string')) : {});

/**
 * A plugin's MCP servers: its `mcp.json` (Agent Plugins: `type` `streamable-http` at an https address, or `stdio`, a
 * program; `${PLUGIN_ROOT}` in a program's `args`, `env` and `cwd` is its folder), else its `.mcp.json` (as Claude Code's
 * plugins write one: `type` `http` for a remote one). At most eight, each named in lowercase letters, digits, `-` and
 * `_`; anything else is left out. None: null. `data`: what `${PLUGIN_DATA}` stands for, a folder of the plugin's own
 * that outlives an update. `here`: a remote one may be an app's own server on this computer (`http://127.0.0.1:<port>/…`,
 * Figma's), as OpenFilm's own plugins may name one; in anyone else's it is left out, for it would send the agent to
 * whatever listens on this computer.
 * @param {string} folder @param {{ data?: string, here?: boolean }} [options] @returns {Record<string, McpServer> | null}
 */
export function readMcpServers(folder, { data = join(folder, '.data'), here = false } = {}) {
  const own = readJson(join(folder, 'mcp.json'));
  const raw = own ?? readJson(join(folder, '.mcp.json'));
  if (!raw || typeof raw !== 'object') return null;
  const root = (/** @type {string} */ s) => s.replaceAll('${PLUGIN_ROOT}', folder).replaceAll('${PLUGIN_DATA}', data);
  /** @type {Record<string, McpServer>} */
  const out = {};
  for (const [name, server] of Object.entries(raw.mcpServers ?? {}).slice(0, 8)) {
    if (!SERVER_NAME.test(name) || !server || typeof server !== 'object') continue;
    const s = /** @type {Record<string, unknown>} */ (server);
    const remote = s.type === 'streamable-http' || s.type === 'http';
    if (remote && typeof s.url === 'string' && (/^https:\/\/[^\s]+$/.test(s.url) || (here && HERE.test(s.url)))) {
      const headers = strings(s.headers);
      out[name] = { type: 'http', url: s.url, ...(Object.keys(headers).length ? { headers } : {}) };
    } else if (s.type === 'stdio' && typeof s.command === 'string' && s.command) {
      const args = Array.isArray(s.args) ? s.args.filter((a) => typeof a === 'string').map(root) : [];
      const env = Object.fromEntries(Object.entries(strings(s.env)).map(([k, v]) => [k, root(v)]));
      const cwd = typeof s.cwd === 'string' && s.cwd ? root(s.cwd.startsWith('./') ? join('${PLUGIN_ROOT}', s.cwd) : s.cwd) : undefined;
      out[name] = { type: 'stdio', command: s.command, ...(args.length ? { args } : {}), ...(Object.keys(env).length ? { env } : {}), ...(cwd ? { cwd } : {}) };
    }
  }
  return Object.keys(out).length ? out : null;
}

/** Whether `folder` is a plugin's (it has a manifest), not a bare skill's. @param {string} folder */
export const isPluginFolder = (folder) => ['plugin.json', join('.claude-plugin', 'plugin.json'), join('.codex-plugin', 'plugin.json')]
  .some((file) => { try { return statSync(join(folder, file)).isFile(); } catch { return false; } });
