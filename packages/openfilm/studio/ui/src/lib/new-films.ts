/**
 * The films an agent finished while the person was away (the creator studio's New films): which are new to them, and
 * which they have been through. Kept on this computer for all its windows: a film gone through in one is gone in the
 * others.
 *
 * Studio says what changed since a moment (`films/new` of the film library's routes). A film is new when it changed
 * after the person last had its project in front of them, with nobody still at work on it. One changed before New
 * films was first here never is, so that a person with a hundred projects is not met by a hundred films.
 */
export interface NewFilm {
  id: string;
  name: string;
  /** when film.html last changed, ms */
  changed: number;
  stage: { w: number; h: number };
  duration: number | null;
}
/** `since`: when New films was first here; `seen`: by project, up to when its film's changes are known to the person. */
export interface Seen { since: number; seen: Record<string, number> }

const DAY = 86_400_000;
/** How far back a film is still news. */
export const FRESH_MS = 7 * DAY;
/** How long a film must have stood unchanged: an agent working outside OpenFilm writes it several times over. */
export const SETTLED_MS = 45_000;
/** How long after the last key or movement a person is still taken to be at the window. */
export const ATTENDED_MS = 180_000;

export const freshFrom = (state: Seen, now: number) => Math.max(state.since, now - FRESH_MS);

/** Those new to the person, in the order they were finished: the last one made is seen first. */
export function unseen(films: readonly NewFilm[], state: Seen, { now, busy }: { now: number; busy: ReadonlySet<string> }): NewFilm[] {
  const from = freshFrom(state, now);
  return films.filter((f) => f.changed > Math.max(from, state.seen[f.id] ?? 0) && now - f.changed >= SETTLED_MS && !busy.has(f.id))
    .sort((a, b) => b.changed - a.changed);
}

/** A film gone through, as it was shown: changed again since, or while it was being looked at, it is new again. */
export const reviewed = (state: Seen, film: Pick<NewFilm, 'id' | 'changed'>): Seen =>
  ({ ...state, seen: { ...state.seen, [film.id]: Math.max(film.changed, state.seen[film.id] ?? 0) } });

/** What is kept, without what no longer tells anything: a project seen longer ago than a film is news. */
export function tidy(state: Seen, now: number): Seen {
  const from = freshFrom(state, now);
  return { ...state, seen: Object.fromEntries(Object.entries(state.seen).filter(([, at]) => at > from)) };
}

/** What was kept, however it was written; none, or not this: begun now. */
export function readSeen(raw: string | null, now: number): Seen {
  try {
    const kept = JSON.parse(raw ?? '') as Partial<Seen> | null;
    if (kept && Number.isFinite(kept.since)) {
      const seen = Object.fromEntries(Object.entries(kept.seen ?? {}).filter(([, at]) => Number.isFinite(at)));
      return { since: Math.min(kept.since!, now), seen };
    }
  } catch { /* begun anew */ }
  return { since: now, seen: {} };
}
