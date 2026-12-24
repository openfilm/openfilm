/**
 * One's folders on the page of one's files itself: a line of them over the wall, each a folder with the last picture in
 * it on its front, its name and how much there is. People find their own things again by going to where they put them,
 * and search only when that fails; so what was put away is in sight without opening anything first, and a press goes in.
 * In a folder, those it has stand there the same way. What one saved to learn from (参考) is the first of them at the top.
 *
 * What is dragged onto one moves into it; files of the computer are brought into it (LibraryPage). One that can not be
 * reached says so, and takes nothing. When there are more than two lines of them, the rest wait behind the last. At the
 * top what was thrown away is the last of them, for as long as there is any.
 */
import * as React from 'react';
import { ChevronUp, Ellipsis, HardDrive, Trash2 } from 'lucide-react';
import { useT } from '@/i18n';
import { useBinned } from '@/lib/library-binned';
import { BIN, folderPlace, REFS } from '@/lib/library-kinds';
import { LIKED } from '@/lib/library-kept';
import { useLibraryPlace } from '@/lib/library-place';
import { relOf, useLibraryPlaces } from '@/lib/library-places';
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
import { moveFiles, parentOf, trashFiles } from './own-files';
import { columnsOf, roomCell } from './room';
import { fillIn } from './words';

/** All of them are shown, for as long as the window is open. */
const wholeCell = cell(false);
/** How many lines of them there are before the rest wait. */
const LINES = 2;

/** `dir`: the folder one is in ('' none); `liked`: what one saved to learn from, the last first. */
export function FolderRow({ dir, files, liked }: { dir: string; files: readonly OwnFile[]; liked: readonly OwnFile[] }) {
  const t = useT();
  const desk = useDesk();
  const folders = useFolders();
  const { colors } = useLibraryPlaces();
  const own = React.useMemo(() => tilesIn(dir, folders, files), [dir, folders, files]);
  const all = React.useMemo((): readonly FolderTile[] => (dir || !liked.length ? own : [{ path: LIKED, dir: relOf(LIKED), name: t('libraryKinds.ref'), n: liked.length, ...(liked[0] ? { cover: liked[0] } : {}) }, ...own]), [dir, own, liked, t]);
  const whole = wholeCell.use();
  const { items } = useBinned();
  const gone = dir ? 0 : items.length;
  const most = columnsOf('folders', roomCell.use(), useLibraryPlace()) * LINES - Number(gone > 0);
  const [menu, setMenu] = React.useState<{ x: number; y: number; folder: FolderTile } | null>(null);
  if (!all.length && !gone) return null;
  const fits = all.length <= most;
  const go = (folder: FolderTile) => desk.go({ kind: 'files', at: folder.path === LIKED ? REFS : folderPlace(folder.dir) });
  return (
    <div className={css.folders} role="group" aria-label={t('libraryPage.folders')} data-library-folders="">
      {(fits || whole ? all : all.slice(0, most - 1)).map((folder) => (
        <Tile key={folder.path} folder={folder} asked={menu?.folder.path === folder.path} onGo={() => go(folder)} {...(folder.path === LIKED ? {} : { onMenu: (x: number, y: number) => setMenu({ x, y, folder }) })} />
      ))}
      {fits ? null : (
        <button type="button" className={`${css.folder} ${css.rest}`} data-library-folders-more="" aria-expanded={whole} onClick={() => wholeCell.set(!whole)}>
          <span className={css.dots}>{whole ? <ChevronUp size={18} strokeWidth={1.8} /> : <Ellipsis size={18} strokeWidth={1.8} />}</span>
          <span className={css.words}><b>{t(whole ? 'libraryPage.foldBack' : 'libraryPage.allFolders')}</b>{whole ? null : <small>{all.length}</small>}</span>
        </button>
      )}
      {gone ? <BinTile n={gone} onGo={() => desk.go({ kind: 'files', at: BIN })} /> : null}
      {menu ? <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={folderEntries(t, menu.folder, colors[menu.folder.path])} /> : null}
    </div>
  );
}

/** The files that are held over the page. */
const heldFiles = (): OwnFile[] => (heldCell.get()?.things ?? []).flatMap((thing) => (thing.kind === 'file' ? [thing.file] : []));

function BinTile({ n, onGo }: { n: number; onGo: () => void }) {
  const t = useT();
  const [over, setOver] = React.useState(false);
  return (
    <button type="button" className={`${css.folder} ${css.rest}`} data-library-bin-tile="" data-over={over || undefined} onClick={onGo}
      onDragOver={(event) => { if (!heldFiles().length) return; event.preventDefault(); event.dataTransfer.dropEffect = 'move'; setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => { setOver(false); const files = heldFiles(); if (!files.length) return; event.preventDefault(); trashFiles(files); }}>
      <span className={css.dots}><Trash2 size={18} strokeWidth={1.7} /></span>
      <span className={css.words}><b>{t('recycleBin.title')}</b><small>{fillIn(t('libraryPage.binHolds'), { n: n.toLocaleString() })}</small></span>
    </button>
  );
}

function Tile({ folder, asked, onGo, onMenu }: { folder: FolderTile; asked: boolean; onGo: () => void; onMenu?: (x: number, y: number) => void }) {
  const t = useT();
  const [over, setOver] = React.useState(false);
  const { path, dir, name, link, n, cover } = folder;
  const away = awayWord(folder);
  /* of what is held, the files that are not in it already */
  const comes = () => heldFiles().filter((file) => parentOf(file.path) !== path);
  return (
    <button type="button" className={css.folder} data-library-folder-tile={dir} data-away={away ? '' : undefined} data-asked={asked || undefined} data-over={over || undefined} title={link ? `${name}\n${link.to}` : name} onClick={onGo}
      onContextMenu={(event) => { if (!onMenu) return; event.preventDefault(); onMenu(event.clientX, event.clientY); }}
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
      <span className={css.shape}>{away ? <HardDrive size={16} strokeWidth={1.7} /> : cover ? <Small file={cover} /> : null}</span>
      <span className={css.words}><b>{name}</b><small>{away ? t(away) : n ? fillIn(t(n === 1 ? 'libraryPage.inFolder_one' : 'libraryPage.inFolder_many'), { n: n.toLocaleString() }) : t('libraryPage.inFolder_none')}</small></span>
    </button>
  );
}
