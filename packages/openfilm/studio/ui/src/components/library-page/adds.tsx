/** What 添加 offers on each kind's page: the ways to bring something of that kind in, the one most people mean first. Where one is among one's files (on a board, at the websites) what is only for that place stands over them. */
import * as React from 'react';
import { FilePlus2, FolderDown, FolderInput, FolderOpen, FolderPlus, Globe, Images, Link2, Mic, Plug, SquarePen, Upload, WandSparkles } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { isMaterialKind, materialWords } from '@/i18n/materials';
import { studioHost } from '@/lib/host';
import { boardOf, folderOf, communityPack, FREE, SITES, type LibrarySpot } from '@/lib/library-kinds';
import { unfoldTo } from '@/lib/library-column';
import { relOf } from '@/lib/library-places';
import { importWord } from '@/i18n/tool-import';
import { ownPacks, type OwnPack } from '@/lib/own-packs';
import { usePrivateVoices } from '@/lib/private-voices';
import { currentSpace, spaceRoot } from '@/lib/file-spaces';
import { SAVED } from '@/lib/saved';
import { siteName, useStockSites } from '@/lib/library-stock';
import { connectService } from '@/studio';
import { CloneVoiceDialog } from '../library/CloneVoiceDialog';
import type { ContextMenuEntry } from '../ContextMenu';
import { AssetMark, ColumnMark } from './asset-marks';
import { addToOpenBoard, importedPictures, newBoard, pickingCell } from './board-put';
import { boardWord } from '@/i18n/library-boards';
import { addressCell } from './Connectors';
import { useDesk } from './desk';
import { makeMaterial, publishMaterial } from './material-cells';
import { bringMaterial, BRINGS } from './material-in';
import { awayWord, useFolders } from './folders';
import { chooseFiles, dropIn, newFolderFor } from './own-files';
import { canDescribe, describeRole, newRole, publishSubject } from './new-role';
import { useSubjectSections } from './subject-sections';
import { kindWord, subjectWord } from '@/i18n/subject-pages';
import { SUBJECT_TYPES } from '@/lib/library-roles';
import { typeLabel } from '@/i18n/subjects';
import { newBrand } from './new-brand';
import { teach } from './skill-dialog';
import { useAddSite } from './Sites';
import { useSpaceText } from '@/i18n/library-files';
import { openLink } from './web';
import { fillIn } from './words';
import type { ImportFilter } from './ImportTools';

const ImportTools = React.lazy(() => import('./ImportTools'));

/** Where files land: the folder in front of one, unless it can not be reached now; else where things land when nobody says where. */
export function useLanding(at = ''): string {
  const { top, landing } = useFolders();
  const dir = folderOf(at);
  return dir && currentSpace().contains(dir) && !top.some(({ node, own }) => own && (dir === node.dir || dir.startsWith(`${node.dir}/`)) && awayWord(own)) ? `${SAVED}/${dir}` : landing;
}

/** Invoked from the board header, empty canvas or library's Add menu. */
export function boardSources(id: string, landing: string, lang: ReturnType<typeof useLanguage>) {
  const pick = () => pickingCell.set(id);
  const fromDevice = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*,video/*';
    input.multiple = true;
    input.onchange = () => {
      const files = Array.from(input.files ?? []);
      if (files.length) void addToOpenBoard(id, importedPictures(dropIn(files, [], landing)));
    };
    input.click();
  };
  const items: ContextMenuEntry[] = [
    { id: 'pick', icon: <Images size={14} />, label: boardWord(lang, 'pick'), onSelect: pick },
    { id: 'files', icon: <FolderOpen size={14} />, label: boardWord(lang, 'fromDevice'), onSelect: fromDevice },
    { id: 'link', icon: <Link2 size={14} />, label: boardWord(lang, 'fromLink'), onSelect: () => openLink('', landing) },
  ];
  return { pick, fromDevice, items };
}

/** One's own pack of a kind, where things of one's own of that kind are kept: the first there is, made when there is none. */
export async function ownPackFor(kind: string, packs: readonly OwnPack[], name: string): Promise<string> {
  const had = packs.find((pack) => pack.kind === kind && !pack.presets);
  if (had) return had.path;
  const made = await ownPacks.create(name, kind);
  if (!made) throw new Error('pack');
  return made.path;
}

export function useAdds({ kind, at }: LibrarySpot, onImported?: (filter: ImportFilter) => void): { items: ContextMenuEntry[]; dialog: React.ReactNode } {
  const t = useT();
  const lang = useLanguage();
  const desk = useDesk();
  const { projectId } = desk;
  const landing = useLanding(kind === 'files' ? at : '');
  /* a new folder is made in the one in front, as files land there */
  const folder = kind === 'files' ? folderOf(at) : null;
  const within = folder && landing === `${SAVED}/${folder}` ? landing : spaceRoot();
  const mine = usePrivateVoices();
  const sites = useStockSites();
  const addSite = useAddSite();
  const words = useSpaceText();
  const subject = useSubjectSections().current;
  const [cloning, setCloning] = React.useState(false);
  const [importing, setImporting] = React.useState(false);
  const host = studioHost?.skills;
  const canImport = host?.commit && (host.previewFolder || host.preview);
  const tool = kind === 'skill' || kind === 'plugin' || kind === 'connector' ? kind : null;
  const title = tool === 'plugin' ? importWord(lang, 'plugin') : t(tool === 'connector' ? 'homeTools.bringConnector' : 'homeTools.bringSkill');
  const items = ((): ContextMenuEntry[] => {
    const link: ContextMenuEntry = { id: 'link', icon: <Link2 size={14} />, label: t('libraryPage.web_add'), onSelect: () => openLink() };
    const board = boardOf(at);
    const only: ContextMenuEntry[] = kind !== 'files' ? []
      : at === FREE ? [
        ...(sites ?? []).filter((site) => !site.ready && site.keysUrl).map((site) => ({ id: site.id, icon: <Globe size={14} />, label: fillIn(t('libraryPage.stockAdd'), { site: siteName(site, lang) }), note: t('libraryPage.stockAddNote'), onSelect: () => connectService(site.id) })),
      ]
      : at === SITES ? [{ id: 'site', icon: <Globe size={14} />, label: words('addSite'), onSelect: addSite }]
      : [];
    if (kind === 'files' && communityPack(at) !== null) return [];
    if (kind === 'files' && board) return boardSources(board, landing, lang).items;
    if (kind === 'files' || kind === 'fav') return [
      ...(only.length ? [...only, { id: 'line-only', separator: true as const }] : []),
      { id: 'files', icon: <FilePlus2 size={14} />, label: t('libraryPage.addFiles'), onSelect: () => void chooseFiles(false, landing) },
      ...(!folder ? [{ id: 'folder', icon: <FolderDown size={14} />, label: t('libraryPage.addFolder'), note: t('libraryPage.addFolderNote'), onSelect: () => void chooseFiles(true, landing) }] : []),
      link,
      { id: 'line', separator: true as const },
      { id: 'new', icon: <FolderPlus size={14} />, label: t('libraryPage.newFolder'), onSelect: () => newFolderFor([], within, (path) => unfoldTo(relOf(path))) },
      ...(kind === 'files' && !folder ? [{ id: 'board', icon: <ColumnMark name="board" size={14} />, label: boardWord(lang, 'fresh'), onSelect: () => void newBoard() }] : []),
      ...(kind === 'files' && !desk.tools ? [{ id: 'line-free', separator: true as const }, { id: 'free', icon: <Globe size={14} />, label: t('libraryPage.onWeb'), onSelect: () => desk.go({ kind: 'files', at: FREE }) }] : []),
    ];
    const giveSubject: ContextMenuEntry[] = [{ id: 'line-give', separator: true as const }, { id: 'publish', icon: <Upload size={14} />, label: t('homeTools.toCommunity'), onSelect: () => publishSubject(kind === 'brand' ? 'brand' : subject) }];
    if (kind === 'role') return [
      ...(subject ? [
        { id: subject, icon: <SquarePen size={14} />, label: kindWord(lang, 'create', subject), onSelect: () => newRole(subject) },
        ...(canDescribe(subject) ? [{ id: 'words', icon: <WandSparkles size={14} />, label: subjectWord(lang, 'byWords'), onSelect: () => describeRole(subject) }] : []),
      ] : SUBJECT_TYPES.map((role) => ({ id: role, icon: <AssetMark name={role} />, label: typeLabel(role, t, lang), onSelect: () => newRole(role) }))),
      ...giveSubject,
    ];
    if (kind === 'brand') return [{ id: 'brand', icon: <SquarePen size={14} />, label: t('libraryPage.newBrand'), onSelect: () => newBrand() }, ...giveSubject];
    if (kind === 'voice') return [{ id: 'clone', icon: <Mic size={14} />, label: t('libraryPage.recordVoice'), onSelect: () => setCloning(true) }];
    if (tool) {
      const options: ContextMenuEntry[] = [];
      if (tool === 'connector' && studioHost?.connectors?.add) {
        options.push({ id: 'address', icon: <Plug size={14} />, label: t('libraryPage.conAdd'), onSelect: () => addressCell.set(true) });
      }
      if (canImport) options.push({ id: 'import', icon: <FolderInput size={14} />, label: title, onSelect: () => setImporting(true) });
      if (tool === 'skill') {
        options.push({ id: 'teach', icon: <SquarePen size={14} />, label: t('libraryPage.teach'), note: t('libraryPage.teachNote'), onSelect: () => teach(desk) });
      }
      return options;
    }
    if (!isMaterialKind(kind)) return [];
    return [
      ...(BRINGS[kind] ? [
        { id: 'own', icon: <FolderInput size={14} />, label: materialWords(lang).bring[kind], onSelect: () => void bringMaterial(kind) },
        { id: 'own-folder', icon: <FolderDown size={14} />, label: t('libraryPage.addFolder'), onSelect: () => void bringMaterial(kind, true) },
      ] : []),
      { id: 'make', icon: <WandSparkles size={14} />, label: t('homeTools.createWith'), onSelect: () => makeMaterial(kind) },
      { id: 'line-give', separator: true as const },
      { id: 'publish', icon: <Upload size={14} />, label: t('homeTools.toCommunity'), onSelect: () => publishMaterial(kind) },
    ];
  })();
  if (importing && tool) return {
    items,
    dialog: <React.Suspense fallback={null}>
      <ImportTools kind={tool} title={title} onClose={() => setImporting(false)} onImported={onImported} />
    </React.Suspense>,
  };
  return { items, dialog: cloning ? <CloneVoiceDialog from="record" services={mine.services} projectId={projectId} onClose={() => setCloning(false)} onSaved={() => { setCloning(false); mine.reload(); }} /> : null };
}
