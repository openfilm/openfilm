/** What is held over the places of one's files: the folder column's rows, and beside a film the line that names them. */
import * as React from 'react';
import { useT } from '@/i18n';
import { folderOf } from '@/lib/library-kinds';
import { unfoldFolder } from '@/lib/library-column';
import { sayError } from '@/lib/library-undo';
import { dropOver, heldFolderCell, type Side } from './column-drops';
import { heldCell } from './drag';
import type { Folders } from './folders';

/** How long something is held over a folder before it unfolds (ms). */
const HOLD = 350;

/** The one it would go into is lit, and one with others in it unfolds. */
export function useDrops(rows: React.RefObject<HTMLElement | null>, folders: Folders, onOver: () => void) {
  const t = useT();
  const over = React.useRef<HTMLElement | null>(null);
  const held = React.useRef<HTMLElement | null>(null);
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const light = (row: HTMLElement | null, side: Side = 'into') => { if (over.current !== row) over.current?.removeAttribute('data-drop'); row?.setAttribute('data-drop', side); over.current = row; };
  const hold = (row: HTMLElement | null) => {
    if (row === held.current) return;
    clearTimeout(timer.current);
    held.current = row;
    const dir = row && row.ariaExpanded === 'false' ? folderOf(row.dataset.place!) : null;
    if (dir) timer.current = setTimeout(() => unfoldFolder(dir, true), HOLD);
  };
  const done = () => { light(null); hold(null); };
  React.useEffect(() => { window.addEventListener('dragend', done, true); return () => { window.removeEventListener('dragend', done, true); clearTimeout(timer.current); }; }, []);
  return {
    onDragOver: (event: React.DragEvent<HTMLElement>) => {
      const row = (event.target as Element).closest<HTMLElement>('[data-place], [data-library-board-tile]');
      hold(row);
      const found = dropOver(event, { folders, t });
      light(found?.row ?? null, found?.drop.side);
      /* beside the rows, files of the computer are the page's to take */
      if (!row && !found && !heldCell.get() && !heldFolderCell.get()) return;
      onOver();
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = !found ? 'none' : found.drop.move ? 'move' : 'copy';
    },
    onDragLeave: (event: React.DragEvent<HTMLElement>) => { if (!(over.current ?? rows.current)?.contains(event.relatedTarget as Node | null)) done(); },
    onDrop: (event: React.DragEvent<HTMLElement>) => {
      const found = dropOver(event, { folders, t });
      done();
      if (!found) return;
      event.preventDefault();
      event.stopPropagation();
      /* let go of by hand here: the window's own end of the drag is not heard of */
      heldCell.set(null);
      heldFolderCell.set(null);
      void Promise.resolve(found.drop.run()).catch(() => sayError(t('libraryPage.failed')));
    },
  };
}
