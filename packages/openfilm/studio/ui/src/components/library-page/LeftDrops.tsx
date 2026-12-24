/**
 * The left column takes what is dragged over it (drawn by components/LibraryNavigation, for as long as the column is).
 *
 * Things of the Library: on a project they go into that film, on 收藏 they are starred, on 文件 they are among one's own
 * files (free ones are kept there), on 音乐, 音效 and 贴纸 among one's own of these, and photos on 角色 make somebody new.
 * Files of the computer go the same ways, brought in as they land.
 *
 * A row that takes what is over it is lit, any other is not. Held over what is folded for a moment, it unfolds.
 *
 * It listens on the column itself, ahead of the rows' own handlers (projects and chats put in order).
 */
import * as React from 'react';
import { lookup, useT } from '@/i18n';
import { dropped } from '@/lib/held-files';
import { isKind, setLibraryOpen, showLibrarySpot, useLibraryOpen, type LibraryGroup, type LibraryKind } from '@/lib/library-kinds';
import { isLiked } from '@/lib/library-kept';
import { folded, libraryRows, setLibraryRows } from '@/lib/library-rows';
import { filmNow, readFilms } from '@/lib/library-put';
import { sayError } from '@/lib/library-undo';
import { isMediaFileDrop } from '@/lib/media-drop';
import { inOwnPacks } from '@/lib/own-packs';
import { starId } from './desk';
import { heldCell } from './drag';
import { useFolders } from './folders';
import { fits, landFiles, packOf } from './landing';
import { newBrand } from './new-brand';
import { newRole } from './new-role';
import { moveFiles, putBack } from './own-files';
import { keepAll, stockPath } from './stock-take';
import type { ThingOf } from './things';

/** How long something is held over what is folded before it unfolds (ms). */
const HOLD = 350;
/** What is done as it is let go of here; `move`: it goes from where it was. */
interface Way { move?: boolean; run: () => unknown }
interface Files { types: readonly string[]; read: () => { files: File[]; folders: File[] } }

export function LeftDrops({ within, onShow }: { within: React.RefObject<HTMLElement | null>; onShow: () => void }) {
  const t = useT();
  const { landing } = useFolders();
  const open = useLibraryOpen();
  const now = React.useRef({ landing, open, onShow, t });
  now.current = { landing, open, onShow, t };
  React.useEffect(() => {
    const column = within.current?.closest<HTMLElement>('[data-project-navigator]');
    if (!column) return;
    let over: HTMLElement | null = null;
    let holding: ReturnType<typeof setTimeout> | undefined;
    /* the row under it, lit where it would go in */
    const light = (row: HTMLElement | null) => { if (row === over) return; over?.removeAttribute('data-drop-over'); row?.setAttribute('data-drop-over', ''); over = row; };
    let held: HTMLElement | null = null;
    const hold = (row: HTMLElement | null) => {
      if (row === held) return;
      clearTimeout(holding);
      held = row;
      const group = row?.dataset.libraryClass as LibraryGroup | undefined;
      if (group && libraryRows().shut.includes(group)) holding = setTimeout(() => setLibraryRows(folded(libraryRows(), group, false)), HOLD);
      const what = !row ? '' : row.dataset.navigationPage === 'library' ? 'list' : row.dataset.libraryMore !== undefined ? 'more' : '';
      if (what && !now.current.open.includes(what)) holding = setTimeout(() => setLibraryOpen(what, true), HOLD);
    };
    const take = (event: DragEvent) => {
      const files = filesOf(event);
      const things = heldCell.get();
      if (!files && !things) return;
      const row = (event.target as Element).closest<HTMLElement>('[data-library-kind], [data-library-class], [data-library-more], [data-navigation-page="library"], [data-navigation-project-group]');
      hold(row);
      const way = row ? files ? wayOfFiles(row, files, now.current) : wayOfThings(row, things!, now.current) : null;
      light(way && row ? litOf(row) : null);
      event.preventDefault();
      event.stopPropagation();
      if (event.dataTransfer) event.dataTransfer.dropEffect = !way ? 'none' : way.move ? 'move' : 'copy';
      if (event.type !== 'drop' || !way) return;
      done();
      /* let go of by hand here: the window's own end of the drag is not heard of */
      heldCell.set(null);
      void Promise.resolve(way.run()).catch(() => sayError(lookup('libraryPage.failed')));
    };
    const done = () => { hold(null); light(null); };
    const leave = (event: DragEvent) => { if (!column.contains(event.relatedTarget as Node | null)) done(); };
    column.addEventListener('dragover', take, true);
    column.addEventListener('drop', take, true);
    column.addEventListener('dragleave', leave, true);
    window.addEventListener('dragend', done, true);
    return () => {
      done();
      column.removeEventListener('dragover', take, true);
      column.removeEventListener('drop', take, true);
      column.removeEventListener('dragleave', leave, true);
      window.removeEventListener('dragend', done, true);
    };
  }, [within]);
  return null;
}

const filesOf = (event: DragEvent): Files | null => {
  const data = event.dataTransfer;
  if (!data || heldCell.get() || !isMediaFileDrop(data)) return null;
  return { types: [...data.items].filter((item) => item.kind === 'file').map((item) => item.type), read: () => { const { files, folders } = dropped(data); return { files, folders: folders.map((folder) => folder.file) }; } };
};
/** What is lit for a row: the whole of it, the button at its end too. */
const litOf = (row: HTMLElement): HTMLElement => (row.dataset.navigationProjectGroup !== undefined ? row.firstElementChild as HTMLElement : row.parentElement!);
/** The kind a row is of; the Library's own row is for one's files. */
const kindOfRow = (row: HTMLElement): LibraryKind | null => (row.dataset.navigationPage === 'library' ? 'files' : isKind(row.dataset.libraryKind) ? row.dataset.libraryKind : null);

type Now = { landing: string; onShow: () => void; t: (key: string) => string };

function wayOfThings(row: HTMLElement, { things, desk }: NonNullable<ReturnType<typeof heldCell.get>>, { landing, t }: Now): Way | null {
  const project = row.dataset.navigationProjectGroup;
  if (project !== undefined) {
    if (!things.some((thing) => thing.kind !== 'skill' && thing.kind !== 'liked' && thing.kind !== 'gone')) return null;
    return { run: async () => { if (!filmNow(project)) await readFilms(); const film = filmNow(project); if (film) await desk.put(things, film); else throw new Error('project'); } };
  }
  const own = things.flatMap((thing) => (thing.kind === 'file' || thing.kind === 'liked' ? [thing.file] : []));
  const kind = kindOfRow(row);
  if (!kind) return null;
  if (kind === 'files') {
    /* thrown away: back where it was */
    const gone = things.flatMap((thing) => (thing.kind === 'gone' ? [thing.gone] : []));
    if (gone.length) return { move: true, run: () => putBack(gone) };
    /* what is among one's files already stays in its folder */
    const come = own.filter((file) => isLiked(file.path) || inOwnPacks(file.path));
    if (come.length) return { move: true, run: () => moveFiles(come, landing, t('libraryKinds.files')) };
    const free = things.filter((thing): thing is ThingOf<'stock'> => thing.kind === 'stock' && !stockPath(thing.stock));
    return free.length ? { run: () => keepAll(free) } : null;
  }
  if (kind === 'fav') return things.some((thing) => thing.kind === 'file' || thing.kind === 'liked' || thing.kind === 'stock' || starId(thing)) ? { run: () => desk.star(things, true) } : null;
  if (kind === 'role') {
    const photos = own.filter((file) => file.kind === 'image');
    return photos.length ? { run: () => newRole('person', { own: photos.map((file) => file.path) }) } : null;
  }
  const come = own.filter((file) => fits(kind, `${file.kind}/`) && !inOwnPacks(file.path));
  return come.length ? { move: true, run: async () => moveFiles(come, await packOf(kind), t(`libraryPage.mine_${kind}`)) } : null;
}

function wayOfFiles(row: HTMLElement, { types, read }: Files, { landing, onShow }: Now): Way | null {
  const kind = kindOfRow(row);
  if (!kind) return null;
  const pictures = types.some((type) => type.startsWith('image/'));
  if ((kind === 'role' || kind === 'brand') && !pictures) return null;
  if (!['files', 'fav', 'role', 'brand'].includes(kind) && !types.some((type) => fits(kind, type))) return null;
  return {
    run: async () => {
      const { files, folders } = read();
      /* where they land is where one looks next */
      showLibrarySpot({ kind, at: '' });
      onShow();
      if (kind === 'role') newRole('person', { files: files.filter((file) => file.type.startsWith('image/')) });
      else if (kind === 'brand') newBrand(files.find((file) => file.type.startsWith('image/')));
      else await landFiles(kind, files, folders, landing);
    },
  };
}
