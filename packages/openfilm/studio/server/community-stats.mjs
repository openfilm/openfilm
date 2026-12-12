// @ts-check
/**
 * How many people use each community item: openfilm.dev's anonymous counts (internal/community.md), read at most every
 * ten minutes, and one more counted when an item listed by OpenFilm's community is installed. What is sent is the item's
 * uid alone: nothing of the person, their computer or their projects. OPENFILM_NO_STATS turns both off; a count that
 * cannot be read or sent is let go (none shows).
 */
import { join } from 'node:path';
import { UID as RULED_UID } from '../../src/plugin-rules.mjs';
import { keptJson } from './community-kept.mjs';
import { serviceFetch } from './service-fetch.mjs';

const STATS_URL = () => process.env.OPENFILM_COMMUNITY_STATS || 'https://openfilm.dev/v1/community/stats';
const INSTALLS_URL = () => process.env.OPENFILM_COMMUNITY_INSTALLS || 'https://openfilm.dev/v1/community/installs';
const FRESH_MS = 10 * 60 * 1000;
/* a uid, as every uid is (src/plugin-rules.mjs) */
const UID = RULED_UID;

/** @type {{ at: number, stats: Record<string, { installs: number }>, read?: boolean }} `read`: read once at least */
let seen = { at: 0, stats: {} };
/** @type {ReturnType<typeof keptJson> | null} */
let keeping = null;

/** Only counts of uids, each a whole number. @param {unknown} stats @returns {Record<string, { installs: number }>} */
const countsOf = (stats) => Object.fromEntries(Object.entries(stats && typeof stats === 'object' ? stats : {})
  .filter(([uid, v]) => UID.test(uid) && Number.isSafeInteger(v?.installs) && v.installs >= 0)
  .map(([uid, v]) => [uid, { installs: v.installs }]));

/**
 * The counts read kept in `folder` (community-kept.mjs), from now on and from the last run: those kept then answered
 * at once until read again. The write still waiting written, as Studio closes: the function it answers.
 * @param {string} folder @returns {() => Promise<void>}
 */
export function keepStatsIn(folder) {
  const kept = keptJson(join(folder, 'community-stats.json'));
  keeping = kept;
  const saved = /** @type {{ stats?: unknown } | null} */ (kept.read());
  if (!seen.read && saved?.stats) seen = { at: 0, stats: countsOf(saved.stats), read: true };
  return () => kept.flush();
}

/** The counts by uid (what was read last when it cannot be read now; none: nothing). @param {{ fetch?: typeof fetch }} [options] */
export async function communityStats({ fetch: get = serviceFetch } = {}) {
  if (process.env.OPENFILM_NO_STATS) return {};
  if (Date.now() - seen.at < FRESH_MS) return seen.stats;
  const read = readStats(get);
  /* read before: answered at once, read again behind */
  return seen.read ? seen.stats : read;
}

/** @param {typeof fetch} get */
async function readStats(get) {
  seen = { ...seen, at: Date.now() };
  try {
    const res = await get(STATS_URL(), { signal: AbortSignal.timeout(5000), headers: { accept: 'application/json' } });
    const body = res.ok ? await res.json() : null;
    const stats = body && typeof body.stats === 'object' && body.stats ? body.stats : null;
    if (stats) {
      seen.stats = countsOf(stats);
      seen.read = true;
      keeping?.write({ stats: seen.stats });
    }
  } catch { /* not now: what was read before */ }
  return seen.stats;
}

/** One more install of an item counted, sent and not waited on. @param {string} uid @param {{ fetch?: typeof fetch }} [options] */
export function countInstall(uid, { fetch: get = serviceFetch } = {}) {
  if (process.env.OPENFILM_NO_STATS || !UID.test(uid)) return;
  void get(INSTALLS_URL(), { method: 'POST', signal: AbortSignal.timeout(5000), headers: { 'content-type': 'application/json' }, body: JSON.stringify({ uid }) }).catch(() => {});
}
