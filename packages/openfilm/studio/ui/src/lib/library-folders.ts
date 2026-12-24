/**
 * One's folders as they stand beside one's files (components/library-page/FolderColumn): each in the one it is in, with
 * how many files it has, however deep.
 *
 * The folder things land in when nobody says where is none of the person's: the app made it, under a word of its own.
 * What lies in it is what was not put anywhere yet, and the folders made in it stand with the others.
 */
export interface FolderNode {
  /** its path among one's files (`Travel/Japan`) */
  dir: string;
  name: string;
  /** the files in it and in all that is in it */
  n: number;
  kids: FolderNode[];
}

/** Where the library's own are, before each path in it (lib/saved SAVED). */
const LIBRARY = 'saved/';
const order = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
/* days, months and seasons counted in characters stand in the order they are counted in, not in that of their sounds */
const DIGITS = '零一二三四五六七八九';
const TEN = '十';
const COUNTED = /(?<=第)[零一二三四五六七八九十]+|[零一二三四五六七八九十]+(?=[月日天周集期季章])/g;
const inFigures = (said: string): string => {
  const [tens = '', ones = ''] = said.split(TEN);
  if (!said.includes(TEN)) return [...said].map((one) => DIGITS.indexOf(one)).join('');
  return String((tens ? DIGITS.indexOf(tens) : 1) * 10 + (ones ? DIGITS.indexOf(ones) : 0));
};
/** Two names in the order one looks for them in. */
export const byName = (a: string, b: string): number => order.compare(a.replace(COUNTED, inFigures), b.replace(COUNTED, inFigures));
const upOf = (dir: string): string => dir.slice(0, Math.max(0, dir.lastIndexOf('/')));

/** Every folder by its path, the library's top as ''. `dirs`: the ones there are, empty ones too; one that a file is in is there as well. */
export function folderTree(dirs: readonly string[], files: readonly { dir: string }[]): ReadonlyMap<string, FolderNode> {
  const all = new Map<string, FolderNode>([['', { dir: '', name: '', n: 0, kids: [] }]]);
  const at = (dir: string): FolderNode => {
    const had = all.get(dir);
    if (had) return had;
    const node: FolderNode = { dir, name: dir.slice(dir.lastIndexOf('/') + 1), n: 0, kids: [] };
    all.set(dir, node);
    at(upOf(dir)).kids.push(node);
    return node;
  };
  for (const dir of dirs) at(dir);
  const own = new Map<string, number>();
  for (const { dir } of files) own.set(dir, (own.get(dir) ?? 0) + 1);
  for (const [dir, n] of own) for (let here = dir; ; here = upOf(here)) { at(here).n += n; if (!here) break; }
  for (const { kids } of all.values()) kids.sort((a, b) => byName(a.name, b.name));
  return all;
}

/** The folder things land in when nobody says where, by its path: the one still under a word of the app's (`names`). */
export const inboxOf = <T extends { path: string; name: string; link?: unknown }>(folders: readonly T[], names: readonly string[]): string | null =>
  folders.find((folder) => !folder.link && names.includes(folder.name))?.path ?? null;

/** One that stands first in the column: `own`, at the library's top and so in the person's order; else in the folder things land in. */
export interface TopFolder<T> { path: string; name: string; node: FolderNode; own?: T }
/** What stands first: the person's folders in their order, then those in the folder things land in, by name. */
export function topFolders<T extends { path: string; name: string }>(folders: readonly T[], tree: ReadonlyMap<string, FolderNode>, inbox: string | null): TopFolder<T>[] {
  const dirOf = (path: string) => path.slice(LIBRARY.length);
  return [
    ...folders.filter(({ path }) => path !== inbox).map((own) => ({ path: own.path, name: own.name, node: tree.get(dirOf(own.path)) ?? { dir: dirOf(own.path), name: own.name, n: 0, kids: [] }, own })),
    ...(inbox ? tree.get(dirOf(inbox))?.kids ?? [] : []).map((node) => ({ path: LIBRARY + node.dir, name: node.name, node })),
  ];
}

/** The folders on the way down to one, the outermost first (`a/b/c`: `a`, `a/b`). */
export const stepsTo = (dir: string): string[] => dir.split('/').slice(0, -1).map((_, i, all) => all.slice(0, i + 1).join('/'));

/** How many of these files each film has. */
export function filesByFilm(files: readonly { used?: readonly string[] | undefined }[]): ReadonlyMap<string, number> {
  const out = new Map<string, number>();
  for (const { used } of files) for (const id of used ?? []) out.set(id, (out.get(id) ?? 0) + 1);
  return out;
}
