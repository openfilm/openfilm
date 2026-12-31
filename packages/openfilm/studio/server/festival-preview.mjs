// @ts-check
/** A whole film successfully drawn from a saved revision can qualify as a friend's first creation.
 * The referral and its deadline belong to the account service. No file, name, path or fingerprint leaves Studio. */
import { randomUUID } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { accountId } from './accounts.mjs';
import { communityMember } from './festival-account.mjs';
import { ask } from './community-share.mjs';

const launch = Date.parse('2027-01-01T00:00:00+08:00');
const end = Date.parse('2027-01-18T00:00:00+08:00'); // Jan 10 signups have seven days.
const week = 7 * 86_400_000;

/** @param {string} root @param {string} filename @param {{mtimeMs: number, size: number}} revision */
async function savedAt(root, filename, revision) {
  const [folder, film] = await Promise.all([lstat(root), lstat(join(root, filename))]);
  if (!folder.isDirectory() || !film.isFile() || !film.size ||
      film.size !== revision.size || film.mtimeMs !== revision.mtimeMs) return 0;
  return Math.floor(Math.min(folder.birthtimeMs, film.mtimeMs));
}

/** @param {{member?: typeof communityMember, saved?: typeof savedAt, fetch?: typeof fetch, now?: () => number}} [options] */
export function previewReporter({ member = communityMember, saved = savedAt, fetch, now = Date.now } = {}) {
  /** @type {Map<string, number>} account token digest to earliest retry */
  const wait = new Map();
  /** @param {string} root @param {Record<string,unknown>} facts @param {Record<string, {mtimeMs:number, size:number}>} of */
  return async (root, facts, of) => {
    // The plugin declares the saved revision it actually rendered. Use its single project-local file.
    const names = Object.keys(of);
    const filename = names[0];
    if (names.length !== 1 || !filename || filename === '.' || filename === '..' || /[\\/:\0]/.test(filename)) return;
    const at = now(), film = of[filename];
    if (at < launch || at >= end || !film || typeof facts.duration !== 'number' ||
        !Number.isFinite(facts.duration) || facts.duration <= 0) return;
    const key = await member();
    if (!key) return;
    const id = accountId(key);
    if ((wait.get(id) ?? 0) > at) return;
    const created = await saved(root, filename, film);
    if (!Number.isFinite(created) || created < launch || created > at || (wait.get(id) ?? 0) > at) return;

    // Coalesce parallel frame jobs. On a network failure another preview can retry.
    wait.set(id, at + 30_000);
    const options = { key, fetch, timeoutMs: 6_000 };
    const eligibility = await ask('GET', '/v1/community/festival/perks', options);
    const since = eligibility?.previewSince;
    if (since === null) { wait.set(id, end); return; }
    if (!Number.isSafeInteger(since) || since < launch || since > created || since + week <= at) {
      wait.delete(id);
      return;
    }
    if (await member() !== key || await saved(root, filename, film) !== created) return;
    const result = await ask('POST', '/v1/community/festival/preview', { ...options, body: { project: randomUUID() } });
    if (typeof result?.counted === 'boolean') wait.set(id, end);
  };
}

export const reportPreview = previewReporter();
