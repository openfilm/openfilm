/**
 * The Library, shared by the desktop page, a project chat and the home picker.
 * Place keys drive the same tabs, file locations and deep links everywhere.
 */
import * as React from 'react';
import {
  ArrowLeft, FolderX, Shapes, FileQuestion, Hash, Layers, ListFilter, Plus, Sparkles, Star, Trash2, Upload, X, PanelLeft, PanelRight, Info, FolderOpen, MoreHorizontal,
} from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { studioHost } from '@/lib/host';
import { useCurrentAccount } from '@/lib/community-profiles';
import { libraryMeta, matchesRule, useProjectAssets, useLibraryShelf, type LibraryRule } from '@/lib/library-meta';
import { relOf, useLibraryPlaces } from '@/lib/library-places';
import { inOwnPacks, inOwnPacksRel, OWN_KINDS, OWN_PACKS } from '@/lib/own-packs';
import { openPlugins } from '@/lib/plugins-window';
import { readResourceView, RESOURCE_VIEW_KEY, type ResourceView } from '@/lib/resource-center';
import { importIntoSaved, pickFromComputer, refreshSaved, SAVED, savedActions, savedSources, starSaved, useSavedListing, useStarredSaved } from '@/lib/saved';
import { sideHistory } from '@/lib/side-history';
import type { MediaSources, WorkspaceResource } from '@/lib/workspace-resources';
import { ConfirmDialog } from './ConfirmDialog';
import { ContextMenu, type ContextMenuEntry } from './ContextMenu';
import { Tooltip } from './Tooltip';
import { AssetViewer, FileStage, ItemStage, viewedKey, viewedName, type Viewed } from './viewer/AssetViewer';
import { mediaImportError, mediaPickerTitle, type ImportMode } from './media-import-menu';
import { Toast, useToast } from './Toast';
import { MEDIA_SORTS, MediaPool, type ImportProgress, type MediaPoolCommands, type MediaSort } from './MediaPool';
import { FileReview, type Review } from './library/FileReview';
import { FileTags } from './library/FileTags';
import { LibraryFileNav } from './library/LibraryFileNav';
import { collectionItems, AutoOpen, LibraryInspector, takeIntoProject } from './library/LibraryInspector';
import { byOpenFilm, makerName, nameOf, toggleFavorite, useLibraryFavorites, useLibraryIndex } from '@/lib/library';
import { LibraryDrawer, type LibraryActions } from './library/LibraryDrawer';
import { openInAssets } from './library/LibraryKind';
import { LibraryTabs } from './library/LibraryTabs';
import { PluginsPane } from './library/LazyPluginsPane';
import { api } from '@/api';
import { asHeld, heldPath } from '@/lib/home-library';
import type { HeldFile } from '@/lib/held-files';
import { openSettings } from '@/studio';
import { LibraryFileEmpty, fileImportItems, useFileImport } from './library/FileImport';
import { FileControls, type FileLayout, initialLayout } from './library/FileControls';
import { FILE_COLORS, useFileColors } from '@/lib/file-colors';
import {
  SidePageFrame, SidePageHead, SidePageMenuButton, SidePageSearch,
  useWheelZoom, type TileSize,
} from './SidePage';

const PLACE_KEY = 'openfilm.library-page.spot';
/** Single-click inspection is opt-in; selecting a file normally leaves the gallery in place. */
const AUTO_PREVIEW_KEY = 'openfilm.library-page.preview-auto';
/* how wide the side and the details pane were dragged */
const DETAILS_WIDTH_KEY = 'openfilm.library-page.details-width';

/** A width kept on this computer (a pane's, as it was dragged). */
function useKeptWidth(key: string, fallback: number): [number, (next: number) => void] {
  const [width, setWidth] = React.useState(() => { try { return Number(localStorage.getItem(key)) || fallback; } catch { return fallback; } });
  /* kept only once dragged: a width never chosen follows the default */
  const keep = React.useCallback((next: number) => {
    setWidth(next);
    try { if (next === fallback) localStorage.removeItem(key); else localStorage.setItem(key, String(Math.round(next))); } catch { /* private window */ }
  }, [key, fallback]);
  return [width, keep];
}

/** A rule between two panes, dragged to make the one beside it wider (`invert`: the one after it); a double click puts it back. */
function PaneEdge({ value, onChange, min, max, fallback, invert = false, label }: {
  value: number; onChange: (next: number) => void; min: number; max: number; fallback: number; invert?: boolean; label: string;
}) {
  const start = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const x0 = e.clientX;
    const w0 = value;
    const edge = e.currentTarget;
    edge.dataset.dragging = '';
    document.body.style.cursor = 'col-resize';
    const move = (ev: PointerEvent) => onChange(Math.min(max, Math.max(min, w0 + (invert ? x0 - ev.clientX : ev.clientX - x0))));
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      delete edge.dataset.dragging;
      document.body.style.cursor = '';
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  return <div role="separator" aria-orientation="vertical" aria-label={label} title={label} className="library-edge" onPointerDown={start} onDoubleClick={() => onChange(fallback)} />;
}
const TOOLS_KEY = 'openfilm.library-page.tools';
/** 插件和技能's five sorts by their names, as the Community names its kinds (tools:<sort>). */
const TOOL_SORT_TITLES: Readonly<Record<string, string>> = {
  editors: 'desktopNavigation.libEditors', connectors: 'desktopNavigation.libConnectors', skills: 'desktopNavigation.libSkills',
};
// A stale sidebar bookmark must never change the contents of the global file library.
const placeNow = (place: string) => {
  if (['tools', 'tools:services', 'tools:models'].includes(place)) return 'tools:skills';
  if (['recent', 'starred', 'packs', 'film', 'projects', 'project', 'cat:media'].includes(place)
      || place.startsWith('project:') || place.startsWith('kind:') || inOwnPacks(place)) return 'all';
  return place;
};

const sizeOf = (bytes: number) => bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`;
const extOf = (name: string) => (name.includes('.') ? name.split('.').pop()!.toUpperCase() : '');


function UnavailableLibrary() {
  const t = useT();
  const [path, setPath] = React.useState('');
  React.useEffect(() => {
    let live = true;
    void api.locations().then(({ saved }) => { if (live) setPath(saved.path); }, () => {});
    return () => { live = false; };
  }, []);
  return <div className="files-unavailable" role="alert">
    <FolderX size={34} strokeWidth={1.35} aria-hidden />
    <strong>{t('desktopNavigation.libUnavailable')}</strong>
    {path && <span dir="auto">{path}</span>}
    <div>
      <button type="button" onClick={refreshSaved} data-library-retry="">{t('desktopNavigation.libRetry')}</button>
      <button type="button" onClick={() => openSettings('storage')}>{t('desktopNavigation.libStorage')}</button>
    </div>
  </div>;
}

type LibraryProps = {
  projectId: string | null;
  docked?: React.ComponentProps<typeof LibraryDrawer>;
  home?: { held: readonly HeldFile[]; onPick: (files: readonly HeldFile[]) => void; onBrowse: () => void };
};

export function LibraryPage({ projectId, docked, home }: LibraryProps) {
  const embedded = Boolean(docked || home);
  const active = docked?.shown !== false;
  const [draft, setDraft] = React.useState<HeldFile[]>([]);
  const [savedRoot, setSavedRoot] = React.useState('');
  React.useEffect(() => {
    if (!home) return;
    let live = true;
    void api.locations().then(({ saved }) => { if (live) setSavedRoot(saved.path); }, () => {});
    return () => { live = false; };
  }, [Boolean(home)]);
  const t = useT();
  const toast = useToast();
  /* the Community's part is drawn afresh for another account in use */
  const account = useCurrentAccount();
  const { ready, folders, error: placesError } = useLibraryPlaces();
  const shelf = useLibraryShelf(active);
  const starred = useStarredSaved();
  // Reuse a file the current project already has.
  const film = useProjectAssets(projectId);
  const [opening] = React.useState(() => embedded ? undefined : sideHistory.pending('library'));
  const [spot, setSpot] = React.useState<string>(() => { if (docked) return 'project'; if (home) return 'all'; if (opening?.place) return placeNow(opening.place); try { return placeNow(localStorage.getItem(PLACE_KEY) ?? 'all'); } catch { return 'all'; } });
  const folder = spot.startsWith(`${SAVED}/`) ? folders.find((f) => f.path === spot) ?? null : null;
  const collection = spot.startsWith('collection:') || spot.startsWith('smart:') ? shelf?.collections.find((c) => c.id === spot.slice(spot.indexOf(':') + 1)) ?? null : null;
  const tag = spot.startsWith('tag:') ? spot.slice(4) : null;
  const kindSpot = spot.startsWith('cat:') ? { cat: spot.slice(4).split(':')[0] || 'media' } : null;
  /* 插件和技能 (tools, or one sort of them: tools:editors, tools:connectors, tools:skills) and the saved packs, drawn as
     the Community's pane draws them */
  const paneSpot = spot === 'tools' || spot.startsWith('tools:') ? 'tools' as const : null;
  const toolSort = spot.startsWith('tools:') ? spot.slice('tools:'.length) : null;
  const view = spot;
  const [opened, setOpened] = React.useState<string | null>(opening?.item ?? null);
  /* the plugin's or skill's page opened: its name, after the place in the bar */
  const [openedTitle, setOpenedTitle] = React.useState<string | null>(null);
  /* 素材 › a kind: the head's 新建素材包 starts naming one in the side (LibraryDrawer) */
  const newPack = React.useRef<(() => void) | null>(null);
  /* a file or a thing opened (a double click, Enter or Space): the asset viewer over the page, among those beside it */
  const [viewing, setViewing] = React.useState<{ list: Viewed[]; at: number } | null>(null);
  /* `sources`: how the files are reached (the library's; a project's for its media, 项目) */
  const viewFiles = React.useCallback((list: readonly WorkspaceResource[], file: WorkspaceResource, sources: MediaSources = savedSources) => {
    window.clearTimeout(autoDetails.current);
    const at = Math.max(0, list.findIndex((f) => f.path === file.path));
    setViewing({ list: (list.length ? list : [file]).map((f): Viewed => ({ kind: 'file', file: f, sources })), at });
  }, []);
  const [review, setReview] = React.useState<Review | null>(null);
  const [detailsOn, setDetailsOn] = React.useState(false);
  const keepDetails = setDetailsOn;
  /* a click on a file or a thing opens the right-side preview, unless switched off in its head */
  const [autoPreview, setAutoPreview] = React.useState(() => { try { return localStorage.getItem(AUTO_PREVIEW_KEY) === '1'; } catch { return false; } });
  const auto = { on: autoPreview, onToggle: () => { const next = !autoPreview; setAutoPreview(next); try { localStorage.setItem(AUTO_PREVIEW_KEY, next ? '1' : '0'); } catch { /* private window */ } } };
  /* the details pane opened by a click comes a moment after it: coming in, it lays the tiles out again, and a double
     click's second press would land on another tile (the file opened never was); a file opened, it does not come */
  const autoDetails = React.useRef(0);
  const opened_ = (shown: boolean) => {
    window.clearTimeout(autoDetails.current);
    if (!shown || !autoPreview || detailsOn || (files.current && files.current.clientWidth < 780)) return;
    autoDetails.current = window.setTimeout(() => keepDetails(true), 320);
  };
  React.useEffect(() => () => window.clearTimeout(autoDetails.current), []);
  /* 素材: the thing (or the file of a pack of the person's own) picked, previewed at the right */
  const [assetShown, setAssetShown] = React.useState<Viewed | null>(null);
  const libraryFavorites = useLibraryFavorites();
  const libraryIndex = useLibraryIndex();
  const projectTab = Boolean(docked && spot === 'project');
  React.useLayoutEffect(() => {
    if (projectTab && docked && docked.mediaScope !== 'project') docked.onMediaScope('project');
  }, [projectTab, docked?.mediaScope]);
  const fileBrowser = !projectTab && !paneSpot && !kindSpot;
  const [detailsWidth, setDetailsWidth] = useKeptWidth(DETAILS_WIDTH_KEY, 300);
  const [barMenu, setBarMenu] = React.useState<{ x: number; y: number; items: ContextMenuEntry[] } | null>(null);
  const command = (id: string, icon: React.ReactNode, label: string, off: boolean, run: (from: HTMLElement) => void) => (
    <Tooltip key={id} label={label} side="bottom"><button type="button" className="files-command" data-files-command={id} aria-label={label} disabled={off} onClick={(e) => run(e.currentTarget)}>{icon}</button></Tooltip>
  );
  const language = useLanguage();
  const [browseScope, setBrowseScope] = React.useState('');
  const browseDismiss = React.useRef<() => boolean>(() => false);
  const browseActions = React.useMemo<LibraryActions>(() => ({ add: (item) => openInAssets(item.cat, item.group, item.kind), tryOut: () => {} }), []);
  /* a place that is gone (a folder renamed or taken away, a collection deleted): back to All */
  React.useEffect(() => {
    if (ready && spot.startsWith(`${SAVED}/`) && !folder) setSpot('all');
    if (collection?.pack) setSpot('all');
    if (shelf && (spot.startsWith('collection:') || spot.startsWith('smart:')) && !collection) setSpot('all');
  }, [ready, shelf, spot, folder, collection]);
  const [at, setAt] = React.useState(opening?.at && !inOwnPacksRel(opening.at) ? opening.at : '');
  const [pending, setPending] = React.useState<{ id: string; rename: boolean } | null>(null);
  const [createdId, setCreatedId] = React.useState<string | null>(null);
  // Keep the folder tree beside the browser. A short chat column switches between the two in place.
  const body = React.useRef<HTMLDivElement>(null);
  const navTrigger = React.useRef<HTMLButtonElement>(null);
  const [narrow, setNarrow] = React.useState(false);
  const [wideFiles, setWideFiles] = React.useState(false);
  const [directoryOpen, setDirectoryOpen] = React.useState(false);
  const [sidebarHidden, setSidebarHidden] = React.useState(false);
  const [navWidth, setNavWidth] = useKeptWidth('openfilm.files.nav-width', 212);
  const showNav = fileBrowser && !placesError && (narrow ? directoryOpen : !sidebarHidden);
  const directoryOnly = narrow && showNav;
  React.useLayoutEffect(() => {
    const node = body.current;
    if (!node || !fileBrowser) return;
    const main = node.querySelector<HTMLElement>(':scope > .library-main');
    const measure = () => {
      if (node.clientWidth) setNarrow(node.clientWidth < 680);
      if (main?.clientWidth) setWideFiles(main.clientWidth > 730);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    if (main) observer.observe(main);
    return () => observer.disconnect();
  }, [fileBrowser]);
  const toggleNav = () => narrow ? setDirectoryOpen(!directoryOpen) : setSidebarHidden(!sidebarHidden);
  React.useEffect(() => {
    if (!active || !directoryOnly) return;
    const dismiss = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('[role=menu]') ||
          (e.target as Element)?.closest?.('.library-nav-naming,.file-tree-filter,[role=dialog]:not([data-home-picker]),dialog')) return;
      e.preventDefault(); e.stopPropagation();
      setDirectoryOpen(false);
      requestAnimationFrame(() => navTrigger.current?.focus());
    };
    document.addEventListener('keydown', dismiss, true);
    return () => document.removeEventListener('keydown', dismiss, true);
  }, [active, directoryOnly]);
  const search = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => {
    if (!active || !fileBrowser || viewing || review) return;
    const find = (e: KeyboardEvent) => {
      if (!e.defaultPrevented && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f' && search.current?.getClientRects().length && !search.current.closest('[inert]')) {
        e.preventDefault(); e.stopPropagation(); search.current.focus(); search.current.select();
      }
    };
    window.addEventListener('keydown', find, true);
    return () => window.removeEventListener('keydown', find, true);
  }, [fileBrowser, viewing, review, active]);
  React.useEffect(() => {
    if (!active || !fileBrowser || placesError) setReview(null);
  }, [active, fileBrowser, placesError]);
  const [query, setQuery] = React.useState('');
  const [display, setDisplay] = React.useState<ResourceView>(readResourceView);
  const [layout, setLayout] = React.useState<FileLayout>(initialLayout);
  const [picked, setPicked] = React.useState<WorkspaceResource | null>(null);
  const [selection, setSelection] = React.useState<WorkspaceResource[]>([]);
  React.useEffect(() => {
    if (selection.length > 1) opened_(true);
  }, [selection]);
  const ordered = React.useRef<readonly WorkspaceResource[]>([]);
  const [tagFocus, setTagFocus] = React.useState(0);
  const commands = React.useRef<MediaPoolCommands | null>(null);
  /* the order, kept on this computer; the filters, for the place shown (taken off as one goes elsewhere) */
  const [sort, setSortState] = React.useState<MediaSort>(() => {
    try { const kept = (JSON.parse(localStorage.getItem(TOOLS_KEY) ?? 'null') as { sort?: MediaSort } | null)?.sort; return kept && MEDIA_SORTS.includes(kept) ? kept : 'time'; } catch { return 'time'; }
  });
  const [descending, setDescending] = React.useState(() => {
    try { return (JSON.parse(localStorage.getItem(TOOLS_KEY) ?? 'null') as { descending?: boolean } | null)?.descending ?? (sort === 'time' || sort === 'duration'); }
    catch { return sort === 'time' || sort === 'duration'; }
  });
  const setSort = (next: MediaSort, desc = next === 'time' || next === 'duration') => {
    setSortState(next); setDescending(desc);
    try { localStorage.setItem(TOOLS_KEY, JSON.stringify({ sort: next, descending: desc })); } catch { /* private window */ }
  };
  const [filters, setFilters] = React.useState<LibraryRule>({});
  /* 插件和技能's filter: all of them, those on, those off */
  const [toolState, setToolState] = React.useState<'all' | 'on' | 'off'>('all');
  const [zoom, setZoom] = useKeptWidth('openfilm.library-page.zoom', 180);
  const gridSize: TileSize = zoom < 150 ? 'small' : zoom > 220 ? 'large' : 'medium';
  const files = React.useRef<HTMLDivElement>(null);
  const [goTo, setGoTo] = React.useState<{ path: string; seq: number } | undefined>(() => at ? { path: at, seq: 1 } : undefined);
  const go = (path: string) => { setReview(null); setPicked(null); setSelection([]); setAt(path); setGoTo((old) => ({ path, seq: (old?.seq ?? 0) + 1 })); };
  // Match file names, tags and notes locally. A folder search includes its descendants.
  const listingView = view === 'unused' || view === 'duplicates' ? view
    : collection && !collection.rule ? `collection:${collection.id}` : spot.startsWith('tag:') ? spot : folder ? '' : 'files';
  const browsing = Boolean(folder) || spot === 'all';
  const looking = Boolean(query.trim() || Object.keys(filters).length);
  const overview = browsing && ((!at && !folder) || looking);
  const listing = useSavedListing(active && fileBrowser && ready, true, {
    base: folder ? relOf(folder.path) : '', at: browsing ? at : '', view: browsing ? (overview ? 'files' : '') : listingView,
    probeAll: Boolean(filters.orientation || filters.duration || sort === 'duration'),
  });
  /* a smart collection's rule is its filters, shown as chips to change and keep again */
  const smartLoaded = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!spot.startsWith('smart:') || !collection?.rule || smartLoaded.current === spot) return;
    smartLoaded.current = spot;
    const { query: savedSearch = '', ...rest } = collection.rule;
    setFilters(rest);
    setQuery(typeof savedSearch === 'string' ? savedSearch : '');
  }, [spot, collection]);
  const words = spot === 'tags' ? '' : query.trim().toLowerCase();
  const smartRule = React.useMemo(() => ({ ...filters, ...(words ? { query: words } : {}) }), [filters, words]);
  const searchable = (spot === 'all' && !at) || Boolean(collection?.rule);
  const candidates = React.useMemo(() => {
    if (!fileBrowser || !listing.ready) return [];
    return listing.files.filter(file => {
      if (inOwnPacks(file.path)) return false;
      if (spot === 'unfiled' && relOf(file.path).includes('/')) return false;
      const meta = listing.meta[file.path];
      if (spot === 'untagged' && meta?.tags?.length) return false;
      return matchesRule(file, meta, smartRule, starred);
    });
  }, [listing, smartRule, starred, fileBrowser, spot]);
  const colors = useFileColors(candidates, active ? filters.color : undefined);
  const shown = React.useMemo(() => {
    if (!fileBrowser || !listing.ready) return null;
    const files = filters.color ? candidates.filter(f => colors.matches.has(f.path)) : candidates;
    return { ...listing, files, dirs: listing.dirs.filter(d => !inOwnPacksRel(d)), made: (listing.made ?? []).filter(d => !inOwnPacksRel(d)) };
  }, [listing, fileBrowser, candidates, filters.color, colors.matches]);
  const { mode, setMode, decide, dialog } = useFileImport(active && fileBrowser);
  const onImport = React.useCallback((list: File[], into: string, progress: ImportProgress, choice: ImportMode = 'copy') =>
    importIntoSaved(list, into, progress, t(choice === 'link' ? 'desktopNavigation.libLinkUnsupported' : 'assets.uploadFailed'), choice), [t]);
  const choose = (next: string) => {
    window.clearTimeout(autoDetails.current);
    setDirectoryOpen(false);
    setReview(null);
    if (docked && next === 'project') docked.onMediaScope('project');
    setOpened(null); setOpenedTitle(null); setAssetShown(null); setBarMenu(null);
    setPending(null); setCreatedId(null);
    setSpot(next); setAt(''); setQuery(''); setPicked(null); setSelection([]); setGoTo(undefined); setFilters({}); setToolState('all'); smartLoaded.current = null;
    if (next === 'all') go('');
    if (next === spot && collection?.rule) {
      const { query: savedSearch, ...rest } = collection.rule;
      setFilters(rest); setQuery(typeof savedSearch === 'string' ? savedSearch : '');
    }
    if (embedded) return;
    try { localStorage.setItem(PLACE_KEY, next); } catch { /* private window */ }
  };
  React.useLayoutEffect(() => {
    if (docked?.mediaRequest != null) choose('project');
  }, [docked?.mediaRequest]);
  React.useLayoutEffect(() => {
    const req = docked?.openRequest;
    if (req) choose('cat:' + req.category);
  }, [docked?.openRequest]);
  const show = (view: ResourceView) => { setDisplay(view); try { localStorage.setItem(RESOURCE_VIEW_KEY, view); } catch { /* private window */ } };
  /* A pinch and the slider share one scale. Below the smallest thumbnail is the list. */
  /* (listened to whenever the files are on the page: one opened on 素材 or 插件和技能 first has none to listen to yet) */
  useWheelZoom(files, (bigger) => {
    if (display === 'list') { if (bigger) { setZoom(96); show('small'); } return; }
    if (zoom <= 96 && !bigger) { show('list'); return; }
    setZoom(Math.min(320, Math.max(96, zoom + (bigger ? 24 : -24))));
  }, active && ready && fileBrowser && spot !== 'duplicates' && listing.ready);
  /* the files picked, while they are still listed */
  const visibleFiles = React.useMemo(() => new Map(shown?.files.map(file => [file.path, file])), [shown]);
  const listed = React.useMemo(() => new Set(visibleFiles.keys()), [visibleFiles]);
  const selectedFiles = React.useMemo(() => (selection.length > 1 ? selection : picked ? [picked] : selection).flatMap(f => {
    const current = visibleFiles.get(f.path);
    return current ? [current] : [];
  }), [visibleFiles, selection, picked]);
  const crumbs = browsing && at ? at.split('/') : [];
  /* a place under the packs' folder (kept from before): the top of 文件 instead */
  React.useEffect(() => { if (spot === 'all' && at && inOwnPacksRel(at)) setAt(''); }, [spot, at]);
  React.useEffect(() => { if (!embedded) sideHistory.here({ page: 'library', place: spot, at: browsing ? at : '', ...(opened ? { item: opened } : {}) }); }, [spot, at, browsing, opened]);
  const chooseRef = React.useRef<(next: string) => void>(() => {});
  chooseRef.current = (next: string) => { if (next !== spot) choose(next); };
  React.useEffect(() => embedded ? undefined : sideHistory.register('library', (to) => {
    if (to.page !== 'library') return;
    if (to.place) chooseRef.current(placeNow(to.place));
    if (to.place && placeNow(to.place) !== to.place) go('');
    else if (to.at || to.place === 'all') go(to.at && !inOwnPacksRel(to.at) ? to.at : '');
    setOpened(to.item ?? null);
  }), []);

  // Distinguish removing a link from editing the files it points to.
  const linked = React.useMemo(() => {
    const map = new Map(folders.filter(f => f.link).map(f => [f.path, f.link]));
    for (const [rel, link] of Object.entries(listing.linkedDirs ?? {})) map.set(rel.startsWith(SAVED + '/') ? rel : listing.dir + '/' + rel, link);
    return map;
  }, [folders, listing]);
  const inExternal = (path: string) => [...linked.keys()].some(key => path.startsWith(key + '/'));
  const readOnly = (path: string) => linked.has(path) || inExternal(path);

  // The picker, context menu and drag-and-drop all target the visible directory.
  const intoFolder = [folder?.path ?? SAVED, at].filter(Boolean).join('/');
  const bringIn = async (isFolder: boolean, connect = false) => {
    try {
      const title = connect ? 'desktopNavigation.libConnectDrive' : mode !== 'ask' ? mediaPickerTitle(mode, isFolder)
        : isFolder ? 'desktopNavigation.libChooseFolder' : 'desktopNavigation.libChooseFiles';
      const paths = await pickFromComputer(t(title), isFolder);
      if (paths === 'no-dialog') {
        if (mode !== 'link' && !isFolder) commands.current?.chooseFiles();
        else toast.showError(t(mode === 'link' || connect ? 'desktopNavigation.libLinkUnsupported' : 'media.noDialog'));
        return;
      }
      if (!paths.length) return;
      // Connecting a drive explicitly creates a link, independently of the import preference.
      const choice = connect ? 'link' : await decide(paths.map(path => path.split(/[\\/]/).pop() || path));
      if (!choice) return;
      const [landed] = await savedActions.bring(paths, connect ? SAVED : intoFolder, choice);
      if (landed && (connect || isFolder)) { choose('all'); go(relOf(landed)); }
    } catch (error) { toast.showError(mediaImportError(t, error)); }
  };
  const dropIntoTree = async (files: File[], path: string) => {
    const choice = await decide(files.map(f => f.name));
    if (!choice) return;
    try {
      await onImport(files, path, () => {}, choice);
      choose('all'); go(relOf(path));
    } catch (error) { toast.showError(mediaImportError(t, error)); }
  };
  const writable = browsing && !readOnly(intoFolder) && ready && !placesError;
  const emptyLibrary = writable && !looking && !at && !folder && !shown?.files.length;
  const imports = { mode, setMode, pick: bringIn };

  /* a collection just made from a menu: shown, its name to type */
  const madeCollection = (id: string) => setPending({ id, rename: true });
  React.useEffect(() => {
    const made = pending && shelf?.collections.find(c => c.id === pending.id);
    if (!pending || !made) return;
    choose((made.rule ? 'smart:' : 'collection:') + made.id);
    if (pending.rename) { setDirectoryOpen(narrow); setSidebarHidden(false); }
    setCreatedId(pending.rename ? made.id : null);
  }, [pending, shelf]);
  const saveSmart = async () => {
    if (collection?.rule) { await libraryMeta.collection('rule', { id: collection.id, rule: smartRule }); return; }
    const id = await libraryMeta.collection('create', { name: t('desktopNavigation.libSmartCollection'), rule: smartRule });
    if (id) madeCollection(id);
  };

  const fileMenu = (list: WorkspaceResource[], dirs: readonly string[] = []): ContextMenuEntry[] => {
    const paths = list.map((f) => f.path);
    if (!list.length) return [];
    const only = list.length === 1 && !dirs.length ? list[0]! : null;
    return [
      { id: 'sep-lib', separator: true },
      ...((!browsing || overview) && only ? [{ id: 'show', icon: <FolderOpen size={14} />, label: t('desktopNavigation.libShowInFolder'), onSelect: () => {
        const rel = only.path.startsWith(`${SAVED}/`) ? only.path.slice(SAVED.length + 1) : only.path;
        choose('all'); go(rel.split('/').slice(0, -1).join('/')); setPicked(only);
      } }] : []),
      { id: 'rating', icon: <Star size={14} fill="currentColor" />, label: t('desktopNavigation.libRating'),
        submenu: [5, 4, 3, 2, 1, 0].map((n) => ({ id: `r${n}`, label: n ? '★'.repeat(n) : t('desktopNavigation.libNoRating'), onSelect: () => void libraryMeta.edit(paths, { rating: n }) })) },
      { id: 'collection', icon: <Layers size={14} />, label: t('desktopNavigation.libAddToCollection'),
        submenu: collectionItems(shelf, paths, t('desktopNavigation.libNewCollectionName'), madeCollection, {
          included: new Set(shelf?.collections.filter(c => paths.every(path => c.ids?.includes(listing.meta[path]?.id ?? ''))).map(c => c.id)),
          onError: e => toast.showError(mediaImportError(t, e)),
        }) },
      ...(spot.startsWith('collection:') && collection ? [{ id: 'out', icon: <X size={14} />, label: t('desktopNavigation.libRemoveFromCollection'), onSelect: () => void libraryMeta.collection('remove', { id: collection.id, paths }) }] : []),
      { id: 'tags', icon: <Hash size={14} />, label: t('desktopNavigation.libAddTags'), onSelect: () => { keepDetails(true); setSelection(list); if (list.length === 1) setPicked(list[0]!); setTagFocus((n) => n + 1); } },
      ...(projectId ? [{ id: 'film', icon: <Plus size={14} />, label: t('desktopNavigation.libAddHere'), onSelect: () => { for (const f of list) void takeIntoProject(projectId, f).catch(e => toast.showError(mediaImportError(t, e))); } }] : []),
    ];
  };
  /* the tiles' words: the kind, then the stars */
  const badge = (file: WorkspaceResource) => {
    const stars = shown?.meta[file.path]?.rating ?? 0;
    const kind = file.kind === 'mg' ? t('assets.kindPage') : extOf(file.name);
    const said = stars ? `${kind} · ${'★'.repeat(stars)}` : kind;
    return film.inProject.has(file.path) ? `${t('desktopNavigation.libFilm')} · ${said}` : said;
  };

  const draftPaths = React.useMemo(() => new Set(draft.map(f => f.path)), [draft]);
  const heldPaths = React.useMemo(() => new Set(home?.held.map(f => f.path)), [home?.held]);
  const chosen = React.useMemo(() => {
    if (!home) return selectedFiles;
    if (!savedRoot || !draftPaths.size) return [];
    return shown?.files.filter(f => draftPaths.has(heldPath(f, savedRoot, true) ?? '')) ?? [];
  }, [home, savedRoot, draftPaths, shown, selectedFiles]);
  const draftSelection = home && savedRoot ? {
    check: (file: WorkspaceResource) => {
      const path = heldPath(file, savedRoot, true);
      return Boolean(path && (heldPaths.has(path) || draftPaths.has(path)));
    },
    onCheck: (file: WorkspaceResource, sources: MediaSources = savedSources) => {
      const entry = asHeld(file, savedRoot, sources, true);
      if (!entry || heldPaths.has(entry.path)) return;
      setDraft(was => was.some(f => f.path === entry.path) ? was.filter(f => f.path !== entry.path) : [...was, entry]);
    },
  } : {};
  // Keep the media grid mounted so closing a preview preserves the selection and scroll position.
  const openReview = (file: WorkspaceResource) => {
    window.clearTimeout(autoDetails.current);
    const list = ordered.current;
    const index = list.findIndex(item => item.path === file.path);
    setReview({ list: index < 0 ? [file] : list, index: Math.max(0, index) });
  };
  const stepReview = (index: number) => {
    if (!review) return;
    setReview({ ...review, index });
    if (!home) setPicked(review.list[index]!);
  };
  const focusAfterReview = React.useRef<string | undefined>(undefined);
  const closeReview = () => {
    focusAfterReview.current = review?.list[review.index]?.path;
    setReview(null);
  };
  React.useLayoutEffect(() => {
    const path = focusAfterReview.current;
    if (review || !path) return;
    focusAfterReview.current = undefined;
    const card = files.current?.querySelector<HTMLElement>(`[data-media-path="${CSS.escape(path)}"]`);
    if (card) { card.focus({ preventScroll: true }); card.scrollIntoView({ block: 'nearest' }); }
    else files.current?.querySelector<HTMLElement>('[data-browser-scroll]')?.focus();
  }, [review]);
  // On small screens the inspector overlays the image. Only open it on an explicit request.
  React.useLayoutEffect(() => {
    if (!wideFiles) setReview(prev => prev?.details ? { ...prev, details: undefined } : prev);
  }, [wideFiles]);
  const inspectFiles = React.useMemo(() => review ? [review.list[review.index]!] : chosen, [review, chosen]);
  // Keep an open inspector docked across folder changes. Reflowing on the first click
  // would move the file out from under the second click of a double-click.
  const canDock = wideFiles && spot !== 'tags' && spot !== 'duplicates' && Boolean(shown?.files.length);
  const inspecting = review ? (review.details ?? wideFiles) : detailsOn && (canDock || chosen.length > 0);
  React.useLayoutEffect(() => {
    if (fileBrowser && !wideFiles && !chosen.length) setDetailsOn(false);
  }, [fileBrowser, wideFiles, chosen.length]);
  const placeName = kindSpot?.cat === 'media' ? t('desktopNavigation.libPacks') : kindSpot ? t(`assetDrawer.cat_${kindSpot.cat}`)
    : paneSpot ? t(TOOL_SORT_TITLES[toolSort ?? ''] ?? 'desktopNavigation.libTools')
    : folder ? folder.name : collection ? collection.name : tag ? `#${tag}`
    : spot === 'unfiled' ? t('desktopNavigation.libUnfiled') : spot === 'untagged' ? t('desktopNavigation.libUntagged')
    : spot === 'tags' ? t('desktopNavigation.libManageTags')
    : spot === 'unused' ? t('desktopNavigation.libUnused') : spot === 'duplicates' ? t('desktopNavigation.libDuplicates') : t('desktopNavigation.libAllFiles');
  const note = kindSpot ? (kindSpot.cat === 'voice' ? t('desktopNavigation.libVoiceNote') : kindSpot.cat === 'media' ? t('desktopNavigation.libMediaNote') : t('desktopNavigation.libKindNote').replace('{kind}', t(`assetDrawer.cat_${kindSpot.cat}`)))
    : t('desktopNavigation.libToolsNote');
  /* 素材 › a kind › one of its packs (cat:<kind>:<group>): the pack's name after the kind's, the kind a way back to it */
  const packGroup = kindSpot ? spot.split(':').slice(2).join(':') || undefined : undefined;
  /* the filters: a menu of them; each one on, a chip to take off; all of them kept as a smart collection */
  const setRule = (next: Partial<LibraryRule>) => setFilters((was) => {
    const now = { ...was, ...next };
    for (const key of Object.keys(now) as (keyof LibraryRule)[]) if (now[key] === undefined || now[key] === 0 || now[key] === false || (Array.isArray(now[key]) && !(now[key] as string[]).length)) delete now[key];
    return now;
  });
  const shapeWord = { landscape: t('desktopNavigation.libLandscape'), portrait: t('desktopNavigation.libPortrait'), square: t('desktopNavigation.libSquare') };
  const lengthWord = { short: t('desktopNavigation.libShort'), medium: t('desktopNavigation.libMedium'), long: t('desktopNavigation.libLong') };
  const chips: { key: string; label: string; off: () => void }[] = [
    ...(filters.kind ? [{ key: 'kind', label: t(`media.filter_${filters.kind}`), off: () => setRule({ kind: undefined }) }] : []),
    ...(filters.minRating ? [{ key: 'rating', label: t('desktopNavigation.libFilterAtLeast').replace('{n}', String(filters.minRating)), off: () => setRule({ minRating: 0 }) }] : []),
    ...(filters.orientation ? [{ key: 'shape', label: shapeWord[filters.orientation], off: () => setRule({ orientation: undefined }) }] : []),
    ...(filters.duration ? [{ key: 'length', label: lengthWord[filters.duration], off: () => setRule({ duration: undefined }) }] : []),
    ...(filters.tags ?? []).map((one) => ({ key: `tag:${one}`, label: `#${one}`, off: () => setRule({ tags: filters.tags?.filter((x) => x !== one) }) })),
    ...(filters.color ? [{ key: 'color', label: t('desktopNavigation.libColors').split('|')[Object.keys(FILE_COLORS).indexOf(filters.color)] ?? t('desktopNavigation.libColor'), off: () => setRule({ color: undefined }) }] : []),
  ];

  const selectionTools = chosen.length ? (
    <div className="file-selection" role="toolbar" data-file-selection="" aria-label={t('desktopNavigation.libCommands')}>
      {!home && <span>{t('desktopNavigation.libSelected').replace('{n}', String(chosen.length))}</span>}
      {command('collect', <Layers size={16} />, t('desktopNavigation.libAddToCollection'), false, el => {
        const r = el.getBoundingClientRect();
        setBarMenu({ x: r.left, y: r.bottom, items: collectionItems(shelf, chosen.map(f => f.path), t('desktopNavigation.libNewCollectionName'), madeCollection) });
      })}
      {command('tag', <Hash size={16} />, t('desktopNavigation.libAddTags'), false, () => { keepDetails(true); setTagFocus(n => n + 1); })}
      {command('info', <Info size={16} />, t('desktopNavigation.libDetailsPane'), false, () => keepDetails(!detailsOn))}
      {command('actions', <MoreHorizontal size={17} />, t('desktopNavigation.libCommands'), false, el => {
        const r = el.getBoundingClientRect();
        setBarMenu({ x: r.left, y: r.bottom, items: fileMenu(chosen).slice(1) });
      })}
      {docked?.onReferFile && <button type="button" className="file-send" onClick={() => chosen.forEach(f => docked.onReferFile?.(f))}>{t('desktopNavigation.libRefer')}</button>}
    </div>
  ) : null;

  return (
    <SidePageFrame kind="library" data={{ 'data-library-page': '', 'data-library-surface': docked ? 'chat' : home ? 'home' : 'page',
      ...(docked ? { 'data-studio-library': '' } : {}) }}>
      <LibraryTabs projectId={projectId} project={Boolean(docked)} recording={docked?.recorder?.state === 'recording'}
        active={projectTab ? 'project' : fileBrowser ? 'files' : kindSpot ? `cat:${kindSpot.cat}` : spot} onChoose={choose} />
      {projectTab && docked ? <div data-project-media="" className="relative flex min-h-0 min-w-0 flex-1 flex-col"
        style={{ '--drawer-under': `${docked.under ?? 0}px` } as React.CSSProperties}>
        {docked.mediaScope === 'project' ? docked.media(null) : null}
      </div> : (
      <div className="library-body" ref={body} data-spot={spot} data-directory-only={directoryOnly || undefined} data-files-browser={fileBrowser ? '' : undefined}
        style={docked && fileBrowser ? { '--drawer-under': `${docked.under ?? 0}px` } as React.CSSProperties : undefined}>
        {showNav && <>
          <div className="file-sidebar" style={{ width: directoryOnly ? '100%' : navWidth }}>
            {directoryOnly && <button type="button" className="file-sidebar-back" data-files-command="navigation" onClick={toggleNav} aria-expanded="true">
              <ArrowLeft size={15} />{crumbs.at(-1) ?? placeName}
            </button>}
            <LibraryFileNav spot={spot} onChoose={choose} shelf={shelf} onImport={dropIntoTree}
              folders={folders} listed={listed} linked={linked} stats={listing.navStats} at={folder ? [relOf(folder.path), at].filter(Boolean).join('/') : browsing ? at : ''}
              onFolder={path => { choose('all'); go(path); }}
              move={folder || spot === 'duplicates' || !shown ? undefined : (paths, rel) => commands.current?.move(paths, rel)}
              onConnect={() => void bringIn(true, true)} onError={message => toast.showError(message)}
              createdId={createdId} onCreated={id => setPending({ id, rename: false })} />
          </div>
          {!directoryOnly && <PaneEdge value={navWidth} onChange={setNavWidth} min={168} max={320} fallback={212} label={t('desktopNavigation.libResize')} />}
        </>}
        <div className="library-main">
          {paneSpot && opened && <button className="library-back" type="button" onClick={() => setOpened(null)}>
            <ArrowLeft size={16} />{openedTitle ?? placeName}
          </button>}
          {fileBrowser || (paneSpot && opened) ? null : <SidePageHead title={<span>{placeName}</span>} note={note}
            actions={kindSpot?.cat === 'voice' ? null : kindSpot ? (() => {
              /* Assets' kinds (every one but the voices): New asset pack the main thing, Get from the Community beside it */
              const makes = Boolean(kindSpot && (OWN_KINDS as readonly string[]).includes(kindSpot.cat));
              return <>
                <button type="button" className={makes ? 'side-page-quiet' : 'side-page-primary'} onClick={() => openPlugins(!kindSpot || kindSpot.cat === 'voice' ? { line: 'assets' } : { line: `kind:${kindSpot.cat}` as `kind:${'sound'}` })}>
                  <Shapes size={15} strokeWidth={1.8} aria-hidden />{t('assetDrawer.getMore')}
                </button>
                {makes ? <button type="button" className="side-page-primary" data-library-new-pack="" onClick={() => newPack.current?.()}><Plus size={15} strokeWidth={2} aria-hidden />{t('assetDrawer.newPack')}</button> : null}
              </>;
            })() : paneSpot ? <>
              {/* one's own: a folder or a GitHub address, its kind read from what it is
                  (a skill, a plugin, a connector's plugin; the desktop app's dialog, apps/desktop/chat AddSkill) */}
              {studioHost?.skills?.add ? (
                <button type="button" className="side-page-quiet" data-library-import-code="" onClick={() => studioHost?.skills?.add?.()}>
                  <Upload size={14} strokeWidth={2.2} aria-hidden />{t('assetDrawer.importAny')}
                </button>
              ) : null}
              <button type="button" className="side-page-primary" onClick={() => openPlugins(toolSort === 'skills' ? { line: 'skills' } : { line: 'plugins', sub: toolSort })}>
                <Shapes size={15} strokeWidth={1.8} aria-hidden />{t('assetDrawer.getMore')}
              </button>
            </> : null} />}
          {kindSpot ? (
            /* the chat's Assets for this kind, as it is in a film: each pack a line of its side, its parts under it */
            <div className="library-drawer library-drawer-row" data-library-drawer={kindSpot.cat} style={{ '--details-w': `${detailsWidth}px` } as React.CSSProperties}>
              <div className="library-drawer-main">
                <LibraryDrawer key={spot} only={kindSpot.cat} browse={!docked} newPackRef={newPack}
                  initialPack={packGroup} onView={(list, at) => setViewing({ list, at })}
                  onPicked={(item) => { setAssetShown({ kind: 'item', item }); opened_(true); }}
                  searchEnd={kindSpot.cat === 'voice' ? null : (
                    <Tooltip label={t('desktopNavigation.libDetailsPane')} side="bottom">
                      <button type="button" className="files-details-toggle library-drawer-toggle" aria-pressed={detailsOn} aria-label={t('desktopNavigation.libDetailsPane')} onClick={() => keepDetails(!detailsOn)}>
                        <PanelRight size={16} strokeWidth={1.7} aria-hidden />
                      </button>
                    </Tooltip>
                  )}
                  media={() => <SavedPane scope={browseScope} onView={viewFiles} onPick={(file) => { setAssetShown({ kind: 'file', file, sources: savedSources }); opened_(true); }} />} mediaScope={browseScope} onMediaScope={setBrowseScope}
                  onUpload={() => {}} onKeep={() => {}} actions={browseActions} templateStatus={NO_STATUS} previewBar={null} previewPicture={null}
                  dismissRef={browseDismiss} onPreviewStart={() => {}} onDownloadFailed={() => {}} onServices={() => {}} projectId={projectId} {...docked} />
              </div>
              {detailsOn && assetShown && kindSpot.cat !== 'voice' ? <>
                <PaneEdge value={detailsWidth} onChange={setDetailsWidth} min={240} max={520} fallback={300} invert label={t('desktopNavigation.libResize')} />
                <aside className="library-details" aria-label={t('desktopNavigation.libDetailsPane')} data-asset-pane="">
                  <div className="library-details-head">
                    <h2>{t('desktopNavigation.libDetailsPane')}</h2>
                    <AutoOpen on={auto.on} onToggle={auto.onToggle} />
                    <button type="button" className="side-page-icon" aria-label={t('switcher.close')} onClick={() => keepDetails(false)}><X size={16} aria-hidden /></button>
                  </div>
                  {assetShown ? (() => {
                    const v = assetShown;
                    const pack = v.kind === 'item' ? (libraryIndex?.packs ?? []).find((p) => p.group === v.item.group) : undefined;
                    const by = v.kind === 'item' ? v.item.by ?? pack?.by ?? 'openfilm' : '';
                    const kept = v.kind === 'item' ? libraryFavorites.includes(v.item.id) : starred.has(v.file.path);
                    const fact = (label: string, value: React.ReactNode) => (value ? <><dt>{label}</dt><dd>{value}</dd></> : null);
                    return (
                      <div className="library-details-scroll">
                        <section>
                          {v.kind === 'item' ? <ItemStage key={viewedKey(v)} item={v.item} lang={language} framed /> : <FileStage key={viewedKey(v)} file={v.file} sources={v.sources} framed />}
                          <div className="library-details-name">
                            <h3>{viewedName(v, language)}</h3>
                            <button type="button" className="library-details-star" data-on={kept || undefined} aria-pressed={kept}
                              aria-label={t(kept ? 'assetDrawer.unstar' : 'assetDrawer.star')} title={t(kept ? 'assetDrawer.unstar' : 'assetDrawer.star')}
                              onClick={() => (v.kind === 'item' ? toggleFavorite(v.item.id) : void starSaved(v.file.path, !kept))}>
                              <Star size={15} fill={kept ? 'currentColor' : 'none'} strokeWidth={kept ? 0 : 1.8} />
                            </button>
                          </div>
                        </section>
                        <section>
                          <dl className="library-details-facts">
                            {v.kind === 'item' ? <>
                              {fact(t('desktopNavigation.libKind'), t(`assetDrawer.cat_${v.item.cat}`))}
                              {fact(t('desktopNavigation.libPackLabel'), pack ? nameOf(pack.name, language) : '')}
                              {fact(t('desktopNavigation.libMaker'), <>{makerName(by)}{byOpenFilm(by) ? ' ✓' : ''}</>)}
                              {fact(t('assetDrawer.packLicense'), v.item.license ?? pack?.license ?? '')}
                            </> : <>
                              {fact(t('desktopNavigation.libKind'), extOf(v.file.name))}
                              {fact(t('desktopNavigation.libSize'), v.file.size ? sizeOf(v.file.size) : '')}
                              {fact(t('desktopNavigation.libDimensions'), v.file.w && v.file.h ? `${v.file.w} × ${v.file.h}` : '')}
                            </>}
                          </dl>
                        </section>
                      </div>
                    );
                  })() : <div className="files-details-empty"><PanelRight size={22} strokeWidth={1.4} aria-hidden /><p>{t('desktopNavigation.libPickAsset')}</p></div>}
                </aside>
              </> : null}
            </div>
          ) : paneSpot ? (
            /* the person's plugins and skills: managed as the Community's pane does, in the Library's margins */
            <>
              {/* the toolbar as 文件's (no rule under it): the search at its left; at its right the filter (all, on, off), its
                  mark only; a plugin's page opened: none, the page is a step further (its name in the bar) */}
              {opened ? null : <div className="files-commandbar files-commandbar-plain" role="toolbar" aria-label={t('desktopNavigation.libCommands')}>
                <SidePageSearch value={query} onChange={setQuery} placeholder={paneSpot === 'tools' && !toolSort ? t('desktopNavigation.libSearchPlugins') : t('desktopNavigation.libSearchKind').replace('{name}', placeName)} />
                <span className="side-page-fill" />
                <SidePageMenuButton iconOnly icon={<ListFilter size={16} strokeWidth={1.8} aria-hidden />}
                  label={toolState === 'all' ? t('desktopNavigation.libFilter') : `${t('desktopNavigation.libFilter')} · ${t(toolState === 'on' ? 'desktopNavigation.libShowOn' : 'desktopNavigation.libShowOff')}`}
                  data={toolState === 'all' ? { 'data-library-tool-filter': 'all' } : { 'data-active': '', 'data-library-tool-filter': toolState }}
                  items={(['all', 'on', 'off'] as const).map((id) => ({ id, label: t(id === 'all' ? 'desktopNavigation.libShowAll' : id === 'on' ? 'desktopNavigation.libShowOn' : 'desktopNavigation.libShowOff'), checked: toolState === id, onSelect: () => setToolState(id) }))} />
              </div>}
              <div className="library-pane" data-library-pane={paneSpot}>
                <React.Suspense fallback={null}>
                  <PluginsPane key={account ?? ''} line={paneSpot} sub={toolSort} query={query} projectId={projectId} opened={opened} onOpen={setOpened} bare state={toolState} onPageTitle={setOpenedTitle} />
                </React.Suspense>
              </div>
            </>
          ) : <>
            {!placesError && !review && <div className="files-commandbar" role="toolbar" aria-label={t('desktopNavigation.libCommands')}>
              {!directoryOnly && <button type="button" className="files-command file-sidebar-toggle" data-files-command="navigation"
                aria-expanded={showNav} ref={navTrigger} title={t('desktopNavigation.libFileSidebar')} aria-label={t('desktopNavigation.libFileSidebar')}
                onClick={toggleNav}><PanelLeft size={16} strokeWidth={1.7} /></button>}
              {at && browsing ? command('up', <ArrowLeft size={16} />, t('projects.folderUp'), false, () => go(crumbs.slice(0, -1).join('/')))
                : spot !== 'all' && (tag || !showNav) ? command('up', <ArrowLeft size={16} />, t('projects.folderUp'), false, () => choose(tag ? 'tags' : 'all')) : null}
              <h2 className="file-location" title={crumbs.join('/') || placeName}>{crumbs.at(-1) ?? placeName}</h2>
              {!home && selectionTools}
              <FileControls hasFiles={Boolean(shown?.files.length)}
                search={search} query={query} setQuery={setQuery} tags={shelf?.tags ?? []}
                filters={filters} setRule={setRule} clear={() => setFilters({})}
                activeFilters={chips.length} spot={spot} choose={choose}
                view={display === 'list' ? 'list' : layout} changeView={next => {
                  if (next !== 'list') { setLayout(next); try { localStorage.setItem('openfilm.files.layout', next); } catch { /* private */ } }
                  show(next === 'list' ? 'list' : gridSize);
                }}
                sort={sort} descending={descending} setSort={setSort} zoom={zoom} setZoom={setZoom}
                imports={imports} showImport={writable && !emptyLibrary} active={active}
              />
            </div>}
            <div className="files-body" data-inspecting={inspecting || undefined} style={{ '--details-w': `${detailsWidth}px` } as React.CSSProperties}
              onKeyDown={event => {
                if (review && event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing) {
                  event.preventDefault(); event.stopPropagation(); closeReview();
                }
              }}>
              {review && <FileReview review={review} details={inspecting} onClose={closeReview} onStep={stepReview}
                onDetails={() => setReview({ ...review, details: !inspecting })} />}
              <div className="files-content" hidden={Boolean(review)} data-file-layout={display === 'list' ? 'list' : layout} style={{ '--library-size': zoom + 'px' } as React.CSSProperties}>
              {!placesError && (chips.length || (words && searchable)) ? (
                /* the filters on, each taken off by its ×; all of them kept as a smart collection */
                <div className="library-chips" data-library-chips="">
                  {shown && <span className="file-match-count" role="status">{colors.pending ? t('desktopNavigation.libFindingColor') : t('desktopNavigation.libFileCount').replace('{n}', String(shown.files.length))}</span>}
                  {chips.map((chip) => <span key={chip.key} className="library-chip">{chip.key === 'color' && filters.color && <i style={{ background: FILE_COLORS[filters.color] }} />}{chip.label}<button type="button" aria-label={t('desktopNavigation.libDelete')} onClick={chip.off}><X size={12} strokeWidth={2.4} /></button></span>)}
                  {!!chips.length && <button type="button" className="library-chip-action" onClick={() => setFilters({})}>{t('desktopNavigation.libClearFilters')}</button>}
                  {searchable && <button type="button" className="library-chip-action file-smart" data-save-smart=""
                    disabled={JSON.stringify(collection?.rule) === JSON.stringify(smartRule)}
                    onClick={() => void saveSmart().catch(e => toast.showError(mediaImportError(t, e)))}>
                    <Sparkles size={13} />{t(collection?.rule ? 'desktopNavigation.libSaveChanges' : 'desktopNavigation.libSaveSmart')}
                  </button>}
                </div>
              ) : null}
              {placesError ? <UnavailableLibrary />
                : !ready ? <div className="file-retry" role="status">{t('projects.opening')}</div>
                : listing.error ? <button className="file-retry" type="button" onClick={refreshSaved}>{t('desktopNavigation.libLoadFailed')}</button>
                : spot === 'tags' ? <FileTags files={candidates} meta={listing.meta} query={query} rules={shelf?.collections}
                    onChoose={choose} onError={message => toast.showError(message)} />
                : spot === 'duplicates' ? (
                <Duplicates listing={shown} />
              ) : (
                <div ref={files} className="library-files flex min-h-0 min-w-0 flex-1 flex-col text-[12px]">
                  {ready ? (
                    <MediaPool
                      key={folder?.path ?? `library:${spot}`}
                      projectId={folder?.path ?? `library:${spot}`}
                      rootName={placeName}
                      scope="saved"
                      listing={shown}
                      sources={savedSources}
                      selectedPath={picked?.path ?? null}
                      onSelectFile={(file) => { setPicked(file); docked?.onPickSaved?.(file); opened_(Boolean(file)); }}
                      onAdd={docked?.onAddSaved} onReferFile={docked?.onReferFile} shown={active}
                      onFolderChange={setAt}
                      onImport={onImport}
                      onMove={savedActions.move}
                      onDelete={savedActions.remove}
                      onNewFolder={savedActions.newFolder}
                      onReveal={savedActions.reveal}
                      onPick={pickFromComputer}
                      onBring={(paths, into, mode) => savedActions.bring(paths, into, mode)}
                      browser={{
                        explorer: { title: placeName, onUp: () => {}, canUp: at !== '' },
                        /* A collection is a view, never a destination for a file move. */
                        ...(browsing ? {} : { flat: true, gathered: true }),
                        descending,
                        display: { value: display, onChange: show },
                        control: { sort, filter: 'all', query: '' }, overview,
                        ...(goTo ? { folder: goTo } : {}),
                        transfer: savedActions.transfer,
                        protectedPath: readOnly, protectedEntry: inExternal,
                        isLinkEntry: path => linked.has(path) || Boolean(visibleFiles.get(path)?.link && !inExternal(path)),
                        browseFolders: async rel => (await savedActions.folders(rel)).filter(path => !inOwnPacksRel(path) && !readOnly(SAVED + '/' + path)),
                        ordered, onOpen: openReview,
                        commands,
                        menu: fileMenu,
                        onSelection: setSelection, ...draftSelection,
                        emptyContent: !looking && writable ? <LibraryFileEmpty pick={bringIn} nested={Boolean(at || folder)} /> : undefined,
                        importItems: fileImportItems(t, bringIn),
                        dropMode: mode, prepareImport: decide,
                        badge,
                        /* the tiles keep their size as the side opens (a file picked) */
                        fixed: true,
                        empty: looking ? { title: t(colors.pending ? 'desktopNavigation.libFindingColor' : 'desktopNavigation.libNoResults'), canImport: false }
                          : browsing ? { title: t('media.emptyFolder'), canImport: false }
                          : { title: t('desktopNavigation.libEmptyHere'), canImport: false },
                      }}
                    />
                  ) : null}
                </div>
              )}
              </div>
              {inspecting ? <PaneEdge value={detailsWidth} onChange={setDetailsWidth} min={240} max={520} fallback={300} invert label={t('desktopNavigation.libResize')} /> : null}
              {inspecting ? (
                <LibraryInspector files={inspectFiles} previewing={Boolean(review)} meta={listing.meta} shelf={shelf} projectId={projectId} inProject={film.inProject} tagFocus={review ? 0 : tagFocus}
                  onClose={() => review ? setReview({ ...review, details: false }) : keepDetails(false)}
                  onPreview={review ? closeReview : openReview} onCollectionMade={madeCollection} auto={auto} />
              ) : null}
            </div>
          </>}
        </div>
      </div>)}
      {home && <div className="file-draft-footer">
        {draft.length ? <button type="button" onClick={() => { setDraft([]); }}>{t('works.clearSelection')}</button>
          : <button type="button" onClick={home.onBrowse}>{t('chatHome.fromComputer')}</button>}
        {selectionTools}
        <button type="button" data-add-to-draft="" disabled={!draft.length} onClick={() => home.onPick(draft)}>
          {t('assetDrawer.add')}{draft.length ? ` (${draft.length})` : ''}
        </button>
      </div>}
      {dialog}
      <Toast toast={toast.current} />
      {barMenu ? <ContextMenu x={barMenu.x} y={barMenu.y} items={barMenu.items} onClose={() => setBarMenu(null)} /> : null}
      {viewing ? (
        <AssetViewer list={viewing.list} at={viewing.at} lang={language} onAt={(at) => setViewing({ ...viewing, at })} onClose={() => setViewing(null)}
          actions={(v) => {
            if (fileBrowser) return null;
            const kept = v.kind === 'item' ? libraryFavorites.includes(v.item.id) : starred.has(v.file.path);
            return (
              <button type="button" aria-pressed={kept} aria-label={t(kept ? 'assetDrawer.unstar' : 'assetDrawer.star')} title={t(kept ? 'assetDrawer.unstar' : 'assetDrawer.star')}
                onClick={() => (v.kind === 'item' ? toggleFavorite(v.item.id) : void starSaved(v.file.path, !kept))}
                className={`grid h-9 w-9 place-items-center rounded-full transition hover:bg-white/15 ${kept ? 'text-[#ffd35a]' : 'text-white/85 hover:text-white'}`}>
                <Star size={17} fill={kept ? 'currentColor' : 'none'} strokeWidth={kept ? 0 : 1.8} />
              </button>
            );
          }}
          about={(v) => {
            if (v.kind === 'item') return <span>{t(`assetDrawer.cat_${v.item.cat}`)}</span>;
            const f = v.file;
            const facts = [extOf(f.name).toUpperCase(), f.size ? sizeOf(f.size) : '', f.w && f.h ? `${f.w} × ${f.h}` : ''].filter(Boolean);
            return facts.map((fact, i) => <React.Fragment key={i}>{i ? <span aria-hidden>·</span> : null}<span>{fact}</span></React.Fragment>);
          }} />
      ) : null}
    </SidePageFrame>
  );
}

/**
 * Duplicate sets are reviewed before any file is removed. One copy can be kept
 * and the others taken away at once (to the recycle bin), or one taken away.
 */
function Duplicates({ listing }: { listing: (ReturnType<typeof useSavedListing>) | null }) {
  const t = useT();
  const [removing, setRemoving] = React.useState<WorkspaceResource[]>([]);
  const toast = useToast();
  const remove = async () => {
    setRemoving([]);
    for (const file of removing) {
      if (await savedActions.remove(file.path).catch(() => 'failed') !== 'ok') {
        toast.showError(t('assets.deleteFailed'));
        break;
      }
    }
  };
  if (!listing) return <div className="library-dupes" />;
  const groups = new Map<string, WorkspaceResource[]>();
  for (const file of listing.files) { const key = listing.dupes[file.path]; if (key) groups.set(key, [...(groups.get(key) ?? []), file]); }
  for (const [key, group] of groups) if (group.length < 2) groups.delete(key);
  if (!groups.size) return <div className="library-dupes"><p className="library-dupes-none">{t('desktopNavigation.libDupesNone')}</p></div>;
  const picture = (file: WorkspaceResource) => (file.kind === 'image' ? savedSources.still?.(file) ?? savedSources.file(file) : savedSources.poster?.(file) ?? savedSources.pagePoster?.(file));
  return (
    <div className="library-dupes" data-library-duplicates="">
      <Toast toast={toast.current} />
      <ConfirmDialog open={removing.length > 0} danger initialFocus="cancel" confirmLabel={t('assets.delete')}
        title={removing.length > 1 ? t('media.deleteManyTitle').replace('{n}', String(removing.length)) : t('assets.deleteConfirmTitle')}
        description={t(removing.length > 1 ? 'media.deleteManyConfirm' : 'assets.deleteConfirm')}
        onConfirm={() => void remove()} onCancel={() => setRemoving([])}>
        <ul className="file-delete-paths">{removing.map(f => <li key={f.path}>{relOf(f.path)}</li>)}</ul>
      </ConfirmDialog>
      {[...groups].map(([key, list]) => (
        <section key={key} className="library-dupe">
          <h3>{list[0]!.name}<small>{sizeOf(list[0]!.size)} × {list.length}</small></h3>
          <div>
            {list.map((file) => {
              const src = picture(file);
              return (
                <div key={file.path} className="library-dupe-file">
                  <span className="library-thumb">{src ? <img src={src} alt="" draggable={false} /> : <FileQuestion size={18} strokeWidth={1.5} aria-hidden />}</span>
                  <span className="library-dupe-words"><b title={file.path}>{file.name}</b><small>{file.dir || '/'}</small></span>
                  <button type="button" className="side-page-quiet" disabled={list.some(other => other.path !== file.path && other.link)} onClick={() => setRemoving(list.filter(other => other.path !== file.path))}>{t('desktopNavigation.libKeepThis')}</button>
                  <button type="button" className="side-page-icon" aria-label={t('desktopNavigation.libDeleteThis')} title={t('desktopNavigation.libDeleteThis')} disabled={!!file.link} onClick={() => setRemoving([file])}><Trash2 size={15} strokeWidth={1.7} /></button>
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

/* nothing tried in the Library page: nothing failed */
const NO_STATUS: Partial<Record<string, 'failed'>> = {};

/** A pack of the person's own in the browsed drawer (素材): its files (a part: its folder's), as 文件 lists them. */
function SavedPane({ scope, onView, onPick }: { scope: string; onView: (list: readonly WorkspaceResource[], file: WorkspaceResource) => void; onPick: (file: WorkspaceResource) => void }) {
  const t = useT();
  const own = scope.startsWith('library:ownpack:') ? scope.slice('library:ownpack:'.length) : '';
  const listing = useSavedListing(Boolean(own), true, { base: `${OWN_PACKS.slice(SAVED.length + 1)}/${own}`, view: 'all' });
  const onImport = React.useCallback((list: File[], into: string, onProgress: ImportProgress) => importIntoSaved(list, into, onProgress, t('assets.uploadFailed')), [t]);
  if (!own) return null;
  return (
    <MediaPool key={scope} projectId={scope} scope="saved" listing={listing} sources={savedSources} selectedPath={null} onSelectFile={(file) => { if (file) onPick(file); }}
      onImport={onImport} onMove={savedActions.move} onDelete={savedActions.remove} onNewFolder={savedActions.newFolder} onReveal={savedActions.reveal}
      browser={{ flat: true, onOpen: (file: WorkspaceResource) => onView(listing.files, file), empty: { title: t('assetDrawer.packEmpty'), body: t('assetDrawer.packEmptyNote') } }} />
  );
}
