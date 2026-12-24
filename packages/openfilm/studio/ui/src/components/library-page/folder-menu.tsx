/**
 * What can be done to one of one's folders: from its row beside the files (FolderColumn), from its tile over them
 * (FolderRow) and from its page, by the button beside its name. And how it is drawn, in the colour it was given.
 */
import * as React from 'react';
import { Folder, FolderMinus, FolderOpen, FolderPlus, Folders, MoreHorizontal, Palette, Pencil, Trash2 } from 'lucide-react';
import { useT } from '@/i18n';
import { folderIsAt, unfoldFolder } from '@/lib/library-column';
import { folderOf, folderPlace, librarySpot, showLibrarySpot } from '@/lib/library-kinds';
import { FOLDER_COLORS, relOf, shelfActions, useLibraryPlaces, type FolderColor } from '@/lib/library-places';
import { savedActions } from '@/lib/saved';
import type { MediaLink } from '@/lib/workspace-resources';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';
import { newFolderFor, renameFolder, trashFolder } from './own-files';
import page from './page.module.css';

/** A folder: with others in it (`kids`), and those in sight (`open`). */
export function FolderMark({ color, kids, open, size = 16 }: { color?: FolderColor | undefined; kids?: boolean; open?: boolean; size?: number }) {
  const Shape = open ? FolderOpen : kids ? Folders : Folder;
  const drawn = color ? FOLDER_COLORS[color] : undefined;
  return <Shape size={size} strokeWidth={1.7} aria-hidden {...(drawn ? { 'data-color': color, style: { color: drawn, fill: `color-mix(in srgb, ${drawn} 28%, transparent)` } } : {})} />;
}

/** The page of a folder is where the folder is: it goes along with its new name or place, and back with the old one. What was unfolded stays so. */
export function follow(from: string, to: string): void {
  const was = relOf(from);
  folderIsAt(was, relOf(to));
  const at = librarySpot().kind === 'files' ? folderOf(librarySpot().at) : null;
  if (at !== null && (at === was || at.startsWith(`${was}/`))) showLibrarySpot({ kind: 'files', at: folderPlace(relOf(to) + at.slice(was.length)) });
}

/** Thrown away with all that is in it; one whose page it is, or of a folder in it, is taken to all of them. */
export function throwFolder(path: string): void {
  const at = folderOf(librarySpot().at);
  const was = relOf(path);
  if (at !== null && (at === was || at.startsWith(`${was}/`))) showLibrarySpot({ kind: 'files', at: '' });
  trashFolder(path);
}

export function folderEntries(t: (key: string) => string, { path, link }: { path: string; link?: MediaLink | undefined }, color: FolderColor | undefined): ContextMenuEntry[] {
  const away = Boolean(link?.missing);
  return [
    { id: 'name', icon: <Pencil size={14} />, label: t('libraryPage.rename'), onSelect: () => renameFolder(path, follow) },
    { id: 'color', icon: <Palette size={14} />, label: t('libraryPage.folderColor'), submenu: [
      ...(Object.keys(FOLDER_COLORS) as FolderColor[]).map((one) => ({ id: one, icon: <FolderMark color={one} size={14} />, label: t(`libraryPage.color_${one}`), checked: one === color, onSelect: () => void shelfActions.color(path, one) })),
      { id: 'color-line', separator: true as const },
      { id: 'none', icon: <FolderMark size={14} />, label: t('libraryPage.color_none'), checked: !color, onSelect: () => void shelfActions.color(path, null) },
    ] },
    { id: 'in', icon: <FolderPlus size={14} />, label: t('libraryPage.newFolderIn'), disabled: away, onSelect: () => newFolderFor([], path, () => unfoldFolder(relOf(path), true)) },
    { id: 'reveal', icon: <FolderOpen size={14} />, label: t('exportTray.reveal'), disabled: away, onSelect: () => savedActions.reveal(path) },
    { id: 'line', separator: true },
    { id: 'trash', icon: link ? <FolderMinus size={14} /> : <Trash2 size={14} />, danger: !link, label: t(link ? 'libraryPage.letGoOf' : 'libraryPage.trash'), onSelect: () => throwFolder(path) },
  ];
}

export function FolderMore({ path, link }: { path: string; link?: MediaLink | undefined }) {
  const t = useT();
  const { colors } = useLibraryPlaces();
  return <More items={() => folderEntries(t, { path, link }, colors[path])} />;
}
/** What more can be done with what a page is of, behind the button beside its name. */
export function More({ items }: { items: () => readonly ContextMenuEntry[] }) {
  const t = useT();
  const trigger = React.useRef<HTMLButtonElement>(null);
  const [at, setAt] = React.useState<{ x: number; y: number } | null>(null);
  return <>
    <button ref={trigger} type="button" className={page.icon} aria-label={t('libraryKinds.more')} title={t('libraryKinds.more')} aria-haspopup="menu" aria-expanded={Boolean(at)} data-library-folder-more=""
      onClick={() => { const box = trigger.current!.getBoundingClientRect(); setAt(at ? null : { x: box.left, y: box.bottom + 6 }); }}><MoreHorizontal size={16} strokeWidth={1.8} /></button>
    {at ? <ContextMenu x={at.x} y={at.y} trigger={trigger} onClose={() => setAt(null)} items={items()} /> : null}
  </>;
}
