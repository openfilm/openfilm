/**
 * The library as the desktop sidebar's page (lib/side-page): every folder the person keeps things in for all their
 * films, looked after here as a file manager is used. Its one bar is every sidebar page's (components/SidePage), on the
 * window's title bar line, and is the media pane's own (the pane as an explorer, components/MediaPool): back and on,
 * where one is (the library folder, with the others to switch to off its chevron, then the folders inside), then the
 * search, a new folder, which kinds, the order, the size of the tiles, More, and at its end the Community's things to
 * get and Import. Under it the files, the whole page; at the right the one picked, large, with its facts.
 *
 * The chat's assets button is the same library at hand while making a film (dragged onto it, tried in the viewer); this
 * page is where it is kept in order. OpenFilm's own things and the Community's are on the Community's page.
 */
import * as React from 'react';
import { AudioLines, FileQuestion, FolderOpen, Shapes, Upload, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { studioHost } from '@/lib/host';
import { relOf, useLibraryPlaces } from '@/lib/library-places';
import { openPlugins } from '@/lib/plugins-window';
import { readResourceView, RESOURCE_VIEW_KEY, type ResourceView } from '@/lib/resource-center';
import { importIntoSaved, savedActions, savedSources, useSavedListing } from '@/lib/saved';
import type { WorkspaceResource } from '@/lib/workspace-resources';
import { MediaPool, type ImportProgress, type MediaPoolCommands } from './MediaPool';
import { SidePageBar, SidePageFrame, SidePageSteps } from './SidePage';

const PLACE_KEY = 'openfilm.library-page.place';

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
  const [place, setPlace] = React.useState<string | null>(() => { try { return localStorage.getItem(PLACE_KEY); } catch { return null; } });
  const current = folders.find(folder => folder.path === place) ?? folders[0] ?? null;
  const [at, setAt] = React.useState('');
  const [query, setQuery] = React.useState('');
  const [display, setDisplay] = React.useState<ResourceView>(readResourceView);
  const [picked, setPicked] = React.useState<WorkspaceResource | null>(null);
  const commands = React.useRef<MediaPoolCommands | null>(null);
  const listing = useSavedListing(Boolean(current), true, { base: current ? relOf(current.path) : '', at, query });
  const onImport = React.useCallback((files: File[], into: string, onProgress: ImportProgress) => importIntoSaved(files, into, onProgress, t('assets.uploadFailed')), [t]);
  const choose = (path: string) => {
    setPlace(path); setAt(''); setQuery(''); setPicked(null);
    try { localStorage.setItem(PLACE_KEY, path); } catch { /* private window */ }
  };
  const show = (view: ResourceView) => { setDisplay(view); try { localStorage.setItem(RESOURCE_VIEW_KEY, view); } catch { /* private window */ } };
  /* the file picked is shown while it is still there (deleted or moved: the panel closes) */
  const inHand = picked && listing.ready && listing.files.some(file => file.path === picked.path) ? picked : null;
  /* the library's other folders (this computer's, a NAS's), off the chevron after the first word of the way */
  const others = folders.length > 1 ? folders.map(folder => ({ id: folder.path, label: folder.name, checked: folder.path === current?.path, onSelect: () => choose(folder.path) })) : undefined;
  /* at the bar's end: the Community's things to get, and Import (its ways as a menu under it) */
  const tools = (
    <span data-library-tools="" className="flex shrink-0 items-center gap-[2px]">
      <span className="side-page-divider" aria-hidden />
      <button type="button" className="side-page-quiet" data-library-community onClick={() => openPlugins({ line: 'assets' })}>
        <Shapes size={14} strokeWidth={1.8} aria-hidden />{t('desktopNavigation.libraryGet')}
      </button>
      <button type="button" className="side-page-primary ml-1.5" data-library-import onClick={event => commands.current?.import(event.currentTarget)}>
        <Upload size={14} strokeWidth={2} aria-hidden />{t('desktopNavigation.libImport')}
      </button>
    </span>
  );

  return (
    <SidePageFrame kind="library" data={{ 'data-library-page': '' }}>
      {current ? (
        <div className="flex min-h-0 min-w-0 flex-1">
          <div className="library-files flex min-h-0 min-w-0 flex-1 flex-col text-[12px]">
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
                explorer: { title: current.name, onUp: () => {}, canUp: at !== '', tools, ...(others ? { rootMenu: others } : {}) },
                display: { value: display, onChange: show },
                transfer: savedActions.transfer,
                commands,
              }}
            />
          </div>
          {inHand ? <Details file={inHand} onClose={() => setPicked(null)} /> : null}
        </div>
      ) : (
        <>
          <SidePageBar><SidePageSteps /><nav className="side-page-way"><span aria-current="page">{t('desktopNavigation.library')}</span></nav></SidePageBar>
          <p role="status" className="px-[var(--page-x)] py-10 text-[13px] text-[var(--text-muted)]">{ready ? t('desktopNavigation.libraryEmpty') : ''}</p>
        </>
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
    <aside data-library-details aria-label={t('desktopNavigation.libDetails')} className="flex w-[300px] shrink-0 flex-col overflow-y-auto border-l border-[var(--frame-line)] px-4 pb-6">
      {/* its head on the bar's line (the bar is the files', beside it): its name, and the way to close it */}
      <SidePageBar className="-mx-4 !pl-4" style={{ paddingRight: 'calc(8px + var(--titlebar-right-x, 0px))' }}>
        <h2 className="flex-1 text-[13px] font-semibold text-[var(--text)]">{t('desktopNavigation.libDetails')}</h2>
        <button type="button" className="side-page-tool" aria-label={t('switcher.close')} onClick={onClose}><X size={15} aria-hidden /></button>
      </SidePageBar>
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
