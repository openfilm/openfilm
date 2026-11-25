// @ts-check
/**
 * Where OpenFilm reads the Community: OpenFilm's service (openfilm.dev, the same address everywhere), then the
 * Community's repository on GitHub, where it was read before the service had it. The first that answers with an index
 * is it.
 *
 * OPENFILM_COMMUNITY_URL names another service (a development one); so does an OPENFILM_API_URL of another service.
 */
import { serviceUrl } from './providers/common.mjs';

/** The Community's index on GitHub, as OpenFilm read it before its service had it. */
export const GITHUB_INDEX = 'https://raw.githubusercontent.com/openfilm/community/main/index.json';
const GLOBAL = 'https://openfilm.dev';
/** How long one address is waited for before the next is asked. */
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
 * does. @param {typeof fetch} [get] @param {{ signal?: AbortSignal, github?: boolean, accept?: (raw: any) => boolean }} [options]
 * `github`: false leaves the repository out; `accept`: what counts as one (an index of version 1 unless said)
 * @returns {Promise<{ raw: any, from: string }>}
 */
export async function fetchCommunityIndex(get = fetch, { signal, github = true, accept = (raw) => raw?.version === 1 && Array.isArray(raw.skills) } = {}) {
  const services = communityServices();
  /** @type {string[]} */
  const tried = [];
  for (const at of [...services.map((b) => `${b}/v1/community/index`), ...(github ? [GITHUB_INDEX] : [])]) {
    try {
      const url = new URL(at);
      /* past any cache between (GitHub's raw files are cached for minutes): what the index says now */
      if (at === GITHUB_INDEX) url.searchParams.set('read', String(Date.now()));
      const res = await get(url.href, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(EACH_MS)]) : AbortSignal.timeout(EACH_MS), headers: { accept: 'application/json' }, cache: 'no-store' });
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
