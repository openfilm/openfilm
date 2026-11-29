/**
 * What the desktop sidebar keeps across the project tabs (each tab its own page, all of one origin): which sections
 * and projects are open in its tree, and how wide its edge was dragged. In browser storage, so every tab reads the same and a
 * change in one reaches the others (the storage event); only for this time if storage cannot be written.
 *
 * Going to another project opens that one in the tree and leaves the others as they were: the tree is the person's,
 * not the page's.
 */
import * as React from 'react';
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

function kept<T>(key: string, parse: (raw: string | null) => T, write: (value: T) => string) {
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
const collapsedSectionsStore = kept(COLLAPSED_SECTIONS_KEY,
  (raw) => (raw ?? '').split(',').filter((name): name is SidebarSection => name === 'pinned' || name === 'projects'),
  (list) => list.join(','));

export function useCollapsedSidebarSections(): [readonly SidebarSection[], (section: SidebarSection, collapsed: boolean) => void] {
  const collapsed = React.useSyncExternalStore(collapsedSectionsStore.subscribe, collapsedSectionsStore.get);
  const set = React.useCallback((section: SidebarSection, hide: boolean) => {
    const current = collapsedSectionsStore.get();
    if (current.includes(section) === hide) return;
    collapsedSectionsStore.set(hide ? [...current, section] : current.filter(name => name !== section));
  }, []);
  return [collapsed, set];
}

/** The width the sidebar's edge was dragged to; null while it never was. */
export const useSidebarWidth = (): number | null => React.useSyncExternalStore(widthStore.subscribe, widthStore.get, () => null);
/** `keep` false while the edge is being dragged (every tab told once, at its release). */
export const setSidebarWidth = (width: number, keep = true): void => widthStore.set(clampSidebarWidth(width), keep);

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
