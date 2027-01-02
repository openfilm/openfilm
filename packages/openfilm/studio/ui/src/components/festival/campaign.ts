import { useState, useSyncExternalStore } from 'react';
// Shared with the desktop chat picker, where @/ refers to the chat package.
import { studioHost } from '../../lib/host';
import { keepsakeScope } from '../../lib/keepsakes';
import { requireAccount } from '../../lib/sign-in-gate';
import { openPlugins } from '../../lib/plugins-window';
import { beijingDate, beijingMidnight, boundaries, DAY, phaseAt, type Phase } from './schedule';

// Keep the locally reviewed offer isolated from published Community events and billing.
export const demoMode = import.meta.env.VITE_OPENFILM_FESTIVAL_PREVIEW === '1';
const built = demoMode || import.meta.env.VITE_OPENFILM_FESTIVAL_2027 === '1';
export const festivalPrefix = 'ny27-';
// Visitors can browse public events. Signing in to participate returns them to the same page.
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
  if (!demoMode && !keepsakeScope()) {
    changeGuestPage(id, resultsFor);
    return;
  }
  openPlugins({ line: id === 'hub' ? 'activities' : 'activity:' + festivalPrefix + id,
    sub: resultsFor ? festivalPrefix + resultsFor : null, fromHome: { query: '', category: null } });
}

type Snapshot = {
  visible: boolean; preview: boolean; phase: Phase; selected: Phase | null;
  today: string; startsAt: number; freeChat: boolean; sale: boolean;
  // Display only. Never use an old answer to enable a benefit or open the catalog.
  offlineBanner?: Exclude<Phase, 'before' | 'ended'>;
};
const scheduled = Date.parse(boundaries[0][1]);
const hidden: Snapshot = { today: beijingDate(scheduled), startsAt: scheduled, visible: false, preview: false, phase: 'before', selected: null, freeChat: false, sale: false };
let override: Phase | null = null;
const listeners = new Set<() => void>();
let tick: number | undefined;
let generation = 0;
function demo(): Snapshot {
  const now = Date.now();
  const today = boundaries.find(([phase]) => phase === override)?.[1].slice(0, 10) ?? beijingDate(now);
  return { today, startsAt: scheduled, visible: true, preview: true, phase: override ?? phaseAt(now), selected: override, freeChat: true, sale: true };
}
let current = demoMode ? demo() : hidden;

function publish(next: Snapshot) {
  if (!next.visible && guestPage) changeGuestPage(null);
  if (current.today === next.today && current.startsAt === next.startsAt && current.visible === next.visible && current.phase === next.phase && current.selected === next.selected
    && current.freeChat === next.freeChat && current.sale === next.sale && current.offlineBanner === next.offlineBanner) return;
  current = next;
  for (const listener of listeners) listener();
}
function poll(now: number, wait: number) {
  // The calendar must also change days within a phase. All phase changes occur at Beijing midnight.
  const next = beijingMidnight(now) + DAY;
  window.clearTimeout(tick);
  tick = window.setTimeout(refreshFestival, Number.isFinite(next) ? Math.min(wait, next - now) : wait);
}
/** The last answer that opened the festival here, `at` this computer's clock. */
let known: { now: number; startsAt: number; freeChat: boolean; sale: boolean; at: number } | null = null;
// A local clock can time a connection notice. It cannot publish the festival or reverse an explicit shutdown.
let waitingForStatus = true;
let failing = false;
// How long a connection without answers leaves the festival's pages open, and its offers listed.
const pagesLast = 30 * 60_000, offersLast = 5 * 60_000;
function show(now: number, startsAt: number, freeChat: boolean, sale: boolean, offline = 0) {
  const phase = phaseAt(now);
  const live = phase === 'early' || phase === 'open';
  const offers = live && offline < offersLast;
  const offlineBanner = (live && !offers) || (offline >= pagesLast && (phase === 'review' || phase === 'payout')) ? phase : undefined;
  publish(offline >= pagesLast ? { ...hidden, offlineBanner } : {
    today: beijingDate(now), startsAt, visible: phase !== 'before', phase, preview: false, selected: null,
    freeChat: offers && freeChat, sale: offers && sale, offlineBanner,
  });
  return phase;
}
/** No answer says nothing about the festival. Someone filling in an entry or sending a film stays where they are,
 * and the calendar goes on from the last answer. Only a festival an answer opened before is kept, for a while. */
function unanswered() {
  ++generation;
  const time = Date.now();
  const firstFailure = !failing;
  failing = true;
  if (!known) {
    const period = phaseAt(time);
    publish(waitingForStatus && studioHost?.festivalStatus && period !== 'before' && period !== 'ended'
      ? { ...hidden, offlineBanner: period } : hidden);
    // Retry a missed startup check once before falling back to the regular offline interval.
    poll(time, firstFailure ? 2_000 : 30_000);
    return;
  }
  // Sleep may have lasted longer than either grace period before the first failed request.
  const offline = Math.max(0, time - known.at);
  const now = known.now + offline;
  const phase = show(now, known.startsAt, known.freeChat, known.sale, offline);
  if (offline >= pagesLast && phase === 'ended') known = null;
  poll(now, offline >= pagesLast ? 30_000 : 15_000);
}
export async function refreshFestival() {
  // Manual retries must obey the same build switch as the initial subscription.
  if (!built) return;
  const token = ++generation;
  if (demoMode) {
    publish(demo());
    poll(Date.now(), 86400000);
    return;
  }
  // Cross midnight immediately without closing a form while a wake-up check is still in flight.
  if (known && current.visible) {
    const elapsed = Math.max(0, Date.now() - known.at), now = known.now + elapsed;
    if (beijingDate(now) !== current.today) show(now, known.startsAt, known.freeChat, known.sale, Math.min(elapsed, offersLast));
  }
  // The native bridge arms free-only requests before it reports availability.
  // It answers null when the service could not be asked. A malformed answer is no answer either.
  const status = await (async () => studioHost?.festivalStatus?.())().catch(() => null);
  if (token !== generation) return;
  if (!status || typeof status.enabled !== 'boolean' || (status.enabled && !(Number.isSafeInteger(status.now)
    && Number.isSafeInteger(status.startsAt) && status.startsAt))) return unanswered();
  failing = false;
  waitingForStatus = false;
  const { now, startsAt } = status;
  // The service said so: it is closed, or has not begun.
  if (!status.enabled || !startsAt || startsAt > now) {
    known = null;
    publish(hidden);
    poll(Number.isSafeInteger(now) ? now : Date.now(), 30_000);
    return;
  }
  known = { now, startsAt, freeChat: status.freeChat === true, sale: status.sale === true, at: Date.now() };
  poll(now, show(now, startsAt, known.freeChat, known.sale) === 'ended' ? 3600000 : 45_000);
}
let watching = false;
function stopIfUnused() {
  if (listeners.size || !watching) return;
  watching = false;
  ++generation;
  window.clearTimeout(tick);
  document.removeEventListener('visibilitychange', refreshFestival);
  window.removeEventListener('focus', refreshFestival);
  window.removeEventListener('online', refreshFestival);
  window.removeEventListener('offline', unanswered);
  if (!demoMode) current = hidden;
}
function subscribe(listener: () => void) {
  if (!built) return () => {};
  listeners.add(listener);
  if (!watching) {
    watching = true;
    void refreshFestival();
    document.addEventListener('visibilitychange', refreshFestival);
    if (!demoMode) {
      window.addEventListener('focus', refreshFestival);
      window.addEventListener('online', refreshFestival);
      window.addEventListener('offline', unanswered);
    }
  }
  return () => {
    listeners.delete(listener);
    // CommunityBoundary replaces the page on navigation. Let its replacement subscribe
    // in the same commit before clearing the confirmed festival and cancelling its poll.
    if (!listeners.size) queueMicrotask(stopIfUnused);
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

export function useFestivalRetry() {
  const [checking, setChecking] = useState(false);
  function retry() {
    setChecking(true);
    void refreshFestival().finally(() => setChecking(false));
  }
  return { checking, retry };
}

export function listedOffer(id: string, status: Snapshot) {
  // A paused sale hides its thank-you bonus too. Once the festival is over, whoever renewed can still look theirs up.
  const over = status.phase === 'review' || status.phase === 'payout' || status.phase === 'ended';
  return status.visible && (id === 'free' ? status.freeChat : id === 'sale' ? status.sale : id === 'thanks' ? status.sale || over : true);
}
