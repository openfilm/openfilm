// @ts-check
/**
 * Where OpenFilm reads the Community: OpenFilm's service (openfilm.dev, the same address everywhere), and nowhere
 * else. The Community is OpenFilm's own: no repository stands in for it when the service cannot be reached.
 *
 * OPENFILM_COMMUNITY_URL names another service (a development one); so does an OPENFILM_API_URL of another service.
 */
import { serviceUrl } from './providers/common.mjs';

const GLOBAL = 'https://openfilm.dev';
/** How long the service is waited for. */
const EACH_MS = 6000;

/** OpenFilm's service to read the Community from, as a list of the one address. @returns {string[]} */
export function communityServices() {
  const set = process.env.OPENFILM_COMMUNITY_URL?.trim();
  if (set) return [set.replace(/\/+$/, '')];
  return [serviceUrl('API', GLOBAL).replace(/\/+$/, '')];
}

/** The service to ask for what an index entry names (a skill's files, a film's). */
export const communityService = () => communityServices()[0];

/**
 * The Community's index, from the first address that answers with one. Throws, saying what each answered, when none
 * does. @param {typeof fetch} [get] @param {{ signal?: AbortSignal, accept?: (raw: any) => boolean }} [options]
 * `accept`: what counts as one (an index of version 1 unless said)
 * @returns {Promise<{ raw: any, from: string }>}
 */
export async function fetchCommunityIndex(get = fetch, { signal, accept = (raw) => raw?.version === 1 && Array.isArray(raw.skills) } = {}) {
  /** @type {string[]} */
  const tried = [];
  for (const at of communityServices().map((b) => `${b}/v1/community/index`)) {
    try {
      const res = await get(at, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(EACH_MS)]) : AbortSignal.timeout(EACH_MS), headers: { accept: 'application/json' }, cache: 'no-store' });
      if (!res.ok) { tried.push(`${at}: ${res.status}`); continue; }
      const raw = await res.json();
      if (!accept(raw)) { tried.push(`${at}: not an index`); continue; }
      return { raw, from: at };
    } catch (e) {
      if (signal?.aborted) throw e;
      tried.push(`${at}: ${/** @type {Error} */ (e)?.message ?? e}`);
    }
  }
  throw new Error(`The Community's index could not be read (${tried.join('; ')}).`);
}
