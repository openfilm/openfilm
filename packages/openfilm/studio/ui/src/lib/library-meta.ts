/**
 * What the person says of the files of their Library, and how they gather them (studio/server asset-library.mjs): tags,
 * stars (0 to 5), a note, the page of the web it is of, kept with each file's identity (it follows the file as it moves); collections, gathered by
 * hand or smart (a rule, applied as the Library page's filters are). The shelf is what the page's side shows of them:
 * every tag with how many files have it, the collections, how much the library holds.
 *
 * Each change reads the library again (lib/saved refreshSaved), so every place showing it follows.
 */
import React from 'react';
import type { FileColor } from './file-colors';
import { refreshSaved, useSavedRevision } from './saved';
import type { WorkspaceResource } from './workspace-resources';

export interface FileMeta { id: string; tags?: string[]; rating?: number; note?: string }
/** What a smart collection keeps (and what the page's filters are): any of them, all of them to match. */
export interface LibraryRule {
  query?: string;
  kind?: 'video' | 'image' | 'audio' | 'page' | 'other';
  color?: FileColor;
  minRating?: number;
  tags?: string[];
  orientation?: 'landscape' | 'portrait' | 'square';
  duration?: 'short' | 'medium' | 'long';
  starred?: boolean;
}
export interface LibraryCollection {
  id: string; name: string; rule?: LibraryRule; ids?: string[]; count?: number; createdAt: string;
  /** a pack of the person's own (the Library's Assets): its files made one thing to use; its first file (its cover) */
  pack?: boolean; first?: string;
}
export interface LibraryShelf { tags: { name: string; count: number }[]; collections: LibraryCollection[]; total: { files: number; bytes: number } }

async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api/saved/${path}`, { method, cache: 'no-store', ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });
  const value = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((value as { error?: string }).error ?? `Studio answered ${response.status}`);
  return value as T;
}

export const libraryMeta = {
  /** tags added, taken off or set; stars; a note; a page of the web ('': none): for many files at once */
  edit: async (paths: string[], change: { tags?: { add?: string[]; remove?: string[]; set?: string[] }; rating?: number; note?: string; url?: string }) => {
    await send('PATCH', 'meta', { paths, ...change });
    refreshSaved();
  },
  collection: async (op: 'create' | 'rename' | 'delete' | 'add' | 'remove' | 'rule', o: { id?: string; name?: string; paths?: string[]; rule?: LibraryRule; pack?: boolean }) => {
    const done = await send<{ id?: string }>('POST', 'collections', { op, ...o });
    refreshSaved();
    return done.id ?? null;
  },
};

/** The Library's shelf, read again whenever the library changes. */
export function useLibraryShelf(on = true): LibraryShelf | null {
  const revision = useSavedRevision();
  const [shelf, setShelf] = React.useState<LibraryShelf | null>(null);
  React.useEffect(() => {
    if (!on) return undefined;
    let live = true;
    void send<LibraryShelf>('GET', 'shelf').then((read) => { if (live) setShelf(read); }, () => {});
    return () => { live = false; };
  }, [on, revision]);
  return shelf;
}

/** What of the library a film has taken (studio/server asset-library.mjs projectAssets): the library's files in it (the
 * Library page's "In this film"), and the film's files that came from the library, each with its library file (the
 * chat's Assets marks them "Library"). Read again as the library changes, and as `again` does (the film's files). */
export interface ProjectAssets { inProject: ReadonlySet<string>; fromLibrary: ReadonlyMap<string, string> }
const NO_ASSETS: ProjectAssets = { inProject: new Set(), fromLibrary: new Map() };
export function useProjectAssets(projectId: string | null, again?: unknown): ProjectAssets {
  const revision = useSavedRevision();
  const [film, setFilm] = React.useState<ProjectAssets>(NO_ASSETS);
  React.useEffect(() => {
    if (!projectId) { setFilm(NO_ASSETS); return undefined; }
    let live = true;
    void send<{ items: { path: string; taken: string[] }[] }>('GET', `in-project?project=${encodeURIComponent(projectId)}`).then((read) => {
      if (!live) return;
      setFilm({ inProject: new Set(read.items.map((i) => i.path)), fromLibrary: new Map(read.items.flatMap((i) => i.taken.map((p) => [p, i.path] as const))) });
    }, () => {});
    return () => { live = false; };
  }, [projectId, revision, again]);
  return film;
}

/** How long a short, medium and long one is (seconds): under 10, 10 to 60, over 60. */
const SHORT = 10;
const LONG = 60;
/** The kinds as a rule names them, from a file's. */
const kindOf = (file: WorkspaceResource): LibraryRule['kind'] => (file.kind === 'mg' ? 'page' : file.kind === 'video' || file.kind === 'image' || file.kind === 'audio' ? file.kind : 'other');

/** Whether a file is one a rule asks for (its facts not known yet: not one asked by them). */
export function matchesRule(file: WorkspaceResource, meta: FileMeta | undefined, rule: LibraryRule, starred: ReadonlySet<string>): boolean {
  const q = typeof rule.query === 'string' ? rule.query.trim().toLowerCase() : '';
  if (q) {
    const text = (file.name + ' ' + searchWordsOf(meta)).normalize().toLowerCase();
    if (!q.normalize().split(/\s+/).every(word => text.includes(word))) return false;
  }
  if (rule.kind && kindOf(file) !== rule.kind) return false;
  if (rule.minRating && (meta?.rating ?? 0) < rule.minRating) return false;
  if (rule.tags?.length && !rule.tags.every((tag) => meta?.tags?.includes(tag))) return false;
  if (rule.starred && !starred.has(file.path)) return false;
  if (rule.orientation) {
    if (!file.w || !file.h) return false;
    const ratio = file.w / file.h;
    const shape = ratio > 1.05 ? 'landscape' : ratio < 0.95 ? 'portrait' : 'square';
    if (shape !== rule.orientation) return false;
  }
  if (rule.duration) {
    if (!file.durationMs) return false;
    const s = file.durationMs / 1000;
    const length = s < SHORT ? 'short' : s > LONG ? 'long' : 'medium';
    if (length !== rule.duration) return false;
  }
  return true;
}

/** Whether a rule asks for anything. */
export const ruleIsEmpty = (rule: LibraryRule) => !rule.color && !rule.query && !rule.kind && !rule.minRating && !rule.tags?.length && !rule.orientation && !rule.duration && !rule.starred;

/** What a file's words are, for the search: its name, its tags, its note. */
export const searchWordsOf = (meta: FileMeta | undefined) => [...(meta?.tags ?? []), meta?.note ?? ''].join(' ');
