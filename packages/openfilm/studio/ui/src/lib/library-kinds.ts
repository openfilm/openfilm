/**
 * The Library's kinds of things: what the sidebar lists under Assets and Tools (components/LibraryNavigation) and what its page
 * shows (components/library-page).
 *
 * The two lists contain the person's own files and assets and the ready-made material for a film.
 * Tools has its own branch. Commands such as reading selected captions can also open a picker directly.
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
] as const;
export type LibraryGroup = (typeof LIBRARY_GROUPS)[number]['name'];
export type LibraryRowKind = (typeof LIBRARY_GROUPS)[number]['kinds'][number];
export const LIBRARY_KINDS: readonly LibraryRowKind[] = LIBRARY_GROUPS.flatMap((group): readonly LibraryRowKind[] => group.kinds);
export const TOOL_KINDS = ['skill', 'connector', 'plugin', 'voice'] as const;
export type ToolKind = (typeof TOOL_KINDS)[number];
export const isToolKind = (value: unknown): value is ToolKind => TOOL_KINDS.includes(value as ToolKind);
export type LibraryKind = LibraryRowKind | ToolKind;
const isLibraryRow = (value: unknown): value is LibraryRowKind => LIBRARY_KINDS.includes(value as LibraryRowKind);
export const isKind = (value: unknown): value is LibraryKind => isLibraryRow(value) || isToolKind(value);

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
/** What free sites have: looked for from here, and one's own once it is taken. */
export const FREE = 'free';
/** The mood boards, and one of them opened (`board:<id>`). */
export const BOARDS = 'board';
export const boardPlace = (id: string): string => (id ? `${BOARDS}:${id}` : BOARDS);
/** The one opened there ('' none of them: all); null: another place. */
export const boardOf = (at: string): string | null => (at === BOARDS ? '' : at.startsWith(`${BOARDS}:`) ? at.slice(BOARDS.length + 1) : null);
export const folderPlace = (dir: string): string => (dir ? `dir:${dir}` : '');
export const folderOf = (at: string): string | null => (at.startsWith('dir:') ? at.slice('dir:'.length) : null);
/** Those a model made. */
export const MADE = 'made';
/** Those in the films worked on last, and those starred. */
export const RECENT = 'recent';
export const STARRED = 'starred';
/** All the words of one's own there are, and those with one of them. */
export const TAGS = 'tags';
export const tagPlace = (tag: string): string => `tag:${tag}`;
export const tagOf = (at: string): string | null => (at.startsWith('tag:') ? at.slice('tag:'.length) : null);
/** The websites one goes to for material: each opens in the app's own browser. */
export const SITES = 'sites';
export const COMMUNITY = 'community';
export const communityPlace = (id: string): string => id ? `${COMMUNITY}:${id}` : COMMUNITY;
export const communityItem = (at: string): string | null => at === COMMUNITY ? '' : at.startsWith(`${COMMUNITY}:`) ? at.slice(COMMUNITY.length + 1) : null;
export const packPlace = communityPlace;
export const communityPack = communityItem;
/** A page of its own there, not a wall of one's files. */
export const pageOfItsOwn = (at: string): boolean => at === TIDY || at === FREE || at === SITES || communityPack(at) !== null || at === TAGS || boardOf(at) !== null;
/** All that is linked on a disk or a card, by the name one knows it by (lib/library-away `diskOf`). */
export const diskPlace = (name: string): string => `disk:${name}`;
export const diskAt = (at: string): string | null => (at.startsWith('disk:') ? at.slice('disk:'.length) : null);
/** Those that are in a film, by the film's id. */
export const filmPlace = (id: string): string => `film:${id}`;
export const filmOf = (at: string): string | null => (at.startsWith('film:') ? at.slice('film:'.length) : null);
/** What an older version had as a place of its own, and is found among all of them now. */
const among = (at: string): string => (/^(?:loose|untagged|random|ref|bin)$|^(?:smart|ref):/.test(at) ? '' : at);

/** The looks of a film's captions: a part of 文字. */
export const CAPTIONS = 'caption';
/** One's own skills, where each is looked at, turned off or taken away: a page of 技能. */
export const OWN_SKILLS = 'own';
/** An inline contribution to the community of the selected tool. */
export const TOOL_PUBLISH = 'publish';
export type PublishToolKind = Exclude<ToolKind, 'voice'>;
export const canPublishTool = (kind: LibraryKind): kind is PublishToolKind => kind === 'skill' || kind === 'connector' || kind === 'plugin';
/** Whether what is typed is looked for in this place alone: the free sites, the websites, the tags, what is installed or connected, one's subjects and brands. */
export const looksHere = ({ kind, at }: LibrarySpot): boolean => at === FREE || at === SITES || communityPack(at) !== null || at === TAGS || at === OWN_SKILLS || boardOf(at) !== null || kind === 'plugin' || kind === 'connector' || kind === 'role' || kind === 'brand';

/** The kinds as the chat's Assets and the library's index name them (lib/library `cat`), those that are kinds here too. */
const BY_CATEGORY: Readonly<Record<string, LibrarySpot>> = {
  media: { kind: 'files', at: '' }, captions: { kind: 'text', at: CAPTIONS }, animation: { kind: 'effect', at: '' },
};
/** What was a kind of its own, and is a place in another now. */
const MOVED: Readonly<Record<string, (at: string) => LibrarySpot>> = {
  ref: () => FIRST_SPOT,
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
  if (isKind(place)) return TOOLS[at] ?? { kind: place, at: place === 'files' ? among(at) : at };
  if (place.startsWith('cat:media:')) return { kind: 'files', at: packPlace(place.slice('cat:media:'.length)) };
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
    if (typeof kind !== 'string' || !(isLibraryRow(kind) || MOVED[kind])) return FIRST_SPOT;
    const spot = spotNamed(kind, typeof at === 'string' ? at : '');
    return isLibraryRow(spot.kind) ? spot : FIRST_SPOT;
  } catch { return FIRST_SPOT; }
}

/** Beside a film it begins at what is in that film's project; what one liked is among one's files there. */
export const FIRST_BESIDE: LibrarySpot = { kind: 'files', at: filmPlace('') };
export function parseBeside(raw: string | null): LibrarySpot {
  const spot = raw ? parseSpot(raw) : FIRST_BESIDE;
  return spot.kind === 'fav' ? { kind: 'files', at: STARRED } : spot;
}
/* where one is in it, on its page and beside a film (lib/library-place): the one never moves the other */
const spots = {
  page: kept('openfilm.library.spot', parseSpot, (spot) => JSON.stringify(spot)),
  film: kept('openfilm.library.spot-film', parseBeside, (spot) => JSON.stringify(spot)),
};
export function useLibrarySpot(at?: Place): LibrarySpot {
  const here = useLibraryPlace();
  const store = spots[at ?? here];
  return React.useSyncExternalStore(store.subscribe, store.get, () => FIRST_SPOT);
}
export const librarySpot = (place = placeInFront()): LibrarySpot => spots[place].get();
/* A tool opened by a command is temporary. Remember the last material while the picker is open. */
const beforePicker: Partial<Record<Place, LibrarySpot>> = {};
export function showLibrarySpot(spot: LibrarySpot, place = placeInFront()): void {
  const previous = librarySpot(place);
  if (sameSpot(previous, spot)) return;
  const keep = isLibraryRow(spot.kind);
  if (keep) delete beforePicker[place];
  else if (isLibraryRow(previous.kind)) beforePicker[place] = previous;
  spots[place].set(spot, keep);
}
export function leaveLibraryPicker(place: Place): void {
  if (!isLibraryRow(librarySpot(place).kind)) spots[place].set(beforePicker[place] ?? FIRST_SPOT, false);
  delete beforePicker[place];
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
