/**
 * One's folders as the Library shows them, without one thrown away just now: those that stand first, those in them,
 * and the one things land in when nobody says where, which is where what was not put anywhere yet is found.
 */
import * as React from 'react';
import { useFileSpaces } from '@/lib/file-spaces';
import { LANGUAGES, useT } from '@/i18n';
import { comesAndGoes } from '@/lib/library-away';
import { useOut } from '@/lib/library-bin';
import { folderTree, inboxOf, topFolders, type FolderNode, type TopFolder } from '@/lib/library-folders';
import { inOrder, relOf, useLibraryPlaces, type OwnFolder } from '@/lib/library-places';
import { useLibraryWall, type OwnFile } from '@/lib/library-wall';
import { SAVED } from '@/lib/saved';
import type { MediaLink } from '@/lib/workspace-resources';
import type { ContextMenuEntry } from '../ContextMenu';
import { jumpCell } from './jump';
import { moveFiles, newFolderFor, parentOf } from './own-files';
import { LIKED } from '@/lib/library-kept';

/** What the app has called the folder things land in, in each of its languages and before it had them (studio/server library-places.mjs). */
const INBOX_NAMES: readonly string[] = [...LANGUAGES.flatMap(({ words }) => words.saved?.firstFolder ?? []), 'Library'];

export interface Folders {
  /** those that stand first: the person's in their order, then those in the folder things land in */
  top: readonly TopFolder<OwnFolder>[];
  /** every one of them by its path among one's files, however deep */
  tree: ReadonlyMap<string, FolderNode>;
  /** the folder things land in, by its path; null: they lie at the library's top */
  inbox: string | null;
  /** where things go when nobody says where: that one, else the first of the person's own, else the library itself */
  landing: string;
  /** whether a file was put in no folder yet */
  loose: (file: OwnFile) => boolean;
}

/* walked through once for all that show them */
let walked: { dirs: readonly string[]; files: readonly OwnFile[]; liked: string; tree: ReadonlyMap<string, FolderNode> } | null = null;
function treeOf(dirs: readonly string[], files: readonly OwnFile[], liked: string): ReadonlyMap<string, FolderNode> {
  if (walked?.dirs !== dirs || walked.files !== files || walked.liked !== liked) {
    walked = { dirs, files, liked, tree: folderTree(dirs, files) };
    const node = walked.tree.get(relOf(LIKED));
    if (node) node.name = liked;
  }
  return walked.tree;
}

export function useFolders(): Folders {
  const { folders, order } = useLibraryPlaces();
  const { dirs, files, links } = useLibraryWall();
  const { scope } = useFileSpaces();
  const out = useOut();
  const liked = useT()('libraryKinds.ref');
  return React.useMemo(() => {
    const own = folders.filter((folder) => !out(folder.path)).map((folder) => (folder.path === LIKED ? { ...folder, name: liked } : folder));
    const inbox = scope.active.dir ? scope.root : inboxOf(own, INBOX_NAMES);
    const into = inbox ? relOf(inbox) : '';
    const tree = treeOf(dirs, files, liked);
    const list = topFolders(own, tree, inbox);
    const top = scope.active.dir ? inOrder(list, item => item.path, order).map(item => ({ ...item, own: { path: item.path, name: item.name, ...(links[item.path] ? { link: links[item.path] } : {}) } })) : list;
    return { top, tree, inbox, landing: inbox ?? own.find((folder) => !folder.link && folder.path !== LIKED)?.path ?? SAVED, loose: (file) => !file.dir || file.dir === into };
  }, [folders, order, out, dirs, files, links, scope, liked]);
}

/** A folder with what is in it, however deep: how many files, and the last of them that is a picture. `dir`: its path among one's files. */
export interface FolderTile extends OwnFolder { dir: string; n: number; cover?: OwnFile }
/** The folders in `dir` ('': those that stand first), each with the last picture in it. */
export function tilesIn(dir: string, { top, tree }: Folders, files: readonly OwnFile[]): FolderTile[] {
  const tiles: Omit<FolderTile, 'cover'>[] = dir ? (tree.get(dir)?.kids ?? []).map((node) => ({ path: `${SAVED}/${node.dir}`, dir: node.dir, name: node.name, n: node.n }))
    : top.map(({ path, name, node, own }) => ({ path, dir: node.dir, name, n: node.n, ...(own?.link ? { link: own.link } : {}) }));
  const covers = coversOf(new Set(tiles.map((tile) => tile.dir)), files);
  return tiles.map((tile) => { const cover = covers.get(tile.dir); return cover ? { ...tile, cover } : tile; });
}
/** The last picture in each of these folders, however deep: of one in another of them, that one's. */
export function coversOf(dirs: ReadonlySet<string>, files: readonly OwnFile[]): ReadonlyMap<string, OwnFile> {
  const covers = new Map<string, OwnFile>();
  for (const file of files) {
    if ((file.kind !== 'image' && file.kind !== 'video') || file.link?.missing) continue;
    let here = file.dir;
    while (here && !dirs.has(here)) here = here.slice(0, Math.max(0, here.lastIndexOf('/')));
    if (here && file.takenMs > (covers.get(here)?.takenMs ?? -Infinity)) covers.set(here, file);
  }
  return covers;
}

/** What a folder whose files can not be reached is said to be: its disk is away, or it is not where it was. */
export const awayWord = ({ link }: { link?: MediaLink | undefined }): string | null => (!link?.missing ? null : comesAndGoes(link.to) ? 'libraryKinds.away' : 'libraryKinds.lost');

/** What a folder is called, by its path among one's files. */
export const nameOfDir = (dir: string, t: (key: string) => string): string => (dir === relOf(LIKED) ? t('libraryKinds.ref') : dir.slice(dir.lastIndexOf('/') + 1));
/** What a folder of the library is called where something goes into it: the one things land in by what is found in it. */
export const folderName = (path: string, { top, inbox }: Pick<Folders, 'top' | 'inbox'>, t: (key: string) => string): string =>
  (path === inbox || path === SAVED ? t('libraryKinds.files') : top.find((one) => one.path === path)?.name ?? nameOfDir(relOf(path), t));

/** How many of the folders a menu names; the rest are looked for by name. */
const NAMED = 12;
/** Where these files can be put, as entries of a menu: the folders that stand first, any other by its name, a new one. One that can not be reached says so and takes nothing. */
export function moveEntries({ top, tree, inbox }: Folders, files: readonly OwnFile[], t: (key: string) => string): ContextMenuEntry[] {
  const all = (path: string) => files.every((file) => parentOf(file.path) === path);
  return [
    ...top.slice(0, NAMED).map(({ path, name, own }): ContextMenuEntry => {
      const away = awayWord(own ?? {});
      return { id: path, label: name, ...(away ? { note: t(away) } : {}), disabled: Boolean(away) || all(path), onSelect: () => void moveFiles(files, path, name) };
    }),
    ...(tree.size - 1 > Math.min(top.length, NAMED) + (inbox ? 1 : 0) ? [{ id: 'other', label: t('libraryPage.otherFolder'), shortcut: '⇧⌘J', onSelect: () => jumpCell.set({ files }) }] : []),
    ...(top.length ? [{ id: 'line', separator: true as const }] : []),
    { id: 'new', label: t('libraryPage.newFolder'), onSelect: () => newFolderFor(files) },
    ...(inbox && !all(inbox) ? [{ id: 'out', label: t('libraryPage.outOfFolder'), onSelect: () => void moveFiles(files, inbox, t('libraryKinds.files')) }] : []),
  ];
}
