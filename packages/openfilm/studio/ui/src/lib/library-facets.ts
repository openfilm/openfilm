/**
 * What one's files can be narrowed by, worked out from the files there are: each thing they differ in, with how many
 * there are of it. What all of them are, or none, is not asked: a page of tall clips has no line for their shape.
 */
import { groupOf, inGroups, meets, TONES, type Condition, type Group, type Known, type TakenIn } from './library-search.ts';
import type { OwnFile } from './library-wall';

export type FacetId = 'sees' | 'color' | 'shape' | 'day' | 'length' | 'by' | 'mine' | 'tag' | 'film';
export interface FacetRow { id: Condition; /** how many there would be, with what else is asked */ n: number; on: boolean }
export interface Facet { id: FacetId; rows: readonly FacetRow[] }

/** In the order they are shown. What one did with them stands together: used or not, starred, written of. */
const FACETS: readonly { id: FacetId; of: readonly Condition[]; groups: readonly Group[] }[] = [
  { id: 'sees', of: [], groups: ['sees'] },
  { id: 'color', of: TONES.map((tone): Condition => `color:${tone}`), groups: ['color'] },
  { id: 'shape', of: ['wide', 'tall', 'square', 'pano'], groups: ['shape'] },
  { id: 'day', of: ['today', 'week', 'month'], groups: ['day'] },
  { id: 'length', of: ['short', 'mid', 'long'], groups: ['length'] },
  { id: 'by', of: ['phone', 'camera', 'drone', 'made', 'free'], groups: ['by'] },
  { id: 'mine', of: ['unused', 'used', 'starred', 'noted'], groups: ['use', 'star', 'note'] },
  { id: 'tag', of: [], groups: ['tag'] },
  { id: 'film', of: [], groups: ['film'] },
];

/** `sees`: what their pictures show that is worth asking for, as `tellingThings` found it; `more`: the tags there are, and the films. */
export function facetsOf(files: readonly OwnFile[], conditions: readonly Condition[], known: Known, sees: readonly Condition[] = [], more: { tag?: readonly Condition[]; film?: readonly Condition[] } = {}): { facets: readonly Facet[]; /** how many meet all of it */ found: number } {
  const asked = [...inGroups(conditions)];
  const lists = FACETS.map((facet) => {
    const of = facet.id === 'sees' ? sees : facet.id === 'tag' || facet.id === 'film' ? more[facet.id] ?? [] : facet.of;
    return { id: facet.id, rows: [...of, ...conditions.filter((id) => facet.groups.includes(groupOf(id)) && !of.includes(id))].map((id) => ({ id, group: groupOf(id), all: 0, n: 0 })) };
  });
  const rows = lists.flatMap((list) => list.rows);
  let found = 0;
  for (const file of files) {
    /* what of it the file does not meet: with nothing, or only the group itself, in the way it is counted there */
    let fails: Group | null = null;
    let many = 0;
    for (const [group, of] of asked) if (!of.some((id) => meets(file, id, known))) { fails = group; many += 1; if (many > 1) break; }
    if (!many) found += 1;
    for (const row of rows) if (meets(file, row.id, known)) { row.all += 1; if (!many || (many === 1 && fails === row.group)) row.n += 1; }
  }
  const facets = lists.flatMap(({ id, rows }): Facet[] => {
    const shown = rows.filter((row) => conditions.includes(row.id) || row.all > 0);
    return shown.some((row) => conditions.includes(row.id) || row.all < files.length) ? [{ id, rows: shown.map((row) => ({ id: row.id, n: row.n, on: conditions.includes(row.id) })) }] : [];
  });
  return { facets, found };
}

/** The months they were taken in, the last first, each with how many there would be. */
export function monthsOf(files: readonly OwnFile[], conditions: readonly Condition[], known: Known): readonly { id: TakenIn; n: number }[] {
  const others = [...inGroups(conditions)].filter(([group]) => group !== 'day').map(([, of]) => of);
  const months = new Map<TakenIn, number>();
  for (const file of files) {
    const at = new Date(file.takenMs);
    const id: TakenIn = `on:${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}`;
    months.set(id, (months.get(id) ?? 0) + (others.every((of) => of.some((one) => meets(file, one, known))) ? 1 : 0));
  }
  return [...months].sort((a, b) => b[0].localeCompare(a[0])).map(([id, n]) => ({ id, n }));
}

/** A thing seen in pictures: what this computer calls it; `dear`: what people film and look for again. */
export interface SeenThing { id: string; dear?: boolean | undefined }
/**
 * Of what these files show, the few things most worth asking for: what people look for before the rest, the most
 * different ones, not eight words for the same photos.
 */
export function tellingThings(files: readonly OwnFile[], things: readonly SeenThing[], sees: (path: string) => ReadonlySet<string> | undefined, most = 8): readonly string[] {
  const by = new Map<string, string[]>();
  for (const { path } of files) for (const id of sees(path) ?? []) { const list = by.get(id); if (list) list.push(path); else by.set(id, [path]); }
  const all = things.flatMap(({ id, dear }) => { const list = by.get(id); return list && list.length < files.length && (dear || list.length > 2) ? [{ id, dear: Boolean(dear), list }] : []; })
    .sort((a, b) => Number(b.dear) - Number(a.dear) || b.list.length - a.list.length);
  const covered = new Set<string>();
  const few: string[] = [];
  for (const { id, list } of all) {
    if (few.length >= most) break;
    if (list.filter((path) => !covered.has(path)).length * 2 < list.length) continue;
    for (const path of list) covered.add(path);
    few.push(id);
  }
  return few;
}
