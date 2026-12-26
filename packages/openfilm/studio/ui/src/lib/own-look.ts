/**
 * A filter or a style for words of one's own, as a thing of the Library, so that it is seen, tried and put into a film as
 * the ready-made ones are: a table of colours (`.cube`) read as a grade (src/color/cube-grade.mjs), and the values of a
 * line's variables (`{ "vars": { "--color": "#fff" } }`) as a look for words. Both are files in a pack of one's own.
 */
import * as React from 'react';
import { gradeOfCube } from '../../../../src/color/cube-grade.mjs';
import { partNow } from '../studio/parts';
import type { LibraryItem } from './library';
import { libraryWall, useLibraryWall, type OwnFile } from './library-wall';
import { packKindOf, useOwnPacks } from './own-packs';

/** What of one's own is read so: none for any other file. */
export function ownLookKind(file: Pick<OwnFile, 'path' | 'name'>): 'filter' | 'text' | null {
  if (/\.cube$/i.test(file.name)) return packKindOf(file.path) === 'filter' ? 'filter' : null;
  return /\.json$/i.test(file.name) && packKindOf(file.path) === 'text' ? 'text' : null;
}

/* a short name for a place, the same each time */
function markOf(path: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < path.length; i += 1) { const c = path.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  return ((b >>> 0) * 4096 + ((a >>> 0) & 4095)).toString(36);
}
const OWN_FILTER = 'filters/own-';
/** What a filter of one's own is called in a film (its layer's grade says it). */
export const ownFilterId = (path: string): string => `${OWN_FILTER}${markOf(path)}`;

const PLAIN_VALUE = /^[\x20-\x7e]{1,1000}$/;
/** The variables of a style as its file says them; null: it says none. */
export function varsOfStyle(text: string): Record<string, string> | null {
  let said: unknown;
  try { said = JSON.parse(text); } catch { return null; }
  const vars = said && typeof said === 'object' ? (said as { vars?: unknown }).vars : null;
  if (!vars || typeof vars !== 'object') return null;
  const good = Object.entries(vars as Record<string, unknown>).filter((one): one is [string, string] => /^--[a-z][a-z0-9-]{0,39}$/.test(one[0]) && typeof one[1] === 'string' && PLAIN_VALUE.test(one[1]) && !/[<>{};\\@]|url\s*\(|image-set|expression/i.test(one[1])).slice(0, 24);
  return good.length ? Object.fromEntries(good) : null;
}

/** `null`: it can not be read; `off`: how far a filter is from its table (cube-grade.mjs). */
type Read = { item: LibraryItem | null; off: number };
const known = new Map<string, Read>();
const reading = new Set<string>();
const listeners = new Set<() => void>();
const keyOf = (file: OwnFile) => `${file.path}|${file.mtimeMs}`;

function itemOf(file: OwnFile, kind: 'filter' | 'text', text: string): Read {
  const name = { en: file.name.replace(/\.(cube|json)$/i, '') };
  if (kind === 'text') { const vars = varsOfStyle(text); return { item: vars ? { id: `own-style/${markOf(file.path)}`, cat: 'text', group: 'own', kind: 'textstyle', name, vars } : null, off: 0 }; }
  try {
    const { grade, off } = gradeOfCube(text);
    const item: LibraryItem = { id: ownFilterId(file.path), cat: 'filter', group: 'own', kind: 'look', name, grade: grade as NonNullable<LibraryItem['grade']> };
    const filter = partNow('library.lookFilter')?.(item);
    return { item: filter ? { ...item, filter } : item, off };
  } catch { return { item: null, off: 0 }; }
}
function read(file: OwnFile, kind: 'filter' | 'text'): void {
  const key = keyOf(file);
  if (reading.has(key)) return;
  reading.add(key);
  void fetch(`/api/saved/file?path=${encodeURIComponent(file.path)}`).then(async (got) => {
    if (!got.ok) throw new Error(String(got.status));
    known.set(key, itemOf(file, kind, await got.text()));
  }).catch(() => { known.set(key, { item: null, off: 0 }); }).finally(() => { reading.delete(key); for (const fn of listeners) fn(); });
}

/** As it is known now; undefined: it is being read. */
export function ownLookNow(file: OwnFile): Read | undefined {
  const kind = ownLookKind(file);
  if (!kind) return { item: null, off: 0 };
  const had = known.get(keyOf(file));
  /* its grade drawn once the plugin that grades is there */
  if (had?.item?.grade && !had.item.filter) { const filter = partNow('library.lookFilter')?.(had.item); if (filter) had.item = { ...had.item, filter }; }
  if (!had) read(file, kind);
  return had;
}
export function useOwnLook(file: OwnFile): Read | undefined {
  React.useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => known.get(keyOf(file)), () => undefined);
  return ownLookNow(file);
}
/** The same of whatever thing it is: none for what is no file, or no look. */
export function useLookOf(file: OwnFile | null): Read | undefined {
  React.useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => (file ? known.get(keyOf(file)) : undefined), () => undefined);
  return file && ownLookKind(file) ? ownLookNow(file) : undefined;
}

/** The filter of one's own a film was given, by what its layer calls it: for its strength (the workbench asks). */
export function useOwnFilter(id: string | undefined): LibraryItem | null {
  const packs = useOwnPacks('filter');
  const { packed } = useLibraryWall();
  const own = id?.startsWith(OWN_FILTER) ? id : null;
  const file = React.useMemo(() => (own && packs.length ? packed.find((one) => /\.cube$/i.test(one.name) && ownFilterId(one.path) === own) ?? null : null), [own, packed, packs]);
  return useOwnLook(file ?? NO_FILE)?.item ?? null;
}
const NO_FILE = { path: '', name: '', mtimeMs: 0 } as OwnFile;
/** By its place in the library, for whoever was only told that. */
export const ownLookAt = (path: string): Read | undefined => { const file = libraryWall().byPath.get(path); return file ? ownLookNow(file) : { item: null, off: 0 }; };
