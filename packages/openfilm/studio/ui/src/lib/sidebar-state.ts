/**
 * What the desktop sidebar keeps across the project tabs (each tab its own page, all of one origin): which sections
 * and projects are open in its tree, and how wide its edge was dragged. In browser storage, so every tab reads the same and a
 * change in one reaches the others (the storage event); only for this time if storage cannot be written.
 *
 * Going to another project opens that one in the tree and leaves the others as they were: the tree is the person's,
 * not the page's.
 */
import * as React from 'react';
import type { HostConversationList } from './host.ts';
import { frameQueue } from './frame-queue.ts';
import { PROJECT_SIDEBAR_WIDTH } from './hover-open.ts';

const OPEN_KEY = 'openfilm.sidebar.open';
const WIDTH_KEY = 'openfilm.sidebar.width';
const COLLAPSED_SECTIONS_KEY = 'openfilm.sidebar.collapsed-sections';
type SidebarSection = 'pinned' | 'projects';
/** at most this many projects are remembered open, the latest kept */
const OPEN_LIMIT = 200;

/** The docked sidebar's width, dragged by its edge: from 200 to 300 px (224, PROJECT_SIDEBAR_WIDTH, until dragged). */
export const SIDEBAR_WIDTH = { min: 200, max: 300 } as const;
export const clampSidebarWidth = (width: number): number =>
  Math.round(Math.min(SIDEBAR_WIDTH.max, Math.max(SIDEBAR_WIDTH.min, width)));

/**
 * The docked sidebar's width in a window `windowWidth` wide. Never dragged: 224, less in a narrow window (a fifth of it,
 * room given back to the editor). Dragged: what the person chose, up to three tenths of the window.
 */
export function dockedSidebarWidth(dragged: number | null, windowWidth: number): number {
  if (dragged === null) return Math.min(PROJECT_SIDEBAR_WIDTH, Math.floor(windowWidth / 5));
  return Math.min(clampSidebarWidth(dragged), Math.max(SIDEBAR_WIDTH.min, Math.floor(windowWidth * 0.3)));
}

/** The projects remembered open, from what storage holds (anything else: none). */
export function parseOpen(raw: string | null): readonly string[] {
  try {
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string').slice(-OPEN_LIMIT) : [];
  } catch {
    return [];
  }
}

export function parseWidth(raw: string | null): number | null {
  const width = raw === null ? NaN : Number(raw);
  return Number.isFinite(width) ? clampSidebarWidth(width) : null;
}

/** A value kept in browser storage under `key`: every tab of the app reads the same, and hears the others change it. */
export function kept<T>(key: string, parse: (raw: string | null) => T, write: (value: T) => string) {
  const read = (): T => {
    try { return parse(localStorage.getItem(key)); } catch { return parse(null); }
  };
  let value: T | undefined;
  const listeners = new Set<() => void>();
  const emit = () => { for (const listener of listeners) listener(); };
  return {
    get: (): T => (value === undefined ? (value = read()) : value),
    set(next: T, keep = true) {
      value = next;
      if (keep) { try { localStorage.setItem(key, write(next)); } catch { /* kept for this time only */ } }
      emit();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      const other = (event: StorageEvent) => { if (event.key === key) { value = read(); emit(); } };
      if (listeners.size === 1 && typeof window !== 'undefined') window.addEventListener('storage', other);
      return () => { listeners.delete(listener); if (!listeners.size && typeof window !== 'undefined') window.removeEventListener('storage', other); };
    },
  };
}

const openStore = kept(OPEN_KEY, parseOpen, (list) => JSON.stringify(list));
const widthStore = kept(WIDTH_KEY, parseWidth, (width) => String(width));
const collapsedSectionsStore = kept(COLLAPSED_SECTIONS_KEY, (raw): SidebarSection[] => {
  const names = new Set((raw ?? '').split(','));
  /* Preserve a folded project list from builds that called it "Recent". */
  if (names.has('recent')) names.add('projects');
  return (['pinned', 'projects'] as const).filter(name => names.has(name));
}, list => list.join(','));

export function useCollapsedSidebarSections(): [readonly SidebarSection[], (section: SidebarSection, collapsed: boolean) => void] {
  const collapsed = React.useSyncExternalStore(collapsedSectionsStore.subscribe, collapsedSectionsStore.get);
  const set = React.useCallback((section: SidebarSection, hide: boolean) => {
    const current = collapsedSectionsStore.get();
    if (current.includes(section) === hide) return;
    collapsedSectionsStore.set(hide ? [...current, section] : current.filter(name => name !== section));
  }, []);
  return [collapsed, set];
}

/**
 * The conversations under each project as a page last read them. Every project's page draws its own sidebar and starts
 * with nothing read: it starts from these, so going to another project never shows the tree empty and filling up again.
 * Read anew at once, as anything may have changed since.
 */
const CHATS_KEY = 'openfilm.sidebar.chats';
/** at most this many projects' lists are kept, those read last */
const CHATS_LIMIT = 200;
type Lists = Record<string, HostConversationList>;

export function parseChats(raw: string | null): Lists {
  try {
    const kept: unknown = raw ? JSON.parse(raw) : null;
    if (!kept || typeof kept !== 'object' || Array.isArray(kept)) return {};
    return Object.fromEntries(Object.entries(kept as Record<string, HostConversationList | null>).flatMap(([id, list]) =>
      Array.isArray(list?.sessions) && list.sessions.every(session => typeof session?.id === 'string' && typeof session.title === 'string')
        ? [[id, { current: typeof list.current === 'string' ? list.current : null, sessions: list.sessions }]] : []));
  } catch {
    return {};
  }
}

/** `kept` with what was read now: a list replaces its project's, null (it could not be read) leaves it as it was. */
export function withChats(kept: Lists, read: Record<string, HostConversationList | null>): Lists {
  const next = { ...kept };
  for (const [id, list] of Object.entries(read)) {
    if (!list) continue;
    delete next[id];
    next[id] = { current: list.current, sessions: list.sessions };
  }
  return Object.fromEntries(Object.entries(next).slice(-CHATS_LIMIT));
}

export const keptChats = (): Lists => {
  try { return parseChats(localStorage.getItem(CHATS_KEY)); } catch { return {}; }
};
export const keepChats = (read: Record<string, HostConversationList | null>): void => {
  try { localStorage.setItem(CHATS_KEY, JSON.stringify(withChats(keptChats(), read))); } catch { /* read again, then */ }
};

/** A project resumes its conversation. A new one with something being written in it (`writing`), or shown in an open tab,
 * is resumed too, though it is on no list yet.
 * The host puts pinned conversations first, so use the date when the last conversation is gone. */
export function recentSession({ current, sessions, writing }: HostConversationList, open: boolean): string | null {
  const last = sessions.find(session => session.id === current);
  if (current && (last ? !last.archived : open || writing)) return current;
  let latest: (typeof sessions)[number] | undefined;
  for (const session of sessions) {
    if (!session.archived && (!latest || (session.updatedAt ?? '') > (latest.updatedAt ?? ''))) latest = session;
  }
  return latest?.id ?? null;
}

/**
 * The order the person dragged the tree into: the projects, the pinned conversations (`project\nconversation`), and each
 * project's own conversations. What was never dragged keeps the order it comes in.
 */
export type SidebarOrder = { projects?: readonly string[]; pinned?: readonly string[]; chats?: Readonly<Record<string, readonly string[]>> };
const ORDER_KEY = 'openfilm.sidebar.order';
const ids = (value: unknown): string[] | undefined =>
  Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : undefined;

/** The order as storage holds it (anything else: none). */
export function parseOrder(raw: string | null): SidebarOrder {
  try {
    const kept: unknown = raw ? JSON.parse(raw) : null;
    if (!kept || typeof kept !== 'object' || Array.isArray(kept)) return {};
    const { projects, pinned, chats } = kept as Record<string, unknown>;
    const order: { projects?: string[]; pinned?: string[]; chats?: Record<string, string[]> } = {};
    if (ids(projects)) order.projects = ids(projects);
    if (ids(pinned)) order.pinned = ids(pinned);
    if (chats && typeof chats === 'object' && !Array.isArray(chats)) {
      order.chats = {};
      for (const [project, list] of Object.entries(chats)) { const listed = ids(list); if (listed) order.chats[project] = listed; }
    }
    return order;
  } catch {
    return {};
  }
}

/**
 * `items` in the order dragged: those never placed first, as they come (a new project, a new conversation: on top), then
 * the placed ones in their order.
 */
export function inOrder<T>(items: readonly T[], key: (item: T) => string, order: readonly string[] | undefined): T[] {
  if (!order?.length) return [...items];
  const at = new Map(order.map((id, index) => [id, index]));
  const placed = items.filter(item => at.has(key(item))).sort((a, b) => at.get(key(a))! - at.get(key(b))!);
  return [...items.filter(item => !at.has(key(item))), ...placed];
}

/** Both modes share a fixed project list. New projects go above the saved order. Even when two
 * creation times tie or are missing, the API's last-opened order cannot move a row. */
export function sidebarProjects<T extends { id: string; createdAt?: number }>(rows: readonly T[], order?: readonly string[]): T[] {
  const newest = [...rows].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0) || a.id.localeCompare(b.id));
  return inOrder(newest, row => row.id, order);
}

/**
 * `list` with `id` put before or after `target` (null, or one not in it: at the top); `id` need not be in it yet. Dropped
 * on itself, nothing moves.
 */
export function moveInList(list: readonly string[], id: string, target: string | null, edge: 'before' | 'after'): string[] {
  if (target === id && list.includes(id)) return [...list];
  const rest = list.filter(item => item !== id);
  const at = target === null ? -1 : rest.indexOf(target);
  if (at < 0) return [id, ...rest];
  rest.splice(edge === 'after' ? at + 1 : at, 0, id);
  return rest;
}

const orderStore = kept(ORDER_KEY, parseOrder, (order) => JSON.stringify(order));
const noOrder: SidebarOrder = {};
/** The order dragged, and a change to it (the parts given replace theirs; a project's conversations, that project's). */
export function useSidebarOrder(): [SidebarOrder, (change: SidebarOrder) => void] {
  const order = React.useSyncExternalStore(orderStore.subscribe, orderStore.get, () => noOrder);
  const set = React.useCallback((change: SidebarOrder) => {
    const now = orderStore.get();
    orderStore.set({ ...now, ...change, ...(change.chats ? { chats: { ...now.chats, ...change.chats } } : {}) });
  }, []);
  return [order, set];
}

/** The width the sidebar's edge was dragged to; null while it never was. */
export const useSidebarWidth = (): number | null => React.useSyncExternalStore(widthStore.subscribe, widthStore.get, () => null);
/** `keep` false while the edge is being dragged (every tab told once, at its release). */
export const setSidebarWidth = (width: number, keep = true): void => widthStore.set(clampSidebarWidth(width), keep);

/**
 * A list of the sidebar scrolled as the other tabs' pages have it (each draws its own sidebar, so going to another
 * project never moves the list under the pointer): told by the page in front, taken up by the others. `apart`: this
 * page's alone for now (searched: a short list of what was found must not change where the other tabs are scrolled).
 */
export function useSharedScroll(list: React.RefObject<HTMLElement | null>, key: string, apart = false): void {
  React.useLayoutEffect(() => {
    const el = list.current;
    if (!el || apart) return undefined;
    const take = () => {
      try {
        const at = Number(localStorage.getItem(key));
        if (Number.isFinite(at) && Math.abs(el.scrollTop - at) >= 1) el.scrollTop = at;
      } catch { /* this page's own, then */ }
    };
    take();
    const tell = () => {
      if (document.visibilityState !== 'visible') return;
      frameQueue.put(tell, 'paint', () => { try { localStorage.setItem(key, String(Math.round(el.scrollTop))); } catch { /* this page's own */ } });
    };
    const told = (event: StorageEvent) => { if (event.key === key) take(); };
    const shown = () => { if (document.visibilityState === 'visible') take(); };
    el.addEventListener('scroll', tell, { passive: true });
    window.addEventListener('storage', told);
    document.addEventListener('visibilitychange', shown);
    return () => {
      frameQueue.cancel(tell);
      el.removeEventListener('scroll', tell);
      window.removeEventListener('storage', told);
      document.removeEventListener('visibilitychange', shown);
    };
  }, [list, key, apart]);
}

/**
 * The projects open in the tree, and how to open or fold one. `current` (the page's project) is opened when the page
 * comes to it; folding it afterwards is the person's to do.
 */
export function useOpenProjects(current: string): [ReadonlySet<string>, (id: string, open: boolean) => void] {
  const list = React.useSyncExternalStore(openStore.subscribe, openStore.get, () => []);
  const set = React.useCallback((id: string, open: boolean) => {
    const now = openStore.get().filter((item) => item !== id);
    openStore.set(open ? [...now, id].slice(-OPEN_LIMIT) : now);
  }, []);
  /* the project this page came to: open from its first frame, then kept with the rest */
  const came = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (came.current === current) return;
    came.current = current;
    /* the window's home has no project ('') */
    if (current && !openStore.get().includes(current)) set(current, true);
  }, [current, set]);
  const open = React.useMemo(() => new Set(came.current === current || !current ? list : [...list, current]), [list, current]);
  return [open, set];
}
