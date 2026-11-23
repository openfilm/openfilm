/**
 * The library as the desktop sidebar's page (lib/side-page): every folder the person keeps things in for all their
 * films, looked after here as a file manager is used. Laid out as the projects' page (components/SidePage): its head
 * says where one is as its title (the library, the library folder when there are more than one, with the others to
 * switch to off its chevron, then the folders opened, each a way back), what it is, and at its right the Community's
 * things to get and Import; under it the media pane's own bar is the toolbar (the search, a new folder, which kinds,
 * the order, the size of the tiles, More); then the files, and at the right the one picked, large, with its facts.
 *
 * The chat's assets button is the same library at hand while making a film (dragged onto it, tried in the viewer); this
 * page is where it is kept in order. OpenFilm's own things and the Community's are on the Community's page.
 */
import * as React from 'react';
import { ArrowUpDown, AudioLines, ChevronDown, ChevronRight, FileQuestion, FolderOpen, ListFilter, Shapes, Upload, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { studioHost } from '@/lib/host';
import { relOf, useLibraryPlaces } from '@/lib/library-places';
import { openPlugins } from '@/lib/plugins-window';
import { readResourceView, RESOURCE_VIEW_KEY, type ResourceView } from '@/lib/resource-center';
import { importIntoSaved, savedActions, savedSources, useSavedListing } from '@/lib/saved';
import type { WorkspaceResource } from '@/lib/workspace-resources';
import { MEDIA_FILTERS, MEDIA_SORTS, MediaPool, type ImportProgress, type MediaFilter, type MediaPoolCommands, type MediaSort } from './MediaPool';
import { ContextMenu } from './ContextMenu';
import { nextTileSize, SidePageBar, SidePageFrame, SidePageHead, SidePageMenuButton, SidePageSearch, SidePageSteps, SidePageToolbar, SidePageViewSwitch, useWheelZoom, ZOOM_KEY, type TileSize } from './SidePage';
import { sideHistory } from '@/lib/side-history';

const PLACE_KEY = 'openfilm.library-page.place';
const TOOLS_KEY = 'openfilm.library-page.tools';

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

export function LibraryPage() {
  const t = useT();
  const { ready, folders } = useLibraryPlaces();
  /* opened by Back or Forward (lib/side-history): the folder it was on then */
  const [opening] = React.useState(() => sideHistory.pending('library'));
  const [place, setPlace] = React.useState<string | null>(() => { if (opening?.place) return opening.place; try { return localStorage.getItem(PLACE_KEY); } catch { return null; } });
  const current = folders.find(folder => folder.path === place) ?? folders[0] ?? null;
  const [at, setAt] = React.useState('');
  const [query, setQuery] = React.useState('');
  const [display, setDisplay] = React.useState<ResourceView>(readResourceView);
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
  const [picked, setPicked] = React.useState<WorkspaceResource | null>(null);
  const commands = React.useRef<MediaPoolCommands | null>(null);
  const listing = useSavedListing(Boolean(current), true, { base: current ? relOf(current.path) : '', at, query });
  /* a folder of the way pressed: the pane goes there (`seq`: each press is one, the same folder again included) */
  const [goTo, setGoTo] = React.useState<{ path: string; seq: number } | undefined>(() => (opening?.at ? { path: opening.at, seq: 1 } : undefined));
  const onImport = React.useCallback((files: File[], into: string, onProgress: ImportProgress) => importIntoSaved(files, into, onProgress, t('assets.uploadFailed')), [t]);
  const choose = (path: string) => {
    setPlace(path); setAt(''); setQuery(''); setPicked(null); setGoTo(undefined);
    try { localStorage.setItem(PLACE_KEY, path); } catch { /* private window */ }
  };
  const show = (view: ResourceView) => { setDisplay(view); try { localStorage.setItem(RESOURCE_VIEW_KEY, view); } catch { /* private window */ } };
  /* ⌘ (Ctrl) + the wheel, or a pinch, over the files: their tiles a size bigger or smaller */
  useWheelZoom(files, (bigger) => { if (display !== 'list') show(nextTileSize(display, bigger)); }, Boolean(current));
  /* the file picked is shown while it is still there (deleted or moved: the panel closes) */
  const inHand = picked && listing.ready && listing.files.some(file => file.path === picked.path) ? picked : null;
  const go = (path: string) => setGoTo(old => ({ path, seq: (old?.seq ?? 0) + 1 }));
  /* the library's folders (this computer's, a NAS's), when there is more than one: off the chevron after its name */
  const [placesMenu, setPlacesMenu] = React.useState<{ x: number; y: number } | null>(null);
  const placesButton = React.useRef<HTMLButtonElement>(null);
  const crumbs = at ? at.split('/') : [];
  /* where one is, in the bar: the library, its folder (the others off its chevron, when there are more), the folders
     opened; each a way back */
  const way = <>
    {crumbs.length || folders.length > 1 ? <button type="button" onClick={() => go('')}>{t('desktopNavigation.library')}</button> : <span aria-current="page">{t('desktopNavigation.library')}</span>}
    {current && folders.length > 1 ? <>
      <ChevronRight size={12} aria-hidden />
      <button ref={placesButton} type="button" className="side-page-way-menu" aria-haspopup="menu" aria-expanded={Boolean(placesMenu)} aria-current={crumbs.length ? undefined : 'page'} data-library-places=""
        onClick={event => { if (crumbs.length) { go(''); return; } const box = event.currentTarget.getBoundingClientRect(); setPlacesMenu(placesMenu ? null : { x: box.left, y: box.bottom + 6 }); }}>
        {current.name}{crumbs.length ? null : <ChevronDown size={12} strokeWidth={2} aria-hidden />}
      </button>
    </> : null}
    {crumbs.map((name, index) => {
      const path = crumbs.slice(0, index + 1).join('/');
      return <React.Fragment key={path}>
        <ChevronRight size={12} aria-hidden />
        {index === crumbs.length - 1 ? <span aria-current="page">{name}</span> : <button type="button" onClick={() => go(path)}>{name}</button>}
      </React.Fragment>;
    })}
  </>;
  /* the head's title: the place one is in */
  const title = <span>{crumbs.at(-1) ?? (folders.length > 1 && current ? current.name : t('desktopNavigation.library'))}</span>;
  /* where it is, for the sidebar pages' one history; taken back to a folder by it */
  React.useEffect(() => { sideHistory.here({ page: 'library', place: current?.path ?? null, at }); }, [current?.path, at]);
  const chooseRef = React.useRef<(path: string) => void>(() => {});
  chooseRef.current = (path: string) => { if (path !== current?.path) choose(path); };
  React.useEffect(() => sideHistory.register('library', (spot) => {
    if (spot.page !== 'library') return;
    if (spot.place) chooseRef.current(spot.place);
    go(spot.at);
  }), []);
  /* at the head's right: the Community's things to get, and Import (its ways as a menu under it) */
  const actions = current ? <>
    <button type="button" className="side-page-quiet" data-library-community onClick={() => openPlugins({ line: 'assets' })}>
      <Shapes size={15} strokeWidth={1.8} aria-hidden />{t('desktopNavigation.libraryGet')}
    </button>
    <button type="button" className="side-page-primary" data-library-import onClick={event => commands.current?.import(event.currentTarget)}>
      <Upload size={15} strokeWidth={2} aria-hidden />{t('desktopNavigation.libImport')}
    </button>
  </> : null;

  return (
    <SidePageFrame kind="library" data={{ 'data-library-page': '' }}>
      <SidePageBar><SidePageSteps /><nav className="side-page-way" aria-label={t('projectBrowser.path')}>{way}</nav></SidePageBar>
      <SidePageHead title={title} note={crumbs.length ? undefined : t('desktopNavigation.libraryNote')} actions={actions} />
      {placesMenu ? <ContextMenu x={placesMenu.x} y={placesMenu.y} trigger={placesButton} onClose={() => setPlacesMenu(null)}
        items={folders.map(folder => ({ id: folder.path, label: folder.name, checked: folder.path === current?.path, onSelect: () => choose(folder.path) }))} /> : null}
      {current ? <>
        {/* the search at the left; the kind shown, the order, tiles or a list at the right: the projects' tools */}
        <SidePageToolbar>
          <SidePageSearch value={query} onChange={setQuery} placeholder={t('resourceCenter.searchIn').replace('{name}', current.name)} />
          <span className="side-page-fill" />
          <SidePageMenuButton icon={<ListFilter size={15} strokeWidth={1.8} aria-hidden />} label={t(`media.filter_${tools.filter}`)} data={{ 'data-library-kind': tools.filter }}
            items={MEDIA_FILTERS.map((filter) => ({ id: filter, label: t(`media.filter_${filter}`), checked: tools.filter === filter, onSelect: () => pickTools({ filter }) }))} />
          <SidePageMenuButton icon={<ArrowUpDown size={15} strokeWidth={1.8} aria-hidden />} label={t(`media.sort_${tools.sort}`)}
            items={MEDIA_SORTS.map((sort) => ({ id: sort, label: t(`media.sort_${sort}`), checked: tools.sort === sort, onSelect: () => pickTools({ sort }) }))} />
          <SidePageViewSwitch list={display === 'list'} onGrid={() => show(gridSize)} onList={() => show('list')}
            gridLabel={`${t(`resourceCenter.view_${gridSize}`)} · ${t('desktopNavigation.zoomHint').replace('{key}', ZOOM_KEY)}`} listLabel={t('resourceCenter.view_list')} />
        </SidePageToolbar>
        <div className="flex min-h-0 min-w-0 flex-1">
          <div ref={files} className="library-files flex min-h-0 min-w-0 flex-1 flex-col text-[12px]">
            <MediaPool
              key={current.path}
              projectId={current.path}
              rootName={current.name}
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
                explorer: { title: current.name, onUp: () => {}, canUp: at !== '' },
                ...(goTo ? { folder: goTo } : {}),
                display: { value: display, onChange: show },
                control: { sort: tools.sort, filter: tools.filter, query },
                transfer: savedActions.transfer,
                commands,
              }}
            />
          </div>
          {inHand ? <Details file={inHand} onClose={() => setPicked(null)} /> : null}
        </div>
      </> : (
        <p role="status" className="px-[var(--page-x)] py-10 text-[13px] text-[var(--text-muted)]">{ready ? t('desktopNavigation.libraryEmpty') : ''}</p>
      )}
    </SidePageFrame>
  );
}

/** The file picked, at the page's right: itself large (a picture, a video or a sound to play), its name, its facts. */
function Details({ file, onClose }: { file: WorkspaceResource; onClose: () => void }) {
  const t = useT();
  const language = useLanguage();
  const src = savedSources.file(file);
  const poster = savedSources.poster?.(file) ?? savedSources.pagePoster?.(file);
  const word = file.kind === 'mg' ? 'page' : file.kind;
  const facts: [string, string][] = [
    [t('desktopNavigation.libKind'), `${t(`media.filter_${word}`)}${file.name.includes('.') ? ` · ${file.name.split('.').pop()!.toUpperCase()}` : ''}`],
    ...(file.w && file.h ? [[t('desktopNavigation.libDimensions'), `${file.w} × ${file.h}`] as [string, string]] : []),
    ...(file.durationMs ? [[t('desktopNavigation.libDuration'), lengthOf(file.durationMs)] as [string, string]] : []),
    [t('desktopNavigation.libSize'), sizeOf(file.size)],
    [t('desktopNavigation.libModified'), new Date(file.mtimeMs).toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' })],
    [t('desktopNavigation.libWhere'), file.dir || '/'],
  ];
  return (
    <aside data-library-details aria-label={t('desktopNavigation.libDetails')} className="library-details">
      {/* its head on the toolbar's line: its name, and the way to close it */}
      <div className="library-details-head">
        <h2>{t('desktopNavigation.libDetails')}</h2>
        <button type="button" className="side-page-icon" aria-label={t('switcher.close')} onClick={onClose}><X size={16} aria-hidden /></button>
      </div>
      <div className="mt-2 grid aspect-[4/3] w-full shrink-0 place-items-center overflow-hidden rounded-[10px] bg-[color-mix(in_srgb,var(--text)_5%,transparent)] shadow-[inset_0_0_0_1px_var(--frame-line)]">
        {file.kind === 'video' ? <video key={src} src={src} poster={poster} controls className="h-full w-full object-contain" />
          : file.kind === 'image' ? <img key={src} src={src} alt="" className="h-full w-full object-contain" />
          : file.kind === 'audio' ? <div className="flex w-full flex-col items-center gap-4 px-4 text-[var(--text-muted)]"><AudioLines size={34} strokeWidth={1.4} aria-hidden /><audio key={src} src={src} controls className="w-full" /></div>
          : poster ? <img key={poster} src={poster} alt="" className="h-full w-full object-contain" />
          : <FileQuestion size={34} strokeWidth={1.4} className="text-[var(--text-faint)]" aria-hidden />}
      </div>
      <h3 className="mt-4 break-words text-[14px] font-semibold leading-[20px]">{file.name}</h3>
      <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-2 border-t border-[var(--frame-line)] pt-3 text-[12px] leading-[18px]">
        {facts.map(([name, value]) => <React.Fragment key={name}>
          <dt className="text-[var(--text-muted)]">{name}</dt>
          <dd className="break-words text-right text-[var(--text)]">{value}</dd>
        </React.Fragment>)}
      </dl>
      <button type="button" onClick={() => savedActions.reveal(file.path)}
        className="side-page-quiet mt-5 justify-center">
        <FolderOpen size={15} strokeWidth={1.7} aria-hidden />{t('exportTray.reveal')}
      </button>
    </aside>
  );
}
