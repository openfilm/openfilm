/**
 * Collections: a maker's films in the order they play, as a YouTube channel's playlists (River, 2026-12-06: "之后我们也会
 * 推出视频合集", then "Build it" on the design). A film's parts are its chapters; a collection is films put one after
 * another (a series, a course, a project's versions), so there are no parts of a film here.
 *
 * Everyone's come with the Community's index (studio/server community-collections.mjs: each with a film listed, those
 * films alone), read again when it changes; the person's own, every one, are read from their account, and made,
 * changed and deleted there. What is playing (`usePlaying`) is the collection the person started, how (shuffled, round
 * again) and in what order: a film's page shows it beside the film and plays the next one when one ends.
 */
import * as React from 'react';
import { listsGrew, useCommunityIndexEra } from './community-live';
import { openExample } from './plugins-window';
import { LIST_FRESH_MS, SourceError } from './project-sources';
import type { FilmExample } from './film-pages';

/** A collection: its maker, its words, its films by entry (`example:<owner>/<name>`, in their order), when made and last changed (ISO). */
export interface FilmCollection { id: string; owner: string; title: string; description: string; films: string[]; at: string; updated: string }

/** How much a collection's words may hold, and its films, at most (the service's COMMUNITY_COLLECTION_LIMITS). */
export const COLLECTION_LIMITS = { title: 80, description: 300, films: 200 } as const;

/** A film's entry as a collection names it, from the id OpenFilm knows it by (`owner.name`). */
export const entryOfFilm = (film: Pick<FilmExample, 'id' | 'owner'>): string => {
  const owner = film.owner ?? film.id.split('.')[0] ?? '';
  return `example:${owner}/${film.id.slice(owner.length + 1)}`.toLowerCase();
};
/** The id OpenFilm knows a film by, from its entry. */
export const filmOfEntry = (entry: string): string => {
  const [owner = '', name = ''] = entry.slice('example:'.length).split('/');
  return `${owner}.${name}`;
};

async function call<T>(path: string, method = 'GET', json?: unknown): Promise<T> {
  const res = await fetch(`/api/community/${path}`, { method, ...(json === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(json) }) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new SourceError(String(body.error ?? `Studio answered ${res.status}`), res.status, typeof body.code === 'string' ? body.code : null);
  return body as T;
}

/* everyone's, as read last: shown at once the next time */
let seen: readonly FilmCollection[] = [];
/* the read made last, and in what era of the Community's index: the pages that show collections, open together,
   share one read, and one opened a moment later takes its answer (as the films do: project-sources sharedList) */
let reading: { era: number; done: number | null; read: Promise<readonly FilmCollection[] | null> } | null = null;
function readCollections(era: number): Promise<readonly FilmCollection[] | null> {
  if (reading && reading.era === era && (reading.done === null || Date.now() - reading.done < LIST_FRESH_MS)) return reading.read;
  const entry: NonNullable<typeof reading> = { era, done: null, read: Promise.resolve(null) };
  entry.read = call<{ collections: FilmCollection[] }>('collections').then(({ collections }) => {
    entry.done = Date.now();
    seen = Array.isArray(collections) ? collections : [];
    return seen;
  }, () => { if (reading === entry) reading = null; return null; });
  reading = entry;
  return entry.read;
}

/** Everyone's collections the Community lists, the one changed last first (none until read). */
export function useCollections(): readonly FilmCollection[] {
  const [list, setList] = React.useState<readonly FilmCollection[]>(seen);
  const era = useCommunityIndexEra();
  React.useEffect(() => {
    let live = true;
    void readCollections(era).then((read) => { if (live && read) setList(read); });
    return () => { live = false; };
  }, [era]);
  return list;
}

/** The person's own, every one, the newest first: null while read, 'failed' when it could not be; `again` reads them anew. */
export function useMyCollections(): { read: { signedIn: boolean; collections: FilmCollection[] } | null | 'failed'; again: () => void } {
  const [read, setRead] = React.useState<{ signedIn: boolean; collections: FilmCollection[] } | null | 'failed'>(null);
  const [tries, setTries] = React.useState(0);
  const era = useCommunityIndexEra();
  React.useEffect(() => {
    let live = true;
    void call<{ signedIn: boolean; collections: FilmCollection[] }>('collections/mine').then((r) => { if (live) setRead(r); }, () => { if (live) setRead((was) => (was && was !== 'failed' ? was : 'failed')); });
    return () => { live = false; };
  }, [tries, era]);
  return { read, again: React.useCallback(() => setTries((n) => n + 1), []) };
}

export const collectionsApi = {
  /** the person's own, every one, as they are now */
  mine: () => call<{ signedIn: boolean; collections: FilmCollection[] }>('collections/mine'),
  /** a new one (`id` null) or one of the person's changed: what changes of its title, description and films */
  save: async (id: string | null, body: { title?: string; description?: string; films?: string[] }) => {
    const { collection } = await call<{ collection: FilmCollection }>(id ? `collections/${id}` : 'collections', id ? 'PUT' : 'POST', body);
    listsGrew();
    return collection;
  },
  remove: async (id: string) => { await call<{ ok: true }>(`collections/${id}`, 'DELETE'); listsGrew(); },
};

/** The collections that hold a film, the one changed last first. */
export const collectionsWith = (list: readonly FilmCollection[], film: Pick<FilmExample, 'id' | 'owner'>) => {
  const entry = entryOfFilm(film);
  return list.filter((c) => c.films.includes(entry));
};

/** What is playing: a collection, shuffled or not, round again at its end or not, in the order it plays now. */
export interface Playing { id: string; order: string[]; shuffle: boolean; loop: boolean; autoplay: boolean }
let playing: Playing | null = null;
const hearers = new Set<() => void>();
const setPlaying = (next: Playing | null) => { playing = next; for (const fn of [...hearers]) fn(); };

/** The collection the person started, and how it plays. */
export function usePlaying(): Playing | null {
  return React.useSyncExternalStore((fn) => { hearers.add(fn); return () => { hearers.delete(fn); }; }, () => playing);
}

/* a list in a random order (Fisher–Yates), the film playing now first when given */
function shuffled(films: readonly string[], first?: string): string[] {
  const rest = films.filter((f) => f !== first);
  for (let i = rest.length - 1; i > 0; i -= 1) { const j = Math.floor(Math.random() * (i + 1)); [rest[i], rest[j]] = [rest[j]!, rest[i]!]; }
  return first ? [first, ...rest] : rest;
}

/** Play a collection: from a film of it (its first when none), shuffled when asked; its page opens on that film. */
export function playCollection(c: FilmCollection, from?: string, how: { shuffle?: boolean } = {}): void {
  const same = playing?.id === c.id ? playing : null;
  const shuffle = how.shuffle ?? same?.shuffle ?? false;
  /* the one playing goes on in its order (those added since at its end); started anew, in its own or a random one */
  const order = same && how.shuffle === undefined
    ? [...same.order.filter((f) => c.films.includes(f)), ...c.films.filter((f) => !same.order.includes(f))]
    : shuffle ? shuffled(c.films, from) : [...c.films];
  const first = from ?? order[0];
  if (!first) return;
  setPlaying({ id: c.id, order, shuffle, loop: same?.loop ?? false, autoplay: true });
  openExample(filmOfEntry(first));
}

/** The collection a film's page shows beside it: the one playing when it holds the film, else the one that holds it changed last. */
export function collectionFor(list: readonly FilmCollection[], film: Pick<FilmExample, 'id' | 'owner'>, now: Playing | null): { collection: FilmCollection; order: string[] } | null {
  const entry = entryOfFilm(film);
  const on = now ? list.find((c) => c.id === now.id && c.films.includes(entry)) : undefined;
  if (on && now) {
    /* its films as they play now: those added since at the end, those taken out gone */
    const order = [...now.order.filter((f) => on.films.includes(f)), ...on.films.filter((f) => !now.order.includes(f))];
    return { collection: on, order };
  }
  const holding = collectionsWith(list, film)[0];
  return holding ? { collection: holding, order: holding.films } : null;
}

/** Shuffle, round again or play the next by itself, turned on or off for the collection shown (started there when it is not playing). */
export function setPlayingHow(c: FilmCollection, order: string[], how: Partial<Pick<Playing, 'shuffle' | 'loop' | 'autoplay'>>, current: string): void {
  const was = playing?.id === c.id ? playing : { id: c.id, order, shuffle: false, loop: false, autoplay: true };
  const next = { ...was, ...how };
  if (how.shuffle !== undefined && how.shuffle !== was.shuffle) next.order = how.shuffle ? shuffled(c.films, current) : [...c.films];
  setPlaying(next);
}

/** The film after `current` as it plays now: the first again past the end when it goes round, else none. */
export function nextIn(order: readonly string[], current: string, loop: boolean): string | null {
  const at = order.indexOf(current);
  if (at < 0) return order[0] ?? null;
  return order[at + 1] ?? (loop ? order[0] ?? null : null);
}
