/**
 * Liking, saving and commenting on what the Community lists, through Studio (community-share.mjs on the server, then
 * OpenFilm's service): how many liked and commented on each entry (read once, for every card and page), what the
 * person liked and saved, and an entry's comments. An entry is named as the Community names it: `skill:owner/name`,
 * `example:owner/name`, `pack:by/id`.
 *
 * One store for the whole page: a like given on an item's page shows on its card at once.
 */
import * as React from 'react';
import type { Example } from './project-sources';
import { askedToSignIn, requireAccount } from './sign-in-gate';
import { communityLive, onCommunityChange, spread } from './community-live';

export interface CommunityComment {
  id: string;
  body: string;
  createdAt: string;
  editedAt: string | null;
  removed: boolean;
  author: { name: string; displayName: string; avatar: string | null };
  /** its answers, the oldest first, each with theirs (a service of before: one level) */
  replies?: CommunityComment[];
  /** how many liked it (a service of before says nothing) */
  likes?: number;
  /** the pictures it shows under its words, where they are fetched */
  pictures?: string[];
}

/** Studio said no: its words, and the service's code (`sign-in`, `profile_required`, `rate_limited` …) */
export class SocialError extends Error {
  constructor(message: string, readonly code: string | null) { super(message); }
}

async function call<T>(path: string, method = 'GET', json?: unknown): Promise<T> {
  const res = await fetch(`/api/community/${path}`, { method, ...(json === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(json) }) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new SocialError(String(body.error ?? `Studio answered ${res.status}`), typeof body.code === 'string' ? body.code : null);
  return body as T;
}

/* the counts as last read, kept on this computer for the next start (everyone's, not the person's likes and saves):
   what orders the posts and the picks (lib/community-tutorials postsInOrder, postsPicked), so after a restart they are
   in the order they were left at once, not put in another as the counts come (River, 2026-12-05) */
const COUNTS_KEY = 'openfilm.community.counts';
type Counts = Record<string, { likes: number; comments: number; remixes?: number; views?: number }>;
const keptCounts = (): Counts => {
  try { const kept = JSON.parse(localStorage.getItem(COUNTS_KEY) ?? 'null') as unknown; return kept && typeof kept === 'object' && !Array.isArray(kept) ? kept as Counts : {}; } catch { return {}; }
};
let keepingCounts = 0;
const keepCounts = () => {
  if (keepingCounts || typeof window === 'undefined') return;
  keepingCounts = window.setTimeout(() => {
    keepingCounts = 0;
    try { localStorage.setItem(COUNTS_KEY, JSON.stringify(store.counts)); } catch { /* full: kept for this run */ }
  }, 1000);
};

/* the store: counts for everyone, the person's likes and saves; each change a new version for the hooks */
const store = {
  /* views: how many times a film was played (as YouTube counts) or a post seen (as X counts): lib/community-views */
  counts: keptCounts(),
  /** what the person liked, the newest first */
  liked: new Set<string>(),
  saved: [] as string[],
  signedIn: false,
};
let version = 0;
const listeners = new Set<() => void>();
const changed = () => { version += 1; keepCounts(); for (const l of listeners) l(); };
let loading: Promise<void> | null = null;
/* when they were read last (0: never), and what the person changed here since a read began: a read that began before a
   like, a save or a comment answers with what was before it, and does not take it back */
let loadedAt = 0;
const touched = new Map<string, number>();
const touch = (entry: string) => { touched.set(entry, Date.now()); };
/** read again, as a page that shows them opens or the window comes back, once older than this */
const SOCIAL_FRESH_MS = 30_000;

/** Reads the counts and the person's likes and saves (once; `again` reads them anew). */
export function loadSocial(again = false): Promise<void> {
  if (loading && !again) return loading;
  const began = Date.now();
  const since = (entry: string) => (touched.get(entry) ?? 0) >= began;
  const read: Promise<void> = Promise.all([
    call<{ items: typeof store.counts }>('social').then((r) => {
      const next = { ...(r.items ?? {}) };
      for (const [entry] of touched) if (since(entry)) { const mine = store.counts[entry]; if (mine) next[entry] = mine; else delete next[entry]; }
      store.counts = next;
    }, () => {}),
    call<{ signedIn: boolean; liked: string[]; saved: string[] }>('social/mine').then((r) => {
      const liked = new Set(r.liked.filter((e) => !since(e)));
      for (const e of store.liked) if (since(e)) liked.add(e);
      store.signedIn = r.signedIn; store.liked = liked;
      store.saved = [...store.saved.filter((e) => since(e)), ...r.saved.filter((e) => !since(e))];
    }, () => {}),
  ]).then(() => { loadedAt = Date.now(); changed(); });
  loading = read;
  return read;
}

/* the window back in front: what is shown read again, once it is old */
if (typeof window !== 'undefined') {
  /* while Studio hears the Community, the counts are read again when they change, not when the window comes back */
  const again = () => { if (listeners.size && !communityLive() && document.visibilityState === 'visible' && loadedAt && Date.now() - loadedAt > SOCIAL_FRESH_MS) void loadSocial(true); };
  window.addEventListener('focus', again);
  document.addEventListener('visibilitychange', again);
  onCommunityChange((c) => {
    if (c.change !== 'social') return;
    /* the comments of those entries read before: the next look reads them anew (a panel open on one reads at once,
       commentsApi.changed) */
    const any = c.ids.includes('*');
    for (const entry of [...commentsKept.keys()]) {
      if (!any && !c.ids.includes(entry)) continue;
      commentsAsked.delete(entry);
      const kept = commentsKept.get(entry);
      if (kept) commentsKept.set(entry, { ...kept, at: 0 });
    }
    /* the counts said with it: in place; none said (any entry's), read again */
    if (c.items) {
      const next = { ...store.counts };
      for (const [entry, n] of Object.entries(c.items)) {
        if (!n.likes && !n.comments && !n.remixes && !n.views) delete next[entry];
        else next[entry] = { likes: n.likes, comments: n.comments, ...(n.remixes ? { remixes: n.remixes } : {}), ...(n.views ? { views: n.views } : {}) };
      }
      store.counts = next;
      changed();
    } else if (listeners.size) void loadSocial(true);
  });
}

/** The store as it is now; the component draws again when it changes. Reads it the first time it is used, and again as a page opens once it is older than half a minute. */
export function useSocial() {
  React.useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => version);
  React.useEffect(() => { void loadSocial(Boolean(loadedAt) && Date.now() - loadedAt > SOCIAL_FRESH_MS); }, []);
  return store;
}

/* another account in use (signed in, out, switched): its likes and saves, not the last one's */
let heardAccount: string | null | undefined;
if (typeof window !== 'undefined') {
  window.addEventListener('openfilm:account', (event) => {
    const next = (event as CustomEvent<string | null>).detail ?? null;
    const first = heardAccount === undefined;
    heardAccount = next;
    if (!first) void loadSocial(true);
  });
}

/**
 * Likes an entry, or not: shown at once, then as the service says. No one signed in (or the service says so): the
 * sign-in window asks, and it is liked once they are, nothing thrown. Throws a SocialError (`rate_limited` …).
 */
export async function setLiked(entry: string, on: boolean): Promise<void> {
  const again = () => { void setLiked(entry, on).catch(() => {}); };
  if (!requireAccount('like', again)) return;
  const before = { liked: store.liked.has(entry), likes: store.counts[entry]?.likes ?? 0 };
  touch(entry);
  const shown = (liked: boolean, likes: number) => {
    /* the newest first, as the service lists them (one's profile shows them in this order) */
    store.liked = new Set(liked ? [entry, ...[...store.liked].filter((e) => e !== entry)] : [...store.liked].filter((e) => e !== entry));
    store.counts = { ...store.counts, [entry]: { ...store.counts[entry], likes, comments: store.counts[entry]?.comments ?? 0 } };
    changed();
  };
  shown(on, Math.max(0, before.likes + (on === before.liked ? 0 : on ? 1 : -1)));
  try {
    const r = await call<{ liked: boolean; likes: number }>(`likes?id=${encodeURIComponent(entry)}`, on ? 'PUT' : 'DELETE');
    shown(r.liked, r.likes);
  } catch (e) {
    shown(before.liked, before.likes);
    if (askedToSignIn(e, 'like', again)) return;
    throw e;
  }
}

/** Saves an entry to come back to, or not; signing in asked for first, as liking does. */
export async function setSaved(entry: string, on: boolean): Promise<void> {
  const again = () => { void setSaved(entry, on).catch(() => {}); };
  if (!requireAccount('save', again)) return;
  const before = store.saved;
  touch(entry);
  store.saved = on ? [entry, ...before.filter((s) => s !== entry)] : before.filter((s) => s !== entry);
  changed();
  try { await call(`saves?id=${encodeURIComponent(entry)}`, on ? 'PUT' : 'DELETE'); } catch (e) {
    store.saved = before;
    changed();
    if (askedToSignIn(e, 'save', again)) return;
    throw e;
  }
}

/*
 * An entry's comments as last read, kept so its page shows them at once when it opens again (and reads them anew), and
 * so a post the pointer rests on is read ahead as its words are (lib/community-tutorials). One read at a time each.
 */
type CommentsRead = { comments: CommunityComment[]; count: number };
const commentsKept = new Map<string, CommentsRead & { at: number }>();
const commentsAsked = new Map<string, Promise<CommentsRead>>();
const COMMENTS_KEPT = 60;
function readComments(entry: string): Promise<CommentsRead> {
  const asking = commentsAsked.get(entry);
  if (asking) return asking;
  const read: Promise<CommentsRead> = call<CommentsRead>(`comments?id=${encodeURIComponent(entry)}`).then((r) => {
    /* an older read answering after a newer one began is not kept */
    if (commentsAsked.get(entry) !== read) return r;
    commentsKept.delete(entry);
    commentsKept.set(entry, { ...r, at: Date.now() });
    for (const old of commentsKept.keys()) { if (commentsKept.size <= COMMENTS_KEPT) break; commentsKept.delete(old); }
    /* the count on its cards and pills as the comments say */
    const had = store.counts[entry];
    if ((had?.comments ?? 0) !== r.count) { store.counts = { ...store.counts, [entry]: { ...had, likes: had?.likes ?? 0, comments: r.count } }; changed(); }
    return r;
  });
  commentsAsked.set(entry, read);
  const done = () => { if (commentsAsked.get(entry) === read) commentsAsked.delete(entry); };
  read.then(done, done);
  return read;
}

export const commentsApi = {
  /** Hears the Community say an entry's comments changed (someone else said something, liked one, took one back). */
  changed: (entry: string, fn: () => void) => onCommunityChange((c) => { if (c.change === 'social' && (c.ids.includes(entry) || c.ids.includes('*'))) spread(fn); }),
  /** an entry's comments, read now (joining a read of them under way, unless something was said or taken back since) */
  list: (entry: string) => readComments(entry),
  /** its comments as last read here, to show while they are read anew (none yet: null) */
  kept: (entry: string): CommentsRead | null => commentsKept.get(entry) ?? null,
  /** read ahead, the pointer resting on its card: unless they were read in the last half minute */
  readAhead: (entry: string) => {
    const had = commentsKept.get(entry);
    if (had && Date.now() - had.at < 30_000) return;
    void readComments(entry).catch(() => {});
  },
  add: async (entry: string, body: string, parent?: string, pictures: string[] = []) => {
    const r = await call<{ comment: CommunityComment }>('comments', 'POST', { id: entry, body, ...(parent ? { parent } : {}), ...(pictures.length ? { pictures } : {}) });
    /* a read begun before it lacks it: the next one starts anew */
    commentsAsked.delete(entry);
    touch(entry);
    store.counts = { ...store.counts, [entry]: { ...store.counts[entry], likes: store.counts[entry]?.likes ?? 0, comments: (store.counts[entry]?.comments ?? 0) + 1 } };
    changed();
    return r.comment;
  },
  /** a picture for a comment, given to the Community now (made a JPEG first): its SHA-256, which the comment names, and where it is seen */
  keepPicture: async (file: Blob) => {
    const res = await fetch('/api/community/comment-pictures', { method: 'PUT', body: file, headers: { 'content-type': 'application/octet-stream' } });
    const body = await res.json().catch(() => ({})) as { picture?: { sha256: string; url: string }; error?: string; code?: string };
    if (!res.ok || !body.picture) throw new SocialError(String(body.error ?? `Studio answered ${res.status}`), typeof body.code === 'string' ? body.code : null);
    return body.picture;
  },
  /** which of an entry's comments the person liked (none when they are not signed in) */
  liked: (entry: string) => call<{ liked: string[] }>(`comments/liked?id=${encodeURIComponent(entry)}`).then((r) => r.liked, () => [] as string[]),
  /** a comment liked or not: liked or not now, and by how many */
  like: (comment: string, on: boolean) => call<{ liked: boolean; likes: number }>(`comment-likes?comment=${encodeURIComponent(comment)}`, on ? 'PUT' : 'DELETE'),
  remove: async (entry: string, comment: string) => {
    await call(`comments/${encodeURIComponent(comment)}`, 'DELETE');
    commentsAsked.delete(entry);
    touch(entry);
    store.counts = { ...store.counts, [entry]: { ...store.counts[entry], likes: store.counts[entry]?.likes ?? 0, comments: Math.max(0, (store.counts[entry]?.comments ?? 1) - 1) } };
    changed();
  },
};

/* each kind of thing as the Community names it */
export const skillEntry = (uid: string) => `skill:${uid.toLowerCase()}`;
export const exampleEntry = (e: Pick<Example, 'id'> & { owner: string; shared?: true }) => {
  const owner = e.owner.toLowerCase();
  return `example:${owner}/${e.shared ? e.id.slice(e.owner.length + 1) : e.id}`;
};
/** a pack, as the library names it (`by/id`); one thing listed alone (`lone`) is not a pack of the Community's */
export const packEntry = (p: { id: string; lone?: boolean }) => (p.lone ? null : `pack:${p.id.toLowerCase()}`);
