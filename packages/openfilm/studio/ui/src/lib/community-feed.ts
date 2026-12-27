/**
 * The Community's films and posts past what its index carries. The index carries all of them while there are a
 * hundred or fewer of each; past that, the newest (`head`) and those put forward, and says how many there are in all
 * (Studio's GET examples and community/tutorials give it as `more`). The rest are read a page at a time from the
 * Community's feed (Studio: GET community/feed), as a list reaches them:
 *
 *   moreFilms()            the Films page at its end: the next films, the newest first, past the head
 *   usePostPages(…)        the Posts page while there are more posts than the index carries: every post past the pins
 *                          in the Community's own order (hot, new, top within a while), a page at a time
 *   byOwner(kind, name)    a maker's page: all of theirs
 *   byIds(kind, ids)       what a search found
 *
 * What is read is kept for every list (withExtra: sourcesApi.examples, useArticles), and the lists read again
 * (listsGrew); a change to what the Community lists starts it all anew, its order and pages being another.
 */
import * as React from 'react';
import { listsGrew, onCommunityChange, useCommunityIndexEra } from './community-live.ts';
import type { Example } from './project-sources';
import type { CommunityTutorial, PostSort, TopWithin } from './community-tutorials';

export type FeedKind = 'films' | 'posts';
export interface FeedAsk {
  kind: FeedKind; sort?: PostSort; within?: TopWithin; board?: string | null; owner?: string;
  ids?: readonly string[]; cursor?: string | null; limit?: number;
}
export interface FeedPage<T> { items: T[]; next: string | null; total: number }
type ItemOf<K extends FeedKind> = K extends 'films' ? Example : CommunityTutorial;

/** What Studio answers at `/api/<path>`; its error said when it refuses. */
async function call<T>(path: string): Promise<T> {
  const res = await fetch(`/api/${path}`);
  const body = await res.json().catch(() => ({})) as T & { error?: string };
  if (!res.ok) throw new Error(String(body.error ?? `Studio answered ${res.status}`));
  return body;
}

/** A page as Studio reads it from the Community. */
export const feedApi = {
  page: <T>(ask: FeedAsk): Promise<FeedPage<T>> => {
    const q = new URLSearchParams({ kind: ask.kind });
    if (ask.sort) q.set('sort', ask.sort);
    if (ask.within && ask.sort === 'top') q.set('within', ask.within);
    if (ask.board) q.set('board', ask.board);
    if (ask.owner) q.set('owner', ask.owner);
    if (ask.ids) q.set('ids', ask.ids.join(','));
    if (ask.cursor) q.set('cursor', ask.cursor);
    if (ask.limit && !ask.ids) q.set('limit', String(ask.limit));
    return call<FeedPage<T>>(`community/feed?${q}`);
  },
};

/* how many there are in all of each, and how many of the newest the index carries; none while it carries them all */
let totals: { films?: number; posts?: number; head: number } = { head: 0 };

/**
 * What Studio said of how many there are past the index (`more` beside the films or the posts it gave): kept, so the
 * lists know there is more to read. @param more `{ films?, posts?, head }`, absent while the index carries them all
 */
export function heardTotals(kind: FeedKind, more: { films?: number; posts?: number; head?: number } | null | undefined): void {
  const total = kind === 'films' ? more?.films : more?.posts;
  totals = { ...totals, [kind]: typeof total === 'number' ? total : undefined, head: more?.head ?? (more ? totals.head : 0) };
  heard.add(kind);
  /* a maker's page opened before it was known */
  for (const key of [...waitingOwners]) {
    const [k, owner] = key.split('\n') as [FeedKind, string];
    if (k !== kind) continue;
    waitingOwners.delete(key);
    void byOwner(k, owner);
  }
}
/* the kinds whose totals were heard, and the makers whose pages asked before */
const heard = new Set<FeedKind>();
const waitingOwners = new Set<string>();

/** Whether there are more of `kind` than the index carries. */
export const pastHead = (kind: FeedKind): boolean => totals.head > 0 && (totals[kind] ?? 0) > totals.head;

/* those read past the head, by key, for every list */
const extra = { films: new Map<string, Example>(), posts: new Map<string, CommunityTutorial>() };
const filmKey = (f: Example) => f.id;
const postKey = (p: CommunityTutorial) => `${p.owner}/${p.name}`.toLowerCase();

function add<K extends FeedKind>(kind: K, items: readonly ItemOf<K>[]): number {
  let added = 0;
  for (const item of items) {
    const key = kind === 'films' ? filmKey(item as Example) : postKey(item as CommunityTutorial);
    const map = extra[kind] as Map<string, ItemOf<K>>;
    if (!map.has(key)) added += 1;
    map.set(key, item);
  }
  if (added) listsGrew();
  return added;
}

/** A list as read, with those read past the head that it lacks after it. */
export function withExtra<K extends FeedKind>(kind: K, list: readonly ItemOf<K>[]): ItemOf<K>[] {
  const map = extra[kind] as Map<string, ItemOf<K>>;
  if (!map.size) return list as ItemOf<K>[];
  const keyOf = (item: ItemOf<K>) => (kind === 'films' ? filmKey(item as Example) : postKey(item as CommunityTutorial));
  const have = new Set(list.map(keyOf));
  return [...list, ...[...map.values()].filter((item) => !have.has(keyOf(item)))];
}

/* the newest films past the head: where the next page begins ('end': none left) */
let filmsCursor: string | null = null;
let filmsReading: Promise<void> | null = null;

/** Whether the Films page has more to read at its end. */
export const filmsLeft = (): boolean => pastHead('films') && filmsCursor !== 'end';

/** The next films, the newest first, past those the index carries (its newest are its head). */
export function moreFilms(): Promise<void> {
  if (!filmsLeft()) return Promise.resolve();
  const started = generation;
  filmsReading ??= feedApi.page<Example>({ kind: 'films', sort: 'new', cursor: filmsCursor ?? String(totals.head), limit: 30 })
    .then((page) => {
      if (generation !== started) return;
      filmsCursor = page.next ?? 'end';
      add('films', page.items);
    }, () => { /* asked again at the end next time */ })
    .finally(() => { if (generation === started) filmsReading = null; });
  return filmsReading;
}

/* a maker's, and what a search found, read once each while the Community's list is the same */
const owners = new Map<string, Promise<void>>();
const asked = new Set<string>();

/** All of a maker's films or posts, past those the index carries (ten pages at most). */
export function byOwner(kind: FeedKind, owner: string): Promise<void> {
  if (!owner) return Promise.resolve();
  if (!heard.has(kind)) { waitingOwners.add(`${kind}\n${owner}`); return Promise.resolve(); }
  if (!pastHead(kind)) return Promise.resolve();
  const key = `${kind}:${owner.toLowerCase()}`;
  let read = owners.get(key);
  if (!read) {
    read = (async () => {
      let cursor: string | null = '0';
      for (let pages = 0; pages < 10 && cursor !== null; pages += 1) {
        const page: FeedPage<ItemOf<typeof kind>> = await feedApi.page({ kind, owner, sort: 'new', cursor, limit: 50 });
        add(kind, page.items);
        cursor = page.next;
      }
    })().catch(() => { owners.delete(key); });
    owners.set(key, read);
  }
  return read;
}

/** Those of `ids` (entry ids: `example:<owner>/<name>`, `tutorial:<owner>/<name>`) not read yet, past the head. */
export async function byIds(kind: FeedKind, ids: readonly string[]): Promise<void> {
  if (!pastHead(kind)) return;
  const prefix = kind === 'films' ? 'example:' : 'tutorial:';
  const wanted = [...new Set(ids.map((id) => (id.includes(':') ? id : `${prefix}${id}`).toLowerCase()))].filter((id) => id.startsWith(prefix) && !asked.has(id));
  for (let i = 0; i < wanted.length; i += 50) {
    const some = wanted.slice(i, i + 50);
    for (const id of some) asked.add(id);
    try { add(kind, (await feedApi.page<ItemOf<typeof kind>>({ kind, ids: some })).items); } catch { for (const id of some) asked.delete(id); }
  }
}

/**
 * The posts past the pins in the Community's own order, a page at a time, while there are more than the index carries
 * (`on`); null while the first page is read. `more()` reads the next; `done` once none are left. Each read is kept for
 * every list too (an article opened from here is found).
 */
export function usePostPages(on: boolean, sort: PostSort, within: TopWithin, board: string | null): { posts: CommunityTutorial[] | null; more: () => void; done: boolean; failed: boolean } {
  // Notify the view when the index changes. Appending a page also notifies subscribers, but
  // only a new server generation (in key) or a change of filters should restart pagination.
  useCommunityIndexEra();
  const [state, setState] = React.useState<{ key: string; posts: CommunityTutorial[]; next: string | null; reading: boolean; failed?: boolean }>({ key: '', posts: [], next: '0', reading: false });
  const key = on ? `${sort}|${sort === 'top' ? within : ''}|${board ?? ''}|${generation}` : '';
  const reading = React.useRef<string | null>(null);
  const read = React.useCallback((from: { posts: CommunityTutorial[]; next: string | null }) => {
    if (!on || from.next === null) return;
    const at = `${key}@${from.next}`;
    if (reading.current === at) return;
    reading.current = at;
    setState((s) => (s.key === key ? { ...s, reading: true, failed: false } : s));
    void feedApi.page<CommunityTutorial>({ kind: 'posts', sort, within, board, cursor: from.next, limit: 30 }).then((page) => {
      add('posts', page.items);
      setState((s) => {
        if (s.key !== key) return s;
        const have = new Set(from.posts.map(postKey));
        return { key, posts: [...from.posts, ...page.items.filter((p) => !have.has(postKey(p)))], next: page.next, reading: false };
      });
    }, () => setState((s) => (s.key === key ? { ...s, reading: false, failed: true } : s))).finally(() => { if (reading.current === at) reading.current = null; });
  }, [on, key, sort, within, board]);
  /* asked anew: the first page */
  React.useEffect(() => {
    if (!on) return;
    setState({ key, posts: [], next: '0', reading: true });
    read({ posts: [], next: '0' });
  }, [on, key, read]);
  const now = state.key === key ? state : null;
  return {
    posts: !on ? null : now && (now.posts.length || !now.reading) ? now.posts : null,
    more: () => { if (now && !now.reading) read(now); },
    done: !on || (now ? now.next === null : false),
    failed: Boolean(now?.failed),
  };
}

/* what the Community lists changed: its order and pages are another, so all of it is read anew as lists reach it */
let generation = 0;
onCommunityChange((change) => {
  if (change.change !== 'index') return;
  generation += 1;
  extra.films.clear();
  extra.posts.clear();
  filmsCursor = null;
  filmsReading = null;
  owners.clear();
  asked.clear();
});

/**
 * Calls `fn` once the element it gives is near the view (a list's end): a sentinel's ref. Watched anew as the list
 * grows (`count`), so a page that left it in view asks for the next.
 */
export function useNearEnd(fn: () => void, on: boolean, count: number): React.RefCallback<HTMLElement> {
  const latest = React.useRef(fn);
  latest.current = fn;
  const seen = React.useRef<IntersectionObserver | null>(null);
  return React.useCallback((el: HTMLElement | null) => {
    seen.current?.disconnect();
    seen.current = null;
    if (!el || !on || typeof IntersectionObserver === 'undefined') return;
    seen.current = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) latest.current(); }, { rootMargin: '600px 0px' });
    seen.current.observe(el);
  }, [on, count]);
}

/** For tests: everything kept here forgotten. */
export function forgetFeed(): void {
  totals = { head: 0 };
  heard.clear();
  waitingOwners.clear();
  extra.films.clear();
  extra.posts.clear();
  filmsCursor = null;
  filmsReading = null;
  owners.clear();
  asked.clear();
}

/**
 * Three of `pool` drawn at random, the better liked the likelier (a weighted draw: each gets random^(1/weight) and the
 * highest three go), never one of `away` while there are enough others
 * (library/ArticlesPage WhoToFollow, its refresh button).
 */
export function drawPeople<T extends { key: string; points: number }>(pool: readonly T[], away: ReadonlySet<string>, n: number, random = Math.random): T[] {
  const ranked = pool.map((p) => ({ p, at: Math.pow(random() || 1e-9, 1 / (1 + Math.sqrt(Math.max(0, p.points)))) }))
    .sort((a, b) => b.at - a.at).map(({ p }) => p);
  const fresh = ranked.filter((p) => !away.has(p.key));
  return [...fresh, ...ranked.filter((p) => away.has(p.key))].slice(0, n);
}
