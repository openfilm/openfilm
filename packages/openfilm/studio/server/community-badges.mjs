// @ts-check
import { ask } from './community-share.mjs';
import { HttpError } from './http.mjs';
import { serviceUrl } from './providers/common.mjs';
import { serviceFetch } from './service-fetch.mjs';

/** Studio never accepts a destination, an award, or an owner id from a display request.
 * @param {string | null} who */
function profile(who) {
  if (who !== null && !/^[a-z0-9][a-z0-9_-]{0,38}$/i.test(who)) throw new HttpError(400, 'Invalid creator.');
  return who?.toLowerCase();
}

/** @param {unknown} ids @returns {ids is string[]} */
function distinctIds(ids) {
  return Array.isArray(ids) && new Set(ids).size === ids.length &&
    ids.every(id => typeof id === 'string' && /^[a-z][a-z0-9]{0,25}$/.test(id));
}

/** @param {string} key @param {string | null} who @param {unknown} changes @param {typeof fetch} [get] */
export function creatorBadges(key, who, changes, get = serviceFetch) {
  const creator = profile(who);
  if (changes !== undefined) {
    const pins = /** @type {any} */ (changes)?.pinned;
    if (creator || !distinctIds(pins) || Object.keys(/** @type {object} */ (changes)).length !== 1) {
      throw new HttpError(400, 'Invalid profile selection.');
    }
    return ask('PUT', '/v1/community/badges', { key, body: { pinned: pins }, fetch: get });
  }
  return ask('GET', creator ? `/v1/community/profiles/${creator}/badges` : '/v1/community/badges', { key, fetch: get });
}

/** Only the account service knows which awards are new. Acknowledging one cannot grant it.
 * @param {string} key @param {unknown} changes @param {typeof fetch} [get] */
export async function badgeInbox(key, changes, get = serviceFetch) {
  const path = '/v1/community/badges/inbox';
  if (changes !== undefined) {
    if (!changes || typeof changes !== 'object' || !('ids' in changes) || Object.keys(changes).length !== 1 ||
        !distinctIds(changes.ids) || !changes.ids.length) {
      throw new HttpError(400, 'Invalid badge acknowledgment.');
    }
    const answer = await ask('PUT', path, { key, body: { ids: changes.ids }, fetch: get });
    if (answer?.ok !== true) throw new HttpError(502, 'Missing badge acknowledgment.');
    return { ok: true };
  }
  const answer = await ask('GET', path, { key, fetch: get });
  const { badges, cards } = answer ?? {};
  if (!Array.isArray(badges) || !Array.isArray(cards) || badges.length !== cards.length) {
    throw new HttpError(502, 'Incomplete badge inbox.');
  }
  const ids = badges.map(b => b?.id);
  const designs = cards.map(c => c?.id);
  if (!distinctIds(ids) || !distinctIds(designs) || !ids.every(id => designs.includes(id))) {
    throw new HttpError(502, 'Invalid badge inbox.');
  }
  return { badges, cards };
}

/** @param {string} key @param {string | null} who @param {string} file @param {typeof fetch} [get] */
export async function creatorBadgeArt(key, who, file, get = serviceFetch) {
  const creator = profile(who);
  if (!/^[a-z][a-z0-9]{0,25}(?:\.glb|(?:-sm|-back)?\.webp)$/.test(file)) throw new HttpError(404, 'Unknown artwork.');
  const url = serviceUrl('API', 'https://openfilm.dev') + '/v1/community/badge-art/' + file;
  const type = file.endsWith('.glb') ? 'model/gltf-binary' : 'image/webp';
  const res = await get(creator ? url + '?who=' + creator : url, {
    headers: { authorization: 'Bearer ' + key }, redirect: 'error', signal: AbortSignal.timeout(20000),
  });
  if (!res.ok || res.headers.get('content-type')?.split(';')[0] !== type) {
    await res.body?.cancel();
    throw new HttpError(404, 'Badge artwork unavailable.');
  }
  return { type, data: Buffer.from(await res.arrayBuffer()) };
}
