/**
 * Timelines held as clips of others (components/TimelineTabs): which film a timeline is, and whether one holds another,
 * so none goes into a film it holds (a film in itself never ends). Pure, so `node --test` runs it.
 */

/** The film of the timeline in `folder` ('' the main one), as the project names it. */
export const filmOf = (folder: string) => (folder ? `${folder}/film.html` : 'film.html');

/**
 * Whether the timeline in `from` holds the one in `to` as a clip, at any depth, or is it. `list`: each timeline's
 * folder and the timelines it holds as clips (plugins/film/server/timelines.mjs `nests`).
 */
export function holdsTimeline(list: readonly { folder: string; nests: readonly string[] }[], from: string, to: string): boolean {
  const seen = new Set<string>();
  const walk = (folder: string): boolean => {
    if (folder === to) return true;
    if (seen.has(folder)) return false;
    seen.add(folder);
    return (list.find((x) => x.folder === folder)?.nests ?? []).some(walk);
  };
  return walk(from);
}
