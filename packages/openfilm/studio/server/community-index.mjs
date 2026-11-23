// @ts-check
/**
 * Where OpenFilm reads the Community: OpenFilm's service first (openfilm.dev, or for mainland China the address nearer
 * it, cn.openfilm.dev, with the other after it), then the Community's repository on GitHub, where it was read before
 * the service had it. The first that answers with an index is it; the one that answered is tried first next time.
 *
 * The region is the person's to choose (`communityRegion`: auto, global or cn); auto reads this computer's time zone.
 * OPENFILM_COMMUNITY_URL names one service alone (a development one); so does an OPENFILM_API_URL of another service.
 */
import { setSharedPref, sharedHome, sharedPref } from '../../src/locations.mjs';
import { serviceUrl } from './providers/common.mjs';

/** The Community's index on GitHub, as OpenFilm read it before its service had it. */
export const GITHUB_INDEX = 'https://raw.githubusercontent.com/openfilm/community/main/index.json';
const GLOBAL = 'https://openfilm.dev';
const CN = 'https://cn.openfilm.dev';
export const COMMUNITY_REGIONS = /** @type {const} */ (['auto', 'global', 'cn']);
/** How long one address is waited for before the next is asked. */
const EACH_MS = 6000;
/* mainland China's time zones */
const CHINA = new Set(['Asia/Shanghai', 'Asia/Chongqing', 'Asia/Chungking', 'Asia/Harbin', 'Asia/Urumqi', 'Asia/Kashgar', 'PRC']);

/** The region the person chose for the Community. @param {string} [home] @returns {'auto' | 'global' | 'cn'} */
export function communityRegion(home = sharedHome()) {
  const kept = sharedPref('communityRegion', home);
  return COMMUNITY_REGIONS.includes(/** @type {any} */ (kept)) ? /** @type {'auto' | 'global' | 'cn'} */ (kept) : 'auto';
}
/** @param {string} region @param {string} [home] */
export function setCommunityRegion(region, home = sharedHome()) {
  if (!COMMUNITY_REGIONS.includes(/** @type {any} */ (region))) throw new Error(`Not a region: ${region} (auto, global or cn).`);
  setSharedPref('communityRegion', region, home);
  answered = null;
}

/** Whether this computer is set to mainland China's time. */
function inChina() {
  try { return CHINA.has(Intl.DateTimeFormat().resolvedOptions().timeZone); } catch { return false; }
}

/* the service that answered last, tried first */
/** @type {string | null} */
let answered = null;

/** OpenFilm's services to read the Community from, in the order they are asked. @param {string} [home] @returns {string[]} */
export function communityServices(home = sharedHome()) {
  const set = process.env.OPENFILM_COMMUNITY_URL?.trim();
  if (set) return [set.replace(/\/+$/, '')];
  const own = serviceUrl('API', GLOBAL).replace(/\/+$/, '');
  if (own !== GLOBAL) return [own];
  const region = communityRegion(home);
  const order = region === 'cn' || (region === 'auto' && inChina()) ? [CN, GLOBAL] : [GLOBAL, CN];
  return answered && order.includes(answered) ? [answered, ...order.filter((b) => b !== answered)] : order;
}

/** The service to ask for what an index entry names (a skill's files, a film's): the one that answered last. */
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
      const base = services.find((b) => at.startsWith(`${b}/`));
      if (base) answered = base;
      return { raw, from: at };
    } catch (e) {
      if (signal?.aborted) throw e;
      tried.push(`${at}: ${/** @type {Error} */ (e)?.message ?? e}`);
    }
  }
  throw new Error(`The Community's index could not be read (${tried.join('; ')}).`);
}
