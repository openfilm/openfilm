/**
 * Studio is one place: a project (/projects/<id>). The projects are a popover inside it; `/` goes to the project
 * opened last, or to the Projects window when no available project remains. `/projects` shows that window directly.
 * No project is created until the person asks for one. The address is the state, so the agent's
 * `openfilm open` (which sends the page to a project) and the browser's back button both work.
 *
 * In an app with tabs (lib/host.ts `tabs`) this page is one project's tab: a project picked opens in its own tab (the
 * app's to open), `/` is the projects (the window with no tab open), and `openfilm open` is the app's to settle (every
 * tab hears it).
 *
 * The pages of a group of projects (a project's timelines: lib/navigate keepPages) are kept in the window: the one
 * shown in front, the others behind it (lib/page-front), mounted one at a time once the one in front is laid out, so
 * going from one to another is instant and each keeps what it had.
 */
import { Suspense, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { api, listen, studioConnection } from './api';
import { useT } from './i18n';
import { afterPaintIdle } from './lib/after-paint-idle';
import { BrandLoadingScreen } from './components/BrandLoadingScreen';
import { PageLoadFailure } from './components/PageLoadFailure';
import { lazyPage } from './lib/lazy-page';
import { ProjectsPopover } from './components/ProjectsLibrary';
import { ScrollThumb } from './components/ScrollThumb';
import { DesktopHome } from './shell/desktop-home';
import { studioHost } from './lib/host';
import { go, KEEP_MAX, keepPages, keptPages } from './lib/navigate';
import { pageFront } from './lib/page-front';
import { WhatsNew } from './components/WhatsNew';
import { First } from './components/first/First';
import { useKeptOfPages } from './components/library-page/reveal';
import { sourcesApi } from './lib/project-sources';
import { LIST_WAIT_MS, notifyProjectCoverChanged, within } from './lib/projects-page';
import { useLibraries } from './lib/plugins';
import { activatePlugin } from './components/surfaces';
import { heardFromStudio } from '@/lib/community-live';
import { KeepsakeNotice } from './components/KeepsakeNotice';
import { useHeldCursor } from './lib/held-cursor';

const projectIn = (path: string) => /^\/projects\/([\w-]+)/.exec(path)?.[1] ?? null;

export function App() {
  useHeldCursor();
  /* the app's tabs, when Studio is a tab of an app's window */
  const tabs = studioHost?.tabs ?? null;
  const [ProjectPage] = useState(() => lazyPage(() => import('./components/ProjectPage').then((m) => m.ProjectPage),
    (_, retry) => <PageLoadFailure retry={retry} pageReady />,
    tabs && /^win/i.test(navigator.platform) ? () => <BrandLoadingScreen labelKey="projects.opening" /> : undefined));
  /* the address is told by `popstate`, the browser's own and lib/navigate's `go` */
  const [path, setPath] = useState(location.pathname);

  useKeptOfPages();
  /* the examples and skills, read as Studio opens: a gallery opened later shows them at once */
  useEffect(() => afterPaintIdle(() => sourcesApi.preload()), []);
  /* the libraries on (what plugins build on: the film's): each one's page module activated as the page opens, so what
     it fills of the editor (studio/parts: a film's version played in the history, the player's settings…) is there */
  const id = projectIn(path);
  const inProject = id != null;
  const libraries = useLibraries();
  const librariesOn = JSON.stringify(libraries.flatMap((p) => (p.on && p.element ? [[p.id, p.element]] : [])));
  useEffect(() => {
    const activate = () => {
      for (const [plugin, url] of JSON.parse(librariesOn) as [string, string][]) {
        void activatePlugin(plugin, url).catch((e: unknown) => { console.warn(`The ${plugin} library's page module did not load: ${url}`, e); });
      }
    };
    /* Home needs the contributions for Settings, but not to paint the launcher. */
    if (!inProject) return afterPaintIdle(activate);
    activate();
    return undefined;
  }, [librariesOn, inProject]);
  const projectsPage = path === '/projects';

  useEffect(() => {
    const onPop = () => setPath(location.pathname);
    window.addEventListener('popstate', onPop);
    /* `openfilm open` while this page is open: show the project it opened (with tabs, the app says which tab does) */
    const stop = listen('events', (event) => {
      if (event.type === 'project-cover') { notifyProjectCoverChanged(event.projectId); return; }
      if (event.type === 'community') { heardFromStudio(event); return; }
      /* an editor's own window (lib/workbench-windows) stays on its project: the main window opens it */
      if (event.type !== 'open' || studioHost?.windows?.self) return;
      if (tabs) {
        if (event.projectId !== '') tabs.openRequest(event.projectId ? `/projects/${encodeURIComponent(event.projectId)}` : event.to);
      } else go(event.to);
    }, { watch: true });
    return () => { window.removeEventListener('popstate', onPop); stop(); };
  }, []);

  /* no project in the address: the one opened last that is still there, else the Projects window (`none`); with
     tabs, the projects (no tab is open) */
  const [none, setNone] = useState(false);
  useEffect(() => {
    if (id || tabs || projectsPage) return;
    let alive = true;
    /* the list not read (refused, or no answer in time): the Projects window, which says so and tries again */
    void within(api.projects(), LIST_WAIT_MS).then((projects) => {
      if (!alive) return;
      const last = projects.find((p) => !p.missing);
      if (last) go(`/projects/${last.id}`, true);
      else setNone(true);
    }, () => { if (alive) setNone(true); });
    return () => { alive = false; setNone(false); };
  }, [id, projectsPage, tabs]);

  /* the pages in the window: the one shown, and of its group (keepPages) the ones shown last, then the rest, up to
     KEEP_MAX; mounted in the order they came, never moved (a page's frames would load again), the others one at a time
     once those mounted are laid out */
  const kept = useSyncExternalStore(keptPages.subscribe, keptPages.get);
  const recent = useRef<string[]>([]);
  const [mounted, setMounted] = useState<string[]>([]);
  const group = id && kept.includes(id) ? kept : id ? [id] : [];
  if (id && recent.current.at(-1) !== id) recent.current = [...recent.current.filter((x) => x !== id), id].slice(-16);
  const wanted = id ? [...new Set([id, ...[...recent.current].reverse().filter((x) => group.includes(x)), ...group])].slice(0, KEEP_MAX) : [];
  const shownPages = [...mounted.filter((x) => wanted.includes(x)), ...(id && !mounted.includes(id) ? [id] : [])];
  useLayoutEffect(() => { pageFront.set(id); }, [id]);
  /* a project not of the group kept: the group goes */
  useEffect(() => { if (id && kept.length && !kept.includes(id)) keepPages([]); }, [id, kept]);
  const shownKey = shownPages.join('\n');
  useEffect(() => { setMounted((was) => (was.join('\n') === shownKey ? was : shownKey ? shownKey.split('\n') : [])); }, [shownKey]);
  const pending = wanted.filter((x) => !shownPages.includes(x)).join('\n');
  useEffect(() => {
    if (!pending) return undefined;
    const timer = setInterval(() => {
      const laid = shownPages.every((x) => document.querySelector(`[data-project-shown="${CSS.escape(x)}"]`));
      if (!laid) return;
      const next = pending.split('\n')[0]!;
      setMounted((was) => (was.includes(next) ? was : [...was, next]));
    }, 1200);
    return () => clearInterval(timer);
  }, [pending, shownKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const page = id ? <Suspense fallback={<BrandLoadingScreen labelKey="projects.opening" />}>{shownPages.map((pid) => <ProjectPage key={pid} projectId={pid} front={pid === id} />)}</Suspense>
    : tabs ? <DesktopHome />
    : !projectsPage && !none ? <BrandLoadingScreen labelKey="projects.opening" />
      : (
        <div className="workspace-shell bg-[var(--bg-app)]">
          <ProjectsPopover open currentProjectId="" onOpen={(next) => go(`/projects/${next}`)} onCurrentRemoved={() => {}} />
        </div>
      );
  return <>{page}<KeepsakeNotice /><ConnectionNotice /><First projectId={id} after={<WhatsNew />} /><ScrollThumb /></>;
}

/**
 * Studio answers, but not this browser: it was opened at Studio's address without the key (pasted, typed, an agent's
 * browser given the bare address). Nothing to wait for: the page is covered and says which address lets it in.
 */
function LockedNotice() {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const COMMAND = 'openfilm open';
  return (
    <div role="alert" className="fixed inset-0 z-[10050] flex items-center justify-center bg-[var(--bg-app)] p-6">
      <div className="w-full max-w-[460px] rounded-2xl border border-[var(--border)] bg-[var(--bg-raised)] p-6 shadow-[var(--shadow-lg)]">
        <p className="text-[16px] font-semibold text-[var(--text)]">{t('connection.lockedTitle')}</p>
        <p className="mt-2 text-[13px] leading-relaxed text-[var(--text-muted)]">{t('connection.lockedBody')}</p>
        <p className="mt-3 rounded-lg bg-[var(--bg-field)] px-3 py-2 font-mono text-[12px] text-[var(--text-muted)]">{`${location.origin}/open?key=…`}</p>
        {studioHost ? null : (
          <div className="mt-4 flex items-center gap-2 text-[12.5px] text-[var(--text-muted)]">
            <span>{t('connection.lockedHow')}</span>
            <button
              type="button"
              onClick={() => { void navigator.clipboard?.writeText(COMMAND).then(() => setCopied(true), () => {}); }}
              className="rounded-md bg-[var(--bg-field)] px-2 py-0.5 font-mono text-[12px] text-[var(--text)] ring-1 ring-inset ring-[var(--border)] hover:bg-[var(--bg-hover)]"
            >
              {copied ? t('connection.copied') : COMMAND}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * The event connection is still down. The page keeps reconnecting and the desktop can copy local diagnostics.
 */
function ConnectionNotice() {
  const t = useT();
  const state = useSyncExternalStore(studioConnection.subscribe, studioConnection.get);
  const [copyState, setCopyState] = useState<'idle' | 'copying' | 'copied' | 'failed'>('idle');
  useEffect(() => { if (state === 'up') setCopyState('idle'); }, [state]);
  if (state === 'up') return null;
  if (state === 'locked') return <LockedNotice />;
  const gone = state === 'gone';
  const copyReport = studioHost?.agents?.copyReport;
  const COMMAND = 'openfilm open';
  return (
    <>
      {gone ? <div aria-hidden className="fixed inset-0 z-[10049] bg-black/40 backdrop-blur-[1.5px]" /> : null}
      <div role="alert" className={`fixed inset-x-0 top-0 z-[10050] flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 px-4 py-2.5 text-[13px] font-medium text-white shadow-lg ${gone ? 'bg-[#b42318]' : 'bg-[#b54708]'}`}>
        <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full bg-white ${gone ? '' : 'animate-pulse'}`} />
        <span>{t(gone ? (studioHost ? 'connection.goneApp' : 'connection.gone') : 'connection.lost')}</span>
        {copyReport ? (
          <button
            type="button"
            disabled={copyState === 'copying'}
            onClick={() => {
              setCopyState('copying');
              void copyReport({ offline: true }).then(({ ok }) => setCopyState(ok ? 'copied' : 'failed'), () => setCopyState('failed'));
            }}
            className="rounded-md bg-white/15 px-2 py-0.5 text-[12.5px] ring-1 ring-inset ring-white/30 hover:bg-white/25"
          >
            {t(copyState === 'copied' ? 'settings.report.copied' : copyState === 'copying' ? 'settings.report.making' : 'settings.report.copy')}
          </button>
        ) : gone && !studioHost ? (
          <button
            type="button"
            onClick={() => { void navigator.clipboard?.writeText(COMMAND).then(() => setCopyState('copied'), () => {}); }}
            className="rounded-md bg-white/15 px-2 py-0.5 font-mono text-[12.5px] ring-1 ring-inset ring-white/30 hover:bg-white/25"
          >
            {copyState === 'copied' ? t('connection.copied') : COMMAND}
          </button>
        ) : null}
        {copyState === 'failed' ? <span>{t('settings.report.failed')}</span> : null}
      </div>
    </>
  );
}
