/**
 * What the person is told about in the Community (someone followed them, commented on what they shared, answered their
 * comment), through Studio (community-share.mjs). No messages, nothing live: how many are unread is asked every two
 * minutes and when the window comes back to the front; the list when it is opened.
 */
import * as React from 'react';

export interface CommunityNotification {
  id: string;
  kind: 'follow' | 'comment' | 'reply';
  createdAt: string;
  read: boolean;
  actor: { name: string; displayName: string; avatar: string | null };
  entry?: { id: string; title: string; hosted: boolean };
  comment?: { id: string; excerpt: string };
}

const EVERY_MS = 120_000;

async function call<T>(path: string, method = 'GET', json?: unknown): Promise<T> {
  const res = await fetch(`/api/community/${path}`, { method, ...(json === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(json) }) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(String(body.error ?? `Studio answered ${res.status}`));
  return body as T;
}

const store = { unread: 0, signedIn: false, list: null as CommunityNotification[] | null };
let version = 0;
const listeners = new Set<() => void>();
const changed = () => { version += 1; for (const l of listeners) l(); };
let polling = false;

/** Asks how many are unread now. */
export async function checkNotifications(): Promise<void> {
  try {
    const r = await call<{ signedIn: boolean; unread: number }>('notifications/unread');
    if (r.unread !== store.unread || r.signedIn !== store.signedIn) { store.unread = r.unread; store.signedIn = r.signedIn; changed(); }
  } catch { /* asked again later */ }
}

/** Reads the latest. */
export async function loadNotifications(): Promise<void> {
  try {
    const r = await call<{ signedIn: boolean; notifications: CommunityNotification[]; unread: number }>('notifications');
    store.list = r.notifications; store.unread = r.unread; store.signedIn = r.signedIn;
  } catch { store.list = store.list ?? []; }
  changed();
}

/** Marks these (none: all) read. */
export async function markNotificationsRead(ids?: string[]): Promise<void> {
  const before = store.list;
  if (store.list) { store.list = store.list.map((n) => (!ids || ids.includes(n.id) ? { ...n, read: true } : n)); }
  store.unread = ids ? Math.max(0, store.unread - (before ?? []).filter((n) => ids.includes(n.id) && !n.read).length) : 0;
  changed();
  try { const r = await call<{ unread: number }>('notifications/read', 'POST', ids ? { ids } : {}); store.unread = r.unread; changed(); } catch { /* shown read here; told again next time if not */ }
}

/* asked every two minutes while Studio is open, and as its window comes to the front */
function poll() {
  if (polling || typeof window === 'undefined') return;
  polling = true;
  void checkNotifications();
  window.setInterval(() => { if (document.visibilityState === 'visible') void checkNotifications(); }, EVERY_MS);
  window.addEventListener('focus', () => { void checkNotifications(); });
}

/** The person's notifications as they are now; the component draws again when they change. */
export function useNotifications() {
  React.useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => version);
  React.useEffect(() => { poll(); }, []);
  return store;
}
