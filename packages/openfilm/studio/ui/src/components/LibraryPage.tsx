/**
 * The Library, the desktop sidebar's page (lib/side-page): the one home of everything the person keeps for all their
 * films, wherever it is (Saved on this computer, folders linked from another disk or a NAS), looked after here as the
 * asset managers creatives love are used (Eagle, Lightroom's library, Bridge, Resolve's Power Bins). Not the chat's
 * Assets (what this film is made with, at hand beside the chat): this is where material is gathered, put in order,
 * found, understood, kept tidy and handed to a film (internal/library-design.md).
 *
 *   down its left   its own places: All, Recently added, Starred, Unused (taken into no film yet); each kind across
 *                   every folder; the person's folders and those linked (a disk's mark, a dot when it cannot be
 *                   reached; reconnected from its menu), New folder and Link a folder; collections, gathered by hand
 *                   or smart (a rule, kept from the filters); tags; Duplicates; the Community's packs got; how many
 *                   files the library holds and how much they weigh;
 *   its head        the place's name, what it is, Get assets and Import;
 *   its toolbar     the search (names, tags and notes), Filter (kind, stars, shape, length, tags, starred: each shown
 *                   as a chip to take off, all kept as a smart collection), the order, tiles or a list, ⌘ + the wheel;
 *   its files       the media pane (components/MediaPool), picked as a file manager's; right-click: star, stars, add
 *                   to a collection, tags, add to this film;
 *   at its right    the file picked, or what is done to several at once (library/LibraryInspector).
 */
import * as React from 'react';
import {
  ArrowUpDown, ChevronRight, Shapes, FileQuestion, Hash, Blocks, Link2, ListFilter, Package, Plus, Sparkles, Star, Trash2, Upload, X, LayoutGrid, Clock, Plug, BookOpenText, ChevronDown, GripVertical, List, PanelRight, Folders, FolderPlus, FolderSymlink, FolderOpen,
} from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { studioHost } from '@/lib/host';
import { seenSkills, sourcesApi, watchSkills, type SkillEntry } from '@/lib/project-sources';
import { isPlugin } from '@/lib/project-plugins';
import { useCurrentAccount } from '@/lib/community-profiles';
import { libraryMeta, matchesRule, searchWordsOf, useProjectAssets, useLibraryShelf, type LibraryRule } from '@/lib/library-meta';
import { relOf, useLibraryPlaces } from '@/lib/library-places';
import { inOwnPacks, inOwnPacksRel, OWN_KINDS, OWN_PACKS, useOwnPacks } from '@/lib/own-packs';
import { openPlugins } from '@/lib/plugins-window';
import { readResourceView, RESOURCE_VIEW_KEY, type ResourceView } from '@/lib/resource-center';
import { importIntoSaved, pickFromComputer, refreshSaved, SAVED, savedActions, savedSources, starSaved, useSavedListing, useStarredSaved } from '@/lib/saved';
import { sideHistory } from '@/lib/side-history';
import type { MediaListing, MediaResult, MediaSources, WorkspaceResource } from '@/lib/workspace-resources';
import { ContextMenu, type ContextMenuEntry } from './ContextMenu';
import { Tooltip } from './Tooltip';
import { AssetViewer, FileStage, ItemStage, viewedKey, viewedName, type Viewed } from './viewer/AssetViewer';
import { MEDIA_SORTS, MediaPool, type ImportProgress, type MediaPoolCommands, type MediaSort } from './MediaPool';
import { assetPackItems, AutoOpen, LibraryInspector, ProjectFileDetails, takeIntoProject } from './library/LibraryInspector';
import { byOpenFilm, makerName, nameOf, toggleFavorite, useLibraryFavorites, useLibraryIndex } from '@/lib/library';
import { CATEGORIES, LibraryDrawer, type LibraryActions } from './library/LibraryDrawer';
import { openInAssets } from './library/LibraryKind';
import { PluginsPane } from './library/PluginsPane';
import { useLibraryArrangement } from './library/arrangement';
import { arrangedCategories, FIRST_CATEGORY } from '@/lib/library-categories';
import { api } from '@/api';
import { useOtherProjects } from '@/lib/other-projects';
import { OtherProjectMedia } from './OtherProjectMedia';
import { CategoryIcon } from './library/icons';
import {
  nextView, TILE_SIZES, SidePageBar, SidePageFrame, SidePageHead, SidePageMenuButton, SidePageSearch, SidePageViewSwitch,
  useWheelZoom, ZOOM_KEY, type TileSize,
} from './SidePage';

const PLACE_KEY = 'openfilm.library-page.spot';
/* 文件's details pane switched on or off, kept on this computer */
const DETAILS_KEY = 'openfilm.library-page.details';
/** whether a click on a file or a thing opens the right-side preview (on unless the person turned it off) */
const AUTO_PREVIEW_KEY = 'openfilm.library-page.preview-auto';
/* how wide the side and the details pane were dragged */
const NAV_WIDTH_KEY = 'openfilm.library-page.side-width-2';
const NAV_WIDTH = 200;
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
/* the nav's three sections folded or not, kept on this computer */
const FOLD_KEY = 'openfilm.library-page.folded';
const TOOLS_KEY = 'openfilm.library-page.tools';
/** 插件和技能's five sorts by their names, as the Community names its kinds (tools:<sort>). */
const TOOL_SORT_TITLES: Readonly<Record<string, string>> = {
  editors: 'desktopNavigation.libEditors', connectors: 'desktopNavigation.libConnectors', skills: 'desktopNavigation.libSkills',
};
/** A place kept from before by where it is now: the services and the models went to Settings › Services. */
const placeNow = (place: string) => (place === 'tools:services' || place === 'tools:models' ? 'tools' : place);
/** The kinds shown across every folder, each a place of the page's own. */
const KIND_PLACES = ['video', 'image', 'audio', 'page'] as const;
type KindPlace = (typeof KIND_PLACES)[number];
/** How many tags the side lists before "Show all". */
const TAGS_SHOWN = 10;

async function pick(title: string, folder: boolean): Promise<string[] | 'no-dialog'> {
  if (folder && studioHost?.folders?.pick) { const path = await studioHost.folders.pick({ title }); return path ? [path] : []; }
  if (!folder && studioHost?.folders?.pickFiles) return studioHost.folders.pickFiles({ title });
  const res = await fetch(folder ? '/api/pick-folder' : '/api/pick-files', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title }) });
  if (res.status === 501) return 'no-dialog';
  if (!res.ok) return [];
  const answer = await res.json().catch(() => ({})) as { path?: unknown; paths?: unknown };
  return folder ? (typeof answer.path === 'string' ? [answer.path] : []) : Array.isArray(answer.paths) ? answer.paths.map(String) : [];
}

const sizeOf = (bytes: number) => bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`;
const extOf = (name: string) => (name.includes('.') ? name.split('.').pop()!.toUpperCase() : '');


/** no files: a place that shows folders only (项目) */
const NO_FILES: MediaListing = { dir: 'assets', files: [], dirs: [], pages: [] };
const refused = async (): Promise<MediaResult> => 'failed';

export function LibraryPage({ projectId }: { projectId: string | null }) {
  const t = useT();
  /* the Community's part is drawn afresh for another account in use */
  const account = useCurrentAccount();
  const { ready, folders } = useLibraryPlaces();
  const shelf = useLibraryShelf(true);
  const starred = useStarredSaved();
  /* the film one came from: what of the library it has taken (its own place, "In this film", and a mark on each) */
  const film = useProjectAssets(projectId);
  /* the place shown: all, recent, starred, unused, duplicates, kind:<kind>, a folder (its saved/ path),
     collection:<id> or smart:<id>, tag:<tag>; opened by Back or Forward (lib/side-history), the one it was on then */
  const [opening] = React.useState(() => sideHistory.pending('library'));
  const [spot, setSpot] = React.useState<string>(() => { if (opening?.place) return placeNow(opening.place); try { return placeNow(localStorage.getItem(PLACE_KEY) ?? 'all'); } catch { return 'all'; } });
  const folder = spot.startsWith(`${SAVED}/`) ? folders.find((f) => f.path === spot) ?? null : null;
  const kindPlace = spot.startsWith('kind:') ? spot.slice(5) as KindPlace : null;
  const collection = spot.startsWith('collection:') || spot.startsWith('smart:') ? shelf?.collections.find((c) => c.id === spot.slice(spot.indexOf(':') + 1)) ?? null : null;
  const tag = spot.startsWith('tag:') ? spot.slice(4) : null;
  /* a kind of the Library's things as the Assets has them (cat:<kind>, a chip of it after: the starred, a pack); the
     media's packs too (cat:media:<pack>); its Tools (plugins and skills) and its packs, drawn as the Community's pane */
  /* 素材 › a kind (cat:<kind>): the chat's Assets' own side for it, browsed */
  const kindSpot = spot.startsWith('cat:') ? { cat: spot.slice(4).split(':')[0] || 'media' } : null;
  /* 插件和技能 (tools, or one sort of them: tools:editors, tools:connectors, tools:skills) and the saved packs, drawn as
     the Community's pane draws them */
  const paneSpot = spot === 'tools' || spot.startsWith('tools:') ? 'tools' as const : null;
  const toolSort = spot.startsWith('tools:') ? spot.slice('tools:'.length) : null;
  const view = spot;
  const [opened, setOpened] = React.useState<string | null>(null);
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
  /* a file of a project's media picked (项目), with how its files are reached: the details show it */
  const [projectPicked, setProjectPicked] = React.useState<{ file: WorkspaceResource; sources: MediaSources } | null>(null);
  const [detailsOn, setDetailsOn] = React.useState(() => { try { return localStorage.getItem(DETAILS_KEY) === '1'; } catch { return false; } });
  const keepDetails = (on: boolean) => { setDetailsOn(on); try { localStorage.setItem(DETAILS_KEY, on ? '1' : '0'); } catch { /* private window */ } };
  /* a click on a file or a thing opens the right-side preview, unless switched off in its head */
  const [autoPreview, setAutoPreview] = React.useState(() => { try { return localStorage.getItem(AUTO_PREVIEW_KEY) !== '0'; } catch { return true; } });
  const auto = { on: autoPreview, onToggle: () => { const next = !autoPreview; setAutoPreview(next); try { localStorage.setItem(AUTO_PREVIEW_KEY, next ? '1' : '0'); } catch { /* private window */ } } };
  /* the details pane opened by a click comes a moment after it: coming in, it lays the tiles out again, and a double
     click's second press would land on another tile (the file opened never was); a file opened, it does not come */
  const autoDetails = React.useRef(0);
  const opened_ = (shown: boolean) => {
    if (!shown || !autoPreview || detailsOn) return;
    window.clearTimeout(autoDetails.current);
    autoDetails.current = window.setTimeout(() => keepDetails(true), 320);
  };
  React.useEffect(() => () => window.clearTimeout(autoDetails.current), []);
  /* 素材: the thing (or the file of a pack of the person's own) picked, previewed at the right */
  const [assetShown, setAssetShown] = React.useState<Viewed | null>(null);
  const libraryFavorites = useLibraryFavorites();
  const libraryIndex = useLibraryIndex();
  const [navWidth, setNavWidth] = useKeptWidth(NAV_WIDTH_KEY, NAV_WIDTH);
  const [detailsWidth, setDetailsWidth] = useKeptWidth(DETAILS_WIDTH_KEY, 300);
  const [barMenu, setBarMenu] = React.useState<{ x: number; y: number; items: ContextMenuEntry[]; end?: boolean } | null>(null);
  const command = (id: string, icon: React.ReactNode, label: string, off: boolean, run: (from: HTMLElement) => void) => (
    <Tooltip key={id} label={label} side="bottom"><button type="button" className="files-command" data-files-command={id} aria-label={label} disabled={off} onClick={(e) => run(e.currentTarget)}>{icon}</button></Tooltip>
  );
  const ownAll = useOwnPacks();
  const language = useLanguage();
  const [browseScope, setBrowseScope] = React.useState('');
  const browseDismiss = React.useRef<() => boolean>(() => false);
  const browseActions = React.useMemo<LibraryActions>(() => ({ add: (item) => openInAssets(item.cat, item.group, item.kind), tryOut: () => {} }), []);
  React.useEffect(() => { setOpened(null); setAssetShown(null); }, [spot]);
  /* a place that is gone (a folder renamed or taken away, a collection deleted): back to All */
  React.useEffect(() => {
    if (ready && spot.startsWith(`${SAVED}/`) && !folder) setSpot('all');
    if (spot === 'film') setSpot('all');
    if (spot === 'packs') setSpot('cat:media');
    /* one of the person's own packs by its older place: under 素材 › 媒体 › 我的 */
    if (spot.startsWith('collection:') && collection?.pack) setSpot('cat:media');
    if (shelf && (spot.startsWith('collection:') || spot.startsWith('smart:')) && !collection) setSpot('all');
  }, [ready, shelf, spot, folder, collection]);
  const [at, setAt] = React.useState('');
  const [query, setQuery] = React.useState('');
  const [display, setDisplay] = React.useState<ResourceView>(readResourceView);
  const [picked, setPicked] = React.useState<WorkspaceResource | null>(null);
  const [selection, setSelection] = React.useState<WorkspaceResource[]>([]);
  const [tagFocus, setTagFocus] = React.useState(0);
  const commands = React.useRef<MediaPoolCommands | null>(null);
  /* the order, kept on this computer; the filters, for the place shown (taken off as one goes elsewhere) */
  const [sort, setSortState] = React.useState<MediaSort>(() => {
    try { const kept = (JSON.parse(localStorage.getItem(TOOLS_KEY) ?? 'null') as { sort?: MediaSort } | null)?.sort; return kept && MEDIA_SORTS.includes(kept) ? kept : 'time'; } catch { return 'time'; }
  });
  const setSort = (next: MediaSort) => { setSortState(next); try { localStorage.setItem(TOOLS_KEY, JSON.stringify({ sort: next })); } catch { /* private window */ } };
  const [filters, setFilters] = React.useState<LibraryRule>({});
  /* 插件和技能's filter: all of them, those on, those off */
  const [toolState, setToolState] = React.useState<'all' | 'on' | 'off'>('all');
  const [gridSize, setGridSize] = React.useState<TileSize>(display === 'list' ? 'medium' : display);
  React.useEffect(() => { if (display !== 'list') setGridSize(display); }, [display]);
  const files = React.useRef<HTMLDivElement>(null);
  const [goTo, setGoTo] = React.useState<{ path: string; seq: number } | undefined>(() => (opening?.at ? { path: opening.at, seq: 1 } : undefined));
  const go = (path: string) => setGoTo((old) => ({ path, seq: (old?.seq ?? 0) + 1 }));
  /* what the listing reads: every file under the place for All, the kinds, a smart collection; the last ones added; the
     starred; those taken into no film; the duplicates; a collection; a tag; a folder as it is. Searching a place of
     every file is done here (names, tags and notes), a folder's by Studio (its names, however deep) */
  const listingView = view === 'recent' || view === 'starred' || view === 'unused' || view === 'duplicates' ? view
    : collection && !collection.rule ? `collection:${collection.id}` : spot.startsWith('tag:') ? spot : folder ? '' : 'all';
  /* 全部文件: the library's folders and files, as an explorer has them (a folder opened in place, made here) */
  const browsing = Boolean(folder) || spot === 'all';
  const listing = useSavedListing(ready, true, { base: folder ? relOf(folder.path) : '', at: browsing ? at : '', view: browsing ? '' : listingView, query: browsing ? query : '' });
  /* a smart collection's rule is its filters, shown as chips to change and keep again */
  const smartLoaded = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!spot.startsWith('smart:') || !collection?.rule || smartLoaded.current === spot) return;
    smartLoaded.current = spot;
    setFilters(collection.rule);
  }, [spot, collection]);
  const rule: LibraryRule = { ...filters, ...(kindPlace ? { kind: kindPlace } : {}) };
  const words = query.trim().toLowerCase();
  const shown = React.useMemo(() => {
    if (!listing.ready) return null;
    const keep = listing.files.filter((file) => !inOwnPacks(file.path) && matchesRule(file, listing.meta[file.path], rule, starred)
      && (spot !== 'film' || film.inProject.has(file.path))
      && (browsing || !words || file.name.toLowerCase().includes(words) || searchWordsOf(listing.meta[file.path]).toLowerCase().includes(words)));
    /* the person's own packs' folder is 素材's */
    return { ...listing, files: keep, dirs: listing.dirs.filter((d) => !inOwnPacksRel(d)), made: (listing.made ?? []).filter((d) => !inOwnPacksRel(d)) };
  }, [listing, JSON.stringify(rule), starred, words, browsing, spot, film]);
  const onImport = React.useCallback((list: File[], into: string, onProgress: ImportProgress) => importIntoSaved(list, into, onProgress, t('assets.uploadFailed')), [t]);
  const choose = (next: string) => {
    setSpot(next); setAt(''); setQuery(''); setPicked(null); setProjectPicked(null); setSelection([]); setGoTo(undefined); setFilters({}); setToolState('all'); smartLoaded.current = null;
    try { localStorage.setItem(PLACE_KEY, next); } catch { /* private window */ }
  };
  const show = (view: ResourceView) => { setDisplay(view); try { localStorage.setItem(RESOURCE_VIEW_KEY, view); } catch { /* private window */ } };
  /* ⌘ and the scroll, or a pinch: four steps, the list the smallest */
  /* (listened to whenever the files are on the page: one opened on 素材 or 插件和技能 first has none to listen to yet) */
  useWheelZoom(files, (bigger) => show(nextView(display, bigger)), ready && !kindSpot && !paneSpot && spot !== 'duplicates' && listing.ready);
  /* the files picked, while they are still listed */
  const listed = new Set((shown?.files ?? []).map((f) => f.path));
  const chosen = selection.length > 1 ? selection.filter((f) => listed.has(f.path)) : picked && listed.has(picked.path) ? [picked] : [];
  const crumbs = browsing && at ? at.split('/') : [];
  /* a place under the packs' folder (kept from before): the top of 文件 instead */
  React.useEffect(() => { if (spot === 'all' && at && inOwnPacksRel(at)) setAt(''); }, [spot, at]);
  React.useEffect(() => { sideHistory.here({ page: 'library', place: spot, at: folder ? at : '', ...(opened ? { item: opened } : {}) }); }, [spot, at, folder, opened]);
  const chooseRef = React.useRef<(next: string) => void>(() => {});
  chooseRef.current = (next: string) => { if (next !== spot) choose(next); };
  React.useEffect(() => sideHistory.register('library', (to) => {
    if (to.page !== 'library') return;
    if (to.place) chooseRef.current(to.place);
    if (to.at) go(to.at);
    setOpened(to.item ?? null);
  }), []);

  /* bringing things in: into the folder shown, else the first of the person's */
  /* where what comes in goes: the folder open, else the first of the person's */
  const intoFolder = folder ? (at ? `${folder.path}/${at}` : folder.path) : spot === 'all' && at ? `${SAVED}/${at}` : folders[0]?.path ?? SAVED;
  /* brought in from this computer: files or a folder, copied (`auto`) or linked where they are */
  const bringIn = async (what: 'files' | 'folder', mode: 'auto' | 'link') => {
    const paths = await pickFromComputer(t(what === 'folder' ? 'desktopNavigation.libImportFolder' : 'desktopNavigation.libImport'), what === 'folder');
    if (paths === 'no-dialog' || !paths.length) return;
    await savedActions.bring(paths, intoFolder, mode).catch(() => {});
  };
  const importFiles = async (_from?: HTMLElement) => bringIn('files', 'auto');
  const linkFolder = async () => {
    const paths = await pickFromComputer(t('desktopNavigation.libConnectDrive'), true);
    if (paths === 'no-dialog' || !paths.length) return;
    const [landed] = await savedActions.bring(paths, SAVED, 'link').catch(() => [] as string[]);
    if (landed) choose(landed);
  };

  /* a collection just made from a menu: shown, its name to type */
  const madeCollection = (id: string) => choose(`collection:${id}`);

  /* a folder of the files (its place under the top shown) by its saved/ path */
  const savedOf = (rel: string) => (folder ? `${folder.path}/${rel}` : `${SAVED}/${rel}`);
  /* right-click on files (and the folders picked with them): star, stars, a collection, tags, this film; out of the
     collection shown. Folders alone: their star */
  const fileMenu = (list: WorkspaceResource[], dirs: readonly string[] = []): ContextMenuEntry[] => {
    const paths = list.map((f) => f.path);
    const stars = [...paths, ...dirs.map(savedOf)];
    const allStarred = stars.every((p) => starred.has(p));
    const only = list.length === 1 && !dirs.length ? list[0]! : null;
    const star: ContextMenuEntry = { id: 'star', icon: <Star size={14} />, label: t(allStarred ? 'desktopNavigation.libUnstar' : 'desktopNavigation.libStar'), onSelect: () => { for (const p of stars) void starSaved(p, !allStarred); } };
    if (!list.length) return [{ id: 'sep-lib', separator: true }, star];
    return [
      { id: 'sep-lib', separator: true },
      /* a place that only gathers (Recently added, Starred…): the way to the file where it is, as Finder's Show in Enclosing Folder */
      ...(!browsing && only ? [{ id: 'show', icon: <FolderOpen size={14} />, label: t('desktopNavigation.libShowInFolder'), onSelect: () => {
        const rel = only.path.startsWith(`${SAVED}/`) ? only.path.slice(SAVED.length + 1) : only.path;
        choose('all'); go(rel.split('/').slice(0, -1).join('/')); setPicked(only);
      } }] : []),
      star,
      { id: 'rating', icon: <Star size={14} fill="currentColor" />, label: t('desktopNavigation.libRating'),
        submenu: [5, 4, 3, 2, 1, 0].map((n) => ({ id: `r${n}`, label: n ? '★'.repeat(n) : t('desktopNavigation.libNoRating'), onSelect: () => void libraryMeta.edit(paths, { rating: n }) })) },
      /* into 素材: a pack of the person's own (the files stay in 文件) */
      { id: 'asset', icon: <Package size={14} />, label: t('desktopNavigation.libAddToAssets'), submenu: assetPackItems(ownAll, paths, t('desktopNavigation.libNewPackName'), language, (pack) => choose(`cat:${pack.kind}`)) },
      ...(spot.startsWith('collection:') && collection ? [{ id: 'out', icon: <X size={14} />, label: t(collection.pack ? 'desktopNavigation.libRemoveFromPack' : 'desktopNavigation.libRemoveFromCollection'), onSelect: () => void libraryMeta.collection('remove', { id: collection.id, paths }) }] : []),
      { id: 'tags', icon: <Hash size={14} />, label: t('desktopNavigation.libAddTags'), onSelect: () => { setSelection(list); if (list.length === 1) setPicked(list[0]!); setTagFocus((n) => n + 1); } },
      ...(projectId ? [{ id: 'film', icon: <Plus size={14} />, label: t('desktopNavigation.libAddHere'), onSelect: () => { for (const f of list) void takeIntoProject(projectId, f).catch(() => {}); } }] : []),
    ];
  };
  /* right-click on a folder: its star (none for the folder open, whose blank was right-clicked) */
  const folderMenu = (rel: string): ContextMenuEntry[] => (rel && rel !== at ? fileMenu([], [rel]) : []);
  /* 收藏's folders: those starred, before its files (as 全部文件 has its folders), each opened where it is; left out
     by a search their names miss and by a filter of the files' own */
  const starredFolders = React.useMemo(() => (spot === 'starred' && shown && !(rule.kind || rule.minRating || rule.tags?.length || rule.orientation || rule.duration)
    ? shown.dirs.filter((rel) => starred.has(`${SAVED}/${rel}`) && (!words || rel.split('/').pop()!.toLowerCase().includes(words))) : undefined),
  [spot, shown, starred, words, JSON.stringify(rule)]);
  /* the tiles' words: the kind, then the stars */
  const badge = (file: WorkspaceResource) => {
    const stars = shown?.meta[file.path]?.rating ?? 0;
    const kind = file.kind === 'mg' ? t('assets.kindPage') : extOf(file.name);
    const said = stars ? `${kind} · ${'★'.repeat(stars)}` : kind;
    return film.inProject.has(file.path) ? `${t('desktopNavigation.libFilm')} · ${said}` : said;
  };

  /* 项目: every project a folder (`projects`); one of them, its media (`project:<id>`), looked at, its files copied out
     by their right-click */
  const projectsSpot = spot === 'projects';
  const projectSpot = spot.startsWith('project:') ? spot.slice('project:'.length) : null;
  const projects = useOtherProjects(null, projectsSpot || Boolean(projectSpot));
  /* the place's name, said in the bar's way and as the head's title */
  const placeName = projectsSpot ? t('desktopNavigation.libProjects') : projectSpot ? projects?.find((p) => p.id === projectSpot)?.name ?? '' : kindSpot ? t(`assetDrawer.cat_${kindSpot.cat}`)
    : spot === 'packs' ? t('desktopNavigation.libAllPacks')
    : paneSpot === 'tools' ? t(TOOL_SORT_TITLES[toolSort ?? ''] ?? 'desktopNavigation.libTools')
    : folder ? folder.name : kindPlace ? t(`media.filter_${kindPlace}`) : collection ? collection.name : tag ? `#${tag}`
    : spot === 'film' ? t('desktopNavigation.libInFilm') : spot === 'recent' ? t('desktopNavigation.libRecent') : spot === 'starred' ? t('desktopNavigation.libStarred') : spot === 'unused' ? t('desktopNavigation.libUnused')
    : spot === 'duplicates' ? t('desktopNavigation.libDuplicates') : t('desktopNavigation.libAllFiles');
  const note = projectsSpot ? t('desktopNavigation.libProjectsNote') : projectSpot ? t('desktopNavigation.libProjectNote') : kindSpot ? (kindSpot.cat === 'voice' ? t('desktopNavigation.libVoiceNote') : kindSpot.cat === 'media' ? t('desktopNavigation.libMediaNote') : t('desktopNavigation.libKindNote').replace(/\{kind\}/g, t(`assetDrawer.cat_${kindSpot.cat}`)))
    : spot === 'packs' ? t('desktopNavigation.libPacksNote')
    : paneSpot ? t('desktopNavigation.libToolsNote')
    : folder ? (folder.link ? t('desktopNavigation.libLinkedNote').replace('{where}', folder.link.to) : undefined)
    : collection ? t(collection.rule ? 'desktopNavigation.libSmartNote' : 'desktopNavigation.libCollectionNote')
    : tag ? t('desktopNavigation.libTagNote') : spot === 'film' ? t('desktopNavigation.libInFilmNote') : spot === 'recent' ? t('desktopNavigation.libRecentNote') : spot === 'starred' ? t('desktopNavigation.libStarredNote')
    : spot === 'unused' ? t('desktopNavigation.libUnusedNote') : spot === 'duplicates' ? t('desktopNavigation.libDuplicatesNote') : kindPlace ? undefined : t('desktopNavigation.libraryNote');
  /* 素材 › a kind › one of its packs (cat:<kind>:<group>): the pack's name after the kind's, the kind a way back to it */
  const packGroup = kindSpot ? spot.split(':')[2] : undefined;
  const packNames = packGroup ? libraryIndex?.groups[kindSpot!.cat as keyof typeof libraryIndex.groups]?.find((g) => g.id === packGroup)?.name : undefined;
  const packName = packNames ? (packNames as Record<string, string | undefined>)[language] ?? packNames.en : null;
  const way = <>
    <button type="button" onClick={() => choose('all')}>{t('desktopNavigation.library')}</button>
    <ChevronRight size={12} aria-hidden />
    {projectSpot ? <><button type="button" onClick={() => choose('projects')}>{t('desktopNavigation.libProjects')}</button><ChevronRight size={12} aria-hidden /><span aria-current="page">{placeName}</span></>
      : packName ? <><button type="button" onClick={() => choose(`cat:${kindSpot!.cat}`)}>{placeName}</button><ChevronRight size={12} aria-hidden /><span aria-current="page">{packName}</span></>
      : crumbs.length || (paneSpot && opened) ? <button type="button" onClick={() => (opened ? setOpened(null) : go(''))}>{placeName}</button> : <span aria-current="page">{placeName}</span>}
    {paneSpot && opened ? <><ChevronRight size={12} aria-hidden /><span aria-current="page">{openedTitle ?? '…'}</span></> : null}
    {crumbs.map((name, index) => {
      const path = crumbs.slice(0, index + 1).join('/');
      return <React.Fragment key={path}>
        <ChevronRight size={12} aria-hidden />
        {index === crumbs.length - 1 ? <span aria-current="page">{name}</span> : <button type="button" onClick={() => go(path)}>{name}</button>}
      </React.Fragment>;
    })}
  </>;
  const empty = ready && listing.ready && !listing.files.length && !listing.dirs.length && spot === 'all' && !query.trim();

  /* the filters: a menu of them; each one on, a chip to take off; all of them kept as a smart collection */
  const setRule = (next: Partial<LibraryRule>) => setFilters((was) => {
    const now = { ...was, ...next };
    for (const key of Object.keys(now) as (keyof LibraryRule)[]) if (now[key] === undefined || now[key] === 0 || now[key] === false || (Array.isArray(now[key]) && !(now[key] as string[]).length)) delete now[key];
    return now;
  });
  const shapeWord = { landscape: t('desktopNavigation.libLandscape'), portrait: t('desktopNavigation.libPortrait'), square: t('desktopNavigation.libSquare') };
  const lengthWord = { short: t('desktopNavigation.libShort'), medium: t('desktopNavigation.libMedium'), long: t('desktopNavigation.libLong') };
  const filterItems: ContextMenuEntry[] = [
    ...(kindPlace ? [] : [{ id: 'kind', label: t('desktopNavigation.libKind'), submenu: ([undefined, 'video', 'image', 'audio', 'page', 'other'] as const).map((kind) => ({
      id: kind ?? 'all', label: t(`media.filter_${kind ?? 'all'}`), checked: filters.kind === kind, onSelect: () => setRule({ kind }) })) }]),
    { id: 'rating', label: t('desktopNavigation.libFilterRating'), submenu: [0, 1, 2, 3, 4, 5].map((n) => ({
      id: `r${n}`, label: n ? t('desktopNavigation.libFilterAtLeast').replace('{n}', String(n)) : t('media.filter_all'), checked: (filters.minRating ?? 0) === n, onSelect: () => setRule({ minRating: n }) })) },
    { id: 'shape', label: t('desktopNavigation.libFilterShape'), submenu: ([undefined, 'landscape', 'portrait', 'square'] as const).map((shape) => ({
      id: shape ?? 'all', label: shape ? shapeWord[shape] : t('media.filter_all'), checked: filters.orientation === shape, onSelect: () => setRule({ orientation: shape }) })) },
    { id: 'length', label: t('desktopNavigation.libFilterLength'), submenu: ([undefined, 'short', 'medium', 'long'] as const).map((length) => ({
      id: length ?? 'all', label: length ? lengthWord[length] : t('media.filter_all'), checked: filters.duration === length, onSelect: () => setRule({ duration: length }) })) },
    ...(shelf?.tags.length ? [{ id: 'tags', label: t('desktopNavigation.libFilterTags'), submenu: shelf.tags.slice(0, 40).map((one) => ({
      id: one.name, label: `${one.name}  ${one.count}`, checked: Boolean(filters.tags?.includes(one.name)),
      onSelect: () => setRule({ tags: filters.tags?.includes(one.name) ? filters.tags.filter((x) => x !== one.name) : [...(filters.tags ?? []), one.name] }) })) }] : []),
    { id: 'starred', label: t('desktopNavigation.libFilterStarred'), checked: Boolean(filters.starred), onSelect: () => setRule({ starred: !filters.starred }) },
  ];
  const chips: { key: string; label: string; off: () => void }[] = [
    ...(filters.kind ? [{ key: 'kind', label: t(`media.filter_${filters.kind}`), off: () => setRule({ kind: undefined }) }] : []),
    ...(filters.minRating ? [{ key: 'rating', label: t('desktopNavigation.libFilterAtLeast').replace('{n}', String(filters.minRating)), off: () => setRule({ minRating: 0 }) }] : []),
    ...(filters.orientation ? [{ key: 'shape', label: shapeWord[filters.orientation], off: () => setRule({ orientation: undefined }) }] : []),
    ...(filters.duration ? [{ key: 'length', label: lengthWord[filters.duration], off: () => setRule({ duration: undefined }) }] : []),
    ...(filters.tags ?? []).map((one) => ({ key: `tag:${one}`, label: `#${one}`, off: () => setRule({ tags: filters.tags?.filter((x) => x !== one) }) })),
    ...(filters.starred ? [{ key: 'starred', label: t('desktopNavigation.libFilterStarred'), off: () => setRule({ starred: false }) }] : []),
  ];

  return (
    <SidePageFrame kind="library" data={{ 'data-library-page': '' }}>
      <SidePageBar><nav className="side-page-way" aria-label={t('projectBrowser.path')}>{way}</nav>
      </SidePageBar>
      <div className="library-body">
        <LibraryNav spot={spot} onChoose={choose} mediaOn={false} shelf={shelf} width={navWidth} />
        <PaneEdge value={navWidth} onChange={setNavWidth} min={168} max={380} fallback={NAV_WIDTH} label={t('desktopNavigation.libResize')} />
        <div className="library-main">
          {paneSpot && opened ? null : <SidePageHead title={<span>{crumbs.at(-1) ?? placeName}</span>} note={note}
            actions={kindSpot?.cat === 'voice' ? null : kindSpot || spot === 'packs' ? (() => {
              /* Assets' kinds (every one but the voices): New asset pack the main thing, Get from the Community beside it */
              const makes = Boolean(kindSpot && (OWN_KINDS as readonly string[]).includes(kindSpot.cat));
              return <>
                <button type="button" className={makes ? 'side-page-quiet' : 'side-page-primary'} onClick={() => openPlugins(!kindSpot || kindSpot.cat === 'voice' ? { line: 'assets' } : { line: `kind:${kindSpot.cat}` as `kind:${'sound'}` })}>
                  <Shapes size={15} strokeWidth={1.8} aria-hidden />{t('assetDrawer.getMore')}
                </button>
                {makes ? <button type="button" className="side-page-primary" data-library-new-pack="" onClick={() => newPack.current?.()}><Plus size={15} strokeWidth={2} aria-hidden />{t('assetDrawer.newPack')}</button> : null}
              </>;
            })() : paneSpot ? <>
              {/* one's own, as Obsidian takes a plugin folder: a folder or a GitHub address, its kind read from what it is
                  (a skill, a plugin, a connector's plugin; the desktop app's dialog, apps/desktop/chat AddSkill) */}
              {studioHost?.skills?.add ? (
                <button type="button" className="side-page-quiet" data-library-import-code="" onClick={() => studioHost?.skills?.add?.()}>
                  <Upload size={14} strokeWidth={2.2} aria-hidden />{t('assetDrawer.importAny')}
                </button>
              ) : null}
              <button type="button" className="side-page-primary" onClick={() => openPlugins(toolSort === 'skills' ? { line: 'skills' } : { line: 'plugins', sub: toolSort })}>
                <Shapes size={15} strokeWidth={1.8} aria-hidden />{t('assetDrawer.getMore')}
              </button>
            </> : !browsing ? null : (
              /* Import, and every other way in under its arrow (as the projects' New project): only where things are
                 kept (全部文件, a folder); a place that only gathers (最近添加, 星标…) has none, as Finder's and Explorer's */
              <span className="side-page-split" data-library-import="">
                <button type="button" onClick={() => void bringIn('files', 'auto')}><Upload size={14} strokeWidth={2.2} aria-hidden />{t('desktopNavigation.libImport')}</button>
                <Tooltip label={barMenu ? '' : t('desktopNavigation.libImportWays')} side="bottom"><button type="button" aria-haspopup="menu" aria-expanded={Boolean(barMenu)} aria-label={t('desktopNavigation.libImportWays')}
                  onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setBarMenu(barMenu ? null : { x: r.right, y: r.bottom + 6, end: true, items: [
                    { id: 'files', icon: <Upload size={16} strokeWidth={1.6} />, label: t('desktopNavigation.libImportFiles'), onSelect: () => void bringIn('files', 'auto') },
                    { id: 'folder', icon: <FolderPlus size={16} strokeWidth={1.6} />, label: t('desktopNavigation.libImportFolder'), onSelect: () => void bringIn('folder', 'auto') },
                    { id: 'link-files', icon: <Link2 size={16} strokeWidth={1.6} />, label: t('desktopNavigation.libLinkFiles'), onSelect: () => void bringIn('files', 'link') },
                    { id: 'connect', icon: <FolderSymlink size={16} strokeWidth={1.6} />, label: t('desktopNavigation.libConnectDrive'), onSelect: () => void linkFolder() },
                  ] }); }}>
                  <ChevronDown size={14} strokeWidth={2} aria-hidden />
                </button></Tooltip>
              </span>
            )} />}
          {kindSpot ? (
            /* the chat's Assets for this kind, as it is in a film: each pack a line of its side, its parts under it */
            <div className="library-drawer library-drawer-row" data-library-drawer={kindSpot.cat} style={{ '--details-w': `${detailsWidth}px` } as React.CSSProperties}>
              <div className="library-drawer-main">
                <LibraryDrawer only={kindSpot.cat} browse newPackRef={newPack} onView={(list, at) => setViewing({ list, at })}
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
                  dismissRef={browseDismiss} onPreviewStart={() => {}} onDownloadFailed={() => {}} onServices={() => {}} projectId={projectId} />
              </div>
              {detailsOn && kindSpot.cat !== 'voice' ? <>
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
                <PluginsPane key={account ?? ''} line={paneSpot} sub={toolSort} query={query} projectId={projectId} opened={opened} onOpen={setOpened} bare state={toolState} onPageTitle={setOpenedTitle} />
              </div>
            </>
          ) : empty ? (
            /* nothing kept yet: the ways to start one's library */
            <div className="library-start" data-library-start="">
              <h2>{t('desktopNavigation.libEmptyTitle')}</h2>
              <p>{t('desktopNavigation.libEmptyNote')}</p>
              <div>
                <button type="button" onClick={(event) => void importFiles(event.currentTarget)}><Upload size={22} strokeWidth={1.5} aria-hidden /><span>{t('desktopNavigation.libImport')}</span></button>
                <button type="button" onClick={() => void linkFolder()}><Link2 size={22} strokeWidth={1.5} aria-hidden /><span>{t('desktopNavigation.libConnectDrive')}</span></button>
                <button type="button" onClick={() => openPlugins({ line: 'assets' })}><Shapes size={22} strokeWidth={1.5} aria-hidden /><span>{t('desktopNavigation.libraryGet')}</span></button>
              </div>
            </div>
          ) : <>
            {/* the toolbar, as every page's: the search at its left; at its right the filters, the order and the view (marks
                only), a rule, then what is done here (a new folder) and the details pane's switch; a rule under it */}
            <div className="files-commandbar" role="toolbar" aria-label={t('desktopNavigation.libCommands')}>
              <SidePageSearch value={query} onChange={setQuery} placeholder={t('desktopNavigation.libSearchFiles')} />
              <span className="side-page-fill" />
              {/* the filters (and the two ways to tidy up: the unused, the duplicates), the order, the view: marks only */}
              <SidePageMenuButton iconOnly icon={<ListFilter size={16} strokeWidth={1.8} aria-hidden />}
                label={chips.length ? `${t('desktopNavigation.libFilter')} · ${chips.length}` : t('desktopNavigation.libFilter')}
                data={chips.length || spot === 'unused' || spot === 'duplicates' ? { 'data-active': '', 'data-library-filter': String(chips.length) } : { 'data-library-filter': '0' }}
                items={[...(spot === 'duplicates' ? [] : filterItems), { id: 'sep-tidy', separator: true },
                  { id: 'unused', label: t('desktopNavigation.libUnused'), checked: spot === 'unused', onSelect: () => choose(spot === 'unused' ? 'all' : 'unused') },
                  { id: 'duplicates', label: t('desktopNavigation.libDuplicates'), checked: spot === 'duplicates', onSelect: () => choose(spot === 'duplicates' ? 'all' : 'duplicates') }]} />
              {spot === 'duplicates' ? null : (
                <SidePageMenuButton iconOnly icon={<ArrowUpDown size={16} strokeWidth={1.8} aria-hidden />} label={`${t('desktopNavigation.libSortLabel')} · ${t(`media.sort_${sort}`)}`}
                  items={MEDIA_SORTS.map((key) => ({ id: key, label: t(`media.sort_${key}`), checked: sort === key, onSelect: () => setSort(key) }))} />
              )}
              {spot === 'duplicates' ? null : (
                <SidePageMenuButton iconOnly icon={display === 'list' ? <List size={16} strokeWidth={1.8} aria-hidden /> : <LayoutGrid size={16} strokeWidth={1.8} aria-hidden />} label={t('desktopNavigation.libView')}
                  items={[...TILE_SIZES.slice().reverse().map((size) => ({ id: size, label: t(`resourceCenter.view_${size}`), checked: display === size, onSelect: () => show(size) })),
                    { id: 'list', label: t('resourceCenter.view_list'), checked: display === 'list', onSelect: () => show('list') }]} />
              )}
              <span className="side-page-tool-sep" aria-hidden />
              {/* what is done here: a new folder (only where folders are: 全部文件, a folder); the details pane's switch */}
              {browsing ? command('folder', <FolderPlus size={16} strokeWidth={1.7} />, t('assets.newFolder'), false, () => commands.current?.newFolder()) : null}
              <Tooltip label={t('desktopNavigation.libDetailsPane')} side="bottom">
                <button type="button" className="files-details-toggle" aria-pressed={detailsOn} aria-label={t('desktopNavigation.libDetailsPane')} onClick={() => keepDetails(!detailsOn)}>
                  <PanelRight size={16} strokeWidth={1.7} aria-hidden />
                </button>
              </Tooltip>
            </div>
            <div className="files-body" style={{ '--details-w': `${detailsWidth}px` } as React.CSSProperties}>
              <div className="files-content">
              {chips.length ? (
                /* the filters on, each taken off by its ×; all of them kept as a smart collection */
                <div className="library-chips" data-library-chips="">
                  {chips.map((chip) => <span key={chip.key} className="library-chip">{chip.label}<button type="button" aria-label={t('desktopNavigation.libDelete')} onClick={chip.off}><X size={12} strokeWidth={2.4} /></button></span>)}
                  <button type="button" className="library-chip-action" onClick={() => setFilters({})}>{t('desktopNavigation.libClearFilters')}</button>
                </div>
              ) : null}
              {words && studioHost?.ask ? (
                /* what the words do not name: the agent in the chat looks at the library's pictures and finds it */
                <div className="library-ask">
                  <button type="button" onClick={() => { studioHost?.ask?.({ text: t('desktopNavigation.libAskFindText').replace('{q}', query.trim()), refs: [] }); sideHistory.leave(); }}>
                    <Sparkles size={14} strokeWidth={1.8} aria-hidden />{t('desktopNavigation.libAskFind').replace('{q}', query.trim())}
                  </button>
                </div>
              ) : null}
              {spot === 'duplicates' ? (
                <Duplicates listing={shown} />
              ) : projectsSpot ? (
                <div className="library-files flex min-h-0 min-w-0 flex-1 flex-col text-[12px]">
                  {/* every project a folder, opened as one (its media) */}
                  <MediaPool key="library:projects" projectId="library:projects" rootName={placeName} scope="saved" listing={NO_FILES} sources={savedSources}
                    onSelectFile={() => {}} onImport={refused} onMove={refused} onDelete={refused} onNewFolder={refused}
                    browser={{ explorer: { title: placeName, onUp: () => {}, canUp: false }, flat: true, gathered: true, protectedPath: () => true, protectedEntry: () => true,
                      gatheredFolders: (projects ?? []).map((p) => `${p.id}/${p.name.replace(/\//g, '∕')}`), openFolder: (rel: string) => choose(`project:${rel.split('/')[0]}`),
                      display: { value: display, onChange: show }, control: { sort, filter: 'all', query: '' }, fixed: true,
                      empty: { title: t('desktopNavigation.libNoProjects'), canImport: false } }} />
                </div>
              ) : projectSpot ? (
                <div className="library-files flex min-h-0 min-w-0 flex-1 flex-col text-[12px]">
                  <OtherProjectMedia projectId={projectSpot} name={placeName} selectedPath={projectPicked?.file.path ?? null}
                    onSelectFile={(file, sources) => { setProjectPicked(file ? { file, sources } : null); opened_(Boolean(file)); }}
                    onOpen={viewFiles}
                    {...(projectId && projectId !== projectSpot ? { onAdd: (file: WorkspaceResource) => { void api.fromProject(projectId, projectSpot, file.path).then(refreshSaved, () => {}); } } : {})}
                    browser={{ explorer: { title: placeName, onUp: () => choose('projects'), canUp: true }, display: { value: display, onChange: show },
                      control: { sort, filter: 'all', query: '' }, fixed: true }} />
                </div>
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
                      selectedPath={chosen.length === 1 ? chosen[0]!.path : null}
                      onSelectFile={(file) => { setPicked(file); opened_(Boolean(file)); }}
                      onFolderChange={setAt}
                      onSearchChange={browsing ? setQuery : undefined}
                      onImport={onImport}
                      onMove={savedActions.move}
                      onDelete={savedActions.remove}
                      onNewFolder={savedActions.newFolder}
                      onReveal={savedActions.reveal}
                      onPick={pick}
                      onBring={(paths, into, mode) => savedActions.bring(paths, into, mode)}
                      browser={{
                        explorer: { title: placeName, onUp: () => {}, canUp: at !== '' },
                        /* a place that only gathers (最近添加, 星标…): nothing made in it, so no menu on its blank */
                        ...(browsing ? {} : { flat: true, gathered: true }),
                        ...(view === 'recent' ? { recent: true } : {}),
                        display: { value: display, onChange: show },
                        control: { sort, filter: 'all', query: browsing ? query : '' },
                        ...(goTo ? { folder: goTo } : {}),
                        transfer: savedActions.transfer,
                        onOpen: (file: WorkspaceResource) => viewFiles(shown?.files ?? [], file),
                        commands,
                        menu: fileMenu,
                        folderMenu,
                        ...(starredFolders ? { gatheredFolders: starredFolders, openFolder: (rel: string) => { choose('all'); go(rel); } } : {}),
                        onSelection: setSelection,
                        badge,
                        /* the tiles keep their size as the side opens (a file picked) */
                        fixed: true,
                        empty: spot === 'starred' ? { title: t('desktopNavigation.libEmptyStarred'), body: t('desktopNavigation.libEmptyStarredNote'), canImport: false }
                          : spot === 'unused' ? { title: t('desktopNavigation.libEmptyUnused'), canImport: false }
                          : spot === 'recent' ? { title: t('desktopNavigation.libEmptyRecent'), body: t('desktopNavigation.libEmptyRecentNote'), canImport: false }
                          : browsing ? { title: t('desktopNavigation.libEmptyFiles'), body: t('desktopNavigation.libEmptyFilesNote') }
                          : { title: t('desktopNavigation.libEmptyHere'), canImport: false },
                      }}
                    />
                  ) : null}
                </div>
              )}
              </div>
              {/* the details pane: only when its switch is on (the command bar's end); the file picked, or the way to */}
              {detailsOn ? <PaneEdge value={detailsWidth} onChange={setDetailsWidth} min={240} max={520} fallback={300} invert label={t('desktopNavigation.libResize')} /> : null}
              {detailsOn ? (projectSpot && projectPicked ? (
                <ProjectFileDetails file={projectPicked.file} sources={projectPicked.sources} project={{ id: projectSpot, name: placeName }} projectId={projectId}
                  onClose={() => keepDetails(false)} auto={auto} />
              ) : !projectSpot && chosen.length ? (
                <LibraryInspector files={chosen} meta={listing.meta} starred={starred} shelf={shelf} projectId={projectId} inProject={film.inProject} tagFocus={tagFocus}
                  onClose={() => keepDetails(false)} onCollectionMade={madeCollection} onPackMade={(kind) => choose(`cat:${kind}`)} auto={auto} />
              ) : (
                <aside className="library-details" aria-label={t('desktopNavigation.libDetailsPane')}>
                  <div className="library-details-head">
                    <h2>{t('desktopNavigation.libDetailsPane')}</h2>
                    <AutoOpen on={auto.on} onToggle={auto.onToggle} />
                    <button type="button" className="side-page-icon" aria-label={t('switcher.close')} onClick={() => keepDetails(false)}><X size={16} aria-hidden /></button>
                  </div>
                  <div className="files-details-empty"><PanelRight size={22} strokeWidth={1.4} aria-hidden /><p>{t('desktopNavigation.libPickToSee')}</p></div>
                </aside>
              )) : null}
            </div>
            {/* the status bar: how many, how many picked and how much they weigh; the two views at its end */}
            <div className="files-status" role="status">
              <span>{t('desktopNavigation.libItems').replace('{n}', (shown?.files.length ?? 0).toLocaleString())}</span>
              {chosen.length ? <span>{t('desktopNavigation.libSelected').replace('{n}', String(chosen.length))} · {sizeOf(chosen.reduce((n, f) => n + (f.size || 0), 0))}</span> : null}
              <span className="side-page-fill" />
              <SidePageViewSwitch list={display === 'list'} onGrid={() => show(gridSize)} onList={() => show('list')}
                gridLabel={`${t(`resourceCenter.view_${gridSize}`)} · ${t('desktopNavigation.zoomHint').replace('{key}', ZOOM_KEY)}`} listLabel={t('resourceCenter.view_list')} />
            </div>
          </>}
        </div>
      </div>
      {barMenu ? <ContextMenu x={barMenu.x} y={barMenu.y} {...(barMenu.end ? { align: 'end' as const } : {})} items={barMenu.items} onClose={() => setBarMenu(null)} /> : null}
      {viewing ? (
        <AssetViewer list={viewing.list} at={viewing.at} lang={language} onAt={(at) => setViewing({ ...viewing, at })} onClose={() => setViewing(null)}
          actions={(v) => {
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
 * The Library's own places, down its left (see the page's head comment); each with its right-click (a folder: show
 * it, reconnect it, rename it; a collection: rename it, take it away).
 */
/** How many of the person's plugins someone made (editors) and skills have a newer version in the Community. */
function useUpdatesBySort(): { editors: number; skills: number } {
  const [list, setList] = React.useState<SkillEntry[]>(() => seenSkills(null) ?? []);
  React.useEffect(() => {
    let live = true;
    void sourcesApi.skills(null).then((next) => { if (live) setList(next); }, () => {});
    const stop = watchSkills(null, (next) => { if (live) setList(next); });
    return () => { live = false; stop(); };
  }, []);
  const due = list.filter((k) => k.installed !== false && k.update && !k.revoked && !k.core);
  return { editors: due.filter((k) => isPlugin(k)).length, skills: due.filter((k) => !isPlugin(k)).length };
}

/** A sort's updates in the side, as a count on the accent. */
const UpdatesBadge = ({ n, label }: { n: number; label: string }) => (n
  ? <small title={label} aria-label={label} data-library-updates={n} className="ml-auto rounded-full bg-[var(--accent)] px-1.5 text-[10.5px] font-semibold leading-[16px] tabular-nums text-[var(--on-accent,#fff)]">{n}</small>
  : null);

function LibraryNav({ spot, onChoose, mediaOn, shelf, width }: {
  spot: string; onChoose: (spot: string) => void; mediaOn: boolean; shelf: ReturnType<typeof useLibraryShelf>; width: number;
}) {
  const t = useT();
  const updates = useUpdatesBySort();
  const arranged = useLibraryArrangement();
  /* the chat's Assets' kinds, in its order: those the Library keeps (a film's captions and covers are not) */
  const arrangedAll = arrangedCategories(CATEGORIES, arranged);
  /* a kind held and moved: its order is the chat's Assets' too (the media first, never moved) */
  const [kindDrag, setKindDrag] = React.useState<{ id: string; dy: number; to: number } | null>(null);
  /* the order just dropped, shown at once until the saved one comes back (else the kinds jump back, then over again) */
  const [dropped, setDropped] = React.useState<string[] | null>(null);
  const arrangedKey = JSON.stringify(arranged ?? null);
  React.useEffect(() => { setDropped(null); }, [arrangedKey]);
  const listed = arrangedAll.filter((c) => c.on && c.id !== 'captions' && c.id !== 'cover' && c.id !== 'coverPicture').map((c) => c.id);
  const kinds = dropped ? [...listed].sort((a, b) => (a === FIRST_CATEGORY ? -1 : b === FIRST_CATEGORY ? 1 : (dropped.indexOf(a) + 1 || 999) - (dropped.indexOf(b) + 1 || 999))) : listed;
  const kindsBox = React.useRef<HTMLDivElement>(null);
  const kindDragged = React.useRef(false);
  const holdKind = (e: React.PointerEvent<HTMLElement>, id: string) => {
    if (e.button !== 0 || id === FIRST_CATEGORY) return;
    const y0 = e.clientY;
    let lastY = y0;
    let started = false;
    let measured: { ids: string[]; mids: number[]; from: number; size: number; y: number } | null = null;
    let to = -1;
    /* the lines as they are once the captions are among them: where each is, the one held among them */
    const measure = () => {
      const rows = [...(kindsBox.current?.querySelectorAll<HTMLElement>('[data-kind-row]') ?? [])].filter((r) => r.dataset.kindRow !== FIRST_CATEGORY);
      const ids = rows.map((r) => r.dataset.kindRow!);
      const boxes = rows.map((r) => r.getBoundingClientRect());
      const from = ids.indexOf(id);
      if (from < 0) return;
      measured = { ids, mids: boxes.map((b) => b.top + b.height / 2), from, size: boxes[from]!.height + 1, y: lastY };
      to = from;
      setKindDrag({ id, dy: 0, to });
    };
    const move = (ev: PointerEvent) => {
      lastY = ev.clientY;
      if (!started) {
        if (Math.abs(ev.clientY - y0) < 4) return;
        started = true;
        document.body.style.cursor = 'grabbing';
        setKindDrag({ id, dy: 0, to: -1 });
        requestAnimationFrame(measure);
        return;
      }
      if (!measured) return;
      const dy = ev.clientY - measured.y;
      const middle = measured.mids[measured.from]! + dy;
      to = measured.mids.filter((m, i) => i !== measured!.from && m < middle).length;
      setKindDrag({ id, dy, to });
    };
    const end = (commit: boolean) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', escape, true);
      if (!started) return;
      document.body.style.cursor = '';
      kindDragged.current = true;
      window.setTimeout(() => { kindDragged.current = false; });
      if (commit && measured && to >= 0 && to !== measured.from) {
        const moved = measured.ids.filter((k) => k !== id);
        moved.splice(to, 0, id);
        /* every kind the arrangement holds, the moved ones in their new order, the others after the one before them */
        const before = [...new Set([...(arranged?.order ?? []), ...arrangedAll.map((c) => c.id)])].filter((k) => k !== FIRST_CATEGORY);
        const order = [...moved];
        for (const k of before) {
          if (order.includes(k)) continue;
          const prior = before.slice(0, before.indexOf(k)).reverse().find((b) => order.includes(b));
          order.splice(prior ? order.indexOf(prior) + 1 : 0, 0, k);
        }
        setDropped(moved);
        void api.setPrefs({ libraryCategories: { order, off: arranged?.off ?? arrangedAll.filter((c) => !c.on).map((c) => c.id) } });
      }
      setKindDrag(null);
    };
    const up = () => end(true);
    const cancel = () => end(false);
    const escape = (ev: KeyboardEvent) => { if (ev.key === 'Escape' && started) { ev.preventDefault(); ev.stopPropagation(); end(false); } };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', escape, true);
  };
  /* where a kind is drawn while one is held: the one held lifted under the pointer, those it passed a line over */
  const kindShift = (id: string): React.CSSProperties | undefined => {
    if (!kindDrag || kindDrag.to < 0 || id === FIRST_CATEGORY) return undefined;
    const ids: string[] = kinds.filter((k) => k !== FIRST_CATEGORY);
    const i = ids.indexOf(id);
    const from = ids.indexOf(kindDrag.id);
    const size = 33;
    if (id === kindDrag.id) return { transform: `translateY(${kindDrag.dy}px) scale(1.02)`, position: 'relative', zIndex: 10, boxShadow: '0 8px 22px rgba(0,0,0,0.3)', borderRadius: 8, background: 'var(--bg-panel)' };
    const by = from < kindDrag.to && i > from && i <= kindDrag.to ? -size : from > kindDrag.to && i >= kindDrag.to && i < from ? size : 0;
    return { transform: `translateY(${by}px)`, transition: 'transform 160ms cubic-bezier(.2,.8,.2,1)' };
  };
  const [allTags, setAllTags] = React.useState(false);
  const [menu, setMenu] = React.useState<{ x: number; y: number; items: ContextMenuEntry[] } | null>(null);
  const mark = { size: 16, strokeWidth: 1.75, 'aria-hidden': true } as const;
  const item = (key: string, icon: React.ReactNode, label: string, o: { extra?: React.ReactNode; title?: string; menu?: ContextMenuEntry[]; on?: boolean } = {}) => (
    <button key={key} type="button" className="library-nav-item" aria-current={(o.on ?? spot === key) ? 'page' : undefined} data-library-spot={key} title={o.title} onClick={() => onChoose(key)}
      onContextMenu={o.menu ? (e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, items: o.menu! }); } : undefined}>
      {icon}<span>{label}</span>{o.extra}
    </button>
  );
  const tags = shelf?.tags ?? [];
  /* a section of three (Files, Plugins and skills, Assets): its name folds it */
  const [folded, setFolded] = React.useState<Record<string, boolean>>(() => { try { return JSON.parse(localStorage.getItem(FOLD_KEY) ?? '{}') as Record<string, boolean>; } catch { return {}; } });
  const fold = (id: string) => setFolded((was) => { const next = { ...was, [id]: !was[id] }; try { localStorage.setItem(FOLD_KEY, JSON.stringify(next)); } catch { /* private window */ } return next; });
  const section = (id: string, label: string, body: React.ReactNode) => (
    <section className="library-nav-section" data-library-section={id}>
      <button type="button" className="library-nav-section-head" aria-expanded={!folded[id]} onClick={() => fold(id)}>
        <span>{label}</span><ChevronDown size={12} strokeWidth={2.2} aria-hidden />
      </button>
      {folded[id] ? null : body}
    </section>
  );
  return (
    <nav className="library-nav" aria-label={t('desktopNavigation.library')} style={{ width }} data-kind-dragging={kindDrag ? '' : undefined}>
      {/* 文件: the person's files as a file manager has them: where they are, how they are gathered, what to tidy */}
      {section('files', t('desktopNavigation.libFiles'), <>
        <div className="library-nav-group">
          {item('all', <LayoutGrid {...mark} />, t('desktopNavigation.libAllFiles'))}
          {item('recent', <Clock {...mark} />, t('desktopNavigation.libRecent'))}
          {item('starred', <Star {...mark} />, t('desktopNavigation.libStarred'))}
          {/* 项目: every project's own media, each project a folder (its files stay in it) */}
          {item('projects', <Folders {...mark} />, t('desktopNavigation.libProjects'), { on: spot === 'projects' || spot.startsWith('project:') })}
        </div>
        {tags.length ? <>
          <h3>{t('desktopNavigation.libTags')}</h3>
          <div className="library-nav-group">
            {(allTags ? tags : tags.slice(0, TAGS_SHOWN)).map((one) => item(`tag:${one.name}`, <Hash {...mark} />, one.name, { extra: <small className="library-nav-count">{one.count}</small> }))}
            {tags.length > TAGS_SHOWN ? <button type="button" className="library-nav-item library-nav-quiet" onClick={() => setAllTags(!allTags)}><span>{t(allTags ? 'desktopNavigation.libFewerTags' : 'desktopNavigation.libAllTags')}</span></button> : null}
          </div>
        </> : null}
      </>)}
      {/* 插件和技能: what the person has of them, by sort, in the Community's order: its two kinds of plugin (editors,
          connectors), then skills; the services and the models on this computer are Settings' */}
      {section('tools', t('desktopNavigation.libTools'), (
        <div className="library-nav-group">
          {item('tools:editors', <Blocks {...mark} />, t('desktopNavigation.libEditors'), { extra: <UpdatesBadge n={updates.editors} label={t('assetDrawer.updates')} /> })}
          {item('tools:connectors', <Plug {...mark} />, t('desktopNavigation.libConnectors'))}
          {item('tools:skills', <BookOpenText {...mark} />, t('desktopNavigation.libSkills'), { extra: <UpdatesBadge n={updates.skills} label={t('assetDrawer.updates')} /> })}
        </div>
      ))}
      {/* 素材: the same kinds as the chat's Assets, in the person's order there; then the packs saved */}
      {section('assets', t('desktopNavigation.libAssets'), (
        <div className="library-nav-group" ref={kindsBox}>
          {/* each kind with the mark the chat's Assets gives it; held and moved but the first (a grip on hover) */}
          {kinds.map((id) => (
            <div key={id} data-kind-row={id} data-kind-held={kindDrag?.id === id ? '' : undefined}
              className={id === FIRST_CATEGORY ? 'library-kind-row' : 'library-kind-row library-kind-movable'} style={kindShift(id)}
              onPointerDown={id === FIRST_CATEGORY ? undefined : (e) => holdKind(e, id)}
              onClickCapture={(e) => { if (kindDragged.current) { e.preventDefault(); e.stopPropagation(); } }}
              title={id === FIRST_CATEGORY ? undefined : t('assetDrawer.dragToSortPack')}>
              {item(`cat:${id}`, <CategoryIcon id={id} on={false} size={16} />, t(`assetDrawer.cat_${id}`),
                { on: spot === `cat:${id}` || spot.startsWith(`cat:${id}:`) || (id === 'media' && mediaOn), extra: id === FIRST_CATEGORY ? undefined : <GripVertical size={14} aria-hidden className="library-kind-grip" /> })}
            </div>
          ))}
        </div>
      ))}
      {menu ? <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} /> : null}
    </nav>
  );
}

/**
 * The duplicates: the files whose bytes are the same, a group each (their pictures, names, folders and sizes), one kept
 * and the others taken away at once (to the recycle bin), or one taken away.
 */
function Duplicates({ listing }: { listing: (ReturnType<typeof useSavedListing>) | null }) {
  const t = useT();
  if (!listing) return <div className="library-dupes" />;
  const groups = new Map<string, WorkspaceResource[]>();
  for (const file of listing.files) { const key = listing.dupes[file.path]; if (key) groups.set(key, [...(groups.get(key) ?? []), file]); }
  if (!groups.size) return <div className="library-dupes"><p className="library-dupes-none">{t('desktopNavigation.libDupesNone')}</p></div>;
  const picture = (file: WorkspaceResource) => (file.kind === 'image' ? savedSources.file(file) : savedSources.poster?.(file) ?? savedSources.pagePoster?.(file));
  return (
    <div className="library-dupes" data-library-duplicates="">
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
                  <button type="button" className="side-page-quiet" onClick={() => { for (const other of list) if (other.path !== file.path) void savedActions.remove(other.path); }}>{t('desktopNavigation.libKeepThis')}</button>
                  <button type="button" className="side-page-icon" aria-label={t('desktopNavigation.libDeleteThis')} title={t('desktopNavigation.libDeleteThis')} onClick={() => void savedActions.remove(file.path)}><Trash2 size={15} strokeWidth={1.7} /></button>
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
