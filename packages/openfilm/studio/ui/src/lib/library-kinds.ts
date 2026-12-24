/**
 * The Library's kinds of things: what the sidebar lists under 资源库 (components/LibraryNavigation) and what its page
 * shows (components/library-page).
 *
 * Sixteen, in three classes, each told in one sentence (River, 2026-12-23):
 *   mine    one's own, put here by oneself: files, the people in one's films, brands, what was starred
 *   ready   ready-made, to go into a film: whole films to begin from, sound, words, looks
 *   help    what does work for one: skills, voices, plugins, and the services that are connected
 * What a thing is told by is who made it and what it is for, never what it is made of or where it is kept. A new look
 * is a part of a kind there is; another place to find footage is a part of one's files' search; only what is neither is
 * a kind of its own, and it comes last in its class.
 *
 * Each class has its order, which is the person's to change, and any kind can be put away behind More
 * (lib/library-rows). Which one is shown, whether the list is open and what is open in it are one for the whole window:
 * every project tab is a page of its own that draws its own sidebar and its own Library (lib/sidebar-state `kept`), so
 * going from one tab to another never moves the list or changes the page.
 */
import * as React from 'react';
import { placeInFront, useLibraryPlace, type Place } from './library-place.ts';
import { kept } from './sidebar-state.ts';

/** `name`: its word, under i18n `libraryKinds`; `<name>Say` is what it is, in a sentence. */
export const LIBRARY_GROUPS = [
  { name: 'mine', kinds: ['files', 'role', 'brand', 'fav'] },
  { name: 'ready', kinds: ['template', 'music', 'sound', 'text', 'sticker', 'effect', 'transition', 'filter'] },
  { name: 'help', kinds: ['skill', 'voice', 'plugin', 'connector'] },
] as const;
export type LibraryGroup = (typeof LIBRARY_GROUPS)[number]['name'];
export type LibraryKind = (typeof LIBRARY_GROUPS)[number]['kinds'][number];
export const LIBRARY_KINDS: readonly LibraryKind[] = LIBRARY_GROUPS.flatMap((group): readonly LibraryKind[] => group.kinds);
export const isKind = (value: unknown): value is LibraryKind => LIBRARY_KINDS.includes(value as LibraryKind);

/**
 * Where one is in the Library: a kind, and `at`, a place inside it ('' for the kind itself): of one's own files, a
 * folder (`dir:Travel/Japan`) or one of the places below; of the others, the thing opened, or the part of the kind
 * shown whole, as each page says.
 */
export interface LibrarySpot { kind: LibraryKind; at: string }
export const FIRST_SPOT: LibrarySpot = { kind: 'files', at: '' };
export const sameSpot = (a: LibrarySpot, b: LibrarySpot): boolean => a.kind === b.kind && a.at === b.at;

/* ── places inside one's own files ── */
/** Where they are put in order. */
export const TIDY = 'tidy';
/** What was thrown away, for as long as it is kept (lib/library-binned). */
export const BIN = 'bin';
/** What free sites have: looked for from here, and one's own once it is taken. */
export const FREE = 'free';
/** What one saved to look at and learn from, and one of them on its own (`ref:<path>`). */
export const REFS = 'ref';
export const refPlace = (path: string): string => (path ? `${REFS}:${path}` : REFS);
/** The one opened there ('' none of them: all); null: another place. */
export const refOf = (at: string): string | null => (at === REFS ? '' : at.startsWith(`${REFS}:`) ? at.slice(REFS.length + 1) : null);
export const folderPlace = (dir: string): string => (dir ? `dir:${dir}` : '');
export const folderOf = (at: string): string | null => (at.startsWith('dir:') ? at.slice('dir:'.length) : null);
/** Those that were put in no folder yet, and those a model made. */
export const LOOSE = 'loose';
export const MADE = 'made';
/** Those that are in a film, by the film's id. */
export const filmPlace = (id: string): string => `film:${id}`;
export const filmOf = (at: string): string | null => (at.startsWith('film:') ? at.slice('film:'.length) : null);
/** A folder that fills itself (lib/library-places `smart`), by its id. */
export const smartPlace = (id: string): string => `smart:${id}`;
export const smartOf = (at: string): string | null => (at.startsWith('smart:') ? at.slice('smart:'.length) : null);

/** The looks of a film's captions: a part of 文字. */
export const CAPTIONS = 'caption';
/** One's own skills, where each is looked at, turned off or taken away: a page of 技能. */
export const OWN_SKILLS = 'own';
/** Whether what is typed is looked for in this place alone: the free sites, the bin, what is installed or connected. */
export const looksHere = ({ kind, at }: LibrarySpot): boolean => at === FREE || at === BIN || at === OWN_SKILLS || kind === 'plugin' || kind === 'connector';

/** The kinds as the chat's Assets and the library's index name them (lib/library `cat`), those that are kinds here too. */
const BY_CATEGORY: Readonly<Record<string, LibrarySpot>> = {
  media: { kind: 'files', at: '' }, captions: { kind: 'text', at: CAPTIONS }, animation: { kind: 'effect', at: '' },
};
/** What was a kind of its own, and is a place in another now. */
const MOVED: Readonly<Record<string, (at: string) => LibrarySpot>> = {
  ref: (at) => ({ kind: 'files', at: refPlace(at) }),
  stock: () => ({ kind: 'files', at: FREE }),
  caption: () => ({ kind: 'text', at: CAPTIONS }),
};
/** Where the plugins, the connectors and one's own skills were managed, all in one page. */
const TOOLS: Readonly<Record<string, LibrarySpot>> = {
  'tools:editors': { kind: 'plugin', at: '' }, 'tools:connectors': { kind: 'connector', at: '' }, 'tools:skills': { kind: 'skill', at: OWN_SKILLS },
};

/**
 * A place by any name it has had (a step back kept from an older version, the chat's Assets' "Manage in the Library"):
 * every list of files is one's own files now; what tidied them is their Tidy page.
 */
export function spotNamed(place: string | null | undefined, at = ''): LibrarySpot {
  if (!place) return FIRST_SPOT;
  if (isKind(place)) return TOOLS[at] ?? { kind: place, at };
  if (MOVED[place]) return MOVED[place](at);
  if (place === 'starred') return { kind: 'fav', at: '' };
  if (place === 'unused' || place === 'duplicates' || place === 'missing') return { kind: 'files', at: TIDY };
  if (place === 'tools' || place.startsWith('tools:')) return TOOLS[place] ?? TOOLS['tools:editors']!;
  const cat = /^cat:([^:]+)/.exec(place)?.[1];
  if (cat) return BY_CATEGORY[cat] ?? { kind: isKind(cat) ? cat : 'files', at: '' };
  const folder = place.startsWith('saved/') ? place.slice('saved/'.length) : at.replace(/^saved\/?/, '');
  return { kind: 'files', at: folderPlace(folder) };
}

/** The place as storage holds it (anything else: one's own files). */
export function parseSpot(raw: string | null): LibrarySpot {
  try {
    const value: unknown = raw ? JSON.parse(raw) : null;
    if (!value || typeof value !== 'object') return FIRST_SPOT;
    const { kind, at } = value as Record<string, unknown>;
    return typeof kind === 'string' && (isKind(kind) || MOVED[kind]) ? spotNamed(kind, typeof at === 'string' ? at : '') : FIRST_SPOT;
  } catch { return FIRST_SPOT; }
}

/* where one is in it, on its page and beside a film (lib/library-place): the one never moves the other */
const spots = {
  page: kept('openfilm.library.spot', parseSpot, (spot) => JSON.stringify(spot)),
  film: kept('openfilm.library.spot-film', parseSpot, (spot) => JSON.stringify(spot)),
};
export function useLibrarySpot(at?: Place): LibrarySpot {
  const here = useLibraryPlace();
  const store = spots[at ?? here];
  return React.useSyncExternalStore(store.subscribe, store.get, () => FIRST_SPOT);
}
export const librarySpot = (place = placeInFront()): LibrarySpot => spots[place].get();
export function showLibrarySpot(spot: LibrarySpot, place = placeInFront()): void {
  if (!sameSpot(spots[place].get(), spot)) spots[place].set(spot);
}

/* what is open in the sidebar: the list itself (`list`) and its More (`more`). None at first: the list opens as the
   Library is asked for (River, 2026-12-23: standing open by itself was odd) */
const FIRST_OPEN: readonly string[] = [];
const openStore = kept<readonly string[]>('openfilm.sidebar.library',
  (raw) => {
    try { const value: unknown = JSON.parse(raw ?? 'null'); return Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : FIRST_OPEN; } catch { return FIRST_OPEN; }
  },
  (open) => JSON.stringify(open));
export const useLibraryOpen = (): readonly string[] => React.useSyncExternalStore(openStore.subscribe, openStore.get, () => FIRST_OPEN);
export function setLibraryOpen(what: string, open: boolean): void {
  const now = openStore.get();
  if (now.includes(what) === open) return;
  openStore.set(open ? [...now, what] : now.filter((one) => one !== what));
}
