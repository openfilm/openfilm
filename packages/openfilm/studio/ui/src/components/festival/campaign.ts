import { useSyncExternalStore } from 'react';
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
    && current.freeChat === next.freeChat && current.sale === next.sale) return;
  current = next;
  for (const listener of listeners) listener();
}
function poll(now: number, wait: number) {
  // The calendar must also change days within a phase. All phase changes occur at Beijing midnight.
  const next = beijingMidnight(now) + DAY;
  window.clearTimeout(tick);
  tick = window.setTimeout(refresh, Number.isFinite(next) ? Math.min(wait, next - now) : wait);
}
/** The last answer that opened the festival here, `at` this computer's clock. */
let known: { now: number; startsAt: number; freeChat: boolean; sale: boolean; at: number } | null = null;
let failing = 0;
// How long a connection without answers leaves the festival's pages open, and its offers listed.
const pagesLast = 30 * 60_000, offersLast = 5 * 60_000;
function show(now: number, startsAt: number, freeChat: boolean, sale: boolean) {
  const phase = phaseAt(now);
  const live = phase === 'early' || phase === 'open';
  publish({ today: beijingDate(now), startsAt, visible: phase !== 'before', phase, preview: false, selected: null,
    freeChat: live && freeChat, sale: live && sale });
  return phase;
}
/** No answer says nothing about the festival. Someone filling in an entry or sending a film stays where they are,
 * and the calendar goes on from the last answer. Only a festival an answer opened before is kept, for a while. */
function unanswered() {
  ++generation;
  const time = Date.now();
  failing ||= time;
  if (!known || time - failing >= pagesLast) {
    known = null;
    publish(hidden);
    poll(time, 30_000);
    return;
  }
  const now = known.now + Math.max(0, time - known.at), offers = time - failing < offersLast;
  show(now, known.startsAt, offers && known.freeChat, offers && known.sale);
  poll(now, 15_000);
}
async function refresh() {
  const token = ++generation;
  if (demoMode) {
    publish(demo());
    poll(Date.now(), 86400000);
    return;
  }
  // The native bridge arms free-only requests before it reports availability.
  // It answers null when the service could not be asked. A malformed answer is no answer either.
  const status = await (async () => studioHost?.festivalStatus?.())().catch(() => null);
  if (token !== generation) return;
  if (!status || typeof status.enabled !== 'boolean' || (status.enabled && !(Number.isSafeInteger(status.now)
    && Number.isSafeInteger(status.startsAt) && status.startsAt))) return unanswered();
  failing = 0;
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
  document.removeEventListener('visibilitychange', refresh);
  window.removeEventListener('online', refresh);
  window.removeEventListener('offline', unanswered);
  if (!demoMode) current = hidden;
}
function subscribe(listener: () => void) {
  if (!built) return () => {};
  listeners.add(listener);
  if (!watching) {
    watching = true;
    void refresh();
    document.addEventListener('visibilitychange', refresh);
    if (!demoMode) {
      window.addEventListener('online', refresh);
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

export function listedOffer(id: string, status: Snapshot) {
  // A paused sale hides its thank-you bonus too. Once the festival is over, whoever renewed can still look theirs up.
  const over = status.phase === 'review' || status.phase === 'payout' || status.phase === 'ended';
  return status.visible && (id === 'free' ? status.freeChat : id === 'sale' ? status.sale : id === 'thanks' ? status.sale || over : true);
}
