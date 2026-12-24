/** What ＋ offers on each kind's page: the ways to bring something of that kind in, the one most people mean first. */
import * as React from 'react';
import { FilePlus2, FolderDown, FolderPlus, Globe, Link2, Mic, Plug, Shapes, SquarePen } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { studioHost } from '@/lib/host';
import { folderOf, FREE, refOf, type LibrarySpot } from '@/lib/library-kinds';
import { unfoldTo } from '@/lib/library-column';
import { relOf } from '@/lib/library-places';
import { LIKED } from '@/lib/library-kept';
import { openPlugins } from '@/lib/plugins-window';
import { ownPacks, packTitle, useOwnPacks, type OwnPack } from '@/lib/own-packs';
import { usePrivateVoices } from '@/lib/private-voices';
import { SAVED } from '@/lib/saved';
import { siteName, useStockSites } from '@/lib/library-stock';
import { connectService } from '@/studio';
import { CloneVoiceDialog } from '../library/CloneVoiceDialog';
import type { ContextMenuEntry } from '../ContextMenu';
import { addressCell } from './Connectors';
import { useDesk } from './desk';
import { awayWord, useFolders } from './folders';
import { chooseFiles, newFolderFor } from './own-files';
import { newRole } from './new-role';
import { newBrand } from './new-brand';
import { teach } from './skill-dialog';
import { openLink } from './web';
import { fillIn } from './words';

/** Where files land: the folder in front of one, unless it can not be reached now; among what is there to learn from, there; else where things land when nobody says where. */
export function useLanding(at = ''): string {
  const { top, landing } = useFolders();
  if (refOf(at) !== null) return LIKED;
  const dir = folderOf(at);
  return dir && !top.some(({ node, own }) => own && (dir === node.dir || dir.startsWith(`${node.dir}/`)) && awayWord(own)) ? `${SAVED}/${dir}` : landing;
}

/** One's own pack of a kind, where things of one's own of that kind are kept: the first there is, made when there is none. */
export async function ownPackFor(kind: string, packs: readonly OwnPack[], name: string): Promise<string> {
  const had = packs.find((pack) => pack.kind === kind && !pack.presets);
  if (had) return had.path;
  const made = await ownPacks.create(name, kind);
  if (!made) throw new Error('pack');
  return made.path;
}

/** The kinds whose own are files: music, sounds, stickers, filters (a table of colours). */
const AS_FILES: Readonly<Record<string, string>> = { music: 'libraryPage.addMusic', sound: 'libraryPage.addSound', sticker: 'libraryPage.addSticker' };

export function useAdds({ kind, at }: LibrarySpot): { items: ContextMenuEntry[]; dialog: React.ReactNode } {
  const t = useT();
  const lang = useLanguage();
  const desk = useDesk();
  const { projectId } = desk;
  const landing = useLanding(kind === 'files' ? at : '');
  /* a new folder is made in the one in front, as files land there */
  const within = kind === 'files' && folderOf(at) && landing === `${SAVED}/${folderOf(at)}` ? landing : SAVED;
  const packs = useOwnPacks();
  const mine = usePrivateVoices();
  const sites = useStockSites();
  const [cloning, setCloning] = React.useState(false);
  const community: ContextMenuEntry[] = [{ id: 'line-more', separator: true }, { id: 'community', icon: <Shapes size={14} />, label: t('libraryPage.fromCommunity'), onSelect: () => openPlugins({ line: 'assets' }) }];
  const items = ((): ContextMenuEntry[] => {
    const link: ContextMenuEntry = { id: 'link', icon: <Link2 size={14} />, label: t('libraryPage.web_add'), onSelect: () => openLink() };
    if (kind === 'files' && refOf(at) !== null) return [link, { id: 'ref', icon: <FilePlus2 size={14} />, label: t('libraryPage.addLiked'), onSelect: () => void chooseFiles(false, LIKED) }];
    if (kind === 'files' && at === FREE) return [
      ...(sites ?? []).filter((site) => !site.ready && site.keysUrl).map((site) => ({ id: site.id, icon: <Globe size={14} />, label: fillIn(t('libraryPage.stockAdd'), { site: siteName(site, lang) }), note: t('libraryPage.stockAddNote'), onSelect: () => connectService(site.id) })),
      { id: 'more-sites', icon: <Shapes size={14} />, label: t('libraryPage.fromCommunity'), onSelect: () => openPlugins({ line: 'plugins' }) },
    ];
    if (kind === 'files' || kind === 'fav') return [
      { id: 'folder', icon: <FolderDown size={14} />, label: t('libraryPage.addFolder'), note: t('libraryPage.addFolderNote'), onSelect: () => void chooseFiles(true, landing) },
      ...(studioHost?.folders?.pickFiles ? [{ id: 'files', icon: <FilePlus2 size={14} />, label: t('libraryPage.addFiles'), onSelect: () => void chooseFiles(false, landing) }] : []),
      link,
      { id: 'line', separator: true as const },
      { id: 'new', icon: <FolderPlus size={14} />, label: t('libraryPage.newFolder'), onSelect: () => newFolderFor([], within, (path) => unfoldTo(relOf(path))) },
      ...(kind === 'files' ? [{ id: 'free', icon: <Globe size={14} />, label: t('libraryPage.onWeb'), onSelect: () => desk.go({ kind: 'files', at: FREE }) }] : []),
    ];
    if (kind === 'role') return (['person', 'object', 'place'] as const).map((role) => ({ id: role, label: t(`libraryPage.new_${role}`), onSelect: () => newRole(role) }));
    if (kind === 'brand') return [{ id: 'brand', icon: <SquarePen size={14} />, label: t('libraryPage.newBrand'), onSelect: () => newBrand() }];
    if (kind === 'voice') return [{ id: 'clone', icon: <Mic size={14} />, label: t('libraryPage.recordVoice'), onSelect: () => setCloning(true) }];
    if (kind === 'skill') return [{ id: 'teach', icon: <SquarePen size={14} />, label: t('libraryPage.teach'), note: t('libraryPage.teachNote'), onSelect: () => teach(desk) }, { id: 'line-skill', separator: true as const }, { id: 'skills', icon: <Shapes size={14} />, label: t('libraryPage.fromCommunity'), onSelect: () => openPlugins({ line: 'skills' }) }];
    if (kind === 'connector' && studioHost?.connectors?.add) return [
      { id: 'address', icon: <Plug size={14} />, label: t('libraryPage.conAdd'), onSelect: () => addressCell.set(true) },
      { id: 'line-con', separator: true as const }, { id: 'plugins', icon: <Shapes size={14} />, label: t('libraryPage.fromCommunity'), onSelect: () => openPlugins({ line: 'plugins', sub: 'connectors' }) },
    ];
    if (kind === 'plugin' || kind === 'connector') return [{ id: 'plugins', icon: <Shapes size={14} />, label: t('libraryPage.fromCommunity'), onSelect: () => openPlugins({ line: 'plugins' }) }];
    const words = AS_FILES[kind];
    if (!words) return community.slice(1);
    const into = packs.find((pack) => pack.kind === kind && !pack.presets);
    return [{ id: 'own', icon: <FilePlus2 size={14} />, label: t(words), ...(into ? { note: packTitle(into, lang) } : {}), onSelect: () => void ownPackFor(kind, packs, t(`libraryPage.mine_${kind}`)).then((path) => chooseFiles(false, path)) }, ...community];
  })();
  return { items, dialog: cloning ? <CloneVoiceDialog from="record" services={mine.services} projectId={projectId} onClose={() => setCloning(false)} onSaved={() => { setCloning(false); mine.reload(); }} /> : null };
}
