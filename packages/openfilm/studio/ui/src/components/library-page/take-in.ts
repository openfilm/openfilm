/**
 * What comes in from outside the app, let go of over the Library or pasted into it, goes to the kind in front: photos
 * where roles are are of someone, among one's brands a mark is of a brand, and anywhere else files land where that kind
 * keeps them; a picture out of a browser is kept with where it is from, and a link is looked behind (web-in.ts). The
 * same on the Library's page and beside a film.
 */
import * as React from 'react';
import { useT } from '@/i18n';
import { brandsNow } from '@/lib/library-brands';
import { dropped } from '@/lib/held-files';
import { studioHost } from '@/lib/host';
import { communityPack, filmOf, folderOf, MADE, showLibrarySpot, type LibrarySpot } from '@/lib/library-kinds';
import { placeInFront, useLibraryPlace } from '@/lib/library-place';
import { filmNow } from '@/lib/library-put';
import { SUBJECT_TYPES, rolesNow } from '@/lib/library-roles';
import { realPathOf } from '@/lib/library-wall';
import { isMediaFileDrop, isWebDrop } from '@/lib/media-drop';
import { SAVED } from '@/lib/saved';
import { isTypingTarget } from '../typing-target';
import { useLanding } from './adds';
import { dropOnBrands } from './Brands';
import { landInFilm } from './column-drops';
import { largeCell, useDesk } from './desk';
import { folderName, useFolders } from './folders';
import { landFiles, named } from './landing';
import { dropAudio } from './material-in';
import { newBrand } from './new-brand';
import { morePhotosOf, newRole } from './new-role';
import { fromBrowser, landWeb } from './web-in';

/** Photos dropped where roles are, of the computer or (`own`) in the library already: more of the one in front, else someone new (of the kind they were dropped among). */
function dropOnRoles(photos: { files?: readonly File[]; own?: readonly string[] }, at: string, target: Element): void {
  const role = at ? rolesNow().find((one) => one.id === at) : undefined;
  if (role) { morePhotosOf(role, photos); return; }
  const among = target.closest<HTMLElement>('[data-role-kind], [data-library-role-add]');
  const kind = among?.dataset.roleKind ?? among?.dataset.libraryRoleAdd;
  newRole(SUBJECT_TYPES.find((one) => one === kind) ?? 'person', photos);
}

/** What is held is from outside: files, or something of a browser's. */
const comesIn = (data: DataTransfer): boolean => isMediaFileDrop(data) || isWebDrop(data);

/** `root`: what it is let go of over. `dropping`: something is held over it; `leave`: it is over a part that takes it by itself. */
export function useTakesIn(spot: LibrarySpot, root: React.RefObject<HTMLElement | null>): {
  dropping: boolean; leave: () => void; over: Pick<React.HTMLAttributes<HTMLElement>, 'onDragOver' | 'onDragLeave' | 'onDrop'>;
} {
  const t = useT();
  const place = useLibraryPlace();
  const { beside } = useDesk();
  const landing = useLanding(spot.at);
  const folders = useFolders();
  const [dropping, setDropping] = React.useState(false);
  const browsing = spot.kind === 'files' && communityPack(spot.at) !== null;
  const leave = React.useCallback(() => setDropping(false), []);
  /* `on`: over what it was let go of */
  const takeIn = (data: DataTransfer, on: Element) => {
    if (browsing) return false;
    const web = fromBrowser(data);
    if (!web && (spot.kind === 'sound' || spot.kind === 'music') && isMediaFileDrop(data)) {
      void dropAudio(spot.kind, data);
      return true;
    }
    const { files, folders: dirs } = dropped(data);
    if (!web && !files.length && !dirs.length) return false;
    /* over one of the folders above the wall: into it */
    const dir = on.closest<HTMLElement>('[data-library-folder-tile]:not([data-away])')?.dataset.libraryFolderTile;
    const folder = dir === undefined ? '' : `${SAVED}/${dir}`;
    const film = spot.kind === 'files' ? filmNow(filmOf(spot.at) ?? '') : undefined;
    const onBrand = (path: string, video: boolean, onNew: () => void) => dropOnBrands({ path, video }, spot.at, on, brandsNow().list, onNew);
    const come = (landed: Promise<readonly string[]>) => { void (film && beside ? landed.then(beside.took) : landInFilm(film, landed, t)); return true; };
    if (web) {
      const into = folder || (film || (spot.kind === 'files' && folderOf(spot.at)) ? landing : '');
      const made = spot.kind === 'role' ? (own: string) => dropOnRoles({ own: [own] }, spot.at, on)
        : spot.kind === 'brand' ? (own: string) => void realPathOf(own).then((path) => onBrand(path, false, () => newBrand({ own: { file: own, path } }))) : undefined;
      return come(landWeb(spot.kind, web, { ...(into ? { into: { path: into, name: folderName(into, folders, t) } } : {}), landing, made }));
    }
    if (spot.kind === 'role') { if (files.length) dropOnRoles({ files }, spot.at, on); return true; }
    if (spot.kind === 'brand') { const [file] = files; if (file) onBrand(studioHost?.folders?.pathOf(file) ?? '', file.type.startsWith('video/') || /\.(mp4|mov|m4v|webm)$/i.test(file.name), () => newBrand({ logo: file })); return true; }
    /* where what comes in is not seen by itself, one is taken to where it is; among a film's, it goes into the film too */
    if (spot.kind === 'files' && spot.at === MADE) showLibrarySpot({ kind: 'files', at: '' });
    return come(landFiles(spot.kind, files.map(named), dirs.map((one) => one.file), folder || landing));
  };
  /* ⌘V: files copied in the Finder, a picture copied from a page or a chat, a link. Left to what else may have the keyboard;
     beside a film nothing in hand is the film's, whose editor pastes its own */
  const pasted = React.useRef(takeIn);
  React.useLayoutEffect(() => { pasted.current = takeIn; });
  React.useEffect(() => {
    const paste = (event: ClipboardEvent) => {
      if (event.defaultPrevented || !event.clipboardData || placeInFront() !== place || isTypingTarget(event.target) || largeCell.get() || document.querySelector('[role="dialog"][aria-modal="true"], .of-menu')) return;
      if (place === 'film' && !root.current?.contains(event.target as Node | null)) return;
      if (pasted.current(event.clipboardData, document.body)) event.preventDefault();
    };
    document.addEventListener('paste', paste);
    return () => document.removeEventListener('paste', paste);
  }, [place, root]);
  return { dropping, leave, over: {
    onDragOver: (event) => { if (!comesIn(event.dataTransfer)) return; event.preventDefault(); event.stopPropagation(); if (browsing) { event.dataTransfer.dropEffect = 'none'; return; } event.dataTransfer.dropEffect = 'copy'; setDropping(true); },
    onDragLeave: (event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false); },
    onDrop: (event) => {
      setDropping(false);
      if (!comesIn(event.dataTransfer)) return;
      event.preventDefault();
      event.stopPropagation();
      takeIn(event.dataTransfer, event.target as Element);
    },
  } };
}
