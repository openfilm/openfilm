/**
 * The films the top of the Community's Films shows (library/FilmBillboard): of those shared in the last seven days, the
 * most liked. Fewer than three of them liked by anyone (a sort of few films, a quiet week): the most liked of all time,
 * and `week` says which, for the words over them to be true.
 */
const WEEK_MS = 7 * 24 * 3_600_000;
const ENOUGH = 3;

export function hottest<T extends { id: string; title: string; at?: string | undefined }>(films: readonly T[], likes: (film: T) => number, most: number, now = Date.now()): { week: boolean; ids: string[] } {
  const time = (f: T) => Date.parse(f.at ?? '') || 0;
  const ranked = [...films].sort((a, b) => likes(b) - likes(a) || time(b) - time(a) || a.title.localeCompare(b.title));
  const lately = ranked.filter((f) => likes(f) > 0 && time(f) > now - WEEK_MS);
  const week = lately.length >= ENOUGH;
  return { week, ids: (week ? lately : ranked).slice(0, most).map((f) => f.id) };
}
