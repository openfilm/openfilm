/**
 * Studio's media pane: everything at one top level called All, folders as tiles beside the files, double-click a
 * folder to go in.
 *
 * The top level is assets/ itself plus every web page of the project (its scenes). A person can make folders and
 * drag files into them. Paths are not shown: Reveal in Finder and Copy path are on the right-click menu.
 *
 * Click a file to see it: the viewer plays it and the inspector shows its facts (onSelectFile). Drag it to the
 * timeline to use it. Several are picked as files are (⌘-click, ⇧-click, a box dragged over empty space, ⌘A), to move
 * them (dragged onto a folder, or Move to) or delete them together. Any kind of file can be imported; Studio previews
 * and plays only pictures, videos, sounds and pages. Moving or renaming a file also repoints the timeline's clips (the server does it in the same
 * step), so nothing goes missing.
 *
 * The host owns the data and the changes: it passes the listing (`listing`), where pictures and sounds come from
 * (`sources`), and does each change through a callback; the listing it passes next shows the result.
 */
import React from 'react';
import { frameQueue } from '@/lib/frame-queue';
import { flushSync } from 'react-dom';
import resourceStyles from './ProjectsView.module.css';
import { mediaImportError, mediaImportMenu, mediaPickerTitle, type ImportMode } from './media-import-menu';
import { ResourceDestinationDialog } from './ResourceDestinationDialog';
import { setResourceClipboard, useResourceClipboard } from '@/lib/resource-clipboard';
import {
  ArrowUpRight,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  MoreHorizontal,
  Loader2,
  ArrowUpDown,
  BookmarkPlus,
  Layers,
  Component as ComponentIcon,
  ChevronDown,
  ChevronRight,
  Clapperboard,
  Copy,
  Check,
  Scissors,
  ClipboardPaste,
  ExternalLink,
  FolderInput,
  FolderSymlink,
  HardDriveDownload,
  Link2,
  Unlink,
  Unplug,
  FolderOpen,
  FolderPlus,
  FolderTree,
  LayoutGrid,
  List,
  ListFilter,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  AudioLines,
  MessageSquarePlus,
  X,
} from 'lucide-react';
import { LibraryIcon } from './LibraryIcon';
import { PlusButton } from './library-page/PlusAct';
import { useT } from '@/i18n';
import { saveToEntry, type OwnFolder } from '@/lib/library-places';
import { RESOURCE_TILE_SIZE, type ResourceView } from '@/lib/resource-center';
import { FileViewControl } from './FileViewControl';
import { clearResourceDrag, dragLocalMedia, dragPicture, isDragSource, setResourceDragData, type ResourceDragItem } from '@/lib/resource-drag';
import { carryLocalMedia } from '@/lib/local-media';
import { STUDIO_REF_TYPE, type StudioRef } from '@/lib/host';
import { referenceOf } from '@/lib/own-references';
import {
  formatClipDuration,
  formatFileSize,
  mediaNameMatches,
  proxyText,
  renameChangesKind,
  renamedPath,
  resourceKindOf,
  safeName,
  srcHitsAsset,
  type MediaListing,
  type MediaResult,
  type MediaSources,
  type WorkspaceResource,
  type WorkspaceResourceKind,
  type MediaLink,
} from '@/lib/workspace-resources';
import { ConfirmDialog } from './ConfirmDialog';
import { FolderArt } from './FolderArt';
import { ContextMenu, type ContextMenuEntry } from './ContextMenu';
import { CLEAR, KIND_ICON, MediaPreview, useNearViewport } from './MediaPreview';
import { useMediaImage } from '@/lib/media-queue';
import { Tooltip } from './Tooltip';
import { recycleRefusalWords, type RecycleRefusal } from '@/lib/recycle';
import { retryImage } from '@/lib/retry-image';
import { boxBetween, boxHits, boxPick, moveTargets, pickItem, type Box } from '@/lib/media-selection';
import { barLayout, type BarLayout, type BarWords } from '@/lib/media-bar';
import { byName, folderFaces } from '@/lib/media-folders';
import { inNameOrder, isMediaFileDrop, mediaDropFiles } from '@/lib/media-drop';

type Filter = 'all' | 'video' | 'image' | 'audio' | 'page' | 'other';
type SortKey = 'name' | 'time' | 'duration' | 'type';
const FILTERS: readonly Filter[] = ['all', 'video', 'image', 'audio', 'page', 'other'];
const SORTS: readonly SortKey[] = ['name', 'time', 'duration', 'type'];
/** The kinds and the orders a page round the pane picks from its own toolbar (`browser.control`). */
export const MEDIA_FILTERS = FILTERS;
export const MEDIA_SORTS = SORTS;
export type MediaFilter = Filter;
export type MediaSort = SortKey;
/** Tiles dragged inside the pane, to be moved into a folder: their paths, a line each (a name has no line break). */
const FOLDER_DRAG = 'application/x-openfilm-media';
const COPY_DRAG = 'application/x-openfilm-media-copy';
/** Files dragged in from the computer, not a tile of this pane (the browser adds a dragged picture as a file). */
const fromComputer = isMediaFileDrop;
/** The open folder per project, kept across remounts (the layout re-mounts the pane). */
const OPEN_FOLDER = new Map<string, string>();

/** Tool folders, not material: fonts. */
const HIDDEN_DIRS = [/(^|\/)fonts?(\/|$)/i];
const hiddenDir = (rel: string) => HIDDEN_DIRS.some((re) => re.test(rel));

const filterOf = (f: WorkspaceResource): Filter => (f.kind === 'mg' ? 'page' : f.kind as Filter);

/** `layout`: tiles in a grid, or rows of a list (name, length, kind). */
interface ViewState { sort: SortKey; filter: Filter; layout: 'grid' | 'list' }
/* v2: the order became "as added" by default. A view kept before it (saved whether chosen or not) keeps its filter and
   layout, not its order */
const viewKey = (projectId: string) => `openfilm.media.v2.${projectId}`;
const oldViewKey = (projectId: string) => `openfilm.media.${projectId}`;
function loadView(projectId: string): ViewState {
  try {
    const kept = window.localStorage.getItem(viewKey(projectId));
    const raw = JSON.parse(kept ?? window.localStorage.getItem(oldViewKey(projectId)) ?? 'null') as Partial<ViewState> | null;
    return {
      sort: kept && SORTS.includes(raw?.sort as SortKey) ? raw!.sort as SortKey : 'time',
      filter: FILTERS.includes(raw?.filter as Filter) ? raw!.filter as Filter : 'all',
      layout: raw?.layout === 'list' ? 'list' : 'grid',
    };
  } catch { return { sort: 'time', filter: 'all', layout: 'grid' }; }
}

type Item = { type: 'folder'; rel: string; name: string; count: number; covers: WorkspaceResource[] } | { type: 'file'; file: WorkspaceResource };

/** An import's progress, per file (its index in the import): 0..1, and where it landed once it is in. */
export type ImportProgress = (file: number, ratio: number, landed?: string) => void;
/** A file on its way in: a card of its own in the folder it goes to, its progress inside, until the listing has it. */
type Upload = { id: string; name: string; into: string; kind: WorkspaceResourceKind; ratio: number; preview?: string; landed?: string };
let uploadSeq = 0;

/** What a page round the pane can ask of it (`browser.commands`). */
export interface MediaPoolCommands { move(paths: string[], rel: string): void; chooseFiles(): void; newFolder(): void; /** a file of it named again in place */ rename(path: string): void }

export interface MediaPoolProps {
  projectId: string;
  /** The project's media and pages; null while the first listing loads (the pane stays blank). */
  listing: MediaListing | null;
  sources: MediaSources;
  /** Every clip `src` on the timeline, for the Added badge and the delete count. */
  usedSrcs?: readonly string[];
  /** The file the viewer and inspector are showing (the host owns it, so a click elsewhere can clear it). */
  selectedPath?: string | null;
  onSelectFile: (file: WorkspaceResource | null) => void;
  onFolderChange?: (path: string) => void;
  onSearchChange?: (query: string) => void;
  /**
   * Import files from the computer into `folder` (project-relative: `assets` or `assets/<sub>`), reporting each file's
   * progress 0..1 and, once it is in, where it landed. Reject with an Error whose message the pane shows (else "Upload
   * failed, please retry").
   */
  onImport: (files: File[], folder: string, onProgress: ImportProgress, mode?: ImportMode) => Promise<unknown>;
  /** Rename or move a file or folder (project-relative `from` → `to`); its clips follow. */
  onMove: (from: string, to: string) => Promise<MediaResult>;
  /**
   * What a move could not keep true, asked before it: the paths a page or script among what moves makes while it runs
   * (the rest of its links are written again by Studio). Empty: nothing to say.
   */
  onMoveCheck?: (from: string, to: string) => Promise<{ file: string; unseen: string[] }[]>;
  /** Delete a file or folder (project-relative). Its clips were already taken off (`onDropClips`). */
  onDelete: (path: string) => Promise<MediaResult>;
  /** A video's sound made a file of its own beside it (it shows up in the listing like any new file). */
  onExtractAudio?: (path: string) => Promise<MediaResult>;
  /** A picture of the project made its cover in the projects list. */
  /** Make a folder (project-relative path, its name already made safe). */
  onNewFolder: (path: string) => Promise<MediaResult>;
  /** Before deleting files, take their clips off the timeline. A string is the reason it could not. */
  onDropClips?: (paths: readonly string[]) => Promise<string | null>;
  /**
   * Show a file or folder in Finder (project-relative; `original`: where a linked one is kept). Missing: the menu has
   * no Reveal in Finder.
   */
  onReveal?: (path: string, original?: boolean) => void;
  /**
   * Media kept on this computer, picked in the system's dialog: files, or a folder (`'no-dialog'` where there is
   * none), then copied into `folder` (cloned where the disk can) or linked where it is kept, a NAS or another disk
   * (`onBring`, resolving where each landed). Without them, Upload sends files picked in the browser.
   */
  onPick?: (title: string, folder: boolean) => Promise<string[] | 'no-dialog'>;
  /* `auto`: as it takes least room (a clone or a second name for the file; big media on another disk stays there, linked) */
  onBring?: (paths: string[], folder: string, mode: ImportMode | 'auto') => Promise<string[]>;
  /** A link pointed at where its media is now (the person picks it), or copied into the project in its place. */
  onRelink?: (path: string, folder: boolean) => Promise<MediaResult>;
  onCollect?: (path: string) => Promise<MediaResult>;
  /** How many of the project's media cannot be found, and the way to say where they are now (a folder is picked). */
  missing?: number;
  onFindMissing?: () => void;
  /** Files kept to use again in any project (lib/saved): the file menu's "Add to Saved". */
  onSave?: (files: WorkspaceResource[], into: string) => void;
  /** Where "Save to" can put them: the person's folders (lib/library-places). */
  saveFolders?: readonly OwnFolder[];
  /** What the top folder is called (a place of the shelf); Saved's or the project's own name without it. */
  rootName?: string;
  /**
   * Which library the pane shows, the project's media or Saved (the person's own, for every project), and the button
   * beside Upload that switches between them. Both are the same pane: upload, folders, views, filters, sort, rename,
   * move, delete, drag onto the timeline.
   */
  scope?: 'project' | 'saved';
  onScope?: (next: 'project' | 'saved') => void;
  /** The words a service was asked for a file with (studio/server/media-made.mjs): a search finds it by them too. */
  wordsOf?: (file: WorkspaceResource) => string | undefined;
  /**
   * Every version of the thing a file is one of, by path, the oldest first (alone: none). Versions in one folder show
   * as one tile, the newest, counted; the one picked or pointed at shows in its place (the inspector lists them all).
   */
  versionsOf?: (file: WorkspaceResource) => readonly string[] | undefined;
  /** Allow this location to link media kept elsewhere. */
  links?: boolean;
  /**
   * The app around Studio has a chat (lib/host.ts `refer`): a file as a reference in it. With it the file menu has
   * "Reference in chat", and a dragged file carries the reference too (STUDIO_REF_TYPE), for the chat to take.
   */
  fileRef?: (file: WorkspaceResource) => StudioRef;
  onRefer?: (ref: StudioRef) => void;
  /**
   * The Saved file menu can make a project copy with its metadata and reference that copy.
   * Dragging to chat directly references the original at its location.
   */
  onReferFile?: (file: WorkspaceResource) => void;
  /** Open this file's folder, scroll to its tile and optionally highlight it once. */
  reveal?: { path: string; seq: number; highlight?: boolean; folder?: boolean; done?: boolean } | null;
  onRevealed?: (seq: number) => void;
  shown?: boolean;
  /** The file a pill hovered in the app's chat points at: its tile lit while it is. */
  litPath?: string | null;
  /**
   * Put a file on the timeline, at the playhead on the targeted track or at the end of the main one (Enter on the file
   * picked; dragging it there is the usual way).
   */
  onAdd?: (file: WorkspaceResource) => void;
  /** more ways to bring something in, after those from this computer: the person's other projects */
  moreImports?: ContextMenuEntry[] | undefined;
  /** A tile's words of its own (the chat's Assets: "Library" on the film's files that came from it), else its kind. */
  badgeOf?: (file: WorkspaceResource) => string | undefined;
  /** The full library uses this same browser, with its own navigation and organization actions. */
  browser?: {
    explorer?: { history?: { canBack: boolean; canForward: boolean; go: (step: number) => void }; title?: string; icon?: React.ReactNode; onUp: () => void; canUp?: boolean; tools?: React.ReactNode; leading?: React.ReactNode; hideItems?: boolean; onNewFolder?: () => void; onConnect?: () => void;
      /** the other places it could show, as a menu off a chevron after the way's first word (the library's folders) */
      rootMenu?: ContextMenuEntry[] };
    folderMenu?: (rel: string) => ContextMenuEntry[];
    deferPreview?: boolean;
    browseFolders?: (path: string) => Promise<string[]>;
    transfer?: (paths: string[], into: string, mode: 'copy' | 'link') => Promise<string[]>;
    flat?: boolean;
    /** A recursive file view that still accepts imports, paste and new folders at its root. */
    overview?: boolean;
    /** When the host supplies the viewer, step through the files in the order on screen. */
    ordered?: React.MutableRefObject<readonly WorkspaceResource[]>;
    /** Virtual collections have no writable folder for imports or an empty-space menu. */
    gathered?: boolean;
    /** another project's media, shown from this one (its id): a file dragged out says so, and is copied in as it lands */
    fromProject?: string;
    /** Virtual folders supplied by the host, listed before the files. */
    gatheredFolders?: readonly string[];
    /** a folder opened (a double click, Enter) where it is, not in the pane (a gathering place's) */
    openFolder?: (rel: string) => void;
    recent?: boolean;
    descending?: boolean;
    tileMin?: number;
    /** set by the pane: its own commands, for buttons drawn outside it */
    commands?: React.RefObject<MediaPoolCommands | null>;
    /** the order, the kind shown and the search, picked on a toolbar of the page round the pane (the desktop's library
        page): followed by the pane, whose own bar is then not drawn */
    control?: { sort: SortKey; filter: Filter; query: string };
    display?: { value: ResourceView; onChange: (view: ResourceView) => void };
    empty?: { title: string; body?: string; canImport?: boolean };
    /** tiles of one size, whatever room is left (the Library's page: its side opening does not grow them) */
    fixed?: boolean;
    onOpen?: (file: WorkspaceResource) => void;
    folder?: { path: string; seq: number };
    onFolder?: (path: string) => void;
    onSelection?: (files: WorkspaceResource[]) => void;
    /** A draft can keep checked items across several locations. */
    check?: (file: WorkspaceResource) => boolean;
    onCheck?: (file: WorkspaceResource, sources: MediaSources) => void;
    emptyContent?: React.ReactNode;
    importItems?: ContextMenuEntry[];
    dropMode?: ImportMode | 'ask';
    prepareImport?: (names: string[]) => Promise<ImportMode | null>;
    /** what right-clicking files offers (and the folders picked with them, by their place under the top) */
    menu?: (files: WorkspaceResource[], folders?: string[]) => ContextMenuEntry[];
    protectedPath?: (path: string) => boolean;
    protectedEntry?: (path: string) => boolean;
    isLinkEntry?: (path: string) => boolean;
    onCount?: (count: number) => void;
    badge?: (file: WorkspaceResource) => string | undefined;
  };
}

/**
 * What stands round the pane where it has more to do with what is picked in it than the pane itself (the Library beside a
 * film that is only played): `onSelection`: the files picked, one after another; `used`: those the film plays; `put`:
 * how they go into it, all of them in one go.
 */
export const PoolBeside = React.createContext<{
  onSelection?: ((files: readonly WorkspaceResource[]) => void) | undefined;
  used?: readonly string[] | undefined;
  put?: ((files: readonly WorkspaceResource[]) => void) | undefined;
  commands: React.RefObject<PoolCommands | null>;
} | null>(null);
export interface PoolCommands { /** nothing is picked any more */ letGo: () => void; /** where their pictures are */ sources: MediaSources }

const NONE_USED: readonly string[] = [];

export function MediaPool({
  projectId,
  listing: media,
  sources,
  usedSrcs: usedHere,
  selectedPath,
  onSelectFile,
  onFolderChange, onSearchChange,
  onImport,
  onMove,
  onMoveCheck,
  onDelete,
  onExtractAudio,
  onNewFolder,
  onDropClips,
  onReveal,
  onPick,
  onBring,
  onRelink,
  onCollect,
  missing = 0,
  onFindMissing,
  onSave,
  saveFolders = [],
  rootName,
  scope = 'project',
  onScope,
  wordsOf,
  versionsOf,
  links = true,
  fileRef,
  onRefer,
  onReferFile,
  reveal,
  onRevealed,
  shown = true,
  litPath,
  onAdd,
  moreImports,
  browser,
  badgeOf,
}: MediaPoolProps) {
  const t = useT();
  const clipboard = useResourceClipboard();
  const [transferring, setTransferring] = React.useState(false);
  const [transferTarget, setTransferTarget] = React.useState<{ paths: string[]; mode: 'copy' | 'link' } | null>(null);
  const [view, setView] = React.useState<ViewState>(() => loadView(projectId));
  /** The open folder, relative to assets/ ('' is All). */
  const [at, setAtState] = React.useState(() => OPEN_FOLDER.get(projectId) ?? '');
  const [folderHistory, setFolderHistory] = React.useState({ entries: [''], index: 0 });
  const setAt = React.useCallback((rel: string) => {
    OPEN_FOLDER.set(projectId, rel); setAtState(rel); browser?.onFolder?.(rel);
    setFolderHistory(old => old.entries[old.index] === rel ? old : { entries: [...old.entries.slice(0, old.index + 1), rel], index: old.index + 1 });
  }, [projectId, browser?.onFolder]);
  const folderBack = (step: number) => {
    const index = Math.max(0, Math.min(folderHistory.entries.length - 1, folderHistory.index + step));
    const rel = folderHistory.entries[index]!;
    setFolderHistory(old => ({ ...old, index })); OPEN_FOLDER.set(projectId, rel); setAtState(rel); browser?.onFolder?.(rel); setQuery(''); setPicked([]);
  };
  const [query, setQuery] = React.useState('');
  /* picked on the page's own toolbar (browser.control) */
  const control = browser?.control;
  React.useEffect(() => { if (control) setView((v) => (v.sort === control.sort && v.filter === control.filter ? v : { ...v, sort: control.sort, filter: control.filter })); }, [control?.sort, control?.filter]);
  React.useEffect(() => { if (control) setQuery(control.query); }, [control?.query]);
  /** What is picked: files and folders by their project-relative path (lib/media-selection). */
  const [picked, setPicked] = React.useState<string[]>(() => (selectedPath ? [selectedPath] : []));
  /** The one clicked last: where a ⇧-click's run starts. */
  const anchor = React.useRef<string | null>(selectedPath ?? null);
  const keyboardPick = React.useRef<string | null>(null);
  const [renaming, setRenaming] = React.useState<string | null>(null);
  const [creating, setCreating] = React.useState(false);
  const [menu, setMenu] = React.useState<{ x: number; y: number; flipTo?: number; items: ContextMenuEntry[]; dense?: boolean } | null>(null);
  const [confirm, setConfirm] = React.useState<{ targets: { path: string; folder: boolean }[]; name: string } | null>(null);
  const [uploads, setUploads] = React.useState<Upload[]>([]);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [dropTarget, setDropTarget] = React.useState<string | null>(null);
  const [osDrag, setOsDrag] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const inSaved = scope === 'saved';
  /* the project's other files (outside the media: what an agent made beside the film), shown when asked, as a file
     manager shows hidden files (River, 2026-12-02: "有点像windows查看隐藏文件那样"); kept per project on this computer */
  const othersKey = `openfilm.media.projectFiles.${projectId}`;
  const [showOthers, setShowOthers] = React.useState(() => { try { return localStorage.getItem(othersKey) === '1'; } catch { return false; } });
  React.useEffect(() => { try { setShowOthers(localStorage.getItem(othersKey) === '1'); } catch { /* as it is */ } }, [othersKey]);
  const keepOthers = React.useCallback((on: boolean) => {
    setShowOthers(on);
    try { localStorage.setItem(othersKey, on ? '1' : '0'); } catch { /* this time only */ }
  }, [othersKey]);
  React.useLayoutEffect(() => {
    if (browser?.folder) { OPEN_FOLDER.set(projectId, browser.folder.path); setAtState(browser.folder.path); setQuery(''); setPicked([]); }
  }, [browser?.folder, setAt]);
  React.useLayoutEffect(() => { onFolderChange?.(at); }, [at, onFolderChange]);
  React.useEffect(() => { onSearchChange?.(query); }, [query, onSearchChange]);
  React.useEffect(() => { setQuery(''); }, [scope]);
  const round = React.useContext(PoolBeside);
  /* a film that is only played says none itself */
  const usedSrcs = usedHere?.length ? usedHere : round?.used ?? NONE_USED;
  /* the top folder: All of the project's media, or Saved */
  const topName = rootName ?? (inSaved ? t('saved.title') : t('media.filter_all'));

  React.useEffect(() => { setView(loadView(projectId)); setAtState(OPEN_FOLDER.get(projectId) ?? ''); setPicked([]); }, [projectId]);
  /* the file the viewer shows is the host's: the one clicked last, when it is a file. One shown from elsewhere (a click
     on the timeline let it go, the chat pointed at one) is then all that is picked */
  const sentPath = React.useRef(selectedPath ?? null);
  const showFile = React.useCallback((file: WorkspaceResource | null) => {
    sentPath.current = file?.path ?? null;
    onSelectFile(file);
  }, [onSelectFile]);
  React.useEffect(() => {
    if ((selectedPath ?? null) === sentPath.current) return;
    sentPath.current = selectedPath ?? null;
    setPicked(selectedPath ? [selectedPath] : []);
    anchor.current = selectedPath ?? null;
  }, [selectedPath]);
  React.useEffect(() => {
    try { window.localStorage.setItem(viewKey(projectId), JSON.stringify(view)); } catch { /* per-viewer only */ }
  }, [projectId, view]);

  const root = media?.dir ?? 'assets';
  const assetRel = React.useCallback((path: string) => (path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path), [root]);
  /** Under assets/ (not one of the project's own pages, which are shown at the top). */
  const inMedia = React.useCallback((path: string) => path.startsWith(`${root}/`), [root]);
  /* the project's files: in the pane under `:` and their folder in the project (`:output/a.png`, at its top `:a.md`),
     a place no folder of the media can be (a name has no `:`) */
  const othersCount = inSaved ? 0 : media?.others?.length ?? 0;
  const othersOn = showOthers && othersCount > 0;
  const projectBase = root === 'assets' ? '' : root.replace(/\/?assets$/, '');
  const projectPath = (key: string) => projectBase && key.startsWith(`${projectBase}/`) ? key.slice(projectBase.length + 1) : key;
  const otherRel = React.useMemo(() => new Map((othersOn ? media?.others ?? [] : []).map((f) => [f.path, `:${f.dir ? `${f.dir}/` : ''}${f.name}`])), [othersOn, media]);
  const otherFolderRel = React.useMemo(() => new Map((othersOn ? media?.otherDirs ?? [] : []).map((d) => [projectBase ? `${projectBase}/${d}` : d, `:${d}`])), [othersOn, media, projectBase]);
  /** Where a file or folder is in the pane (a page: null, it is at the top). */
  const relOf = React.useCallback((path: string) => (inMedia(path) ? assetRel(path) : otherRel.get(path) ?? otherFolderRel.get(path) ?? null), [inMedia, assetRel, otherRel, otherFolderRel]);
  /** A folder of the pane as the project names it ('' the media's top). */
  const folderPathOf = React.useCallback((rel: string) => (rel.startsWith(':') ? (projectBase ? `${projectBase}/${rel.slice(1)}` : rel.slice(1)) : rel ? `${root}/${rel}` : root), [root, projectBase]);
  const relDir = (rel: string) => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');

  const allFiles = React.useMemo(() => {
    if (!media) return null;
    /* every file, of any kind: a document or a model is material too (the agent can make a film of it); Studio
       plays and previews only pictures, videos, sounds and pages */
    const files = media.files.filter((f) => !hiddenDir(relDir(assetRel(f.path))));
    return [...media.pages, ...files, ...(othersOn ? media.others ?? [] : [])];
  }, [media, assetRel, othersOn]);

  // A physical folder searches its descendants; Home and smart views search their own full result set.
  const scopedFiles = React.useMemo(() => browser?.explorer && !browser.flat && at
    ? allFiles?.filter(file => file.path.startsWith(`${folderPathOf(at)}/`)) ?? null : allFiles,
  [allFiles, folderPathOf, at, Boolean(browser?.explorer), browser?.flat]);

  /* every folder under assets/ but a tool's (fonts) */
  const folders = React.useMemo(() => (media ? [...media.dirs.filter((dir) => !hiddenDir(dir)), ...(othersOn ? (media.otherDirs ?? []).map((d) => `:${d}`) : [])] : []), [media, othersOn]);

  /* versions of one thing shown together are one tile: the one picked or pointed at, else the newest */
  const revealing = reveal && !reveal.done ? reveal.path : null;
  const stacked = React.useCallback((files: WorkspaceResource[]) => {
    /** how many versions each tile shown stands for */
    const counts = new Map<string, number>();
    if (!versionsOf) return { files, counts };
    const here = new Set(files.map((f) => f.path));
    const wanted = (path: string) => picked.includes(path) || path === selectedPath || path === revealing || path === litPath;
    const kept = files.filter((f) => {
      const together = (versionsOf(f) ?? []).filter((path) => here.has(path));
      if (together.length < 2) return true;
      const face = together.find(wanted) ?? together[together.length - 1];
      if (face === f.path) counts.set(f.path, together.length);
      return face === f.path;
    });
    return { files: kept, counts };
  }, [versionsOf, picked, selectedPath, revealing, litPath]);

  const listed = React.useMemo((): { items: Item[]; counts: ReadonlyMap<string, number> } | null => {
    if (!allFiles) return null;
    const q = query.trim();
    const compare = (a: WorkspaceResource, b: WorkspaceResource) => {
      /* as added: the oldest first, what comes in goes last */
      if (view.sort === 'time') return (a.addedMs ?? a.mtimeMs) - (b.addedMs ?? b.mtimeMs) || byName(a.name, b.name);
      if (view.sort === 'duration') return (b.durationMs ?? -1) - (a.durationMs ?? -1);
      if (view.sort === 'type') return filterOf(a).localeCompare(filterOf(b)) || a.name.localeCompare(b.name);
      return byName(a.name, b.name);
    };
    // The file manager offers both directions. Other pools keep the default for each column.
    const order = browser?.descending !== undefined && browser.descending !== (view.sort === 'duration')
      ? (a: WorkspaceResource, b: WorkspaceResource) => compare(b, a) : compare;
    /* searching or showing one kind looks through every folder at once */
    const said = (f: WorkspaceResource, of?: (file: WorkspaceResource) => string | undefined) => Boolean(q && of && mediaNameMatches(of(f) ?? '', q));
    if (q || view.filter !== 'all' || browser?.flat || browser?.overview) {
      const found = stacked((scopedFiles ?? [])
        .filter((f) => (view.filter === 'all' || filterOf(f) === view.filter) && (mediaNameMatches(f.name, q) || said(f, wordsOf)))
        .sort(browser?.recent ? (a, b) => (b.addedMs ?? b.mtimeMs) - (a.addedMs ?? a.mtimeMs) : order));
      /* a gathering place's own folders first, as a folder's are */
      const gathered = (browser?.gatheredFolders ?? []).map((rel) => ({ type: 'folder' as const, rel, name: rel.split('/').pop()!, count: 0, covers: [] })).sort((a, b) => byName(a.name, b.name));
      return { items: [...gathered, ...found.files.map((file) => ({ type: 'file' as const, file }))], counts: found.counts };
    }
    /* the project's pages are at the top; a page put in a folder is in its folder */
    const here = stacked(allFiles.filter((f) => { const rel = relOf(f.path); return rel != null ? relDir(rel) === at : at === ''; }).sort(order));
    /* the folders here, what each holds and its cover (lib/media-folders) */
    const sub = folderFaces(allFiles, folders, at, relOf).map((face) => ({ type: 'folder' as const, ...face, name: face.name.replace(/^:/, '') }));
    /* the media first, the project's files after them: their folders, then their files */
    const all: Item[] = [...sub, ...here.files.map((file) => ({ type: 'file' as const, file }))];
    const theirs = (item: Item) => (item.type === 'folder' ? item.rel.startsWith(':') : otherRel.has(item.file.path));
    return { items: [...all.filter((item) => !theirs(item)), ...all.filter((item) => theirs(item) && item.type === 'folder'), ...all.filter((item) => theirs(item) && item.type === 'file')], counts: here.counts };
  }, [allFiles, scopedFiles, folders, at, query, view, relOf, otherRel, wordsOf, stacked, browser?.flat, browser?.overview, browser?.recent, browser?.descending, browser?.gatheredFolders]);
  const items = listed?.items ?? null;
  React.useLayoutEffect(() => {
    if (browser?.ordered) browser.ordered.current = items?.flatMap(item => item.type === 'file' ? [item.file] : []) ?? [];
  }, [items, browser?.ordered]);
  const stackCounts = listed?.counts;
  const addedPaths = React.useMemo(() => {
    const used = [...new Set(usedSrcs)];
    return new Set(used.length ? (items ?? []).flatMap((item) =>
      item.type === 'file' && used.some((src) => srcHitsAsset(src, item.file.path)) ? [item.file.path] : [],
    ) : []);
  }, [items, usedSrcs]);
  React.useEffect(() => { browser?.onCount?.(items?.length ?? 0); }, [items?.length, browser?.onCount]);
  const entryProtected = (path: string) => (browser?.protectedEntry ?? browser?.protectedPath)?.(path) ?? false;

  /* a file asked to be shown: its folder opened (pages are at the top), a search or a filter that hides it let go */
  const gridRef = React.useRef<HTMLDivElement>(null);
  const moreRef = React.useRef<HTMLDivElement>(null);
  const [renderCount, setRenderCount] = React.useState(160);
  React.useEffect(() => { setRenderCount(160); }, [query, view.filter, view.sort, at, browser?.folder]);
  React.useEffect(() => {
    if (!moreRef.current || !gridRef.current || renderCount >= (items?.length ?? 0)) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setRenderCount(count => count + 160);
    }, { root: gridRef.current, rootMargin: '240px' });
    observer.observe(moreRef.current);
    return () => observer.disconnect();
  }, [renderCount, items?.length]);
  /* A folder pill opens the folder itself, including an empty or linked one. */
  React.useEffect(() => {
    if (!reveal?.folder || reveal.done || !shown || inSaved) return;
    const mediaFolder = reveal.path.startsWith('assets/');
    if (!mediaFolder) keepOthers(true);
    setQuery('');
    setView(v => v.filter === 'all' ? v : { ...v, filter: 'all' });
    setPicked([]);
    setAt(mediaFolder ? reveal.path.slice('assets/'.length) : `:${reveal.path}`);
    onRevealed?.(reveal.seq);
  }, [reveal, shown, inSaved, keepOthers, setAt, onRevealed]);
  const revealFile = reveal && !reveal.folder && !reveal.done ? allFiles?.find((f) => f.path === reveal.path) : undefined;
  const revealFilter = revealFile ? filterOf(revealFile) : null;
  const revealFolder = revealFile ? relDir(relOf(revealFile.path) ?? '') : '';
  /* one of the project's files asked to be shown (a link to it in the chat): they are shown */
  React.useEffect(() => {
    if (reveal && !reveal.done && !othersOn && media?.others?.some((f) => f.path === reveal.path)) keepOthers(true);
  }, [reveal, othersOn, media, keepOthers]);
  const [flash, setFlash] = React.useState<{ path: string; seq: number } | null>(null);
  const scrolled = React.useRef<number | null>(null);
  React.useEffect(() => {
    if (!reveal || !shown || !revealFilter) return;
    setQuery('');
    setView((v) => (v.filter === 'all' || v.filter === revealFilter ? v : { ...v, filter: 'all' }));
    setAt(revealFolder);
  }, [reveal, revealFilter, revealFolder, setAt, shown]);
  React.useEffect(() => {
    if (!reveal || !revealFilter || !shown || scrolled.current === reveal.seq || query || at !== revealFolder
      || (view.filter !== 'all' && view.filter !== revealFilter)) return;
    const tile = gridRef.current?.querySelector(`[data-media-path="${CSS.escape(reveal.path)}"]`);
    /* An explicit reveal may land beyond the tiles loaded by scrolling. */
    if (!tile && items && items.length > renderCount) {
      const index = items.findIndex((item) => item.type === 'file' && item.file.path === reveal.path);
      if (index >= renderCount) setRenderCount(index + 1);
      return;
    }
    if (!tile?.getClientRects().length) return;
    scrolled.current = reveal.seq;
    tile.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (reveal.highlight) setFlash(reveal);
    onRevealed?.(reveal.seq);
  }, [reveal, revealFilter, revealFolder, shown, query, at, view.filter, items, renderCount, onRevealed]);
  React.useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(null), 1600);
    return () => window.clearTimeout(timer);
  }, [flash]);

  /* the open folder went away (deleted, renamed outside): back to All */
  React.useEffect(() => {
    if (at.startsWith(':')) { if (!othersOn || (media && !media.otherDirs?.includes(at.slice(1)))) setAt(''); return; }
    if (at && media && !media.loading && (!media.scannedDirs || media.scannedDirs.includes(at)) && !media.dirs.includes(at)) setAt('');
  }, [at, media, setAt, othersOn]);

  const folderPath = folderPathOf;
  /* the project files' switch: how many there are said in its tip only, no count on its mark, which would draw the eye
     from the media (River, 2026-12-02) */
  const othersLabel = othersOn ? t('media.projectFilesHide') : t('media.projectFilesShow').replace('{n}', String(othersCount));
  const othersMark = (size: number) => <FolderTree size={size} />;
  const toggleOthers = () => { const next = !othersOn; keepOthers(next); if (!next && at.startsWith(':')) setAt(''); };
  /* a folder opened: in the pane, or where it is (a gathering place's: browser.openFolder) */
  const openFolder = (rel: string) => { setPicked([]); if (browser?.openFolder) browser.openFolder(rel); else setAt(rel); };
  const readOnly = Boolean(browser?.protectedPath?.(folderPath(at)));
  /* another project's, looked through beside a film: its name stands over it, and nothing is brought into it */
  const guest = Boolean(round) && readOnly;
  const keyOf = React.useCallback((item: Item) => (item.type === 'folder' ? folderPathOf(item.rel) : item.file.path), [folderPathOf]);
  /* the items as shown, by key: a ⇧-click's run goes along them */
  const order = React.useMemo(() => (items ?? []).map(keyOf), [items, keyOf]);
  const itemByKey = React.useMemo(() => new Map((items ?? []).map((item) => [keyOf(item), item])), [items, keyOf]);
  /* what is picked and shown: a search or another folder hides the rest, and what is hidden is not acted on */
  const chosen = React.useMemo(() => picked.filter((key) => itemByKey.has(key)), [picked, itemByKey]);
  /** The folder an item is in ('' the top, where the pages are shown). */
  const hereOf = (key: string) => { const rel = relOf(key); return rel != null ? relDir(rel) : ''; };

  const importFiles = async (given: File[], intoRel = at) => {
    if (!given.length) return;
    const list = inNameOrder(given);
    if (browser?.protectedPath?.(folderPath(intoRel))) { setNotice(t('assetLibrary.externalReadOnly')); return; }
    const mode = browser?.prepareImport ? await browser.prepareImport(list.map(file => file.name)) : undefined;
    if (mode === null) return;
    setNotice(null);
    /* a card each, at once, where it goes: a picture shows itself while it is sent */
    const batch: Upload[] = list.map((file) => {
      const kind = resourceKindOf(file.name);
      return { id: `upload-${++uploadSeq}`, name: file.name, into: intoRel, kind, ratio: 0, ...(kind === 'image' ? { preview: URL.createObjectURL(file) } : {}) };
    });
    setUploads((all) => [...all, ...batch]);
    try {
      /* into the open folder (the top of assets/ unless the person went into one), or the folder they were dropped on */
      await onImport(list, folderPath(intoRel), (i, ratio, landed) => {
        const id = batch[i]?.id;
        setUploads((all) => all.map((u) => (u.id === id ? { ...u, ratio, ...(landed ? { landed } : {}) } : u)));
      }, mode);
    } catch (e) {
      setNotice(e instanceof Error && e.message ? e.message : t('assets.uploadFailed'));
      /* what did not get in goes; what did stays until the listing has it */
      dropUploads((u) => batch.some((b) => b.id === u.id) && !u.landed);
    }
  };
  /**
   * Media on this computer, picked in the system's dialog, copied in or linked where it is kept (a NAS): a card each
   * while it comes. Where there is no dialog, an import is the browser's pick.
   */
  const bringFrom = async (mode: ImportMode, folder: boolean, intoRel = at) => {
    if (browser?.protectedPath?.(folderPath(intoRel))) { setNotice(t('assetLibrary.externalReadOnly')); return; }
    if (!onPick || !onBring) { inputRef.current?.click(); return; }
    setNotice(null);
    let paths: string[] | 'no-dialog';
    try { paths = await onPick(t(mediaPickerTitle(mode, folder)), folder); }
    catch (error) { setNotice(mediaImportError(t, error)); return; }
    if (paths === 'no-dialog') { if (mode === 'copy' && !folder) inputRef.current?.click(); else setNotice(t('media.noDialog')); return; }
    paths = inNameOrder(paths);
    const batch: Upload[] = paths.map((path) => {
      const name = path.split(/[\\/]/).filter(Boolean).pop() ?? path;
      return { id: `upload-${++uploadSeq}`, name, into: intoRel, kind: folder ? 'other' : resourceKindOf(name), ratio: -1 };
    });
    setUploads((all) => [...all, ...batch]);
    for (const [i, path] of paths.entries()) {
      const id = batch[i]!.id;
      try {
        // eslint-disable-next-line no-await-in-loop
        const [landed] = await onBring([path], folderPath(intoRel), mode);
        setUploads((all) => all.map((u) => (u.id === id ? { ...u, ratio: 1, ...(landed ? { landed } : {}) } : u)));
      } catch (e) {
        setNotice(mediaImportError(t, e));
        dropUploads((u) => u.id === id);
      }
    }
  };
  /** Take cards away (a picture's preview let go with them). */
  const dropUploads = React.useCallback((gone: (u: Upload) => boolean) => {
    setUploads((all) => {
      if (!all.some(gone)) return all;
      for (const u of all) if (gone(u) && u.preview) URL.revokeObjectURL(u.preview);
      return all.filter((u) => !gone(u));
    });
  }, []);
  const uploadsRef = React.useRef(uploads);
  uploadsRef.current = uploads;
  /* a card gives way to the file once the listing has it (or a while after it landed, if it never shows here); what
     came in is selected and scrolled to, so it is found among many */
  React.useEffect(() => {
    if (!media) return;
    const have = new Set([...media.files.map((f) => f.path), ...media.dirs.map((d) => `${media.dir}/${d}`), ...(media.others ?? []).map((f) => f.path)]);
    const arrived = uploadsRef.current.flatMap((u) => (u.landed && have.has(u.landed) ? [u.landed] : []));
    dropUploads((u) => Boolean(u.landed && have.has(u.landed)));
    if (!arrived.length) return undefined;
    setPicked(arrived);
    anchor.current = arrived[arrived.length - 1]!;
    const frame = requestAnimationFrame(() => {
      gridRef.current?.querySelector(`[data-media-key="${CSS.escape(arrived[arrived.length - 1]!)}"]`)?.scrollIntoView({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [media, dropUploads]);
  const landedCount = uploads.filter((u) => u.landed).length;
  React.useEffect(() => {
    if (!landedCount) return undefined;
    const timer = window.setTimeout(() => dropUploads((u) => Boolean(u.landed)), 5000);
    return () => window.clearTimeout(timer);
  }, [landedCount, dropUploads]);
  React.useEffect(() => () => { for (const u of uploadsRef.current) if (u.preview) URL.revokeObjectURL(u.preview); }, []);
  /** Files on their way into a folder or one inside it: their progress together, for its cover. */
  const progressInto = (rel: string) => {
    const going = uploads.filter((u) => u.into === rel || u.into.startsWith(`${rel}/`));
    return going.length ? going.reduce((sum, u) => sum + Math.max(0, u.ratio), 0) / going.length : undefined;
  };

  /* read when a move or rename settles: the file picked may have changed while it was on its way */
  const selectedRef = React.useRef(selectedPath);
  selectedRef.current = selectedPath;
  /* a page (or a folder with one) whose code makes paths while it runs: those cannot be rewritten, so it is asked first */
  const [moveAsk, setMoveAsk] = React.useState<{ paths: string[]; intoRel: string; unseen: { file: string; unseen: string[] }[] } | null>(null);
  /** Move files and folders into a folder (`intoRel` under assets/, '' its top), one after another. */
  const moveAll = async (paths: readonly string[], intoRel: string, asked = false) => {
    if (paths.some(entryProtected)) { setNotice(t('assetLibrary.externalReadOnly')); return; }
    const into = folderPath(intoRel);
    if (browser?.protectedPath?.(into)) { setNotice(t('assetLibrary.externalReadOnly')); return; }
    const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);
    /* what is there already stays, and a folder never goes into itself */
    const going = paths.filter((path) => hereOf(path) !== intoRel && into !== path && !into.startsWith(`${path}/`));
    if (!going.length) return;
    if (!asked && onMoveCheck) {
      const unseen = (await Promise.all(going.map((path) => onMoveCheck(path, `${into}/${nameOf(path)}`).catch(() => [])))).flat();
      if (unseen.length) { setMoveAsk({ paths: going, intoRel, unseen }); return; }
    }
    const moved: string[] = [];
    let taken: string | null = null;
    let failed = false;
    for (const path of going) {
      // eslint-disable-next-line no-await-in-loop
      const result = await onMove(path, `${into}/${nameOf(path)}`);
      if (result === 'ok') moved.push(path);
      else if (result === 'taken') taken ??= nameOf(path);
      else failed = true;
    }
    if (taken) setNotice(t('media.moveTaken').replace('{name}', taken).replace('{folder}', intoRel ? intoRel.split('/').pop()!.replace(/^:/, '') : topName));
    else if (failed) setNotice(t('media.moveFailed'));
    if (selectedRef.current && moved.includes(selectedRef.current)) showFile(null);
    setPicked((cur) => cur.filter((key) => !moved.includes(key)));
    return moved;
  };

  const transferAll = async (paths: readonly string[], intoRel: string, mode: 'copy' | 'link') => {
    if (!browser?.transfer || transferring) return;
    if (browser.protectedPath?.(folderPath(intoRel))) { setNotice(t('assetLibrary.externalReadOnly')); return; }
    setTransferring(true); setNotice(t(mode === 'copy' ? 'resourceCenter.copying' : 'resourceCenter.linking'));
    let succeeded = 0; let failed = false;
    const batch: Upload[] = paths.map(path => ({ id: `upload-${++uploadSeq}`, name: path.split('/').at(-1)!, into: intoRel, kind: 'other', ratio: -1 }));
    setUploads(all => [...all, ...batch]);
    try {
      for (const [index, path] of paths.entries()) {
        const id = batch[index]!.id;
        try {
          const [landed] = await browser.transfer([path], folderPath(intoRel), mode);
          if (landed) succeeded += 1;
          setUploads(all => all.map(upload => upload.id === id ? { ...upload, landed, ratio: 1 } : upload));
        } catch (error) {
          failed = true; setNotice(error instanceof Error ? error.message : t('resourceCenter.transferFailed'));
          dropUploads(upload => upload.id === id);
        }
      }
      if (!failed) setNotice(t(mode === 'copy' ? 'resourceCenter.copied' : 'resourceCenter.linked').replace('{n}', String(succeeded)).replace('{folder}', intoRel.split('/').at(-1) || topName));
    } finally { setTransferring(false); }
  };
  const copySelection = (keys: readonly string[], action: 'copy' | 'cut') => {
    if (!keys.length || action === 'cut' && keys.some(entryProtected)) return;
    setResourceClipboard({ paths: [...keys], action, linkable: !keys.some(key => { const item = itemByKey.get(key); return item?.type === 'file' && item.file.bundle; }) });
  };
  const paste = async (mode?: 'link') => {
    if (!clipboard || readOnly || browser?.flat || transferring) return;
    if (clipboard.action === 'cut' && !mode) {
      const moved = await moveAll(clipboard.paths, at) ?? [];
      const left = clipboard.paths.filter(path => !moved.includes(path));
      setResourceClipboard(left.length ? { ...clipboard, paths: left } : null);
    } else await transferAll(clipboard.paths, at, mode ?? 'copy');
  };
  const pasteEntries = (): ContextMenuEntry[] => !browser?.transfer ? [] : [
    { id: 'paste', icon: <ClipboardPaste size={14} />, label: t('resourceCenter.paste'), shortcut: '⌘/Ctrl+V', disabled: !clipboard || readOnly || browser.flat || transferring, onSelect: () => void paste() },
    { id: 'paste-link', icon: <Link2 size={14} />, label: t('resourceCenter.pasteLink'), disabled: !clipboard?.linkable || readOnly || browser.flat || transferring, onSelect: () => void paste('link') },
  ];
  const copyEntries = (keys: string[]): ContextMenuEntry[] => !browser?.transfer ? [] : [
    { id: 'copy-items', icon: <Copy size={14} />, label: t('resourceCenter.copy'), shortcut: '⌘/Ctrl+C', onSelect: () => copySelection(keys, 'copy') },
    { id: 'cut-items', icon: <Scissors size={14} />, label: t('resourceCenter.cut'), shortcut: '⌘/Ctrl+X', disabled: keys.some(entryProtected), hint: keys.some(entryProtected) ? t('assetLibrary.externalReadOnly') : undefined, onSelect: () => copySelection(keys, 'cut') },
    ...(['copy', 'link'] as const).map(mode => ({ id: `${mode}-to`, icon: mode === 'copy' ? <Copy size={14} /> : <Link2 size={14} />, label: t(mode === 'copy' ? 'resourceCenter.copyTo' : 'resourceCenter.linkTo'), disabled: transferring || mode === 'link' && keys.some(key => { const item = itemByKey.get(key); return item?.type === 'file' && Boolean(item.file.bundle); }), onSelect: () => setTransferTarget({ paths: keys, mode }) })),
    { id: 'clipboard-separator', separator: true },
  ];

  const remove = async (targets: readonly { path: string; folder: boolean }[]) => {
    const gone = targets.flatMap((target) => (target.folder
      ? (media?.files ?? []).filter((f) => f.path.startsWith(`${target.path}/`)).map((f) => f.path)
      : [target.path]));
    const dropped = await onDropClips?.(gone);
    if (dropped) { setNotice(dropped); return; }
    let failed = false;
    let kept: RecycleRefusal | null = null;
    for (const target of targets) {
      // eslint-disable-next-line no-await-in-loop
      const result = await onDelete(target.path);
      if (typeof result === 'object') kept ??= result;
      else if (result !== 'ok') failed = true;
    }
    /* Windows: the Recycle Bin would not take it, so it stays, and the person hears why */
    if (kept) setNotice(recycleRefusalWords(t, kept));
    else if (failed) setNotice(t('assets.deleteFailed'));
    if (selectedPath && gone.includes(selectedPath)) showFile(null);
    setPicked((cur) => cur.filter((key) => !targets.some((target) => target.path === key)));
  };
  /** Ask to delete these (picked) items. */
  const askDelete = (keys: readonly string[]) => {
    if (keys.some(entryProtected)) { setNotice(t('assetLibrary.externalReadOnly')); return; }
    const targets = keys.flatMap((key) => { const item = itemByKey.get(key); return item ? [{ path: key, folder: item.type === 'folder' }] : []; });
    const first = targets[0] ? itemByKey.get(targets[0].path) : undefined;
    if (first) setConfirm({ targets, name: first.type === 'folder' ? first.name : first.file.name });
  };

  const rename = async (path: string, name: string, folder: boolean) => {
    setRenaming(null);
    if (entryProtected(path)) { setNotice(t('assetLibrary.externalReadOnly')); return; }
    const to = renamedPath(path, name, folder);
    if (!to) return;
    /* a file's ending says what it is: the server refuses one that would change it, and this says why */
    if (!folder && renameChangesKind(path, to)) {
      setNotice(t('assets.renameKind').replace('{from}', path.slice(path.lastIndexOf('/') + 1)).replace('{to}', to.slice(to.lastIndexOf('/') + 1)));
      return;
    }
    const result = await onMove(path, to);
    if (result !== 'ok') setNotice(t(result === 'taken' ? 'assets.renameTaken' : 'assets.renameFailed'));
    else if (selectedPath === path) showFile(null);
  };

  /* a folder just named stays where it was typed until the listing has it: no blink between Enter and the refresh */
  const [pendingFolder, setPendingFolder] = React.useState<string | null>(null);
  const makeFolder = async (name: string) => {
    setCreating(false);
    const safe = safeName(name);
    if (!safe) return;
    setPendingFolder(safe);
    const result = await onNewFolder(`${folderPath(at)}/${safe}`);
    if (result !== 'ok') {
      setPendingFolder(null);
      setNotice(t(result === 'taken' ? 'assets.renameTaken' : 'assets.newFolderFailed'));
    }
  };
  const pendingListed = pendingFolder != null && Boolean(items?.some((item) => item.type === 'folder' && item.name === pendingFolder));
  React.useEffect(() => { if (pendingListed) setPendingFolder(null); }, [pendingListed]);
  /* the listing never brought it (it was made elsewhere than shown): let go after a while */
  React.useEffect(() => {
    if (!pendingFolder) return undefined;
    const timer = window.setTimeout(() => setPendingFolder(null), 5000);
    return () => window.clearTimeout(timer);
  }, [pendingFolder]);

  const commonEntries = (path: string): ContextMenuEntry[] => [
    ...(onReveal ? [{ id: 'reveal', label: t('projects.revealFolder'), icon: <FolderOpen size={14} />, onSelect: () => onReveal(path) }] : []),
    { id: 'copy', label: t('media.copyPath'), icon: <Copy size={14} />, onSelect: () => { void navigator.clipboard?.writeText(path).catch(() => {}); } },
  ];
  /** Where a file or folder is linked from (a NAS), if it is a link. */
  const linkOf = (key: string): MediaLink | undefined => {
    const item = itemByKey.get(key);
    return item?.type === 'file' ? item.file.link : item ? media?.linkedDirs?.[item.rel] : undefined;
  };
  /** Copy what links lead to into the project in their place, one after another. */
  const collectAll = async (keys: readonly string[]) => {
    if (!onCollect) return;
    for (const key of keys) {
      // eslint-disable-next-line no-await-in-loop
      if (await onCollect(key) !== 'ok') { setNotice(t('media.collectFailed')); return; }
    }
  };
  /* a link's own: where it is kept, pointed at where that is now, or copied into the project */
  const linkEntries = (key: string, folder: boolean): ContextMenuEntry[] => {
    const link = linkOf(key);
    if (!link) return [];
    return [
      ...(onReveal && !link.missing ? [{ id: 'reveal-original', label: t('media.revealOriginal'), icon: <ExternalLink size={14} />, onSelect: () => onReveal(key, true) }] : []),
      ...(onRelink ? [{ id: 'relink', label: t('media.relink'), icon: <Link2 size={14} />, onSelect: () => { void onRelink(key, folder).then((r) => { if (r !== 'ok') setNotice(t('media.relinkFailed')); }); } }] : []),
      ...(onCollect && !link.missing ? [{ id: 'collect', label: t('media.collect'), note: t('media.collectNote'), icon: <HardDriveDownload size={14} />, onSelect: () => { void collectAll([key]); } }] : []),
      { id: 'link-sep', separator: true } as const,
    ];
  };
  /** Move to: the top or any folder, the one they are all in checked (they are there already). */
  const moveEntry = (keys: readonly string[]): ContextMenuEntry => {
    const heres = new Set(keys.map(hereOf));
    const moving = keys.filter((key) => itemByKey.get(key)?.type === 'folder').map((key) => relOf(key) ?? assetRel(key));
    return {
      id: 'move-to', label: t('media.moveTo'), icon: <FolderInput size={14} />,
      submenu: moveTargets(folders, moving).filter(rel => !browser?.protectedPath?.(folderPath(rel))).map((rel) => {
        const here = heres.size === 1 && heres.has(rel);
        return {
          id: `move:${rel}`, label: rel ? rel.replace(/^:/, '').split('/').join(' / ') : topName, checked: here, disabled: here,
          ...(here ? { hint: t('media.moveHere') } : {}),
          onSelect: () => { void moveAll(keys, rel); },
        };
      }),
    };
  };
  /* beside a film: into it, from the card's corner, its menu, with Enter; of several picked, all of them */
  const putIn = round && onAdd ? (keys: readonly string[]) => {
    const files = keys.flatMap((key) => { const item = itemByKey.get(key); return item?.type === 'file' && canAdd(item.file) ? [item.file] : []; });
    if (round.put) round.put(files); else for (const file of files) onAdd(file);
  } : null;
  const putEntries = (keys: readonly string[]): ContextMenuEntry[] => (putIn && keys.some((key) => { const item = itemByKey.get(key); return item?.type === 'file' && canAdd(item.file); }) ? [
    { id: 'put', label: t('filmLibrary.put'), icon: <ArrowUpRight size={14} />, onSelect: () => putIn(keys) }, { id: 'put-sep', separator: true }] : []);
  const fileMenu = (file: WorkspaceResource): ContextMenuEntry[] => [
    ...putEntries([file.path]),
    ...copyEntries([file.path]),
    ...(browser?.menu?.([file]) ?? []),
    ...(file.link?.missing ? [] : fileRef && onRefer ? [
      { id: 'refer', label: t('host.refer'), icon: <MessageSquarePlus size={14} />, onSelect: () => onRefer(fileRef(file)) },
      { id: 'refer-sep', separator: true } as const,
    ] : onReferFile && !file.bundle ? [
      /* a file of Saved (a clip or a group kept there is no file to point at) */
      { id: 'refer', label: t('media.copyAndRefer'), icon: <MessageSquarePlus size={14} />, onSelect: () => onReferFile(file) },
      { id: 'refer-sep', separator: true } as const,
    ] : []),
    ...commonEntries(file.path),
    ...(onSave ? saveToEntry(saveFolders, { id: 'save', label: t('saved.add'), many: t('saved.addTo'), icon: <BookmarkPlus size={14} />, pick: (into) => onSave([file], into) }) : []),
    { id: 'sep', separator: true } as const,
    ...linkEntries(file.path, false),
    /* web pages are the film's code, written by the person's agent (and named in each other's code): not renamed
       here; any file can be deleted, to the Trash, its clips with it */
    ...(file.kind === 'video' && onExtractAudio ? [{
      id: 'extract-audio', label: t('assets.extractAudio'), icon: <AudioLines size={14} />,
      onSelect: () => { void onExtractAudio(file.path).then((r) => { if (r !== 'ok') setNotice(t('assets.extractAudioFailed')); }); },
    }] : []),
    /* a page of the project is named in other pages' code (not renamed here); one of Saved is its own folder */
    ...(entryProtected(file.path) ? [] : [
      ...(file.kind === 'mg' && !file.bundle ? [] : [{ id: 'rename', label: t('assets.rename'), icon: <Pencil size={14} />, onSelect: () => setRenaming(file.path) }]),
      moveEntry([file.path]),
      { id: 'delete', label: t(browser?.isLinkEntry?.(file.path) ? 'resourceCenter.removeLink' : 'assets.delete'), icon: <Trash2 size={14} />, danger: true, onSelect: () => setConfirm({ targets: [{ path: file.path, folder: false }], name: file.name }) },
    ]),
  ];
  const folderMenu = (rel: string): ContextMenuEntry[] => [
    ...copyEntries([folderPath(rel)]),
    ...(browser?.folderMenu?.(rel) ?? []),
    ...(onRefer && !linkOf(folderPath(rel))?.missing ? [{
      id: 'refer', label: t('host.refer'), icon: <MessageSquarePlus size={14} />,
      onSelect: () => onRefer({ kind: 'folder', path: projectPath(folderPath(rel)) }),
    }] : []),
    ...commonEntries(folderPath(rel)),
    { id: 'sep', separator: true },
    ...linkEntries(folderPath(rel), true),
    ...(entryProtected(folderPath(rel)) ? [] : [
      { id: 'rename', label: t('assets.rename'), icon: <Pencil size={14} />, onSelect: () => setRenaming(folderPath(rel)) },
      moveEntry([folderPath(rel)]),
      { id: 'delete', label: t(browser?.isLinkEntry?.(folderPath(rel)) ? 'resourceCenter.removeLink' : 'assets.delete'), icon: <Trash2 size={14} />, danger: true, onSelect: () => askDelete([folderPath(rel)]) },
    ]),
  ];
  /** Several picked: what can be done to all of them at once. */
  const manyMenu = (keys: readonly string[]): ContextMenuEntry[] => [
    ...putEntries(keys),
    ...copyEntries([...keys]),
    ...(browser?.menu?.(keys.flatMap(key => { const item = itemByKey.get(key); return item?.type === 'file' ? [item.file] : []; }), keys.flatMap(key => { const item = itemByKey.get(key); return item?.type === 'folder' ? [item.rel] : []; })) ?? []),
    ...(onCollect && keys.some((key) => linkOf(key) && !linkOf(key)!.missing) ? [{
      id: 'collect', label: t('media.collect'), note: t('media.collectNote'), icon: <HardDriveDownload size={14} />,
      onSelect: () => { void collectAll(keys.filter((key) => linkOf(key) && !linkOf(key)!.missing)); },
    }] : []),
    ...(onSave && keys.some((key) => itemByKey.get(key)?.type === 'file') ? saveToEntry(saveFolders, {
      id: 'save', label: t('saved.add'), many: t('saved.addTo'), icon: <BookmarkPlus size={14} />,
      pick: (into) => onSave(keys.flatMap((key) => { const item = itemByKey.get(key); return item?.type === 'file' ? [item.file] : []; }), into),
    }) : []),
    ...(keys.some(entryProtected) ? [] : [
      moveEntry(keys),
      { id: 'sep', separator: true } as const,
      { id: 'delete', label: t('media.deleteMany').replace('{n}', String(keys.length)), icon: <Trash2 size={14} />, danger: true, onSelect: () => askDelete(keys) },
    ]),
  ];
  /* The browser's file picker cannot create local links. */
  const canChooseStorage = Boolean(onPick && onBring && links);
  const importMenu = browser?.importItems ?? [
    ...mediaImportMenu(t, browser?.transfer ? 'here' : inSaved ? 'library' : 'project', bringFrom),
    ...(moreImports?.length ? [{ id: 'more-imports', separator: true as const }, ...moreImports] : []),
  ];
  const pickFiles = () => { if (onPick && onBring) void bringFrom('copy', false); else inputRef.current?.click(); };
  const blankMenu: ContextMenuEntry[] = readOnly ? [...(browser?.folderMenu?.(at) ?? []), ...commonEntries(folderPath(at))] : [
    ...pasteEntries(),
    ...(browser?.explorer?.onNewFolder ? [{ id: 'new-local-folder', label: t('assets.newFolder'), icon: <FolderPlus size={14} />, onSelect: browser.explorer.onNewFolder }] : []),
    ...(browser?.explorer?.onConnect ? [{ id: 'connect-folder', label: t('assetLibrary.connectFolder'), icon: <Link2 size={14} />, onSelect: browser.explorer.onConnect }] : []),
    ...(browser?.folderMenu?.(at) ?? []),
    ...(!browser?.flat ? [{ id: 'new-folder', label: t('assets.newFolder'), icon: <FolderPlus size={14} />, onSelect: () => setCreating(true) }] : []),
    ...(canChooseStorage ? [{ id: 'import-sep', separator: true } as const, ...importMenu]
      : [{ id: 'import', label: t('media.import'), icon: <Plus size={14} />, onSelect: pickFiles }]),
  ];
  /** The bar button a menu hangs from: a press on it is not outside the menu, and a click on it closes the menu. */
  const menuFrom = React.useRef<HTMLElement | null>(null);
  const openMenuAt = (e: { clientX: number; clientY: number }, items: ContextMenuEntry[], dense?: boolean) => {
    menuFrom.current = null;
    setMenu({ x: e.clientX, y: e.clientY, items, dense });
  };

  /* a click picks (lib/media-selection pickItem); the viewer shows the file clicked while it is picked, else the film */
  const press = (item: Item, e?: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }) => {
    const key = keyOf(item);
    keyboardPick.current = key;
    const mods = { toggle: Boolean(e && (e.metaKey || e.ctrlKey)), range: Boolean(e?.shiftKey) };
    const next = pickItem(chosen, key, order, anchor.current, mods);
    if (!mods.range) anchor.current = key;
    setPicked(next);
    showFile(item.type === 'file' && next.includes(key) ? item.file : null);
    /* the keys are the pane's now (Delete, ⌘A), whatever was clicked */
    if (!gridRef.current?.contains(document.activeElement)) gridRef.current?.focus({ preventScroll: true });
  };
  /* a right-click on one of several picked is about all of them; on anything else, about it alone */
  const menuFor = (item: Item, e: React.MouseEvent) => {
    const key = keyOf(item);
    if (chosen.length > 1 && chosen.includes(key)) { openMenuAt(e, manyMenu(chosen)); return; }
    press(item);
    openMenuAt(e, item.type === 'folder' ? folderMenu(item.rel) : fileMenu(item.file));
  };
  /** What a drag of this item moves: every one picked when it is one of them. */
  const dragKeys = (key: string) => (chosen.length > 1 && chosen.includes(key) ? chosen : [key]);
  /** As the pane shows them, whatever order they were picked in. */
  const asShown = (keys: readonly string[]) => { if (keys.length < 2) return keys; const some = new Set(keys); return order.filter((key) => some.has(key)); };
  /* Chat belongs to the whole project. The same shared folder is assets/shots in the main edit and
     ../../assets/shots on another timeline. Use the project's spelling for the pill and agent alike.
     A project folder is one reference even if it contains thousands of files. */
  const carryReferences = (data: DataTransfer, keys: readonly string[]) => {
    // The chat handles an unavailable source before the editor can insert the drag's plain text.
    // Keep the media pane's move and relink actions intact.
    if (keys.some(key => linkOf(key)?.missing)) {
      dragLocalMedia(data, async () => []);
      return;
    }
    const other = browser?.fromProject;
    if (inSaved || other) {
      carryLocalMedia(data, keys, other);
      return;
    }
    if (!fileRef) return;
    const references = keys.flatMap(key => {
      const item = itemByKey.get(key);
      if (!item) return [];
      const path = projectPath(key);
      if (item.type === 'folder') return [referenceOf({ kind: 'folder', path })];
      const ref = fileRef(item.file);
      return [referenceOf(ref.kind === 'file' ? { ...ref, path } : ref)];
    });
    if (references.length) data.setData(STUDIO_REF_TYPE, JSON.stringify(references));
  };

  /* a box dragged over empty space picks what it touches (lib/media-selection); held near the top or bottom, the pane
     scrolls on under it */
  const [marquee, setMarquee] = React.useState<Box | null>(null);
  /** The click that ends a box is not a click on empty space (which lets go of what is picked). */
  const boxed = React.useRef(false);
  const startBox = (e: React.PointerEvent<HTMLDivElement>) => {
    boxed.current = false;
    const grid = e.currentTarget;
    const r0 = grid.getBoundingClientRect();
    if (e.button !== 0 || e.clientX - r0.left >= grid.clientWidth) return;
    if ((e.target as Element).closest('[data-media-path], [data-media-folder], [data-media-new-folder], [data-media-upload], button, input')) return;
    /* no text selected as it goes; the keys are the pane's */
    e.preventDefault();
    grid.focus({ preventScroll: true });
    const at = (x: number, y: number) => { const r = grid.getBoundingClientRect(); return { x: x - r.left + grid.scrollLeft, y: y - r.top + grid.scrollTop }; };
    const start = at(e.clientX, e.clientY);
    const add = e.metaKey || e.ctrlKey || e.shiftKey;
    const before = add ? chosen : [];
    const byKey = itemByKey;
    let pointer = { x: e.clientX, y: e.clientY };
    let live = false;
    let hits: string[] = before;
    const tiles = () => {
      const origin = at(0, 0);
      return [...grid.querySelectorAll<HTMLElement>('[data-media-key]')].map((el) => {
        const r = el.getBoundingClientRect();
        return { key: el.dataset.mediaKey!, box: { left: origin.x + r.left, top: origin.y + r.top,
          right: origin.x + r.right, bottom: origin.y + r.bottom } };
      });
    };
    const update = () => {
      const now = at(pointer.x, pointer.y);
      if (!live && Math.hypot(now.x - start.x, now.y - start.y) < 4) return;
      live = true;
      const box = boxBetween(start, now);
      setMarquee(box);
      hits = boxPick(before, boxHits(tiles(), box), add);
      setPicked(hits);
    };
    let dirty = false;
    const tick = () => {
      const r = grid.getBoundingClientRect();
      const dy = pointer.y < r.top + 24 ? -Math.min(20, Math.ceil((r.top + 24 - pointer.y) / 3))
        : pointer.y > r.bottom - 24 ? Math.min(20, Math.ceil((pointer.y - r.bottom + 24) / 3)) : 0;
      const previous = grid.scrollTop;
      if (live && dy) grid.scrollTop += dy;
      const scrolled = previous !== grid.scrollTop;
      if (dirty || scrolled) update();
      if (live && dy && (dirty || scrolled)) frameQueue.put(tick, 'input', tick);
      dirty = false;
    };
    const move = (ev: PointerEvent) => {
      pointer = { x: ev.clientX, y: ev.clientY };
      dirty = true;
      frameQueue.put(tick, 'input', tick);
    };
    const end = () => {
      frameQueue.cancel(tick);
      if (dirty) update();
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      setMarquee(null);
      if (!live) return;
      boxed.current = true;
      anchor.current = hits.at(-1) ?? null;
      const only = hits.length === 1 ? byKey.get(hits[0]!) : undefined;
      showFile(only?.type === 'file' ? only.file : null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };
  /* what a page round the pane asks of it from buttons of its own (the desktop library page's head): the browser
     picker fallback, moving and naming files */
  if (browser?.commands) browser.commands.current = {
    move: (paths, rel) => { void moveAll(paths, rel); },
    rename: (path) => setRenaming(path),
    chooseFiles: () => inputRef.current?.click(),
    newFolder: () => { setQuery(''); setView(v => ({ ...v, filter: 'all' })); setCreating(true); },
  };
  if (round) round.commands.current = { letGo: () => { setPicked([]); showFile(null); }, sources };
  const barMenu = (e: React.MouseEvent<HTMLElement>, items: ContextMenuEntry[]) => {
    const from = e.currentTarget;
    if (menu && menuFrom.current === from) { setMenu(null); menuFrom.current = null; return; }
    menuFrom.current = from;
    const r = from.getBoundingClientRect();
    setMenu({ x: r.left, y: r.bottom + 4, flipTo: r.top - 4, items, dense: true });
  };

  const openImport = (e: React.MouseEvent<HTMLElement>) => canChooseStorage ? barMenu(e, importMenu) : pickFiles();

  /* the bar at the pane's width (the whole pane is measured: the bar's own padding changes with it) */
  /* a callback ref: watched from when the element is there, however late it comes */
  const [rootEl, setRootEl] = React.useState<HTMLDivElement | null>(null);
  /* what the bar's words measure in this language and font (again once the fonts have loaded) */
  const [fontsTick, setFontsTick] = React.useState(0);
  React.useEffect(() => { void document.fonts?.ready.then(() => setFontsTick((n) => n + 1)); }, []);
  const hint = t('media.searchShort');
  const uploadWord = t('media.importShort');
  const words = React.useMemo((): BarWords | null => {
    const ctx = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
    if (!rootEl || !ctx) return null;
    const family = getComputedStyle(rootEl).fontFamily;
    const measure = (text: string, weight: number) => { ctx.font = `${weight} 12.5px ${family}`; return ctx.measureText(text).width; };
    return { hint: measure(hint, 400), upload: measure(uploadWord, 500) };
  }, [hint, uploadWord, fontsTick, rootEl]);
  const typed = Boolean(query);
  /* the fullest bar that fits (lib/media-bar); before the pane is measured, the full one */
  const [bar, setBar] = React.useState<BarLayout>(FULL_BAR);
  const barNow = React.useRef(bar);
  barNow.current = bar;
  /* measured before the first frame is painted, and again before each frame its width changes in (a ResizeObserver
     runs then; flushSync draws its answer in that frame): drawn once at the wrong width, the bar would flash its
     fuller form. Only a change of the bar's form is drawn: the pane drawn again for each step of a width dragged (the
     chat's column, the library's seam) took a frame's time with many files in it (2026-12-11). Put away (the drawer
     hidden while the chat shows) it measures 0: what it was stays, so the pane opened again is drawn as it was. */
  React.useLayoutEffect(() => {
    if (!rootEl) return undefined;
    const formOf = (width: number) => (words ? barLayout(Math.round(width), words, 5, typed) : FULL_BAR);
    const same = (a: BarLayout, b: BarLayout) => a.field === b.field && a.uploadWord === b.uploadWord && a.tight === b.tight && a.cramped === b.cramped;
    const take = (width: number, now: (put: () => void) => void) => {
      if (!(width > 0)) return;
      const next = formOf(width);
      if (!same(next, barNow.current)) now(() => setBar(next));
    };
    take(rootEl.getBoundingClientRect().width, (put) => put());
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(([entry]) => take(entry?.contentRect.width ?? 0, flushSync));
    ro.observe(rootEl);
    return () => ro.disconnect();
  }, [rootEl, words, typed]);
  const tight = bar.tight;
  const [searchOpen, setSearchOpen] = React.useState(false);
  /* a search opened (from the button, or a field too short to type in) is over the bar; one typed stays open */
  const searching = bar.cramped && (searchOpen || Boolean(query));

  const crumbs = at ? at.split('/') : [];
  const flat = Boolean(query.trim()) || view.filter !== 'all' || Boolean(browser?.flat);

  const selectedFiles = chosen.flatMap(key => { const item = itemByKey.get(key); return item?.type === 'file' ? [item.file] : []; });
  const selectionKey = selectedFiles.map(file => file.path).join('\n');
  React.useEffect(() => { browser?.onSelection?.(selectedFiles); }, [selectionKey, browser?.onSelection]);
  React.useEffect(() => { round?.onSelection?.(selectedFiles); }, [selectionKey, round?.onSelection]);
  const layout = browser?.display ? browser.display.value === 'list' ? 'list' : 'grid' : view.layout;
  const rows = layout === 'list';
  /* results come from every folder: where a name shows more than once, each says which folder it is in */
  const repeated = React.useMemo(() => {
    const seen = new Map<string, number>();
    if (flat || browser?.overview) for (const item of items ?? []) if (item.type === 'file') seen.set(item.file.name, (seen.get(item.file.name) ?? 0) + 1);
    return new Set([...seen].filter(([, n]) => n > 1).map(([name]) => name));
  }, [flat, browser?.overview, items]);

  /* a tile dropped on a folder tile or a crumb moves there. Passing from one part of the tile to another is not
     leaving it (the highlight would flicker) */
  /* a folder takes what is dragged onto it: a file or folder of this pane (moved), or files from the computer (copied
     in, there rather than into the folder open) */
  const dropProps = (intoRel: string) => ({
    onDragOver: (e: React.DragEvent) => {
      const inside = e.dataTransfer.types.includes(FOLDER_DRAG);
      if (!inside && !fromComputer(e.dataTransfer)) return;
      e.preventDefault(); e.stopPropagation();
      if (isDragSource(e.currentTarget) || browser?.protectedPath?.(folderPath(intoRel))) {
        e.dataTransfer.dropEffect = 'none';
        setDropTarget(null);
        return;
      }
      e.dataTransfer.dropEffect = inside && browser?.transfer ? e.altKey ? 'link' : e.ctrlKey || e.metaKey || e.dataTransfer.types.includes(COPY_DRAG) ? 'copy' : 'move' : inside ? 'move' : 'copy';
      setDropTarget(intoRel);
    },
    onDragLeave: (e: React.DragEvent) => {
      if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
      setDropTarget((cur) => (cur === intoRel ? null : cur));
    },
    onDrop: (e: React.DragEvent) => {
      const paths = e.dataTransfer.getData(FOLDER_DRAG);
      if (paths) {
        e.preventDefault(); e.stopPropagation(); setDropTarget(null);
        const keys = paths.split('\n').filter(Boolean);
        if (browser?.transfer && (e.altKey || e.ctrlKey || e.metaKey || e.dataTransfer.types.includes(COPY_DRAG))) void transferAll(keys, intoRel, e.altKey ? 'link' : 'copy');
        else void moveAll(keys, intoRel);
        return;
      }
      if (!fromComputer(e.dataTransfer)) return;
      const files = mediaDropFiles(e.dataTransfer);
      e.preventDefault(); e.stopPropagation(); setDropTarget(null); setOsDrag(false);
      void importFiles(files, intoRel);
    },
  });

  const counts = React.useMemo(() => {
    const out: Record<Filter, number> = { all: 0, video: 0, image: 0, audio: 0, page: 0, other: 0 };
    for (const f of scopedFiles ?? []) { out.all += 1; out[filterOf(f)] += 1; }
    return out;
  }, [scopedFiles]);

  const toolbarItem = chosen.length === 1 ? itemByKey.get(chosen[0]) : undefined;
  const toolbarMenu = chosen.length > 1 ? manyMenu(chosen) : toolbarItem?.type === 'file' ? fileMenu(toolbarItem.file) : toolbarItem?.type === 'folder' ? folderMenu(toolbarItem.rel) : blankMenu;

  return (
    <div
      ref={setRootEl}
      /* a drag let go back in the pane ends at once (lib/resource-drag) */
      data-drag-home=""
      data-media-dropzone=""
      data-library-browser={browser ? '' : undefined}
      data-layout={layout}
      data-icon-size={browser?.display?.value}
      className="relative flex h-full min-h-0 flex-col"
      /* the pane's keys, while they are its own (the timeline's Delete is the timeline's): Delete (or Backspace) asks to
         delete what is picked, as an editor's project panel does; Enter puts the one file picked on the timeline, as
         its "+" does; ⌘A picks everything shown; Esc lets go */
      onKeyDown={(e) => {
        if (renaming || confirm) return;
        if (browser?.explorer && (e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'f') {
          e.preventDefault(); e.stopPropagation();
          const field = e.currentTarget.querySelector<HTMLInputElement>('[data-explorer-toolbar] input:not([type=file])');
          field?.focus(); field?.select(); return;
        }
        if ((e.target as HTMLElement).closest('input, textarea, [contenteditable="true"], button')) return;
        if (browser?.transfer && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) {
          const key = e.key.toLowerCase();
          if (key === 'c' || key === 'x') { e.preventDefault(); e.stopPropagation(); copySelection(chosen, key === 'x' ? 'cut' : 'copy'); return; }
          if (key === 'v') { e.preventDefault(); e.stopPropagation(); void paste(); return; }
        }
        const plain = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;
        if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'a' && order.length) {
          e.preventDefault();
          e.stopPropagation();
          setPicked(order);
          return;
        }
        if (browser && !e.metaKey && !e.ctrlKey && !e.altKey && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key) && order.length) {
          e.preventDefault(); e.stopPropagation();
          const tiles = [...(gridRef.current?.querySelectorAll<HTMLElement>('[data-media-key]') ?? [])];
          const firstTop = tiles[0]?.offsetTop;
          const columns = rows ? 1 : Math.max(1, tiles.filter(tile => tile.offsetTop === firstTop).length);
          const current = chosen.length ? order.indexOf(keyboardPick.current ?? chosen.at(-1) ?? '') : -1;
          const step = e.key === 'ArrowUp' ? -columns : e.key === 'ArrowDown' ? columns : e.key === 'ArrowLeft' ? -1 : 1;
          let nextIndex = e.key === 'Home' ? 0 : e.key === 'End' ? order.length - 1 : current < 0 ? 0 : Math.max(0, Math.min(order.length - 1, current + step));
          // A justified gallery can have a different number of thumbnails in every row.
          const from = tiles[current];
          if (browser.ordered && !rows && from && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
            const direction = e.key === 'ArrowUp' ? -1 : 1;
            const x = from.offsetLeft + from.offsetWidth / 2;
            let i = current + direction;
            while (tiles[i]?.offsetTop === from.offsetTop) i += direction;
            const y = tiles[i]?.offsetTop;
            let nearest = Infinity;
            for (; tiles[i] && tiles[i]!.offsetTop === y; i += direction) {
              const tile = tiles[i]!;
              const distance = Math.abs(tile.offsetLeft + tile.offsetWidth / 2 - x);
              if (distance < nearest) { nearest = distance; nextIndex = i; }
            }
          }
          const key = order[nextIndex]!;
          keyboardPick.current = key;
          const next = pickItem(chosen, key, order, anchor.current, { toggle: false, range: e.shiftKey });
          if (!e.shiftKey) anchor.current = key;
          setPicked(next);
          const item = itemByKey.get(key);
          showFile(item?.type === 'file' ? item.file : null);
          if (nextIndex >= renderCount) setRenderCount(nextIndex + 160);
          requestAnimationFrame(() => gridRef.current?.querySelector<HTMLElement>(`[data-media-key="${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'nearest' }));
          return;
        }
        if (browser && e.key === 'ArrowUp' && (e.metaKey || e.altKey) && at && !flat) {
          e.preventDefault(); e.stopPropagation(); setPicked([]); setAt(at.split('/').slice(0, -1).join('/')); return;
        }
        if (!chosen.length) return;
        if (e.key === 'Escape' && plain) { if (clipboard?.action === 'cut') setResourceClipboard(null); e.preventDefault(); e.stopPropagation(); setPicked([]); showFile(null); return; }
        const only = chosen.length === 1 ? itemByKey.get(chosen[0]!) : undefined;
        if (browser?.transfer && e.key === 'F2' && only && !entryProtected(chosen[0]!)) { e.preventDefault(); e.stopPropagation(); setRenaming(chosen[0]!); return; }
        if (browser && e.key === 'Enter' && plain && only?.type === 'folder') {
          e.preventDefault(); e.stopPropagation(); openFolder(only.rel); return;
        }
        if ((e.key === 'Enter' || e.key === ' ') && browser?.onOpen && plain && only?.type === 'file') {
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat && !e.nativeEvent.isComposing) browser.onOpen(only.file);
          return;
        }
        if (e.key === 'Enter' && onAdd && plain && only?.type === 'file' && canAdd(only.file)) {
          e.preventDefault();
          e.stopPropagation();
          if (putIn) putIn(chosen); else onAdd(only.file);
          return;
        }
        if (e.key !== 'Delete' && e.key !== 'Backspace') return;
        e.preventDefault();
        e.stopPropagation();
        if (chosen.some(entryProtected)) { setNotice(t('assetLibrary.externalReadOnly')); return; }
        askDelete(chosen);
      }}
      /* files from the computer: a drag of this pane's own tiles is not one, whatever the browser adds to it (a picture
         dragged carries itself as a file) */
      onDragEnter={(e) => { if (fromComputer(e.dataTransfer)) { e.preventDefault(); e.stopPropagation(); if (!browser?.gathered) setOsDrag(true); } }}
      onDragOver={(e) => { if (fromComputer(e.dataTransfer)) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = browser?.gathered ? 'none' : 'copy'; if (!browser?.gathered) setOsDrag(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) { setOsDrag(false); setDropTarget(null); } }}
      onDragEnd={() => { clearResourceDrag(); setDropTarget(null); }}
      onDrop={(e) => {
        if (!fromComputer(e.dataTransfer)) return;
        const files = mediaDropFiles(e.dataTransfer);
        e.preventDefault(); e.stopPropagation(); setOsDrag(false); setDropTarget(null);
        if (browser?.gathered) return;
        void importFiles(files);
      }}
    >
      {/* the bar at the pane's width (lib/media-bar): the search field fills the room left; narrowing, Upload is its
          icon first, then the field shortens, then the search is a button that opens over the bar */}
      {browser?.explorer ? <div data-browser-toolbar="" data-explorer-toolbar="" className={resourceStyles.navigation}>
        <button type="button" className={resourceStyles.iconButton} aria-label={t('projectBrowser.back')} disabled={browser.explorer.history ? !browser.explorer.history.canBack : folderHistory.index === 0} onClick={() => browser.explorer!.history ? browser.explorer!.history.go(-1) : folderBack(-1)}><ArrowLeft size={16} /></button>
        <button type="button" className={resourceStyles.iconButton} aria-label={t('projectBrowser.forward')} disabled={browser.explorer.history ? !browser.explorer.history.canForward : folderHistory.index >= folderHistory.entries.length - 1} onClick={() => browser.explorer!.history ? browser.explorer!.history.go(1) : folderBack(1)}><ArrowRight size={16} /></button>
        <button type="button" className={resourceStyles.iconButton} data-explorer-up="" aria-label={t('projects.folderUp')} disabled={browser.explorer.canUp === false} onClick={() => { setPicked([]); setQuery(''); if (at && !browser.flat) setAt(at.split('/').slice(0, -1).join('/')); else browser.explorer!.onUp(); }}><ArrowUp size={16} /></button>
        <nav className={resourceStyles.path} aria-label={t('projectBrowser.path')}>
          <button type="button" onClick={() => { if (!browser.flat) setAt(''); }} {...dropProps('')}>{browser.explorer.icon ?? <LibraryIcon size={15} />}<span>{browser.explorer.title ?? topName}</span></button>
          {browser.explorer.rootMenu ? <button type="button" data-explorer-places="" aria-haspopup="menu" aria-label={browser.explorer.title ?? topName} onClick={e => barMenu(e, browser.explorer!.rootMenu!)}><ChevronDown size={13} /></button> : null}
          {!browser.flat ? crumbs.map((name, i) => { const rel = crumbs.slice(0, i + 1).join('/'); return <React.Fragment key={rel}><ChevronRight size={12} /><button type="button" onClick={() => setAt(rel)} {...dropProps(rel)}><span>{name.replace(/^:/, '')}</span></button></React.Fragment>; }) : null}
        </nav>
        {/* making: a folder, files brought in, a folder connected */}
        <span className={resourceStyles.toolGap} aria-hidden />
        {!browser.flat || browser.explorer.onNewFolder ? <button type="button" className={resourceStyles.iconButton} data-explorer-command="new-folder" aria-label={t('assets.newFolder')} title={t('assets.newFolder')} disabled={readOnly} onClick={() => { if (browser.explorer?.onNewFolder) { browser.explorer.onNewFolder(); return; } setQuery(''); setView(v => ({ ...v, filter: 'all' })); setCreating(true); }}><FolderPlus size={15} /></button> : null}
        {/* a view of no one folder (the resource center's home) has nowhere to bring files into */}
        {!browser.flat ? <button type="button" className={resourceStyles.iconButton} data-explorer-command="import" aria-label={t('media.import')} title={t(readOnly ? 'assetLibrary.externalReadOnly' : 'media.import')} disabled={readOnly} aria-haspopup={canChooseStorage ? 'menu' : undefined} onClick={openImport}><Upload size={15} /></button> : null}
        {browser.explorer.onConnect ? <button type="button" className={resourceStyles.iconButton} aria-label={t('assetLibrary.connectFolder')} title={t('resourceCenter.networkHint')} onClick={browser.explorer.onConnect}><Link2 size={15} /></button> : null}
        {/* seeing: which, in what order, how; the rest in More */}
        <span className={resourceStyles.toolGap} aria-hidden />
        <button type="button" className={resourceStyles.iconButton} data-explorer-command="" aria-label={t('media.filter')} title={t('media.filter')} onClick={e => barMenu(e, FILTERS.map(f => ({ id: f, label: `${t(`media.filter_${f}`)}  ${counts[f]}`, checked: view.filter === f, onSelect: () => setView(v => ({ ...v, filter: f })) })))}><ListFilter size={15} /></button>
        <button type="button" className={resourceStyles.iconButton} data-explorer-command="" aria-label={t('media.sort')} title={t('media.sort')} onClick={e => barMenu(e, SORTS.map(key => ({ id: key, label: t(`media.sort_${key}`), checked: view.sort === key, onSelect: () => setView(v => ({ ...v, sort: key })) })))}><ArrowUpDown size={15} /></button>
        {othersCount ? <button type="button" className={resourceStyles.iconButton} data-project-files={othersOn ? 'on' : 'off'} aria-pressed={othersOn}
          aria-label={othersLabel} title={othersLabel} onClick={() => toggleOthers()}>{othersMark(15)}</button> : null}
        {browser.display ? <FileViewControl value={browser.display.value} onChange={browser.display.onChange} /> : null}
        <button type="button" className={resourceStyles.iconButton} aria-label={t('projectMenu.more')} title={t('projectMenu.more')} onClick={e => barMenu(e, [...toolbarMenu, ...(chosen.length ? pasteEntries() : []), { id: 'view-separator', separator: true }, { id: 'sort-options', label: t('media.sort'), submenu: SORTS.map(key => ({ id: key, label: t(`media.sort_${key}`), checked: view.sort === key, onSelect: () => setView(v => ({ ...v, sort: key })) })) }, { id: 'filter-options', label: t('media.filter'), submenu: FILTERS.map(f => ({ id: f, label: t(`media.filter_${f}`), checked: view.filter === f, onSelect: () => setView(v => ({ ...v, filter: f })) })) }])}><MoreHorizontal size={16} /></button>
        <label className={resourceStyles.search}><Search size={14} /><input aria-label={t('media.search')} placeholder={t('resourceCenter.searchIn').replace('{name}', browser.flat ? browser.explorer.title ?? topName : at.split('/').at(-1)?.replace(/^:/, '') || topName)} value={query} onChange={e => setQuery(e.target.value)} /></label>
        {browser.explorer.tools}
        <input ref={inputRef} type="file" multiple className="hidden" onChange={e => { const list = [...(e.target.files ?? [])]; e.target.value = ''; void importFiles(list); }} />
      </div> : <>
      <div data-browser-toolbar="" className={`relative flex shrink-0 items-center pb-1.5 pt-2.5 ${tight ? 'gap-0.5 px-2' : 'gap-1 px-2.5'}`}>
        {/* one field throughout: opened over the bar it is restyled, not made again, so it keeps the focus; there, its
            see-through fill is laid on the pane's own, so the buttons under it do not show */}
        {bar.field || searching ? (
          <label className={`flex h-7 min-w-0 items-center gap-1.5 rounded-md bg-[var(--bg-hover)] px-2 text-[12.5px] text-[var(--text-muted)] ${searching ? `absolute top-2.5 z-10 ${tight ? 'inset-x-2' : 'inset-x-2.5'} [background:linear-gradient(var(--bg-hover),var(--bg-hover)),var(--bg-panel)]` : 'flex-1'}`}>
            <Search size={13} className="shrink-0" />
            <input autoFocus={!bar.field} value={query} onChange={(e) => setQuery(e.target.value)} placeholder={hint}
              onFocus={() => { if (bar.cramped) setSearchOpen(true); }}
              onBlur={() => { if (!query) setSearchOpen(false); }}
              onKeyDown={(e) => { if (e.key === 'Escape' && searching) { setQuery(''); setSearchOpen(false); e.currentTarget.blur(); } }}
              className="min-w-0 flex-1 bg-transparent text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]" />
            {query || searching ? (
              <button type="button" aria-label={t('media.clearSearch')} onMouseDown={(e) => e.preventDefault()}
                onClick={() => { setQuery(''); setSearchOpen(false); }} className="shrink-0 hover:text-[var(--text)]"><X size={12} /></button>
            ) : null}
          </label>
        ) : null}
        {bar.field ? null : (
          /* the field down to its icon, still filling the room: clicked, it opens over the bar */
          <Tooltip label={t('media.search')} side="bottom">
            <button type="button" aria-label={t('media.search')} data-search-open="" onClick={() => setSearchOpen(true)}
              className="flex h-7 min-w-7 flex-1 items-center justify-center rounded-md bg-[var(--bg-hover)] text-[var(--text-muted)] transition hover:text-[var(--text)]">
              <Search size={13} />
            </button>
          </Tooltip>
        )}
        {/* bringing media in is what this pane is for: the one labeled button, right after the search */}
        {guest ? null : <Tooltip label={t(readOnly ? 'assetLibrary.externalReadOnly' : 'media.import')} side="bottom">
          <button type="button" aria-label={t('media.import')} disabled={readOnly} aria-haspopup={canChooseStorage ? 'menu' : undefined}
            onClick={openImport}
            className={`flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-md disabled:opacity-40 bg-[var(--bg-pressed)] text-[12.5px] font-medium text-[var(--text)] transition hover:bg-[var(--border-strong)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-strong)] ${bar.uploadWord ? 'px-2.5' : 'w-7'}`}>
            <Upload size={13} strokeWidth={2.2} />
            {bar.uploadWord ? uploadWord : null}
          </button>
        </Tooltip>}
        {/* Saved, the person's own library for every project: the pane shows it in place of the project's media, and back */}
        {onScope ? (
          <BarButton label={t(inSaved ? 'saved.back' : 'saved.title')} on={inSaved} onClick={() => onScope(inSaved ? 'project' : 'saved')}>
            <LibraryIcon size={14} />
          </BarButton>
        ) : null}
        {browser?.display ? <FileViewControl value={browser.display.value} onChange={browser.display.onChange} /> : browser ? <span data-browser-views="" className="flex shrink-0 items-center gap-0.5">
          <BarButton label={t('media.viewGrid')} on={!rows} onClick={() => setView(v => ({ ...v, layout: 'grid' }))}><LayoutGrid size={14} /></BarButton>
          <BarButton label={t('media.viewList')} on={rows} onClick={() => setView(v => ({ ...v, layout: 'list' }))}><List size={14} /></BarButton>
        </span> : <BarButton label={t(rows ? 'media.viewGrid' : 'media.viewList')} onClick={() => setView((v) => ({ ...v, layout: rows ? 'grid' : 'list' }))}>
          {rows ? <LayoutGrid size={14} /> : <List size={14} />}
        </BarButton>}
        <BarButton label={t('media.filter')} on={view.filter !== 'all'} onClick={(e) => barMenu(e, FILTERS.map((f) => ({
          id: f, label: `${t(`media.filter_${f}`)}  ${counts[f]}`, checked: view.filter === f, onSelect: () => setView((v) => ({ ...v, filter: f })),
        })))}><ListFilter size={14} /></BarButton>
        <BarButton label={t('media.sort')} onClick={(e) => barMenu(e, SORTS.map((key) => ({
          id: key, label: t(`media.sort_${key}`), checked: view.sort === key, onSelect: () => setView((v) => ({ ...v, sort: key })),
        })))}><ArrowUpDown size={14} /></BarButton>
        {!browser?.flat && !readOnly ? <BarButton label={t('assets.newFolder')} onClick={() => { setQuery(''); setView((v) => ({ ...v, filter: 'all' })); setCreating(true); }}><FolderPlus size={14} /></BarButton> : null}
        {othersCount ? <span data-project-files={othersOn ? 'on' : 'off'} className="contents"><BarButton label={othersLabel} on={othersOn} onClick={() => toggleOthers()}>{othersMark(14)}</BarButton></span> : null}
        {/* any kind of file: what Studio cannot play is still the project's material */}
        <input ref={inputRef} type="file" multiple className="hidden"
          onChange={(e) => { const list = [...(e.target.files ?? [])]; e.target.value = ''; void importFiles(list); }} />
      </div>

      </>}
      {/* where you are: All, then the folders you went into (drop a file on one to move it there) */}
      {!browser?.explorer && !(guest && !at && !query.trim() && view.filter === 'all') && (!browser?.flat || query.trim() || view.filter !== 'all') ? <div className="flex h-7 shrink-0 items-center gap-0.5 overflow-hidden px-2.5 text-[12.5px]">
        {flat ? (
          <span className="truncate text-[var(--text-muted)]">
            {view.filter !== 'all' ? t(`media.filter_${view.filter}`) : t('media.results')}
          </span>
        ) : (
          <>
            <button type="button" onClick={() => setAt('')} {...dropProps('')}
              className={`shrink-0 rounded px-1 ${at ? 'text-[var(--text-muted)] hover:text-[var(--text)]' : 'font-medium text-[var(--text)]'} ${dropTarget === '' ? 'bg-[var(--bg-hover)] ring-1 ring-[var(--accent)]' : ''}`}>
              {topName}
            </button>
            {crumbs.map((name, i) => {
              const rel = crumbs.slice(0, i + 1).join('/');
              const last = i === crumbs.length - 1;
              return (
                <React.Fragment key={rel}>
                  <ChevronRight size={12} className="shrink-0 text-[var(--text-faint)]" />
                  <button type="button" onClick={() => setAt(rel)} {...dropProps(rel)}
                    className={`min-w-0 truncate rounded px-1 ${last ? 'font-medium text-[var(--text)]' : 'text-[var(--text-muted)] hover:text-[var(--text)]'} ${dropTarget === rel ? 'bg-[var(--bg-hover)] ring-1 ring-[var(--accent)]' : ''}`}>
                    {name.replace(/^:/, '')}
                  </button>
                </React.Fragment>
              );
            })}
          </>
        )}
      </div> : null}

      {missing > 0 && onFindMissing ? (
        <div data-media-missing="" className="mx-2.5 mb-2 flex shrink-0 items-center gap-2 rounded-md bg-[var(--bg-hover)] px-2 py-1.5 text-[12px] text-[var(--text-muted)]">
          <Unlink size={12} className="shrink-0 text-[var(--err)]" />
          <span className="min-w-0 flex-1">{t('media.missingCount').replace('{n}', String(missing))}</span>
          <button type="button" onClick={onFindMissing} className="shrink-0 rounded px-1 font-medium text-[var(--text)] hover:bg-[var(--border-strong)]">{t('media.findMissing')}</button>
        </div>
      ) : null}

      {notice ? (
        <div role="status" data-browser-notice="" className="mx-2.5 mb-2 flex shrink-0 items-start gap-2 rounded-md bg-[var(--bg-hover)] px-2 py-1.5 text-[12px] text-[var(--text-muted)]">
          <span className="min-w-0 flex-1">{notice}</span>
          <button type="button" aria-label={t('media.dismiss')} onClick={() => setNotice(null)}><X size={12} /></button>
        </div>
      ) : null}

      <div
        ref={gridRef}
        data-browser-scroll=""
        tabIndex={-1}
        className="relative min-h-0 flex-1 overflow-y-auto px-2.5 pb-[calc(var(--drawer-under,0px)+12px)] pt-1 outline-none"
        onPointerDown={startBox}
        /* a click on empty space (around the tiles, or in the gaps between them) lets go of what is picked */
        onClick={(e) => {
          if (boxed.current) { boxed.current = false; return; }
          if (!(e.target as Element).closest('[data-media-path], [data-media-folder], [data-media-new-folder], button')) { setPicked([]); showFile(null); }
        }}
        onContextMenu={(e) => {
          if ((e.target as Element).closest('[data-media-path], [data-media-folder], [data-media-new-folder], [data-media-upload], button, input, textarea')) return;
          e.preventDefault();
          if (!browser?.gathered) openMenuAt(e, blankMenu);
        }}
      >
        {!query.trim() ? browser?.explorer?.leading : null}
        {browser?.explorer?.hideItems && !query.trim() ? null : <>
        {marquee ? (
          <div className="pointer-events-none absolute z-20 rounded-[2px] border border-[var(--accent)] bg-[color-mix(in_srgb,var(--accent)_14%,transparent)]"
            style={{ left: marquee.left, top: marquee.top, width: marquee.right - marquee.left, height: marquee.bottom - marquee.top }} />
        ) : null}
        {media?.loading && !items?.length ? <div role="status" className="flex items-center justify-center gap-2 py-10 text-xs text-[var(--text-muted)]"><Loader2 size={15} className="animate-spin" />{t('projects.opening')}</div> : items && !items.length && !creating && !(flat ? [] : uploads.filter((u) => u.into === at)).length ? (
          flat && (!browser?.flat || query.trim() || view.filter !== 'all') ? <p className="px-1 pt-6 text-center text-[12px] text-[var(--text-muted)]">{t('media.noMatch')}</p> : browser?.emptyContent ?? (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center">
              <Clapperboard size={22} className="text-[var(--text-faint)]" />
              <div className="text-[13px] font-medium text-[var(--text)]">{browser?.empty?.title ?? t(at ? 'media.emptyFolder' : inSaved ? 'saved.emptyTitle' : 'media.emptyTitle')}</div>
              {at ? null : <p className="max-w-[30ch] text-[12px] leading-relaxed text-[var(--text-muted)]">{browser?.empty ? browser.empty.body : t(inSaved ? 'saved.emptyBody' : 'media.emptyBody')}</p>}
              {browser?.empty?.canImport !== false && !readOnly ? <button type="button" aria-haspopup={canChooseStorage ? 'menu' : undefined} onClick={openImport}
                className="mt-1 inline-flex h-7 items-center gap-1.5 rounded-md border border-[var(--border)] px-2.5 text-[12.5px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)]">
                <Plus size={13} />{t('media.import')}
              </button> : null}
            </div>
          )
        ) : (
          <div data-browser-grid="" className={rows ? '@container flex flex-col gap-px' : 'grid gap-x-2 gap-y-2.5'} style={rows ? undefined : { gridTemplateColumns: browser?.fixed && browser.display && browser.display.value !== 'list'
            ? `repeat(auto-fill, minmax(min(100%, ${RESOURCE_TILE_SIZE[browser.display.value]}px), ${RESOURCE_TILE_SIZE[browser.display.value]}px))`
            : `repeat(auto-fill, minmax(min(100%, ${browser?.display && browser.display.value !== 'list' ? RESOURCE_TILE_SIZE[browser.display.value] : browser?.tileMin ?? 104}px), 1fr))` }}>
            {rows ? (
              <div className="mb-1 flex h-7 shrink-0 select-none items-center gap-3 border-b border-[var(--frame-line,var(--border))] px-2 text-[11px] font-medium text-[var(--text-muted)]">
                <span className="w-[40px] shrink-0" />
                <span className="min-w-0 flex-1 truncate">{t('media.sort_name')}</span>
                <span className={COL_TYPE}>{t('assets.propType')}</span>
                <span className={COL_DIMS}>{t('assets.propDimensions')}</span>
                <span className={COL_SIZE}>{t('assets.propSize')}</span>
                <span className={COL_DUR}>{t('assets.propDuration')}</span>
              </div>
            ) : null}
            {creating ? <NewFolderTile row={rows} label={t('assets.newFolder')} onDone={(name) => void makeFolder(name)} onCancel={() => setCreating(false)} /> : null}
            {pendingFolder && !pendingListed ? <NewFolderTile row={rows} label={pendingFolder} /> : null}
            {(items ?? []).slice(0, renderCount).map((item) => item.type === 'folder' ? (
              <FolderTile
                key={`d:${item.rel}`}
                row={rows}
                name={item.name}
                count={item.count}
                covers={item.covers}
                linked={Boolean(media?.linkedDirs?.[item.rel])}
                offline={media?.linkedDirs?.[item.rel]?.missing ? t('resourceCenter.sourceOffline') : undefined}
                progress={progressInto(item.rel)}
                sources={sources}
                cut={browser?.transfer && clipboard?.action === 'cut' && clipboard.paths.includes(folderPath(item.rel))}
                pickKey={folderPath(item.rel)}
                selected={chosen.includes(folderPath(item.rel))}
                target={dropTarget === item.rel}
                renaming={renaming === folderPath(item.rel)}
                drop={dropProps(item.rel)}
                onDragStart={(e) => {
                  const keys = dragKeys(folderPath(item.rel));
                  e.dataTransfer.setData(FOLDER_DRAG, keys.join('\n'));
                  if (browser?.transfer && keys.some(entryProtected)) e.dataTransfer.setData(COPY_DRAG, '1');
                  carryReferences(e.dataTransfer, keys);
                  e.dataTransfer.effectAllowed = browser?.transfer ? 'all' : fileRef || inSaved || browser?.fromProject ? 'copyMove' : 'move';
                  dragPicture(e);
                }}
                onPress={(e) => press(item, e)}
                onOpen={() => openFolder(item.rel)}
                onMenu={(e) => menuFor(item, e)}
                onRename={(name) => void rename(folderPath(item.rel), name, true)}
                onCancelRename={() => setRenaming(null)}
              />
            ) : (
              <FileTile
                key={item.file.path}
                row={rows}
                refined={Boolean(browser)}
                file={item.file}
                sources={sources}
                duration={formatClipDuration(item.file.durationMs ?? 0)}
                where={repeated.has(item.file.name) ? item.file.path.slice(0, Math.max(0, item.file.path.lastIndexOf('/'))) || item.file.path : undefined}
                selected={browser?.check ? browser.check(item.file) : chosen.includes(item.file.path)}
                onCheck={browser?.onCheck}
                lit={litPath === item.file.path}
                revealed={flash?.path === item.file.path}
                {...(item.file.link ? { linkLabel: item.file.link.missing ? t('media.linkMissing') : t('media.linkedFrom').replace('{path}', item.file.link.to) } : {})}
                {...(addedPaths.has(item.file.path) ? { addedLabel: t('media.addedToTimeline') } : {})}
                {...(item.file.proxy && item.file.proxy.state !== 'ready' ? { proxyLabel: proxyText(item.file.proxy, t) } : {})}
                renaming={renaming === item.file.path}
                carryReferences={carryReferences}
                cut={browser?.transfer && clipboard?.action === 'cut' && clipboard.paths.includes(item.file.path)}
                deferPreview={browser?.deferPreview}
                copyDrag={Boolean(browser?.transfer && dragKeys(item.file.path).some(entryProtected))}
                fromProject={browser?.fromProject}
                moving={() => dragKeys(item.file.path)}
                dragFiles={() => inSaved || browser?.fromProject ? [] : asShown(dragKeys(item.file.path)).flatMap(key => { const entry = itemByKey.get(key); return entry?.type === 'file' ? [entry.file] : []; })}
                onPress={(e) => press(item, e)}
                {...(putIn && canAdd(item.file) ? { put: { words: t('filmLibrary.put'), run: () => putIn(dragKeys(item.file.path)) } } : {})}
                onOpen={browser?.onOpen ? () => browser.onOpen!(item.file) : undefined}
                typeText={browser?.badge?.(item.file) ?? badgeOf?.(item.file) ?? (item.file.bundle ? t(`saved.kind_${item.file.bundle.kind}`) : item.file.kind === 'mg' ? t('assets.kindPage') : extOf(item.file.name).toUpperCase())}
                library={inSaved}
                {...(stackCounts?.get(item.file.path) ? { versions: stackCounts.get(item.file.path)!, versionsLabel: t('made.versions').replace('{n}', String(stackCounts.get(item.file.path))) } : {})}
                {...(item.file.bundle?.props ? { componentMark: t('saved.component') } : {})}
                onMenu={(e) => menuFor(item, e)}
                onRename={(name) => void rename(item.file.path, name, false)}
                onCancelRename={() => setRenaming(null)}
              />
            ))}
            {uploads.filter((u) => flat || u.into === at).map((u) => <UploadTile key={u.id} upload={u} row={rows} />)}
          </div>
        )}
        {renderCount < (items?.length ?? 0) ? <div ref={moreRef} className="flex justify-center py-3"><button type="button" className="rounded-md px-3 py-1.5 text-xs text-[var(--text-muted)] hover:bg-[var(--bg-hover)]" onClick={() => setRenderCount(count => count + 160)}>{t('assetLibrary.loadMore')}</button></div> : null}
        </>}
      </div>

      {/* over a folder, the folder shows where they go */}
      {osDrag && dropTarget == null ? (
        <div data-media-drop-overlay="" className="pointer-events-none absolute inset-1 z-30 flex items-center justify-center rounded-lg border-2 border-dashed border-[var(--accent)] bg-[var(--bg-raised)]/80 text-[13px] text-[var(--text)]">
          <div className="px-4 text-center">
            {t(inSaved ? 'media.dropLibrary' : 'media.dropHint')}
            {canChooseStorage ? <div className="mt-1 text-xs text-[var(--text-muted)]">{t(browser?.dropMode === 'ask' ? 'desktopNavigation.libAskHint' : browser?.dropMode === 'copy' ? 'media.copyToLibrary' : browser?.dropMode === 'link' ? 'media.linkInPlace' : 'media.dropStorage')}</div> : null}
          </div>
        </div>
      ) : null}
      {transferTarget ? <ResourceDestinationDialog mode={transferTarget.mode} onBrowse={browser?.browseFolders} folders={folders.filter(rel => !browser?.protectedPath?.(folderPath(rel)) && !transferTarget.paths.some(path => folderPath(rel) === path || folderPath(rel).startsWith(`${path}/`)))} onClose={() => setTransferTarget(null)} onChoose={path => { void transferAll(transferTarget.paths, path, transferTarget.mode); setTransferTarget(null); }} /> : null}
      {menu ? <ContextMenu x={menu.x} y={menu.y} flipTo={menu.flipTo} items={menu.items} onClose={() => { setMenu(null); menuFrom.current = null; }} dense={menu.dense} trigger={menuFrom} /> : null}
      <ConfirmDialog
        open={moveAsk != null}
        title={t('media.moveAskTitle')}
        description={moveAsk ? `${t('media.moveAskBody')}\n\n${moveAsk.unseen.flatMap((u) => u.unseen.map((line) => `${u.file}: ${line}`)).slice(0, 6).join('\n')}` : ''}
        confirmLabel={t('media.moveAskConfirm')}
        cancelLabel={t('confirm.cancel')}
        onCancel={() => setMoveAsk(null)}
        onConfirm={() => { const ask = moveAsk; setMoveAsk(null); if (ask) void moveAll(ask.paths, ask.intoRel, true); }}
      />
      <ConfirmDialog
        open={confirm != null}
        title={!confirm ? '' : confirm.targets.every(target => browser?.isLinkEntry?.(target.path)) ? t('resourceCenter.removeLink') : confirm.targets.length > 1 ? t('media.deleteManyTitle').replace('{n}', String(confirm.targets.length))
          : confirm.targets[0]?.folder ? t('media.deleteFolderTitle').replace('{name}', confirm.name) : t('assets.deleteConfirmTitle')}
        description={(() => {
          if (!confirm) return '';
          if (confirm.targets.every(target => browser?.isLinkEntry?.(target.path))) return t('resourceCenter.removeLinkHint');
          const many = confirm.targets.length > 1;
          const hits = usedSrcs.filter((src) => confirm.targets.some((x) => srcHitsAsset(src, x.path) || src.startsWith(`${x.path}/`))).length;
          if (inSaved || !hits) return t(many ? 'media.deleteManyConfirm' : 'assets.deleteConfirm');
          if (many) return t(hits === 1 ? 'media.deleteManyAlsoClip' : 'media.deleteManyAlsoClips').replace('{n}', String(hits));
          return t(hits === 1 ? 'assets.deleteAlsoClip' : 'assets.deleteAlsoClips').replace('{n}', String(hits));
        })()}
        confirmLabel={t(confirm?.targets.every(target => browser?.isLinkEntry?.(target.path)) ? 'resourceCenter.removeLink' : 'assets.delete')}
        cancelLabel={t('confirm.cancel')}
        danger
        onCancel={() => setConfirm(null)}
        onConfirm={() => { const asked = confirm; setConfirm(null); if (asked) void remove(asked.targets); }}
      />
    </div>
  );
}

function BarButton({ label, on, onClick, children }: { label: string; on?: boolean; onClick: (e: React.MouseEvent<HTMLButtonElement>) => void; children: React.ReactNode }) {
  return (
    <Tooltip label={label} side="bottom">
      <button type="button" aria-label={label} aria-pressed={on} onClick={onClick}
        /* two states, on and off: hovered, only the ground lights; an on button keeps its color */
        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition hover:bg-[var(--bg-hover)] ${on ? 'text-[var(--accent)]' : 'text-[var(--text-muted)] hover:text-[var(--text)]'}`}>
        {children}
      </button>
    </Tooltip>
  );
}

function NameInput({ value, onDone, onCancel }: { value: string; onDone: (name: string) => void; onCancel: () => void }) {
  return (
    <input
      autoFocus
      defaultValue={value}
      onFocus={(e) => { const dot = value.lastIndexOf('.'); e.currentTarget.setSelectionRange(0, dot > 0 ? dot : value.length); }}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => { if (e.key === 'Enter') onDone(e.currentTarget.value); if (e.key === 'Escape') onCancel(); }}
      onBlur={(e) => onDone(e.currentTarget.value)}
      className="of-rename w-full min-w-0 text-[12px] text-[var(--text)]"
    />
  );
}

const TILE_BOX = 'relative aspect-video overflow-hidden rounded-md ring-2 transition';
/** A row of the list view, and its small picture. */
/** The media bar in full: before the pane is measured. */
const FULL_BAR: BarLayout = { field: true, uploadWord: true, tight: false, cramped: false };
const ROW = 'group flex h-9 min-w-0 cursor-default select-none items-center gap-3 rounded-md px-2';
const ROW_THUMB = 'relative h-[26px] w-[40px] shrink-0 overflow-hidden rounded-[4px] bg-[var(--bg-hover)]';
/** a row's icon (a folder, a file with no picture): in the pictures' column, unboxed */
const ROW_ICON = 'relative h-[26px] w-[40px] shrink-0';
/* the list's columns of facts, right of the name, as many as the pane is wide for (a container query on the list):
   the length always (a folder's count there), the size, the kind and the picture's size as it widens */
const COL = 'shrink-0 truncate text-right text-[11.5px] tabular-nums text-[var(--text-muted)]';
const COL_TYPE = `${COL} hidden w-11 @min-[340px]:block`;
const COL_DIMS = `${COL} hidden w-[76px] @min-[240px]:block`;
const COL_SIZE = `${COL} hidden w-14 @min-[410px]:block`;
const COL_DUR = `${COL} w-12`;
/** A file name's ending, without the dot (`png`), or '' when it has none. */
const extOf = (name: string) => /\.([^./\s]{1,8})$/.exec(name)?.[1] ?? '';

/** Whether a file can be a clip (a video, a still, a sound, a page; not a document). */
const canAdd = (file: WorkspaceResource) => file.kind === 'video' || file.kind === 'image' || file.kind === 'audio' || file.kind === 'mg';
/** A name as it is on disk: two spaces stay two (HTML would show one), so what the search is typed from is the name. */
const KEEP_SPACES: React.CSSProperties = { whiteSpace: 'pre' };

/**
 * A folder as a folder (FolderArt): its first pictures peeking out of it, so it reads as what it holds at a glance; an
 * empty one just the folder.
 */
function FolderTile(p: {
  name: string; count: number; covers: readonly WorkspaceResource[]; sources: MediaSources;
  /** Files on their way into it: their progress together, a bar along its cover. */
  progress?: number | undefined;
  /** A link to a folder kept elsewhere (a NAS). */
  linked?: boolean;
  /** That folder could not be reached when it was opened last (the NAS is off, the disk out): said, by its name. */
  offline?: string;
  /** Its key in what is picked (its path). */
  pickKey: string;
  cut?: boolean; selected: boolean; target: boolean; renaming: boolean;
  drop: { onDragOver: (e: React.DragEvent) => void; onDragLeave: (e: React.DragEvent) => void; onDrop: (e: React.DragEvent) => void };
  onDragStart: (e: React.DragEvent) => void;
  onPress: (e: React.MouseEvent) => void; onOpen: () => void; onMenu: (e: React.MouseEvent) => void;
  onRename: (name: string) => void; onCancelRename: () => void;
  /** A row of the list view, not a tile. */
  row?: boolean;
}) {
  const on = p.target || p.selected;
  if (p.row) {
    return (
      <div className={`${ROW} ${on ? 'bg-[var(--bg-pressed)]' : 'hover:bg-[var(--bg-hover)]'} ${p.target ? 'ring-1 ring-inset ring-[var(--accent)]' : ''}`}
        data-media-folder="" data-offline={p.offline ? "" : undefined} title={p.offline} data-cut={p.cut || undefined} data-selected={p.selected || undefined} data-media-key={p.pickKey} draggable={!p.renaming} onDragStart={p.onDragStart}
        onClick={p.onPress} onDoubleClick={p.onOpen} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); p.onMenu(e); }} {...p.drop}>
        <span className={ROW_ICON}>
          <span className="folder-row-icon"><FolderArt mini open={p.target} /></span>
          {p.offline || p.linked ? <span className="absolute bottom-0 right-0.5 text-[var(--text-muted)]">{p.offline ? <Unplug size={10} /> : <FolderSymlink size={10} />}</span> : null}
          {p.progress != null ? <UploadBar ratio={p.progress} /> : null}
        </span>
        <span className="min-w-0 flex-1">
          {p.renaming ? <NameInput value={p.name} onDone={p.onRename} onCancel={p.onCancelRename} />
            : <span className="block truncate text-[12.5px] text-[var(--text)]" style={KEEP_SPACES}>{p.name}</span>}
        </span>
        <span className={COL_TYPE} />
        <span className={COL_DIMS} />
        <span className={COL_SIZE} />
        <span className={COL_DUR}>{p.count ? String(p.count) : ''}</span>
      </div>
    );
  }
  const mark = p.offline ? <Unplug size={11} /> : p.linked ? <FolderSymlink size={11} /> : null;
  return (
    <div className="group min-w-0 cursor-default select-none" data-media-folder="" data-offline={p.offline ? "" : undefined} title={p.offline} data-cut={p.cut || undefined} data-selected={p.selected || undefined} data-media-key={p.pickKey} draggable={!p.renaming} onDragStart={p.onDragStart}
      onClick={p.onPress} onDoubleClick={p.onOpen} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); p.onMenu(e); }} {...p.drop}>
      <div className="pt-[7px]">
        <div className={`${TILE_BOX} folder-tile ${on ? 'ring-[var(--accent)]' : 'ring-transparent'}`} data-on={on || undefined}>
          <FolderArt sheets={p.covers.slice(0, 2).map((file) => (file.kind === 'mg' ? <PagePoster key={file.path} file={file} sources={p.sources} /> : <MediaPreview key={file.path} file={file} sources={p.sources} />))} open={p.target} mark={mark} count={p.count} />
          {p.progress != null ? <UploadBar ratio={p.progress} /> : null}
        </div>
      </div>
      <div data-card-caption="" className="mt-1 min-w-0 px-0.5 text-center">
        {p.renaming ? <NameInput value={p.name} onDone={p.onRename} onCancel={p.onCancelRename} />
          : <div className="truncate text-[12px] font-medium text-[var(--text)]" style={KEEP_SPACES}>{p.name}</div>}
      </div>
    </div>
  );
}

/** The folder being named; without `onDone`, one just named and on its way (its name, not a field). */
function NewFolderTile({ label, onDone, onCancel, row = false }: { label: string; onDone?: (name: string) => void; onCancel?: () => void; row?: boolean }) {
  if (row) {
    return (
      <div className={`${ROW} bg-[var(--bg-hover)]`} data-media-new-folder="">
        <span className={ROW_ICON}><span className="folder-row-icon"><FolderArt mini /></span></span>
        <span className="min-w-0 flex-1">
          {onDone ? <NameInput value={label} onDone={onDone} onCancel={onCancel ?? (() => {})} />
            : <span className="block truncate text-[12.5px] font-medium text-[var(--text)]" style={KEEP_SPACES}>{label}</span>}
        </span>
      </div>
    );
  }
  return (
    <div className="min-w-0" data-media-new-folder="">
      <div className="pt-[7px]">
        <div className={`${TILE_BOX} folder-tile ring-[var(--accent)]`} data-on=""><FolderArt /></div>
      </div>
      <div className="mt-1 min-w-0 px-0.5 text-center">
        {onDone ? <NameInput value={label} onDone={onDone} onCancel={onCancel ?? (() => {})} />
          : <div className="truncate text-[12px] font-medium text-[var(--text)]" style={KEEP_SPACES}>{label}</div>}
      </div>
    </div>
  );
}

function FileTile(p: {
  file: WorkspaceResource; sources: MediaSources; duration: string;
  cut?: boolean; copyDrag?: boolean; fromProject?: string; deferPreview?: boolean; refined?: boolean;
  /** Its folder, shown under the name (search results where the name repeats). */
  where?: string | undefined;
  selected: boolean; renaming: boolean;
  /** What a pill hovered in the app's chat points at. */
  lit?: boolean;
  revealed?: boolean;
  /** A drop in chat references the selection, keeping the primary file's timeline drag unchanged. */
  carryReferences: (data: DataTransfer, keys: readonly string[]) => void;
  /** What a drag of it moves into a folder: it, or every one picked with it. */
  moving: () => readonly string[];
  /** Plain project files a multi-drag carries to the timeline (empty when not one multi-drop handles). */
  dragFiles: () => ResourceDragItem[];
  onOpen?: (() => void) | undefined;
  /** beside a film: ＋ at its corner puts it in */
  put?: { words: string; run: () => void };
  onPress: (e?: React.MouseEvent) => void; onMenu: (e: React.MouseEvent) => void; onRename: (name: string) => void; onCancelRename: () => void;
  /** A link to media kept elsewhere: what to say of it (where it is kept, or that it cannot be reached). */
  linkLabel?: string;
  /** The short badge for a file used in the current timeline. */
  addedLabel?: string;
  /** Progress or failure for footage whose proxy is being prepared. */
  proxyLabel?: string;
  onCheck?: (file: WorkspaceResource, sources: MediaSources) => void;
  /** What kind of file it is, short (`PNG`, `Page`): the list view's Type. */
  typeText: string;
  /** A row of the list view, not a tile. */
  row?: boolean;
  /** In Saved: a drag of it says its place there (its files are brought into the project as it lands). */
  library?: boolean;
  /** It stands for this many versions of one thing (the others are listed in the inspector). */
  versions?: number;
  versionsLabel?: string;
  /** A bundle of Saved that offers properties: the word that marks it a component. */
  componentMark?: string;
}) {
  const bundle = p.file.bundle;
  const lit = p.lit || p.revealed;
  const FileIcon = KIND_ICON[p.file.kind];
  /* a row's picture: the file's own where it has one (a picture, a video, a page), else its kind's icon */
  const pictured = !p.deferPreview && !p.file.link?.missing && (p.file.kind === 'image' || p.file.kind === 'video' || p.file.kind === 'mg');
  const name = p.where ? p.file.path : p.file.name;
  const addedBadge = p.addedLabel ? (
    /* on a row's small picture there is no room for the word */
    p.row ? <span data-media-added="" role="img" aria-label={p.addedLabel} title={p.addedLabel} className="flex h-[13px] w-[13px] items-center justify-center rounded-full bg-black/65 text-white/90"><Check size={9} strokeWidth={3} /></span>
      : <span data-media-added="" className="truncate rounded bg-black/65 px-1 text-[9.5px] font-semibold leading-[15px] text-white/90">{p.addedLabel}</span>
  ) : null;
  return (
    <div
      className={p.row
        ? `${ROW} outline-none ${lit ? 'ring-1 ring-inset ring-[var(--accent)]' : ''} ${p.selected ? 'bg-[var(--bg-pressed)]' : 'hover:bg-[var(--bg-hover)]'}`
        : 'group min-w-0 cursor-default select-none outline-none'}
      data-resource-card={p.refined && !p.row ? '' : undefined}
      data-visual={p.refined && (p.file.kind === 'image' || p.file.kind === 'video') ? '' : undefined}
      data-renaming={p.renaming || undefined}
      data-selected={p.selected || undefined}
      data-cut={p.cut || undefined}
      data-checkable={p.onCheck ? '' : undefined}
      data-media-path={p.file.path}
      data-media-key={p.file.path}
      style={p.refined && !p.row && p.file.w && p.file.h
        ? { '--file-ratio': Math.max(0.6, Math.min(2.35, p.file.w / p.file.h)) } as React.CSSProperties : undefined}
      data-chat-lit={p.lit ? '' : undefined}
      data-media-revealed={p.revealed ? '' : undefined}
      title={p.file.proxy?.state === 'failed' && p.proxyLabel ? `${name}\n${p.proxyLabel}` : name}
      draggable={!p.renaming}
      /* a drag picks nothing: picking opens the inspector, and the pane laid out again under the pointer (or hidden for
         room) would lose the drag */
      onDragStart={(e) => {
        setResourceDragData(e.dataTransfer, p.library ? { ...p.file, saved: p.file.path } : p.fromProject ? { ...p.file, fromProject: p.fromProject } : p.file, p.dragFiles());
        dragPicture(e);
        const keys = p.moving();
        p.carryReferences(e.dataTransfer, keys);
        /* any file can go into a folder of this pane: a page's links are written again as it moves (Studio); one of
           another project's goes nowhere in it */
        if (!p.fromProject) e.dataTransfer.setData(FOLDER_DRAG, keys.join('\n'));
        if (p.copyDrag) e.dataTransfer.setData(COPY_DRAG, '1');
        e.dataTransfer.effectAllowed = p.library ? 'all' : 'copyMove';
      }}
      onDragEnd={() => clearResourceDrag()}
      /* focusable, so the keys pressed after picking it are the pane's (Delete asks to delete it) */
      tabIndex={-1}
      onClick={(e) => { e.currentTarget.focus({ preventScroll: true }); p.onPress(e); if (e.detail <= 1) p.onCheck?.(p.file, p.sources); }}
      onDoubleClick={p.onOpen}
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); p.onMenu(e); }}
    >
      {p.row ? (
        <>
          <span className={`${pictured ? ROW_THUMB : ROW_ICON} pointer-events-none`}>
            {!pictured ? <span className="absolute inset-0 flex items-center justify-center text-[var(--text-muted)]"><FileIcon size={17} strokeWidth={1.6} /></span> : p.file.kind === 'mg' ? <PagePoster file={p.file} sources={p.sources} /> : <MediaPreview file={p.file} sources={p.sources} />}
            {addedBadge ? <span className="absolute inset-x-0.5 top-0.5 z-10 flex">{addedBadge}</span> : null}
            {p.file.proxy && p.file.proxy.state !== 'ready' && p.file.proxy.state !== 'failed' ? <UploadBar ratio={p.file.proxy.state === 'making' ? p.file.proxy.ratio ?? 0 : -1} /> : null}
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            {p.renaming ? <NameInput value={p.file.name} onDone={p.onRename} onCancel={p.onCancelRename} />
              : (
                <span className="flex min-w-0 items-center gap-1" title={p.linkLabel}>
                  {p.file.link ? (p.file.link.missing ? <Unlink size={12} className="shrink-0 text-[var(--err)]" /> : <Link2 size={12} className="shrink-0 text-[var(--text-faint)]" />) : null}
                  <span className={`block truncate text-[12.5px] ${p.file.link?.missing ? 'text-[var(--text-faint)]' : 'text-[var(--text)]'}`} style={KEEP_SPACES}>{p.file.name}</span>
                </span>
              )}
            {p.where ? <span className="block truncate text-left text-[11px] text-[var(--text-faint)]" dir="rtl"><bdi>{p.where}</bdi></span> : null}
          </span>
          <span className={COL_TYPE}>{p.typeText}</span>
          <span className={COL_DIMS}>{p.file.w && p.file.h ? `${p.file.w} × ${p.file.h}` : ''}</span>
          <span className={COL_SIZE}>{p.file.size ? formatFileSize(p.file.size) : ''}</span>
          <span className={COL_DUR}>{p.duration}</span>
        </>
      ) : <>
      {/* the same room above as a folder's tile, so covers and names line up across a row */}
      <div data-card-cover="" className="pt-[7px]">
        <div data-card-thumb="" className={`${TILE_BOX} bg-[var(--bg-hover)] ${lit ? 'ring-[var(--accent)] shadow-[0_0_10px_1px_color-mix(in_srgb,var(--accent)_55%,transparent)]' : p.selected ? 'ring-[var(--accent)]' : 'ring-transparent group-hover:ring-[var(--border)]'}`}>
          {p.deferPreview || p.file.link?.missing ? <span className="absolute inset-0 flex items-center justify-center text-[var(--text-faint)]"><FileIcon size={20} /></span> : p.file.kind === 'mg' ? <PagePoster file={p.file} sources={p.sources} /> : <MediaPreview file={p.file} sources={p.sources} />}
          {/* a link to media kept elsewhere: marked; one that cannot be reached (a NAS that is off) says so over it */}
          {p.file.link?.missing ? (
            <span className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-1 bg-black/65 text-[10.5px] text-white/85" title={p.linkLabel}>
              <Unlink size={16} />{p.linkLabel}
            </span>
          ) : p.file.link ? (
            <span className="absolute bottom-1 left-1 z-10 flex h-4 w-4 items-center justify-center rounded bg-black/65 text-white" title={p.linkLabel}><Link2 size={10} /></span>
          ) : null}
          {p.file.proxy && p.file.proxy.state !== 'ready' && p.file.proxy.state !== 'failed' ? (
            <span className="absolute inset-x-0 bottom-0 z-10 h-1" title={p.proxyLabel}><UploadBar ratio={p.file.proxy.state === 'making' ? p.file.proxy.ratio ?? 0 : -1} /></span>
          ) : null}
          {addedBadge || p.componentMark || p.versions || p.duration ? (
            <div className="absolute inset-x-1 top-1 z-10 flex items-start justify-between gap-1">
              <div className="flex min-w-0 items-center gap-1">
                {addedBadge}
                {p.componentMark ? (
                  <span className="flex items-center gap-0.5 rounded bg-black/65 px-1 text-[9.5px] font-semibold leading-[15px] text-white/90"><ComponentIcon size={9} />{p.componentMark}</span>
                ) : null}
                {p.versions ? (
                  <span data-media-versions="" title={p.versionsLabel} className="flex items-center gap-0.5 rounded bg-black/65 px-1 text-[10.5px] tabular-nums leading-[16px] text-white"><Layers size={10} />{p.versions}</span>
                ) : null}
              </div>
              {p.duration ? <span className="shrink-0 rounded bg-black/65 px-1 text-[10.5px] tabular-nums leading-[16px] text-white">{p.duration}</span> : null}
            </div>
          ) : null}
          {p.put && !p.file.link?.missing ? <PlusButton words={p.put.words} onPress={p.put.run} /> : null}
          {bundle?.kind === 'group' && bundle.count ? (
            <span className="absolute bottom-1 left-1 z-10 flex items-center gap-0.5 rounded bg-black/65 px-1 text-[10.5px] tabular-nums leading-[16px] text-white"><Layers size={10} />{bundle.count}</span>
          ) : null}
        </div>
      </div>
      <div data-card-caption="" className="mt-1 min-w-0 px-0.5">
        {p.renaming ? <NameInput value={p.file.name} onDone={p.onRename} onCancel={p.onCancelRename} />
          : <div className="truncate text-[12px] text-[var(--text)]" style={KEEP_SPACES}>{p.file.name}</div>}
        {p.refined ? (() => {
          const size = p.file.w && p.file.h ? `${p.file.w} × ${p.file.h}` : p.file.size ? formatFileSize(p.file.size) : '';
          return <div data-card-meta="" className="flex min-w-0 items-center gap-1 text-[11px] leading-4 text-[var(--text-faint)]"><span className="shrink-0">{p.typeText}</span>{size ? <><span aria-hidden>·</span><span className="truncate tabular-nums">{size}</span></> : null}</div>;
        })() : null}
        {p.where ? <div className="truncate text-left text-[11px] text-[var(--text-faint)]" dir="rtl"><bdi>{p.where}</bdi></div> : null}
      </div>
      </>}
    </div>
  );
}

/** How much of a file is in: a bar along the bottom of its card. */
function UploadBar({ ratio }: { ratio: number }) {
  /* below 0: how much is in is not known (a copy made on this computer): the bar pulses */
  return (
    <span className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-1 bg-black/35">
      <span className={`block h-full bg-[var(--accent)] transition-[width] duration-200 ${ratio < 0 ? 'animate-pulse' : ''}`} style={{ width: `${ratio < 0 ? 100 : Math.round(ratio * 100)}%` }} />
    </span>
  );
}

/** A file on its way in, where it will be: a picture shows itself, anything else its icon; its progress inside. */
function UploadTile({ upload, row }: { upload: Upload; row: boolean }) {
  const pct = upload.ratio < 0 ? '' : `${Math.round(upload.ratio * 100)}%`;
  const Icon = KIND_ICON[upload.kind];
  const picture = upload.preview
    ? <img src={upload.preview} alt="" className="absolute inset-0 h-full w-full object-contain opacity-45" />
    : <span className="absolute inset-0 flex items-center justify-center"><Icon size={row ? 14 : 24} className="text-[var(--text-faint)]" /></span>;
  if (row) {
    return (
      <div className={ROW} data-media-upload="">
        <span className={ROW_THUMB}>{picture}<UploadBar ratio={upload.ratio} /></span>
        <span className="block min-w-0 flex-1 truncate text-[12.5px] text-[var(--text-muted)]" style={KEEP_SPACES}>{upload.name}</span>
        <span className={COL_DUR}>{pct}</span>
      </div>
    );
  }
  return (
    <div className="min-w-0 cursor-default select-none" data-media-upload="">
      <div className="pt-[7px]">
        <div className={`${TILE_BOX} bg-[var(--bg-hover)] ring-transparent`}>
          {picture}
          <span className="absolute inset-0 flex items-center justify-center text-[12px] font-medium tabular-nums text-white [text-shadow:0_1px_3px_rgba(0,0,0,0.7)]">{pct}</span>
          <UploadBar ratio={upload.ratio} />
        </div>
      </div>
      <div className="mt-1 min-w-0 px-0.5">
        <div className="truncate text-[12px] text-[var(--text-muted)]" style={KEEP_SPACES}>{upload.name}</div>
      </div>
    </div>
  );
}

/**
 * A web page's cover: its poster (the middle frame: a title that fades in is black on its first), else the scene
 * mark, on a checkerboard where the page leaves it clear. Whole and in its own shape, in the middle of the tile, as a
 * video's is (MediaPreview): a 4:3 film's page has the tile's ground at both sides. The mark shows until the poster has loaded, so a page whose poster can't be drawn (it throws) never shows the
 * browser's broken picture while it is asked again.
 */
function PagePoster({ file, sources }: { file: WorkspaceResource; sources: MediaSources }) {
  /* kept by the address they are about (it changes with the file and what it loads): a reset after the fact would
     undo a poster that came from the cache and loaded before it ran. Once one has loaded, it stays shown while the
     next is asked for (the browser keeps the last picture until the new one is in), so a change never flickers */
  const [loaded, setLoaded] = React.useState<string | null>(null);
  const [failed, setFailed] = React.useState<string | null>(null);
  const own = sources.pagePoster?.(file);
  /* drawn in the headless browser: asked for in turn with Studio's other media (lib/media-queue), once near the screen */
  const [nearRef, near] = useNearViewport<HTMLSpanElement>();
  const turn = useMediaImage(own && failed !== own ? own : null, near, 'visible');
  const src = turn && failed !== turn ? turn : null;
  const shown = src != null && loaded != null;
  return (
    <span ref={nearRef} className="absolute inset-0 flex items-center justify-center">
      {shown ? null : <span className="absolute inset-0 flex items-center justify-center"><Clapperboard size={20} className="text-[var(--text-muted)]" /></span>}
      {src ? (
        <img src={src} alt="" onLoad={() => setLoaded(src)}
          onError={(e) => { setLoaded(null); retryImage(e.currentTarget, () => setFailed(src)); }}
          className={`max-h-full min-w-0 max-w-full ${shown ? '' : 'invisible'}`} style={CLEAR} />
      ) : null}
    </span>
  );
}
