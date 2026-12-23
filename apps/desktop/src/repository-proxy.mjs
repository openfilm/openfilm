/**
 * Only the app's GitHub and GitLab imports use this setting. Electron handles pasted
 * skill links, Studio handles Discover and project imports. Each owns its connections.
 */
import { createRequire } from 'node:module';
import { setRepositoryNetwork } from 'openfilm/repository-network';

const require = createRequire(import.meta.url);

// Accept a host and port, including bracketed IPv6. Never save userinfo, query strings
// or tokens pasted from a proxy provider. A system proxy remains in the environment.
export function repositoryProxy(value) {
  if (value?.mode === 'direct' || value?.mode === 'system') return { mode: value.mode };
  if (value?.mode !== 'manual' || typeof value.url !== 'string' || value.url.length > 1024) return null;
  const match = /^(?:(https?|socks5h?):\/\/)?(\[[0-9a-f:.]+\]|[^\s\x00-\x1f\x7f:@/?#%\\]+):(\d{1,5})\/?$/i.exec(value.url.trim());
  if (!match || !Number(match[3]) || Number(match[3]) > 65535) return null;
  try {
    const host = new URL(`http://${match[2]}`).hostname;
    if (!host) return null;
    const protocol = match[1]?.toLowerCase().replace('socks5h', 'socks5') ?? 'http';
    return { mode: 'manual', url: `${protocol}://${host}:${Number(match[3])}` };
  } catch { return null; }
}

function systemAddress(value) {
  if (!value) return '';
  return value.includes('://') ? value.replace(/^socks5h:/i, 'socks5:') : 'http://' + value;
}

export function repositoryTransport(setting, env) {
  const system = setting.mode === 'system';
  const gitEnv = {};
  let gitProxy;
  if (system) {
    for (const key of ['http_proxy', 'https_proxy', 'all_proxy', 'no_proxy']) {
      const value = env[key] || env[key.toUpperCase()];
      if (value) gitEnv[key] = gitEnv[key.toUpperCase()] = value;
    }
  } else {
    gitProxy = setting.mode === 'manual' ? setting.url.replace(/^socks5:/, 'socks5h:') : '';
    // An inherited NO_PROXY or global Git proxy must not override an explicit choice.
    for (const key of ['http_proxy', 'https_proxy', 'all_proxy', 'no_proxy']) {
      gitEnv[key] = gitEnv[key.toUpperCase()] = key === 'no_proxy' ? '' : gitProxy;
    }
  }
  let dispatcher;
  function connect() {
    const { Agent, EnvHttpProxyAgent, ProxyAgent } = require('undici');
    if (setting.mode === 'direct') return new Agent();
    if (setting.mode === 'manual') return new ProxyAgent({ uri: setting.url, proxyTunnel: true });
    const httpProxy = systemAddress(gitEnv.http_proxy || gitEnv.all_proxy);
    return new EnvHttpProxyAgent({
      httpProxy, httpsProxy: systemAddress(gitEnv.https_proxy || gitEnv.all_proxy) || httpProxy,
      noProxy: gitEnv.no_proxy || '', proxyTunnel: true,
    });
  }
  return {
    gitEnv, gitProxy,
    fetch: (url, options) => {
      dispatcher ??= connect();
      return require('undici').fetch(url, { ...options, dispatcher });
    },
    close: () => dispatcher?.close().catch(() => {}),
  };
}

let current;
export function configureRepositoryProxy(setting, env = process.env) {
  const previous = current;
  current = repositoryTransport(setting, env);
  setRepositoryNetwork(current);
  void previous?.close();
}

// A fixed, unauthenticated probe. Test the proposed setting without changing active downloads.
export async function testRepositoryProxy(value, env, timeout = 8000) {
  const setting = repositoryProxy(value);
  if (!setting) return 'invalid';
  const network = repositoryTransport(setting, env);
  const control = new AbortController();
  const timer = setTimeout(() => control.abort(), timeout);
  try {
    const check = async url => {
      const response = await network.fetch(url, {
        method: 'HEAD', signal: control.signal, redirect: 'manual', headers: { 'user-agent': 'OpenFilm-Studio' },
      });
      return response.ok;
    };
    const results = await Promise.all([
      check('https://api.github.com/'),
      check('https://raw.githubusercontent.com/openfilm/openfilm/main/README.md'),
    ]);
    return results.every(Boolean) ? 'ok' : 'failed';
  } catch {
    return 'failed';
  } finally {
    clearTimeout(timer);
    control.abort();
    void network.close();
  }
}
