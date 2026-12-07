// @ts-check
/**
 * A plugin's routes as its server code gives them (plugin-servers.mjs): `'METHOD /path'` → a handler, the path's
 * `:name` parts given as `params.name`, and a last part `*` any number of parts more, none too, as `params['*']`
 * (joined by `/`). The plugin host answers every plugin's with them (plugin-host-main.mjs), and Studio its film
 * library's in its own process (plugin-servers.mjs), so a route is written one way wherever it runs.
 */

/** @typedef {(asked: { req: import('./http.mjs').Req, res: import('./http.mjs').Res, params: Record<string, string>, url: URL }) => unknown} PluginHandler */
/** @typedef {{ method: string, path: string[], handler: PluginHandler }} PluginRoute */

/**
 * The routes a plugin's server code returned, as kept: what is not one is left out, and said.
 * @param {string} id @param {unknown} routes @param {(line: string) => void} [say] @returns {PluginRoute[]}
 */
export function routesOf(id, routes, say = (line) => console.warn(line)) {
  if (!routes || typeof routes !== 'object') {
    say(`plugin ${id}: its server code gave no routes`);
    return [];
  }
  /** @type {PluginRoute[]} */
  const out = [];
  for (const [key, handler] of Object.entries(routes)) {
    const match = /^(GET|POST|PUT|PATCH|DELETE) \/(\S*)$/.exec(key);
    if (!match || typeof handler !== 'function') { say(`plugin ${id}: "${key}" is not a route (GET /path → a function)`); continue; }
    out.push({ method: match[1], path: match[2].split('/'), handler: /** @type {PluginHandler} */ (handler) });
  }
  return out;
}

/**
 * The route that answers a request, with its params, or null.
 * @param {readonly PluginRoute[]} routes @param {string | undefined} method @param {readonly string[]} parts the
 *   address's parts after the plugin's own, decoded
 * @returns {{ handler: PluginHandler, params: Record<string, string> } | null}
 */
export function routeFor(routes, method, parts) {
  for (const { method: m, path, handler } of routes) {
    const rest = path.at(-1) === '*';
    if (m !== method || (rest ? parts.length < path.length - 1 : path.length !== parts.length)) continue;
    /** @type {Record<string, string>} */
    const params = {};
    if (rest) params['*'] = parts.slice(path.length - 1).join('/');
    const fits = (rest ? path.slice(0, -1) : path).every((p, i) => {
      if (!p.startsWith(':')) return p === parts[i];
      params[p.slice(1)] = parts[i];
      return parts[i] !== '';
    });
    if (fits) return { handler, params };
  }
  return null;
}
