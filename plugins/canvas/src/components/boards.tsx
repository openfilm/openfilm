/**
 * The board's top left: which of the project's canvases is shown (a project has as many as are made). The list adds one (named at once), and each row, on its
 * ···, is opened in a new window (in a browser), renamed, copied or deleted (into the trash, after asking).
 */
import React from 'react';
import { Check, ChevronDown, MoreHorizontal, Plus } from 'lucide-react';
import { useT } from 'openfilm/studio/react';
import { ConfirmDialog, Popover, Tooltip } from 'openfilm/studio/ui';
import { type CanvasBoard } from '../lib/canvas-api';

/** a board's name as shown: its own, or "Canvas n" by its place */
export function boardName(boards: readonly CanvasBoard[], id: string, t: (key: string) => string): string {
  const i = boards.findIndex((b) => b.id === id);
  return boards[i]?.name ?? t('plugin.canvas.canvas.boards.numbered').replace('{n}', String(Math.max(1, i + 1)));
}

/** the next "Canvas n" no board has yet */
export function nextBoardName(boards: readonly CanvasBoard[], t: (key: string) => string): string {
  const names = new Set(boards.map((b) => boardName(boards, b.id, t)));
  let n = boards.length + 1;
  while (names.has(t('plugin.canvas.canvas.boards.numbered').replace('{n}', String(n)))) n += 1;
  return t('plugin.canvas.canvas.boards.numbered').replace('{n}', String(n));
}

/** the top left's two pills: 32 high, 8 round, the bar's color a little see-through, a hairline round them */
const PILL = 'flex h-8 items-center rounded-[8px] border-[0.5px] !border-[var(--cv-bar-line)] bg-[color-mix(in_srgb,var(--cv-bar)_80%,transparent)] backdrop-blur-md';
/* a line of the popup menu (globals.css .of-menu-item) */
const ROW = 'group/row of-menu-item';

export function BoardSwitcher({ boards, current, onPick, onAdd, onRename, onCopy, onRemove, onOpenApart }: {
  boards: readonly CanvasBoard[];
  current: string;
  onPick: (id: string) => void;
  /** a new board, named; it is shown */
  onAdd: () => Promise<string | null>;
  onRename: (id: string, name: string) => void;
  onCopy: (id: string) => void;
  onRemove: (id: string) => void;
  /** in a browser: the board in a tab of its own */
  onOpenApart?: (id: string) => void;
}) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  /* a row's ··· open: which, and how far down the list it is */
  const [more, setMore] = React.useState<string | null>(null);
  const [moreTop, setMoreTop] = React.useState(0);
  const panel = React.useRef<HTMLDivElement>(null);
  const [renaming, setRenaming] = React.useState<string | null>(null);
  /* what is typed as its name; untouched, the name it has (a board just made comes into the list a moment later) */
  const [draft, setDraft] = React.useState<string | null>(null);
  const [removing, setRemoving] = React.useState<string | null>(null);
  /* newest first, as made */
  const listed = [...boards].reverse();
  const rename = (id: string) => { setRenaming(id); setDraft(null); setMore(null); };
  const done = () => {
    if (renaming && draft?.trim() && draft.trim() !== boardName(boards, renaming, t)) onRename(renaming, draft.trim());
    setRenaming(null);
  };
  return (
    <div className="pointer-events-auto absolute left-2 top-2 z-20 flex items-center gap-2">
      <Popover open={open} onOpenChange={(v) => { setOpen(v); if (!v) { setMore(null); done(); } }}
        trigger={(
          <span className={PILL}>
            <button type="button" onClick={() => setOpen((v) => !v)}
              className={`flex h-8 max-w-[220px] items-center gap-1 rounded-[8px] px-2 text-[13px] text-[var(--cv-ink)] transition hover:bg-[var(--cv-float-hover)] ${open ? 'bg-[var(--cv-float-hover)]' : ''}`}>
              <span className="truncate">{boardName(boards, current, t)}</span><ChevronDown size={12} className={`shrink-0 text-[var(--cv-ink-2)] transition ${open ? 'rotate-180' : ''}`} />
            </button>
          </span>
        )}>
        {/* the popup menu (globals.css .of-menu) */}
        <div ref={panel} className="cv-pop of-menu relative w-[220px]">
          <div className="of-menu-header justify-between pr-0.5">
            <span>{t('plugin.canvas.canvas.boards.title')}</span>
            <Tooltip label={t('plugin.canvas.canvas.boards.add')}>
              <button type="button" aria-label={t('plugin.canvas.canvas.boards.add')} onClick={() => { void onAdd().then((id) => { if (id) rename(id); }); }}
                className="flex h-6 w-6 items-center justify-center rounded-[var(--menu-row-radius)] text-[var(--menu-text)] hover:bg-[var(--menu-hover)]"><Plus size={15} /></button>
            </Tooltip>
          </div>
          <div className="max-h-[320px] overflow-y-auto">
            {listed.map((b) => (renaming === b.id ? (
              <input key={b.id} autoFocus value={draft ?? boardName(boards, b.id, t)} onFocus={(event) => event.currentTarget.select()}
                onChange={(event) => setDraft(event.target.value)} onBlur={done}
                onKeyDown={(event) => { event.stopPropagation(); if (event.key === 'Enter') done(); if (event.key === 'Escape') setRenaming(null); }}
                className="h-[var(--menu-row-h)] w-full rounded-[var(--menu-row-radius)] bg-[var(--menu-hover)] px-[var(--menu-row-px)] text-[var(--menu-text)] outline-none ring-1 ring-[var(--cv-edge-lit)]" />
            ) : (
              <div key={b.id} role="button" tabIndex={0} data-active={more === b.id ? '' : undefined} className={`${ROW} cursor-pointer`}
                onClick={() => { onPick(b.id); setOpen(false); }} onDoubleClick={() => rename(b.id)}
                onKeyDown={(event) => { if (event.key === 'Enter') { onPick(b.id); setOpen(false); } }}>
                <span className="min-w-0 flex-1 truncate">{boardName(boards, b.id, t)}</span>
                <button type="button" aria-label={t('plugin.canvas.canvas.boards.more')}
                  onClick={(event) => {
                    event.stopPropagation();
                    const row = event.currentTarget.closest('[role=button]')?.getBoundingClientRect();
                    const box = panel.current?.getBoundingClientRect();
                    if (row && box) setMoreTop(row.bottom - box.top + 2);
                    setMore(more === b.id ? null : b.id);
                  }}
                  className={`h-5 w-5 items-center justify-center rounded text-[var(--menu-muted)] hover:text-[var(--menu-text)] ${more === b.id ? 'flex' : 'hidden group-hover/row:flex'}`}><MoreHorizontal size={14} /></button>
                {b.id === current && more !== b.id ? <Check aria-hidden className="group-hover/row:hidden" /> : null}
              </div>
            )))}
          </div>
          {more ? (
            <div className="cv-pop of-menu absolute left-[148px] z-10 w-[168px]" style={{ top: moreTop }}>
              {onOpenApart ? <button type="button" className={ROW} onClick={() => { setMore(null); onOpenApart(more); }}>{t('plugin.canvas.canvas.boards.openApart')}</button> : null}
              <button type="button" className={ROW} onClick={() => rename(more)}>{t('plugin.canvas.canvas.boards.rename')}</button>
              <button type="button" className={ROW} onClick={() => { setMore(null); setOpen(false); onCopy(more); }}>{t('plugin.canvas.canvas.boards.copy')}</button>
              <button type="button" disabled={boards.length < 2} title={boards.length < 2 ? t('plugin.canvas.canvas.boards.onlyOne') : undefined}
                data-danger="" className={ROW} onClick={() => { setRemoving(more); setMore(null); setOpen(false); }}>{t('plugin.canvas.canvas.boards.remove')}</button>
            </div>
          ) : null}
        </div>
      </Popover>
      <ConfirmDialog open={removing !== null} danger title={t('plugin.canvas.canvas.boards.removeTitle')}
        description={removing ? t('canvas.boards.removeAsk').replace('{name}', boardName(boards, removing, t)) : ''}
        confirmLabel={t('plugin.canvas.canvas.boards.removeYes')}
        onConfirm={() => { if (removing) onRemove(removing); setRemoving(null); }} onCancel={() => setRemoving(null)} />
    </div>
  );
}
