/**
 * Online release preflight. Inspect the URLs written to SOURCE, including
 * the published SHA-256 values. Offline tests and installer verification
 * separately cover the checked-in records and packaged files.
 */
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { ffmpegAssets, ffmpegDownloadable, sourceNote } from '../src/ffmpeg-runtime.mjs';
import { shellInfo } from './media-notices.mjs';

const targets = ['darwin-arm64', 'darwin-x64', 'linux-x64', 'win32-x64', 'win32-arm64'];
const guide = readFileSync(new URL('../../../docs/media-sources.md', import.meta.url), 'utf8');

async function request(url, method) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, { method, signal: AbortSignal.timeout(30000) });
      if (response.ok) return method === 'GET' ? await response.json() : undefined;
      await response.body?.cancel();
      throw new Error(`HTTP ${response.status}`);
    } catch (error) {
      if (attempt >= 2) throw new Error(`Media release check failed for ${url}: ${error.message}`, { cause: error });
      await delay(1000 * (attempt + 1));
    }
  }
}

export async function checkSources(check = request) {
  const links = new Set([...guide.matchAll(/\]\((https:\/\/[^)]+)\)/g)].map(match => match[1]));
  const releases = new Map();
  for (const key of targets) {
    const [platform, arch] = key.split('-');
    const browser = shellInfo(platform, arch).source;
    const note = ffmpegDownloadable(platform, arch) ? sourceNote(key) : '';
    for (const url of (browser + note).match(/https:\/\/\S+/g)) links.add(url);
    if (!note) continue;
    for (const { url, sha256 } of ffmpegAssets(key)) {
      const assetPath = new URL(url).pathname;
      const [, repo, tag] = assetPath.match(/^\/(.+)\/releases\/download\/([^/]+)\/[^/]+$/) ?? [];
      if (!repo || !links.has(url)) throw new Error(`Missing or invalid FFmpeg asset URL for ${key}`);
      const api = `https://api.github.com/repos/${repo}/releases/tags/${tag}`;
      if (!releases.has(api)) releases.set(api, await check(api, 'GET'));
      const asset = releases.get(api).assets.find(file => file.browser_download_url === url);
      if (asset?.digest !== `sha256:${sha256}`) throw new Error(`Check the original asset and SHA-256 of ${url}`);
      links.delete(url); // verified against the published asset list
    }
  }
  // The checked-out guide can be newer than the copy on the default branch.
  links.delete('https://github.com/openfilm/openfilm/blob/main/docs/media-sources.md');
  links.delete('https://github.com/openfilm/openfilm/issues/new');
  const urls = [...links];
  for (let i = 0; i < urls.length; i += 4) {
    await Promise.all(urls.slice(i, i + 4).map(url => check(url, 'HEAD')));
  }
  return `Checked ${releases.size} FFmpeg release manifests and ${urls.length} upstream links.`;
}

if (import.meta.main) console.log(await checkSources());
