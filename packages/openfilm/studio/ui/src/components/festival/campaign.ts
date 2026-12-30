import { useSyncExternalStore } from 'react';
import { currentAccount } from '@/lib/community-profiles';
import { requireAccount } from '@/lib/sign-in-gate';
import { openPlugins } from '@/lib/plugins-window';
import { boundaries, phaseAt, type Phase } from './schedule';

// Keep the locally reviewed offer isolated from published Community events and billing.
export const demoMode = import.meta.env.VITE_OPENFILM_FESTIVAL_PREVIEW === '1';
export const festivalEnabled = demoMode || import.meta.env.VITE_OPENFILM_FESTIVAL_2027 === '1';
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

let override: Phase | null = null;
const listeners = new Set<() => void>();
let tick: number | undefined;
function notify() { for (const listener of listeners) listener(); }
function refresh() {
  window.clearTimeout(tick);
  const now = Date.now();
  const next = boundaries.map(([, date]) => Date.parse(date)).find(date => date > now);
  if (next) tick = window.setTimeout(refresh, Math.min(86400000, next - now));
  notify();
}
function subscribe(listener: () => void) {
  if (!festivalEnabled) return () => {};
  if (!listeners.size) {
    refresh();
    document.addEventListener('visibilitychange', refresh);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      window.clearTimeout(tick);
      document.removeEventListener('visibilitychange', refresh);
    }
  };
}

export function previewPhase(phase: Phase | null) {
  if (!demoMode) return;
  override = phase;
  notify();
}
export function useFestival() {
  const selected = useSyncExternalStore(subscribe, () => override);
  const now = useSyncExternalStore(subscribe, () => phaseAt(Date.now()));
  return { visible: festivalEnabled, preview: demoMode, phase: selected ?? now, selected };
}
