/**
 * The person's own order of the Library's rows in the sidebar (components/LibraryNavigation): each class's kinds in the
 * order they were dragged into, those put away behind More, and the classes that are folded. A kind that is new to the
 * app is last in its class, in sight, whatever was arranged before.
 */
import * as React from 'react';
import { LIBRARY_GROUPS, LIBRARY_KINDS, type LibraryGroup, type LibraryRowKind } from './library-kinds.ts';
import { kept, moveInList } from './sidebar-state.ts';

export interface LibraryRows {
  order: Readonly<Partial<Record<LibraryGroup, readonly LibraryRowKind[]>>>;
  /** put away behind More */
  away: readonly LibraryRowKind[];
  shut: readonly LibraryGroup[];
}
export const AS_IT_COMES: LibraryRows = { order: {}, away: [], shut: [] };

const groupOf = (kind: LibraryRowKind) => LIBRARY_GROUPS.find((group) => (group.kinds as readonly LibraryRowKind[]).includes(kind))!;
/** A class's kinds as the person has them: those they placed, then those that came since. */
export function orderOf(rows: LibraryRows, name: LibraryGroup): readonly LibraryRowKind[] {
  const kinds: readonly LibraryRowKind[] = LIBRARY_GROUPS.find((group) => group.name === name)!.kinds;
  const placed = (rows.order[name] ?? []).filter((kind) => kinds.includes(kind));
  return placed.length ? [...placed, ...kinds.filter((kind) => !placed.includes(kind))] : kinds;
}

/** `kind` put before or after another of its class. */
export function carried(rows: LibraryRows, kind: LibraryRowKind, target: LibraryRowKind, edge: 'before' | 'after'): LibraryRows {
  const { name } = groupOf(kind);
  const now = orderOf(rows, name);
  if (kind === target || !now.includes(target)) return rows;
  return { ...rows, order: { ...rows.order, [name]: moveInList(now, kind, target, edge) as LibraryRowKind[] } };
}
export const putAway = (rows: LibraryRows, kind: LibraryRowKind, away: boolean): LibraryRows => ({ ...rows, away: away ? [...rows.away.filter((one) => one !== kind), kind] : rows.away.filter((one) => one !== kind) });
export const folded = (rows: LibraryRows, name: LibraryGroup, shut: boolean): LibraryRows => ({ ...rows, shut: shut ? [...rows.shut.filter((one) => one !== name), name] : rows.shut.filter((one) => one !== name) });
/** Whether anything is not as it comes. */
export const arranged = (rows: LibraryRows): boolean => rows.away.length > 0 || LIBRARY_GROUPS.some(({ name, kinds }) => orderOf(rows, name).some((kind, i) => kind !== kinds[i]));
export const asItComes = (rows: LibraryRows): LibraryRows => ({ ...rows, order: {}, away: [] });

/** As storage holds it; what it does not know is left out. */
export function parseRows(raw: string | null): LibraryRows {
  try {
    const value = JSON.parse(raw ?? 'null') as Partial<Record<'order' | 'away' | 'shut', unknown>> | null;
    if (!value || typeof value !== 'object') return AS_IT_COMES;
    const order = (value.order ?? {}) as Record<string, unknown>;
    const names = LIBRARY_GROUPS.map((group) => group.name);
    return {
      order: Object.fromEntries(LIBRARY_GROUPS.flatMap(({ name, kinds }) => { const list = order[name]; return Array.isArray(list) ? [[name, [...new Set(list)].filter((kind) => (kinds as readonly unknown[]).includes(kind))]] : []; })),
      away: Array.isArray(value.away) ? LIBRARY_KINDS.filter((kind) => (value.away as unknown[]).includes(kind)) : [],
      shut: Array.isArray(value.shut) ? names.filter((name) => (value.shut as unknown[]).includes(name)) : [],
    };
  } catch { return AS_IT_COMES; }
}

const store = kept('openfilm.library.rows', parseRows, (rows) => JSON.stringify(rows));
export const useLibraryRows = (): LibraryRows => React.useSyncExternalStore(store.subscribe, store.get, () => AS_IT_COMES);
export const libraryRows = (): LibraryRows => store.get();
export const setLibraryRows = (rows: LibraryRows): void => { if (rows !== store.get()) store.set(rows); };
