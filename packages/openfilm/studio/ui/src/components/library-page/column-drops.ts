/**
 * What is let go of over the folders beside one's files (FolderColumn). Things of the Library go into the folder they
 * are over, among what one learns from, or into a film; files of the computer are brought in there. A folder goes into
 * the one it is over, or, let go of between two that stand first, there among them.
 */
import type * as React from 'react';
import { dropped } from '@/lib/held-files';
import { BIN, folderPlace, filmPlace, LOOSE, REFS, showLibrarySpot } from '@/lib/library-kinds';
import type { Gone } from '@/lib/library-binned';
import { isLiked, LIKED } from '@/lib/library-kept';
import { relOf, shelfActions, type OwnFolder } from '@/lib/library-places';
import { filmNow, putInto, takeOut } from '@/lib/library-put';
import { say, sayError } from '@/lib/library-undo';
import { isMediaFileDrop, isWebDrop } from '@/lib/media-drop';
import { inOwnPacks } from '@/lib/own-packs';
import { SAVED } from '@/lib/saved';
import { moveInList } from '@/lib/sidebar-state';
import type { Project } from '@/api';
import { cell } from './cell';
import { queryCell } from './desk';
import { heldCell } from './drag';
import { follow, throwFolder } from './folder-menu';
import { folderName, type Folders } from './folders';
import { landFiles } from './landing';
import { moveFiles, moveFolder, parentOf, putBack, trashFiles } from './own-files';
import { keepAll, stockPath } from './stock-take';
import type { ThingOf } from './things';
import { fromBrowser, landWeb } from './web-in';
import { fillIn } from './words';

/** A folder in the hand; `own`: one of the person's own at the library's top; `link`: kept elsewhere, and only pointed at. */
export const heldFolderCell = cell<{ path: string; name: string; own: boolean; link: boolean } | null>(null, true);
const FOLDER_TYPE = 'application/x-openfilm-folder';
export function dragFolder(event: React.DragEvent<HTMLElement>, folder: NonNullable<ReturnType<typeof heldFolderCell.get>>): void {
  event.dataTransfer.setData(FOLDER_TYPE, folder.path);
  event.dataTransfer.effectAllowed = 'move';
  heldFolderCell.set(folder);
  const end = () => { heldFolderCell.set(null); window.removeEventListener('dragend', end, true); window.removeEventListener('drop', end); };
  window.addEventListener('dragend', end, true);
  window.addEventListener('drop', end);
}

/** Where on a row it would go: into it, or beside it among those that stand first. */
export type Side = 'into' | 'before' | 'after';
export interface Drop { side: Side; /** it goes from where it was */ move?: boolean; run: () => unknown }
/** A row as it says what it is of (FolderColumn). */
interface Row { at: string; path: string; name: string; film: string; own: boolean; away: boolean; open: boolean }
const rowOf = ({ dataset }: HTMLElement): Row => ({ at: dataset.place!, path: dataset.path ?? '', name: dataset.name ?? '', film: dataset.film ?? '', own: dataset.own !== undefined, away: dataset.away !== undefined, open: dataset.open !== undefined });

interface Now { folders: Folders; t: (key: string) => string }

/** What would be done, let go of here; null: nothing. */
export function dropOver(event: React.DragEvent<HTMLElement>, now: Now): { row: HTMLElement; drop: Drop } | null {
  const folder = heldFolderCell.get();
  const heading = (event.target as Element).closest<HTMLElement>('[data-folders-top]');
  /* onto the word over them: out of the folder it is in, to those that stand first */
  if (heading) return folder && !folder.link && parentOf(folder.path) !== SAVED ? { row: heading, drop: { side: 'into', move: true, run: () => moveFolder(folder.path, SAVED, now.t('libraryKinds.files'), follow) } } : null;
  const row = (event.target as Element).closest<HTMLElement>('[data-place]');
  if (!row) return null;
  const held = heldCell.get();
  const drop = folder ? ofFolder(row, event.clientY, folder, now) : held ? ofThings(rowOf(row), held, now) : isMediaFileDrop(event.dataTransfer) || isWebDrop(event.dataTransfer) ? ofFiles(rowOf(row), event.dataTransfer, now) : null;
  return drop ? { row, drop } : null;
}

/** What was thrown away, out of the bin again: where it was, or in the folder it is let go of over. */
function ofGone(row: Row, gone: readonly Gone[], { folders, t }: Now): Drop | null {
  const back = (into?: { path: string; name: string }): Drop => ({ side: 'into', move: true, run: () => putBack(gone, into) });
  if (row.film || row.away) return null;
  if (row.path) return back({ path: row.path, name: row.name });
  if (row.at === LOOSE) return back({ path: folders.landing, name: t('libraryKinds.loose') });
  if (row.at === REFS) return gone.every(({ folder, file }) => !folder && (file?.kind === 'image' || file?.kind === 'video')) ? back({ path: LIKED, name: t('libraryKinds.ref') }) : null;
  return row.at ? null : back();
}

function ofThings(row: Row, { things, desk }: NonNullable<ReturnType<typeof heldCell.get>>, { folders, t }: Now): Drop | null {
  const gone = things.flatMap((thing) => (thing.kind === 'gone' ? [thing.gone] : []));
  if (gone.length) return ofGone(row, gone, { folders, t });
  if (row.film) {
    const film = filmNow(row.film);
    return film && things.some((thing) => thing.kind !== 'skill' && thing.kind !== 'liked') ? { side: 'into', run: () => desk.put(things, film) } : null;
  }
  const own = things.flatMap((thing) => (thing.kind === 'file' || thing.kind === 'liked' ? [thing.file] : []));
  const to = (files: typeof own, into: string, name: string): Drop | null => (files.length ? { side: 'into', move: true, run: () => moveFiles(files, into, name) } : null);
  if (row.at === BIN) return own.length ? { side: 'into', move: true, run: () => trashFiles(own) } : null;
  if (row.at === REFS) return to(own.filter((file) => !isLiked(file.path) && (file.kind === 'image' || file.kind === 'video')), LIKED, t('libraryKinds.ref'));
  if (row.path) return row.away ? null : to(own.filter((file) => parentOf(file.path) !== row.path), row.path, row.name);
  if (row.at === LOOSE) return to(own.filter((file) => isLiked(file.path) || inOwnPacks(file.path) || !folders.loose(file)), folders.landing, t('libraryKinds.loose'));
  if (row.at) return null;
  /* onto all of them: what is not among them yet */
  const free = things.filter((thing): thing is ThingOf<'stock'> => thing.kind === 'stock' && !stockPath(thing.stock));
  return to(own.filter((file) => isLiked(file.path) || inOwnPacks(file.path)), folders.landing, t('libraryKinds.files')) ?? (free.length ? { side: 'into', run: () => keepAll(free) } : null);
}

function ofFiles(row: Row, data: DataTransfer, { folders, t }: Now): Drop | null {
  const film = row.film ? filmNow(row.film) : undefined;
  if (row.away || (row.at && row.at !== LOOSE && row.at !== REFS && !row.path && !film)) return null;
  if (row.at === REFS && !isWebDrop(data) && ![...data.items].some((item) => /^(image|video)\//.test(item.type))) return null;
  return {
    side: 'into',
    run: async () => {
      const [web, got] = [fromBrowser(data), dropped(data)];
      /* where they land is where one looks next */
      queryCell.set('');
      const at = film ? filmPlace(film.id) : row.path ? folderPlace(relOf(row.path)) : row.at;
      showLibrarySpot({ kind: 'files', at: at || !web || 'link' in web ? at : REFS });
      const into = row.at === REFS ? LIKED : row.path || folders.landing;
      await landInFilm(film, web ? landWeb('files', web, { ...(at ? { into: { path: into, name: folderName(into, folders, t) } } : {}), landing: folders.landing })
        : landFiles('files', got.files, got.folders.map((one) => one.file), into), t);
    },
  };
}
/** What was just brought in, put into a film too. */
export async function landInFilm(film: Project | undefined, landing: Promise<readonly string[]>, t: (key: string) => string): Promise<void> {
  const landed = await landing;
  if (!film || !landed.length) return;
  const put = await putInto(film.id, landed.map((path) => ({ path }))).catch(() => null);
  if (!put || (!put.landed.length && !put.had)) { sayError(fillIn(t('libraryPage.putFailed'), { film: film.name })); return; }
  say(fillIn(t(put.failed ? 'libraryPage.putSome' : put.landed.length > 1 ? 'libraryPage.putMany' : 'libraryPage.put'), { film: film.name, n: put.landed.length, failed: put.failed }), { undo: () => takeOut(film.id, put.landed) });
}

function ofFolder(row: HTMLElement, y: number, held: NonNullable<ReturnType<typeof heldFolderCell.get>>, { folders, t }: Now): Drop | null {
  const to = rowOf(row);
  if (to.at === BIN) return { side: 'into', move: true, run: () => throwFolder(held.path) };
  if (!to.path || to.path === held.path || to.path.startsWith(`${held.path}/`)) return null;
  const { top, height } = row.getBoundingClientRect();
  const part = (y - top) / height;
  /* between two that stand first, or into the one it is over; what is only pointed at goes into none */
  const side: Side = to.own && (part < 0.28 || (held.link && part < 0.5)) ? 'before' : to.own && !to.open && (part > 0.72 || held.link) ? 'after' : 'into';
  if (side === 'into') return held.link || to.away || parentOf(held.path) === to.path ? null : { side, move: true, run: () => moveFolder(held.path, to.path, to.name, follow) };
  const own = folders.top.flatMap((one) => (one.own ? [one.own] : []));
  const at = own.findIndex((one) => one.path === held.path);
  const beside = own.findIndex((one) => one.path === to.path);
  if (at >= 0 && at === beside + (side === 'before' ? -1 : 1)) return null;
  return { side, move: true, run: () => stand(held, to.path, side, own, folders.inbox, t) };
}
/** Among those that stand first, beside `target`: one that was in another folder comes out of it. */
async function stand(held: { path: string; name: string; own: boolean }, target: string, side: 'before' | 'after', own: readonly OwnFolder[], inbox: string | null, t: (key: string) => string): Promise<void> {
  if (!held.own && !await moveFolder(held.path, SAVED, t('libraryKinds.files'), follow)) return;
  const path = held.own ? held.path : `${SAVED}/${held.path.split('/').at(-1)!}`;
  await shelfActions.arrange([...(inbox ? [inbox] : []), ...moveInList(own.map((one) => one.path), path, target, side)]);
}
