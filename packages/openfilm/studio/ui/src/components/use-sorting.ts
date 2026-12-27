/**
 * The rows of a list dragged into the order the person wants, by the row itself: a line shows where it would land, the
 * nearest place between two rows wherever over the list the pointer is. A row stays in its own list.
 */
import * as React from 'react';
import { moveInList } from '@/lib/sidebar-state';

const TYPE = 'application/x-openfilm-sorting';
type Row<L extends string> = { list: L; id: string };
type Place<L extends string> = Row<L> & { edge: 'before' | 'after' };

export function useSorting<L extends string>(onSorted: (list: L, ids: readonly string[]) => void) {
  /* what is dragged, known at once; `drag` draws it a frame later, once the browser has its picture of the row */
  const held = React.useRef<Row<L> | null>(null);
  const [drag, setDrag] = React.useState<Row<L> | null>(null);
  const [drop, setDrop] = React.useState<Place<L> | null>(null);
  const aim = (next: Place<L> | null) => setDrop(now => (now?.list === next?.list && now?.id === next?.id && now?.edge === next?.edge ? now : next));
  const end = () => { held.current = null; setDrag(null); setDrop(null); };

  /** What takes hold of a row. */
  const grip = (list: L, id: string) => ({
    draggable: true,
    onDragStart(event: React.DragEvent<HTMLElement>) {
      event.dataTransfer.setData(TYPE, id);
      event.dataTransfer.effectAllowed = 'move';
      const next = held.current = { list, id };
      requestAnimationFrame(() => { if (held.current === next) setDrag(next); });
    },
    onDragEnd: end,
  });
  /** The row itself, and whether it is the one dragged. */
  const row = (list: L, id: string) => ({ 'data-sort-row': id, 'data-dragging': (drag?.list === list && drag.id === id) || undefined });
  /** The edge of a row something would land at. */
  const edge = (list: L, id: string) => (drop?.list === list && drop.id === id ? drop.edge : undefined);
  /** The list, its rows its own children; `ids` as they stand. */
  const area = (list: L, ids: readonly string[]) => {
    const under = (event: React.DragEvent<HTMLElement>): Place<L> | null => {
      if (held.current?.list !== list) return null;
      const rows = [...event.currentTarget.children].filter((one): one is HTMLElement => one instanceof HTMLElement && one.dataset.sortRow !== undefined);
      const before = rows.find(one => { const box = one.getBoundingClientRect(); return event.clientY < box.top + box.height / 2; });
      const at = before ?? rows.at(-1);
      return at ? { list, id: at.dataset.sortRow!, edge: before ? 'before' : 'after' } : null;
    };
    return {
      onDragOver(event: React.DragEvent<HTMLElement>) {
        const place = under(event);
        if (!place) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        const next = moveInList(ids, held.current!.id, place.id, place.edge);
        aim(next.some((id, i) => id !== ids[i]) ? place : null);
      },
      onDrop(event: React.DragEvent<HTMLElement>) {
        const place = under(event);
        if (!place) return;
        event.preventDefault();
        const { id } = held.current!;
        end();
        const next = moveInList(ids, id, place.id, place.edge);
        if (next.some((one, i) => one !== ids[i])) onSorted(list, next);
      },
    };
  };
  /** Around them all: over no place of theirs, no line. */
  const around = {
    onDragOver(event: React.DragEvent<HTMLElement>) { if (!event.isDefaultPrevented()) aim(null); },
    onDragLeave(event: React.DragEvent<HTMLElement>) { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) aim(null); },
  };
  return { grip, row, edge, area, around };
}
