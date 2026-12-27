/**
 * The person's own packs (studio/server own-packs.mjs): each a folder of the library, `OpenFilm Packs/<name>/`, made as
 * the Community's packs are so one is shared as it is. Its files are its things and its folders the parts it names (its
 * 二级); they are put there, moved and taken away as the library's files are (lib/saved savedActions).
 *
 * Read again whenever the library changes (lib/saved refreshSaved), so every place showing them follows.
 */
import * as React from 'react';
import { refreshSaved, SAVED, useSavedRevision } from './saved';

/** Where the packs are in the library (a folder 文件 does not show). */
export const OWN_PACKS = `${SAVED}/OpenFilm Packs`;
/** The kinds a pack of one's own can be: every kind of the chat's Assets but the voices (studio/server own-packs.mjs). */
export const OWN_KINDS = ['media', 'filter', 'music', 'template', 'sound', 'text', 'sticker', 'effect', 'transition'] as const;
export interface OwnPack {
  id: string;
  /** its folder, by its `saved/` path */
  path: string;
  name: Record<string, string>;
  about: string;
  kind: string;
  version: number;
  count: number;
  /** its first file (its cover), by its `saved/` path */
  cover: string | null;
  /** its folders: the parts it names */
  parts: string[];
  /** the pack the person's presets of its kind are kept in (`presetsPack`) */
  presets?: boolean;
  /** what its files were given to the Community as: the name of each, by its `saved/` path */
  shared?: Readonly<Record<string, string>>;
}

let packs: OwnPack[] | null = null;
/* the packs' folder on this computer, for an agent that puts something there */
let root = '';
let readAt = -1;
const listeners = new Set<() => void>();
async function read(revision: number) {
  if (readAt === revision) return;
  readAt = revision;
  try {
    const response = await fetch('/api/saved/packs', { cache: 'no-store' });
    if (!response.ok) return;
    const answer = (await response.json()) as { packs?: OwnPack[]; root?: string };
    packs = answer.packs ?? [];
    root = answer.root ?? '';
    for (const fn of listeners) fn();
  } catch { /* offline Studio: none */ }
}

/** The person's own packs (of a kind, when asked), read again as the library changes. */
export function useOwnPacks(kind?: string): OwnPack[] {
  const revision = useSavedRevision();
  const [, rerender] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => { listeners.add(rerender); return () => { listeners.delete(rerender); }; }, []);
  React.useEffect(() => { void read(revision); }, [revision]);
  return React.useMemo(() => (packs ?? []).filter((p) => !kind || p.kind === kind), [kind, packs, revision]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** The person's packs, asked outside a component: read first when nothing has read them yet. */
export async function ownPacksNow(): Promise<readonly OwnPack[]> {
  if (!packs) { readAt = -1; await read(0); }
  return packs ?? [];
}
/** Whether the person's packs have been read yet (before, none is no answer). */
export const ownPacksKnown = () => packs !== null;
/** A pack's name in the person's language. */
export const packTitle = (pack: OwnPack, lang: string) => pack.name[lang] || pack.name.en || pack.id;
/** Whether a place of the library is a pack of one's own, or in one. */
export const inOwnPacks = (path: string) => path === OWN_PACKS || path.startsWith(`${OWN_PACKS}/`);
/** The kind of the pack a file is in; none for one that is in no pack, or while the packs have not been read. */
export const packKindOf = (path: string): string | undefined => packs?.find((pack) => path.startsWith(`${pack.path}/`))?.kind;
/** What a file of one's own was given to the Community as; none: it never was. */
export const sharedNameOf = (path: string): string | undefined => packs?.find((pack) => path.startsWith(`${pack.path}/`))?.shared?.[path];
/** A pack's folder on this computer, as an agent is told of it. */
export const folderOnDisk = (path: string): string => (root ? `${root}/${path.slice(OWN_PACKS.length + 1)}` : '');
/** The same, by a path from the library's top (as a listing names its folders: no `saved/`). */
export const inOwnPacksRel = (rel: string) => inOwnPacks(`${SAVED}/${rel}`);

async function send(body: unknown) {
  const response = await fetch('/api/saved/packs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const value = await response.json().catch(() => ({})) as { id?: string; path?: string; error?: string };
  if (!response.ok) throw new Error(value.error ?? `Studio answered ${response.status}`);
  return value;
}

export const ownPacks = {
  /** a pack made, of a kind: answered with its folder */
  create: async (name: string, kind: string): Promise<{ id: string; path: string } | null> => {
    const made = await send({ op: 'create', name, kind });
    refreshSaved();
    return made.id && made.path ? { id: made.id, path: made.path } : null;
  },
  rename: async (id: string, name: string) => { await send({ op: 'rename', id, name }); refreshSaved(); },
};

/**
 * The pack the person's presets of a kind are kept in (clips saved to use again, the editor's "Add to my presets"):
 * found however it was renamed, made the first time (named `name`); answered with its folder.
 */
export async function presetsPack(kind: 'text' | 'template', name: string): Promise<{ id: string; path: string }> {
  const made = await send({ op: 'presets', kind, name });
  if (!made.id || !made.path) throw new Error('No pack for presets.');
  refreshSaved();
  return { id: made.id, path: made.path };
}
