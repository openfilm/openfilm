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

/* the store: counts for everyone, the person's likes and saves; each change a new version for the hooks */
const store = {
  counts: {} as Record<string, { likes: number; comments: number; remixes?: number }>,
  /** what the person liked, the newest first */
  liked: new Set<string>(),
  saved: [] as string[],
  signedIn: false,
};
let version = 0;
const listeners = new Set<() => void>();
const changed = () => { version += 1; for (const l of listeners) l(); };
let loading: Promise<void> | null = null;

/** Reads the counts and the person's likes and saves (once; `again` reads them anew). */
export function loadSocial(again = false): Promise<void> {
  if (loading && !again) return loading;
  loading = Promise.all([
    call<{ items: typeof store.counts }>('social').then((r) => { store.counts = r.items ?? {}; }, () => {}),
    call<{ signedIn: boolean; liked: string[]; saved: string[] }>('social/mine').then((r) => {
      store.signedIn = r.signedIn; store.liked = new Set(r.liked); store.saved = r.saved;
    }, () => {}),
  ]).then(changed);
  return loading;
}

/** The store as it is now; the component draws again when it changes. Reads it the first time it is used. */
export function useSocial() {
  React.useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => version);
  React.useEffect(() => { void loadSocial(); }, []);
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
  const shown = (liked: boolean, likes: number) => {
    /* the newest first, as the service lists them (one's profile shows them in this order) */
    store.liked = new Set(liked ? [entry, ...[...store.liked].filter((e) => e !== entry)] : [...store.liked].filter((e) => e !== entry));
    store.counts = { ...store.counts, [entry]: { likes, comments: store.counts[entry]?.comments ?? 0 } };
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
    store.counts = { ...store.counts, [entry]: { likes: store.counts[entry]?.likes ?? 0, comments: (store.counts[entry]?.comments ?? 0) + 1 } };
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
    store.counts = { ...store.counts, [entry]: { likes: store.counts[entry]?.likes ?? 0, comments: Math.max(0, (store.counts[entry]?.comments ?? 1) - 1) } };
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
