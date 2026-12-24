/**
 * What is to be found on the page as soon as it is there: files just brought in, which are what one wants next, and a
 * file shown in its folder. They come into sight on whichever page shows them, and are picked there.
 */
import * as React from 'react';
import { firstTime } from '@/lib/first-time';
import { studioHost } from '@/lib/host';
import { LIKED } from '@/lib/library-kept';
import { folderPlace, LOOSE, REFS, showLibrarySpot, type LibrarySpot } from '@/lib/library-kinds';
import { setPicked, together } from '@/lib/library-picked';
import { refreshSaved } from '@/lib/saved';
import { sideHistory } from '@/lib/side-history';
import { cell } from './cell';
import { queryCell } from './desk';
import { followVideo } from './follow';
import type { Thing } from './things';

/** A thing to be brought into sight, by its key: taken by the wall that has it. */
export const revealCell = cell<string | null>(null);

interface Due { paths: readonly string[]; came: boolean; since: number }
const dueCell = cell<Due | null>(null);
/** No longer than this: a page come to much later is not to jump, nor something to be picked on it (ms). */
const DUE = 60_000;
/** Of several brought in some may be read before the others: they are picked together, those still to come waited for so long (ms). */
const GATHERS = 2500;
/** Files or folders just brought in, by their places in the library. */
export const arrived = (paths: readonly string[]): void => { if (paths.length) dueCell.set({ paths, came: true, since: Date.now() }); };
/** A file to be shown where it is, on the page one is being taken to. */
export const lookFor = (path: string): void => dueCell.set({ paths: [path], came: false, since: Date.now() });
const spotOf = (path: string): LibrarySpot => ({ kind: 'files', at: path.startsWith(`${LIKED}/`) ? REFS : folderPlace(path.split('/').slice(1, -1).join('/')) || LOOSE });
/** The folder it is in, with it in sight. */
export function showInFolder(path: string): void {
  queryCell.set('');
  showLibrarySpot(spotOf(path));
  lookFor(path);
}
/** The Library's own page over whatever is in front, at the folder these came into, with them in sight. */
export function showOnPage(paths: readonly string[]): void {
  if (!paths[0]) return;
  const spot = spotOf(paths[0]);
  queryCell.set('', 'page');
  showLibrarySpot(spot, 'page');
  sideHistory.open({ page: 'library', place: spot.kind, at: spot.at });
  dueCell.set({ paths, came: true, since: Date.now() }, 'page');
}
/** What is kept of a page in the app's browser comes into the Library past its pages: they hear of it, and show it. */
export function useKeptOfPages(): void {
  React.useEffect(() => {
    const told = studioHost?.library;
    if (!told) return undefined;
    const stops = [told.onChanged(() => { refreshSaved(); firstTime.did('put'); }), told.onShow(showOnPage), told.onFollow?.((address) => followVideo(address))];
    return () => { for (const stop of stops) stop?.(); };
  }, []);
}
/** Those still to be found, for a page that may be hiding them. */
export const useDue = (): readonly string[] => dueCell.use()?.paths ?? NONE;
const NONE: readonly string[] = [];

/** For the page in front, with what it shows, in `body`. */
export function useArrivals(order: readonly Thing[], body: React.RefObject<HTMLElement | null>): void {
  const due = dueCell.use();
  const [waited, gathered] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => {
    if (!due) return undefined;
    const since = Date.now() - due.since;
    if (since > DUE) { dueCell.set(null); return undefined; }
    const at = (one: Thing) => (one.kind === 'file' || one.kind === 'liked' ? one.file.path : '');
    const here = order.filter((one) => due.paths.includes(at(one)));
    /* of a folder brought in, its first file */
    const first = here[0] ?? order.find((one) => due.paths.some((path) => at(one).startsWith(`${path}/`)));
    if (!first) return undefined;
    if (here.length && here.length < due.paths.length && since < GATHERS) {
      const timer = setTimeout(gathered, GATHERS - since);
      return () => clearTimeout(timer);
    }
    dueCell.set(null);
    /* what was saved to look at is put nowhere, so it is not picked */
    const files = here.filter((one) => one.kind === 'file');
    if (files.length) setPicked({ list: together(files), anchor: files[0]!.key });
    revealCell.set(first.key);
    /* a page without a wall has it drawn already */
    setTimeout(() => {
      if (revealCell.get() !== first.key) return;
      revealCell.set(null);
      body.current?.querySelector(`[data-thing="${CSS.escape(first.key)}"]`)?.scrollIntoView({ block: 'nearest' });
    }, 300);
    return undefined;
  }, [due, order, body, waited]);
}
