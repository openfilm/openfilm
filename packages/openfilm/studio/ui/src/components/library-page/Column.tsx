/**
 * The column beside the things of a page, the same on every page of the Library: rows in groups, each group under its
 * word, which folds it, with a ＋ while it is pointed at; what is always in sight at the foot. What stands in it is each
 * page's own: one's folders (FolderColumn), one's subjects by name (SubjectColumn), the parts a material is looked for by
 * (MaterialColumn).
 *
 * The arrows go through it once the keyboard is in it (Tab): up and down to the next, right and left to unfold and fold.
 * Pressed by hand, it does not keep the keyboard: that is the things'.
 */
import * as React from 'react';
import { MoreHorizontal, Plus } from 'lucide-react';
import { useT } from '@/i18n';
import { clampColumn, COLUMN_WIDTH, foldPart, setFolderColumn, useFolderColumn } from '@/lib/library-column';
import css from './column.module.css';
import { NameField, useNaming } from './naming';
import { wideCell } from './room';

export interface Does { name: string; run: () => void }
/** The column itself, as wide as one made it; `go`: to the place of a row, by the arrows. */
export function Column({ of, label, box, go, children, foot, more, ...rest }: {
  /** the kind it is of; none: one's files */
  of?: string; label: string; box: React.RefObject<HTMLDivElement | null>; go: (at: string) => void; foot?: React.ReactNode;
  /** a menu opened from it */
  more?: React.ReactNode;
} & Pick<React.HTMLAttributes<HTMLDivElement>, 'children' | 'onDragOver' | 'onDragLeave' | 'onDrop'>) {
  const { width: asked } = useFolderColumn();
  /* as wide as one made it, but for a narrow window, where a quarter of it is enough */
  const width = Math.min(asked, Math.max(COLUMN_WIDTH.min, Math.round(wideCell.use() / 4)));
  React.useLayoutEffect(() => {
    const page = box.current?.parentElement;
    if (!page) return;
    page.style.setProperty('--folders-w', `${width}px`);
    return () => { page.style.removeProperty('--folders-w'); };
  }, [width, box]);
  return (
    <div ref={box} className={css.column} data-library-column={of ?? ''} onKeyDown={(event) => { if (!(event.target as Element).closest('dialog, input')) walk(event, box.current!, go); }} {...rest}>
      <nav className={css.all} role="tree" aria-label={label} data-library-places="">
        {children ? <div className={css.scroll}>{children}</div> : null}
        {foot ? <div role="group" className={css.foot} data-library-foot="">{foot}</div> : null}
      </nav>
      <Edge width={width} label={label} />
      {more}
    </div>
  );
}

/** A part under its word, which folds it; `adds`: what makes one of them, and `none`: what is said while there are none; `looks`: a way to see or find them all. */
export function ColumnPart({ id, name, children, adds, none, looks, top }: { id: string; name: string; children?: React.ReactNode; adds?: Does | undefined; none?: string | undefined; looks?: (Does & { mark: React.ReactNode }) | undefined; /** where a folder is let go of to stand among the first */ top?: boolean }) {
  const { shut } = useFolderColumn();
  const open = !shut.includes(id);
  return (
    <div role="group" aria-label={name} className={css.part} data-library-part={id} data-none={none ? '' : undefined}>
      <div className={css.word} {...(top ? { 'data-folders-top': '' } : {})}>
        <button type="button" tabIndex={-1} aria-expanded={open} onClick={() => foldPart(id, open)}>{name}</button>
        {looks ? <Mark name={looks.name} run={looks.run}>{looks.mark}</Mark> : null}
        {adds ? <Mark {...adds} always={Boolean(none)}><Plus size={14} strokeWidth={1.7} aria-hidden /></Mark> : null}
      </div>
      {!open ? null : none ? <p className={css.none} data-library-none="">{none}</p> : children}
    </div>
  );
}

/** At the end of a part's word: there with the pointer, or `always`. */
export const Mark = ({ name, run, always, children }: Does & { always?: boolean; children: React.ReactNode }) => (
  <button type="button" tabIndex={-1} className={css.add} data-always={always || undefined} aria-label={name} title={name} onClick={run}>{children}</button>
);

export interface RowProps {
  at: string;
  name: string;
  mark: React.ReactNode;
  /** how many files it has, with those in the folders in it; `says`: how many are said, those one sees in it */
  count?: number | undefined;
  says?: number | undefined;
  /** why they are not there */
  tail?: string | undefined;
  title?: string | undefined;
  lit: boolean;
  stop: boolean;
  asked: boolean;
  deep?: number;
  path?: string;
  own?: boolean;
  away?: boolean;
  /** one with folders in it: whether they are shown */
  open?: boolean;
  onTurn?: () => void;
  onGo: () => void;
  /** what can be done with it; `row`: itself, where its name is written over */
  onAsk?: (event: { clientX: number; clientY: number }, row: Element) => void;
  onDragStart?: (event: React.DragEvent<HTMLElement>) => void;
}
export function Row({ at, name, mark, count, says = count, tail, title, lit, stop, asked, deep = 0, path, own, away, open, onTurn, onGo, onAsk, onDragStart }: RowProps) {
  const t = useT();
  const box = React.useRef<HTMLDivElement>(null);
  const { naming, name: reads } = useNaming(box, name);
  return (
    <div ref={box} role="treeitem" className={css.row} tabIndex={stop ? 0 : -1} title={title ?? name}
      aria-selected={lit} aria-level={deep + 1} aria-expanded={onTurn ? open : undefined}
      data-place={at} data-path={path} data-name={name} data-n={count} data-own={own ? '' : undefined} data-away={away ? '' : undefined} data-open={open ? '' : undefined} data-asked={asked || undefined}
      draggable={Boolean(onDragStart) && !naming} onDragStart={onDragStart}
      onClick={(event) => { onGo(); if (event.detail) event.currentTarget.blur(); }}
      onContextMenu={(event) => { if (!onAsk) return; event.preventDefault(); onAsk(event, event.currentTarget); }}>
      {onTurn ? <button type="button" tabIndex={-1} className={css.turn} data-turn="" aria-label={t(open ? 'libraryKinds.fold' : 'libraryKinds.unfold').replace('{name}', name)} onClick={(event) => { event.stopPropagation(); onTurn(); }}><svg width="8" height="8" viewBox="0 0 8 8" fill="currentColor" aria-hidden><path d="M2.3 1.2c0-.5.5-.8.9-.5l3 2.7a.8.8 0 0 1 0 1.2l-3 2.7c-.4.3-.9 0-.9-.5Z" /></svg></button> : null}
      <span className={css.mark}>{mark}</span>
      {naming ? <NameField naming={naming} wide className={css.naming} /> : <span className={css.name}>{reads}</span>}
      {naming ? null : tail ? <small className={css.tail}>{tail}</small> : says ? <small>{says.toLocaleString()}</small> : null}
      {onAsk && !naming ? <span className={css.act}><button type="button" tabIndex={-1} aria-label={`${t('libraryKinds.more')} ${name}`} title={t('libraryKinds.more')} aria-haspopup="menu" onClick={(event) => { event.stopPropagation(); const { left, bottom } = event.currentTarget.getBoundingClientRect(); onAsk({ clientX: left, clientY: bottom + 4 }, box.current!); }}><MoreHorizontal size={14} strokeWidth={1.9} aria-hidden /></button></span> : null}
    </div>
  );
}

const seen = (el: HTMLElement) => el.offsetHeight > 0;
/** The arrows through the rows in sight; `go`: to the place of one. */
function walk(event: React.KeyboardEvent, rows: HTMLElement, go: (at: string) => void): void {
  if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
  const row = (event.target as HTMLElement).closest<HTMLElement>('[data-place]');
  if (!row || row !== event.target) return;
  const all = [...rows.querySelectorAll<HTMLElement>('[data-place]')].filter(seen);
  const at = all.indexOf(row);
  const level = Number(row.ariaLevel);
  const step = (next: HTMLElement | undefined) => { if (!next) return; next.focus({ preventScroll: true }); next.scrollIntoView({ block: 'nearest' }); go(next.dataset.place!); };
  const open = row.dataset.open !== undefined;
  const turn = () => row.querySelector<HTMLElement>('[data-turn]')?.click();
  if (event.key === 'ArrowDown') step(all[at + 1]);
  else if (event.key === 'ArrowUp') step(all[at - 1]);
  else if (event.key === 'ArrowRight') { if (row.ariaExpanded === 'false') turn(); else if (open) step(all[at + 1]); }
  else if (event.key === 'ArrowLeft') { if (open) turn(); else step(all.slice(0, at).reverse().find((one) => Number(one.ariaLevel) < level)); }
  else if (event.key === 'Enter' || event.key === ' ') row.click();
  else return;
  event.preventDefault();
  event.stopPropagation();
}

/** Its right edge: dragged, or with the arrows, it is wider or narrower; pressed twice, as it came. */
function Edge({ width, label }: { width: number; label: string }) {
  const t = useT();
  const drag = React.useRef<{ x: number; width: number } | null>(null);
  const end = (at: number) => { drag.current = null; document.body.style.cursor = ''; document.body.style.userSelect = ''; setFolderColumn({ width: clampColumn(at) }); };
  return <div role="separator" aria-orientation="vertical" aria-label={t('layout.resizeBlock').replace('{name}', label)} aria-valuemin={COLUMN_WIDTH.min} aria-valuemax={COLUMN_WIDTH.max} aria-valuenow={width} tabIndex={0} className={css.edge} data-library-column-edge=""
    onPointerDown={(event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { x: event.clientX, width };
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
    }}
    onPointerMove={(event) => { if (drag.current) setFolderColumn({ width: clampColumn(drag.current.width + event.clientX - drag.current.x) }, false); }}
    onPointerUp={(event) => { if (drag.current) end(drag.current.width + event.clientX - drag.current.x); }}
    onPointerCancel={() => { if (drag.current) end(drag.current.width); }}
    onDoubleClick={() => setFolderColumn({ width: COLUMN_WIDTH.first })}
    onKeyDown={(event) => { if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return; event.preventDefault(); event.stopPropagation(); setFolderColumn({ width: clampColumn(width + (event.key === 'ArrowRight' ? 12 : -12)) }); }} />;
}
