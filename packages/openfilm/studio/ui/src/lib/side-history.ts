/**
 * Where one has been among the desktop sidebar's pages, one history for all of them (as a browser's): the projects
 * (a folder, the recycle bin), the library (a folder of it), the Community (a place, a thing's page; the person's own
 * profile among them). Every page's bar has Back and Forward (components/SidePage `SidePageSteps`), and they go across
 * pages: from a skill's page back to the library folder one came from.
 *
 * A page says where it is as it changes (`here`); Back and Forward go to a place: the page shown already is told to go
 * there (`register`), another is shown (shell/top-bar `setShow`) and takes the place as it opens (`pending`).
 */
import * as React from 'react';

export type SideSpot =
  | { page: 'projects'; folder: string | null; bin: boolean }
  | { page: 'library'; place: string | null; at: string; item?: string | null }
  | { page: 'community'; line: string; item: string | null; sub: string | null };
type Page = SideSpot['page'];

let entries: SideSpot[] = [];
let index = -1;
/* a step back or on is being taken: what the pages say meanwhile is them getting there, not a new step */
let settlingUntil = 0;
let pendingSpot: SideSpot | null = null;
let show: ((page: Page | null) => void) | null = null;
const appliers = new Map<Page, (spot: SideSpot) => void>();
const listeners = new Set<() => void>();
let snapshot = { back: false, forward: false };
const emit = () => {
  snapshot = { back: index > 0, forward: index < entries.length - 1 };
  for (const listener of listeners) listener();
};
const same = (a: SideSpot | undefined, b: SideSpot) => Boolean(a) && JSON.stringify(a) === JSON.stringify(b);

function go(step: number): void {
  const spot = entries[index + step];
  if (!spot) return;
  const from = entries[index];
  index += step;
  settlingUntil = Date.now() + 600;
  emit();
  const apply = appliers.get(spot.page);
  /* the Community is always there to be told; another page is told when it is the one shown, else shown and told */
  if (apply && (spot.page === 'community' || from?.page === spot.page)) { apply(spot); return; }
  pendingSpot = spot;
  show?.(spot.page);
  if (apply) apply(spot);
}

export const sideHistory = {
  /** where a page is now: a new step, unless it is where one is, or Back or Forward is getting there */
  here(spot: SideSpot): void {
    if (same(entries[index], spot)) return;
    if (Date.now() < settlingUntil) return;
    entries = [...entries.slice(0, index + 1), spot].slice(-100);
    index = entries.length - 1;
    emit();
  },
  /** go to a place from elsewhere (the chat's Assets: "Manage in the Library"): its page shown on it */
  open(spot: SideSpot): void {
    const apply = appliers.get(spot.page);
    /* the page is open: told now; else it takes the place as it opens */
    if (apply) { pendingSpot = null; show?.(spot.page); apply(spot); return; }
    pendingSpot = spot;
    show?.(spot.page);
  },
  back: () => go(-1),
  forward: () => go(1),
  /** how a page not shown is shown (the shell's) */
  setShow(fn: ((page: Page | null) => void) | null): void { show = fn; },
  /** back to the film (the chat and the editor), the page put away */
  leave(): void { show?.(null); },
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

export function useSideHistory(): { back: (() => void) | undefined; forward: (() => void) | undefined } {
  const can = React.useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => snapshot);
  return { back: can.back ? sideHistory.back : undefined, forward: can.forward ? sideHistory.forward : undefined };
}
