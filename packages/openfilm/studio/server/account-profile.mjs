// @ts-check
/**
 * Who the OpenFilm account is, for Settings → General → Account: its name and picture as the website shows them,
 * read with the key this computer holds (GET <service>/api/desktop/profile), and each other account's signed in here
 * (accounts.mjs) with its own. Kept ten minutes per key, a failure a minute; a temporary failure keeps the last profile
 * for the same key.
 * Changing them is the website's: Studio only shows them.
 */
import { serviceUrl } from './providers/common.mjs';

/** @typedef {{ name: string | null, avatar: string | null }} AccountProfile */

/** by key: the last profile read, until when it is kept (the accounts signed in here: a few) */
/** @type {Map<string, { url: string, until: number, profile: AccountProfile | null }>} */
const kept = new Map();
/** @type {Map<string, { url: string, promise: Promise<AccountProfile | null> }>} */
const asking = new Map();
const KEPT = 16;
const profileUrl = () => `${serviceUrl('API', 'https://openfilm.dev')}/api/desktop/profile`;

/** Drop the cached profile and prevent a late read from putting it back. */
export function forgetAccountProfile(/** @type {string} */ key) {
  kept.delete(key);
  asking.delete(key);
}

/** The last profile for a credential, available while the cloud is being asked again. */
export function lastAccountProfile(/** @type {string} */ key) {
  const had = kept.get(key);
  return had && had.url === profileUrl() ? had.profile : null;
}

/**
 * The name and picture in the service's answer: its own `name` and `avatarUrl`, else (an older service) the name from
 * its parts and the picture only when the person added one. A picture is only an https address.
 * @param {any} body
 * @returns {AccountProfile | null}
 */
export function shownProfile(body) {
  const user = body?.user;
  if (!user || typeof user !== 'object') return null;
  const text = (/** @type {unknown} */ v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const email = text(user.primaryEmailAddress?.emailAddress);
  const name = text(user.name) ?? text(user.fullName) ?? ([text(user.firstName), text(user.lastName)].filter(Boolean).join(' ') || null)
    ?? text(user.username) ?? (email ? email.split('@')[0] || null : null);
  const picture = text(user.avatarUrl) ?? (user.hasImage === true ? text(user.imageUrl) : null);
  return { name, avatar: picture && /^https:\/\//i.test(picture) ? picture : null };
}

/**
 * @param {string} key
 * @param {{ fetch?: typeof fetch, now?: number }} [options]
 * @returns {Promise<AccountProfile | null>}
 */
export async function accountProfile(key, { fetch: fetchImpl = fetch, now = Date.now() } = {}) {
  const url = profileUrl();
  const had = kept.get(key);
  if (had && had.url === url && now < had.until) return had.profile;
  const going = asking.get(key);
  if (going && going.url === url) return going.promise;
  const previous = lastAccountProfile(key);
  const promise = (async () => {
    let profile = null;
    let revoked = false;
    try {
      const response = await fetchImpl(url, {
        headers: { authorization: `Bearer ${key}` }, redirect: 'error', signal: AbortSignal.timeout(3000),
      });
      revoked = response.status === 401;
      profile = response.ok ? shownProfile(await response.json().catch(() => null)) : null;
    } catch { /* not reachable now: asked again in a minute */ }
    const shown = profile ?? (revoked ? null : previous);
    return { profile: shown, until: now + (profile ? 10 * 60_000 : 60_000) };
  })().then((result) => {
    if (asking.get(key)?.promise === promise) {
      kept.delete(key);
      kept.set(key, { url, ...result });
      /* the oldest read goes first: an account signed out of is not asked for again */
      for (const old of kept.keys()) { if (kept.size <= KEPT) break; kept.delete(old); }
    }
    return result.profile;
  }).finally(() => { if (asking.get(key)?.promise === promise) asking.delete(key); });
  asking.set(key, { url, promise });
  return promise;
}
