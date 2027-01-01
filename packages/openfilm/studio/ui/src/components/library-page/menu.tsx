/**
 * What can be done to a thing, as a menu at the pointer: the same few things as its buttons and its keys, and for one's
 * own files their name, their folder and where they are on the disk.
 */
import { ArrowUpRight, AudioLines, ExternalLink, FolderInput, FolderOpen, Heart, HeartOff, Images, Maximize2, MessageCircle, Minus, Package, PanelsTopLeft, Pencil, Plus, Sparkles, Trash2, Undo2, Upload } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { useSpaceText } from '@/i18n/library-files';
import css from './info.module.css';
import { BUILT_IN, useLibraryIndex } from '@/lib/library';
import { useBoards } from '@/lib/library-boards';
import type { Stretch } from '@/lib/clip-stretch';
import { heldAs } from '@/lib/held-files';
import { skillsFor } from '@/lib/library-skills';
import { roleActions } from '@/lib/library-roles';
import { savedActions, useStarredSaved } from '@/lib/saved';
import { askShare, shareApi } from '@/lib/community-share';
import { say, sayError } from '@/lib/library-undo';
import { useLibraryFavorites } from '@/lib/library';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';
import { alikeCell } from './alike';
import { ColumnMark } from './asset-marks';
import { boardEntries, isPicture } from './board-put';
import { boardWord } from '@/i18n/library-boards';
import { looksLike, showLike } from './moments';
import { beginWith } from './begin';
import { cell } from './cell';
import { brandEntries } from './BrandInfo';
import { putAway, starId, useDesk, useTarget } from './desk';
import { publishMaterial } from './material-cells';
import { canGive } from './MaterialPublish';
import { MaterialWindows } from './MaterialWindows';
import { useStanding, worksAgain } from './standing';
import { moveEntries, useFolders } from './folders';
import { followFile, videoAt } from './follow';
import { isKeptLook, letLookGo } from './kept-look';
import { nameHere } from './naming';
import { renameFile, trashFiles } from './own-files';
import { showInFolder } from './reveal';
import { dropRole, kindEntry } from './role-acts';
import { giveEntries, isReadyMade, ReadyMenu } from './subject-menu';
import { openSkill } from './skill-dialog';
import { stockPath } from './stock-take';
import { stretchOf } from './stretch';
import { useSkills } from './Skills';
import { materialOf, opens, type Thing, type ThingOf } from './things';
import { fillIn, seconds } from './words';

/** `of`: the card, row or column it was opened from, where a name is written over; `end`: it hangs from a button, its right edge under that one's; `top`: where it ends when it has to go up from there. */
interface Menu { x: number; y: number; things: readonly Thing[]; of: Element | null; end?: boolean; top?: number; trigger?: React.RefObject<HTMLButtonElement | null>; filePanel?: boolean }
export const menuCell = cell<Menu | null>(null);

export function ThingMenu() {
  const open = menuCell.use();
  return <>{open ? <Opened open={open} /> : null}<MaterialWindows /></>;
}

/** The words of the button that puts things in: each kind as it is said; `part`: only that of the clip is meant. */
export function putWords(things: readonly Thing[], t: (key: string) => string, part: Stretch | null = null): string {
  const [first] = things;
  if (things.length > 1 || !first) return t('libraryPage.putIn');
  if (part) return fillIn(t('libraryPage.putPartIn'), { n: seconds((part.to - part.from) * 1000, t) });
  if (first.kind === 'item' && first.item.cat === 'music') return t('libraryPage.putMusic');
  return first.kind === 'file' || first.kind === 'stock' || first.kind === 'role' || (first.kind === 'item' && (first.item.cat === 'sound' || first.item.kind === 'file')) ? t('libraryPage.putIn') : t('libraryPage.useIn');
}

const NOTHING = { kind: 'none' } as unknown as Thing;
/** What waits for its review taken back from it, to be mended and given again. */
async function takeBack(work: string, t: (key: string) => string): Promise<void> {
  try { await shareApi.withdraw(work); say(t('homeTools.tookBack')); } catch { sayError(t('libraryPage.failed')); }
  void worksAgain();
}

/** Preview and similar files, file management, then trash. The inspector already has dedicated
 * controls for favorites, boards, export, Finder and choosing a project. */
function inspectorItems(items: ContextMenuEntry[], words: ReturnType<typeof useSpaceText>): ContextMenuEntry[] {
  const byId = new Map(items.map(item => [item.id, item]));
  const labels: Record<string, string> = { large: words('preview'), seen: words('similar'), folder: words('openFolder') };
  return ['large', 'seen', 'files', 'name', 'move', 'folder', 'gone', 'trash'].flatMap(id => {
    const item = byId.get(id);
    if (!item) return [];
    return [labels[id] ? { ...item, label: labels[id] } : item];
  });
}

function Opened({ open: { x, y, things, of, end, top, trigger, filePanel } }: { open: Menu }) {
  const t = useT();
  const words = useSpaceText();
  const lang = useLanguage();
  const desk = useDesk();
  const { target } = useTarget();
  const favorites = useLibraryFavorites();
  const starredFiles = useStarredSaved();
  const folders = useFolders();
  const skills = useSkills();
  const packs = useLibraryIndex()?.groups;
  const boards = useBoards();
  const [first] = things;
  const standing = useStanding(first ?? NOTHING);
  if (!first) return null;
  const one = things.length === 1 ? first : null;
  if (things.every(isReadyMade)) return <ReadyMenu x={x} y={y} things={things} {...(end ? { align: 'end' as const } : {})} {...(top === undefined ? {} : { flipTo: top })} onClose={() => menuCell.set(null)} />;
  const give = giveEntries(one, standing, t, (work) => void takeBack(work, t));
  if (one?.kind === 'brand') return <ContextMenu x={x} y={y} {...(end ? { align: 'end' as const } : {})} {...(top === undefined ? {} : { flipTo: top })} items={brandEntries(desk, one.brand, of, target ?? null, desk.order.current.length > 0, give)} onClose={() => menuCell.set(null)} />;
  const files = things.filter((thing): thing is ThingOf<'file'> => thing.kind === 'file');
  const own = files.length === things.length;
  const starred = things.every((thing) => (thing.kind === 'file' ? starredFiles.has(thing.file.path) : thing.kind === 'stock' ? starredFiles.has(stockPath(thing.stock)) : favorites.includes(starId(thing) ?? '')));
  /* one's own material is one's own already: there is nothing to add or to like of it */
  const starable = things.every((thing) => (thing.kind === 'file' ? !materialOf(thing) : thing.kind === 'stock' || starId(thing)));
  /* what is ready-made is put among one's own */
  const keeps = things.every((thing) => thing.kind !== 'file' && thing.kind !== 'stock');
  const material = one && materialOf(one);
  const canPack = own && !desk.beside && files.every(file => !materialOf(file) && ['image', 'video', 'audio'].includes(file.file.kind));
  const waits = standing?.work.state === 'reviewing' || standing?.work.pending === 'reviewing';
  const pack = one?.kind === 'item' && !one.item.group.startsWith(`${BUILT_IN}:`) ? one.item.cat !== 'media' ? packs?.[one.item.cat]?.find((group) => group.id === one.item.group) : undefined : undefined;
  const role = one?.kind === 'role' ? one.role : null;
  const like = one?.kind === 'file' && looksLike(one.file) ? one.file : null;
  const film = one?.kind === 'file' && (videoAt(one.file) || one.file.kind === 'video') ? one.file : null;
  /* beside a film: into it, out of it again, or said to the AI */
  const { beside } = desk;
  const into = beside?.putWords(things) ?? null;
  const out = one ? beside?.takeOut(one) : null;
  const template = first.kind === 'item' && first.item.cat === 'template';
  /* what can be made of one's files: the skills they are enough for, the likeliest first */
  const made = own && !filePanel && !beside && desk.tools ? skillsFor(skills.map((thing) => thing.skill), heldAs(files.map(({ file }) => ({ kind: file.kind === 'image' || file.kind === 'video' || file.kind === 'audio' ? file.kind : 'file' }))), new Date()).slice(0, 8) : [];
  const items: ContextMenuEntry[] = [
    ...(one && opens(one) && desk.order.current.length ? [{ id: 'open', icon: <PanelsTopLeft size={14} />, label: t('libraryPage.openIt'), onSelect: () => desk.open(one) }] : []),
    ...(beside && into ? [{ id: 'put', icon: <ArrowUpRight size={14} />, label: into, onSelect: () => void desk.put(things) }] : []),
    ...(out ? [{ id: 'take-out', icon: <Minus size={14} />, label: t('filmLibrary.takeOut'), onSelect: out }] : []),
    ...(beside?.tell && first.kind !== 'skill' ? [{ id: 'tell', icon: <MessageCircle size={14} />, label: t('filmLibrary.tell'), onSelect: () => beside.tell!(things) }] : []),
    ...(beside && one && template ? [{ id: 'make', icon: <Sparkles size={14} />, label: t('filmLibrary.anew'), onSelect: () => void beginWith(desk, things) }] : []),
    ...(role && !beside ? [{ id: 'make', icon: <Sparkles size={14} />, label: t(role.kind === 'person' ? 'libraryPage.makeWho' : 'libraryPage.makeIt'), onSelect: () => void beginWith(desk, things) }] : []),
    ...(target && !beside && first.kind !== 'skill' && !template
      ? [{ id: 'put', icon: <ArrowUpRight size={14} />, label: fillIn(putWords(things, t, one?.kind !== 'file' ? null : stretchOf(one.file.path)), { film: target.name }), onSelect: () => void desk.put(things) }] : []),
    ...(film && !beside ? [{ id: 'follow', icon: <Sparkles size={14} />, label: t('libraryPage.follow'), onSelect: () => void followFile(film) }] : []),
    ...(one?.kind === 'skill' ? [{ id: 'use', icon: <Sparkles size={14} />, label: t('libraryPage.useSkill'), onSelect: () => void openSkill(one.skill, []) }] : []),
    ...(made.length ? [{ id: 'made', icon: <Sparkles size={14} />, label: t(one ? 'libraryPage.makeOfIt' : 'libraryPage.makeOfThem'), submenu: made.map((skill): ContextMenuEntry => ({ id: skill.id, label: skill.look ? skill.gist : skill.title, onSelect: () => void openSkill(skill, files) })) }] : []),
    ...(starable ? [{ id: 'star', icon: keeps ? starred ? <Minus size={14} /> : <Plus size={14} /> : starred ? <HeartOff size={14} /> : <Heart size={14} />, label: t(keeps ? starred ? 'homeTools.unkeepIt' : 'homeTools.keepIt' : starred ? 'assetDrawer.unstar' : 'assetDrawer.star'), onSelect: () => desk.star(things) }] : []),
    ...(canPack ? [{ id: 'share-pack', icon: <Upload size={14} />, label: files.length > 200 ? t('publish.checkTooMany').replace('{n}', '200') : words('publishPack'),
      disabled: files.length > 200, onSelect: () => askShare(files.map(it => it.file.path), 'media') }] : []),
    ...(material && one && canGive(one) ? [waits && standing
      ? { id: 'take-back', icon: <Undo2 size={14} />, label: t('homeTools.takeBack'), onSelect: () => void takeBack(standing.work.latest, t) }
      : { id: 'publish', icon: <Upload size={14} />, label: t(standing?.work.state === 'listed' ? 'homeTools.publishNext' : 'homeTools.toCommunity'), onSelect: () => publishMaterial(material, one) }] : []),
    ...(one && ['file', 'item', 'stock'].includes(one.kind) && !opens(one) ? [{ id: 'large', icon: <Maximize2 size={14} />, label: t('libraryPage.enlarge'), ...(beside ? {} : { shortcut: t('libraryPage.space') }), onSelect: () => desk.enlarge(one) }] : []),
    ...(like ? [{ id: 'seen', icon: <Images size={14} />, label: t(like.kind === 'video' ? 'libraryPage.likeClip' : 'libraryPage.likePhoto'), onSelect: () => showLike(like.path) }] : []),
    ...(one?.kind === 'item' && one.item.cat === 'music' ? [{ id: 'alike', icon: <AudioLines size={14} />, label: t('libraryPage.alike'), onSelect: () => alikeCell.set(one.item.id) }] : []),
    ...(one?.kind === 'stock' ? [{ id: 'page', icon: <ExternalLink size={14} />, label: t('libraryPage.stockPage'), onSelect: () => { window.open(one.stock.page, '_blank', 'noopener'); } }] : []),
    ...(own ? [
      { id: 'files', separator: true as const },
      ...(one && files[0] ? [{ id: 'name', icon: <Pencil size={14} />, label: t('libraryPage.rename'), onSelect: () => renameFile(files[0]!.file, of, Boolean(material)) }] : []),
      ...(files.some(({ file }) => isPicture(file)) ? [{ id: 'board', icon: <ColumnMark name="board" size={14} />, label: boardWord(lang, 'putIn'), submenu: boardEntries(files.map(({ file }) => file), boards ?? []) }] : []),
      { id: 'move', icon: <FolderInput size={14} />, label: t('libraryPage.moveTo'), submenu: moveEntries(folders, files.map((thing) => thing.file), t) },
      ...(one && files[0] && desk.order.current.length ? [{ id: 'folder', icon: <FolderOpen size={14} />, label: t('libraryPage.openItsFolder'), onSelect: () => showInFolder(files[0]!.file.path) }] : []),
      ...(one && files[0] ? [{ id: 'reveal', icon: <FolderOpen size={14} />, label: t('exportTray.reveal'), onSelect: () => savedActions.reveal(files[0]!.file.path) }] : []),
      { id: 'gone', separator: true as const },
      { id: 'trash', icon: <Trash2 size={14} />, label: t('libraryPage.trash'), danger: true, onSelect: () => trashFiles(files.map((thing) => thing.file)) },
    ] : []),
    ...(role ? [
      { id: 'role-line', separator: true as const },
      { id: 'role-name', icon: <Pencil size={14} />, label: t('libraryPage.rename'), onSelect: () => nameHere({ of, value: role.name, run: (name) => roleActions.change(role.id, { name }) }) },
      kindEntry(role, t),
      ...give,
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
  return <ContextMenu x={x} y={y} {...(end ? { align: 'end' as const } : {})} {...(top === undefined ? {} : { flipTo: top })}
    {...(trigger ? { trigger } : {})} {...(filePanel ? { className: css.actionsMenu } : {})}
    items={filePanel ? inspectorItems(items, words) : items}
    onClose={(escape) => { menuCell.set(null); if (escape) trigger?.current?.focus(); }} />;
}
