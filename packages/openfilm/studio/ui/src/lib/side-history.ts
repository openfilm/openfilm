/**
 * Where one has been in the window, one history for all of it (as a browser's): the conversations (a
 * project's chat and editor, no page over them) and the sidebar's pages: Chat's home, the projects (a folder, the
 * recycle bin), the library (a place, a folder of it), the Community (a place, a thing's page; the person's own
 * profile among them).
 * Back and Forward (⌘[ and ⌘]) are in the window's corner beside the sidebar's button (components/SidePage
 * `SideSteps`, drawn by shell/top-bar), and go across all of it: from the library back to the conversation one left
 * for it, from there back to the Community.
 *
 * Each of the app's tabs is a page of its own, so the history is kept in this browser's storage, one for every page of
 * the window: the page in front writes it, a step in one tab is the way back in the next. A page says where it is as
 * it changes (`here`), and again as its tab comes to the front. Back and Forward go to a place: a page shown already is
 * told to go there (`register`), another is shown (shell/top-bar `attach`) and takes the place as it opens
 * (`pending`); a conversation is opened, in its project's tab, which puts away the page it had over it as it arrives.
 */
import * as React from 'react';
import { buildTold } from './fresh-page.ts';

/** Carry a home search into just the matching community collection. */
export interface HomeSelection { query: string; category: string | null }

export type SideSpot =
  | { page: 'home' }
  | { page: 'projects'; folder: string | null; bin: boolean }
  | { page: 'library'; place: string | null; at: string; item?: string | null }
  | { page: 'community'; line: string; item: string | null; sub: string | null; fromHome?: HomeSelection | undefined }
  | { page: 'chat'; project: string; session: string | null };
type Page = Exclude<SideSpot['page'], 'chat'>;

/** What the window shows the history with: its pages, this page's project, and how a conversation is opened. */
export interface HistoryHost {
  show: (page: Page | null) => void;
  /** this page's project ('' for the window with none open) */
  project: string;
  openChat: (project: string, session: string | null) => void;
}

const KEY = 'openfilm.history';
const LIMIT = 100;
/* a step back or on is being taken until `settling`: what the pages say meanwhile is them getting there, not a step */
const SETTLE_MS = 800;
/* how long a project's tab has to come to the front after Back or Forward opened its conversation */
const ARRIVE_MS = 4000;
interface Kept { entries: SideSpot[]; index: number; settling: number; arrive: { project: string; until: number } | null }

/* the history as this page last wrote it, should storage not be there */
let memory: Kept = { entries: [], index: -1, settling: 0, arrive: null };
function read(): Kept {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw === null) return memory;
    const kept = JSON.parse(raw) as Partial<Kept>;
    if (!Array.isArray(kept.entries) || typeof kept.index !== 'number') return memory;
    return { entries: kept.entries, index: Math.min(kept.index, kept.entries.length - 1), settling: Number(kept.settling) || 0, arrive: kept.arrive ?? null };
  } catch { return memory; }
}
function write(next: Kept): void {
  memory = next;
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* this page's alone */ }
  emit();
}

const listeners = new Set<() => void>();
let snapshot = { back: false, forward: false };
function emit(): void {
  const kept = read();
  const back = kept.index > 0;
  const forward = kept.index < kept.entries.length - 1;
  if (back !== snapshot.back || forward !== snapshot.forward) snapshot = { back, forward };
  for (const listener of listeners) listener();
}
const same = (a: SideSpot | undefined | null, b: SideSpot) => Boolean(a) && JSON.stringify(a) === JSON.stringify(b);
const inFront = () => typeof document === 'undefined' || document.visibilityState === 'visible';

/* this page's own: where it is, the place a page is taken to as it opens, how it shows things, its pages' ways there */
let mine: SideSpot | null = null;
let pendingSpot: SideSpot | null = null;
let host: HistoryHost | null = null;
const appliers = new Map<Page, (spot: SideSpot) => void>();
buildTold({ place: () => pendingSpot ?? mine });

/* a new step where the history is, unless it is where one is, or Back or Forward is getting there */
function step(spot: SideSpot): void {
  const kept = read();
  if (same(kept.entries[kept.index], spot) || Date.now() < kept.settling) return;
  const entries = [...kept.entries.slice(0, kept.index + 1), spot].slice(-LIMIT);
  write({ ...kept, entries, index: entries.length - 1 });
}

/* a conversation of this page's project asked for by Back or Forward from another tab: its page put away. True when
   it was. */
function arrived(): boolean {
  const kept = read();
  if (!host || !kept.arrive || kept.arrive.project !== host.project || Date.now() > kept.arrive.until) return false;
  write({ ...kept, arrive: null });
  host.show(null);
  return true;
}

function go(by: number): void {
  const kept = read();
  const saved = kept.entries[kept.index + by] as SideSpot | { page: 'explore'; tab?: string; query?: string } | undefined;
  // A history written before the standalone list was retired can still lead to the same collection.
  const spot: SideSpot | undefined = saved?.page === 'explore' ? {
    page: 'community', line: saved.tab === 'articles' ? 'tutorials' : 'examples', sub: null, item: null,
    fromHome: { query: saved.query ?? '', category: saved.tab?.startsWith('category:') ? saved.tab.slice(9) : null },
  } : saved;
  if (!spot) return;
  const now = Date.now();
  if (spot.page === 'chat') {
    const away = spot.project !== host?.project;
    write({ ...kept, index: kept.index + by, settling: now + SETTLE_MS, arrive: away ? { project: spot.project, until: now + ARRIVE_MS } : null });
    if (!away) host?.show(null);
    host?.openChat(spot.project, spot.session);
    return;
  }
  const from = mine;
  write({ ...kept, index: kept.index + by, settling: now + SETTLE_MS, arrive: null });
  const apply = appliers.get(spot.page);
  /* the Community is always there to be told; another page is told when it is the one shown, else shown and told */
  if (apply && (spot.page === 'community' || from?.page === spot.page)) { apply(spot); return; }
  pendingSpot = spot;
  host?.show(spot.page);
  if (apply) apply(spot);
}

/* another page wrote the history: Back and Forward here say so; this tab come to the front: where it is, a step */
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => { if (event.key === KEY) emit(); });
  document.addEventListener('visibilitychange', () => {
    if (!inFront() || arrived()) return;
    if (mine) step(mine);
  });
}

export const sideHistory = {
  /** where this page is now (a page of the sidebar's, or its conversation): a step when it is the page in front */
  here(spot: SideSpot): void {
    mine = spot;
    if (inFront()) step(spot);
  },
  /** go to a place from elsewhere (the chat's Assets: "Manage in the Library"): its page shown on it */
  open(spot: Exclude<SideSpot, { page: 'chat' }>): void {
    const apply = appliers.get(spot.page);
    /* the page is open: told now; else it takes the place as it opens */
    if (apply) { pendingSpot = null; host?.show(spot.page); apply(spot); return; }
    pendingSpot = spot;
    host?.show(spot.page);
  },
  /** A direct return also works when a quick navigation was not recorded during history restoration. */
  backToHome(): void {
    const { entries, index } = read();
    if (entries[index - 1]?.page === 'home') go(-1);
    else sideHistory.open({ page: 'home' });
  },
  back: () => go(-1),
  forward: () => go(1),
  /** how this page shows what the history goes to (the shell's); a conversation it was asked for is shown */
  attach(next: HistoryHost | null): void {
    host = next;
    if (next && inFront()) arrived();
  },
  /** back to the film (the chat and the editor), the page put away */
  leave(): void { host?.show(null); },
  /** how a page shown goes to one of its places; returns the way to stop */
  register(page: Page, fn: (spot: SideSpot) => void): () => void {
    appliers.set(page, fn);
    return () => { if (appliers.get(page) === fn) appliers.delete(page); };
  },
  /** the place Back or Forward is taking a page to as it opens (taken once) */
  pending<P extends Page>(page: P): Extract<SideSpot, { page: P }> | null {
    if (pendingSpot?.page !== page) return null;
    const spot = pendingSpot as Extract<SideSpot, { page: P }>;
    pendingSpot = null;
    return spot;
  },
};

/** Back and Forward, each there when there is somewhere to go. */
export function useSideHistory(): { back: (() => void) | undefined; forward: (() => void) | undefined } {
  const can = React.useSyncExternalStore((l) => { listeners.add(l); emit(); return () => { listeners.delete(l); }; }, () => snapshot);
  return { back: can.back ? sideHistory.back : undefined, forward: can.forward ? sideHistory.forward : undefined };
}
