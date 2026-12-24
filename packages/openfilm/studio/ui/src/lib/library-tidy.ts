/**
 * What the library found that can be put in order (studio/server library-looks.mjs): files moved away from where they
 * were, photos nearly the same, a file kept twice, what came out blurred, dark or by mistake. Of what was found, what
 * is still so and still the person's to say something about (components/library-page Tidy).
 */
import type { OwnFile } from './library-wall';

export interface Lost {
  path: string;
  name: string;
  folder: boolean;
  /** where it was, on this computer */
  was: string;
  /** where the same file is now; null: not found */
  to: string | null;
  /** the disk it is on, which is not connected: not lost */
  away?: string;
  /** how many files a folder had */
  files: number;
  /** the projects it is in */
  films: readonly string[];
}
/** `best`: the clearest of them; of the same file kept twice, the one that lies nearest the top. */
export interface Alike { best: string; files: readonly string[] }
export interface Poor { path: string; why: 'blurred' | 'dark' | 'slip' }
export interface Found { lost: readonly Lost[]; alike: readonly Alike[]; same: readonly Alike[]; poor: readonly Poor[]; /** photos not looked at yet */ left: number }

/** What a thing the person wants left as it is is kept under. */
export const lostKey = (one: Lost): string => `lost:${one.path}:${one.to ?? ''}`;
export const alikeKey = (one: Alike): string => `alike:${one.files[0]}:${one.files.length}`;
export const poorKey = (one: Poor): string => `poor:${one.path}`;

/** Those of a group that may go when `best` stays: what is in a film stays too. */
export const mayGo = (group: Alike, best: string, byPath: ReadonlyMap<string, OwnFile>): string[] => group.files.filter((path) => path !== best && !byPath.get(path)?.used?.length);

/**
 * What is still so: files that are there; none that is in a film among what may go; nothing brought up again that the
 * person left as it is. Of a group one is in a film, that one is the one kept: it was chosen already. One of a group
 * that is not its best is shown there, not among the poor too.
 */
export function stillSo(found: Found, byPath: ReadonlyMap<string, OwnFile>, left: ReadonlySet<string>): Found {
  const groups = (list: readonly Alike[]) => list.flatMap((group) => {
    if (left.has(alikeKey(group))) return [];
    const files = group.files.filter((path) => byPath.has(path));
    const best = files.find((path) => byPath.get(path)!.used?.length) ?? (files.includes(group.best) ? group.best : files[0]);
    const now = { best: best ?? '', files };
    return best && mayGo(now, best, byPath).length ? [now] : [];
  });
  const alike = groups(found.alike);
  const others = new Set(alike.flatMap((group) => group.files.filter((path) => path !== group.best)));
  return {
    lost: found.lost.flatMap((one) => (one.away ? [] : one.to && left.has(lostKey(one)) ? [{ ...one, to: null }] : [one])),
    alike, same: groups(found.same),
    poor: found.poor.filter((one) => byPath.has(one.path) && !byPath.get(one.path)!.used?.length && !others.has(one.path) && !left.has(poorKey(one))),
    left: found.left,
  };
}
/** How much of it is there to look through, the lost apart. */
export const howMuch = (found: Found): number => found.alike.length + found.same.length + found.poor.length;
