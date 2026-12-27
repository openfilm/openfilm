/**
 * Every connection OpenFilm makes goes the way the computer's own do: through the system's proxy (or the one the
 * person's shell names) while there is one, straight out while there is none, and the other way as soon as that
 * changes, with nothing to set in the app (environment.mjs reads it). The Browser and the updates use Chromium's
 * network, which follows the system by itself; this is for the two Node processes that do not, the app's main process
 * and Studio's. What is on this computer never goes through a proxy.
 */
import http from 'node:http';
import { nodeProxyVariables, proxyIn } from './environment.mjs';

const NAMES = new Set(['http_proxy', 'https_proxy', 'all_proxy', 'no_proxy', 'node_use_env_proxy']);

export function sameProxy(a, b) {
  const said = (proxy) => JSON.stringify(Object.entries(proxyIn(proxy)).sort(([x], [y]) => (x < y ? -1 : 1)));
  return said(a) === said(b);
}

/** `env` with `proxy` (variables, {} for none) in place of the one it had; the same object. */
export function putProxy(env, proxy) {
  for (const name of Object.keys(env)) if (NAMES.has(name.toLowerCase())) delete env[name];
  return Object.assign(env, proxy);
}

let undo;
/** This process's own requests, fetch's and node:http's, through `proxy` from now on; those under way end as they began. */
export function followProxy(proxy) {
  undo?.();
  undo = undefined;
  const value = (name) => Object.entries(proxy).find(([key, v]) => key.toLowerCase() === name && v)?.[1];
  const all = value('all_proxy');
  const address = (at) => (at ? (at.includes('://') ? at : `http://${at}`).replace(/^socks5h:/i, 'socks5:') : '');
  const HTTP_PROXY = address(value('http_proxy') || all);
  const HTTPS_PROXY = address(value('https_proxy') || all || value('http_proxy'));
  if (!HTTP_PROXY && !HTTPS_PROXY) return;
  const { NO_PROXY } = nodeProxyVariables({ HTTP_PROXY, HTTPS_PROXY, NO_PROXY: value('no_proxy') });
  undo = http.setGlobalProxyFromEnv({ ...(HTTP_PROXY ? { HTTP_PROXY } : {}), ...(HTTPS_PROXY ? { HTTPS_PROXY } : {}), NO_PROXY });
}
