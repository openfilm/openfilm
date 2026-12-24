/**
 * What is to be found on the page as soon as it is there: files just brought in, which are what one wants next, and a
 * file shown in its folder. They come into sight on whichever page shows them, and are picked there; in Chat what was
 * brought in is one more ticked, beside all that was ticked before, and one only looked for is not ticked at all.
 */
import * as React from 'react';
import { inChat } from '@/lib/app-mode';
import { LIKED } from '@/lib/library-kept';
import { folderPlace, LOOSE, REFS, showLibrarySpot } from '@/lib/library-kinds';
import { pickedNow, setPicked, together } from '@/lib/library-picked';
import { cell } from './cell';
import { queryCell } from './desk';
import type { Thing } from './things';

/** A thing to be brought into sight, by its key: taken by the wall that has it. */
export const revealCell = cell<string | null>(null);

interface Due { paths: readonly string[]; came: boolean; since: number }
const dueCell = cell<Due | null>(null);
/** No longer than this: a page come to much later is not to jump, nor something to be picked on it (ms). */
const DUE = 60_000;
/** Files or folders just brought in, by their places in the library. */
export const arrived = (paths: readonly string[]): void => { if (paths.length) dueCell.set({ paths, came: true, since: Date.now() }); };
/** A file to be shown where it is, on the page one is being taken to. */
export const lookFor = (path: string): void => dueCell.set({ paths: [path], came: false, since: Date.now() });
/** The folder it is in, with it in sight. */
export function showInFolder(path: string): void {
  const folder = path.split('/').slice(1, -1).join('/');
  queryCell.set('');
  showLibrarySpot({ kind: 'files', at: path.startsWith(`${LIKED}/`) ? REFS : folderPlace(folder) || LOOSE });
  lookFor(path);
}
/** Those still to be found, for a page that may be hiding them. */
export const useDue = (): readonly string[] => dueCell.use()?.paths ?? NONE;
const NONE: readonly string[] = [];

/** For the page in front, with what it shows. */
export function useArrivals(order: readonly Thing[]): void {
  const due = dueCell.use();
  React.useEffect(() => {
    if (!due) return;
    if (Date.now() - due.since > DUE) { dueCell.set(null); return; }
    const at = (one: Thing) => (one.kind === 'file' || one.kind === 'liked' ? one.file.path : '');
    const here = order.filter((one) => due.paths.includes(at(one)));
    /* of a folder brought in, its first file */
    const first = here[0] ?? order.find((one) => due.paths.some((path) => at(one).startsWith(`${path}/`)));
    if (!first) return;
    dueCell.set(null);
    /* what was saved to look at is put nowhere, so it is not picked */
    const files = here.filter((one) => one.kind === 'file');
    const chat = inChat();
    if (files.length && (due.came || !chat)) setPicked({ list: together(chat ? [...pickedNow<Thing>().list, ...files] : files), anchor: files[0]!.key });
    revealCell.set(first.key);
    /* a page without a wall has it drawn already */
    setTimeout(() => {
      if (revealCell.get() !== first.key) return;
      revealCell.set(null);
      document.querySelector(`[data-library-body] [data-thing="${CSS.escape(first.key)}"]`)?.scrollIntoView({ block: 'nearest' });
    }, 300);
  }, [due, order]);
}
