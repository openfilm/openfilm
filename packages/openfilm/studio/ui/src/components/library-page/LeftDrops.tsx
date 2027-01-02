/**
 * The left column takes what is dragged over it (drawn by components/LibraryNavigation, for as long as the column is).
 *
 * A drop on a project adds to the film. A drop on Files imports it, and photos on Subjects start a new subject.
 * Files of the computer go the same ways, brought in as they land, and so does what is dragged out of a browser: a
 * picture is kept with where it is from, a link is looked behind (web-in.ts).
 *
 * A row that takes what is over it is lit, any other is not. Held over what is folded for a moment, it unfolds.
 *
 * It listens on the column itself, ahead of the rows' own handlers (projects and chats put in order).
 */
import * as React from 'react';
import { lookup, useT } from '@/i18n';
import { dropped } from '@/lib/held-files';
import { changeSpace, currentSpace, spaceRoot } from '@/lib/file-spaces';
import { isKind, showLibrarySpot, type LibraryKind } from '@/lib/library-kinds';
import { bringToFront } from '@/lib/library-place';
import { filmNow, readFilms } from '@/lib/library-put';
import { sayError } from '@/lib/library-undo';
import { realPathOf } from '@/lib/library-wall';
import { isMediaFileDrop, isWebDrop } from '@/lib/media-drop';
import { inOwnPacks } from '@/lib/own-packs';
import { starId } from './desk';
import { heldCell } from './drag';
import { useFolders } from './folders';
import { fits, landFiles, packOf } from './landing';
import { dropAudio } from './material-in';
import { newBrand } from './new-brand';
import { SUBJECT_TYPES } from '@/lib/library-roles';
import { newRole } from './new-role';
import { moveFiles } from './own-files';
import { keepAll, stockPath } from './stock-take';
import type { ThingOf } from './things';
import { fromBrowser, landWeb } from './web-in';

/** How long something is held over what is folded before it unfolds (ms). */
const HOLD = 350;
/** What is done as it is let go of here; `move`: it goes from where it was. */
interface Way { move?: boolean; run: () => unknown }
/** What is held from outside; `web`: out of a browser, which of a picture and a link is only known once it is let go of. */
interface Files { types: readonly string[]; web: boolean; data: DataTransfer }

export function LeftDrops({ within, onShow, onExpand }: { within: React.RefObject<HTMLElement | null>; onShow: () => void; onExpand: () => void }) {
  const t = useT();
  const { landing } = useFolders();
  const now = React.useRef({ landing, onExpand, onShow, t });
  now.current = { landing, onExpand, onShow, t };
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
      if (row?.dataset.navigationPage === 'library') holding = setTimeout(() => now.current.onExpand(), HOLD);
    };
    const take = (event: DragEvent) => {
      const files = filesOf(event);
      const things = heldCell.get();
      if (!files && !things) return;
      const row = (event.target as Element).closest<HTMLElement>('[data-library-kind], [data-asset-kind], [data-file-library], [data-asset-subject], [data-navigation-page="library"], [data-navigation-project-group]');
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
  const web = Boolean(data && isWebDrop(data));
  if (!data || heldCell.get() || (!web && !isMediaFileDrop(data))) return null;
  return { web, types: [...data.items].filter((item) => item.kind === 'file').map((item) => item.type), data };
};
/** What is lit for a row: the whole of it, the button at its end too. */
const litOf = (row: HTMLElement): HTMLElement => (row.dataset.navigationProjectGroup !== undefined ? row.firstElementChild as HTMLElement : row.matches('[data-asset-kind], [data-file-library], [data-asset-subject]') ? row : row.parentElement!);
/** The kind a row is of; the Library's own row is for one's files. */
const kindOfRow = (row: HTMLElement): LibraryKind | null => {
  if (row.dataset.navigationPage === 'library' || row.dataset.fileLibrary) return 'files';
  if (row.dataset.assetSubject !== undefined) return 'role';
  const kind = row.dataset.assetKind ?? row.dataset.libraryKind;
  return isKind(kind) ? kind : null;
};
const subjectOf = (row: HTMLElement) => SUBJECT_TYPES.find(type => type === row.dataset.assetSubject) ?? 'person';

type Now = { landing: string; onShow: () => void; t: (key: string) => string };

function wayOfThings(row: HTMLElement, { things, desk }: NonNullable<ReturnType<typeof heldCell.get>>, { landing, t }: Now): Way | null {
  // Moving existing library items between libraries needs an explicit destination.
  if (row.dataset.fileLibrary && row.dataset.fileLibrary !== currentSpace().active.id) return null;
  const project = row.dataset.navigationProjectGroup;
  if (project !== undefined) {
    if (!things.some((thing) => thing.kind !== 'skill')) return null;
    return { run: async () => { if (!filmNow(project)) await readFilms(); const film = filmNow(project); if (film) await desk.put(things, film); else throw new Error('project'); } };
  }
  const own = things.flatMap((thing) => (thing.kind === 'file' ? [thing.file] : []));
  const kind = kindOfRow(row);
  if (!kind) return null;
  if (kind === 'files') {
    /* what is among one's files already stays in its folder */
    const come = own.filter((file) => inOwnPacks(file.path));
    if (come.length) return { move: true, run: () => moveFiles(come, landing, t('libraryKinds.files')) };
    const free = things.filter((thing): thing is ThingOf<'stock'> => thing.kind === 'stock' && !stockPath(thing.stock));
    return free.length ? { run: () => keepAll(free) } : null;
  }
  if (kind === 'fav') return things.some((thing) => thing.kind === 'file' || thing.kind === 'stock' || starId(thing)) ? { run: () => desk.star(things, true) } : null;
  if (kind === 'role') {
    const photos = own.filter((file) => file.kind === 'image');
    return photos.length ? { run: () => newRole(subjectOf(row), { own: photos.map((file) => file.path) }) } : null;
  }
  const come = own.filter((file) => fits(kind, `${file.kind}/`) && !inOwnPacks(file.path));
  return come.length ? { move: true, run: async () => moveFiles(come, await packOf(kind), t(`libraryPage.mine_${kind}`)) } : null;
}

function wayOfFiles(row: HTMLElement, { types, web: page, data }: Files, { landing, onShow }: Now): Way | null {
  const kind = kindOfRow(row);
  if (!kind) return null;
  const pictures = page || types.some((type) => type.startsWith('image/'));
  if ((kind === 'role' || kind === 'brand') && !pictures) return null;
  // Folders and some audio files have no useful type until the drop exposes their names.
  const audio = kind === 'sound' || kind === 'music';
  const unknownAudio = audio && types.some((type) => !type || type === 'application/octet-stream' || type === 'application/ogg');
  if (!['files', 'fav', 'role', 'brand'].includes(kind) && !(page && kind === 'sticker') && !unknownAudio && !types.some((type) => fits(kind, type))) return null;
  const show = () => {
    bringToFront('page');
    showLibrarySpot({ kind, at: '' });
    onShow();
  };
  return {
    run: async () => {
      const web = fromBrowser(data);
      if (audio && !web) { show(); return dropAudio(kind, data); }
      const { files, folders } = dropped(data);
      const library = row.dataset.fileLibrary;
      if (library && library !== currentSpace().active.id) {
        await changeSpace({ action: 'switch', id: library });
        landing = spaceRoot();
      }
      show();
      const made = kind === 'role' ? (own: string) => newRole(subjectOf(row), { own: [own] }) : kind === 'brand' ? (own: string) => void realPathOf(own).then((path) => newBrand({ own: { file: own, path } })) : undefined;
      if (web) await landWeb(kind, web, { landing, made });
      else if (kind === 'role') newRole(subjectOf(row), { files: files.filter((file) => file.type.startsWith('image/')) });
      else if (kind === 'brand') newBrand({ logo: files.find((file) => file.type.startsWith('image/')) });
      else await landFiles(kind, files, folders.map((folder) => folder.file), landing);
    },
  };
}
