// @ts-check
import { ask, signInFirst } from './community-share.mjs';
import { HttpError } from './http.mjs';

// Never forward arbitrary URL fragments, management routes, queries, account keys or deadlines.
const contest = /^(film|whale|invite|share|promo|joint|contribute)$/;
/** @param {string[]} parts @param {string} method */
export function festivalRoute(parts, method) {
  const [area, event, entry, operation] = parts;
  if (parts.length === 1 && area && (
    (method === 'GET' && ['status', 'perks', 'screenings', 'wishes', 'results'].includes(area)) ||
    (method === 'POST' && ['gift', 'screenings', 'wishes'].includes(area))
  )) return area;
  if (area === 'contests' && event && contest.test(event)) {
    if (parts.length === 2 && (method === 'GET' || method === 'POST')) return area + '/' + event;
    if (entry && /^[a-zA-Z0-9_-]{1,100}$/.test(entry)) {
      if ((method === 'DELETE' && parts.length === 3) ||
          (method === 'POST' && parts.length === 4 && operation === 'claim')) return parts.join('/');
    }
  }
  throw new HttpError(404, 'Unknown festival request.');
}

/** @param {string[]} parts @param {string} method @param {unknown} data
 * @param {() => Promise<string | null>} identify @param {typeof fetch} [get] */
export async function festivalRequest(parts, method, data, identify, get) {
  const route = festivalRoute(parts, method);
  const publicRead = route === 'status' || route === 'results' || (route === 'wishes' && method === 'GET');
  const account = async () => {
    try { return await identify(); }
    catch (error) {
      if (error instanceof HttpError && error.status === 403) throw signInFirst();
      throw error;
    }
  };
  const key = route === 'results' || route === 'status' ? undefined : await account();
  if (!publicRead && !key) throw signInFirst();
  const result = await ask(method, '/v1/community/festival/' + route, {
    ...(route === 'status' ? { timeoutMs: 5000 } : {}),
    ...(key ? { key } : {}), ...(method === 'POST' ? { body: data } : {}), ...(get ? { fetch: get } : {}),
  });
  if (key && await account() !== key) throw signInFirst();
  if (!result || typeof result !== 'object') throw new HttpError(502, 'Missing festival response.');
  return result;
}
