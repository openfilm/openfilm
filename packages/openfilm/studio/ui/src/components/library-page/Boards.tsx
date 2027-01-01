/**
 * 情绪板: pictures laid out side by side, to find what a film is to feel like. All of them, each by the pictures on it
 * with its name under it, and the one that is opened (Board), with the folders and what is known of its pictures staying
 * where they are.
 */
import * as React from 'react';
import { ChevronDown, ChevronLeft, Copy, FolderOpen, ImageDown, Pencil, Plus, Trash2, Upload } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { boardActions, refreshBoards, useBoard, useBoards, type Board, type BoardTold } from '@/lib/library-boards';
import { BOARDS, showLibrarySpot } from '@/lib/library-kinds';
import { useLibraryPlace } from '@/lib/library-place';
import type { Asked } from '@/lib/library-search';
import { sayError } from '@/lib/library-undo';
import { useWholeWall } from '@/lib/library-wall';
import { useMediaImage } from '@/lib/media-queue';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';
import { Tooltip } from '../Tooltip';
import { ColumnMark } from './asset-marks';
import { boardSources, useLanding } from './adds';
import { Sheet } from './Board';
import { exportBoard, type BoardFile } from './board-export';
import { BoardPick } from './BoardPick';
import { boardPicture } from './board-picture';
import { addToOpenBoard, boardFromRoot, dropBoard, freeName, freshCell, newBoard, openBoard, pickingCell } from './board-put';
import { useSpaceText } from '@/i18n/library-files';
import { useBoardText } from '@/i18n/library-boards';
import css from './boards.module.css';
import { Blank, Frame, Named } from './Frame';
import { NameBox } from './naming';
import page from './page.module.css';
import { SmallHead } from './SmallHead';
import { fillIn } from './words';

const NONE: readonly [] = [];

export function BoardsPage({ at, asked }: { at: string; asked: Asked }) {
  /* a file moved, thrown away or brought back is followed at once */
  const { byPath } = useWholeWall();
  const known = React.useRef(byPath);
  React.useEffect(() => { if (known.current !== byPath) refreshBoards(); known.current = byPath; }, [byPath]);
  return at ? <Opened key={at} id={at} /> : <All typed={asked.words.join(' ')} />;
}

/** What can be done with a board, wherever it is listed; `onName`: how it is named there, else it is opened with its name to be written over. */
export function boardMenu(board: BoardTold, t: (key: string) => string, words: ReturnType<typeof useBoardText>, onName = () => { freshCell.set(board.id); openBoard(board.id); }): ContextMenuEntry[] {
  return [
    { id: 'open', icon: <FolderOpen size={14} />, label: words('open'), onSelect: () => openBoard(board.id) },
    { id: 'name', icon: <Pencil size={14} />, label: words('rename'), onSelect: onName },
    { id: 'twice', icon: <Copy size={14} />, label: words('twice'), onSelect: () => void boardActions.copy(board.id, freeName(fillIn(words('copyOf'), { name: board.name }))).catch(() => sayError(t('libraryPage.failed'))) },
    { id: 'line', separator: true },
    { id: 'gone', icon: <Trash2 size={14} />, label: words('remove'), danger: true, onSelect: () => void dropBoard(board) },
  ];
}

/* ── all of them ── */

function All({ typed }: { typed: string }) {
  const t = useT();
  const words = useBoardText();
  const boards = useBoards();
  const [menu, setMenu] = React.useState<{ x: number; y: number; board: BoardTold } | null>(null);
  const [naming, setNaming] = React.useState<string | null>(null);
  const sought = typed.trim().toLocaleLowerCase();
  const shown = (boards ?? []).filter((one) => !sought || `${one.name}\n${one.words}`.toLocaleLowerCase().includes(sought));
  const items = (board: BoardTold) => boardMenu(board, t, words, () => setNaming(board.id));
  return (
    <Frame at={BOARDS} title={words('boards')} order={NONE}>
      {!boards ? null : sought && !shown.length ? <Blank title={words('none')} /> : (
        <div className={css.boards} data-boards="">
          {sought ? null : (
            <div className={css.board}>
              <button type="button" className={`${css.cover} ${css.fresh}`} data-board-new="" aria-label={words('fresh')} onClick={() => void newBoard()}><Plus size={22} strokeWidth={1.4} aria-hidden /></button>
              <span className={css.name}>{words('fresh')}</span>
            </div>
          )}
          {shown.map((board) => (
            <div key={board.id} className={css.board} data-board-card={board.id} data-asked={menu?.board.id === board.id || undefined}
              onContextMenu={(event) => { if ((event.target as Element).closest('input')) return; event.preventDefault(); event.stopPropagation(); setMenu({ x: event.clientX, y: event.clientY, board }); }}>
              <button type="button" className={css.cover} data-n={board.covers.length} aria-label={board.name} onClick={() => openBoard(board.id)}>
                {board.covers.map((one, i) => <BoardCover key={`${i}:${one.path}`} of={one} width={i ? 260 : 560} />)}
                {board.covers.length ? null : <ColumnMark name="board" size={26} />}
              </button>
              {naming === board.id
                ? <NameBox className={css.naming} value={board.name} onCancel={() => setNaming(null)} onDone={(name) => { setNaming(null); void boardActions.about(board.id, { name }).catch(() => sayError(t('libraryPage.failed'))); }} />
                : <span className={css.name} title={board.name} onDoubleClick={() => setNaming(board.id)}>{board.name}</span>}
            </div>
          ))}
        </div>
      )}
      {menu ? <ContextMenu x={menu.x} y={menu.y} items={items(menu.board)} onClose={() => setMenu(null)} /> : null}
    </Frame>
  );
}

export function BoardCover({ of: { path, crop, flip, grey }, width }: { of: BoardTold['covers'][number]; width: number }) {
  const file = useWholeWall().byPath.get(path);
  const shown = useMediaImage(file && !file.link?.missing ? boardPicture(file, width / (crop?.w ?? 1)) : undefined, true, 'visible');
  const cut = crop ? { objectViewBox: `inset(${crop.y * 100}% ${(1 - crop.x - crop.w) * 100}% ${(1 - crop.y - crop.h) * 100}% ${crop.x * 100}%)` } : {};
  return <span>{shown ? <img src={shown} alt="" draggable={false} decoding="async" style={{ ...cut, ...(flip ? { transform: 'scaleX(-1)' } : {}), ...(grey ? { filter: 'grayscale(1)' } : {}) } as React.CSSProperties} /> : null}</span>;
}

/* ── one of them ── */

function Opened({ id }: { id: string }) {
  const t = useT();
  const words = useBoardText();
  const place = useLibraryPlace();
  const { board, failed, gone } = useBoard(id);
  const sources = boardSources(id, useLanding(), useLanguage());
  const picking = pickingCell.use() === id;
  const setPicking = (on: boolean) => pickingCell.set(on ? id : '');
  React.useEffect(() => () => pickingCell.set(''), [id]);
  const fresh = freshCell.use() === id;
  const head = React.useRef<HTMLElement>(null);
  /* just made: its name is there to be written over */
  React.useEffect(() => {
    if (!fresh || !board) return;
    freshCell.set('');
    const field = head.current?.querySelector<HTMLInputElement>('[data-library-name]');
    field?.focus();
    field?.select();
  }, [fresh, board]);
  const files = useSpaceText();
  const root = boardFromRoot.use() === id && place === 'page';
  const back = { label: root ? files('all') : words('boards'), onBack: () => showLibrarySpot({ kind: 'files', at: root ? '' : BOARDS }) };
  if (gone) return <Frame at={`${BOARDS}:${id}`} title={words('boards')} back={back} order={NONE}><Blank title={words('missing')} /></Frame>;
  const name = board ? <Named name={board.name} onName={(next) => void boardActions.about(id, { name: next }).catch(() => sayError(t('libraryPage.failed')))} /> : null;
  const tools = board ? <>{failed ? <small className={css.unsaved} role="status">{words('notSaved')}</small> : null}<AddMedia items={sources.items} /><Export board={board} /></> : null;
  return <>
    {place === 'film' ? <SmallHead title={name} back={back} tools={tools} /> : (
      <header ref={head} className={page.head}>
        <div className={page.title}>
          <Tooltip label={back.label} side="bottom"><button type="button" className={page.back} data-library-back="" data-listed="" aria-label={back.label} onClick={back.onBack}><ChevronLeft size={18} strokeWidth={1.7} aria-hidden /></button></Tooltip>
          <div className={page.titleText}><div><h1>{name}</h1></div></div>
        </div>
        <div className={page.line}><div className={page.tools}>{tools}</div></div>
      </header>
    )}
    {board ? <Sheet board={board} onPick={sources.pick} onImport={sources.fromDevice} /> : <div className={css.waits} />}
    {picking ? <BoardPick onClose={() => setPicking(false)} onPick={(files) => { setPicking(false); void addToOpenBoard(id, files); }} /> : null}
  </>;
}

function AddMedia({ items }: { items: ContextMenuEntry[] }) {
  const words = useBoardText();
  const trigger = React.useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  return <>
    <button ref={trigger} type="button" className={css.addMedia} aria-label={words('addMedia')} aria-haspopup="menu" aria-expanded={Boolean(menu)} data-board-add=""
      onClick={(event) => { const { right, bottom } = event.currentTarget.getBoundingClientRect(); setMenu(menu ? null : { x: right, y: bottom + 6 }); }}>
      <Plus size={14} strokeWidth={1.8} aria-hidden /><span>{words('addMedia')}</span><ChevronDown size={12} strokeWidth={1.8} aria-hidden />
    </button>
    {menu && <ContextMenu x={menu.x} y={menu.y} align="end" trigger={trigger} items={items} onClose={(escape) => { setMenu(null); if (escape) trigger.current?.focus(); }} />}
  </>;
}

/** All of it as one picture, or as a page. */
function Export({ board }: { board: Board }) {
  const words = useBoardText();
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const { byPath } = useWholeWall();
  const out = async (kind: BoardFile) => {
    setBusy(true);
    try { await exportBoard(board, kind, byPath); } catch { sayError(words('exportFailed')); } finally { setBusy(false); }
  };
  const kinds: readonly BoardFile[] = ['png', 'pdf'];
  return <>
    <button type="button" className={css.export} disabled={busy || !board.things.length} aria-busy={busy || undefined} aria-haspopup="menu" aria-expanded={Boolean(menu)} data-board-export=""
      onClick={(event) => { const { left, bottom } = event.currentTarget.getBoundingClientRect(); setMenu({ x: left, y: bottom + 6 }); }}><Upload size={14} strokeWidth={1.7} aria-hidden />{words(busy ? 'exporting' : 'export')}</button>
    {menu ? <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={kinds.map((kind) => ({ id: kind, icon: <ImageDown size={14} />, label: fillIn(words('exportAs'), { kind: kind.toUpperCase() }), onSelect: () => void out(kind) }))} /> : null}
  </>;
}
