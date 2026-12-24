/**
 * What the library thought of for files nobody put anywhere and files nobody named (studio/server library-sort.mjs):
 * the folder each would go into, and what each could be called. Of what was thought of, what is still so and the person
 * did not say no to (components/library-page Sort).
 */
import type { OwnFile } from './library-wall';

export interface Why { is: 'shoot' | 'named' | 'like' | 'day' | 'film'; word?: string }
/** `to`: a folder there is; null: a new one, called `name`. */
export interface Home { to: string | null; name: string; files: readonly string[]; why: readonly Why[] }
/** `name`: with its ending; `and`: what goes by the same name as it (its raw file, its clip), with theirs. */
export interface Called { path: string; name: string; and?: readonly (readonly [path: string, name: string])[] }
/** `later`: how many more have only a number and were not looked at yet; `left`: all the pictures that were not. */
export interface Sorted { homes: readonly Home[]; names: readonly Called[]; later: number; left: number }

/** What a file is kept under that the person wants left where it is, or called what it is. */
export const placeKey = (path: string): string => `place:${path}`;
export const nameKey = (path: string): string => `name:${path}`;

/** What is still so: files that are there and in no folder yet, folders that are there. */
export function sortedNow(found: Sorted, { byPath, loose, there, left }: {
  byPath: ReadonlyMap<string, OwnFile>; loose: (file: OwnFile) => boolean; there: (folder: string) => boolean; left: ReadonlySet<string>;
}): Sorted {
  return {
    homes: found.homes.flatMap((home) => {
      if (home.to !== null && !there(home.to)) return [];
      const files = home.files.filter((path) => { const file = byPath.get(path); return file && loose(file) && !left.has(placeKey(path)); });
      return files.length ? [{ ...home, files }] : [];
    }),
    names: found.names.filter(({ path }) => byPath.has(path) && !left.has(nameKey(path))),
    later: found.later, left: found.left,
  };
}

const stemOf = (path: string) => path.replace(/\.[^./]*$/, '').toLowerCase();
/** The files of a folder-to-be as one sees them: what goes by one name is one thing, told by the first of it. */
export function asOne(paths: readonly string[]): readonly (readonly string[])[] {
  const by = new Map<string, string[]>();
  for (const path of paths) { const all = by.get(stemOf(path)); if (all) all.push(path); else by.set(stemOf(path), [path]); }
  return [...by.values()];
}

type Move = [from: string, to: string];
const nameIn = (path: string) => path.slice(path.lastIndexOf('/') + 1);
/** What goes by one name, to where nothing goes by that yet: where something does, with the next number. `all`: every place that is taken, kept up with what goes. */
function freed(moves: readonly Move[], all: Set<string>): Move[] {
  for (let n = 1; ; n += 1) {
    const now = moves.map(([from, to]): Move => [from, n > 1 ? to.replace(/(\.[^./]*)?$/, ` ${n}$1`) : to]);
    if (!now.every(([from, to]) => from.toLowerCase() === to.toLowerCase() || !all.has(to.toLowerCase()))) continue;
    for (const [from] of now) all.delete(from.toLowerCase());
    for (const [, to] of now) all.add(to.toLowerCase());
    return now;
  }
}
const lower = (paths: Iterable<string>) => new Set([...paths].map((path) => path.toLowerCase()));

/** Each into its folder; `folderOf`: where that is, a new one by what the person calls it; `paths`: all the library has. */
export function movesInto(homes: readonly Home[], folderOf: (home: Home) => string, paths: Iterable<string>): Move[] {
  const all = lower(paths);
  return homes.flatMap((home) => asOne(home.files).flatMap((one) => freed(one.map((path): Move => [path, `${folderOf(home)}/${nameIn(path)}`]), all)));
}
/**
 * Each called by its new name, with all that goes by the same one. `typed`: what the person would rather call it, without
 * its ending; one that is to be called what it is stays as it is. `paths`: all the library has.
 */
export function movesNamed(names: readonly Called[], typed: ReadonlyMap<string, string>, paths: Iterable<string>): Move[] {
  const all = lower(paths);
  return names.flatMap(({ path, name, and = [] }) => {
    const own = typed.get(path);
    const as = (from: string, to: string): Move => [from, from.slice(0, from.lastIndexOf('/') + 1) + (own ? own + to.slice(to.replace(/\.[^.]*$/, '').length) : to)];
    return freed([as(path, name), ...and.map(([from, to]) => as(from, to))], all).filter(([from, to]) => from !== to);
  });
}
