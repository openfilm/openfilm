/**
 * Whether what is known of things stands beside them now (Info). Among one's files it belongs there: it is open where the
 * page has the room, until the person folds it away, which is remembered. In a small window, and on the other kinds, it
 * comes when it is asked for (⌘I) and stays until it is put away.
 */
import * as React from 'react';
import { FREE, librarySpot, refOf, TIDY, useLibrarySpot, type LibrarySpot } from '@/lib/library-kinds';
import { useLibraryWall } from '@/lib/library-wall';
import { kept } from '@/lib/sidebar-state';
import { infoCell, useDesk } from './desk';
import { wideCell } from './room';

/** The least width of a page it stands on by itself. */
const ROOM = 1180;
const folded = kept<boolean>('openfilm.library.info-folded', (raw) => raw === '1', (on) => (on ? '1' : ''));
/** On every page of one's files, but where they are put in order, on the free sites, and on the page of one saved to look at: that one says it all itself. */
const among = ({ kind, at }: LibrarySpot): boolean => kind === 'files' && at !== TIDY && at !== FREE && !refOf(at);

export function useInfo(): { belongs: boolean; open: boolean } {
  const { tools } = useDesk();
  const spot = useLibrarySpot();
  const wall = useLibraryWall();
  const asked = infoCell.use();
  const wide = wideCell.use() >= ROOM;
  const away = React.useSyncExternalStore(folded.subscribe, folded.get, () => false);
  const belongs = tools && among(spot) && !wall.away && (!wall.ready || wall.files.length + wall.liked.length > 0);
  return { belongs, open: tools && (asked || (belongs && wide && !away)) };
}
/** Open it, or put it away; `on`: whichever it is now. */
export function turnInfo(on?: boolean): void {
  const itself = among(librarySpot()) && wideCell.get() >= ROOM;
  const open = infoCell.get() || (itself && !folded.get());
  if (open === (on ?? !open)) return;
  if (!itself) { infoCell.set(!open); return; }
  infoCell.set(false);
  folded.set(open);
}
