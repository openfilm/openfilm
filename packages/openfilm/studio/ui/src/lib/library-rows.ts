/**
 * The person's own order of the Library's rows in the sidebar (components/LibraryNavigation): each class's kinds in the
 * order they were dragged into, those put away behind More, and the classes that are folded.
 *
 * The order is one for Chat and Studio, so nothing is looked for anew by who goes from one to the other. What is put
 * away is each mode's own: Chat, for someone who has never edited, begins with the eight they reach for first, and
 * Studio with all of them. A kind that is new to the app is last in its class, in sight, whatever was arranged before.
 */
import * as React from 'react';
import { LIBRARY_GROUPS, type LibraryGroup, type LibraryKind } from './library-kinds.ts';
import { kept, moveInList } from './sidebar-state.ts';

export type RowsMode = 'chat' | 'studio';
type Away = Readonly<Partial<Record<LibraryKind, boolean>>>;
export interface LibraryRows {
  order: Readonly<Partial<Record<LibraryGroup, readonly LibraryKind[]>>>;
  /** put away (true) or taken out again (false) by hand; a kind not named is as its mode begins */
  away: Readonly<Record<RowsMode, Away>>;
  shut: readonly LibraryGroup[];
}
export const AS_IT_COMES: LibraryRows = { order: {}, away: { chat: {}, studio: {} }, shut: [] };

/** What Chat begins without: for who edits by hand (the agent puts these in as it makes a film), or has a brand. */
export const CHAT_AWAY: readonly LibraryKind[] = ['brand', 'sound', 'sticker', 'effect', 'transition', 'filter', 'plugin', 'connector'];
export const isAway = (rows: LibraryRows, mode: RowsMode, kind: LibraryKind): boolean => rows.away[mode][kind] ?? (mode === 'chat' && CHAT_AWAY.includes(kind));

const groupOf = (kind: LibraryKind) => LIBRARY_GROUPS.find((group) => (group.kinds as readonly LibraryKind[]).includes(kind))!;
/** A class's kinds as the person has them: those they placed, then those that came since. */
export function orderOf(rows: LibraryRows, name: LibraryGroup): readonly LibraryKind[] {
  const kinds: readonly LibraryKind[] = LIBRARY_GROUPS.find((group) => group.name === name)!.kinds;
  const placed = (rows.order[name] ?? []).filter((kind) => kinds.includes(kind));
  return placed.length ? [...placed, ...kinds.filter((kind) => !placed.includes(kind))] : kinds;
}

/** `kind` put before or after another of its class. */
export function carried(rows: LibraryRows, kind: LibraryKind, target: LibraryKind, edge: 'before' | 'after'): LibraryRows {
  const { name } = groupOf(kind);
  const now = orderOf(rows, name);
  if (kind === target || !now.includes(target)) return rows;
  return { ...rows, order: { ...rows.order, [name]: moveInList(now, kind, target, edge) as LibraryKind[] } };
}
export const putAway = (rows: LibraryRows, mode: RowsMode, kind: LibraryKind, away: boolean): LibraryRows => ({ ...rows, away: { ...rows.away, [mode]: { ...rows.away[mode], [kind]: away } } });
export const folded = (rows: LibraryRows, name: LibraryGroup, shut: boolean): LibraryRows => ({ ...rows, shut: shut ? [...rows.shut.filter((one) => one !== name), name] : rows.shut.filter((one) => one !== name) });
/** Whether anything in this mode is not as it comes. */
export const arranged = (rows: LibraryRows, mode: RowsMode): boolean =>
  LIBRARY_GROUPS.some(({ name, kinds }) => orderOf(rows, name).some((kind, i) => kind !== kinds[i])) || Object.entries(rows.away[mode]).some(([kind, away]) => away !== isAway(AS_IT_COMES, mode, kind as LibraryKind));
export const asItComes = (rows: LibraryRows, mode: RowsMode): LibraryRows => ({ ...rows, order: {}, away: { ...rows.away, [mode]: {} } });

/** As storage holds it; what it does not know is left out. */
export function parseRows(raw: string | null): LibraryRows {
  try {
    const value = JSON.parse(raw ?? 'null') as Partial<Record<'order' | 'away' | 'shut', unknown>> | null;
    if (!value || typeof value !== 'object') return AS_IT_COMES;
    const order = (value.order ?? {}) as Record<string, unknown>;
    const away = (value.away ?? {}) as Record<string, unknown>;
    const names = LIBRARY_GROUPS.map((group) => group.name);
    const kindsOf = (mode: RowsMode): Away => {
      const said = (away[mode] ?? {}) as Record<string, unknown>;
      return Object.fromEntries(LIBRARY_GROUPS.flatMap(({ kinds }) => kinds.flatMap((kind) => (typeof said[kind] === 'boolean' ? [[kind, said[kind]]] : []))));
    };
    return {
      order: Object.fromEntries(LIBRARY_GROUPS.flatMap(({ name, kinds }) => { const list = order[name]; return Array.isArray(list) ? [[name, [...new Set(list)].filter((kind) => (kinds as readonly unknown[]).includes(kind))]] : []; })),
      away: { chat: kindsOf('chat'), studio: kindsOf('studio') },
      shut: Array.isArray(value.shut) ? names.filter((name) => (value.shut as unknown[]).includes(name)) : [],
    };
  } catch { return AS_IT_COMES; }
}

const store = kept('openfilm.library.rows', parseRows, (rows) => JSON.stringify(rows));
export const useLibraryRows = (): LibraryRows => React.useSyncExternalStore(store.subscribe, store.get, () => AS_IT_COMES);
export const libraryRows = (): LibraryRows => store.get();
export const setLibraryRows = (rows: LibraryRows): void => { if (rows !== store.get()) store.set(rows); };
