/**
 * The folders in the one in front, over its own files: each a card with the last picture in it, its name and how much
 * there is under it, under a line that says how many there are and folds them away; at the line's end, whether what is in
 * them is shown with the rest. Where there is no room for the column of folders the first of them stand here the same way,
 * with what one saved to learn from (参考) before them, and what was thrown away after them for as long as there is any.
 *
 * What is dragged onto one moves into it; files of the computer are brought into it (LibraryPage). One that can not be
 * reached says so, and takes nothing. When there are more than two lines of them, the rest wait behind the last.
 */
import * as React from 'react';
import { Check, ChevronUp, Ellipsis, HardDrive } from 'lucide-react';
import { useT } from '@/i18n';
import { folderPlace } from '@/lib/library-kinds';
import { useLibraryPlace } from '@/lib/library-place';
import { useLibraryPlaces } from '@/lib/library-places';
import type { OwnFile } from '@/lib/library-wall';
import { isMediaFileDrop, isWebDrop } from '@/lib/media-drop';
import { ContextMenu } from '../ContextMenu';
import { cell } from './cell';
import { useDesk } from './desk';
import { heldCell } from './drag';
import { Small } from './FileCell';
import { folderEntries } from './folder-menu';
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
export function FolderRow({ dir, files }: { dir: string; files: readonly OwnFile[] }) {
  const t = useT();
  const words = useSpaceText();
  const desk = useDesk();
  const folders = useFolders();
  const { colors } = useLibraryPlaces();
  const { deep } = useFileView();
  const all = React.useMemo(() => tilesIn(dir, folders, files), [dir, folders, files]);
  const whole = wholeCell.use();
  const folded = foldedCell.use();
  const most = columnsOf('folders', roomCell.use(), useLibraryPlace()) * LINES;
  const [menu, setMenu] = React.useState<{ x: number; y: number; folder: FolderTile } | null>(null);
  if (!all.length) return null;
  const fits = all.length <= most;
  const go = (folder: FolderTile) => desk.go({ kind: 'files', at: folderPlace(folder.dir) });
  return (
    <section className={css.part} role="group" aria-label={t('libraryPage.folders')} data-library-folders="">
      <header className={css.head}>
        <button type="button" aria-expanded={!folded} data-library-folders-fold="" onClick={() => foldedCell.set(!folded)}>{fillIn(words(dir ? 'subfolders' : 'foldersN'), { n: all.length.toLocaleString() })}<svg width="9" height="6" viewBox="0 0 9 6" fill="currentColor" aria-hidden><path d="M.9.6h7.2a.5.5 0 0 1 .4.8L4.9 5.400a.55.55 0 0 1-.8 0L.5 1.400a.5.5 0 0 1 .4-.8Z" /></svg></button>
        {dir ? <label><input type="checkbox" checked={deep} data-library-deep="" onChange={(event) => setFileView({ deep: event.target.checked })} /><i aria-hidden><Check size={10} strokeWidth={3} /></i>{words('deep')}</label> : null}
      </header>
      {folded ? null : <div className={css.folders}>
        {(fits || whole ? all : all.slice(0, most - 1)).map((folder) => (
          <Tile key={folder.path} folder={folder} asked={menu?.folder.path === folder.path} onGo={() => go(folder)} onMenu={(x, y) => setMenu({ x, y, folder })} />
        ))}
        {fits ? null : (
          <button type="button" className={css.folder} data-library-folders-more="" aria-expanded={whole} onClick={() => wholeCell.set(!whole)}>
            <span className={css.card} data-plain="">{whole ? <ChevronUp size={20} strokeWidth={1.6} /> : <Ellipsis size={20} strokeWidth={1.6} />}</span>
            <span className={css.words}><b>{t(whole ? 'libraryPage.foldBack' : 'libraryPage.allFolders')}</b>{whole ? null : <small>{all.length}</small>}</span>
          </button>
        )}
      </div>}
      {menu ? <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={folderEntries(t, menu.folder, colors[menu.folder.path], tileOf(menu.folder.path))} /> : null}
    </section>
  );
}

/** The files that are held over the page. */
const heldFiles = (): OwnFile[] => (heldCell.get()?.things ?? []).flatMap((thing) => (thing.kind === 'file' ? [thing.file] : []));

const tileOf = (path: string) => `folder:${path}`;

function Tile({ folder, asked, onGo, onMenu }: { folder: FolderTile; asked: boolean; onGo: () => void; onMenu: (x: number, y: number) => void }) {
  const t = useT();
  const [over, setOver] = React.useState(false);
  const { path, dir, name, link, n, cover } = folder;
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
      <span className={css.card}>{away ? <HardDrive size={20} strokeWidth={1.5} /> : cover ? <Small file={cover} /> : null}</span>
      <span className={css.words}>{naming ? <NameField naming={naming} className={css.naming} /> : <b>{reads}</b>}<small>{away ? t(away) : n ? fillIn(t(n === 1 ? 'libraryPage.inFolder_one' : 'libraryPage.inFolder_many'), { n: n.toLocaleString() }) : t('libraryPage.inFolder_none')}</small></span>
    </Box>
  );
}
