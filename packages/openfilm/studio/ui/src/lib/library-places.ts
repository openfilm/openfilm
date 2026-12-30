/**
 * The library drawer's side bar (studio/server/library-places.mjs): the person's folders, those at the top of the
 * library folder (made here, or linked from another disk or a NAS), beside the Community's packs (OpenFilm's own among
 * them), in the person's order. The order is a list of keys, `saved/<folder>` and `pack:<group>`; OpenFilm's own packs
 * taken out are `hidden`. The first folder gets the person's word for it the first time any window reads them.
 *
 * With them comes what else is the library's own: the colours its folders were given and what is written of them, and the
 * websites the person looks for material on.
 */
import React from 'react';
import { useFileSpaces } from './file-spaces';
import { OWN_PACKS } from './own-packs';
import { readAnew } from './library-bin';
import { isKeptAside } from './library-kept';
import { lookForLibrary, onLibraryWall } from './library-wall';
import { useT } from '@/i18n';
import type { ContextMenuItem } from '@/components/ContextMenu';
import { refreshSaved, SAVED, useSavedRevision } from './saved';
import type { MediaLink } from './workspace-resources';

/** One of the person's folders, by its `saved/` path; `link`: a folder linked from elsewhere. */
export interface LibraryPlace { path: string; link?: MediaLink }
/** One of the person's folders as a line: its name too. */
export interface OwnFolder { path: string; name: string; link?: MediaLink }

/** What a folder can be coloured, and how each is drawn. */
export const FOLDER_COLORS = { red: '#ee6a5f', orange: '#ee9a4d', yellow: '#dcb440', green: '#57b783', blue: '#5c98f2', purple: '#9d80ee', pink: '#e37dad' } as const;
export type FolderColor = keyof typeof FOLDER_COLORS;
export type FolderColors = Readonly<Record<string, FolderColor>>;

/** A website, by its address; `icon`: its own mark, once it is known. */
export interface Website { url: string; name: string; icon?: string }

interface Shelf { shelf: string[]; hidden: string[]; colors: FolderColors; notes: Readonly<Record<string, string>>; /** none: never changed */ sites: readonly Website[] | null }
let state: (Shelf & { places: LibraryPlace[] }) | null = null;
let asked: { revision: number; name: string } | null = null;
let failed = false;
const listeners = new Set<() => void>();
const tell = () => { for (const fn of listeners) fn(); };

const NO_COLORS: FolderColors = {};
const NO_NOTES: Readonly<Record<string, string>> = {};
const shelfOf = ({ shelf = [], hidden = [], colors = NO_COLORS, notes = NO_NOTES, sites = null }: Partial<Shelf>): Shelf => ({ shelf, hidden, colors, notes, sites });

async function read(request: { revision: number; name: string }) {
  const began = performance.now();
  const response = await fetch(`/api/saved/places?name=${encodeURIComponent(request.name)}`, { cache: 'no-store' });
  if (!response.ok) throw new Error('places');
  const body = await response.json() as Partial<Shelf> & { places: LibraryPlace[]; shelf: string[]; first?: boolean };
  if (asked === request) { failed = false; state = { places: body.places, ...shelfOf(body) }; tell(); readAnew('folders', began); }
  /* what lay loose is in the first folder since: whoever read the library meanwhile has it where it was */
  if (body.first) refreshSaved();
}

/* the Library's page reads the linked folders themselves, and so finds out that one can not be reached, or can again */
onLibraryWall(({ ready, links }) => {
  if (ready && asked && state?.places.some(({ path, link }) => links[path] && Boolean(links[path].missing) !== Boolean(link?.missing))) void read(asked).catch(() => {});
});

export const nameOf = (path: string) => path.split('/').at(-1) ?? path;
/** A pack's key in the order. */
export const packKey = (group: string) => `pack:${group}`;

/**
 * Keys in the person's order: those the order names first, as it has them; then the rest as they come (`keys`: what
 * there is, in its own order).
 */
export function inOrder<T>(things: readonly T[], keyOf: (thing: T) => string, order: readonly string[]): T[] {
  const at = new Map(order.map((key, i) => [key, i]));
  return things.map((thing, i) => ({ thing, i, o: at.get(keyOf(thing)) })).sort((a, b) => (a.o ?? Infinity) - (b.o ?? Infinity) || a.i - b.i).map((x) => x.thing);
}

/** The person's folders and the order, read again whenever the library changes (lib/saved refreshSaved) or the window comes back. */
export function useLibraryPlaces() {
  const t = useT();
  const revision = useSavedRevision();
  const [, rerender] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => { listeners.add(rerender); return () => { listeners.delete(rerender); }; }, []);
  React.useEffect(() => {
    if (asked?.revision === revision) return;
    const request = { revision, name: t('saved.firstFolder') };
    asked = request;
    void read(request).catch(() => {
      lookForLibrary();
      if (asked !== request) return;
      asked = null;
      failed = true;
      tell();
    });
  }, [revision, t]);
  React.useEffect(() => {
    const back = () => refreshSaved();
    window.addEventListener('focus', back);
    return () => window.removeEventListener('focus', back);
  }, []);
  const { scope, ready } = useFileSpaces();
  const order = state?.shelf ?? [];
  const folders = React.useMemo<OwnFolder[]>(
    /* the person's own packs' folder is 素材's, not a place of 文件 (lib/own-packs); what has a page of its own in the
       Library is there (lib/library-kept) */
    () => !ready ? [] : scope.active.dir ? [{ path: scope.root, name: scope.active.name }] :
      inOrder((state?.places ?? []).filter((p) => scope.includes(p.path) && p.path !== OWN_PACKS && !isKeptAside(p.path)), (p) => p.path, order).map((p) => ({ path: p.path, name: nameOf(p.path), ...(p.link ? { link: p.link } : {}) })),
    [state, scope, ready],
  );
  return { ready: ready && Boolean(state), error: failed, folders, order, hidden: state?.hidden ?? [], colors: state?.colors ?? NO_COLORS, notes: state?.notes ?? NO_NOTES, sites: state?.sites ?? null };
}

/** What is given written, the rest left as it is; every window reads it again. `colors`: those that change, null for none. */
async function write(change: { shelf?: string[]; hidden?: string[]; colors?: Record<string, FolderColor | null>; notes?: Record<string, string>; sites?: readonly Website[] }) {
  const response = await fetch('/api/saved/shelf', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(change) });
  if (!response.ok) throw new Error('shelf');
  const body = await response.json() as Partial<Shelf>;
  if (state) state = { ...state, ...shelfOf(body) };
  tell();
  refreshSaved();
}

export const shelfActions = {
  /**
   * The lines shown put in the order `shown` (a line dragged to another place); lines not shown keep their places.
   * Every window has the new order at once, before it is written; one that could not be written is read again.
   */
  arrange: (shown: readonly string[]) => {
    const next = [...shown, ...(state?.shelf ?? []).filter((key) => !shown.includes(key))];
    if (state) { state = { ...state, shelf: next }; tell(); }
    return write({ shelf: next }).catch(() => refreshSaved());
  },
  /** One of OpenFilm's own packs taken out of the library, or put back. */
  hide: (key: string, out: boolean) => {
    const had = state?.hidden ?? [];
    return write({ shelf: state?.shelf ?? [], hidden: out ? [...new Set([...had, key])] : had.filter((k) => k !== key) });
  },
  /** A folder given a colour, or none; seen at once. */
  color: (path: string, color: FolderColor | null) => {
    if (state) { const { [path]: _, ...rest } = state.colors; state = { ...state, colors: color ? { ...rest, [path]: color } : rest }; tell(); }
    return write({ colors: { [path]: color } }).catch(() => refreshSaved());
  },
  /** What is written of a folder; nothing: taken away. */
  note: (path: string, note: string) => {
    if (state) { state = { ...state, notes: { ...state.notes, [path]: note } }; tell(); }
    return write({ notes: { [path]: note } }).then(() => true, () => { refreshSaved(); return false; });
  },
  /** The websites, all of them, in their order; there at once, and answers whether they are kept. */
  sites: (sites: readonly Website[]) => {
    if (state) { state = { ...state, sites }; tell(); }
    return write({ sites }).then(() => true, () => { refreshSaved(); return false; });
  },
};

/**
 * "Save to": straight into the one folder when there is one, else a menu of them (the first in the person's order is
 * the one saved to without asking). `label` names the folder (`{place}`); `many` heads the menu.
 */
export function saveToEntry(folders: readonly OwnFolder[], o: { id: string; label: string; many: string; icon?: React.ReactNode; pick: (into: string) => void }): ContextMenuItem[] {
  if (!folders.length) return [];
  if (folders.length === 1) return [{ id: o.id, label: o.label.replace('{place}', folders[0]!.name), icon: o.icon, onSelect: () => o.pick(folders[0]!.path) }];
  return [{ id: o.id, label: o.many, icon: o.icon, submenu: folders.map((p) => ({ id: `${o.id}:${p.path}`, label: p.name, onSelect: () => o.pick(p.path) })) }];
}

/** A library path (`saved/…`) as the media pane's folder (relative to Saved's top). */
export const relOf = (path: string) => (path === SAVED ? '' : path.slice(SAVED.length + 1));

/** A thing of OpenFilm's library or a pack (`openfilm/…`) copied into one of the person's folders. */
export async function copyFromLibrary(from: string, into: string, name?: string, { refresh = true } = {}): Promise<string> {
  const response = await fetch('/api/saved/files/from-library', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ from, into, ...(name ? { name } : {}) }) });
  const body = await response.json().catch(() => ({})) as { path?: string; error?: string };
  if (refresh) refreshSaved();
  if (!response.ok || !body.path) throw new Error(body.error ?? 'failed');
  return body.path;
}
