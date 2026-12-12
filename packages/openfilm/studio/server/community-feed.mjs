// @ts-check
/**
 * The Community's films and posts past what its index carries, a page at a time (OpenFilm's service: GET
 * /v1/community/feed). The index carries all of them while there are a hundred or fewer of each, and once there are
 * more, the newest and those put forward, saying how many there are in all (`more`, examples.mjs listMore). A page is
 * asked at the index's own address (`v`, its tag as the Community said it), so Cloudflare's edge gives one of the same
 * index; each film and post on it is read as the index's are (examples.mjs readExamples, readTutorials), so a list
 * shows them as it shows those.
 *
 *   readFeed(query)   `{ items, next, total }` of the films or posts `query` asks (kind, sort, within, board, owner,
 *                     category, spoken, model, cursor, limit, or ids); throws a FeedError (400) for one asked wrongly
 */
import { communityService, indexTag } from './community-index.mjs';
import { readExamples, readTutorials } from './examples.mjs';
import { serviceFetch } from './service-fetch.mjs';

/** What a page may be asked by, and what each may be: as the service reads them (community-feed.ts readFeedQuery). */
const ASKED = {
  kind: /^(?:films|posts)$/, sort: /^(?:new|hot|top)$/, within: /^(?:week|month|year|all)$/, board: /^[a-z][a-z-]{0,29}$/,
  owner: /^[a-z0-9][\w-]{0,38}$/i, category: /^[\w-]{1,30}$/, spoken: /^(?:none|[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?)$/,
  /* a model the films were made with, as it is written (one line, at most 40 characters) */
  model: /^[^\p{Cc}\p{Cf}]{1,40}$/u,
  cursor: /^\d{1,6}$/, limit: /^(?:[1-9]|[1-4]\d|50)$/, ids: /^(?:(?:example|tutorial):[a-z0-9][\w.-]{0,99}\/[a-z0-9][\w.-]{0,99},?){1,50}$/i,
};

export class FeedError extends Error {
  status = 400;
}

/**
 * A page of the Community's films or posts, as `query` asks (URLSearchParams of what the editor asked; at most fifty, as
 * a list here reads them: readExamples takes fifty).
 * @param {URLSearchParams} query
 * @param {{ fetch?: typeof fetch, base?: () => string, tag?: () => string | null }} [o]
 * @returns {Promise<{ items: unknown[], next: string | null, total: number }>}
 */
export async function readFeed(query, { fetch: get = serviceFetch, base = communityService, tag = indexTag } = {}) {
  const asked = new URLSearchParams();
  for (const [name, value] of query) {
    const rule = /** @type {Record<string, RegExp>} */ (ASKED)[name];
    if (!rule) continue;
    if (!rule.test(value)) throw new FeedError(`${name}: not one a page is asked by`);
    asked.set(name, value);
  }
  const kind = asked.get('kind');
  if (!kind) throw new FeedError('kind: films or posts');
  if (!asked.has('limit') && !asked.has('ids')) asked.set('limit', '30');
  const v = tag();
  if (v) asked.set('v', v);
  const res = await get(`${base()}/v1/community/feed?${asked}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw Object.assign(new Error(`OpenFilm's service answered ${res.status}`), { status: res.status === 404 ? 404 : 502 });
  }
  const page = /** @type {{ items?: unknown, next?: unknown, total?: unknown }} */ (await res.json());
  const raw = Array.isArray(page.items) ? page.items.slice(0, 50) : [];
  return {
    items: kind === 'films' ? readExamples({ examples: raw }) : readTutorials({ tutorials: raw }),
    next: typeof page.next === 'string' && /^\d{1,6}$/.test(page.next) ? page.next : null,
    total: Number.isInteger(page.total) ? /** @type {number} */ (page.total) : 0,
  };
}
