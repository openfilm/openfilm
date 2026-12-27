/**
 * The person's own order of what is in Assets, as they dragged it in the sidebar (components/LibraryNavigation): the
 * three groups, the file libraries, the kinds of subjects and of materials. The same in every tab. What has come since
 * (a new library, a kind new to the app) is after what they placed.
 */
import * as React from 'react';
import { kept, moveInList } from './sidebar-state.ts';

export const ASSET_LISTS = ['groups', 'files', 'subjects', 'materials'] as const;
export type AssetList = (typeof ASSET_LISTS)[number];
export type AssetOrder = Readonly<Partial<Record<AssetList, readonly string[]>>>;

/** `ids` as the person has them. */
export function placed<T extends string>(ids: readonly T[], order: readonly string[] | undefined): readonly T[] {
  if (!order?.length) return ids;
  const known = new Set<string>(ids);
  const first = order.filter((id): id is T => known.has(id));
  return [...first, ...ids.filter((id) => !first.includes(id))];
}

/** The place of `id` changed by one, up or down (the keys); null: it is at that end already. */
export function stepped(ids: readonly string[], id: string, step: -1 | 1): string[] | null {
  const target = ids[ids.indexOf(id) + step];
  return target === undefined ? null : moveInList(ids, id, target, step < 0 ? 'before' : 'after');
}

/** As storage holds it; what it does not know is left out. */
export function parseAssetOrder(raw: string | null): AssetOrder {
  try {
    const value: unknown = JSON.parse(raw ?? 'null');
    if (!value || typeof value !== 'object') return {};
    return Object.fromEntries(ASSET_LISTS.flatMap((list) => {
      const ids = (value as Record<string, unknown>)[list];
      return Array.isArray(ids) ? [[list, [...new Set(ids.filter((id): id is string => typeof id === 'string'))]]] : [];
    }));
  } catch { return {}; }
}

const store = kept('openfilm.assets.order', parseAssetOrder, (order) => JSON.stringify(order));
const AS_IT_COMES: AssetOrder = {};
export const useAssetOrder = (): AssetOrder => React.useSyncExternalStore(store.subscribe, store.get, () => AS_IT_COMES);
export const placeAssets = (list: AssetList, ids: readonly string[]): void => store.set({ ...store.get(), [list]: ids });
