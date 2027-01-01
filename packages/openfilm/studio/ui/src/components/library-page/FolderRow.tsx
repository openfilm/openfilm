/**
 * The folders in the one in front, over its own files: each a card with its folder icon, its name and how much
 * there is under it, under a heading that folds them away. The root lists the same top-level folders as the column.
 *
 * What is dragged onto one moves into it; files of the computer are brought into it (LibraryPage). One that can not be
 * reached says so, and takes nothing. When there are more than two lines of them, the rest wait behind the last.
 */
import * as React from 'react';
import { Check, ChevronUp, Ellipsis, HardDrive } from 'lucide-react';
import { useT } from '@/i18n';
import { useBoardText } from '@/i18n/library-boards';
import type { BoardTold } from '@/lib/library-boards';
import { folderPlace } from '@/lib/library-kinds';
import { useLibraryPlace } from '@/lib/library-place';
import { useLibraryPlaces, type FolderColor } from '@/lib/library-places';
import type { OwnFile } from '@/lib/library-wall';
import { isMediaFileDrop, isWebDrop } from '@/lib/media-drop';
import { ContextMenu } from '../ContextMenu';
import { ColumnMark } from './asset-marks';
import { BoardCover, boardMenu } from './Boards';
import boardCss from './boards.module.css';
import { openBoard } from './board-put';
import { useDrops } from './use-drops';
import { cell } from './cell';
import { useDesk } from './desk';
import { heldCell } from './drag';
import { folderEntries, FolderMark } from './folder-menu';
import css from './folders.module.css';
import { awayWord, tilesIn, useFolders, type FolderTile } from './folders';
import { NameField, useNaming } from './naming';
import { moveFiles, parentOf } from './own-files';
import { columnsOf, roomCell } from './room';
import { useSpaceText } from '@/i18n/library-files';
import { setFileView, useFileView } from './view';
import { fillIn } from './words';

/** All of them are shown; none is, but the line over them: for as long as the window is open. */
const wholeCell = cell(false);
const foldedCell = cell(false);
/** How many lines of them there are before the rest wait. */
const LINES = 2;

/** `dir`: the folder one is in ('' none). */
export function FolderRow({ dir, boards }: { dir: string; boards: readonly BoardTold[] }) {
  const t = useT();
  const words = useSpaceText();
  const desk = useDesk();
  const folders = useFolders();
  const boardWords = useBoardText();
  const grid = React.useRef<HTMLDivElement>(null);
  const drops = useDrops(grid, folders, () => {});
  const { colors } = useLibraryPlaces();
  const { deep } = useFileView();
  const all = React.useMemo(() => tilesIn(dir, folders), [dir, folders]);
  const whole = wholeCell.use();
  const folded = foldedCell.use();
  const most = columnsOf('folders', roomCell.use(), useLibraryPlace()) * LINES;
  const [menu, setMenu] = React.useState<{ x: number; y: number; folder?: FolderTile; board?: BoardTold } | null>(null);
  const count = all.length + boards.length;
  if (!count) return null;
  const label = dir ? words('subfolders') : boards.length ? words('foldersBoards') : t('libraryPage.folders');
  const fits = count <= most;
  const limit = fits || whole ? count : most - 1;
  const go = (folder: FolderTile) => desk.go({ kind: 'files', at: folderPlace(folder.dir) });
  return (
    <section className={css.part} role="group" aria-label={label} data-library-folders="">
      <header className={css.head}>
        <button type="button" aria-expanded={!folded} data-library-folders-fold="" onClick={() => foldedCell.set(!folded)}>{label}<svg width="9" height="6" viewBox="0 0 9 6" fill="currentColor" aria-hidden><path d="M.9.6h7.2a.5.5 0 0 1 .4.8L4.9 5.400a.55.55 0 0 1-.8 0L.5 1.400a.5.5 0 0 1 .4-.8Z" /></svg></button>
        {dir ? <label><input type="checkbox" checked={deep} data-library-deep="" onChange={(event) => setFileView({ deep: event.target.checked })} /><i aria-hidden><Check size={10} strokeWidth={3} /></i>{words('deep')}</label> : null}
      </header>
      {folded ? null : <div ref={grid} className={css.folders}>
        {all.slice(0, limit).map((folder) => (
          <Tile key={folder.path} folder={folder} color={colors[folder.path]} asked={menu?.folder?.path === folder.path} onGo={() => go(folder)} onMenu={(x, y) => setMenu({ x, y, folder })} />
        ))}
        {boards.slice(0, Math.max(0, limit - all.length)).map((board) => (
          <button key={board.id} type="button" className={css.folder} data-library-board-tile={board.id} data-name={board.name}
            data-asked={menu?.board?.id === board.id || undefined} title={board.name} onClick={() => openBoard(board.id)} {...drops}
            onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); setMenu({ x: event.clientX, y: event.clientY, board }); }}>
            <span className={`${boardCss.cover} ${css.board}`} data-n={board.covers.length}>
              {board.covers.map((one, i) => <BoardCover key={i} of={one} width={96} />)}
              {!board.covers.length && <ColumnMark name="board" size={23} />}
            </span>
            <span className={css.words}><b>{board.name}</b><small>{words('board')}</small></span>
          </button>
        ))}
        {fits ? null : (
          <button type="button" className={css.folder} data-library-folders-more="" aria-expanded={whole} onClick={() => wholeCell.set(!whole)}>
            <span className={css.card}>{whole ? <ChevronUp size={20} strokeWidth={1.6} /> : <Ellipsis size={20} strokeWidth={1.6} />}</span>
            <span className={css.words}><b>{boards.length && !whole ? words('showAllPlaces') : t(whole ? 'libraryPage.foldBack' : 'libraryPage.allFolders')}</b>{whole ? null : <small>{count}</small>}</span>
          </button>
        )}
      </div>}
      {menu ? <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={menu.board ? boardMenu(menu.board, t, boardWords) : menu.folder ? folderEntries(t, menu.folder, colors[menu.folder.path], tileOf(menu.folder.path)) : []} /> : null}
    </section>
  );
}

/** The files that are held over the page. */
const heldFiles = (): OwnFile[] => (heldCell.get()?.things ?? []).flatMap((thing) => (thing.kind === 'file' ? [thing.file] : []));

const tileOf = (path: string) => `folder:${path}`;

function Tile({ folder, color, asked, onGo, onMenu }: { folder: FolderTile; color: FolderColor | undefined; asked: boolean; onGo: () => void; onMenu: (x: number, y: number) => void }) {
  const t = useT();
  const [over, setOver] = React.useState(false);
  const { path, dir, name, link, n } = folder;
  const away = awayWord(folder);
  const { naming, name: reads } = useNaming(tileOf(path), name);
  /* no button while its name is written: one types in a field, and not in a button */
  const Box = (naming ? 'div' : 'button') as 'button';
  /* of what is held, the files that are not in it already */
  const comes = () => heldFiles().filter((file) => parentOf(file.path) !== path);
  return (
    <Box {...(naming ? {} : { type: 'button' as const, onClick: onGo })} className={css.folder} data-names={tileOf(path)} data-library-folder-tile={dir} data-away={away ? '' : undefined} data-asked={asked || undefined} data-over={over || undefined} title={link ? `${name}\n${link.to}` : name}
      onContextMenu={(event) => { event.preventDefault(); onMenu(event.clientX, event.clientY); }}
      onDragOver={(event) => {
        if (away) return;
        if (heldCell.get()) { if (!comes().length) return; event.preventDefault(); event.dataTransfer.dropEffect = 'move'; } else if (!isMediaFileDrop(event.dataTransfer) && !isWebDrop(event.dataTransfer)) return;
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        setOver(false);
        const files = away ? [] : comes();
        if (!files.length) return;
        event.preventDefault();
        void moveFiles(files, path, name);
      }}>
      <span className={css.card}>{away ? <HardDrive size={20} strokeWidth={1.5} /> : <FolderMark size={24} color={color} />}</span>
      <span className={css.words}>{naming ? <NameField naming={naming} className={css.naming} /> : <b>{reads}</b>}<small>{away ? t(away) : n ? fillIn(t(n === 1 ? 'libraryPage.inFolder_one' : 'libraryPage.inFolder_many'), { n: n.toLocaleString() }) : t('libraryPage.inFolder_none')}</small></span>
    </Box>
  );
}
