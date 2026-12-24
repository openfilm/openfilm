/**
 * The film the Library's things go into, and putting them there.
 *
 * The film is this window's project, or with none open the one opened last; another is chosen in the bar at the foot of
 * the page (components/library-page/Dock) and stays chosen until the window is closed. What is a file (one's own
 * footage, music, a sound) goes into the film's own files, where its editor and its agent find it, and can be taken out
 * again (Undo); one that is there already is not put in twice.
 */
import * as React from 'react';
import { api, type Project } from '@/api';
import { assetLibrary } from './asset-library';
import { prepareLibraryItem } from './library';
import { markUsed } from './library-wall';

export interface Films {
  /** the projects, opened last first; null: not read yet */
  list: readonly Project[] | null;
  /** the one things go into; null: there is none yet */
  target: Project | null;
  aim: (id: string) => void;
}

let films: readonly Project[] | null = null;
let aimed: string | null = null;
let reading = false;
const listeners = new Set<() => void>();
const tell = () => { snapshot = { films, aimed }; for (const fn of listeners) fn(); };
let snapshot: { films: readonly Project[] | null; aimed: string | null } = { films, aimed };

async function read(): Promise<void> {
  if (reading) return;
  reading = true;
  try {
    films = (await api.projects()).filter((one) => !one.missing).sort((a, b) => (b.openedAt ?? 0) - (a.openedAt ?? 0));
    tell();
  } catch { /* what was known stays */ } finally { reading = false; }
}

/** The projects read again (one was just made here). */
export const readFilms = (): Promise<void> => read();

/** One of the projects as they were last read. */
export const filmNow = (id: string): Project | undefined => films?.find((one) => one.id === id);

/** `projectId`: this window's project. */
export function useFilms(projectId: string | null): Films {
  const now = React.useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => snapshot, () => snapshot);
  React.useEffect(() => {
    void read();
    const back = () => { if (document.visibilityState === 'visible') void read(); };
    window.addEventListener('focus', back);
    return () => window.removeEventListener('focus', back);
  }, []);
  return React.useMemo(() => ({
    list: now.films,
    target: now.films?.find((one) => one.id === now.aimed) ?? now.films?.find((one) => one.id === projectId) ?? now.films?.[0] ?? null,
    aim: (id) => { aimed = id; tell(); },
  }), [now, projectId]);
}

export interface PutIn {
  /** a file of one's own (`saved/…`), or a thing of the library's (`openfilm/…`, `item` its id) */
  path: string;
  item?: string | undefined;
  /** kept on another disk: the film points at it there, and nothing is copied */
  linked?: boolean | undefined;
}
export interface Put {
  /** each new one: which it was, and the film's file it became */
  landed: { from: string; to: string }[];
  /** in the film already */
  had: number;
  failed: number;
  /** which file of the film each is, those too that were in it already */
  at: ReadonlyMap<string, string>;
}

/** Put files into a film's own. One after the other: the first names the folder the others follow. */
export async function putInto(project: string, things: readonly PutIn[]): Promise<Put> {
  const before = new Set((await api.files(project)).files.map((file) => file.path));
  const at = new Map<string, string>();
  const put: Put = { landed: [], had: 0, failed: 0, at };
  for (const thing of things) {
    try {
      /* one not on this computer yet comes first */
      if (thing.item && !await prepareLibraryItem(thing.item)) { put.failed += 1; continue; }
      /* one's own is put in with a record of it (what of the library is in which film: the wall's 用在), as a copy that
         takes no room where the disk allows, so the film is whole wherever it is taken */
      const taken = thing.item ? await api.takeSaved(project, thing.path)
        : (await assetLibrary.add(project, thing.path, thing.linked ? 'link' : 'copy') as { taken: { path: string } | { clip: unknown } }).taken;
      if (!('path' in taken)) { put.failed += 1; continue; }
      at.set(thing.path, taken.path);
      if (before.has(taken.path) || put.landed.some((one) => one.to === taken.path)) put.had += 1; else put.landed.push({ from: thing.path, to: taken.path });
    } catch { put.failed += 1; }
  }
  markUsed(put.landed.map((one) => one.from), project, true);
  return put;
}

/** Take what was put in out of the film again. */
export async function takeOut(project: string, landed: Put['landed']): Promise<void> {
  for (const { to } of landed) await api.removeFile(project, to);
  markUsed(landed.map((one) => one.from), project, false);
}
