/**
 * The Library, the desktop sidebar's page (lib/side-page): the one home of everything the person keeps for all their
 * films, wherever it is (Saved on this computer, folders linked from another disk or a NAS), looked after here as an
 * asset manager is used. Not the chat's Assets (what this film is made with, at hand beside the chat): this is where
 * the material is gathered, put in order, found, understood and handed to a film (internal/library-design.md).
 *
 * Its bar is every sidebar page's (Back and Forward, where one is). Down its left its own places: All, Recently
 * added, Starred; each kind (videos, pictures, sounds, pages) across every folder; the person's folders and those
 * linked, with the way to make or link one; the Community's packs got. Then the place's head (its name, what it is,
 * Get assets and Import), the projects' toolbar (the search, the kind shown, the order, tiles or a list, ⌘ + the wheel
 * for the tiles' size), the files (the media pane, components/MediaPool), and at the right the one picked: large, its
 * facts, the projects it is used in, and the ways to hand it to this film (add it, point at it in the chat).
 */
import * as React from 'react';
import {
  ArrowUpDown, AudioLines, ChevronRight, Clock, FileQuestion, Film, Folder, FolderOpen, FolderPlus, HardDrive, Image as ImageIcon,
  LayoutGrid, Link2, ListFilter, Package, Plus, Shapes, Sparkles, Star, Upload, X,
} from 'lucide-react';
import { api } from '@/api';
import { useLanguage, useT } from '@/i18n';
import { assetLibrary, type AssetUse } from '@/lib/asset-library';
import { studioHost } from '@/lib/host';
import { nameOf as packName, useLibraryAdded, useLibraryIndex } from '@/lib/library';
import { relOf, useLibraryPlaces } from '@/lib/library-places';
import { openProject } from '@/lib/navigate';
import { openPlugins } from '@/lib/plugins-window';
import { readResourceView, RESOURCE_VIEW_KEY, type ResourceView } from '@/lib/resource-center';
import { importIntoSaved, pickFromComputer, SAVED, savedActions, savedSources, starSaved, useSavedListing, useStarredSaved } from '@/lib/saved';
import { sideHistory } from '@/lib/side-history';
import { fileRef } from '@/lib/studio-refs';
import { safeName, type WorkspaceResource } from '@/lib/workspace-resources';
import { MEDIA_FILTERS, MEDIA_SORTS, MediaPool, type ImportProgress, type MediaFilter, type MediaPoolCommands, type MediaSort } from './MediaPool';
import {
  nextTileSize, SidePageBar, SidePageFrame, SidePageHead, SidePageMenuButton, SidePageSearch, SidePageSteps, SidePageToolbar, SidePageViewSwitch,
  useWheelZoom, ZOOM_KEY, type TileSize,
} from './SidePage';

const PLACE_KEY = 'openfilm.library-page.spot';
const TOOLS_KEY = 'openfilm.library-page.tools';
/** The kinds shown across every folder, each a place of the page's own. */
const KIND_PLACES = ['video', 'image', 'audio', 'page'] as const;
type KindPlace = (typeof KIND_PLACES)[number];
const KIND_ICON = { video: Film, image: ImageIcon, audio: AudioLines, page: Sparkles };

async function pick(title: string, folder: boolean): Promise<string[] | 'no-dialog'> {
  if (folder && studioHost?.folders?.pick) { const path = await studioHost.folders.pick({ title }); return path ? [path] : []; }
  const res = await fetch(folder ? '/api/pick-folder' : '/api/pick-files', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title }) });
  if (res.status === 501) return 'no-dialog';
  if (!res.ok) return [];
  const answer = await res.json().catch(() => ({})) as { path?: unknown; paths?: unknown };
  return folder ? (typeof answer.path === 'string' ? [answer.path] : []) : Array.isArray(answer.paths) ? answer.paths.map(String) : [];
}

const sizeOf = (bytes: number) => bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`;
const lengthOf = (ms: number) => {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export function LibraryPage({ projectId }: { projectId: string | null }) {
  const t = useT();
  const lang = useLanguage();
  const { ready, folders } = useLibraryPlaces();
  /* the place shown: `all`, `recent`, `starred`, `kind:<kind>`, or one of the person's folders (its `saved/` path);
     opened by Back or Forward (lib/side-history), the one it was on then */
  const [opening] = React.useState(() => sideHistory.pending('library'));
  const [spot, setSpot] = React.useState<string>(() => { if (opening?.place) return opening.place; try { return localStorage.getItem(PLACE_KEY) ?? 'all'; } catch { return 'all'; } });
  const folder = spot.startsWith(`${SAVED}/`) ? folders.find((f) => f.path === spot) ?? null : null;
  const kindPlace = spot.startsWith('kind:') ? spot.slice(5) as KindPlace : null;
  /* a folder of the person's that is gone (renamed, taken away): back to All */
  React.useEffect(() => { if (ready && spot.startsWith(`${SAVED}/`) && !folder) setSpot('all'); }, [ready, spot, folder]);
  const [at, setAt] = React.useState('');
  const [query, setQuery] = React.useState('');
  const [display, setDisplay] = React.useState<ResourceView>(readResourceView);
  const [picked, setPicked] = React.useState<WorkspaceResource | null>(null);
  const commands = React.useRef<MediaPoolCommands | null>(null);
  /* the toolbar's choices, kept on this computer: the kind shown, the order (the same tools as the projects') */
  const [tools, setTools] = React.useState<{ filter: MediaFilter; sort: MediaSort }>(() => {
    try {
      const kept = JSON.parse(localStorage.getItem(TOOLS_KEY) ?? 'null') as { filter?: MediaFilter; sort?: MediaSort } | null;
      return { filter: kept?.filter && MEDIA_FILTERS.includes(kept.filter) ? kept.filter : 'all', sort: kept?.sort && MEDIA_SORTS.includes(kept.sort) ? kept.sort : 'time' };
    } catch { return { filter: 'all', sort: 'time' }; }
  });
  const pickTools = (next: Partial<typeof tools>) => setTools((was) => {
    const now = { ...was, ...next };
    try { localStorage.setItem(TOOLS_KEY, JSON.stringify(now)); } catch { /* private window */ }
    return now;
  });
  const [gridSize, setGridSize] = React.useState<TileSize>(display === 'list' ? 'medium' : display);
  React.useEffect(() => { if (display !== 'list') setGridSize(display); }, [display]);
  const files = React.useRef<HTMLDivElement>(null);
  /* a folder of the way pressed: the pane goes there (`seq`: each press is one, the same folder again included) */
  const [goTo, setGoTo] = React.useState<{ path: string; seq: number } | undefined>(() => (opening?.at ? { path: opening.at, seq: 1 } : undefined));
  const go = (path: string) => setGoTo((old) => ({ path, seq: (old?.seq ?? 0) + 1 }));
  /* every file under the place for All and the kinds; the last ones added; the starred; a folder as it is */
  const listingView = spot === 'recent' ? 'recent' : spot === 'starred' ? 'starred' : folder ? '' : 'all';
  const listing = useSavedListing(ready, true, { base: folder ? relOf(folder.path) : '', at: folder ? at : '', view: listingView, query });
  const onImport = React.useCallback((list: File[], into: string, onProgress: ImportProgress) => importIntoSaved(list, into, onProgress, t('assets.uploadFailed')), [t]);
  const choose = (next: string) => {
    setSpot(next); setAt(''); setQuery(''); setPicked(null); setGoTo(undefined);
    try { localStorage.setItem(PLACE_KEY, next); } catch { /* private window */ }
  };
  const show = (view: ResourceView) => { setDisplay(view); try { localStorage.setItem(RESOURCE_VIEW_KEY, view); } catch { /* private window */ } };
  /* ⌘ (Ctrl) + the wheel, or a pinch, over the files: their tiles a size bigger or smaller */
  useWheelZoom(files, (bigger) => { if (display !== 'list') show(nextTileSize(display, bigger)); }, ready);
  /* the file picked is shown while it is still there (deleted or moved: the panel closes) */
  const inHand = picked && listing.ready && listing.files.some((file) => file.path === picked.path) ? picked : null;
  const crumbs = folder && at ? at.split('/') : [];
  /* where it is, for the sidebar pages' one history; taken back to a place by it */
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
  const [naming, setNaming] = React.useState(false);
  const makeFolder = async (raw: string) => {
    setNaming(false);
    const name = safeName(raw);
    if (!name) return;
    if (await savedActions.newFolder(`${SAVED}/${name}`) === 'ok') choose(`${SAVED}/${name}`);
  };

  /* the place's name, said in the bar's way and as the head's title */
  const placeName = folder ? folder.name : kindPlace ? t(`media.filter_${kindPlace}`)
    : spot === 'recent' ? t('desktopNavigation.libRecent') : spot === 'starred' ? t('desktopNavigation.libStarred') : t('desktopNavigation.libAll');
  const note = folder ? (folder.link ? t('desktopNavigation.libLinkedNote').replace('{where}', folder.link.to) : undefined)
    : spot === 'recent' ? t('desktopNavigation.libRecentNote') : spot === 'starred' ? t('desktopNavigation.libStarredNote') : kindPlace ? undefined : t('desktopNavigation.libraryNote');
  const way = <>
    <button type="button" onClick={() => choose('all')}>{t('desktopNavigation.library')}</button>
    <ChevronRight size={12} aria-hidden />
    {crumbs.length ? <button type="button" onClick={() => go('')}>{placeName}</button> : <span aria-current="page">{placeName}</span>}
    {crumbs.map((name, index) => {
      const path = crumbs.slice(0, index + 1).join('/');
      return <React.Fragment key={path}>
        <ChevronRight size={12} aria-hidden />
        {index === crumbs.length - 1 ? <span aria-current="page">{name}</span> : <button type="button" onClick={() => go(path)}>{name}</button>}
      </React.Fragment>;
    })}
  </>;
  const empty = ready && listing.ready && !listing.files.length && !listing.dirs.length && spot === 'all' && !query.trim();

  return (
    <SidePageFrame kind="library" data={{ 'data-library-page': '' }}>
      <SidePageBar><SidePageSteps /><nav className="side-page-way" aria-label={t('projectBrowser.path')}>{way}</nav></SidePageBar>
      <div className="library-body">
        <LibraryNav spot={spot} onChoose={choose} folders={folders} naming={naming} onNaming={setNaming} onMakeFolder={(name) => void makeFolder(name)} onLink={() => void linkFolder()} lang={lang} />
        <div className="library-main">
          <SidePageHead title={<span>{crumbs.at(-1) ?? placeName}</span>} note={note}
            actions={<>
              <button type="button" className="side-page-quiet" data-library-community onClick={() => openPlugins({ line: 'assets' })}>
                <Shapes size={15} strokeWidth={1.8} aria-hidden />{t('desktopNavigation.libraryGet')}
              </button>
              <button type="button" className="side-page-primary" data-library-import onClick={(event) => void importFiles(event.currentTarget)}>
                <Upload size={15} strokeWidth={2} aria-hidden />{t('desktopNavigation.libImport')}
              </button>
            </>} />
          {empty ? (
            /* nothing kept yet: the ways to start one's library */
            <div className="library-start" data-library-start="">
              <h2>{t('desktopNavigation.libEmptyTitle')}</h2>
              <p>{t('desktopNavigation.libEmptyNote')}</p>
              <div>
                <button type="button" onClick={(event) => void importFiles(event.currentTarget)}><Upload size={22} strokeWidth={1.5} aria-hidden /><span>{t('desktopNavigation.libImport')}</span></button>
                <button type="button" onClick={() => void linkFolder()}><Link2 size={22} strokeWidth={1.5} aria-hidden /><span>{t('assetLibrary.connectFolder')}</span></button>
                <button type="button" onClick={() => openPlugins({ line: 'assets' })}><Shapes size={22} strokeWidth={1.5} aria-hidden /><span>{t('desktopNavigation.libraryGet')}</span></button>
              </div>
            </div>
          ) : <>
            {/* the search at the left; the kind shown, the order, tiles or a list at the right: the projects' tools */}
            <SidePageToolbar>
              <SidePageSearch value={query} onChange={setQuery} placeholder={t('resourceCenter.searchIn').replace('{name}', placeName)} />
              <span className="side-page-fill" />
              {kindPlace ? null : (
                <SidePageMenuButton icon={<ListFilter size={15} strokeWidth={1.8} aria-hidden />} label={t(`media.filter_${tools.filter}`)} data={{ 'data-library-kind': tools.filter }}
                  items={MEDIA_FILTERS.map((filter) => ({ id: filter, label: t(`media.filter_${filter}`), checked: tools.filter === filter, onSelect: () => pickTools({ filter }) }))} />
              )}
              <SidePageMenuButton icon={<ArrowUpDown size={15} strokeWidth={1.8} aria-hidden />} label={t(`media.sort_${tools.sort}`)}
                items={MEDIA_SORTS.map((sort) => ({ id: sort, label: t(`media.sort_${sort}`), checked: tools.sort === sort, onSelect: () => pickTools({ sort }) }))} />
              <SidePageViewSwitch list={display === 'list'} onGrid={() => show(gridSize)} onList={() => show('list')}
                gridLabel={`${t(`resourceCenter.view_${gridSize}`)} · ${t('desktopNavigation.zoomHint').replace('{key}', ZOOM_KEY)}`} listLabel={t('resourceCenter.view_list')} />
            </SidePageToolbar>
            <div className="flex min-h-0 min-w-0 flex-1">
              <div ref={files} className="library-files flex min-h-0 min-w-0 flex-1 flex-col text-[12px]">
                {ready ? (
                  <MediaPool
                    key={folder?.path ?? `library:${spot}`}
                    projectId={folder?.path ?? `library:${spot}`}
                    rootName={placeName}
                    scope="saved"
                    listing={listing.ready ? listing : null}
                    sources={savedSources}
                    selectedPath={inHand?.path ?? null}
                    onSelectFile={setPicked}
                    onFolderChange={setAt}
                    onSearchChange={setQuery}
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
                      ...(spot === 'recent' ? { recent: true } : {}),
                      display: { value: display, onChange: show },
                      control: { sort: tools.sort, filter: kindPlace ?? tools.filter, query },
                      ...(goTo ? { folder: goTo } : {}),
                      transfer: savedActions.transfer,
                      commands,
                    }}
                  />
                ) : null}
              </div>
              {inHand ? <Details file={inHand} projectId={projectId} onClose={() => setPicked(null)} /> : null}
            </div>
          </>}
        </div>
      </div>
    </SidePageFrame>
  );
}

/**
 * The Library's own places, down its left: All, Recently added, Starred; the kinds across every folder; the person's
 * folders and those linked (a disk's mark; a dot when it cannot be reached), with the ways to make or link one; the
 * Community's packs got (each opened on its page there).
 */
function LibraryNav({ spot, onChoose, folders, naming, onNaming, onMakeFolder, onLink, lang }: {
  spot: string; onChoose: (spot: string) => void; folders: readonly { path: string; name: string; link?: { to: string; missing?: boolean } }[];
  naming: boolean; onNaming: (on: boolean) => void; onMakeFolder: (name: string) => void; onLink: () => void; lang: ReturnType<typeof useLanguage>;
}) {
  const t = useT();
  const added = useLibraryAdded();
  const index = useLibraryIndex();
  const packs = (index?.packs ?? []).filter((p) => !p.official && !p.lone && added.includes(p.id));
  const item = (key: string, icon: React.ReactNode, label: string, extra?: React.ReactNode, title?: string) => (
    <button key={key} type="button" className="library-nav-item" aria-current={spot === key ? 'page' : undefined} data-library-spot={key} title={title} onClick={() => onChoose(key)}>
      {icon}<span>{label}</span>{extra}
    </button>
  );
  const mark = { size: 16, strokeWidth: 1.7, 'aria-hidden': true } as const;
  return (
    <nav className="library-nav" aria-label={t('desktopNavigation.library')}>
      <div className="library-nav-group">
        {item('all', <LayoutGrid {...mark} />, t('desktopNavigation.libAll'))}
        {item('recent', <Clock {...mark} />, t('desktopNavigation.libRecent'))}
        {item('starred', <Star {...mark} />, t('desktopNavigation.libStarred'))}
      </div>
      <h3>{t('desktopNavigation.libKinds')}</h3>
      <div className="library-nav-group">
        {KIND_PLACES.map((kind) => { const Icon = KIND_ICON[kind]; return item(`kind:${kind}`, <Icon {...mark} />, t(`media.filter_${kind}`)); })}
      </div>
      <h3>
        <span>{t('desktopNavigation.libFolders')}</span>
        <button type="button" className="library-nav-add" aria-label={t('assets.newFolder')} title={t('assets.newFolder')} onClick={() => onNaming(true)}><Plus size={14} strokeWidth={2} /></button>
      </h3>
      <div className="library-nav-group">
        {folders.map((f) => item(f.path, f.link ? <HardDrive {...mark} /> : <Folder {...mark} />, f.name,
          f.link?.missing ? <i className="library-nav-off" aria-label={t('desktopNavigation.libOffline')} title={t('desktopNavigation.libOffline')} /> : null, f.link?.to))}
        {naming ? (
          <label className="library-nav-item library-nav-naming">
            <FolderPlus {...mark} />
            <input autoFocus aria-label={t('assets.newFolder')} placeholder={t('assets.newFolder')} maxLength={120}
              onBlur={(e) => onMakeFolder(e.currentTarget.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) onMakeFolder(e.currentTarget.value);
                if (e.key === 'Escape') onNaming(false);
              }} />
          </label>
        ) : null}
        <button type="button" className="library-nav-item library-nav-quiet" onClick={onLink}><Link2 {...mark} /><span>{t('assetLibrary.connectFolder')}</span></button>
      </div>
      {packs.length ? <>
        <h3>{t('desktopNavigation.libCommunity')}</h3>
        <div className="library-nav-group">
          {packs.map((p) => (
            <button key={p.id} type="button" className="library-nav-item" onClick={() => openPlugins({ line: 'assets', page: `pack:${p.id}` })}>
              <Package {...mark} /><span>{packName(p.name, lang)}</span>
            </button>
          ))}
        </div>
      </> : null}
    </nav>
  );
}

/**
 * The file picked, at the page's right: itself large (a picture, a video or a sound to play), its name and its star,
 * its facts, the projects it is used in (each opened from here), and the ways to hand it to this film: added to it,
 * pointed at in its chat (brought into the project first, as the chat's Assets do), shown in the file manager.
 */
function Details({ file, projectId, onClose }: { file: WorkspaceResource; projectId: string | null; onClose: () => void }) {
  const t = useT();
  const language = useLanguage();
  const starred = useStarredSaved();
  const src = savedSources.file(file);
  const poster = savedSources.poster?.(file) ?? savedSources.pagePoster?.(file);
  const word = file.kind === 'mg' ? 'page' : file.kind;
  const [uses, setUses] = React.useState<AssetUse[] | null>(null);
  const [said, setSaid] = React.useState<string | null>(null);
  React.useEffect(() => {
    let live = true;
    setUses(null); setSaid(null);
    void assetLibrary.usage(file.path).then((list) => { if (live) setUses(list); }, () => { if (live) setUses([]); });
    return () => { live = false; };
  }, [file.path]);
  const facts: [string, string][] = [
    [t('desktopNavigation.libKind'), `${t(`media.filter_${word}`)}${file.name.includes('.') ? ` · ${file.name.split('.').pop()!.toUpperCase()}` : ''}`],
    ...(file.w && file.h ? [[t('desktopNavigation.libDimensions'), `${file.w} × ${file.h}`] as [string, string]] : []),
    ...(file.durationMs ? [[t('desktopNavigation.libDuration'), lengthOf(file.durationMs)] as [string, string]] : []),
    [t('desktopNavigation.libSize'), sizeOf(file.size)],
    [t('desktopNavigation.libModified'), new Date(file.mtimeMs).toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' })],
    [t('desktopNavigation.libWhere'), file.dir || '/'],
  ];
  const isStarred = starred.has(file.path);
  /* into this film: a file of its own, then (pointed at) in its chat */
  const take = async () => {
    if (!projectId) return null;
    const taken = await api.takeSaved(projectId, file.path);
    return 'path' in taken ? taken.path : null;
  };
  const addHere = async () => {
    try { const path = await take(); setSaid(path ? t('desktopNavigation.libAdded').replace('{path}', path) : null); }
    catch (e) { setSaid(e instanceof Error ? e.message : String(e)); }
  };
  const referHere = async () => {
    try {
      const path = await take();
      if (!path) return;
      const { bundle: _bundle, ...rest } = file;
      studioHost?.refer?.(fileRef({ ...rest, path }, file.kind === 'image' ? src : poster));
      setSaid(t('desktopNavigation.libReferred'));
    } catch (e) { setSaid(e instanceof Error ? e.message : String(e)); }
  };
  return (
    <aside data-library-details aria-label={t('desktopNavigation.libDetails')} className="library-details">
      <div className="library-details-head">
        <h2>{t('desktopNavigation.libDetails')}</h2>
        <button type="button" className="side-page-icon" aria-label={t('switcher.close')} onClick={onClose}><X size={16} aria-hidden /></button>
      </div>
      <div className="library-details-picture">
        {file.kind === 'video' ? <video key={src} src={src} poster={poster} controls className="h-full w-full object-contain" />
          : file.kind === 'image' ? <img key={src} src={src} alt="" className="h-full w-full object-contain" />
          : file.kind === 'audio' ? <div className="flex w-full flex-col items-center gap-4 px-4 text-[var(--text-muted)]"><AudioLines size={34} strokeWidth={1.4} aria-hidden /><audio key={src} src={src} controls className="w-full" /></div>
          : poster ? <img key={poster} src={poster} alt="" className="h-full w-full object-contain" />
          : <FileQuestion size={34} strokeWidth={1.4} className="text-[var(--text-faint)]" aria-hidden />}
      </div>
      <div className="library-details-name">
        <h3>{file.name}</h3>
        <button type="button" className="side-page-icon" aria-pressed={isStarred} data-on={isStarred || undefined}
          aria-label={t(isStarred ? 'desktopNavigation.libUnstar' : 'desktopNavigation.libStar')} title={t(isStarred ? 'desktopNavigation.libUnstar' : 'desktopNavigation.libStar')}
          onClick={() => void starSaved(file.path, !isStarred)}>
          <Star size={17} strokeWidth={1.8} fill={isStarred ? 'currentColor' : 'none'} />
        </button>
      </div>
      {projectId ? (
        <div className="library-details-actions">
          <button type="button" className="side-page-primary" onClick={() => void addHere()}><Plus size={15} strokeWidth={2.2} aria-hidden />{t('desktopNavigation.libAddHere')}</button>
          {studioHost?.refer ? <button type="button" className="side-page-quiet" onClick={() => void referHere()}>{t('desktopNavigation.libRefer')}</button> : null}
        </div>
      ) : null}
      {said ? <p role="status" className="library-details-said">{said}</p> : null}
      <dl className="library-details-facts">
        {facts.map(([name, value]) => <React.Fragment key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </React.Fragment>)}
      </dl>
      <section className="library-details-uses" aria-label={t('desktopNavigation.libUsedIn')}>
        <h4>{t('desktopNavigation.libUsedIn')}</h4>
        {uses === null ? <p>…</p> : uses.length ? (
          <ul>
            {uses.map((use) => (
              <li key={use.id}>
                <button type="button" onClick={() => openProject(use.id)}>
                  <span>{use.name}</span>
                  <small>{use.uses ? t(use.uses === 1 ? 'desktopNavigation.libUseOne' : 'desktopNavigation.libUses').replace('{n}', String(use.uses)) : t('desktopNavigation.libUseKept')}</small>
                </button>
              </li>
            ))}
          </ul>
        ) : <p>{t('desktopNavigation.libUsedNone')}</p>}
      </section>
      <button type="button" onClick={() => savedActions.reveal(file.path)} className="side-page-quiet library-details-reveal">
        <FolderOpen size={15} strokeWidth={1.7} aria-hidden />{t('exportTray.reveal')}
      </button>
    </aside>
  );
}
