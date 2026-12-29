// @ts-check
/**
 * Every connector there is here (internal/plugin-spec.md §16): a plugin whose mcp.json names a remote MCP server, the
 * service's own, or a program on this computer, an app's own (Blender's, DaVinci Resolve's: §16.4, `local`). One
 * OpenFilm ships with the app (src/plugins.mjs), one installed from the Community (the @openfilm catalogue of
 * connectors, or anyone's), or one of the person's own (made, or added by its address: addConnector). The app's door
 * signs the person in to each remote one once and passes every agent through to it with their token, none of the
 * agents holding it; a local one it starts when an agent first uses it and stops when idle (apps/desktop/src/
 * connectors.mjs). A connector is a name and an address, or a command and how its app is found: no code of its own.
 *
 * Each is at the door by an id (`connectorId`), its sign-in kept under it: OpenFilm's by their name, as when they
 * shipped with the app (`notion`), so one moved to the Community keeps the person's sign-in; anyone else's by its owner
 * and its name, `owner--name` (neither ever holds `--`, so two never meet).
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { connectorServers as shippedServers, pluginStates } from './plugins.mjs';
import { pluginsDir } from './plugins-dir.mjs';
import { onDisk, packageOf, plainLocal } from './local-connector.mjs';
import { asksOf } from './user-config.mjs';
import { nameFrom } from './plugin-rules.mjs';
import { keeps, listSkills, mySkillsDir, revocationOf, skillsOff } from './skills.mjs';

/**
 * @typedef {{ id: string, uid: string, title: string, url?: string, headers?: Record<string, string>,
 *   asks?: Record<string, import('./user-config.mjs').Ask>, open?: true, scopes?: string[], document?: true, here?: true, local?: Local, external?: true, on: boolean }} Connector   one at its door:
 *   its id there, whose plugin it is, its name, its server's address (remote; what its requests carry, `headers`, and
 *   what of that the person gives, `asks`: a key in place of a sign-in, src/user-config.mjs; `open`: its plugin says it
 *   asks for no sign-in; `scopes`: the permissions its sign-in asks for, all its server offers when none are said;
 *   `document`: signed in to by OpenFilm's client document, though its service registers clients too;
 *   `here`: an app's own on this computer, Figma's) or its program (`local`), and whether it is on
 * @typedef {import('./local-connector.mjs').LocalDecl & { server: { command: string, args?: string[], env?: Record<string, string>, cwd?: string },
 *   package?: import('./local-connector.mjs').NpmPackage, folder: string }} Local   a program on this computer: how its app
 *   is found and readied, its command, the npm package that command runs when the app fetches it itself, its plugin's folder
 */

/** A connector's id at the door, from its plugin's uid. @param {string} uid */
export function connectorId(uid) {
  const [owner = '', name = ''] = uid.split('/');
  return owner === 'openfilm' ? name : `${owner}--${name}`;
}

/** The first remote server of a plugin's, if it has one. @param {Record<string, import('./plugin-manifest.mjs').McpServer> | undefined} servers */
const remoteOf = (servers) => Object.entries(servers ?? {}).find(([, server]) => server.type === 'http');
/** Its connector's server: the first remote one, else the first program. @param {Record<string, import('./plugin-manifest.mjs').McpServer> | undefined} servers */
const serverOf = (servers) => remoteOf(servers) ?? Object.entries(servers ?? {}).find(([, server]) => server.type === 'stdio');

/**
 * What a connector is at the door: a remote one's address (with its headers, and what of them the person gives), or a
 * program's command and how its app is found.
 * @param {import('./plugin-manifest.mjs').McpServer} server @param {import('./local-connector.mjs').LocalDecl | undefined} local @param {string} folder
 * @param {Record<string, import('./user-config.mjs').Ask>} [userConfig]
 * @returns {{ url: string, here?: true, headers?: Record<string, string>, asks?: Record<string, import('./user-config.mjs').Ask> } | { local: Local }}
 */
const reachOf = (server, local, folder, userConfig) => {
  if (server.type === 'http') return remoteReach(server, userConfig);
  const its = packageOf(server, local?.integrity);
  return { local: onDisk({ ...(local ?? plainLocal(server)), server: { command: server.command, ...(server.args ? { args: server.args } : {}), ...(server.env ? { env: server.env } : {}), ...(server.cwd ? { cwd: server.cwd } : {}) }, ...(its ? { package: its } : {}), folder }) };
};

/** @param {{ url: string, headers?: Record<string, string> }} server @param {Record<string, import('./user-config.mjs').Ask>} [userConfig] */
const remoteReach = (server, userConfig) => {
  const asks = asksOf(userConfig, server.headers);
  return { url: server.url, ...(server.url.startsWith('http://127.0.0.1:') ? { here: /** @type {const} */ (true) } : {}), ...(server.headers ? { headers: server.headers } : {}), ...(asks ? { asks } : {}) };
};

/** What its plugin says of signing in to it (src/user-config.mjs signInOf). @param {false | import('./user-config.mjs').SignIn | undefined} signIn @returns {{ open?: true, scopes?: string[], document?: true }} */
const askedOf = (signIn) => (signIn === false ? { open: true } : { ...signIn });

/**
 * Every connector here, on or off, OpenFilm's shipped ones first, an id the first to have it winning.
 * @param {{ home?: string, mine?: string }} [where] `home`: the prefs every OpenFilm here shares; `mine`: the person's
 *   own plugins' folder
 * @returns {Connector[]}
 */
export function listConnectors({ home, mine = mySkillsDir() } = {}) {
  /** @type {Connector[]} */
  const out = [];
  const seen = new Set();
  /** @param {Connector} c */
  const add = (c) => { if (!seen.has(c.id)) { seen.add(c.id); out.push(c); } };
  const shipped = pluginsDir();
  for (const p of pluginStates(home)) {
    const server = serverOf(p.mcpServers);
    if (server) add({ id: p.id, uid: `openfilm/${p.id}`, title: p.title?.en ?? p.id, ...reachOf(server[1], p.local, join(shipped, p.id), p.userConfig), ...askedOf(p.signIn), on: Boolean(p.on) });
  }
  const off = new Set(skillsOff(home));
  for (const k of listSkills({ mine })) {
    const server = serverOf(k.mcpServers);
    if (!server || revocationOf(k)) continue;
    add({ id: connectorId(k.uid), uid: k.uid, external: true, title: k.shown?.title?.en ?? k.name, ...reachOf(server[1], k.local, k.folder, k.userConfig), ...askedOf(k.signIn), on: !keeps(off, k) });
  }
  return out;
}

/**
 * The MCP servers of the connectors on, for an agent's session (apps/desktop/src/agent-skills.mjs): each by its name (a
 * second of a name, by its connector's id too), what it is and where, and its connector's id (`plugin`), which the door
 * gives it at.
 * @param {string} [home] @param {{ mine?: string }} [where]
 * @returns {({ name: string, plugin: string } & import('./plugin-manifest.mjs').McpServer)[]}
 */
export function connectorServers(home, { mine = mySkillsDir() } = {}) {
  const shipped = shippedServers(home);
  const seen = new Set(shipped.map((s) => s.name));
  const ids = new Set(shipped.map((s) => s.plugin));
  const off = new Set(skillsOff(home));
  const more = listSkills({ mine }).flatMap((k) => {
    const found = serverOf(k.mcpServers);
    const id = connectorId(k.uid);
    if (!found || keeps(off, k) || revocationOf(k) || ids.has(id)) return [];
    ids.add(id);
    const [name, server] = found;
    const unique = seen.has(name) ? `${id}-${name}` : name;
    seen.add(unique);
    return [{ name: unique, plugin: id, ...server }];
  });
  return [...shipped, ...more];
}

/** What an added connector's requests carry when its server takes a key: the key, as most MCP servers take one. */
const KEY_HEADERS = Object.freeze({ Authorization: 'Bearer ${user_config.token}' });

/** Words a host's name holds that say nothing of whose it is. */
const GENERIC = new Set(['mcp', 'api', 'www', 'server', 'app', 'apps', 'remote']);

/**
 * A connector of the person's own, added by its server's address: a plugin folder among their own (`mine`) with its
 * name and its mcp.json, on this computer alone, in no catalogue. Its
 * name is the one given, else its host's (`mcp.linear.app` → Linear). Signing in is the door's, as for any other; one
 * whose server takes a key in place of a sign-in (`key`) has its requests carry it, `Authorization: Bearer <key>`, as
 * a custom connector's header is said elsewhere (the key itself is the door's to keep, never written here).
 * @param {{ url: string, title?: string, key?: boolean }} given @param {{ mine?: string }} [where]
 * @returns {Connector}
 */
export function addConnector({ url, title, key = false }, { mine = mySkillsDir() } = {}) {
  let address;
  try { address = new URL(String(url).trim()); } catch { throw new Error('That is not an address: give the connector\'s MCP server, as https://…'); }
  if (address.protocol !== 'https:' || address.username || address.password) throw new Error('A connector\'s address is an https one, with no name or password in it.');
  if (address.href.length > 500) throw new Error('That address is too long.');
  const labels = address.hostname.split('.').slice(0, -1).filter((l) => !GENERIC.has(l));
  const word = labels.at(-1) ?? address.hostname;
  const named = (typeof title === 'string' && title.trim() ? title.trim() : word.charAt(0).toUpperCase() + word.slice(1)).slice(0, 60);
  const base = nameFrom(named) || nameFrom(word) || 'connector';
  const taken = new Set(listSkills({ mine }).map((k) => k.name));
  let name = base;
  for (let n = 2; taken.has(name) || existsSync(join(mine, name)); n += 1) name = `${base}-${n}`;
  const folder = join(mine, name);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'plugin.json'), `${JSON.stringify({
    $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json', name, version: '1.0.0',
    description: `${named}: a connector added by its address (${address.host}).`,
    extensions: { 'dev.openfilm': { icon: 'plug', category: 'tool', title: { en: named }, summary: { en: address.host } } },
  }, null, 2)}\n`);
  writeFileSync(join(folder, 'mcp.json'), `${JSON.stringify({
    $schema: 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json',
    mcpServers: { [name]: { type: 'streamable-http', url: address.href, ...(key ? { headers: KEY_HEADERS } : {}) } },
  }, null, 2)}\n`);
  return { id: connectorId(`local/${name}`), uid: `local/${name}`, external: true, title: named, url: address.href, ...(key ? { headers: KEY_HEADERS, asks: asksOf(undefined, KEY_HEADERS) } : {}), on: true };
}
