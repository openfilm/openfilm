/**
 * New films as the windows use it (its rules: new-films.ts): what is kept, for every window of this computer, whether
 * the person is at a project, and what Studio says changed.
 */
import * as React from 'react';
import { ATTENDED_MS, newFilmPage, readSeen, tidy, unseen, type FilmPage, type NewFilm, type Seen } from './new-films.ts';
import { useHostTabs } from '@/components/ProjectCard';
import { studioHost } from './host';
import { pluginApi } from './plugin-api';

/* ── kept for every window of this computer ── */

const KEY = 'openfilm.new-films';
let kept: Seen | null = null;
let raw: string | null = null;
let cachedAt = 0;
const listeners = new Set<() => void>();
const tell = () => { for (const l of listeners) l(); };

/** What is kept now: another window may have written it a moment ago. */
function current(): Seen {
  let text: string | null = null;
  try { text = localStorage.getItem(KEY); } catch { /* kept for this window alone */ }
  const now = Date.now();
  if (kept && text === raw && now >= cachedAt) return kept;
  // Correct a clock rollback even while the same window stays open.
  const rollback = kept && text === raw && now < cachedAt;
  kept = rollback && kept ? tidy(kept, now) : readSeen(text, now);
  cachedAt = now;
  raw = text;
  if (text === null || rollback) write(kept);
  return kept;
}
function write(next: Seen) {
  cachedAt = Date.now();
  kept = tidy(next, cachedAt);
  const text = JSON.stringify(kept);
  try { localStorage.setItem(KEY, text); raw = text; } catch { /* kept for this window alone */ }
}
export function change(how: (state: Seen) => Seen) {
  write(how(current()));
  tell();
}
export function useSeen(): Seen {
  return React.useSyncExternalStore((fn) => {
    const elsewhere = (e: StorageEvent) => { if (e.key === KEY) fn(); };
    listeners.add(fn);
    window.addEventListener('storage', elsewhere);
    return () => { listeners.delete(fn); window.removeEventListener('storage', elsewhere); };
  }, current);
}

/** The project in front of the person: its films so far are no news. */
export const sawProject = (id: string, at = Date.now()) => change((s) => ({ ...s, seen: { ...s.seen, [id]: Math.max(at, s.seen[id] ?? 0) } }));

/**
 * Whoever has a project's page in front of them has seen its film: said while the window is the one used and there was
 * a key or a movement a moment ago. One who left it open and went to sleep has not.
 */
export function useAttends(projectId: string | null | undefined) {
  React.useEffect(() => {
    if (!projectId) return undefined;
    /* coming to the page is a movement */
    let moved = Date.now();
    const here = () => { moved = Date.now(); };
    const say = () => { if (!document.hidden && document.hasFocus() && Date.now() - moved < ATTENDED_MS) sawProject(projectId); };
    say();
    const timer = window.setInterval(say, 15_000);
    const events = ['pointermove', 'pointerdown', 'keydown', 'wheel'] as const;
    for (const e of events) window.addEventListener(e, here, { capture: true, passive: true });
    const back = () => { here(); say(); };
    window.addEventListener('focus', back);
    return () => {
      say();
      window.clearInterval(timer);
      for (const e of events) window.removeEventListener(e, here, { capture: true });
      window.removeEventListener('focus', back);
    };
  }, [projectId]);
}

/* ── Studio asked what changed ── */

const EVERY_MS = 30_000;
let changed: FilmPage | null = null;
let busyKey = '[]';
let asked = 0;
const readers = new Set<() => void>();
let stop: (() => void) | null = null;
function read() {
  if (document.hidden) return;
  const turn = ++asked;
  void newFilmPage(pluginApi('film').get, current(), Date.now(), new Set<string>(JSON.parse(busyKey)))
    /* the film library off, or Studio not answering: what was known stands */
    .catch(() => changed ?? { films: [], more: false })
    .then((page) => {
      if (turn !== asked) return;
      changed = page;
      for (const fn of readers) fn();
    });
}
/** Asked by all who show them at once, as the window comes to the front and every half a minute while it is shown. */
function follow(fn: () => void, busy: string) {
  readers.add(fn);
  const refresh = !stop || busyKey !== busy;
  busyKey = busy;
  if (refresh && studioHost?.social) read();
  if (!stop && studioHost?.social) {
    const timer = window.setInterval(read, EVERY_MS);
    window.addEventListener('focus', read);
    document.addEventListener('visibilitychange', read);
    stop = () => { window.clearInterval(timer); window.removeEventListener('focus', read); document.removeEventListener('visibilitychange', read); };
  }
  return () => {
    readers.delete(fn);
    if (!readers.size) { asked++; stop?.(); stop = null; }
  };
}

/** The films new to the person now, none that is being worked on; null: not known yet. */
export function useNewFilms(): NewFilm[] | null {
  const seen = useSeen();
  const { tabs } = useHostTabs();
  const busy = JSON.stringify(tabs.filter(t => t.working || t.asking).map(t => t.projectId).sort());
  const subscribe = React.useCallback((fn: () => void) => follow(fn, busy), [busy]);
  const page = React.useSyncExternalStore(subscribe, () => changed);
  const films = React.useMemo(() => page && unseen(page.films, seen, { now: Date.now(), busy: new Set<string>(JSON.parse(busy)) }), [page, seen, busy]);
  // Refill after a review, including one in another window. A heartbeat on an unrelated project needs no request.
  React.useEffect(() => {
    if (page?.more && films && films.length < page.films.length) read();
  }, [page, films?.length]);
  return films;
}
