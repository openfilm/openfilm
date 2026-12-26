/**
 * What is thrown away in the Library, as its pages see it: from that moment none of them shows it, before it is in the
 * system's trash (studio/server library-bin.mjs) and for as long as a list read before that is still in use. What could
 * not go is shown again.
 */
import * as React from 'react';
import type { RecycleRefusal } from './recycle';

/** For how long there is a way back from here; after that it is had back from the system's trash (UNDO_MS in library-bin.mjs, a little longer). */
export const UNDO_MS = 9 * 60_000;
/** What is said of it: each by the name it is kept by for the way back, what stayed where it is and why, and `at`: by when that was so (performance.now). */
export interface Thrown { thrown: readonly { id: string; path: string }[]; failed: readonly { path: string; recycle?: Partial<RecycleRefusal> }[]; at: number }
/** `back`: to where they were; it throws when not all of them are. */
export interface Bin { send: (paths: readonly string[]) => Promise<Thrown>; back: (ids: readonly string[]) => Promise<unknown> }

/** Whether a path is one of these, or in a folder that is. */
export function under(paths: Iterable<string>): (path: string) => boolean {
  const all = new Set(paths);
  return (path) => { for (let at = path; all.size && at; at = at.slice(0, Math.max(0, at.lastIndexOf('/')))) if (all.has(at)) return true; return false; };
}

/** What shows one's files and folders, each read for itself (library-wall, library-places). */
type List = 'files' | 'folders';
/** Thrown away together. `since`: when they were gone; none: they are on their way. `waits`: the lists not read since. */
interface Out { paths: readonly string[]; since?: number; waits: Set<List> }
const outs = new Set<Out>();
const listeners = new Set<() => void>();
let isOut: (path: string) => boolean = under([]);
const tell = () => { isOut = under([...outs].flatMap((one) => one.paths)); for (const fn of listeners) fn(); };

/** Whether it was thrown away a moment ago: a new function whenever something is, or is back. */
export const outNow = (): ((path: string) => boolean) => isOut;
export function subscribeOut(fn: () => void): () => void { listeners.add(fn); return () => { listeners.delete(fn); }; }
export const useOut = (): ((path: string) => boolean) => React.useSyncExternalStore(subscribeOut, outNow, outNow);

/** A list was read anew, from this moment on (performance.now): what was in the bin by then is not in it, and something else may be where it was. */
export function readAnew(list: List, began: number): void {
  let shown = false;
  for (const one of outs) if (one.since !== undefined && one.since <= began && one.waits.delete(list) && !one.waits.size) { outs.delete(one); shown = true; }
  if (shown) tell();
}

/** Thrown away together. Answers the way back; `ended` hears of what could not go. */
export function throwOut(paths: readonly string[], { send, back }: Bin, ended: (failed: Thrown['failed']) => void): () => Promise<void> {
  const out: Out = { paths, waits: new Set(['files', 'folders']) };
  outs.add(out);
  tell();
  const went = send(paths).catch((): Thrown => ({ thrown: [], failed: paths.map((path) => ({ path })), at: 0 })).then((answer) => {
    const stays = new Set(answer.failed.map((one) => one.path));
    if (answer.thrown.length) { out.paths = paths.filter((path) => !stays.has(path)); out.since = answer.at; } else outs.delete(out);
    if (stays.size) tell();
    ended(answer.failed);
    return answer.thrown;
  });
  return async () => {
    const thrown = await went;
    if (!thrown.length) throw new Error('nothing went');
    await back(thrown.map((one) => one.id));
    if (outs.delete(out)) tell();
  };
}
