import { useSyncExternalStore } from 'react';
import { studioHost } from '@/lib/host';
import { currentAccount } from '@/lib/community-profiles';
import { requireAccount } from '@/lib/sign-in-gate';
import { openPlugins } from '@/lib/plugins-window';
import { boundaries, phaseAt, type Phase } from './schedule';

// Keep the locally reviewed offer isolated from published Community events and billing.
export const demoMode = import.meta.env.VITE_OPENFILM_FESTIVAL_PREVIEW === '1';
const built = demoMode || import.meta.env.VITE_OPENFILM_FESTIVAL_2027 === '1';
export const festivalPrefix = 'ny27-';
// The signed-out catalog is limited to public festival content. The Community stays behind its account gate.
let guestPage: string | null = null;
let guestResultsFor: string | undefined;
const readers = new Set<() => void>();
function watchPage(notify: () => void) {
  readers.add(notify);
  return () => { readers.delete(notify); };
}
export function useGuestPage() {
  return useSyncExternalStore(watchPage, () => guestPage);
}
export function useGuestResultsFor() {
  return useSyncExternalStore(watchPage, () => guestResultsFor);
}
export function changeGuestPage(page: string | null, resultsFor?: string) {
  guestPage = page;
  guestResultsFor = page === 'hub' ? resultsFor : undefined;
  for (const reader of readers) reader();
}
export function signInFromCatalog() {
  if (!guestPage) return false;
  const page = guestPage, resultsFor = guestResultsFor;
  changeGuestPage(null);
  if (requireAccount('join', () => showFestival(page, resultsFor), {onDismiss: () => showFestival(page, resultsFor)})) showFestival(page, resultsFor);
  return true;
}

export function showFestival(id: string, resultsFor?: string) {
  if (!demoMode && !currentAccount()) {
    changeGuestPage(id, resultsFor);
    return;
  }
  openPlugins({ line: id === 'hub' ? 'activities' : 'activity:' + festivalPrefix + id,
    sub: resultsFor ? festivalPrefix + resultsFor : null, fromHome: { query: '', category: null } });
}

type Snapshot = {
  visible: boolean; preview: boolean; phase: Phase; selected: Phase | null;
  startsAt: number; freeChat: boolean; sale: boolean;
};
const scheduled = Date.parse(boundaries[0][1]);
const hidden: Snapshot = { startsAt: scheduled, visible: false, preview: false, phase: 'before', selected: null, freeChat: false, sale: false };
let override: Phase | null = null;
const listeners = new Set<() => void>();
let tick: number | undefined;
let generation = 0;
function demo(): Snapshot {
  return { startsAt: scheduled, visible: true, preview: true, phase: override ?? phaseAt(Date.now()), selected: override, freeChat: true, sale: true };
}
let current = demoMode ? demo() : hidden;

function publish(next: Snapshot) {
  if (!next.visible && guestPage) changeGuestPage(null);
  if (current.startsAt === next.startsAt && current.visible === next.visible && current.phase === next.phase && current.selected === next.selected
    && current.freeChat === next.freeChat && current.sale === next.sale) return;
  current = next;
  for (const listener of listeners) listener();
}
function poll(now: number, wait: number) {
  const next = boundaries.map(([, date]) => Date.parse(date)).find(date => date > now);
  window.clearTimeout(tick);
  tick = window.setTimeout(refresh, next ? Math.min(wait, next - now) : wait);
}
function offline() {
  ++generation;
  publish(hidden);
  poll(Date.now(), 30_000);
}
async function refresh() {
  const token = ++generation;
  if (demoMode) {
    publish(demo());
    poll(Date.now(), 86400000);
    return;
  }
  // The native bridge arms free-only requests before it reports availability.
  // No bridge, old server, malformed status or network error means no promotion.
  try {
    const status = await studioHost?.festivalStatus?.();
    if (token !== generation) return;
    if (!status || !Number.isSafeInteger(status.now) || status.enabled !== true || !status.startsAt
      || !Number.isSafeInteger(status.startsAt) || status.startsAt > status.now) {
      publish(hidden);
      poll(status?.now ?? Date.now(), 30_000);
      return;
    }
    const phase = phaseAt(status.now);
    const live = phase === 'early' || phase === 'open';
    publish({ startsAt: status.startsAt, visible: phase !== 'before', phase, preview: false, selected: null,
      freeChat: live && status.freeChat === true, sale: live && status.sale === true });
    poll(status.now, phase === 'ended' ? 3600000 : 45_000);
  } catch {
    if (token === generation) offline();
  }
}
function subscribe(listener: () => void) {
  if (!built) return () => {};
  listeners.add(listener);
  if (listeners.size === 1) {
    void refresh();
    document.addEventListener('visibilitychange', refresh);
    if (!demoMode) {
      window.addEventListener('online', refresh);
      window.addEventListener('offline', offline);
    }
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      ++generation;
      window.clearTimeout(tick);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('online', refresh);
      window.removeEventListener('offline', offline);
      if (!demoMode) current = hidden;
    }
  };
}

export function previewPhase(phase: Phase | null) {
  if (!demoMode) return;
  override = phase;
  publish(demo());
}
export function useFestival() {
  return useSyncExternalStore(subscribe, () => current);
}

export function listedOffer(id: string, status: Snapshot) {
  return status.visible && (id === 'free' ? status.freeChat : (id === 'sale' || id === 'thanks') ? status.sale : true);
}
