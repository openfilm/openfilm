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
export function unseen<T extends Pick<NewFilm, 'id' | 'changed'>>(films: readonly T[], state: Seen, { now, busy }: { now: number; busy: ReadonlySet<string> }): T[] {
  const from = freshFrom(state, now);
  return films.filter((f) => f.changed > Math.max(from, state.seen[f.id] ?? 0) && now - f.changed >= SETTLED_MS && !busy.has(f.id))
    .sort((a, b) => b.changed - a.changed);
}

/** A film gone through, as it was shown: changed again since, or while it was being looked at, it is new again. */
export const reviewed = (state: Seen, film: Pick<NewFilm, 'id' | 'changed'>): Seen =>
  ({ ...state, seen: { ...state.seen, [film.id]: Math.max(film.changed, state.seen[film.id] ?? 0) } });

/** What is kept, without what no longer tells anything: a project seen longer ago than a film is news. */
export function tidy(state: Seen, now: number): Seen {
  const since = Math.min(state.since, now);
  const from = Math.max(since, now - FRESH_MS);
  const seen = Object.fromEntries(Object.entries(state.seen)
    .filter(([, at]) => Number.isFinite(at) && at > from)
    .map(([id, at]) => [id, Math.min(at, now)]));
  return { since, seen };
}

/** What was kept, however it was written; none, or not this: begun now. */
export function readSeen(raw: string | null, now: number): Seen {
  try {
    const kept = JSON.parse(raw ?? '') as Partial<Seen> | null;
    if (kept && Number.isFinite(kept.since)) {
      return tidy({ since: kept.since!, seen: kept.seen ?? {} }, now);
    }
  } catch { /* begun anew */ }
  return { since: now, seen: {} };
}

/** Only visible editors count. A full-width new chat covers its project without opening a sidebar page. */
export function attendedProject(id: string, view: { covered: boolean; chatStartShown: boolean; editorHidden: boolean }) {
  return view.covered || view.chatStartShown || view.editorHidden ? null : id;
}

export type FilmPage = { films: NewFilm[]; more: boolean };
type Change = Pick<NewFilm, 'id' | 'changed'>;

/** Ask for metadata first. A page holds 40 readable unseen films, even if the first 40 changes are
 * already known, busy, empty or half written. Batch by ID so equal file times cannot hide a film. */
export async function newFilmPage(get: <T>(path: string) => Promise<T>, state: Seen, now: number, busy: ReadonlySet<string>): Promise<FilmPage> {
  const path = `films/new?since=${freshFrom(state, now)}`;
  const { changes } = await get<{ changes: Change[] }>(`${path}&index=1`);
  const pending = unseen(changes, state, { now, busy });
  const films: NewFilm[] = [];
  const limit = 40;
  let i = 0;
  while (i < pending.length && films.length < limit) {
    const batch = pending.slice(i, i + limit);
    const ids = batch.map(f => `&id=${encodeURIComponent(f.id)}`).join('');
    const result = await get<{ films: NewFilm[] }>(path + ids);
    // A file could have changed again between the two requests.
    const readable = unseen(result.films, state, { now, busy });
    const room = limit - films.length;
    films.push(...readable.slice(0, room));
    i += batch.length;
    if (readable.length > room) return { films, more: true };
  }
  return { films, more: i < pending.length };
}
