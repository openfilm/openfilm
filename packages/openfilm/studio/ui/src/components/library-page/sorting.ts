/**
 * Where what lies in no folder would go, and what the numbered ones could be called (lib/library-sorted): thought of by
 * this computer as one's files change, and again while it is still looking at them. And both done, with one way back.
 */
import * as React from 'react';
import { lookup, useLanguage } from '@/i18n';
import { inChat } from '@/lib/app-mode';
import { movesInto, movesNamed, sortedNow, type Called, type Home, type Sorted } from '@/lib/library-sorted';
import { libraryWall, onLibraryWall, useLibraryWall } from '@/lib/library-wall';
import { SAVED, useSavedRevision, type MovedMany } from '@/lib/saved';
import { safeName } from '@/lib/workspace-resources';
import { cell } from './cell';
import { useFolders } from './folders';
import { moveAll, nameIn, saidOfMove } from './own-files';
import { bareName } from './things';
import { useLeft } from './tidying';
import { fillIn } from './words';

export interface Sorting extends Sorted { ready: boolean }
const NOTHING: Sorting = { homes: [], names: [], later: 0, left: 0, ready: false };

let sorting: Sorting = NOTHING;
/* what it was asked for: of which files, in which language, with which folder things land in; and whether what was not looked at yet is */
let askedFor = '';
let looks = false;
let reading = false;
let next: (() => void) | null = null;
/* how many show it as it is found out: while any does, it is asked for until all of it is known */
let following = 0;
const listeners = new Set<() => void>();
const tell = (now: Sorting) => { sorting = now; for (const fn of listeners) fn(); };

async function read(of: string, asked: Readonly<Record<string, string>>, look: boolean, wait = false): Promise<void> {
  if (reading) { next = () => void read(of, asked, look); return; }
  reading = true;
  askedFor = of;
  looks = look;
  try {
    const response = await fetch(`/api/saved/sort?${new URLSearchParams({ ...asked, ...(look ? {} : { known: '1' }), ...(wait ? { wait: '1' } : {}) })}`, { cache: 'no-store' });
    if (!response.ok) throw new Error('sort');
    const { homes, names, later, left } = await response.json() as Sorted;
    tell({ homes, names, later, left, ready: true });
  } catch { tell({ ...sorting, later: 0, left: 0, ready: true }); } finally { reading = false; }
  const more = next;
  next = null;
  if (more) more(); else if (sorting.left > 0 && following) void read(of, asked, true, true);
}

/* on their way to a folder or another name: not shown here any more, before the library was read again and has them where they are */
const onTheirWay = cell<ReadonlySet<string>>(new Set());
const setOff = (paths: readonly string[], on: boolean): void => { const now = new Set(onTheirWay.get()); for (const path of paths) if (on) now.add(path); else now.delete(path); onTheirWay.set(now); };
onLibraryWall(({ byPath }) => { const gone = [...onTheirWay.get()].filter((path) => !byPath.has(path)); if (gone.length) setOff(gone, false); });

/** What was thought of and is still so. `follow`: shown as it is found out, and what was not looked at yet is; else by what is known. */
export function useSorting(follow = false): Sorting {
  const lang = useLanguage();
  const revision = useSavedRevision();
  const { ready, byPath, dirs } = useLibraryWall();
  const { inbox, loose } = useFolders();
  const now = React.useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => sorting, () => NOTHING);
  const left = useLeft();
  const off = onTheirWay.use();
  React.useEffect(() => {
    if (!follow) return undefined;
    following += 1;
    return () => { following -= 1; };
  }, [follow]);
  /* once the page has one's files: they come first */
  const of = `${revision}:${lang}:${inbox ?? ''}`;
  React.useEffect(() => {
    if (!ready || (askedFor === of && (!follow || (looks && !(sorting.left > 0 && !reading))))) return;
    void read(of, { lang, ...(inbox ? { inbox } : {}) }, follow || following > 0, askedFor === of && looks);
  }, [ready, follow, of]);
  return React.useMemo(() => {
    const there = new Set(dirs);
    const found = sortedNow(now, { byPath, loose: (file) => loose(file) && !off.has(file.path), there: (folder) => there.has(folder.slice(SAVED.length + 1)), left });
    return { ...found, names: off.size ? found.names.filter(({ path }) => !off.has(path)) : found.names, ready: now.ready };
  }, [now, byPath, dirs, loose, left, off]);
}

/* what the person wrote over: the name of a new folder by the one it had, of a file by where it is */
export const foldersCalled = cell<ReadonlyMap<string, string>>(new Map());
export const filesCalled = cell<ReadonlyMap<string, string>>(new Map());
export function writeOver(over: typeof filesCalled, of: string, name: string): void { const now = new Map(over.get()); if (name) now.set(of, name); else now.delete(of); over.set(now); }
/** Where a home is: a new one, by the name it is given here. */
export const homeOf = (home: Home): string => home.to ?? `${SAVED}/${safeName(foldersCalled.get().get(home.name) ?? '') || home.name}`;

/** All of these into the folder thought of for them, the new ones made. */
export async function putAway(homes: readonly Home[]): Promise<void> {
  const moves = movesInto(homes, homeOf, libraryWall().byPath.keys());
  const there = new Set(libraryWall().dirs);
  const into = [...new Set(homes.map(homeOf))];
  const name = nameIn(into[0]!);
  const said = (done: MovedMany) => (into.length === 1 || !done.moved.length ? saidOfMove(done, name)
    : fillIn(lookup(done.failed.length ? 'libraryPage.placedSome' : 'libraryPage.placed'), { n: done.moved.length, m: into.length, failed: done.failed.length }));
  await sendOff(moves, moves.map(([from]) => from), into.length > 1 ? lookup('libraryPage.placing') : fillIn(lookup('libraryPage.moving'), { name }), said, into.filter((path) => !there.has(path.slice(SAVED.length + 1))));
}
/** Each of these by the name thought of, or the one written over it. */
export async function callThem(names: readonly Called[]): Promise<void> {
  const moves = movesNamed(names, new Map([...filesCalled.get()].map(([path, name]) => [path, safeName(name)])), libraryWall().byPath.keys());
  if (!moves.length) return;
  await sendOff(moves, names.map(({ path }) => path), lookup('libraryPage.naming'), ({ moved, failed }) => {
    const [first] = moved;
    if (!first) return lookup(failed.some((one) => one.taken) ? 'libraryPage.nameTaken' : 'libraryPage.failed');
    const went = new Set(moved.map((one) => one.from));
    const n = names.filter(({ path }) => went.has(path)).length;
    if (failed.length) return fillIn(lookup('libraryPage.namedSome'), { n, failed: Math.max(1, names.length - n) });
    return n > 1 ? fillIn(lookup('libraryPage.named'), { n }) : fillIn(lookup('libraryPage.renamed'), { name: (inChat() ? bareName : (one: string) => one)(nameIn(first.path)) });
  });
}
/** Done, `paths` no longer shown here from the press on; those that could not go are, and all of them once it is undone. */
async function sendOff(moves: readonly (readonly [from: string, to: string])[], paths: readonly string[], busy: string, said: (done: MovedMany) => string, made: readonly string[] = []): Promise<void> {
  setOff(paths, true);
  const { failed } = await moveAll(moves, busy, said, { made, undone: () => setOff(paths, false) });
  if (failed.length) setOff(failed.map((one) => one.from), false);
}
