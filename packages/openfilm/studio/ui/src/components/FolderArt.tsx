/**
 * A folder, drawn as one wherever folders are shown (the Library's files, the media pane, the projects, a list's rows):
 * its back with its tab, what it holds (its first pictures, as sheets peeking out), its front over them, frosted so
 * they show through. It fills the box it is put in (position: relative); `mini` for a list's row, where it is an icon.
 *
 * Never a drag's target (pointer-events none), and drawn the same while a drag is over it (`open` only lights its
 * front): an element swapped under the pointer mid-drag makes the browser leave and re-enter the tile on every move, so
 * the highlight flickers and the drop is lost. The look: globals.css .folder-art.
 */
import * as React from 'react';

export function FolderArt({ sheets = [], open = false, mark = null, count = 0, mini = false }: {
  /** what it holds, drawn (its first pictures, two at most) */
  sheets?: readonly React.ReactNode[];
  /** a drag over it: its front lit */
  open?: boolean;
  /** a mark on its front (a folder linked from elsewhere, or out of reach) */
  mark?: React.ReactNode;
  /** how many things it holds, on its front */
  count?: number;
  mini?: boolean;
}) {
  const shown = mini ? [] : sheets.slice(0, 2);
  return (
    <span className="folder-art" data-open={open || undefined} data-mini={mini || undefined} aria-hidden>
      <span className="folder-art-back" />
      {shown.slice().reverse().map((sheet, i) => (
        <span key={i} className="folder-art-sheet" data-under={shown.length === 2 && i === 0 ? '' : undefined}>{sheet}</span>
      ))}
      <span className="folder-art-front">
        {!mini && (mark || count) ? <span className="folder-art-count">{mark}{count ? <span>{count}</span> : null}</span> : null}
      </span>
    </span>
  );
}
