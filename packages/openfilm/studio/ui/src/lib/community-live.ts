/**
 * What changes in the Community, as Studio hears it from OpenFilm's service (studio/server/community-live.mjs) and
 * tells its pages over their stream of events (`{ type: 'community', … }`, App.tsx):
 *
 *   index          what the Community lists changed: the lists shown read again (useCommunityIndexEra)
 *   social         likes, comments or remixes changed on these entries (`*`: any)
 *   notifications  the account's own, and how many are unread now
 *   submissions    one of the account's submissions changed state
 *
 * `live`: whether Studio hears it now. A visible Community checks its index less often while the stream is live.
 *
 * Every OpenFilm is told a change at the same moment, so what is read again for it is not read at once by all: within
 * a moment or two on a page shown (spread), when it is next shown on one that is not. The counts come with the change
 * and are put in place, nothing read.
 */
import * as React from 'react';

/** An entry's counts, as the Community says them. */
export type SocialCount = { likes: number; comments: number; remixes?: number; views?: number };

export type CommunityChange =
  | { change: 'index' }
  | { change: 'social'; ids: string[]; items?: Record<string, SocialCount> }
  | { change: 'notifications'; unread: number }
  | { change: 'badges' }
  | { change: 'submissions' };

/** What Studio passes on: a change, or whether it hears the Community now. */
export type CommunityEvent = Partial<CommunityChange> & { live?: boolean };

let live = false;
/** how many times what the Community lists changed while this page was open */
let indexEra = 0;
const hearers = new Set<(change: CommunityChange) => void>();
const liveHearers = new Set<(live: boolean) => void>();
const eraHearers = new Set<() => void>();

/** Whether Studio hears the Community's changes as they happen now. */
export const communityLive = () => live;
/** How many times what the Community lists changed while this page was open (useCommunityIndexEra, outside React). */
export const communityIndexEra = () => indexEra;

/** Hears each change; returns how it stops. */
export function onCommunityChange(fn: (change: CommunityChange) => void): () => void {
  hearers.add(fn);
  return () => { hearers.delete(fn); };
}

/** Hears Studio start or stop hearing the Community; returns how it stops. */
export function onCommunityLive(fn: (live: boolean) => void): () => void {
  liveHearers.add(fn);
  return () => { liveHearers.delete(fn); };
}

/** What Studio told the page (App.tsx's stream of events). */
export function heardFromStudio(event: CommunityEvent): void {
  if (typeof event.live === 'boolean' && event.live !== live) {
    live = event.live;
    for (const fn of [...liveHearers]) fn(live);
  }
  const change = changeOf(event);
  if (!change) return;
  /* what is read again for it: spread; counts said with it: in place now */
  if (change.change === 'index' || (change.change === 'social' && !change.items)) readsAgain(change);
  else tell(change);
}

function tell(change: CommunityChange): void {
  if (change.change === 'index') { indexEra += 1; for (const fn of [...eraHearers]) fn(); }
  for (const fn of [...hearers]) fn(change);
}

/**
 * What the lists hold changed here, not in the Community: films or posts past what its index carries were read
 * (lib/community-feed). The lists read again as for a change of the index, without reading it.
 */
export function listsGrew(): void {
  indexEra += 1;
  for (const fn of [...eraHearers]) fn();
}

let revision: string | undefined;
let checking: Promise<number> | undefined;

/** The visit already shows the last lists. Notify all readers together once Studio has
 * finished checking the index, including when only the order of the picks changed. */
export function refreshCommunity(): Promise<number> {
  checking ??= fetch('/api/community/refresh', { cache: 'no-store' }).then(async (response) => {
    if (!response.ok) throw new Error(String(response.status));
    const result = await response.json() as { revision?: string; retryAfterMs?: number };
    if (!result.revision) return result.retryAfterMs || 5000;
    if (revision !== result.revision) {
      revision = result.revision;
      tell({ change: 'index' });
    }
    return live ? 120_000 : 30_000;
  }).catch(() => 10_000).finally(() => { checking = undefined; });
  return checking;
}

/** Also catches missed pushes on resume. A hidden or closed Community does no polling. */
export function watchCommunity(): () => void {
  let stopped = false;
  let timer: number | undefined;
  const check = () => {
    window.clearTimeout(timer);
    if (document.hidden) return;
    void refreshCommunity().then((delay) => {
      if (stopped || document.hidden) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(check, delay);
    });
  };
  // A push may have raced a failed read. Check again after it, even if the stream is live.
  const stop = onCommunityChange((change) => {
    if (change.change === 'index' && !checking && !document.hidden) check();
  });
  check();
  window.addEventListener('focus', check);
  window.addEventListener('online', check);
  document.addEventListener('visibilitychange', check);
  return () => {
    stopped = true;
    stop();
    window.clearTimeout(timer);
    window.removeEventListener('focus', check);
    window.removeEventListener('online', check);
    document.removeEventListener('visibilitychange', check);
  };
}

/** Over how long the pages shown read again what changed. */
export const SPREAD_MS = 2000;
const shown = () => typeof document === 'undefined' || document.visibilityState === 'visible';
/* the changes waiting to be told, one of each kind (the entries of several put together) */
const waiting = new Map<CommunityChange['change'], CommunityChange>();
let waitingTimer: ReturnType<typeof setTimeout> | null = null;

function readsAgain(change: CommunityChange): void {
  const before = waiting.get(change.change);
  if (change.change === 'social' && before?.change === 'social') {
    const ids = [...new Set([...before.ids, ...change.ids])];
    waiting.set('social', { change: 'social', ids: ids.includes('*') ? ['*'] : ids });
  } else waiting.set(change.change, change);
  if (shown()) waitingTimer ??= setTimeout(tellWaiting, Math.random() * SPREAD_MS);
}

function tellWaiting(): void {
  waitingTimer = null;
  if (!shown()) return;
  const all = [...waiting.values()];
  waiting.clear();
  for (const change of all) tell(change);
}

/** Runs `fn` within SPREAD_MS on a page shown, or when the page is next shown (each OpenFilm at its own moment). */
export function spread(fn: () => void): void {
  if (shown()) { setTimeout(fn, Math.random() * SPREAD_MS); return; }
  const then = () => { if (!shown()) return; document.removeEventListener('visibilitychange', then); fn(); };
  document.addEventListener('visibilitychange', then);
}

/* shown again: what waited told now (people come back at their own moments) */
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (shown() && waiting.size && !waitingTimer) tellWaiting(); });

function changeOf(event: CommunityEvent): CommunityChange | null {
  switch (event.change) {
    case 'index': return { change: 'index' };
    case 'social': {
      const ids = Array.isArray(event.ids) ? event.ids.filter((id): id is string => typeof id === 'string') : ['*'];
      const items = event.items && typeof event.items === 'object' && !ids.includes('*') ? event.items : undefined;
      return { change: 'social', ids, ...(items ? { items } : {}) };
    }
    case 'notifications': return typeof event.unread === 'number' ? { change: 'notifications', unread: event.unread } : null;
    case 'badges': return { change: 'badges' };
    case 'submissions': return { change: 'submissions' };
    default: return null;
  }
}

export function subscribeCommunityIndex(fn: () => void): () => void {
  eraHearers.add(fn);
  return () => { eraHearers.delete(fn); };
}

/**
 * A number that goes up each time what the Community lists changes: a list read in an effect names it among the
 * effect's dependencies, and is read again when it does.
 */
export function useCommunityIndexEra(): number {
  return React.useSyncExternalStore(subscribeCommunityIndex, () => indexEra, () => indexEra);
}
