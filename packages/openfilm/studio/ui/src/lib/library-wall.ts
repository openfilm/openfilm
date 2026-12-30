/**
 * One's own files as the Library's page shows them: every file of the library, however deep, those of the folders linked
 * from another disk or a NAS among them, each with its shape, its length and when it was taken (studio/server
 * library-wall.mjs). Known before a picture is drawn, so the wall is laid out once and nothing on it moves.
 *
 * Read once for the page and kept: going to another kind and back finds it there. Read again as the library changes
 * (lib/saved refreshSaved) and as the window comes back; what it had stays shown until the new reading is in.
 */
import * as React from 'react';
import { currentSpace, useFileSpaces } from './file-spaces';
import type { SpaceScope } from './file-space-scope';
import { api } from '@/api';
import { inOwnPacks } from './own-packs';
import { localMediaPaths } from './resource-drag';
import { outNow, readAnew, subscribeOut } from './library-bin';
import { knowSavedFolder, refreshSaved, SAVED, useSavedRevision } from './saved';
import { mediaListingOf, type FilesListing, type MediaLink, type WorkspaceResource } from './workspace-resources';
import { wordsBeside } from './library-beside';
import { isKeptAside } from './library-kept';
import type { Heap } from './library-stacks';

export interface OwnFile extends WorkspaceResource {
  /** when it was taken: as its file says, else when the file was last written */
  takenMs: number;
  /** what took it (`Apple iPhone 17 Pro`), when its file says */
  by?: string;
  /** the projects it is in, by their ids; none: not used yet */
  used?: readonly string[];
  /** what the person wrote of it, and the words said in it: found by them */
  note?: string;
  tags?: readonly string[];
  rating?: number;
  /** the page of the web it is of, as the person wrote it; '': none, though it came from one (`from`) */
  url?: string;
  /** whose it is, for one got from a free collection or a page of the web (studio/server/asset-library noteSource) */
  from?: FileSource;
  communityItem?: string;
  /** a model made it */
  made?: true;
}
/** `file`: its own address, on a page with many; `video`: it is the cover of the video at `page`, which lasts so long (ms; 0: not known). */
export interface FileSource { credit: string; license?: string; page?: string; by?: string; file?: string; video?: number; shot?: true }
/** What one got from the web is known by: a picture by its own address, a video and what a free collection has by its page. */
const gotBy = ({ from }: OwnFile): string => (from?.shot ? '' : (from?.video === undefined && from?.file) || from?.page || '');

export interface Wall {
  files: readonly OwnFile[];
  /** the folders they are kept in, however deep, the empty ones too, by their paths among them (`Travel/Japan`) */
  dirs: readonly string[];
  /** those of one's own packs (one's own music, sounds, stickers), each on the page of its kind */
  packed: readonly OwnFile[];
  /** the folders and files kept elsewhere, by their `saved/` path */
  links: Readonly<Record<string, MediaLink>>;
  byPath: ReadonlyMap<string, OwnFile>;
  /** those got from the web, by where each is there (`gotBy`): what is had already is not downloaded again */
  got: ReadonlyMap<string, string>;
  /** photos nearly the same, as far as it is known */
  heaps: readonly Heap[];
  /** the files of what is said in a recording, by the recording's path: a part of it, not shown for themselves */
  words: ReadonlyMap<string, readonly string[]>;
  /** read at least once */
  ready: boolean;
  /** the last reading failed: it is tried again every little while, for as long as something shows it */
  error: boolean;
  /** where the library's own folder should be, when it is not there: its disk is away, or it was moved. Nothing is shown of it then */
  away: string;
  /** something is still being read (a linked disk, a file's length): more will come */
  busy: boolean;
}

type Row = [number | null, (number | null)?, (number | null)?, (number | null)?, (string | null)?];
export type Answer = FilesListing & { dirs?: string[]; facts?: Record<string, Row>; used?: Record<string, string[]>; heaps?: Heap[]; made?: string[]; busy?: boolean; folder?: string; links?: Record<string, MediaLink>; catalog?: { items?: Record<string, { note?: string; url?: string; from?: FileSource; communityItem?: string; tags?: string[]; rating?: number }> } };

const NONE: Wall = { files: [], dirs: [], packed: [], links: {}, byPath: new Map(), got: new Map(), heaps: [], words: new Map(), ready: false, error: false, away: '', busy: false };
/* as it was read, and as it is shown: without what was thrown away a moment ago (library-bin) */
let whole: Wall = NONE;
let wall: Wall = NONE;
let readFor = -1;
let reading = false;
let again = false;
let later: ReturnType<typeof setTimeout> | undefined;
const AGAIN_MS = 3000;
const listeners = new Set<() => void>();
function shownOf(all: Wall): Wall {
  const out = outNow();
  const here = (file: OwnFile) => !out(file.path);
  const dirs = all.dirs.filter((dir) => !out(`${SAVED}/${dir}`));
  if (dirs.length === all.dirs.length && ![...all.byPath.values()].some((file) => !here(file))) return all;
  return { ...all, dirs, files: all.files.filter(here), packed: all.packed.filter(here), byPath: new Map([...all.byPath].filter(([path]) => !out(path))) };
}
const tell = (next: Wall) => { whole = next; wall = shownOf(next); for (const fn of listeners) fn(); };
subscribeOut(() => { if (whole.ready) tell(whole); });

/** The files of an answer, all of them. */
export function filesOf(answer: Answer): OwnFile[] {
  const facts = answer.facts ?? {};
  const made = new Set(answer.made);
  const listing = mediaListingOf(answer, (path) => {
    const row = facts[path];
    return row ? { ...(row[0] ? { w: row[0] } : {}), ...(row[1] ? { h: row[1] } : {}), ...(row[2] ? { durationMs: row[2] } : {}) } : undefined;
  }, undefined, SAVED);
  return listing.files.map((file) => {
    const row = facts[file.path];
    const used = answer.used?.[file.path];
    const { note, url, from, communityItem, tags, rating } = answer.catalog?.items?.[file.path] ?? {};
    return { ...file, takenMs: row?.[3] ?? file.mtimeMs, ...(row?.[4] ? { by: row[4] } : {}), ...(used ? { used } : {}), ...(tags?.length ? { tags } : {}), ...(rating ? { rating } : {}), ...(note ? { note } : {}), ...(url === undefined ? {} : { url }), ...(from ? { from } : {}), ...(communityItem ? { communityItem } : {}), ...(made.has(file.path) ? { made: true as const } : {}) };
  });
}

async function read(revision: number, wait = false): Promise<void> {
  if (reading) { again = true; return; }
  reading = true;
  readFor = revision;
  const failed = whole.error;
  const began = performance.now();
  let away = false;
  try {
    const response = await fetch(`/api/saved/wall${wait ? '?wait=1' : ''}`, { cache: 'no-store' });
    away = response.status === 409;
    if (!response.ok) throw new Error('wall');
    const answer = await response.json() as Answer;
    knowSavedFolder(answer.folder);
    const all = filesOf(answer);
    /* what is a pack's or a brand's is shown on its own page, not on the wall */
    const words = wordsBeside(all);
    const beside = new Set([...words.values()].flat());
    const files = all.filter((file) => !inOwnPacks(file.path) && !isKeptAside(file.path) && !beside.has(file.path));
    const dirs = (answer.dirs ?? []).filter((path) => !inOwnPacks(path) && !isKeptAside(path)).map((path) => path.slice(SAVED.length + 1));
    tell({ files, dirs, packed: all.filter((file) => inOwnPacks(file.path)), links: answer.links ?? {}, byPath: new Map(all.map((file) => [file.path, file])), got: new Map(all.flatMap((file) => (gotBy(file) ? [[gotBy(file), file.path] as const] : []))), heaps: answer.heaps ?? [], words, ready: true, away: '', error: false, busy: Boolean(answer.busy) });
    readAnew('files', began);
    /* there again: so is all else that is kept in it */
    if (failed) refreshSaved();
  } catch {
    const at = away ? whole.away || await api.locations().then(({ saved }) => saved.path, () => '') : '';
    if (at) { if (whole.away !== at) tell({ ...NONE, error: true, away: at }); }
    else if (!whole.error || whole.busy) tell({ ...whole, error: true, busy: false });
  } finally { reading = false; }
  clearTimeout(later);
  if (again) { again = false; void read(readFor); } else if (wall.busy && listeners.size) void read(readFor, true);
  else if (wall.error && listeners.size) later = setTimeout(() => void read(readFor), AGAIN_MS);
}
/** Something kept in the library could not be read: whether the library is there is looked at. */
export const lookForLibrary = (): void => { if (!reading && !wall.error) void read(readFor); };

/** These went into a project, or were taken out of it again: said at once, without the whole library read anew. */
export function markUsed(paths: readonly string[], project: string, on: boolean): void {
  const of = new Set(paths);
  if (!paths.some((path) => whole.byPath.has(path))) return;
  const marked = (file: OwnFile): OwnFile => {
    if (!of.has(file.path) || Boolean(file.used?.includes(project)) === on) return file;
    const used = on ? [...file.used ?? [], project] : file.used!.filter((id) => id !== project);
    const { used: _, ...rest } = file;
    return used.length ? { ...rest, used } : rest;
  };
  const byPath = new Map([...whole.byPath].map(([path, file]) => [path, marked(file)]));
  const now = (file: OwnFile) => byPath.get(file.path) ?? file;
  tell({ ...whole, files: whole.files.map(now), packed: whole.packed.map(now), byPath });
}

/** Where one got from the web before is in one's library, by where it is there; '' for one that is not. */
export const gotPath = (page: string): string => libraryWall().got.get(page) ?? '';
export function useGotPath(page: string): string {
  const { scope } = useFileSpaces();
  return React.useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => page ? inSpace(wall, scope).got.get(page) ?? '' : '', () => '');
}

// Look up the closest link first, including a file inside a linked folder.
export function linkedPathOf(path: string, links: Wall['links']): string | undefined {
  for (let key = path; key; key = key.slice(0, Math.max(0, key.lastIndexOf('/')))) {
    const link = links[key];
    if (link) return key === path ? link.to : localMediaPaths(link.to, [path.slice(key.length + 1)], false)[0];
  }
  return undefined;
}

/** Where a file of the library is on this computer: under the folder pointed at when it is in one, else in the library's own. */
export async function realPathOf(path: string): Promise<string> {
  const linked = linkedPathOf(path, wall.links);
  if (linked) return linked;
  root ??= (await api.locations()).saved.path;
  return localMediaPaths(root ?? '', [path], true)[0] ?? '';
}
let root: string | undefined;

/** Where the library's folder should be, while it is not there; '' as long as it is. The library is not read for this. */
export const useLibraryAway = (): string => React.useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => wall.away, () => '');
/** As it was read last. */
let cached: { all: Wall; scope: SpaceScope; result: Wall } | undefined;
function inSpace(all: Wall, scope: SpaceScope): Wall {
  if (scope.spaces.length === 1) return all;
  if (cached?.all === all && cached.scope === scope) return cached.result;
  const here = (path: string) => scope.includes(path) || inOwnPacks(path) || isKeptAside(path);
  const result = {
    ...all,
    files: all.files.filter(file => scope.includes(file.path)),
    dirs: all.dirs.filter(dir => scope.contains(dir)),
    links: Object.fromEntries(Object.entries(all.links).filter(([path]) => here(path))),
    byPath: new Map([...all.byPath].filter(([path]) => here(path))),
    got: new Map([...all.got].filter(([, path]) => here(path))),
    words: new Map([...all.words].filter(([path]) => here(path))),
  };
  cached = { all, scope, result };
  return result;
}
export const libraryWall = (): Wall => inSpace(wall, currentSpace());
/** Told each time it changes; it is not read for this. */
export const onLibraryWall = (fn: (wall: Wall) => void): (() => void) => { const told = () => fn(wall); listeners.add(told); return () => { listeners.delete(told); }; };
/** All of the library, whichever part of it is in front: what is named by its place is found there. */
export function useWholeWall(): Wall {
  useLibraryWall();
  return React.useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => wall, () => NONE);
}
/** One's own files, read as this is first shown and again as they change. */
export function useLibraryWall(): Wall {
  const revision = useSavedRevision();
  const now = React.useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => wall, () => NONE);
  React.useEffect(() => { if (readFor !== revision || (!wall.ready && !reading) || wall.busy) void read(revision, wall.busy && readFor === revision); }, [revision]);
  React.useEffect(() => {
    const back = () => refreshSaved();
    window.addEventListener('focus', back);
    return () => window.removeEventListener('focus', back);
  }, []);
  const spaces = useFileSpaces();
  if (!spaces.ready && !now.away) return spaces.failed ? { ...NONE, error: true } : NONE;
  return inSpace(now, spaces.scope);
}
