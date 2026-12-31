// @ts-check
/** Only the current account's private originals. The viewer itself uses public, downsampled faces. */
import { ask, signInFirst } from './community-share.mjs';
import { HttpError } from './http.mjs';
import { serviceUrl } from './providers/common.mjs';
import { serviceFetch } from './service-fetch.mjs';

const names = new Set(['prelude', 'premiere', 'ambassador', 'makers']);
const files = /^(prelude|premiere|ambassador|makers)(?:\.glb|(?:-back)?\.webp)$/;
const missing = () => new HttpError(404, 'Badge not available for this account.');

/** A desktop account header selects neither the owner nor a remote URL. The service checks possession on
 * every download, even after a collection response succeeds. No public profile or preview fallback.
 * @param {string[]} parts @param {string} method @param {() => Promise<string | null>} identify
 * @param {typeof fetch} [get] */
export async function festivalBadges(parts, method, identify, get = serviceFetch) {
  const file = parts[0];
  if (method !== 'GET' || (parts.length && (parts.length !== 1 || !file || !files.test(file)))) throw missing();
  const key = await identify();
  if (!key) throw signInFirst();
  if (!file) {
    const { badges } = await ask('GET', '/v1/community/badges', { key, fetch: get }) ?? {};
    if (await identify() !== key) throw signInFirst();
    if (!Array.isArray(badges)) throw new HttpError(502, 'Invalid collection response.');
    return { badges: badges.map(badge => badge?.id).filter(id => names.has(id)) };
  }

  const url = serviceUrl('API', 'https://openfilm.dev') + '/v1/community/badge-art/' + file;
  const type = file.endsWith('.glb') ? 'model/gltf-binary' : 'image/webp';
  const response = await get(url, {
    headers: { authorization: 'Bearer ' + key }, redirect: 'error', signal: AbortSignal.timeout(20000),
  });
  if (response.status !== 200 || response.headers.get('content-type')?.split(';')[0] !== type) {
    await response.body?.cancel();
    if (response.status === 401) throw signInFirst();
    throw missing();
  }
  const data = Buffer.from(await response.arrayBuffer());
  if (await identify() !== key) throw signInFirst();
  if (!data.length) throw missing();
  return { type, file, data };
}
