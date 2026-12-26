/** How the person has their files laid out: kept on this computer, one for every tab. */
import * as React from 'react';
import { kept } from '@/lib/sidebar-state';

export const SORTS = ['new', 'old', 'name', 'size', 'length'] as const;
export type FileSort = (typeof SORTS)[number];
/** How much larger than they come the pictures can be. */
export const SIZES = { min: 0.6, max: 2 } as const;
export interface FileView { sort: FileSort; as: 'wall' | 'list'; size: number; grouped: boolean; /** each picture's name under it, and how long or how large it is */ named: boolean; /** a folder with what is in the folders in it */ deep: boolean }
const FIRST: FileView = { sort: 'new', as: 'wall', size: 1, grouped: false, named: true, deep: false };
/** Beside a film: as it comes, and all that is in the folders of one at once. */
const BESIDE: FileView = { ...FIRST, deep: true };
export const clampSize = (size: number): number => Math.min(SIZES.max, Math.max(SIZES.min, size));
function parse(raw: string | null): FileView {
  try {
    const { sort, as, size, named, grouped, deep } = JSON.parse(raw ?? 'null') as Partial<FileView>;
    return { sort: SORTS.find((one) => one === sort) ?? 'new', as: as === 'list' ? 'list' : 'wall', size: typeof size === 'number' && Number.isFinite(size) ? clampSize(size) : 1, named: named !== false, grouped: grouped === true, deep: deep === true };
  } catch { return FIRST; }
}
const store = kept('openfilm.library.files-view', parse, (view) => JSON.stringify(view));
export const useFileView = (): FileView => React.useSyncExternalStore(store.subscribe, store.get, () => FIRST);
/** `tools`: whether there is what changes it (Studio's page); without, the wall is as it comes. */
export const useView = (tools: boolean): FileView => { const own = useFileView(); return tools ? own : BESIDE; };
export const setFileView = (change: Partial<FileView>): void => store.set({ ...store.get(), ...change });
/** The wall's pictures made larger or smaller by so much. */
export const zoomFiles = (by: number): void => setFileView({ size: clampSize(store.get().size * by) });
