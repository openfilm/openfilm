/** The person's preference survives changing selections and pages, even when there is no panel to show. */
import * as React from 'react';
import { kept } from '@/lib/sidebar-state';
import { communityPack, isToolKind, SITES, useLibrarySpot } from '@/lib/library-kinds';
import { useLibraryWall } from '@/lib/library-wall';
import { useDesk } from './desk';

const folded = kept('openfilm.library.details.folded', raw => raw === '1', value => value ? '1' : '0');

export function useInfo() {
  const { tools } = useDesk();
  const { kind, at } = useLibrarySpot();
  const wall = useLibraryWall();
  const available = tools && !isToolKind(kind) && (kind !== 'files' || (!wall.away && at !== SITES && communityPack(at) === null));
  const hidden = React.useSyncExternalStore(folded.subscribe, folded.get);
  return { available, open: available && !hidden, toggle: () => folded.set(!hidden) };
}
