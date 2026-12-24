/**
 * What is in the Library's bin (studio/server library-bin.mjs): what was thrown away and is still kept, the last first.
 * Read while something shows it, and again as the library changes; what is put back or deleted is not in it from that
 * moment on. How the other pages stop showing what goes into it is library-bin.ts.
 */
import * as React from 'react';
import { filesOf, type Answer, type OwnFile } from './library-wall';
import { useSavedRevision } from './saved';

export interface Gone {
  id: string;
  name: string;
  /** where it is kept meanwhile, and where it was (`saved/…`) */
  path: string; from: string;
  /** when it was thrown away, and for how many days yet it is kept */
  at: number; left: number;
  /** a folder, with how many files there are in it */
  folder: boolean; files?: number;
  size: number;
  /** itself, as the wall has files; of a folder, the last picture put in it */
  file?: OwnFile;
}
/** `days`: for how long something is kept. */
export interface Binned { items: readonly Gone[]; days: number; ready: boolean }
type Answered = Answer & { days: number; items: (Omit<Gone, 'file'> & { cover?: string })[] };

/** For how many days something is kept, as long as nothing was asked yet. */
export const BIN_DAYS = 30;
const NONE: Binned = { items: [], days: BIN_DAYS, ready: false };
/* as it was read, and as it is shown: without what was put back or deleted since. Nothing thrown away comes by the same
   id twice, so what left once is never shown again by a list read before */
let whole: Binned = NONE;
let shown: Binned = NONE;
const left = new Set<string>();
let readFor = -1;
let reading = false;
let again = false;
let later: ReturnType<typeof setTimeout> | undefined;
const AGAIN_MS = 3000;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const tell = (next: Binned) => {
  whole = next;
  const items = next.items.filter(({ id }) => !left.has(id));
  shown = items.length === next.items.length ? next : { ...next, items };
  for (const fn of listeners) fn();
};

async function read(revision: number): Promise<void> {
  if (reading) { again = true; return; }
  reading = true;
  readFor = revision;
  let failed = false;
  try {
    const response = await fetch('/api/saved/bin', { cache: 'no-store' });
    if (!response.ok) throw new Error('bin');
    const answer = await response.json() as Answered;
    const files = new Map(filesOf(answer).map((file) => [file.path, file]));
    tell({ days: answer.days, ready: true, items: answer.items.map(({ cover, ...one }) => { const file = files.get(cover ?? one.path); return { ...one, ...(file ? { file } : {}) }; }) });
  } catch { failed = true; } finally { reading = false; }
  clearTimeout(later);
  if (again) { again = false; void read(readFor); } else if (failed && listeners.size) later = setTimeout(() => void read(readFor), AGAIN_MS);
}

/** These are put back or deleted: not in it any more. Answers what shows again those that could not be. */
export function leaveBin(ids: readonly string[]): (stay: readonly string[]) => void {
  for (const id of ids) left.add(id);
  tell(whole);
  return (stay) => { if (!stay.length) return; for (const id of stay) left.delete(id); tell(whole); };
}

/** As it was read last. */
export const binNow = (): readonly Gone[] => shown.items;
export function useBinned(): Binned {
  const revision = useSavedRevision();
  const now = React.useSyncExternalStore(subscribe, () => shown, () => NONE);
  React.useEffect(() => { if (readFor !== revision) void read(revision); }, [revision]);
  return now;
}
