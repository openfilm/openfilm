// @ts-check
/**
 * Where OpenFilm reads the Community: OpenFilm's service (openfilm.dev, the same address everywhere), and nowhere
 * else. The Community is OpenFilm's own: no repository stands in for it when the service cannot be reached.
 *
 * OPENFILM_COMMUNITY_URL names another service (a development one); so does an OPENFILM_API_URL of another service.
 */
import { serviceUrl } from './providers/common.mjs';
import { serviceFetch } from './service-fetch.mjs';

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

/*
 * The index as last read from each address, with its tag (ETag): asked for again with it, the service answers 304 and
 * nothing more while it is the same (it renders its index at most once a minute), so reading it often costs a round
 * trip and no 40 KB. A read under way is joined by whoever asks meanwhile (the films and Discover read it as Studio
 * starts and as the Community opens), so it is asked once.
 */
/** @type {Map<string, { tag: string, raw: any }>} */
const lastRead = new Map();
/* the index's tag now, as the Community's stream said it (community-live.mjs); null while it is not heard */
/** @type {string | null} */
let told = null;

/**
 * The index's tag now, as the Community told it (null: not listening, or no longer). While it is the one read last,
 * the index is that one, with no request; another, it is read at an address of its own (`?v=<tag>`), which
 * Cloudflare's edge has kept for no one yet, so none is given the one before. @param {string | null} tag
 */
export function indexIs(tag) {
  told = typeof tag === 'string' && tag ? tag : null;
}

/** The index's tag now: as the Community said it, else as it was read last; null when neither is known. */
export function indexTag() {
  return told ?? [...lastRead.values()].at(-1)?.tag ?? null;
}

/** Whether the index read last is the one the Community said it is now. */
export function indexCurrent() {
  return [...lastRead.values()].some((r) => sameTag(r.tag, told));
}

/* a tag as compression on the way may have made it weak (W/"…"): the same index */
const sameTag = (/** @type {string | null | undefined} */ a, /** @type {string | null | undefined} */ b) => Boolean(a && b) && a?.replace(/^W\//, '') === b?.replace(/^W\//, '');
/** @type {Map<string, Promise<{ status: number, raw?: any }>>} */
const asking = new Map();

/** The index at `base`, as its answer says it (304: the one read last), one read at a time. @param {string} base @param {typeof fetch} get @param {AbortSignal} [signal] */
function readAt(base, get, signal) {
  const kept = lastRead.get(base);
  /* the one the Community said it is now: no need to ask */
  if (kept && sameTag(kept.tag, told)) return Promise.resolve({ status: 200, raw: kept.raw });
  const at = told ? `${base}?v=${encodeURIComponent(told)}` : base;
  const joined = asking.get(at);
  if (joined) return joinedOn(joined, signal);
  /* one asker giving up does not end a read others may have joined: it ends on its own clock, answered or not */
  const clock = AbortSignal.timeout(EACH_MS);
  const read = Promise.race([(async () => {
    const res = await get(at, { signal: clock, headers: { accept: 'application/json', ...(kept ? { 'if-none-match': kept.tag } : {}) }, cache: 'no-store' });
    if (res.status === 304 && kept) { await res.body?.cancel().catch(() => {}); return { status: 200, raw: kept.raw }; }
    if (!res.ok) { await res.body?.cancel().catch(() => {}); return { status: res.status }; }
    const raw = await res.json();
    const tag = res.headers.get('etag');
    if (tag && raw && typeof raw === 'object') lastRead.set(base, { tag, raw }); else lastRead.delete(base);
    return { status: 200, raw };
  })(), /** @type {Promise<never>} */ (new Promise((_, reject) => { clock.addEventListener('abort', () => reject(clock.reason), { once: true }); }))])
    .finally(() => { if (asking.get(at) === read) asking.delete(at); });
  asking.set(at, read);
  return joinedOn(read, signal);
}

/** A read under way, as one asker waits for it: given up on when its own signal is. @template T @param {Promise<T>} read @param {AbortSignal} [signal] */
function joinedOn(read, signal) {
  if (!signal) return read;
  return Promise.race([read, /** @type {Promise<never>} */ (new Promise((_, reject) => { if (signal.aborted) reject(signal.reason); else signal.addEventListener('abort', () => reject(signal.reason), { once: true }); }))]);
}

/**
 * The Community's index, from the first address that answers with one. Throws, saying what each answered, when none
 * does. @param {typeof fetch} [get] (OpenFilm's service over its kept connection unless said)
 * @param {{ signal?: AbortSignal, accept?: (raw: any) => boolean }} [options]
 * `accept`: what counts as one (an index of version 1 unless said)
 * @returns {Promise<{ raw: any, from: string }>}
 */
export async function fetchCommunityIndex(get = serviceFetch, { signal, accept = (raw) => raw?.version === 1 && Array.isArray(raw.skills) } = {}) {
  /** @type {string[]} */
  const tried = [];
  for (const at of communityServices().map((b) => `${b}/v1/community/index`)) {
    try {
      const { status, raw } = await readAt(at, get, signal);
      if (status !== 200) { tried.push(`${at}: ${status}`); continue; }
      if (!accept(raw)) { tried.push(`${at}: not an index`); continue; }
      return { raw: withoutDeleted(raw), from: at };
    } catch (e) {
      if (signal?.aborted) throw e;
      tried.push(`${at}: ${/** @type {Error} */ (e)?.message ?? e}`);
    }
  }
  throw new Error(`The Community's index could not be read (${tried.join('; ')}).`);
}

/* what the person deleted from here (community-share.mjs deleteWork), by its Community entry id, and until when it is
   left out: the service renders its index again at most once a minute, so an index read just after still names it */
const deleted = new Map();
const DELETED_MS = 5 * 60_000;

/**
 * Entries just deleted from here (`skill:owner/name`, `example:…`, `tutorial:…`): left out of the Community's index as
 * read here for a few minutes, so they go from every list at once, not a minute or more later.
 * @param {readonly string[]} entries @param {number} [now]
 */
export function forgetEntries(entries, now = Date.now()) {
  for (const id of entries) if (typeof id === 'string' && id) deleted.set(id, now + DELETED_MS);
}

/** Whether that entry was deleted from here a moment ago. @param {string} id @param {number} [now] */
export function deletedHere(id, now = Date.now()) {
  const until = deleted.get(id);
  if (until === undefined) return false;
  if (now < until) return true;
  deleted.delete(id);
  return false;
}

/** The index without what was deleted from here a moment ago (its skills, plugins and posts, its films). @param {any} raw */
function withoutDeleted(raw) {
  if (!deleted.size || !raw || typeof raw !== 'object') return raw;
  const now = Date.now();
  /** @param {string} kind @returns {(e: any) => boolean} */
  const kept = (kind) => (e) => !(e && typeof e.owner === 'string' && typeof e.name === 'string'
    && deletedHere(`${kind === 'code' ? (e.kind === 'tutorial' ? 'tutorial' : 'skill') : kind}:${e.owner}/${e.name}`, now));
  return {
    ...raw,
    ...(Array.isArray(raw.skills) ? { skills: raw.skills.filter(kept('code')) } : {}),
    ...(Array.isArray(raw.examples) ? { examples: raw.examples.filter(kept('example')) } : {}),
    ...(Array.isArray(raw.tutorials) ? { tutorials: raw.tutorials.filter(kept('tutorial')) } : {}),
  };
}
