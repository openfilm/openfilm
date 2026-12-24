// @ts-check
/**
 * What a connector asks the person for before its server can be reached: a key or a token the service gives them (a
 * GitHub personal access token, an Epidemic Sound MCP key), for a server that takes one instead of a sign-in in the
 * browser. Declared as Claude Code plugins' `userConfig` is, and used as theirs is: its mcp.json puts
 * `${user_config.<name>}` where the value goes, in a remote server's `headers` (`"Authorization": "Bearer
 * ${user_config.token}"`). Here in `extensions["dev.openfilm"].userConfig`, with its words in the person's language
 * and where to get it (`url`); a Claude Code plugin's own top-level `userConfig` is read alike (plugin-manifest.mjs).
 * A name its headers use that none declares is asked for plainly, by that name.
 *
 * The values are the app's to keep (sealed with the system's keychain, beside a sign-in's tokens: apps/desktop/src/
 * connectors.mjs) and to send to that server alone; they are never written into the plugin's files.
 */

/**
 * @typedef {{ title: Record<string, string>, description?: Record<string, string>, url?: string, sensitive: boolean,
 *   required: boolean }} Ask   one value asked for: its name's words, a line on what it is, where to get it, whether
 *   it is secret (shown as dots) and whether it is needed
 */

const NAME = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const PLACE = /\$\{user_config\.([A-Za-z][A-Za-z0-9_]{0,39})\}/g;
const LANGUAGE = /^[a-z]{2}(-[A-Za-z]{2,4})?$/;
/* what a connector's headers may not set: the request's own, and the MCP ones the agent's request carries */
const KEPT = new Set(['host', 'content-length', 'connection', 'transfer-encoding', 'upgrade', 'te', 'trailer', 'keep-alive', 'proxy-authorization',
  'accept', 'content-type', 'mcp-session-id', 'mcp-protocol-version', 'last-event-id']);
const HEADER = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
/* a value's longest (a JWT-sized token fits) */
export const VALUE_MAX = 4096;

/** Words in each language: one string is English. @param {unknown} v @param {number} max @returns {Record<string, string>} */
const words = (v, max) => (typeof v === 'string' && v.trim() ? { en: v.trim().slice(0, max) }
  : v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([k, w]) => LANGUAGE.test(k) && typeof w === 'string' && w.trim()).map(([k, w]) => [k, String(w).trim().slice(0, max)])) : {});

/**
 * A plugin's `userConfig` as it says it, each value checked; one not as it must be is left out. None: undefined.
 * @param {unknown} raw @returns {Record<string, Ask> | undefined}
 */
export function userConfigOf(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  /** @type {Record<string, Ask>} */
  const out = {};
  for (const [name, v] of Object.entries(raw).slice(0, 8)) {
    if (!NAME.test(name) || !v || typeof v !== 'object' || Array.isArray(v)) continue;
    const r = /** @type {Record<string, unknown>} */ (v);
    const title = words(r.title, 60);
    const description = words(r.description, 300);
    /** @type {Ask} */
    const ask = { title: Object.keys(title).length ? title : { en: name }, sensitive: r.sensitive !== false, required: r.required !== false };
    if (Object.keys(description).length) ask.description = description;
    if (typeof r.url === 'string' && /^https:\/\/[^\s]{4,300}$/.test(r.url)) ask.url = r.url;
    out[name] = ask;
  }
  return Object.keys(out).length ? out : undefined;
}

/* one permission of a service's, as OAuth writes a scope (RFC 6749 §3.3) */
const SCOPE = /^[\x21\x23-\x5B\x5D-\x7E]{1,120}$/;

/** @typedef {{ scopes?: string[], document?: true }} SignIn   how a remote connector is signed in to (signInOf) */

/**
 * How a remote connector is signed in to, where its plugin says so (`extensions["dev.openfilm"].signIn`): `false`, its
 * server asks for no sign-in; `scopes`, the permissions asked for there, in place of all its server offers (a
 * publishing service's also run ads and move money, which a film asks for none of); `document: true`, by OpenFilm's
 * client document, where the service reads one, though it registers clients too (Typeform registers only those on its
 * list). Anything else: undefined, signed in to as its server says.
 * @param {unknown} raw @returns {false | SignIn | undefined}
 */
export function signInOf(raw) {
  if (raw === false) return false;
  const given = raw && typeof raw === 'object' && !Array.isArray(raw) ? /** @type {Record<string, unknown>} */ (raw) : {};
  const scopes = Array.isArray(given.scopes) ? [...new Set(given.scopes.filter((s) => typeof s === 'string' && SCOPE.test(s)))].slice(0, 60) : [];
  if (!scopes.length && given.document !== true) return undefined;
  return { ...(scopes.length ? { scopes } : {}), ...(given.document === true ? { document: /** @type {const} */ (true) } : {}) };
}

/** The names a server's headers put values of. @param {Record<string, string> | undefined} headers @returns {string[]} */
export const placesIn = (headers) => [...new Set(Object.values(headers ?? {}).flatMap((v) => [...v.matchAll(PLACE)].map((m) => m[1])))];

/**
 * What a remote server asks for: each name its headers use, as its plugin declares it (else plainly, by its name).
 * None: undefined (a server signed in to in the browser, or open).
 * @param {Record<string, Ask> | undefined} declared @param {Record<string, string> | undefined} headers
 * @returns {Record<string, Ask> | undefined}
 */
export function asksOf(declared, headers) {
  const names = placesIn(headers);
  if (!names.length) return undefined;
  return Object.fromEntries(names.map((name) => [name, declared?.[name] ?? { title: { en: name }, sensitive: true, required: true }]));
}

/**
 * The values given for what a server asks, checked: strings, trimmed, none too long; a needed one missing throws, said
 * by its name's words. @param {Record<string, Ask>} asks @param {unknown} given @returns {Record<string, string>}
 */
export function valuesFor(asks, given) {
  const g = given && typeof given === 'object' && !Array.isArray(given) ? /** @type {Record<string, unknown>} */ (given) : {};
  /** @type {Record<string, string>} */
  const out = {};
  for (const [name, ask] of Object.entries(asks)) {
    const v = typeof g[name] === 'string' ? g[name].trim() : '';
    if (v.length > VALUE_MAX) throw new Error(`${ask.title.en ?? name} is too long.`);
    if (/[\r\n\0]/.test(v)) throw new Error(`${ask.title.en ?? name} has a line break in it: paste it on one line.`);
    if (v) out[name] = v;
    else if (ask.required) throw new Error(`Put in ${ask.title.en ?? name} first.`);
  }
  return out;
}

/**
 * A server's headers with the values put in: those it may set, each a value a request can carry. A header whose value
 * was not given (one not needed) is left out whole. @param {Record<string, string> | undefined} headers
 * @param {Record<string, string>} values @returns {Record<string, string>}
 */
export function headersWith(headers, values) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const [name, template] of Object.entries(headers ?? {})) {
    if (!HEADER.test(name) || KEPT.has(name.toLowerCase())) continue;
    if (placesIn({ [name]: template }).some((key) => !values[key])) continue;
    const value = template.replace(PLACE, (_, key) => values[key]).trim();
    if (value && !/[\r\n\0]/.test(value)) out[name] = value;
  }
  return out;
}
