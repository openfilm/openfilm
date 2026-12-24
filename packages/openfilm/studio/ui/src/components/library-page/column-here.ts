/**
 * Whether one's folders stand beside the page now (FolderColumn): in Studio, on any page of one's files, while there is
 * something to put in folders and the library can be reached. While it is first being read their place is kept, so that
 * nothing moves as it is there. In Chat they are tiles over the wall (FolderRow), and so are they once the column is
 * folded. In a small window they give way to what is known of a thing (Info) for as long as that is there.
 */
import * as React from 'react';
import { useBinned } from '@/lib/library-binned';
import { setFolderColumn, useFolderColumn } from '@/lib/library-column';
import { useLibrarySpot } from '@/lib/library-kinds';
import { useLibraryWall } from '@/lib/library-wall';
import { useDesk } from './desk';
import { turnInfo, useInfo } from './info-open';
import { wideCell } from './room';

/** What is known of a thing, with the space round it (info.module.css), and the least that is left for the things. */
const BESIDE = 308;
const LEAST = 440;

export function useColumn(): { belongs: boolean; open: boolean; /** one's folders stand over the wall in its place */ tiles: boolean; /** fold it away, or have it again */ turn: () => void } {
  const { tools } = useDesk();
  const { kind } = useLibrarySpot();
  const wall = useLibraryWall();
  const { items: gone } = useBinned();
  const { open, width } = useFolderColumn();
  const { open: info } = useInfo();
  const tight = wideCell.use() < width + BESIDE + LEAST && info && tools;
  const belongs = tools && kind === 'files' && !wall.away && (!wall.ready || wall.files.length + wall.liked.length + wall.dirs.length + gone.length > 1);
  const shown = belongs && open && !tight;
  const turn = React.useCallback(() => {
    if (!shown && tight) turnInfo(false);
    setFolderColumn({ open: !shown });
  }, [shown, tight]);
  return { belongs, open: shown, tiles: !belongs || !open, turn };
}
