/**
 * Linux updater mode and notify-only feed checking:
 *
 * - `.AppImage` (`APPIMAGE` set): full in-app self-update via `AppImageUpdater` reading `latest-linux.yml` or
 *   `beta-linux.yml`.
 * - `.deb` / unpacked Linux install (`APPIMAGE` unset): notify-only — fetches the channel feed to check whether a
 *   newer version exists (honoring `stagingPercentage` with a persistent install id) and opens the `.deb` URL listed
 *   in the feed (falling back to `openfilm.dev`). Never downloads installers or runs `dpkg`/`pkexec`.
 *
 * Pure Node (no Electron import), so unit tests exercise it directly under `node --test`.
 */
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isNewer } from './update-controller.mjs';

export const LINUX_DOWNLOAD_URL = 'https://openfilm.dev';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeHttpUrl(raw) {
  const value = String(raw ?? '').trim().replace(/\/+$/, '');
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return value;
  } catch {
    return null;
  }
}

/** Whether Linux updates self-install (`auto`, AppImage) or notify-only (`manual`, .deb and other installs). */
export function linuxUpdateMode({ platform = process.platform, env = process.env } = {}) {
  if (platform === 'linux' && !String(env.APPIMAGE ?? '').trim()) return 'manual';
  return 'auto';
}

/** Extract and validate the feed URL written into `resources/app-update.yml`. */
export function parseAppUpdateUrl(yaml) {
  const match = /^url:\s*['"]?([^\r\n'"]+)['"]?\s*$/m.exec(yaml ?? '');
  return match ? normalizeHttpUrl(match[1]) : null;
}

/** Extract the target `version:` string from an electron-builder Linux feed YAML. */
export function parseFeedVersion(yaml) {
  const match = /^version:\s*['"]?([^'"\s]+)['"]?\s*$/m.exec(yaml ?? '');
  return match?.[1] ?? null;
}

/** Extract `stagingPercentage:` from an electron-builder feed YAML, or `null` when absent. */
export function parseFeedStagingPercentage(yaml) {
  const match = /^stagingPercentage:\s*['"]?(-?\d+(?:\.\d+)?)['"]?\s*$/m.exec(yaml ?? '');
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : null;
}

/** Resolve the `.deb` download URL listed under `files:` in a Linux feed YAML against `baseUrl`. */
export function parseFeedDebUrl(yaml, baseUrl) {
  const base = normalizeHttpUrl(baseUrl);
  if (!base) return null;
  const filesBlock = /^files:\s*\r?\n((?:[ \t]+[^\r\n]*\r?\n?)*)/m.exec(yaml ?? '')?.[1] ?? '';
  for (const match of filesBlock.matchAll(/^[ \t]*-[ \t]+url:[ \t]*['"]?([^\r\n'"]+)['"]?[ \t]*$/gm)) {
    const entry = match[1].trim();
    if (!/\.deb(?:[?#].*)?$/i.test(entry)) continue;
    try {
      const normalized = normalizeHttpUrl(new URL(entry, `${base}/`).href);
      if (normalized) return normalized;
    } catch { /* ignore malformed entry */ }
  }
  return null;
}

/** Read or create a persistent install UUID in `dataDir` for deterministic staged rollouts. */
export function readStagingId(dataDir) {
  const file = join(dataDir, '.updaterId');
  try {
    const saved = readFileSync(file, 'utf8').trim();
    if (UUID_RE.test(saved)) return saved;
  } catch { /* first check */ }
  const created = randomUUID();
  try {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(file, created);
  } catch { /* keep in memory for this run */ }
  return created;
}

/**
 * Whether `stagingId` (a UUID) falls inside `stagingPercentage` (0–100), matching `electron-updater`'s
 * last-32-bit UUID bucket check.
 */
export function isStagingMatch(stagingPercentage, stagingId) {
  if (stagingPercentage == null) return true;
  const percentage = parseInt(String(stagingPercentage), 10);
  if (Number.isNaN(percentage)) return true;
  if (percentage <= 0) return false;
  if (percentage >= 100) return true;
  const hex = String(stagingId ?? '').replace(/-/g, '').slice(24, 32);
  if (hex.length !== 8) return true;
  return parseInt(hex, 16) / 0xffffffff < percentage / 100;
}

/**
 * Create a lightweight EventEmitter matching the subset of `electron-updater` events and properties used by
 * `createUpdateController` and `useUpdateChannel`, checking the YAML feed without downloading any package.
 */
export function createManualFeedUpdater({
  feedUrl,
  currentVersion,
  channel = 'latest',
  fetch = globalThis.fetch,
  timeoutMs = 15_000,
  dataDir = null,
  stagingId = null,
}) {
  const base = normalizeHttpUrl(feedUrl);
  if (!base) throw new Error('Invalid feed URL');

  let cachedStagingId = stagingId;
  const getStagingId = () => (cachedStagingId ??= dataDir ? readStagingId(dataDir) : randomUUID());

  const updater = new EventEmitter();
  updater.channel = channel === 'beta' ? 'beta' : 'latest';
  updater.allowDowngrade = false;
  updater.allowPrerelease = false;
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = false;
  updater.autoRunAppAfterInstall = false;
  updater.downloadUrl = null;

  const readFeed = async (selected) => {
    const file = selected === 'beta' ? 'beta-linux.yml' : 'latest-linux.yml';
    const response = await fetch(`${base}/${file}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      throw Object.assign(new Error(`Feed answered ${response.status}`), { statusCode: response.status });
    }
    return response.text();
  };

  updater.checkForUpdates = async () => {
    updater.downloadUrl = null;
    // The controller shares an in-flight check. If the channel changes while the feed loads,
    // discard its answer (including failures) and finish the check on the selected channel.
    let text;
    for (;;) {
      const selected = updater.channel;
      updater.emit('checking-for-update');
      try {
        text = await readFeed(selected);
      } catch (error) {
        if (selected !== updater.channel) continue;
        if (error?.statusCode) throw error;
        const code = error?.name === 'TimeoutError' ? 'ETIMEDOUT' : error?.code ?? error?.cause?.code;
        throw Object.assign(new Error(error?.message ?? 'Feed check failed'), code ? { code } : {});
      }
      if (selected === updater.channel) break;
    }
    const next = parseFeedVersion(text);
    if (!next) throw new Error('Feed has no version');
    const stagingPercentage = parseFeedStagingPercentage(text);
    const info = { version: next, ...(stagingPercentage == null ? {} : { stagingPercentage }) };
    if (isNewer(next, currentVersion) && isStagingMatch(stagingPercentage, getStagingId())) {
      updater.downloadUrl = parseFeedDebUrl(text, base) ?? LINUX_DOWNLOAD_URL;
      updater.emit('update-available', info);
    } else {
      updater.downloadUrl = null;
      updater.emit('update-not-available', info);
    }
    return { updateInfo: info };
  };

  return updater;
}
