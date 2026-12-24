/**
 * What can be done to a thing, as a menu at the pointer: the same few things as its bar and its keys, and for one's
 * own files their name, their folder and where they are on the disk.
 */
import { ArrowUpRight, AudioLines, ExternalLink, FolderInput, FolderOpen, Images, Info, Maximize2, MessageCircle, Package, PanelsTopLeft, Pencil, Sparkles, Star, StarOff, Trash2, Undo2 } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { BUILT_IN, useLibraryIndex } from '@/lib/library';
import type { Stretch } from '@/lib/clip-stretch';
import { isPicked } from '@/lib/library-picked';
import { roleActions } from '@/lib/library-roles';
import { SAVED, savedActions, useStarredSaved } from '@/lib/saved';
import { useLibraryFavorites } from '@/lib/library';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';
import { alikeCell } from './alike';
import { looksLike, showLike } from './moments';
import { askCell } from './ask';
import { beginWith } from './begin';
import { cell } from './cell';
import { putAway, starId, useDesk, useTarget } from './desk';
import { moveEntries, useFolders } from './folders';
import { followFile, videoAt } from './follow';
import { turnInfo } from './info-open';
import { isKeptLook, letLookGo } from './kept-look';
import { askToDelete, moveFiles, putBack, renameFile, trashFiles } from './own-files';
import { showInFolder } from './reveal';
import { dropRole, kindEntry } from './role-acts';
import { openSkill } from './skill-dialog';
import { stockPath } from './stock-take';
import { stretchOf } from './stretch';
import { opens, type Thing, type ThingOf } from './things';
import { fillIn, seconds } from './words';

export const menuCell = cell<{ x: number; y: number; things: readonly Thing[] } | null>(null);

export function ThingMenu() {
  const open = menuCell.use();
  return open ? <Opened open={open} /> : null;
}

/** The words of the button that puts things in: each kind as it is said; `part`: only that of the clip is meant. */
export function putWords(things: readonly Thing[], t: (key: string) => string, part: Stretch | null = null): string {
  const [first] = things;
  if (things.length > 1 || !first) return t('libraryPage.putIn');
  if (part) return fillIn(t('libraryPage.putPartIn'), { n: seconds((part.to - part.from) * 1000, t) });
  if (first.kind === 'item' && first.item.cat === 'music') return t('libraryPage.putMusic');
  return first.kind === 'file' || first.kind === 'stock' || first.kind === 'role' || (first.kind === 'item' && (first.item.cat === 'sound' || first.item.kind === 'file')) ? t('libraryPage.putIn') : t('libraryPage.useIn');
}

function Opened({ open: { x, y, things } }: { open: { x: number; y: number; things: readonly Thing[] } }) {
  const t = useT();
  const lang = useLanguage();
  const desk = useDesk();
  const { target } = useTarget();
  const favorites = useLibraryFavorites();
  const starredFiles = useStarredSaved();
  const folders = useFolders();
  const packs = useLibraryIndex()?.groups;
  const [first] = things;
  if (!first) return null;
  const one = things.length === 1 ? first : null;
  const info: ContextMenuEntry[] = one && desk.tools ? [{ id: 'info', icon: <Info size={14} />, label: t('libraryPage.info'), shortcut: '⌘I', onSelect: () => { if (!isPicked(one.key) || things.length > 1) desk.press(one); turnInfo(true); } }] : [];
  const gone = things.flatMap((thing) => (thing.kind === 'gone' ? [thing.gone] : []));
  if (gone.length) return <ContextMenu x={x} y={y} onClose={() => menuCell.set(null)} items={[
    { id: 'back', icon: <Undo2 size={14} />, label: t('libraryPage.putBack'), onSelect: () => void putBack(gone) },
    ...(one && !gone[0]!.folder ? [{ id: 'large', icon: <Maximize2 size={14} />, label: t('libraryPage.enlarge'), shortcut: t('libraryPage.space'), onSelect: () => desk.enlarge(one) }] : []),
    ...info,
    { id: 'line', separator: true },
    { id: 'delete', icon: <Trash2 size={14} />, label: t('libraryPage.deleteForGood'), danger: true, onSelect: () => askToDelete(gone) },
  ]} />;
  const files = things.filter((thing): thing is ThingOf<'file'> => thing.kind === 'file');
  const own = files.length === things.length;
  const liked = things.filter((thing): thing is ThingOf<'liked'> => thing.kind === 'liked');
  const aside = liked.length === things.length;
  const starred = things.every((thing) => (thing.kind === 'file' || thing.kind === 'liked' ? starredFiles.has(thing.file.path) : thing.kind === 'stock' ? starredFiles.has(stockPath(thing.stock)) : favorites.includes(starId(thing) ?? '')));
  const starable = things.every((thing) => thing.kind === 'file' || thing.kind === 'liked' || thing.kind === 'stock' || starId(thing));
  const pack = one?.kind === 'item' && !one.item.group.startsWith(`${BUILT_IN}:`) ? one.item.cat !== 'media' ? packs?.[one.item.cat]?.find((group) => group.id === one.item.group) : undefined : undefined;
  const role = one?.kind === 'role' ? one.role : null;
  const like = one?.kind === 'file' && looksLike(one.file) ? one.file : null;
  const film = one && (one.kind === 'file' || one.kind === 'liked') && (videoAt(one.file) || one.file.kind === 'video') ? one.file : null;
  /* beside a film: into it, or said to the AI, as the bar at the foot has them */
  const { beside } = desk;
  const into = beside?.putWords(things) ?? null;
  const template = first.kind === 'item' && first.item.cat === 'template';
  const items: ContextMenuEntry[] = [
    ...(one && opens(one) ? [{ id: 'open', icon: <PanelsTopLeft size={14} />, label: t('libraryPage.openIt'), onSelect: () => desk.open(one) }] : []),
    ...(beside && into ? [{ id: 'put', icon: <ArrowUpRight size={14} />, label: into, onSelect: () => void desk.put(things) }] : []),
    ...(beside?.tell && first.kind !== 'skill' ? [{ id: 'tell', icon: <MessageCircle size={14} />, label: t('filmLibrary.tell'), onSelect: () => beside.tell!(things) }] : []),
    ...(beside && one && template ? [{ id: 'make', icon: <Sparkles size={14} />, label: t('filmLibrary.anew'), onSelect: () => void beginWith(desk, things) }] : []),
    ...(role && !beside ? [{ id: 'make', icon: <Sparkles size={14} />, label: t(role.kind === 'person' ? 'libraryPage.makeWho' : 'libraryPage.makeIt'), onSelect: () => void beginWith(desk, things) }] : []),
    ...(target && !beside && first.kind !== 'liked' && first.kind !== 'skill' && !template
      ? [{ id: 'put', icon: <ArrowUpRight size={14} />, label: fillIn(putWords(things, t, one?.kind !== 'file' ? null : stretchOf(one.file.path)), { film: target.name }), onSelect: () => void desk.put(things) }] : []),
    ...(film && !beside ? [{ id: 'follow', icon: <Sparkles size={14} />, label: t('libraryPage.follow'), onSelect: () => void followFile(film) }] : []),
    ...(one?.kind === 'skill' ? [{ id: 'use', icon: <Sparkles size={14} />, label: t('libraryPage.useSkill'), onSelect: () => void openSkill(one.skill, []) }] : []),
    ...(starable ? [{ id: 'star', icon: starred ? <StarOff size={14} /> : <Star size={14} />, label: t(starred ? 'assetDrawer.unstar' : 'assetDrawer.star'), onSelect: () => desk.star(things) }] : []),
    ...(one && ['file', 'item', 'stock', 'liked'].includes(one.kind) && !opens(one) ? [{ id: 'large', icon: <Maximize2 size={14} />, label: t('libraryPage.enlarge'), ...(beside ? {} : { shortcut: t('libraryPage.space') }), onSelect: () => desk.enlarge(one) }] : []),
    ...(like ? [{ id: 'seen', icon: <Images size={14} />, label: t(like.kind === 'video' ? 'libraryPage.likeClip' : 'libraryPage.likePhoto'), onSelect: () => showLike(like.path) }] : []),
    ...(one?.kind === 'item' && one.item.cat === 'music' ? [{ id: 'alike', icon: <AudioLines size={14} />, label: t('libraryPage.alike'), onSelect: () => alikeCell.set(one.item.id) }] : []),
    ...(one?.kind === 'stock' ? [{ id: 'page', icon: <ExternalLink size={14} />, label: t('libraryPage.stockPage'), onSelect: () => { window.open(one.stock.page, '_blank', 'noopener'); } }] : []),
    ...(one && ['file', 'liked', 'item', 'stock'].includes(one.kind) ? info : []),
    ...(own ? [
      { id: 'files', separator: true as const },
      ...(one && files[0] ? [{ id: 'name', icon: <Pencil size={14} />, label: t('libraryPage.rename'), onSelect: () => renameFile(files[0]!.file) }] : []),
      { id: 'move', icon: <FolderInput size={14} />, label: t('libraryPage.moveTo'), submenu: moveEntries(folders, files.map((thing) => thing.file), t) },
      ...(one && files[0] && desk.order.current.length ? [{ id: 'folder', icon: <FolderOpen size={14} />, label: t('libraryPage.openItsFolder'), onSelect: () => showInFolder(files[0]!.file.path) }] : []),
      ...(one && files[0] ? [{ id: 'reveal', icon: <FolderOpen size={14} />, label: t('exportTray.reveal'), onSelect: () => savedActions.reveal(files[0]!.file.path) }] : []),
      { id: 'gone', separator: true as const },
      { id: 'trash', icon: <Trash2 size={14} />, label: t('libraryPage.trash'), danger: true, onSelect: () => trashFiles(files.map((thing) => thing.file)) },
    ] : []),
    ...(aside ? [
      { id: 'liked-line', separator: true as const },
      ...(one && liked[0] ? [{ id: 'name', icon: <Pencil size={14} />, label: t('libraryPage.rename'), onSelect: () => renameFile(liked[0]!.file) }] : []),
      { id: 'back', icon: <FolderInput size={14} />, label: t('libraryPage.toMine'), onSelect: () => void moveFiles(liked.map((thing) => thing.file), SAVED, t('libraryKinds.files')) },
      ...(one && liked[0] ? [{ id: 'reveal', icon: <FolderOpen size={14} />, label: t('exportTray.reveal'), onSelect: () => savedActions.reveal(liked[0]!.file.path) }] : []),
      { id: 'gone', separator: true as const },
      { id: 'trash', icon: <Trash2 size={14} />, label: t('libraryPage.trash'), danger: true, onSelect: () => trashFiles(liked.map((thing) => thing.file)) },
    ] : []),
    ...(role ? [
      { id: 'role-line', separator: true as const },
      { id: 'role-name', icon: <Pencil size={14} />, label: t('libraryPage.rename'), onSelect: () => askCell.set({ title: t('libraryPage.rename'), value: role.name, action: t('libraryPage.save'), run: (name) => roleActions.change(role.id, { name }) }) },
      kindEntry(role, t),
      { id: 'role-gone', separator: true as const },
      { id: 'role-drop', icon: <Trash2 size={14} />, label: fillIn(t('libraryPage.dropRole'), { name: role.name }), danger: true, onSelect: () => void dropRole(role, t) },
    ] : []),
    ...(one?.kind === 'item' && isKeptLook(one) ? [
      { id: 'look-gone', separator: true as const },
      { id: 'look-drop', icon: <Trash2 size={14} />, label: fillIn(t('libraryPage.dropRole'), { name: one.name }), danger: true, onSelect: () => letLookGo(one) },
    ] : []),
    ...(pack && desk.tools ? [
      { id: 'pack-line', separator: true as const },
      { id: 'pack', icon: <Package size={14} />, label: fillIn(t('libraryPage.putAwayPack'), { name: pack.name[lang] ?? pack.name.en ?? pack.id }), onSelect: () => void putAway(pack.id, pack.name[lang] ?? pack.name.en ?? pack.id) },
    ] : []),
  ];
  return <ContextMenu x={x} y={y} items={items} onClose={() => menuCell.set(null)} />;
}
