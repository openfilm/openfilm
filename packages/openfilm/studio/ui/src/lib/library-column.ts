/**
 * The folders beside one's files (components/library-page/FolderColumn), as the person has them: there or folded, how
 * wide, which folders are unfolded, and whether all the films that use one's files are listed. Kept on this computer,
 * one for every tab.
 */
import * as React from 'react';
import { stepsTo } from './library-folders.ts';
import { kept } from './sidebar-state.ts';

export const COLUMN_WIDTH = { min: 188, first: 240, max: 340 } as const;
export interface FolderColumnState {
  open: boolean;
  width: number;
  /** the folders unfolded, by their paths */
  opened: readonly string[];
  /** every film, not only the few opened last */
  films: boolean;
  /** the parts folded away */
  shut: readonly string[];
}
const FIRST: FolderColumnState = { open: true, width: COLUMN_WIDTH.first, opened: [], films: false, shut: [] };
const MOST_OPENED = 400;
/** How wide it came before: whoever has that never set it. */
const ONCE = 208;

export const clampColumn = (width: number): number => Math.round(Math.min(COLUMN_WIDTH.max, Math.max(COLUMN_WIDTH.min, width)));
export function parseColumn(raw: string | null): FolderColumnState {
  try {
    const { open, width, opened, films, shut } = (JSON.parse(raw ?? 'null') ?? {}) as Partial<FolderColumnState>;
    return {
      open: open !== false,
      width: typeof width === 'number' && Number.isFinite(width) && width !== ONCE ? clampColumn(width) : FIRST.width,
      opened: Array.isArray(opened) ? opened.filter((dir): dir is string => typeof dir === 'string').slice(-MOST_OPENED) : FIRST.opened,
      films: films === true,
      shut: Array.isArray(shut) ? shut.filter((one): one is string => typeof one === 'string') : FIRST.shut,
    };
  } catch { return FIRST; }
}

const store = kept('openfilm.library.folders', parseColumn, (state) => JSON.stringify(state));
export const useFolderColumn = (): FolderColumnState => React.useSyncExternalStore(store.subscribe, store.get, () => FIRST);
/** `keep` false while its edge is being dragged: the other tabs are told once, as it is let go of. */
export const setFolderColumn = (change: Partial<FolderColumnState>, keep = true): void => store.set({ ...store.get(), ...change }, keep);

export function unfoldFolder(dir: string, open: boolean): void {
  const { opened } = store.get();
  if (opened.includes(dir) !== open) setFolderColumn({ opened: open ? [...opened, dir].slice(-MOST_OPENED) : opened.filter((one) => one !== dir) });
}
/** A part of the column under its word (the folders, the disks), folded or unfolded. */
export function foldPart(part: string, away: boolean): void {
  const { shut } = store.get();
  if (shut.includes(part) !== away) setFolderColumn({ shut: away ? [...shut, part] : shut.filter((one) => one !== part) });
}
/** The folders on the way to one are unfolded, so that it is in sight. */
export function unfoldTo(dir: string): void {
  const { opened } = store.get();
  const shut = stepsTo(dir).filter((one) => !opened.includes(one));
  if (shut.length) setFolderColumn({ opened: [...opened, ...shut].slice(-MOST_OPENED) });
}
/** A folder that has another name or place now is as it was there, and so are those in it. */
export function folderIsAt(from: string, to: string): void {
  const { opened } = store.get();
  if (opened.some((dir) => dir === from || dir.startsWith(`${from}/`))) setFolderColumn({ opened: opened.map((dir) => (dir === from || dir.startsWith(`${from}/`) ? to + dir.slice(from.length) : dir)) });
}
