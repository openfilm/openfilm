/**
 * Starting from an existing film, on the Projects page (see ProjectsLibrary): the web editor's folder browser (a
 * browser cannot give a folder's path; the app uses its own dialog instead), "Get from GitHub", and the examples row.
 * The calls and the logic are in lib/project-sources.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { ArrowUp, ChevronDown, ChevronRight, Clapperboard, Clock3, FilePlus2, Folder, FolderOpen, Github, Loader2, Minus, X } from 'lucide-react';
import { api } from '@/api';
import { useT } from '@/i18n';
import { studioHost } from '@/lib/host';
import { openPlugins } from '@/lib/plugins-window';
import {
  SourceError, createSpeedMeter, fetchErrorKey, fetchPhaseKey, followFetch, formatBytes, formatSeconds, looksLikeRepoUrl, pathCrumbs,
  secondsLeft, sourcesApi,
  type BrowseListing, type Example, type FetchJob,
} from '@/lib/project-sources';
import { CardButton } from './Card';
import { ConfirmDialog } from './ConfirmDialog';

/** Both the sidebar and Projects open existing folders first and ask before starting a film in a plain folder. */
export function useProjectImports({ onOpen, onError, setBusy }: {
  onOpen: (id: string) => void;
  onError: (text: string) => void;
  setBusy: (state: 'opening' | null) => void;
}) {
  const t = useT();
  const [browser, setBrowser] = React.useState(false);
  const [github, setGithub] = React.useState(false);
  const [askStart, setAskStart] = React.useState<string | null>(null);

  async function openPicked(folder: string, start: boolean) {
    setBusy('opening');
    try {
      const project = start ? await api.openFolder(folder) : await sourcesApi.openExisting(folder);
      setBrowser(false);
      onOpen(project.id);
    } catch (e) {
      setBusy(null);
      if (e instanceof SourceError && e.code === 'not-project') { setAskStart(folder); return; }
      if (e instanceof SourceError && e.code === 'not-found') throw new Error(t('projects.browse.error.notFound'));
      throw e;
    }
  }

  async function openFolder(path?: string, start = false) {
    if (!path && !studioHost?.folders) { setBrowser(true); return; }
    try {
      const folder = path ?? await studioHost?.folders?.pick();
      if (folder) await openPicked(folder, start);
    } catch (e) {
      onError(t('projects.openFolderFailed').replace('{error}', () => e instanceof Error ? e.message : String(e)));
    }
  }

  const dialogs = browser || github || askStart ? <>
    {browser && <FolderBrowserDialog mode="open" title={t('projects.browse.title')} onPick={openPicked} onClose={() => setBrowser(false)} />}
    {github && <GitHubDialog onDone={id => { setGithub(false); onOpen(id); }} onClose={() => setGithub(false)} />}
    {askStart && <ConfirmDialog open
      title={t('projects.makeProjectTitle')}
      description={t('projects.makeProjectDesc').replace('{name}', askStart.split(/[\\/]/).filter(Boolean).pop() ?? '')}
      confirmLabel={t('projects.makeProject')}
      cancelLabel={t('confirm.cancel')}
      onCancel={() => setAskStart(null)}
      onConfirm={() => { setAskStart(null); void openFolder(askStart, true); }}
    />}
  </> : null;
  return { openFolder, getFromGitHub: () => setGithub(true), dialogs };
}

/** The sidebar can disappear when the pointer leaves it, so the window owns this chooser. */
export function NewProjectDialog({ onOpen, onClose }: { onOpen: (id: string) => void; onClose: () => void }) {
  const t = useT();
  const [busy, setBusy] = React.useState<'opening' | 'creating' | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const imports = useProjectImports({ onOpen, onError: setError, setBusy });
  const dialog = React.useRef<HTMLDialogElement>(null);
  const notes = React.useId();
  const choosing = !imports.dialogs;
  React.useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    node.showModal();
    return () => node.close();
  }, [choosing]);
  if (imports.dialogs) return imports.dialogs;

  const blank = async () => {
    setBusy('creating');
    try {
      const project = await api.newProject(t('project.untitled'));
      onOpen(project.id);
    } catch {
      setBusy(null);
      setError(t('projects.localProjectFailed'));
    }
  };
  const title = t('projects.newProject');
  const options = [
    { id: 'new', icon: FilePlus2, title: t('projectBrowser.blankProject'), note: t('projects.newProjectNote'), run: blank },
    { id: 'example', icon: Clapperboard, title: t('desktopNavigation.startExample'), note: t('desktopNavigation.exampleNote'),
      run: () => { onClose(); openPlugins({ line: 'examples' }); } },
    { id: 'import', icon: FolderOpen, title: t('projects.openFolderShort'), note: t('projects.openFolderNote'), run: () => imports.openFolder() },
    { id: 'github', icon: Github, title: t('projects.githubShort'), note: t('projects.githubNote'), run: imports.getFromGitHub },
  ];
  const dismiss = () => { if (!busy) onClose(); };
  return createPortal(
    <dialog ref={dialog} data-new-project-dialog="" aria-modal="true" aria-label={title}
      className="m-auto max-h-[calc(100vh-48px)] w-[400px] max-w-[calc(100vw-32px)] rounded-2xl border border-[var(--dialog-line)] bg-[var(--dialog-bg)] p-0 text-[var(--text)] shadow-[var(--dialog-shadow)] backdrop:bg-[var(--dialog-shade)]"
      onCancel={event => { event.preventDefault(); dismiss(); }}
      onKeyDown={event => event.stopPropagation()}
      onClick={event => { if (event.target === event.currentTarget) dismiss(); }}>
      <div>
        <DialogHead title={title} onClose={dismiss} />
        <div className="px-2.5 pb-2.5">
          {options.map(({ id, icon: Icon, title, note, run }) => (
            <button type="button" key={id} data-start={id} aria-label={title} aria-describedby={`${notes}-${id}`} disabled={!!busy}
              className="flex w-full items-center gap-3 rounded-[10px] px-2.5 py-2.5 text-start hover:bg-[var(--bg-hover)] focus-visible:bg-[var(--bg-hover)] disabled:opacity-60"
              onClick={() => { setError(null); void run(); }}>
              <span className="grid size-9 shrink-0 place-items-center rounded-[9px] bg-[var(--bg-hover)]"><Icon size={18} strokeWidth={1.7} aria-hidden /></span>
              <span className="min-w-0 flex-1 text-[13.5px] font-medium">{title}
                <span id={`${notes}-${id}`} className="mt-0.5 block text-[12px] font-normal text-[var(--text-muted)]">{note}</span>
              </span>
              {(busy === 'creating' && id === 'new') || (busy === 'opening' && id === 'import')
                ? <Loader2 size={15} className="shrink-0 animate-spin" aria-hidden />
                : <ChevronRight size={15} className="shrink-0 text-[var(--text-faint)]" aria-hidden />}
            </button>
          ))}
          {error && <p role="alert" className="px-2.5 py-2 text-[12px] text-[var(--err)]">{error}</p>}
        </div>
      </div>
    </dialog>,
    document.body,
  );
}

/** A dialog over the Projects window: a card in the middle; Escape and a click outside close it (not the window). */
function SourceDialog({
  label,
  width,
  onClose,
  closeOnOutside = true,
  children,
}: {
  label: string;
  width: number;
  onClose: () => void;
  /** false: a click outside does nothing (a download running is not stopped by a stray click) */
  closeOnOutside?: boolean;
  children: React.ReactNode;
}) {
  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      /* Consume Escape before the browser can also cancel the restored project chooser. */
      event.preventDefault();
      event.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  return createPortal(
    <div
      role="dialog"
      aria-modal
      aria-label={label}
      className="fixed inset-0 z-[10100] flex items-center justify-center bg-[var(--dialog-shade)] p-4"
      onMouseDown={(event) => { if (closeOnOutside && event.target === event.currentTarget) onClose(); }}
    >
      <div
        className="flex max-h-[calc(100vh-48px)] w-full flex-col overflow-hidden rounded-2xl border border-[var(--dialog-line)] bg-[var(--dialog-bg)] shadow-[var(--dialog-shadow)]"
        style={{ maxWidth: width, animation: 'openfilm-pop 0.16s ease-out both' }}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** `onMinimize`: a Minimize button left of the close (a download put away to the sidebar's bottom; null: not yet). */
function DialogHead({ title, subtitle, onClose, onMinimize }: { title: string; subtitle?: string; onClose: () => void; onMinimize?: (() => void) | null }) {
  const t = useT();
  return (
    <div className="flex items-start gap-3 px-5 pb-3 pt-5">
      <div className="min-w-0 flex-1">
        <p className="text-[15px] font-semibold text-[var(--text)]">{title}</p>
        {subtitle ? <p className="mt-0.5 truncate text-[12.5px] text-[var(--text-muted)]">{subtitle}</p> : null}
      </div>
      {onMinimize !== undefined ? (
        <button
          type="button"
          onClick={onMinimize ?? undefined}
          disabled={!onMinimize}
          aria-label={t('projects.fetch.minimize')}
          title={t('projects.fetch.minimizeTip')}
          data-fetch-minimize=""
          className="-mr-2 -mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-35 disabled:hover:bg-transparent"
        >
          <Minus size={15} />
        </button>
      ) : null}
      <button
        type="button"
        onClick={onClose}
        aria-label={t('confirm.cancel')}
        className="-mr-1.5 -mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
      >
        <X size={15} />
      </button>
    </div>
  );
}

/**
 * The folders under the home folder, to pick one: places on the left (home, the library, the usual folders, where
 * recent projects are), the folder's folders on the right (a film folder marked, with its own Open), the path above
 * (typed and Enter to go there; Open opens what is typed, even outside the home folder).
 *
 * `mode` 'open': any folder (one without a film is offered as a new film there); 'locate': a folder with a film, for a
 * project whose folder moved. `onPick` resolves when done (the caller closes the dialog) or throws what to say.
 */
export function FolderBrowserDialog({
  mode,
  title,
  subtitle,
  onPick,
  onClose,
}: {
  mode: 'open' | 'locate';
  title: string;
  subtitle?: string;
  /** `start`: the person chose to start a film in a folder without one */
  onPick: (path: string, start: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const t = useT();
  const [listing, setListing] = React.useState<BrowseListing | null>(null);
  const [typed, setTyped] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const asked = React.useRef(0);

  const go = React.useCallback(async (path?: string | null) => {
    const ask = ++asked.current;
    try {
      const next = await sourcesApi.browse(path);
      if (ask !== asked.current) return;
      setListing(next);
      setTyped(next.path);
      setError(null);
    } catch (e) {
      if (ask !== asked.current) return;
      const code = e instanceof SourceError ? e.code : null;
      const key = code === 'outside' ? 'outside' : code === 'denied' ? 'denied' : code === 'not-found' ? 'notFound' : code === 'file' ? 'file' : null;
      setError(key ? t(`projects.browse.error.${key}`) : e instanceof Error ? e.message : String(e));
    }
  }, [t]);
  React.useEffect(() => { void go(null); }, [go]);

  async function pick(path: string, start: boolean) {
    if (busy || !path.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await onPick(path.trim(), start);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const here = listing && typed.trim() === listing.path ? listing : null;
  /* the home folder itself is never a project (the server refuses it too): only a folder in it */
  const atHome = here != null && here.path === here.root;
  const crumbs = listing ? pathCrumbs(listing.path, listing.root, t('projects.browse.place.home')) : [];
  const action = mode === 'locate'
    /* a typed path the browser cannot show (outside the home folder) is still used: the server checks it */
    ? { label: t('projects.browse.useFolder'), disabled: here ? !here.project : !typed.trim(), start: false }
    : here && !here.project ? { label: t('projects.browse.startHere'), disabled: atHome, start: true } : { label: t('projects.browse.open'), disabled: !typed.trim() || atHome, start: false };
  const status = !here || atHome ? null : here.project ? t('projects.browse.isProject') : mode === 'locate' ? t('projects.browse.locateNotProject') : t('projects.browse.notProject');
  const place = (id: string) => t(`projects.browse.place.${id}`);
  const lastName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;
  const side = (active: boolean) => `flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] transition ${
    active ? 'bg-[var(--bg-pressed)] text-[var(--text)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'
  }`;

  return (
    <SourceDialog label={title} width={720} onClose={onClose}>
      <DialogHead title={title} subtitle={subtitle} onClose={onClose} />
      <form
        className="flex items-center gap-2 px-5 pb-3"
        onSubmit={(event) => { event.preventDefault(); void go(typed.trim()); }}
      >
        <label className="min-w-0 flex-1">
          <span className="sr-only">{t('projects.browse.pathLabel')}</span>
          <input
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            spellCheck={false}
            autoComplete="off"
            className="h-8 w-full rounded-lg bg-[var(--bg-field)] px-3 font-mono text-[12px] text-[var(--text)] outline-none focus:ring-1 focus:ring-[var(--border-strong)]"
          />
        </label>
        <CardButton type="submit" weight="secondary">{t('projects.browse.go')}</CardButton>
      </form>
      {/* a steady height, however many folders there are (not flex-1: in a column of auto height it would collapse) */}
      <div className="flex min-h-0 shrink border-y border-[var(--border)]" style={{ height: 'min(380px, 56vh)' }}>
        <nav className="w-[168px] shrink-0 overflow-y-auto border-r border-[var(--border)] p-2" aria-label={t('projects.browse.places')}>
          <p className="px-2.5 pb-1 pt-1 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-faint)]">{t('projects.browse.places')}</p>
          {listing?.places.map((p) => (
            <button key={p.path} type="button" onClick={() => void go(p.path)} className={side(listing.path === p.path)} title={p.path}>
              <Folder size={14} className="shrink-0" />
              <span className="truncate">{place(p.id)}</span>
            </button>
          ))}
          {listing?.recent.length ? (
            <>
              <p className="px-2.5 pb-1 pt-3 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-faint)]">{t('projects.browse.recent')}</p>
              {listing.recent.map((path) => (
                <button key={path} type="button" onClick={() => void go(path)} className={side(listing.path === path)} title={path}>
                  <Clock3 size={14} className="shrink-0" />
                  <span className="truncate">{lastName(path)}</span>
                </button>
              ))}
            </>
          ) : null}
        </nav>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center gap-1 px-3 py-2">
            <button
              type="button"
              onClick={() => listing?.parent && void go(listing.parent)}
              disabled={!listing?.parent}
              aria-label={t('projects.browse.up')}
              title={t('projects.browse.up')}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-35"
            >
              <ArrowUp size={14} />
            </button>
            <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-hidden text-[12.5px]">
              {crumbs.map((crumb, i) => (
                <React.Fragment key={crumb.path}>
                  {i > 0 ? <ChevronRight size={12} className="shrink-0 text-[var(--text-faint)]" /> : null}
                  <button
                    type="button"
                    onClick={() => void go(crumb.path)}
                    className={`truncate rounded px-1 py-0.5 transition hover:bg-[var(--bg-hover)] ${i === crumbs.length - 1 ? 'font-semibold text-[var(--text)]' : 'text-[var(--text-muted)]'}`}
                  >
                    {crumb.name}
                  </button>
                </React.Fragment>
              ))}
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
            {!listing ? (
              <div className="flex h-full items-center justify-center text-[var(--text-muted)]"><Loader2 size={16} className="animate-spin" /></div>
            ) : listing.folders.length === 0 ? (
              <div className="flex h-full items-center justify-center text-[12.5px] text-[var(--text-faint)]">{t('projects.browse.empty')}</div>
            ) : (
              listing.folders.map((folder) => (
                <div key={folder.path} className="group flex items-center gap-2 rounded-lg pr-1.5 transition hover:bg-[var(--bg-hover)]">
                  <button type="button" onClick={() => void go(folder.path)} className="flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-1.5 text-left">
                    {folder.project ? <Clapperboard size={15} className="shrink-0 text-[var(--accent)]" /> : <Folder size={15} className="shrink-0 text-[var(--text-faint)]" />}
                    <span className="truncate text-[13px] text-[var(--text)]">{folder.name}</span>
                    {folder.project ? (
                      <span className="shrink-0 rounded-full border border-[var(--border)] px-1.5 text-[10.5px] font-medium text-[var(--text-muted)]">{t('projects.browse.project')}</span>
                    ) : null}
                  </button>
                  {folder.project ? (
                    <CardButton weight="secondary" disabled={busy} onClick={() => void pick(folder.path, false)} className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100">
                      {mode === 'locate' ? t('projects.browse.useFolder') : t('projects.browse.open')}
                    </CardButton>
                  ) : (
                    <ChevronRight size={14} className="shrink-0 text-[var(--text-faint)]" />
                  )}
                </div>
              ))
            )}
            {listing?.more ? <p className="px-2.5 py-2 text-[11.5px] text-[var(--text-faint)]">{t('projects.browse.more')}</p> : null}
          </div>
        </div>
      </div>
      <div className="flex items-center gap-3 px-5 py-3">
        <p role={error ? 'alert' : undefined} className={`min-w-0 flex-1 text-[12px] leading-snug ${error ? 'text-[var(--err)]' : 'text-[var(--text-muted)]'}`}>
          {error ?? status}
        </p>
        <CardButton weight="quiet" onClick={onClose}>{t('confirm.cancel')}</CardButton>
        <CardButton weight="primary" disabled={action.disabled || busy} onClick={() => void pick(typed, action.start)}>
          {busy ? <Loader2 size={13} className="animate-spin" /> : null}
          {action.label}
        </CardButton>
      </div>
    </SourceDialog>
  );
}

/**
 * How a fetch is going, as a download looks: what it is doing, a bar, how much of how much has come, how fast, and
 * how long is left. Before the first answer (`job` null): getting the list of files, the bar sweeping.
 */
function FetchProgress({ job }: { job: FetchJob | null }) {
  const t = useT();
  const meter = React.useRef(createSpeedMeter());
  const [speed, setSpeed] = React.useState<number | null>(null);
  const bytes = job?.bytes ?? 0;
  React.useEffect(() => {
    if (job?.phase === 'download') setSpeed(meter.current(bytes, Date.now()));
  }, [job?.phase, bytes]);
  const phase = job?.phase ?? 'lookup';
  const total = job?.total ?? null;
  const percent = phase === 'copy' ? 100 : phase === 'lookup' ? null : job?.percent ?? null;
  const left = phase === 'download' ? secondsLeft(bytes, total, speed) : null;
  return (
    <div aria-live="polite">
      <div className="flex items-baseline gap-3 text-[12.5px] text-[var(--text)]">
        <span className="min-w-0 flex-1 truncate">{t(fetchPhaseKey(phase))}</span>
        {percent != null && phase !== 'copy' ? <span className="shrink-0 tabular-nums text-[var(--text-muted)]">{percent}%</span> : null}
      </div>
      <div className="relative mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--border)]">
        {percent == null ? (
          <div className="openfilm-loading-bar absolute inset-y-0 left-0 w-1/3 rounded-full bg-[var(--accent)]" />
        ) : (
          <div className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-300 ease-out" style={{ width: `${percent}%` }} />
        )}
      </div>
      <div className="mt-2 flex min-h-[16px] items-baseline gap-3 text-[11.5px] tabular-nums text-[var(--text-muted)]">
        <span className="min-w-0 flex-1 truncate">
          {phase === 'lookup' ? '' : total ? `${formatBytes(bytes)} / ${formatBytes(total)}` : formatBytes(bytes)}
        </span>
        {phase === 'download' && speed != null ? (
          <span className="shrink-0">
            {`${formatBytes(speed)}/s`}
            {left != null ? ` · ${t('projects.fetch.left').replace('{time}', formatSeconds(left))}` : ''}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/**
 * "Get from GitHub": an address pasted (a repository, or a folder in one), fetched into the library by Studio, then
 * opened. An example (`url` and `start`) skips the address: it is a download, with its progress and Cancel only.
 * Cancel stops it and leaves nothing (an example's dialog closes); a failure is said in plain words, with Try again.
 * With `onMinimize`, an example's download is minimized once it runs: the dialog closes, Studio's job goes on, handed
 * to whoever minimized it (the sidebar's card, components/RemixingNotice); `resume` shows such a job again here.
 */
export function GitHubDialog({
  url: initialUrl = '',
  start = false,
  title,
  resume,
  onDone,
  onClose,
  onMinimize,
}: {
  url?: string;
  start?: boolean;
  /** what is being got, when it is known (an example's title) */
  title?: string;
  /** a job begun already (minimized, shown again): followed, not started */
  resume?: FetchJob;
  onDone: (projectId: string) => void;
  onClose: () => void;
  onMinimize?: (job: FetchJob) => void;
}) {
  const t = useT();
  const example = start && !!initialUrl;
  const [url, setUrl] = React.useState(initialUrl);
  const [job, setJob] = React.useState<FetchJob | null>(null);
  /* asked to start, no answer yet */
  const [starting, setStarting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const follow = React.useRef<ReturnType<typeof followFetch> | null>(null);
  /* which fetch is the current one: a cancelled one's late answers are let go */
  const run = React.useRef(0);
  const running = starting || job?.state === 'running';

  const [offerVideo, setOfferVideo] = React.useState(false);
  const say = React.useCallback((code: string | null | undefined, message: string) => {
    const key = fetchErrorKey(code);
    setOfferVideo(code === 'remix-video');
    setError(key ? t(key).replace('{file}', () => message) : message);
  }, [t]);

  /* `begin`: a fetch started, or one begun already followed */
  const watch = React.useCallback(async (begin: () => Promise<FetchJob>) => {
    const mine = ++run.current;
    const current = () => run.current === mine;
    setError(null);
    setJob(null);
    setStarting(true);
    try {
      const first = await begin();
      /* cancelled before Studio answered: stopped now */
      if (!current()) { void sourcesApi.cancelFetch(first.id).catch(() => {}); return; }
      follow.current = followFetch(first, (next) => { if (current()) setJob(next); });
      setStarting(false);
      const last = await follow.current.done;
      if (!last || !current()) return;
      if (last.state === 'done' && last.project) onDone(last.project.id);
      else if (last.state === 'failed') {
        if (last.code !== 'cancelled') say(last.code, last.error ?? '');
        setJob(null);
      }
    } catch (e) {
      if (current()) say(e instanceof SourceError ? e.code : null, e instanceof Error ? e.message : String(e));
    } finally {
      if (current()) setStarting(false);
    }
  }, [onDone, say]);
  const fromVideo = React.useRef(resume?.videoOnly ?? false);
  const get = React.useCallback((address: string, videoOnly = false) => {
    fromVideo.current = videoOnly;
    return watch(() => sourcesApi.startFetch(address, videoOnly));
  }, [watch]);

  /* closed or gone while it runs: it is stopped (a half-fetched copy is never left) */
  const latest = React.useRef<FetchJob | null>(null);
  latest.current = job;
  /* minimized: its job is someone else's now, never stopped from here */
  const handedOver = React.useRef(false);
  const stop = React.useCallback(() => {
    run.current += 1;
    follow.current?.stop();
    const current = latest.current;
    if (current?.state === 'running' && !handedOver.current) void sourcesApi.cancelFetch(current.id).catch(() => {});
    latest.current = null;
  }, []);
  React.useEffect(() => stop, [stop]);
  /* an example starts at once, or follows the job it was minimized with (read from refs: a new onDone each render
     does not start it again) */
  const getLatest = React.useRef(get);
  getLatest.current = get;
  const watchLatest = React.useRef(watch);
  watchLatest.current = watch;
  const resumed = React.useRef(resume);
  React.useEffect(() => {
    if (!example) return undefined;
    const begun = resumed.current;
    void (begun ? watchLatest.current(async () => begun) : getLatest.current(initialUrl));
    return stop;
  }, [example, initialUrl, stop]);
  const cancel = () => {
    stop();
    setJob(null);
    setStarting(false);
    if (example) onClose();
  };
  const close = () => { stop(); onClose(); };
  /* minimized: no longer followed here, and not stopped (Studio goes on with it) */
  const minimize = onMinimize && example && job?.state === 'running' && !error ? () => {
    handedOver.current = true;
    run.current += 1;
    follow.current?.stop();
    onMinimize(job);
  } : null;

  const ready = looksLikeRepoUrl(url) && !running;
  const failed = error ? <p role="alert" className="text-[12.5px] leading-snug text-[var(--err)]">{error}</p> : null;
  return (
    /* Escape minimizes a download that can be (a stray key does not throw it away); its × still cancels it */
    <SourceDialog label={title ?? t('projects.fetch.title')} width={520} onClose={minimize ?? close} closeOnOutside={!running}>
      <DialogHead title={title ?? t('projects.fetch.title')} onClose={close} {...(onMinimize && example && !error ? { onMinimize: minimize } : {})} />
      {example ? (
        <div className="px-5 pb-5">
          {error ? failed : <FetchProgress job={job} />}
          <div className="mt-4 flex justify-end gap-2">
            {error ? (
              <>
                <CardButton key="close" weight="quiet" onClick={close}>{t('projects.fetch.close')}</CardButton>
                <CardButton key="retry" weight={offerVideo ? 'secondary' : 'primary'} onClick={() => void get(initialUrl, fromVideo.current)}>{t('projects.fetch.retry')}</CardButton>
                {offerVideo ? <CardButton weight="primary" onClick={() => void get(initialUrl, true)}>{t('projects.fetch.fromVideo')}</CardButton> : null}
              </>
            ) : (
              <CardButton key="cancel" weight="secondary" onClick={cancel}>{t('projects.fetch.cancel')}</CardButton>
            )}
          </div>
        </div>
      ) : (
        <form
          className="px-5 pb-5"
          onSubmit={(event) => { event.preventDefault(); if (ready) void get(url.trim()); }}
        >
          <label className="block text-[12px] font-medium text-[var(--text-muted)]" htmlFor="openfilm-fetch-url">{t('projects.fetch.urlLabel')}</label>
          <div className="mt-1.5 flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Github size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-faint)]" />
              <input
                id="openfilm-fetch-url"
                autoFocus
                value={url}
                disabled={running}
                onChange={(event) => { setUrl(event.target.value); setError(null); }}
                placeholder={t('projects.fetch.placeholder')}
                spellCheck={false}
                autoComplete="off"
                className="h-8 w-full rounded-lg bg-[var(--bg-field)] pl-8 pr-3 text-[12.5px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:ring-1 focus:ring-[var(--border-strong)] disabled:opacity-60"
              />
            </div>
            <CardButton key="get" type="submit" weight="primary" disabled={!ready}>
              {running ? <Loader2 size={13} className="animate-spin" /> : null}
              {error ? t('projects.fetch.retry') : t('projects.fetch.get')}
            </CardButton>
          </div>
          <p className="mt-2 text-[12px] leading-relaxed text-[var(--text-faint)]">{t('projects.fetch.hint')}</p>
          {running ? (
            <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--bg-field)] px-3.5 py-3">
              <FetchProgress job={job} />
              <div className="mt-3 flex justify-end">
                <CardButton key="cancel" weight="secondary" onClick={cancel}>{t('projects.fetch.cancel')}</CardButton>
              </div>
            </div>
          ) : null}
          {failed ? <div className="mt-3">{failed}</div> : null}
        </form>
      )}
    </SourceDialog>
  );
}

/**
 * The example films, below the projects: a row of cards (poster, title, length, a line about it), folded away when
 * the person chose so. Shown only when there are some (the index could be read).
 */
export function ExamplesSection({
  examples,
  collapsed,
  onToggle,
  onOpen,
  view = 'cards',
}: {
  examples: Example[];
  collapsed: boolean;
  onToggle: () => void;
  onOpen: (example: Example) => void;
  /** As the projects above are shown: cards, or rows. */
  view?: 'cards' | 'list';
}) {
  const t = useT();
  if (!examples.length) return null;
  return (
    <section className="mt-8 border-t border-[var(--border)] pt-4">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={!collapsed}
        title={collapsed ? t('projects.examples.show') : t('projects.examples.hide')}
        className="-ml-1.5 flex items-center gap-1 rounded-md px-1.5 py-1 text-[13px] font-semibold text-[var(--text)] transition hover:bg-[var(--bg-hover)]"
      >
        {collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
        {t('projects.examples.title')}
        <span className="ml-1 text-[12px] font-normal tabular-nums text-[var(--text-faint)]">{examples.length}</span>
      </button>
      {collapsed ? null : view === 'list' ? (
        <div className="mt-1 flex flex-col divide-y divide-[var(--border)]">
          {examples.map((example) => <ExampleListRow key={example.id} example={example} onOpen={() => onOpen(example)} />)}
        </div>
      ) : (
        <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4">
          {examples.map((example) => <ExampleCard key={example.id} example={example} onOpen={() => onOpen(example)} />)}
        </div>
      )}
    </section>
  );
}

/** An example's poster, faded in once loaded; a clapperboard when it has none or it does not load. */
function ExamplePoster({ example }: { example: Example }) {
  const [poster, setPoster] = React.useState<'loading' | 'ready' | 'failed'>(example.poster ? 'loading' : 'failed');
  return poster === 'failed' ? (
    <span className="absolute inset-0 flex items-center justify-center text-[var(--text-faint)]"><Clapperboard size={22} strokeWidth={1.5} /></span>
  ) : (
    <img
      src={example.poster ?? undefined}
      alt=""
      loading="lazy"
      draggable={false}
      onLoad={() => setPoster('ready')}
      onError={() => setPoster('failed')}
      className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-200 ${poster === 'ready' ? 'opacity-100' : 'opacity-0'}`}
    />
  );
}

/** An example in the list view: the projects' row, its description where a project's path would be. */
function ExampleListRow({ example, onOpen }: { example: Example; onOpen: () => void }) {
  const t = useT();
  return (
    <article className="group min-w-0">
      <button
        type="button"
        onClick={onOpen}
        aria-label={`${t('projects.examples.open')} · ${example.title}`}
        className="flex w-full min-w-0 items-center gap-3 py-4 text-left sm:gap-4"
      >
        <span className="relative block aspect-video w-28 shrink-0 overflow-hidden rounded-md bg-[var(--bg-field)] ring-1 ring-[var(--border)] transition group-hover:brightness-[1.04] sm:w-36">
          <ExamplePoster example={example} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] font-semibold text-[var(--text)]">{example.title}</span>
          {example.description ? <span className="mt-1 line-clamp-2 block text-[12.5px] leading-relaxed text-[var(--text-muted)]">{example.description}</span> : null}
          {example.duration ? (
            <span className="mt-2 flex items-center gap-1 text-[11.5px] tabular-nums text-[var(--text-faint)]">
              <Clock3 size={11} />
              {formatSeconds(example.duration)}
            </span>
          ) : null}
        </span>
        <span className="flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium text-[var(--text-muted)] opacity-0 transition group-hover:bg-[var(--bg-hover)] group-hover:text-[var(--text)] group-hover:opacity-100 group-focus-within:opacity-100">
          <FolderOpen size={13} />
          {t('projects.examples.open')}
        </span>
      </button>
    </article>
  );
}

function ExampleCard({ example, onOpen }: { example: Example; onOpen: () => void }) {
  const t = useT();
  return (
    <article className="group min-w-0">
      <button
        type="button"
        onClick={onOpen}
        aria-label={`${t('projects.examples.open')} · ${example.title}`}
        className="relative block aspect-video w-full overflow-hidden rounded-lg bg-[var(--bg-field)] ring-1 ring-[var(--border)] transition hover:brightness-[1.04]"
      >
        <ExamplePoster example={example} />
        {example.duration ? (
          <span className="absolute bottom-2 right-2 flex items-center gap-1 rounded bg-black/40 px-1.5 py-0.5 text-[10.5px] font-medium tabular-nums text-white/85 backdrop-blur-sm">
            <Clock3 size={10} />
            {formatSeconds(example.duration)}
          </span>
        ) : null}
        <span className="absolute inset-0 flex items-center justify-center bg-black/0 opacity-0 transition group-hover:bg-black/35 group-hover:opacity-100">
          <span className="flex items-center gap-1.5 rounded-full bg-[var(--bg-raised)] px-3 py-1 text-[12px] font-medium text-[var(--text)] shadow">
            <FolderOpen size={13} />
            {t('projects.examples.open')}
          </span>
        </span>
      </button>
      <div className="mt-2 min-w-0">
        <h3 className="truncate text-[13px] font-semibold text-[var(--text)]">{example.title}</h3>
        {example.description ? <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-snug text-[var(--text-faint)]">{example.description}</p> : null}
      </div>
    </article>
  );
}
