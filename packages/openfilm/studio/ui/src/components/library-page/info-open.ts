/**
 * What is known of things stands at the right of every kind of what one makes films with, always: of what is picked, else
 * of the page itself. On a page of tools it is there while something is picked.
 */
import { useLibrarySpot, type LibraryKind } from '@/lib/library-kinds';
import { useAnyPicked } from '@/lib/library-picked';
import { useLibraryWall } from '@/lib/library-wall';
import { useDesk } from './desk';

const TOOLS: ReadonlySet<LibraryKind> = new Set(['skill', 'voice', 'plugin', 'connector']);

export function useInfo(): boolean {
  const { tools } = useDesk();
  const { kind } = useLibrarySpot();
  const wall = useLibraryWall();
  const picked = useAnyPicked();
  return tools && (TOOLS.has(kind) ? picked : kind !== 'files' || !wall.away);
}
