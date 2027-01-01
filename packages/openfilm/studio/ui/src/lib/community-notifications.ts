/**
 * What the person is told about, in two kinds:
 *
 *   · activity: people and their own work in the Community. Someone followed them, commented on what they shared,
 *     answered their comment, liked what they shared; OpenFilm featured it, or them among the makers, or an activity they won (told by the
 *     Community, through Studio: community-share.mjs); and what became of what they shared, listed or not (read from
 *     their submissions here: a review whose outcome they have not seen yet).
 *   · updates: OpenFilm's own. Its news (the Community's, as the home page's banner has it) and a new version of the app
 *     downloaded and waiting for a restart.
 *
 * No messages. The lists are read as a page starts and again when they are opened; what changes is heard as it
 * changes while Studio hears the Community (lib/community-live: a notification, one read on another device, a review's
 * outcome), and otherwise how many are unread is asked every two minutes and when the window comes back to the front
 * (the lists read again when that changed). What was read of the Community's is kept there; of the rest, on this
 * computer.
 *
 * What was last told is kept on this computer too, so a page (each of the app's tabs is one) has it at once: opened,
 * the panel shows it while the latest is read behind it; marked read in one page, it is read in the others.
 *
 * The activity is the OpenFilm account's in use (lib/community-profiles): another switched to, what was told of the
 * one before goes and the new one's is read; which reviews were seen is kept per account.
 */
import * as React from 'react';
import { shareApi, type Submission } from './community-share';
import { currentAccount } from './community-profiles';
import { keepsakeScope, watchKeepsakeScope } from './keepsakes';
import { studioHost, type HostUpdate } from './host';
import { sourcesApi, type News } from './project-sources';
import { communityLive, onCommunityChange, onCommunityLive } from './community-live';

export interface CommunityNotification {
  id: string;
  kind: 'follow' | 'comment' | 'reply' | 'like' | 'featured' | 'award' | 'contest';
  createdAt: string;
  read: boolean;
  /** who did it (a feature: OpenFilm, `openfilm`) */
  actor: { name: string; displayName: string; avatar: string | null };
  entry?: { id: string; title: string; hosted: boolean };
  comment?: { id: string; excerpt: string };
  /** a prize won in an activity: its credits are in the account */
  award?: { activity: string; title: Record<string, string>; credits: number };
  /** an entry in an activity, chosen or returned (`note`: why), with no credits in it */
  contest?: { activity: string; title: Record<string, string>; outcome: 'selected' | 'returned'; note?: string };
}
/** A review of something the person shared, its outcome told once. */
export interface ReviewNotice { id: string; kind: 'review'; createdAt: string; read: boolean; state: 'approved' | 'declined' | 'rejected' | 'failed' | 'withdrawn'; title: string; note?: string;
  /** the work it is of, as 作品管理 knows it (its key there: the film's, the pack's, the code's, the first item's id) */
  work?: string }
export interface NewsNotice { id: string; kind: 'news'; createdAt: string; read: boolean; news: News }
export interface UpdateNotice { id: string; kind: 'update'; createdAt: string; read: boolean; update: HostUpdate }
export type Notice = CommunityNotification | ReviewNotice | NewsNotice | UpdateNotice;
export const isActivity = (n: Notice): boolean => n.kind !== 'news' && n.kind !== 'update';

const EVERY_MS = 120_000;
/* news this recent is told as new the first time this computer reads the news; older, as read */
const NEWS_NEW_MS = 14 * 86_400_000;
const REVIEWS_KEY = 'openfilm.notices.reviews';
const NEWS_KEY = 'openfilm.notices.news';
const UPDATE_KEY = 'openfilm.notices.update';
/* what was last told, for the next page to start from */
const LAST_KEY = 'openfilm.notices.last';
const LAST_SHAPE = 1;
const TOLD: readonly Submission['state'][] = ['approved', 'declined', 'rejected', 'failed'];

async function call<T>(path: string, method = 'GET', json?: unknown): Promise<T> {
  const res = await fetch(`/api/community/${path}`, { method, ...(json === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(json) }) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(String(body.error ?? `Studio answered ${res.status}`));
  return body as T;
}

function kept<T>(key: string): T | null {
  try { const raw = localStorage.getItem(key); return raw === null ? null : JSON.parse(raw) as T; } catch { return null; }
}
function keep(key: string, value: unknown) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* read here, this time */ } }

/** `account`: whose it is (lib/community-profiles `currentAccount`) */
interface Last { shape: number; account: string | null; signedIn: boolean; unread: number; list: CommunityNotification[] | null; reviews: ReviewNotice[]; news: NewsNotice[] }
function lastOf(raw: unknown): Last | null {
  const l = raw as Partial<Last> | null;
  if (!l || l.shape !== LAST_SHAPE || typeof l.signedIn !== 'boolean' || typeof l.unread !== 'number') return null;
  if (!(l.list === null || Array.isArray(l.list)) || !Array.isArray(l.reviews) || !Array.isArray(l.news)) return null;
  /* another account's: not this one's to show */
  if (!l.account || l.account !== currentAccount()) return null;
  return l as Last;
}
const last = lastOf(kept(LAST_KEY));
/* which outcomes of the account's submissions were seen, kept per account */
const reviewsKey = () => `${REVIEWS_KEY}:${currentAccount() ?? ''}`;
/* one more each time the account changes: what was being read for the one before is not taken */
let era = 0;

const store = {
  /** the Community's unread, and whether the person is signed in to it */
  unread: last?.unread ?? 0,
  signedIn: last?.signedIn ?? false,
  /** the Community's latest (null: not read yet) */
  list: last?.list ?? null as CommunityNotification[] | null,
  reviews: last?.reviews ?? [] as ReviewNotice[],
  news: last?.news ?? [] as NewsNotice[],
  update: null as UpdateNotice | null,
};
let version = 0;
const listeners = new Set<() => void>();
const drawn = () => { version += 1; for (const l of listeners) l(); };
const changed = () => {
  const account = currentAccount();
  if (account) keep(LAST_KEY, { shape: LAST_SHAPE, account, signedIn: store.signedIn, unread: store.unread, list: store.list, reviews: store.reviews, news: store.news } satisfies Last);
  drawn();
};
let polling = false;
/* the lists being read now, so that a page starting and the panel opening ask once */
let reading: Promise<void> | null = null;

/* the outcomes of the person's submissions not seen yet: the first time this computer reads them, all as seen */
async function readReviews(): Promise<void> {
  if (!keepsakeScope() || !store.signedIn) { if (store.reviews.length) { store.reviews = []; changed(); } return; }
  const began = era;
  let submissions: Submission[];
  try { submissions = (await shareApi.submissions()).submissions; } catch { return; }
  if (began !== era) return;
  /* taken back by its author: theirs, nothing to tell; taken down by the Community (its note says why): told */
  const told = submissions.filter((s) => TOLD.includes(s.state) || (s.state === 'withdrawn' && Boolean(s.note)));
  let seen = kept<Record<string, string>>(reviewsKey());
  if (!seen) { seen = Object.fromEntries(told.map((s) => [s.id, s.state])); keep(reviewsKey(), seen); }
  store.reviews = told.map((s): ReviewNotice => ({
    id: `review:${s.id}`, kind: 'review', createdAt: s.updatedAt || s.createdAt, read: seen![s.id] === s.state,
    state: s.state as ReviewNotice['state'], title: s.film?.title ?? s.pack?.title ?? s.title, ...(s.note ? { note: s.note } : {}),
    ...((s.film?.id ?? s.tutorial?.id ?? s.code?.id ?? s.pack?.id ?? s.items[0]?.id) ? { work: s.film?.id ?? s.tutorial?.id ?? s.code?.id ?? s.pack?.id ?? s.items[0]?.id } : {}),
  }));
  changed();
}

/* OpenFilm's news running now: the first time this computer reads them, the last two weeks' as new */
async function readNews(): Promise<void> {
  // Studio filters news through its last day. Events use UTC at both ends.
  const running = await sourcesApi.news();
  const now = Date.now();
  let seen = kept<string[]>(NEWS_KEY);
  if (!seen) { seen = running.filter((n) => now - Date.parse(n.from) > NEWS_NEW_MS).map((n) => n.id); keep(NEWS_KEY, seen); }
  store.news = running.map((n) => ({ id: `news:${n.id}`, kind: 'news', createdAt: n.from, read: seen!.includes(n.id), news: n }));
  changed();
}

/** Asks how many are unread now (the Community's, and what became of the person's submissions, and the news). */
export async function checkNotifications(): Promise<void> {
  if (!keepsakeScope()) return readNews();
  try {
    const began = era;
    const r = await call<{ signedIn: boolean; unread: number }>('notifications/unread');
    if (began !== era) return;
    if (r.unread !== store.unread || r.signedIn !== store.signedIn) {
      store.unread = r.unread; store.signedIn = r.signedIn; changed();
      /* something new, or someone signed in or out: the lists read again now, so they are there when opened */
      await loadNotifications();
      return;
    }
  } catch { /* asked again later */ }
  await Promise.all([readReviews(), readNews()]);
}

/** Reads the latest of everything (once at a time: asked again while it is read, the same reading). */
export function loadNotifications(): Promise<void> {
  if (!keepsakeScope()) return readNews();
  if (reading) return reading;
  const began = era;
  const read: Promise<void> = (async () => {
    try {
      const r = await call<{ signedIn: boolean; notifications: CommunityNotification[]; unread: number }>('notifications');
      if (began !== era) return;
      store.list = r.notifications; store.unread = r.unread; store.signedIn = r.signedIn;
    } catch { if (began !== era) return; store.list = store.list ?? []; }
    changed();
    await Promise.all([readReviews(), readNews()]);
  })().finally(() => { if (reading === read) reading = null; });
  reading = read;
  return read;
}

/* Clear private activity as soon as sign-out starts. Public news and the app update stay available. */
watchKeepsakeScope(() => {
  era += 1;
  reading = null;
  store.list = null; store.unread = 0; store.signedIn = false; store.reviews = [];
  drawn();
  if (polling && keepsakeScope()) void loadNotifications();
});

/* what another page of Studio was told (or marked read): this one shows the same */
function fromAnotherPage(raw: string | null) {
  let l: Last | null = null;
  /* another account's (that page switched first): this page reads its own when it hears of the switch */
  try { l = raw === null ? null : lastOf(JSON.parse(raw)); } catch { /* not one */ }
  if (!l) return;
  store.signedIn = l.signedIn; store.unread = l.unread; store.list = l.list; store.reviews = l.reviews; store.news = l.news;
  drawn();
}

/** Marks these (none: all) read. */
export async function markNotificationsRead(ids?: string[]): Promise<void> {
  const has = (id: string) => !ids || ids.includes(id);
  /* this computer's: the reviews' outcomes, the news, the update */
  if (keepsakeScope()) {
    const reviews = kept<Record<string, string>>(reviewsKey()) ?? {};
    for (const r of store.reviews) if (has(r.id)) { reviews[r.id.slice('review:'.length)] = r.state; r.read = true; }
    keep(reviewsKey(), reviews);
  }
  const news = new Set(kept<string[]>(NEWS_KEY) ?? []);
  for (const n of store.news) if (has(n.id)) { news.add(n.news.id); n.read = true; }
  keep(NEWS_KEY, [...news]);
  if (store.update && has(store.update.id)) { keep(UPDATE_KEY, store.update.update.version); store.update = { ...store.update, read: true }; }
  /* the Community's */
  const community = ids?.filter((id) => !id.startsWith('review:') && !id.startsWith('news:') && id !== 'update');
  if (!keepsakeScope() || (ids && !community?.length)) { changed(); return; }
  const began = era;
  const before = store.list;
  if (store.list) store.list = store.list.map((n) => (has(n.id) ? { ...n, read: true } : n));
  store.unread = community ? Math.max(0, store.unread - (before ?? []).filter((n) => community.includes(n.id) && !n.read).length) : 0;
  changed();
  try {
    const r = await call<{ unread: number }>('notifications/read', 'POST', community ? { ids: community } : {});
    if (began !== era) return;
    store.unread = r.unread; changed();
  } catch { /* shown read here; told again next time if not */ }
}

/* read as the page starts; then told as it changes while Studio hears the Community, else asked every two minutes
   while Studio is open and as its window comes to the front; the app's update as it says */
function poll() {
  if (polling || typeof window === 'undefined') return;
  polling = true;
  void loadNotifications();
  window.setInterval(() => { if (document.visibilityState === 'visible' && !communityLive()) void checkNotifications(); }, EVERY_MS);
  window.addEventListener('focus', () => { if (!communityLive()) void checkNotifications(); });
  onCommunityChange((c) => {
    if (!keepsakeScope()) return;
    /* one more, or some read on another device (not what this page read itself, nor the same on connecting again): the
       lists read again, so they are there when opened */
    if (c.change === 'notifications' && c.unread !== store.unread) {
      store.unread = c.unread;
      changed();
      void loadNotifications();
    }
    /* one of the person's submissions reviewed or taken down: its outcome told */
    if (c.change === 'submissions') void readReviews();
  });
  /* no longer heard (offline, Studio cut off): what changed meanwhile asked for once, and every two minutes after */
  onCommunityLive((on) => { if (!on) void checkNotifications(); });
  window.addEventListener('storage', (e) => { if (e.key === LAST_KEY) fromAnotherPage(e.newValue); });
  studioHost?.update?.onChange((update) => {
    store.update = update ? { id: 'update', kind: 'update', createdAt: new Date().toISOString(), read: kept<string>(UPDATE_KEY) === update.version, update } : null;
    changed();
  });
}

/** Everything told, newest first, and how many of it are unread. */
export function noticesOf(s: typeof store): { all: Notice[]; unread: number } {
  const all: Notice[] = [...(s.update ? [s.update] : []), ...[...(s.list ?? []), ...s.reviews, ...s.news].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))];
  const unread = s.unread + s.reviews.filter((n) => !n.read).length + s.news.filter((n) => !n.read).length + (s.update && !s.update.read ? 1 : 0);
  return { all, unread };
}

/** The person's notifications as they are now; the component draws again when they change. */
export function useNotifications() {
  React.useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => version);
  React.useEffect(() => { poll(); }, []);
  return store;
}
