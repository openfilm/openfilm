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
  ArrowUpDown, ChevronRight, Compass, FileQuestion, Folder, FolderPlus, HardDrive, Hash, Blocks, Link2, ListFilter, Package, Plus, Sparkles, Star, Trash2, Upload, X, LayoutGrid, Clock, Plug, BookOpenText, ChevronDown, ArrowUpRight,
} from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { studioHost } from '@/lib/host';
import { byOpenFilm, makerName, setAdded } from '@/lib/library';
import { libraryMeta, matchesRule, searchWordsOf, useFilmAssets, useLibraryShelf, type LibraryRule } from '@/lib/library-meta';
import { packKey, relOf, shelfActions, useLibraryPlaces } from '@/lib/library-places';
import { openPlugins } from '@/lib/plugins-window';
import { readResourceView, RESOURCE_VIEW_KEY, type ResourceView } from '@/lib/resource-center';
import { importIntoSaved, pickFromComputer, SAVED, savedActions, savedSources, starSaved, useSavedListing, useStarredSaved } from '@/lib/saved';
import { sideHistory } from '@/lib/side-history';
import { safeName, type WorkspaceResource } from '@/lib/workspace-resources';
import { ContextMenu, type ContextMenuEntry } from './ContextMenu';
import { MEDIA_SORTS, MediaPool, type ImportProgress, type MediaPoolCommands, type MediaSort } from './MediaPool';
import { assetPackItems, LibraryInspector, takeIntoFilm } from './library/LibraryInspector';
import { CATEGORIES } from './library/LibraryDrawer';
import { KIND_STARRED, LibraryKind, openInAssets } from './library/LibraryKind';
import { LibraryPacks, usePacks, type PackCard } from './library/LibraryPacks';
import { PluginsPane } from './library/PluginsPane';
import { useLibraryArrangement } from './library/arrangement';
import { arrangedCategories } from '@/lib/library-categories';
import { CategoryIcon } from './library/icons';
import {
  nextTileSize, SidePageBar, SidePageFrame, SidePageHead, SidePageMenuButton, SidePageSearch, SidePageSteps, SidePageToolbar, SidePageViewSwitch,
  useWheelZoom, ZOOM_KEY, type TileSize,
} from './SidePage';

const PLACE_KEY = 'openfilm.library-page.spot';
/* 素材's 一级: where a kind's packs come from */
const SOURCES = ['all', 'star', 'official', 'creators', 'mine'] as const;
type Source = (typeof SOURCES)[number];
/** A place of 素材: a kind, a source of it, a pack of that (cat:<kind>[:<source>[:<pack>]]). */
const kindAt = (cat: string, source: Source = 'all', pack = '') => `cat:${cat}${source !== 'all' || pack ? `:${source}` : ''}${pack ? `:${pack}` : ''}`;
/** Where a pack comes from: OpenFilm's (theirs, @openfilm's in the Community), others' saved from the Community, the person's own. */
const packSource = (p: PackCard): Source => (p.from === 'mine' ? 'mine' : !p.by || byOpenFilm(p.by) ? 'official' : 'creators');
const packId = (p: PackCard) => (p.from === 'mine' ? p.collection.id : p.group);
/* the nav's three sections folded or not, kept on this computer */
const FOLD_KEY = 'openfilm.library-page.folded';
const TOOLS_KEY = 'openfilm.library-page.tools';
/** The kinds shown across every folder, each a place of the page's own. */
const KIND_PLACES = ['video', 'image', 'audio', 'page'] as const;
type KindPlace = (typeof KIND_PLACES)[number];
/** How many tags the side lists before "Show all". */
const TAGS_SHOWN = 10;

async function pick(title: string, folder: boolean): Promise<string[] | 'no-dialog'> {
  if (folder && studioHost?.folders?.pick) { const path = await studioHost.folders.pick({ title }); return path ? [path] : []; }
  const res = await fetch(folder ? '/api/pick-folder' : '/api/pick-files', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title }) });
  if (res.status === 501) return 'no-dialog';
  if (!res.ok) return [];
  const answer = await res.json().catch(() => ({})) as { path?: unknown; paths?: unknown };
  return folder ? (typeof answer.path === 'string' ? [answer.path] : []) : Array.isArray(answer.paths) ? answer.paths.map(String) : [];
}

const sizeOf = (bytes: number) => bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`;
const extOf = (name: string) => (name.includes('.') ? name.split('.').pop()!.toUpperCase() : '');

type Naming = { what: 'folder' | 'collection' | 'smart' } | { what: 'rename-collection' | 'rename-folder'; key: string; name: string } | null;

export function LibraryPage({ projectId }: { projectId: string | null }) {
  const t = useT();
  const lang = useLanguage();
  const { ready, folders } = useLibraryPlaces();
  const shelf = useLibraryShelf(true);
  const starred = useStarredSaved();
  /* the film one came from: what of the library it has taken (its own place, "In this film", and a mark on each) */
  const film = useFilmAssets(projectId);
  /* the place shown: all, recent, starred, unused, duplicates, kind:<kind>, a folder (its saved/ path),
     collection:<id> or smart:<id>, tag:<tag>; opened by Back or Forward (lib/side-history), the one it was on then */
  const [opening] = React.useState(() => sideHistory.pending('library'));
  const [spot, setSpot] = React.useState<string>(() => { if (opening?.place) return opening.place; try { return localStorage.getItem(PLACE_KEY) ?? 'all'; } catch { return 'all'; } });
  const folder = spot.startsWith(`${SAVED}/`) ? folders.find((f) => f.path === spot) ?? null : null;
  const kindPlace = spot.startsWith('kind:') ? spot.slice(5) as KindPlace : null;
  const mineOpen = spot.startsWith('cat:') && spot.split(':')[2] === 'mine' ? spot.split(':').slice(3).join(':') : '';
  const collection = mineOpen ? shelf?.collections.find((c) => c.id === mineOpen && c.pack) ?? null
    : spot.startsWith('collection:') || spot.startsWith('smart:') ? shelf?.collections.find((c) => c.id === spot.slice(spot.indexOf(':') + 1)) ?? null : null;
  const ownPack = collection?.pack ? collection : null;
  const tag = spot.startsWith('tag:') ? spot.slice(4) : null;
  /* a kind of the Library's things as the Assets has them (cat:<kind>, a chip of it after: the starred, a pack); the
     media's packs too (cat:media:<pack>); its Tools (plugins and skills) and its packs, drawn as the Community's pane */
  const kindSpot = spot.startsWith('cat:') ? (() => {
    const parts = spot.slice(4).split(':');
    let source = parts[1] ?? 'all';
    let pack = parts.slice(2).join(':');
    /* an older place: its starred, or one of its packs */
    if (source === KIND_STARRED) source = 'star';
    else if (source && !(SOURCES as readonly string[]).includes(source)) { pack = parts.slice(1).join(':'); source = 'all'; }
    return { cat: parts[0] ?? 'media', source: (source || 'all') as Source, pack };
  })() : null;
  /* 插件和技能 (tools, or one sort of them: tools:editors, tools:connectors, tools:skills) and the saved packs, drawn as
     the Community's pane draws them */
  const paneSpot = spot === 'tools' || spot.startsWith('tools:') ? 'tools' as const : null;
  const toolSort = spot.startsWith('tools:') ? spot.slice('tools:'.length) : null;
  /* 素材: a kind's packs (cat:<kind>), its starred (cat:<kind>:@star), one of its packs open (cat:<kind>:<pack>); a pack
     of the person's own is a collection marked a pack (collection:<id>), under 素材 too */
  const packOpen = kindSpot?.pack || null;
  const view = spot;
  const [opened, setOpened] = React.useState<string | null>(null);
  React.useEffect(() => { setOpened(null); }, [spot]);
  /* a place that is gone (a folder renamed or taken away, a collection deleted): back to All */
  React.useEffect(() => {
    if (ready && spot.startsWith(`${SAVED}/`) && !folder) setSpot('all');
    if (spot === 'film') setSpot('all');
    if (spot === 'packs') setSpot('cat:media');
    /* one of the person's own packs by its older place: under 素材 › 媒体 › 我的 */
    if (spot.startsWith('collection:') && collection?.pack) setSpot(`cat:media:mine:${collection.id}`);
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
  const listing = useSavedListing(ready, true, { base: folder ? relOf(folder.path) : '', at: folder ? at : '', view: listingView, query: folder ? query : '' });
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
    const keep = listing.files.filter((file) => matchesRule(file, listing.meta[file.path], rule, starred)
      && (spot !== 'film' || film.inFilm.has(file.path))
      && (folder || !words || file.name.toLowerCase().includes(words) || searchWordsOf(listing.meta[file.path]).toLowerCase().includes(words)));
    return { ...listing, files: keep };
  }, [listing, JSON.stringify(rule), starred, words, folder, spot, film]);
  const onImport = React.useCallback((list: File[], into: string, onProgress: ImportProgress) => importIntoSaved(list, into, onProgress, t('assets.uploadFailed')), [t]);
  const choose = (next: string) => {
    setSpot(next); setAt(''); setQuery(''); setPicked(null); setSelection([]); setGoTo(undefined); setFilters({}); smartLoaded.current = null;
    try { localStorage.setItem(PLACE_KEY, next); } catch { /* private window */ }
  };
  const show = (view: ResourceView) => { setDisplay(view); try { localStorage.setItem(RESOURCE_VIEW_KEY, view); } catch { /* private window */ } };
  useWheelZoom(files, (bigger) => { if (display !== 'list') show(nextTileSize(display, bigger)); }, ready);
  /* the files picked, while they are still listed */
  const listed = new Set((shown?.files ?? []).map((f) => f.path));
  const chosen = selection.length > 1 ? selection.filter((f) => listed.has(f.path)) : picked && listed.has(picked.path) ? [picked] : [];
  const crumbs = folder && at ? at.split('/') : [];
  React.useEffect(() => { sideHistory.here({ page: 'library', place: spot, at: folder ? at : '' }); }, [spot, at, folder]);
  const chooseRef = React.useRef<(next: string) => void>(() => {});
  chooseRef.current = (next: string) => { if (next !== spot) choose(next); };
  React.useEffect(() => sideHistory.register('library', (to) => {
    if (to.page !== 'library') return;
    if (to.place) chooseRef.current(to.place);
    if (to.at) go(to.at);
  }), []);

  /* bringing things in: into the folder shown, else the first of the person's */
  const intoFolder = folder?.path ?? folders[0]?.path ?? SAVED;
  const importFiles = async (from: HTMLElement) => {
    if (folder) { commands.current?.import(from); return; }
    const paths = await pickFromComputer(t('desktopNavigation.libImport'), false);
    if (paths === 'no-dialog' || !paths.length) return;
    await savedActions.bring(paths, intoFolder, 'auto').catch(() => {});
  };
  const linkFolder = async () => {
    const paths = await pickFromComputer(t('assetLibrary.connectFolder'), true);
    if (paths === 'no-dialog' || !paths.length) return;
    const [landed] = await savedActions.bring(paths, SAVED, 'link').catch(() => [] as string[]);
    if (landed) choose(landed);
  };
  const relinkFolder = async (path: string) => {
    const picked = await pickFromComputer(t('desktopNavigation.libRelink'), true);
    if (picked === 'no-dialog' || !picked.length) return;
    await savedActions.relink(path, picked[0]!).catch(() => {});
  };
  const [naming, setNaming] = React.useState<Naming>(null);
  const named = async (raw: string) => {
    const now = naming;
    setNaming(null);
    const name = raw.trim();
    if (!now || !name) return;
    if (now.what === 'folder') { const safe = safeName(name); if (safe && await savedActions.newFolder(`${SAVED}/${safe}`) === 'ok') choose(`${SAVED}/${safe}`); return; }
    if (now.what === 'collection') { const id = await libraryMeta.collection('create', { name }); if (id) choose(`collection:${id}`); return; }
    if (now.what === 'smart') { const id = await libraryMeta.collection('create', { name, rule }); if (id) { setFilters({}); choose(`smart:${id}`); } return; }
    if (now.what === 'rename-collection') { await libraryMeta.collection('rename', { id: now.key, name }); return; }
    if (now.what === 'rename-folder') {
      const safe = safeName(name);
      const to = `${SAVED}/${safe}`;
      if (safe && to !== now.key && await savedActions.move(now.key, to) === 'ok' && spot === now.key) choose(to);
    }
  };
  /* a collection just made from a menu: shown, its name to type */
  const madeCollection = (id: string) => { choose(`collection:${id}`); setNaming({ what: 'rename-collection', key: id, name: t('desktopNavigation.libNewCollectionName') }); };

  /* right-click on files: star, stars, a collection, tags, this film; out of the collection shown */
  const fileMenu = (list: WorkspaceResource[]): ContextMenuEntry[] => {
    const paths = list.map((f) => f.path);
    const allStarred = list.every((f) => starred.has(f.path));
    return [
      { id: 'sep-lib', separator: true },
      { id: 'star', icon: <Star size={14} />, label: t(allStarred ? 'desktopNavigation.libUnstar' : 'desktopNavigation.libStar'), onSelect: () => { for (const p of paths) void starSaved(p, !allStarred); } },
      { id: 'rating', icon: <Star size={14} fill="currentColor" />, label: t('desktopNavigation.libRating'),
        submenu: [5, 4, 3, 2, 1, 0].map((n) => ({ id: `r${n}`, label: n ? '★'.repeat(n) : t('desktopNavigation.libNoRating'), onSelect: () => void libraryMeta.edit(paths, { rating: n }) })) },
      /* into 素材: a pack of the person's own (the files stay in 文件) */
      { id: 'asset', icon: <Package size={14} />, label: t('desktopNavigation.libAddToAssets'), submenu: assetPackItems(shelf, paths, t('desktopNavigation.libNewPackName'), (id) => choose(`cat:media:mine:${id}`)) },
      ...(spot.startsWith('collection:') && collection ? [{ id: 'out', icon: <X size={14} />, label: t(collection.pack ? 'desktopNavigation.libRemoveFromPack' : 'desktopNavigation.libRemoveFromCollection'), onSelect: () => void libraryMeta.collection('remove', { id: collection.id, paths }) }] : []),
      { id: 'tags', icon: <Hash size={14} />, label: t('desktopNavigation.libAddTags'), onSelect: () => { setSelection(list); if (list.length === 1) setPicked(list[0]!); setTagFocus((n) => n + 1); } },
      ...(projectId ? [{ id: 'film', icon: <Plus size={14} />, label: t('desktopNavigation.libAddHere'), onSelect: () => { for (const f of list) void takeIntoFilm(projectId, f).catch(() => {}); } }] : []),
    ];
  };
  /* the tiles' words: the kind, then the stars */
  const badge = (file: WorkspaceResource) => {
    const stars = shown?.meta[file.path]?.rating ?? 0;
    const kind = file.kind === 'mg' ? t('assets.kindPage') : extOf(file.name);
    const said = stars ? `${kind} · ${'★'.repeat(stars)}` : kind;
    return film.inFilm.has(file.path) ? `${t('desktopNavigation.libFilm')} · ${said}` : said;
  };

  /* the pack open: its name, whose it is, how much it holds */
  const kindPacks = usePacks(kindSpot?.cat ?? null);
  const packCard = packOpen ? kindPacks.find((p): p is Extract<PackCard, { from: 'library' }> => p.from === 'library' && p.group === packOpen) ?? null : null;
  /* 二级: the packs of the source picked (所有: every one) */
  const sourcePacks = kindSpot ? kindPacks.filter((p) => kindSpot.source === 'all' || packSource(p) === kindSpot.source) : [];
  const openPack = (card: PackCard) => choose(kindAt(card.from === 'mine' ? 'media' : card.cat, kindSpot?.source === 'all' ? 'all' : packSource(card), packId(card)));
  /* a pack out of the Library: OpenFilm's own hidden, the Community's unsaved; back to its kind */
  const packOut = () => {
    if (!packCard || !kindSpot) return;
    if (!packCard.by) void shelfActions.hide(packKey(packCard.group), true); else setAdded(packCard.pack.id, false);
    choose(kindAt(kindSpot.cat, kindSpot.source));
  };
  /* the place's name, said in the bar's way and as the head's title */
  const placeName = kindSpot ? (ownPack ? ownPack.name : packOpen ? packCard?.name ?? packOpen : t(`assetDrawer.cat_${kindSpot.cat}`))
    : spot === 'packs' ? t('desktopNavigation.libAllPacks')
    : paneSpot === 'tools' ? t(toolSort === 'editors' ? 'desktopNavigation.libEditors' : toolSort === 'connectors' ? 'desktopNavigation.libConnectors' : toolSort === 'skills' ? 'desktopNavigation.libSkills' : 'desktopNavigation.libTools')
    : folder ? folder.name : kindPlace ? t(`media.filter_${kindPlace}`) : collection ? collection.name : tag ? `#${tag}`
    : spot === 'film' ? t('desktopNavigation.libInFilm') : spot === 'recent' ? t('desktopNavigation.libRecent') : spot === 'starred' ? t('desktopNavigation.libStarred') : spot === 'unused' ? t('desktopNavigation.libUnused')
    : spot === 'duplicates' ? t('desktopNavigation.libDuplicates') : t('desktopNavigation.libAllFiles');
  const note = kindSpot ? (ownPack ? t('desktopNavigation.libOwnPackNote') : packOpen ? (packCard ? `${packCard.by ? makerName(packCard.by) : 'OpenFilm'} · ${t('assetDrawer.countItems').replace('{n}', packCard.count.toLocaleString(lang))}` : undefined)
      : kindSpot.cat === 'voice' ? undefined : kindSpot.cat === 'media' ? t('desktopNavigation.libMediaNote') : t('desktopNavigation.libKindNote').replace(/\{kind\}/g, t(`assetDrawer.cat_${kindSpot.cat}`)))
    : spot === 'packs' ? t('desktopNavigation.libPacksNote')
    : ownPack ? t('desktopNavigation.libOwnPackNote')
    : paneSpot ? t('desktopNavigation.libToolsNote')
    : folder ? (folder.link ? t('desktopNavigation.libLinkedNote').replace('{where}', folder.link.to) : undefined)
    : collection ? t(collection.rule ? 'desktopNavigation.libSmartNote' : 'desktopNavigation.libCollectionNote')
    : tag ? t('desktopNavigation.libTagNote') : spot === 'film' ? t('desktopNavigation.libInFilmNote') : spot === 'recent' ? t('desktopNavigation.libRecentNote') : spot === 'starred' ? t('desktopNavigation.libStarredNote')
    : spot === 'unused' ? t('desktopNavigation.libUnusedNote') : spot === 'duplicates' ? t('desktopNavigation.libDuplicatesNote') : kindPlace ? undefined : t('desktopNavigation.libraryNote');
  const way = <>
    <button type="button" onClick={() => choose('all')}>{t('desktopNavigation.library')}</button>
    <ChevronRight size={12} aria-hidden />
    {/* a pack open: its kind before it */}
    {packOpen && kindSpot ? <><button type="button" onClick={() => choose(kindAt(kindSpot.cat, kindSpot.source))}>{t(`assetDrawer.cat_${kindSpot.cat}`)}</button><ChevronRight size={12} aria-hidden /></> : null}
    {crumbs.length ? <button type="button" onClick={() => go('')}>{placeName}</button> : <span aria-current="page">{placeName}</span>}
    {crumbs.map((name, index) => {
      const path = crumbs.slice(0, index + 1).join('/');
      return <React.Fragment key={path}>
        <ChevronRight size={12} aria-hidden />
        {index === crumbs.length - 1 ? <span aria-current="page">{name}</span> : <button type="button" onClick={() => go(path)}>{name}</button>}
      </React.Fragment>;
    })}
  </>;
  /* 一级: where the packs come from (all, the starred things, OpenFilm's, others', the person's own); 二级: the packs of it */
  const assetBar = kindSpot && kindSpot.cat !== 'voice' ? (
    <div className="library-levels" data-library-levels={kindSpot.cat}>
      <div className="library-tabs" role="tablist" aria-label={t(`assetDrawer.cat_${kindSpot.cat}`)}>
        {SOURCES.map((source) => {
          const n = source === 'star' ? null : kindPacks.filter((p) => source === 'all' || packSource(p) === source).length;
          return (
            <button key={source} type="button" role="tab" className="library-tab" aria-selected={kindSpot.source === source} onClick={() => choose(kindAt(kindSpot.cat, source))}>
              {t(`desktopNavigation.libSource_${source}`)}{n ? <small>{n}</small> : null}
            </button>
          );
        })}
      </div>
      {kindSpot.source !== 'star' && sourcePacks.length ? (
        <div className="library-places" data-library-places={kindSpot.cat}>
          <button type="button" className="library-place" aria-pressed={!packOpen} onClick={() => choose(kindAt(kindSpot.cat, kindSpot.source))}>{t('desktopNavigation.libAllPacksShort')}</button>
          {sourcePacks.map((p) => (
            <button key={packId(p)} type="button" className="library-place" aria-pressed={packOpen === packId(p)} onClick={() => choose(kindAt(kindSpot.cat, kindSpot.source, packId(p)))}>
              {p.from === 'mine' ? p.collection.name : p.name}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  ) : null;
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
      <SidePageBar><SidePageSteps /><nav className="side-page-way" aria-label={t('projectBrowser.path')}>{way}</nav></SidePageBar>
      <div className="library-body">
        <LibraryNav spot={spot} onChoose={choose} mediaOn={Boolean(ownPack)} folders={folders} shelf={shelf} naming={naming} onNaming={setNaming} onNamed={(name) => void named(name)}
          onLink={() => void linkFolder()} onRelink={(path) => void relinkFolder(path)} lang={lang} />
        <div className="library-main">
          <SidePageHead title={<span>{crumbs.at(-1) ?? placeName}</span>} note={note}
            actions={kindSpot && packOpen ? (
              /* a pack open: used in the film (the Assets opened on it), its page in the Community, out of the Library */
              <>
                {packCard?.by && !byOpenFilm(packCard.by) ? (
                  <button type="button" className="side-page-quiet" onClick={() => openPlugins({ line: 'assets', page: `pack:${packCard.pack.id}` })}>{t('assetDrawer.seeInCommunity')}</button>
                ) : null}
                <button type="button" className="side-page-quiet" onClick={packOut}><Trash2 size={15} strokeWidth={1.8} aria-hidden />{t('desktopNavigation.libPackOutShort')}</button>
                <button type="button" className="side-page-primary" onClick={() => openInAssets(kindSpot.cat, packOpen, packCard?.first?.kind)}>
                  <ArrowUpRight size={15} strokeWidth={2} aria-hidden />{t('desktopNavigation.libUseInAssets')}
                </button>
              </>
            ) : kindSpot || spot === 'packs' ? (
              <button type="button" className="side-page-quiet" onClick={() => openPlugins(!kindSpot || kindSpot.cat === 'voice' ? { line: 'assets' } : { line: `kind:${kindSpot.cat}` as `kind:${'sound'}` })}>
                <Compass size={15} strokeWidth={1.8} aria-hidden />{t('assetDrawer.getMore')}
              </button>
            ) : paneSpot ? (
              <button type="button" className="side-page-quiet" onClick={() => openPlugins({ line: toolSort === 'skills' ? 'skills' : 'plugins' })}>
                <Compass size={15} strokeWidth={1.8} aria-hidden />{t('assetDrawer.getMore')}
              </button>
            ) : <>
              <button type="button" className="side-page-quiet" data-library-community onClick={() => openPlugins({ line: 'assets' })}>
                <Compass size={15} strokeWidth={1.8} aria-hidden />{t('desktopNavigation.libraryGet')}
              </button>
              <button type="button" className="side-page-primary" data-library-import onClick={(event) => void importFiles(event.currentTarget)}>
                <Upload size={15} strokeWidth={2} aria-hidden />{t('desktopNavigation.libImport')}
              </button>
            </>} />
          {assetBar}
          {kindSpot && kindSpot.cat === 'voice' ? (
            /* the voice-over's: the person's voices, the starred, every voice */
            <LibraryKind cat="voice" group={kindSpot.source === 'star' ? KIND_STARRED : kindSpot.pack} query={query} chips
              onGroup={(group) => choose(group ? `cat:voice:${group}` : 'cat:voice')}
              toolbar={<SidePageToolbar><SidePageSearch value={query} onChange={setQuery} placeholder={t('desktopNavigation.libSearchKind').replace('{name}', placeName)} /></SidePageToolbar>} />
          ) : kindSpot && !packOpen && kindSpot.source !== 'star' ? (
            /* 二级 all: the source's packs, as cards */
            <>
              <SidePageToolbar><SidePageSearch value={query} onChange={setQuery} placeholder={t('desktopNavigation.libSearchKind').replace('{name}', placeName)} /></SidePageToolbar>
              <div className="library-kind">
                <LibraryPacks kind={kindSpot.cat} query={query} onOpen={openPack} only={(p) => kindSpot.source === 'all' || packSource(p) === kindSpot.source}
                  empty={kindSpot.source === 'mine' ? t('desktopNavigation.libMineNone') : undefined} />
              </div>
            </>
          ) : kindSpot && !ownPack ? (
            /* the starred things of the kind, or what a pack holds */
            <LibraryKind cat={kindSpot.cat} group={kindSpot.source === 'star' ? KIND_STARRED : kindSpot.pack} query={query} chips={false}
              onGroup={(group) => choose(kindAt(kindSpot.cat, kindSpot.source, group))}
              toolbar={<SidePageToolbar><SidePageSearch value={query} onChange={setQuery} placeholder={t('desktopNavigation.libSearchKind').replace('{name}', placeName)} /></SidePageToolbar>} />
          ) : paneSpot ? (
            /* the person's plugins and skills: managed as the Community's pane does */
            <div className="library-pane" data-library-pane={paneSpot}>
              <PluginsPane line={paneSpot} sub={toolSort} query={query} projectId={projectId} opened={opened} onOpen={setOpened} />
            </div>
          ) : empty ? (
            /* nothing kept yet: the ways to start one's library */
            <div className="library-start" data-library-start="">
              <h2>{t('desktopNavigation.libEmptyTitle')}</h2>
              <p>{t('desktopNavigation.libEmptyNote')}</p>
              <div>
                <button type="button" onClick={(event) => void importFiles(event.currentTarget)}><Upload size={22} strokeWidth={1.5} aria-hidden /><span>{t('desktopNavigation.libImport')}</span></button>
                <button type="button" onClick={() => void linkFolder()}><Link2 size={22} strokeWidth={1.5} aria-hidden /><span>{t('assetLibrary.connectFolder')}</span></button>
                <button type="button" onClick={() => openPlugins({ line: 'assets' })}><Compass size={22} strokeWidth={1.5} aria-hidden /><span>{t('desktopNavigation.libraryGet')}</span></button>
              </div>
            </div>
          ) : <>
            <SidePageToolbar>
              <SidePageSearch value={query} onChange={setQuery} placeholder={t('desktopNavigation.libSearch').replace('{name}', placeName)} />
              <span className="side-page-fill" />
              {/* 整理: what no film took, the same bytes kept twice */}
              {ownPack ? null : <SidePageMenuButton icon={<Sparkles size={15} strokeWidth={1.8} aria-hidden />} label={t('desktopNavigation.libMaintain')}
                items={[
                  { id: 'unused', label: t('desktopNavigation.libUnused'), checked: spot === 'unused', onSelect: () => choose('unused') },
                  { id: 'duplicates', label: t('desktopNavigation.libDuplicates'), checked: spot === 'duplicates', onSelect: () => choose('duplicates') },
                ]} />}
              {spot === 'duplicates' ? null : <>
                <SidePageMenuButton icon={<ListFilter size={15} strokeWidth={1.8} aria-hidden />} label={chips.length ? `${t('desktopNavigation.libFilter')} · ${chips.length}` : t('desktopNavigation.libFilter')}
                  data={{ 'data-library-filter': String(chips.length) }} items={filterItems} />
                <SidePageMenuButton icon={<ArrowUpDown size={15} strokeWidth={1.8} aria-hidden />} label={t(`media.sort_${sort}`)}
                  items={MEDIA_SORTS.map((key) => ({ id: key, label: t(`media.sort_${key}`), checked: sort === key, onSelect: () => setSort(key) }))} />
                <SidePageViewSwitch list={display === 'list'} onGrid={() => show(gridSize)} onList={() => show('list')}
                  gridLabel={`${t(`resourceCenter.view_${gridSize}`)} · ${t('desktopNavigation.zoomHint').replace('{key}', ZOOM_KEY)}`} listLabel={t('resourceCenter.view_list')} />
              </>}
            </SidePageToolbar>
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
            <div className="flex min-h-0 min-w-0 flex-1">
              {spot === 'duplicates' ? (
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
                      selectedPath={chosen.length === 1 ? chosen[0]!.path : null}
                      onSelectFile={setPicked}
                      onFolderChange={setAt}
                      onSearchChange={folder ? setQuery : undefined}
                      onImport={onImport}
                      onMove={savedActions.move}
                      onDelete={savedActions.remove}
                      onNewFolder={savedActions.newFolder}
                      onReveal={savedActions.reveal}
                      onPick={pick}
                      onBring={(paths, into, mode) => savedActions.bring(paths, into, mode)}
                      browser={{
                        explorer: { title: placeName, onUp: () => {}, canUp: at !== '' },
                        ...(folder ? {} : { flat: true }),
                        ...(view === 'recent' ? { recent: true } : {}),
                        display: { value: display, onChange: show },
                        control: { sort, filter: 'all', query: folder ? query : '' },
                        ...(goTo ? { folder: goTo } : {}),
                        transfer: savedActions.transfer,
                        commands,
                        menu: fileMenu,
                        onSelection: setSelection,
                        badge,
                      }}
                    />
                  ) : null}
                </div>
              )}
              {chosen.length ? (
                <LibraryInspector files={chosen} meta={listing.meta} starred={starred} shelf={shelf} projectId={projectId} inFilm={film.inFilm} tagFocus={tagFocus}
                  onClose={() => { setPicked(null); setSelection([]); }} onCollectionMade={madeCollection} onPackMade={(id) => choose(`cat:media:mine:${id}`)} />
              ) : null}
            </div>
          </>}
        </div>
      </div>
    </SidePageFrame>
  );
}

/**
 * The Library's own places, down its left (see the page's head comment); each with its right-click (a folder: show
 * it, reconnect it, rename it; a collection: rename it, take it away).
 */
function LibraryNav({ spot, onChoose, mediaOn, folders, shelf, naming, onNaming, onNamed, onLink, onRelink, lang }: {
  spot: string; onChoose: (spot: string) => void; mediaOn: boolean; folders: readonly { path: string; name: string; link?: { to: string; missing?: boolean } }[];
  shelf: ReturnType<typeof useLibraryShelf>; naming: Naming; onNaming: (naming: Naming) => void; onNamed: (name: string) => void;
  onLink: () => void; onRelink: (path: string) => void; lang: ReturnType<typeof useLanguage>;
}) {
  const t = useT();
  const arranged = useLibraryArrangement();
  /* the chat's Assets' kinds, in its order: those the Library keeps (a film's captions and covers are not) */
  const kinds = arrangedCategories(CATEGORIES, arranged).filter((c) => c.on && c.id !== 'captions' && c.id !== 'cover' && c.id !== 'coverPicture').map((c) => c.id);
  const [allTags, setAllTags] = React.useState(false);
  const [menu, setMenu] = React.useState<{ x: number; y: number; items: ContextMenuEntry[] } | null>(null);
  const mark = { size: 16, strokeWidth: 1.75, 'aria-hidden': true } as const;
  const item = (key: string, icon: React.ReactNode, label: string, o: { extra?: React.ReactNode; title?: string; menu?: ContextMenuEntry[]; on?: boolean } = {}) => (
    <button key={key} type="button" className="library-nav-item" aria-current={(o.on ?? spot === key) ? 'page' : undefined} data-library-spot={key} title={o.title} onClick={() => onChoose(key)}
      onContextMenu={o.menu ? (e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, items: o.menu! }); } : undefined}>
      {icon}<span>{label}</span>{o.extra}
    </button>
  );
  /* a name typed where the line will be: a new folder or collection, or one renamed */
  const field = (icon: React.ReactNode, initial = '') => (
    <label className="library-nav-item library-nav-naming">
      {icon}
      <input autoFocus defaultValue={initial} aria-label={t('desktopNavigation.libRename')} maxLength={80} onFocus={(e) => e.currentTarget.select()}
        onBlur={(e) => onNamed(e.currentTarget.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) onNamed(e.currentTarget.value);
          if (e.key === 'Escape') onNaming(null);
        }} />
    </label>
  );
  const tags = shelf?.tags ?? [];
  /* a section of three (文件, 插件和技能, 素材): its name folds it */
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
    <nav className="library-nav" aria-label={t('desktopNavigation.library')}>
      {/* 文件: the person's files as a file manager has them: where they are, how they are gathered, what to tidy */}
      {section('files', t('desktopNavigation.libFiles'), <>
        <div className="library-nav-group">
          {item('all', <LayoutGrid {...mark} />, t('desktopNavigation.libAllFiles'))}
          {item('recent', <Clock {...mark} />, t('desktopNavigation.libRecent'))}
          {item('starred', <Star {...mark} />, t('desktopNavigation.libStarred'))}
        </div>
        {/* 位置: the person's folders, and those linked from another disk or a NAS; ＋ makes or links one */}
        <h3>
          <span>{t('desktopNavigation.libPlaces')}</span>
          <button type="button" className="library-nav-add" aria-label={t('assets.newFolder')} title={t('assets.newFolder')}
            onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.left, y: r.bottom + 4, items: [
              { id: 'folder', icon: <FolderPlus size={14} />, label: t('assets.newFolder'), onSelect: () => onNaming({ what: 'folder' }) },
              { id: 'link', icon: <Link2 size={14} />, label: t('assetLibrary.connectFolder'), onSelect: onLink },
            ] }); }}><Plus size={14} strokeWidth={2} /></button>
        </h3>
        <div className="library-nav-group">
          {folders.map((f) => naming?.what === 'rename-folder' && naming.key === f.path ? <React.Fragment key={f.path}>{field(<Folder {...mark} />, f.name)}</React.Fragment>
            : item(f.path, f.link ? <HardDrive {...mark} /> : <Folder {...mark} />, f.name, {
              title: f.link?.to,
              extra: f.link?.missing ? <i className="library-nav-off" aria-label={t('desktopNavigation.libOffline')} title={t('desktopNavigation.libOffline')} /> : null,
              menu: [
                { id: 'reveal', label: t('desktopNavigation.libReveal'), onSelect: () => savedActions.reveal(f.path, Boolean(f.link)) },
                ...(f.link ? [{ id: 'relink', icon: <Link2 size={14} />, label: t('desktopNavigation.libRelink'), onSelect: () => onRelink(f.path) }] : []),
                { id: 'rename', label: t('desktopNavigation.libRename'), onSelect: () => onNaming({ what: 'rename-folder', key: f.path, name: f.name }) },
              ],
            }))}
          {naming?.what === 'folder' ? field(<FolderPlus {...mark} />) : null}
        </div>
        {tags.length ? <>
          <h3>{t('desktopNavigation.libTags')}</h3>
          <div className="library-nav-group">
            {(allTags ? tags : tags.slice(0, TAGS_SHOWN)).map((one) => item(`tag:${one.name}`, <Hash {...mark} />, one.name, { extra: <small className="library-nav-count">{one.count}</small> }))}
            {tags.length > TAGS_SHOWN ? <button type="button" className="library-nav-item library-nav-quiet" onClick={() => setAllTags(!allTags)}><span>{t(allTags ? 'desktopNavigation.libFewerTags' : 'desktopNavigation.libAllTags')}</span></button> : null}
          </div>
        </> : null}
      </>)}
      {/* 插件和技能: what the person has of them, by sort (as the Community names them) */}
      {section('tools', t('desktopNavigation.libTools'), (
        <div className="library-nav-group">
          {item('tools:editors', <Blocks {...mark} />, t('desktopNavigation.libEditors'))}
          {item('tools:connectors', <Plug {...mark} />, t('desktopNavigation.libConnectors'))}
          {item('tools:skills', <BookOpenText {...mark} />, t('desktopNavigation.libSkills'))}
        </div>
      ))}
      {/* 素材: the same kinds as the chat's Assets, in the person's order there; then the packs saved */}
      {section('assets', t('desktopNavigation.libAssets'), (
        <div className="library-nav-group">
          {/* each kind with the mark the chat's Assets gives it */}
          {kinds.map((id) => item(`cat:${id}`, <span className="library-nav-mark"><CategoryIcon id={id} on={false} size={16} /></span>, t(`assetDrawer.cat_${id}`),
            { on: spot === `cat:${id}` || spot.startsWith(`cat:${id}:`) || (id === 'media' && mediaOn) }))}
        </div>
      ))}
      {shelf ? <p className="library-nav-total">{t('desktopNavigation.libTotal').replace('{n}', shelf.total.files.toLocaleString(lang)).replace('{size}', sizeOf(shelf.total.bytes))}</p> : null}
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
