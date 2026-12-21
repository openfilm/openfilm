// @ts-check
// Only a native menu click opens a page in another browser. The renderer
// never supplies an executable, command arguments or a profile path.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { isLocalHost } from './browser-policy.mjs';

/** @param {string} address */
export function profileAddress(address) {
  if (!address || address.length > 8192 || !URL.canParse(address)) return null;
  const url = new URL(address);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || isLocalHost(url.hostname)) return null;
  // The challenge and its callback belong to another browser session.
  if (url.hostname.replace(/\.$/, '') === 'accounts.google.com') return 'https://myaccount.google.com/';
  const sensitive = /^(?:code|access_token|id_token|refresh_token|assertion|oauth_token|state|token|samlresponse)$/i;
  const fragment = url.hash.slice(1);
  for (const params of [url.searchParams, new URLSearchParams(fragment), new URLSearchParams(fragment.slice(fragment.indexOf('?') + 1))]) {
    if ([...params.keys()].some((key) => sensitive.test(key))) return null;
  }
  return url.href;
}

/** @param {typeof process.platform} [platform] @param {NodeJS.ProcessEnv} [env] @param {(path:string) => boolean} [exists] */
export function installedBrowsers(platform = process.platform, env = process.env, exists = existsSync) {
  const targets = [];
  if (platform === 'win32') {
    const dirs = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA];
    for (const [name, exe] of [['Google Chrome', 'Google/Chrome/Application/chrome.exe'], ['Microsoft Edge', 'Microsoft/Edge/Application/msedge.exe']]) {
      const path = dirs.flatMap((root) => root ? [join(root, exe)] : []).find(exists);
      if (path) targets.push({ name, path });
    }
  } else if (platform === 'darwin') {
    for (const name of ['Google Chrome', 'Microsoft Edge']) {
      const path = '/Applications/' + name + '.app';
      if (exists(path)) targets.push({ name, path });
    }
  } else if (platform === 'linux') {
    for (const [name, path] of [['Google Chrome', '/usr/bin/google-chrome'], ['Microsoft Edge', '/usr/bin/microsoft-edge']]) {
      if (exists(path)) targets.push({ name, path });
    }
  }
  return targets;
}

/** @param {{name:string, path:string}} browser @param {string} address */
export async function launchProfile(browser, address) {
  const url = profileAddress(address);
  if (!url) throw new Error('Not a public web address');
  const mac = process.platform === 'darwin';
  await new Promise((resolve, reject) => {
    const child = spawn(mac ? '/usr/bin/open' : browser.path, mac ? ['-a', browser.path, url] : [url],
      { shell: false, stdio: 'ignore', detached: true });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(undefined); });
  });
}
