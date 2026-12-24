/**
 * The part of a clip that is meant, by the file it is of. It is taken in the large view by the two ends of the strip
 * there, seen in the strip at the foot of the page and in what is known of the file, and is what goes on the timeline
 * when the clip is put into a film; the file itself stays whole. Kept while the window is open.
 */
import type { Stretch } from '@/lib/clip-stretch';
import { cell } from './cell';

const taken = cell<ReadonlyMap<string, Stretch>>(new Map(), true);

export const stretchOf = (path: string): Stretch | null => taken.get().get(path) ?? null;
/** The same, for what is drawn; `path`: none, of nothing. */
export function useStretch(path: string | null): Stretch | null {
  const all = taken.use();
  return path === null ? null : all.get(path) ?? null;
}
export function takeStretch(path: string, next: Stretch | null): void {
  const all = new Map(taken.get());
  if (next) all.set(path, next); else all.delete(path);
  taken.set(all);
}
/** A file is called something else now or lies elsewhere, or the folder it is in: what was taken of it stays with it. */
export function stretchWent(from: string, to: string): void {
  const all = taken.get();
  if (![...all.keys()].some((path) => path === from || path.startsWith(`${from}/`))) return;
  taken.set(new Map([...all].map(([path, stretch]) => [path === from || path.startsWith(`${from}/`) ? `${to}${path.slice(from.length)}` : path, stretch])));
}
