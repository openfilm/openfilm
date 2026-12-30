import { isToolKind, useLibrarySpot } from '@/lib/library-kinds';
import { useLibraryWall } from '@/lib/library-wall';
import { useDesk } from './desk';
import { isMaterialKind } from './part-marks';
import { wideCell } from './room';

/** From this width on the page has its three columns; the window is never so narrow, only a page in a part of it is. */
const THREE = 700;
/**
 * What stands beside the things of a page: one's folders beside one's files, one's subjects by name beside the subjects,
 * the parts of a material beside it (Column). Where there is no room for that, folders stand over the files as tiles,
 * and the parts over the things as buttons (Frame).
 */
export function useColumn() {
  const { tools } = useDesk();
  const { kind } = useLibrarySpot();
  const wall = useLibraryWall();
  const room = wideCell.use();
  const of: 'files' | 'role' | 'brand' | 'material' | 'tool' | null = kind === 'files' ? (wall.away ? null : 'files') : kind === 'role' || kind === 'brand' ? kind : isMaterialKind(kind) ? 'material' : isToolKind(kind) ? 'tool' : null;
  const belongs = Boolean(tools && of);
  const open = belongs && room >= THREE;
  return { belongs, open, of, tool: isToolKind(kind) ? kind : null };
}
