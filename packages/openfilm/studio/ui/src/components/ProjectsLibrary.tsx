/**
 * The Projects popover (the top bar's Projects button; with the app's tabs, their `+`, and the window with no tab open):
 * a large centered dialog to switch project, start one, open a folder, get a film from GitHub, rename, delete, or
 * file projects in folders of the list; or, with "Examples" picked in its side, to start from an example
 * (ExamplesGallery). Its projects are ProjectsView; this file holds the data and actions.
 *
 * In the desktop sidebar's page (`embedded`) it is the projects alone: the example films are the Community's (where
 * each has its page), so the page's New menu and its empty state lead there, and nothing of them is drawn here.
 *
 * Studio's projects are folders on disk. Deleting one moves its folder to the Recycle Bin. Removing it from the list
 * keeps the folder. One whose folder or film file is gone (`missing`) can be located or removed from the list.
 *
 * A folder is picked with the app's own dialog where there is an app (lib/host.ts `folders`), else with Studio's
 * folder browser; one without a film is opened only once the person agrees to start a film in it.
 *
 *   GET /api/projects → { projects }; POST /api/projects { name } | { path } → { project };
 *   PATCH /api/projects/:id { name } → { project } (renames the folder); DELETE /api/projects/:id (to the Trash);
 *   the list's folders: see lib/project-folders.ts
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { Loader2, X } from 'lucide-react';
import { api, ApiError, LIBRARY_EVENT, type Project } from '@/api';
import { recycleRefusalOf, recycleRefusalWords, type RecycleRefusal } from '@/lib/recycle';
import { useT } from '@/i18n';
import { folderApi, folderCounts, folderTrail, newProjectIn, type ProjectFolder } from '@/lib/project-folders';
import { stillThere } from '@/lib/project-delete';
import { studioHost } from '@/lib/host';
import { SourceError, sourcesApi, type Example } from '@/lib/project-sources';
import { LIST_WAIT_MS, within } from '@/lib/projects-page';
import { readLastSubtitleStyle } from '@/lib/subtitles';
import { ConfirmDialog } from './ConfirmDialog';
import { ProjectsView, type LibraryProject } from './ProjectsView';
import { FolderBrowserDialog, GitHubDialog } from './ProjectSources';
import { ExamplesGallery, type ExamplePart } from './ExamplesGallery';
import { ProjectCoverContext, posterUrl, useProjectCover } from './ProjectCover';
import { LARGE_DIALOG_SIZE, LARGE_DIALOG_SURFACE } from './dialog-chrome';
import resourceStyles from './ProjectsView.module.css';
import { RecycleBinView } from './RecycleBinView';
import { ProjectsSidebar } from './ProjectsSidebar';
import { SidePageBar, SidePageFrame, SidePageHead, SidePageSteps } from './SidePage';
import { NewProjectButton, ProjectStarts, type ProjectStartWays } from './ProjectStarts';
import sideStyles from './ProjectsSidebar.module.css';
import { openOn } from '@/lib/workbench-start';
import { sideHistory } from '@/lib/side-history';
import { readResourceView, RESOURCE_VIEW_KEY, type ResourceView } from '@/lib/resource-center';

/** The desktop projects page's own way of showing them (its covers medium until the person picks another). */
const PROJECTS_PAGE_VIEW_KEY = 'openfilm.projects-page.view';
function readProjectsPageView(): ResourceView {
  try {
    const kept = localStorage.getItem(PROJECTS_PAGE_VIEW_KEY);
    return kept === 'small' || kept === 'medium' || kept === 'large' || kept === 'list' ? kept : 'medium';
  } catch { return 'medium'; }
}


/* each card's picture: its own cover, else the film's middle frame, drawn by Studio (cached until film.html changes);
   none for a project whose folder is gone (its card shows its color) */
const posterOf = (p: LibraryProject) => (p.missing ? undefined : posterUrl(p));

/*
 * The list as last read, kept on this computer (every tab's page, and the next launch, reads it): the projects show at
 * once, as a local app's do, and are read afresh under it (a project gone or added since shows a moment later).
 */
const LIST_KEY = 'openfilm.projects.list';
function keptList(): { projects: Project[]; folders: ProjectFolder[] } | null {
  try {
    const kept = JSON.parse(localStorage.getItem(LIST_KEY) ?? 'null') as { projects?: unknown; folders?: unknown } | null;
    return kept && Array.isArray(kept.projects) && Array.isArray(kept.folders) ? { projects: kept.projects as Project[], folders: kept.folders as ProjectFolder[] } : null;
  } catch { return null; }
}
function keepList(projects: Project[], folders: ProjectFolder[]): void {
  try { localStorage.setItem(LIST_KEY, JSON.stringify({ projects, folders })); } catch { /* full or private: read each time */ }
}

function useProjectLibrary(open: boolean) {
  const t = useT();
  const [kept] = React.useState(keptList);
  const [projects, setProjects] = React.useState<LibraryProject[]>(() => (kept?.projects ?? []).map((p) => ({ ...p, poster: posterOf(p) })));
  const [folders, setFolders] = React.useState<ProjectFolder[]>(() => kept?.folders ?? []);
  const [loaded, setLoaded] = React.useState(Boolean(kept));
  /** the list could not be read (Studio refused, or did not answer in time): said, with a way to try again */
  const [loadFailed, setLoadFailed] = React.useState(false);
  const [tries, setTries] = React.useState(0);
  const [error, setError] = React.useState<string | null>(null);
  const listRevision = React.useRef(0);
  const errorTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(() => () => { if (errorTimer.current) clearTimeout(errorTimer.current); }, []);

  const flash = React.useCallback((message: string) => {
    setError(message);
    if (errorTimer.current) clearTimeout(errorTimer.current);
    errorTimer.current = setTimeout(() => setError(null), 4000);
  }, []);

  /* Read on open and when coming back to it (focus, shown again), as returning from Finder. External changes need no
     app restart, and a slow refresh never overlaps the next one or hides the list already shown. Opening a card
     checks that project again (openListed). */
  React.useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    let loading = false;
    setLoadFailed(false);
    const refresh = () => {
      if (!alive || loading) return;
      loading = true;
      const revision = listRevision.current;
      void Promise.all([within(api.projects(), LIST_WAIT_MS), within(folderApi.list(), LIST_WAIT_MS)]).then(
        ([list, folderList]) => {
          if (!alive) return;
          keepList(list, folderList);
          if (revision === listRevision.current) setProjects(list.map((p) => ({ ...p, poster: posterOf(p) })));
          setFolders(folderList);
          setLoaded(true);
          setLoadFailed(false);
        },
        () => { if (alive) setLoadFailed(true); },
      ).finally(() => { loading = false; });
    };
    const visible = () => { if (document.visibilityState === 'visible') refresh(); };
    refresh();
    window.addEventListener('focus', visible);
    document.addEventListener('visibilitychange', visible);
    return () => { alive = false; window.removeEventListener('focus', visible); document.removeEventListener('visibilitychange', visible); };
  }, [open, tries]);
  const retryLoad = React.useCallback(() => setTries((n) => n + 1), []);

  const reloadFolders = React.useCallback(() => {
    const revision = listRevision.current;
    void folderApi.list().then(setFolders, () => {});
    /* a card keeps the picture it shows, unless its cover changed meanwhile (from the editor, or another window) */
    void api.projects().then((list) => {
      if (revision !== listRevision.current) return;
      setProjects((cur) => list.map((p) => {
        const shown = cur.find((c) => c.id === p.id);
        return { ...p, poster: shown && shown.cover === p.cover ? shown.poster ?? posterOf(p) : posterOf(p) };
      }));
    }, () => {});
  }, []);

  /** A project's cover set or taken off (null): its card asks for its picture again. */
  const coverChanged = React.useCallback((id: string, cover: number | null) => {
    setProjects((list) => list.map((p) => {
      if (p.id !== id) return p;
      const next = { ...p, cover: cover ?? undefined };
      return { ...next, poster: posterOf(next) };
    }));
  }, []);
  /* the library moved (Settings): its projects, where they are now */
  React.useEffect(() => {
    if (!open) return undefined;
    window.addEventListener(LIBRARY_EVENT, reloadFolders);
    return () => window.removeEventListener(LIBRARY_EVENT, reloadFolders);
  }, [open, reloadFolders]);

  /**
   * How many of `ids` an agent is working in right now, read afresh (an agent may have started or finished since the
   * list was read); each card's mark follows.
   */
  async function workingIn(ids: string[]): Promise<number> {
    const list = await api.projects().catch(() => null);
    if (!list) return 0;
    const now = new Map(list.map((p) => [p.id, Boolean(p.working)]));
    setProjects((cur) => cur.map((p) => (now.has(p.id) && Boolean(p.working) !== now.get(p.id) ? { ...p, working: now.get(p.id) } : p)));
    return ids.filter((id) => now.get(id)).length;
  }

  /** What to say when an agent is working in `n` of the projects asked to be deleted (`of` of them). */
  const agentRunning = (n: number, of: number) => (n === 1 && of === 1 ? t('projects.agentRunningDelete') : t('projects.agentRunningDeleteMany').replace('{n}', String(n)));

  async function removeFromList(ids: string[]) {
    const results = await Promise.allSettled(ids.map((id) => api.unlistProject(id)));
    const removed = new Set(ids.filter((_, index) => results[index]?.status === 'fulfilled'));
    if (removed.size) {
      listRevision.current++;
      setProjects((list) => list.filter((p) => !removed.has(p.id)));
    }
    if (removed.size < ids.length) flash(t('projects.removeFromListFailed'));
  }

  /** Delete projects (their folders go to the Trash), optimistically; the ones that fail come back. Returns the ids deleted. */
  async function deleteProjects(ids: string[]): Promise<Set<string>> {
    const before = projects;
    const drop = new Set(ids);
    setProjects((list) => list.filter((p) => !drop.has(p.id)));
    /* null: deleted; else why not ('agent-running': an agent started in it since the list was read) */
    /* `lost`: no answer came (the request was cut off, as when the page showing one of them leaves it) */
    /* `kept` (Windows): the Recycle Bin would not take its folder, so it stays where it is, and the person hears why */
    const results = await Promise.all(ids.map((id) => api.deleteProject(id).then(() => null, (e: unknown) => ({
      id, working: e instanceof ApiError && e.body.code === 'agent-running', lost: !(e instanceof ApiError),
      kept: e instanceof ApiError ? recycleRefusalOf(e.body) : null,
    }))));
    /* the ones still on the list (lib/project-delete): one gone already, or whose lost answer was a delete, was deleted */
    const failed = await stillThere(results.filter((r): r is { id: string; working: boolean; lost: boolean; kept: RecycleRefusal | null } => r !== null),
      () => api.projects().then((list) => list.map((p) => p.id)));
    if (failed.length) {
      const back = new Set(failed.map((f) => f.id));
      setProjects((list) => [...list, ...before.filter((p) => back.has(p.id)).map((p) => (failed.find((f) => f.id === p.id)?.working ? { ...p, working: true } : p))]);
      const working = failed.filter((f) => f.working).length;
      const kept = failed.find((f) => f.kept)?.kept;
      flash(working ? agentRunning(working, ids.length) : kept ? recycleRefusalWords(t, kept) : t('project.deleteFailed'));
    }
    const gone = new Set(failed.map((f) => f.id));
    return new Set(ids.filter((id) => !gone.has(id)));
  }

  async function createFolder(name: string, parentId: string | null = null): Promise<ProjectFolder | null> {
    try {
      const folder = await folderApi.create(name, parentId);
      setFolders((list) => [...list, folder]);
      return folder;
    } catch {
      return null;
    }
  }

  /** A folder into another (null: the top level), with what it holds. */
  function moveFolder(id: string, parentId: string | null) {
    setFolders((list) => list.map((f) => (f.id === id ? { ...f, parentId: parentId ?? undefined } : f)));
    folderApi.moveFolder(id, parentId).then(
      (folder) => setFolders((list) => list.map((f) => (f.id === id ? folder : f))),
      () => reloadFolders(),
    );
  }

  function renameFolder(id: string, name: string) {
    setFolders((list) => list.map((f) => (f.id === id ? { ...f, name } : f)));
    folderApi.rename(id, name).then(
      (folder) => setFolders((list) => list.map((f) => (f.id === id ? folder : f))),
      () => reloadFolders(),
    );
  }

  function moveProject(projectId: string, folderId: string | null) {
    setProjects((list) => list.map((p) => (p.id === projectId ? { ...p, folderId: folderId ?? undefined } : p)));
    folderApi.move(projectId, folderId).catch(() => reloadFolders());
  }

  /**
   * Delete a folder and the projects in it: the folder leaves the list, then each project is
   * deleted as one is (its folder to the Trash). A project that fails stays, at the top level. Returns the ids deleted.
   */
  async function deleteFolder(folder: ProjectFolder): Promise<Set<string>> {
    /* the folders inside it go with it */
    const gone = new Set([folder.id, ...folders.filter((f) => folderTrail(folders, f.id).some((up) => up.id === folder.id)).map((f) => f.id)]);
    setFolders((list) => list.filter((f) => !gone.has(f.id)));
    let inside: string[];
    try {
      inside = await folderApi.remove(folder.id);
    } catch {
      flash(t('project.deleteFailed'));
      reloadFolders();
      return new Set();
    }
    setProjects((list) => list.map((p) => (p.folderId && gone.has(p.folderId) ? { ...p, folderId: undefined } : p)));
    return deleteProjects(inside);
  }

  async function renameProject(id: string, name: string) {
    const before = projects;
    setProjects((list) => list.map((p) => (p.id === id ? { ...p, name } : p)));
    try {
      const renamed = await api.rename(id, name);
      /* the server cleans the name for the file system: show what the folder is really called */
      setProjects((list) => list.map((p) => (p.id === id ? { ...p, ...renamed } : p)));
      /* its tab says the new name, also while that tab has no page to say it */
      const tab = (await studioHost?.tabs?.list().catch(() => null))?.tabs.find((x) => x.projectId === id);
      if (tab) void studioHost?.tabs?.retitle?.(tab.id, renamed.name);
    } catch (e) {
      setProjects(before);
      /* a name that is taken: retrying can't help, so the message says what to do instead */
      flash(e instanceof ApiError && e.body.code === 'agent-running' ? t('projects.agentRunningRename')
        : e instanceof ApiError && e.body.code === 'export-running' ? t('projects.exportRunningRename')
        : e instanceof ApiError && e.body.code === 'folder-busy' ? t('projects.folderBusyRename')
        : e instanceof ApiError && e.status === 409 ? t('projects.renameTaken').replace('{name}', name.trim()) : t('project.renameFailed'));
    }
  }

  return { projects, folders, loaded, loadFailed, retryLoad, error, flash, reload: reloadFolders, agentRunning, workingIn, removeFromList, deleteProjects, renameProject, createFolder, renameFolder, moveFolder, moveProject, deleteFolder, coverChanged };
}

/** The resource center's project, asset-library, and example views, picked in its sidebar. */
export type LauncherView = 'projects' | 'examples' | 'recycle';

/** How long the projects window waits for the tab it opened to cover it before it closes anyway. */
const COVER_WAIT_MS = 4000;


export function ProjectsPopover({
  open,
  currentProjectId,
  onOpen,
  onCurrentRemoved,
  onClose,
  examples,
  onUseCanvas, coverFromFrame, embedded = false, standalone = false,
}: {
  embedded?: boolean;
  standalone?: boolean;
  coverFromFrame?: () => void;
  open: boolean;
  /** The project open in the editor ("" when none: Studio has no project to show, and this window is all there is). */
  currentProjectId: string;
  /**
   * Go to this project. The popover shows "Opening project" until `currentProjectId` changes, then closes; picking
   * the project already open just closes it.
   */
  onOpen: (projectId: string) => void;
  /** The project open in the editor was deleted: leave it (its API answers 404 from now on). */
  onCurrentRemoved: () => void;
  /** Missing: the window cannot be closed (there is no project behind it). */
  onClose?: () => void;
  /** open on the examples (the app's chat asked for them), and on this one's page */
  examples?: { example?: string };
  /** over a film: an example's canvas laid down on its own */
  onUseCanvas?: (example: Example) => void;
}) {
  const t = useT();
  const lib = useProjectLibrary(open);
  const { flash } = lib;
  const cover = useProjectCover(lib.coverChanged, React.useCallback(() => flash(t('projects.coverFailed')), [flash, t]));
  /* each time it opens: the projects (the examples are a project tab away), or the examples when asked for */
  const [view, setView] = React.useState<LauncherView>('projects');
  React.useLayoutEffect(() => {
    if (!open || embedded) return;
    const previous = document.activeElement as HTMLElement | null;
    return () => { if (previous?.isConnected) previous.focus({ preventScroll: true }); };
  }, [open, embedded]);
  /* how the projects are shown: the desktop page keeps its own, medium covers until the person picks another */
  const viewKey = embedded ? PROJECTS_PAGE_VIEW_KEY : RESOURCE_VIEW_KEY;
  const [display, setDisplay] = React.useState<ResourceView>(() => (embedded ? readProjectsPageView() : readResourceView()));
  const [projectNavigation, setProjectNavigation] = React.useState({ folderId: null as string | null, seq: 0 });
  const navigateProjects = (folderId: string | null = null) => { setProjectNavigation(old => ({ folderId, seq: old.seq + 1 })); setView('projects'); };
  /* the folder looked at (told by the projects), for the sidebar pages' one history */
  const [folderShown, setFolderShown] = React.useState<string | null>(null);
  React.useLayoutEffect(() => {
    if (!open) return;
    if (examples && !embedded) { setView('examples'); return; }
    /* opened by Back or Forward: where it was then */
    const back = embedded ? sideHistory.pending('projects') : null;
    navigateProjects(back?.folder ?? null);
    if (back?.bin) setView('recycle');
  }, [open, Boolean(examples), examples?.example]);
  React.useEffect(() => {
    if (open && embedded) sideHistory.here({ page: 'projects', folder: view === 'recycle' ? null : folderShown, bin: view === 'recycle' });
  }, [open, embedded, view, folderShown]);
  React.useEffect(() => (open && embedded ? sideHistory.register('projects', (spot) => {
    if (spot.page !== 'projects') return;
    navigateProjects(spot.folder);
    if (spot.bin) setView('recycle');
  }) : undefined), [open, embedded]);
  React.useEffect(() => { try { localStorage.setItem(viewKey, display); } catch { /* private window */ } }, [display, viewKey]);
  const [pendingDelete, setPendingDelete] = React.useState<string[] | null>(null);
  const [pendingFolder, setPendingFolder] = React.useState<ProjectFolder | null>(null);
  const [pendingBatch, setPendingBatch] = React.useState<{ projectIds: string[]; folders: ProjectFolder[] } | null>(null);
  const [busy, setBusy] = React.useState<'creating' | 'opening' | 'duplicating' | null>(null);
  /* Studio's folder browser (no app to pick folders), "Get from GitHub", and a folder without a film to start one in */
  const [browser, setBrowser] = React.useState<{ mode: 'open' } | { mode: 'locate'; project: LibraryProject } | null>(null);
  const [github, setGithub] = React.useState<{ url?: string; start?: boolean; title?: string } | null>(null);
  const [askStart, setAskStart] = React.useState<string | null>(null);
  const close = React.useCallback(() => onClose?.(), [onClose]);

  React.useEffect(() => {
    if (!open || embedded) return undefined;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && !pendingDelete && !pendingFolder && !pendingBatch && !askStart) close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, embedded, close, pendingDelete, pendingFolder, pendingBatch, askStart]);

  const go = (projectId: string, kind: 'creating' | 'opening') => {
    /* the project already open: nowhere to go, and an "Opening" that would never end */
    if (embedded) { setBusy(null); onOpen(projectId); return; }
    if (projectId === currentProjectId) { close(); return; }
    /* with tabs it opens in its own tab, not this page: this window stays until that tab covers it (closed first, the
       page behind would show for a moment), then it is done here; a few seconds at most */
    const tabs = studioHost?.tabs;
    if (tabs) {
      setBusy(kind);
      let stop = () => {};
      const timer = setTimeout(() => done(), COVER_WAIT_MS);
      const done = () => { stop(); clearTimeout(timer); setBusy(null); close(); };
      stop = tabs.onCovered?.(done) ?? (() => {});
      onOpen(projectId);
      return;
    }
    setBusy(kind);
    onOpen(projectId);
  };

  /** The card may have gone since the last refresh: check before opening a tab or entering the editor. */
  async function openListed(project: LibraryProject) {
    if (project.missing) { lib.flash(t(project.missingReason === 'film' ? 'projects.missingFilmOpen' : 'projects.missingOpen')); return; }
    setBusy('opening');
    try {
      const { project: current } = await within(api.opened(project.id), LIST_WAIT_MS);
      if (current.missing) {
        setBusy(null);
        lib.retryLoad();
        lib.flash(t(current.missingReason === 'film' ? 'projects.missingFilmOpen' : 'projects.missingOpen'));
        return;
      }
      go(project.id, 'opening');
    } catch (e) {
      setBusy(null);
      lib.retryLoad();
      lib.flash(e instanceof ApiError && (e.status === 404 || e.status === 410)
        ? t(e.body.code === 'missing-film' ? 'projects.missingFilmOpen' : 'projects.missingOpen')
        : t('projects.openFolderFailed').replace('{error}', e instanceof Error ? e.message : String(e)));
    }
  }
  /* closed: nothing in progress shows when it opens again */
  React.useEffect(() => { if (!open) setBusy(null); }, [open]);
  /* another project opened: done */
  const latestClose = React.useRef(close);
  latestClose.current = close;
  const wasOpen = React.useRef(open);
  wasOpen.current = open;
  const shownFor = React.useRef(currentProjectId);
  React.useEffect(() => {
    if (shownFor.current === currentProjectId) return;
    shownFor.current = currentProjectId;
    setBusy(null);
    if (wasOpen.current) latestClose.current();
  }, [currentProjectId]);

  /**
   * A new project in `folderId` (null: the top level), named as Studio names it (Untitled, Untitled 2…), opened at once:
   * it is renamed later. `workbench`: the one it opens on.
   */
  async function newProject(folderId: string | null, workbench?: 'edit' | 'canvas') {
    setBusy('creating');
    try {
      const project = await newProjectIn(folderId, { create: () => api.newProject(t('project.untitled'), readLastSubtitleStyle() ?? undefined), move: folderApi.move });
      if (workbench) openOn(project.id, workbench);
      go(project.id, 'creating');
    } catch {
      setBusy(null);
      lib.flash(t('projects.localProjectFailed'));
    }
  }

  async function duplicateProject(project: LibraryProject) {
    if (busy) return;
    setBusy('duplicating');
    try {
      const name = t('projects.duplicateName').replace('{name}', () => project.name);
      const copy = await api.duplicateProject(project.id, name);
      go(copy.id, 'opening');
    } catch (e) {
      setBusy(null);
      if (e instanceof ApiError && (e.status === 404 || e.status === 410)) lib.retryLoad();
      lib.flash(t('projects.duplicateFailed').replace('{error}', () => message(e)));
    }
  }

  const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

  /**
   * Open a folder as a project: the one dropped, else the one the app asks the person for, else (no app) Studio's
   * folder browser.
   */
  async function openFolder(path?: string) {
    if (!path && !studioHost?.folders) { setBrowser({ mode: 'open' }); return; }
    const folder = path ?? await studioHost?.folders?.pick();
    if (!folder) return;
    try {
      await openPicked(folder, false);
    } catch (e) {
      lib.flash(t('projects.openFolderFailed').replace('{error}', message(e)));
    }
  }

  /**
   * A folder picked: opened when it holds a film; one without is asked about first (`start`: the person already chose
   * to start a film there). Throws what to say.
   */
  async function openPicked(folder: string, start: boolean) {
    let project: { id: string };
    setBusy('opening');
    try {
      project = start ? await api.openFolder(folder) : await sourcesApi.openExisting(folder);
    } catch (e) {
      setBusy(null);
      if (e instanceof SourceError && e.code === 'no-film') { setAskStart(folder); return; }
      if (e instanceof SourceError && e.code === 'not-found') throw new Error(t('projects.browse.error.notFound'));
      throw e;
    }
    setBrowser(null);
    go(project.id, 'opening');
  }

  /** A project whose folder is gone, pointed at the folder it is in now: the app's dialog, else Studio's browser. */
  async function locate(project: LibraryProject) {
    if (!studioHost?.folders) { setBrowser({ mode: 'locate', project }); return; }
    const folder = await studioHost.folders.pick();
    if (!folder) return;
    try {
      await locateTo(project, folder);
    } catch (e) {
      lib.flash(t('projects.locateFailed').replace('{error}', message(e)));
    }
  }

  async function locateTo(project: LibraryProject, folder: string) {
    try {
      await sourcesApi.locate(project.id, folder);
    } catch (e) {
      if (e instanceof SourceError && e.code === 'no-film') throw new Error(t('projects.locateNoFilm'));
      throw e;
    }
    setBrowser(null);
    lib.reload();
  }

  /* a folder dropped on the list is opened (where the app can tell where it is) */
  const folderOf = (e: React.DragEvent) => [...e.dataTransfer.items].find((item) => item.webkitGetAsEntry()?.isDirectory)?.getAsFile() ?? null;
  const onDragOver = (e: React.DragEvent) => {
    if (studioHost?.folders && e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }
  };
  const onDrop = (e: React.DragEvent) => {
    if (!studioHost?.folders) return;
    e.preventDefault();
    const file = folderOf(e);
    const path = file ? studioHost.folders.pathOf(file) : '';
    if (path) void openFolder(path);
    else lib.flash(t('projects.dropFolder'));
  };

  if (!open) return null;

  /* unavailable projects only leave the list; any remaining files stay on disk */
  const pendingMissing = (pendingDelete ?? []).filter((id) => lib.projects.find((p) => p.id === id)?.missing).length;
  const onlyMissing = pendingDelete != null && pendingMissing === pendingDelete.length;
  const deleteTitle = !pendingDelete ? ''
    : onlyMissing ? t('projects.removeTitle')
      : pendingDelete.length > 1 ? t('confirm.deleteManyTitle').replace('{n}', String(pendingDelete.length)) : t('confirm.deleteTitle');
  const deleteDesc = !pendingDelete ? ''
    : onlyMissing ? t('projects.removeDesc')
      : `${t(pendingDelete.length > 1 ? 'confirm.deleteManyDesc' : 'confirm.deleteDesc')}${pendingMissing ? ` ${t('projects.removeAlso')}` : ''}`;
  /* what deleting it takes: its projects and those of the folders inside it */
  const folderHeld = pendingFolder ? (folderCounts(lib.projects, lib.folders)[pendingFolder.id] ?? 0) : 0;

  /* the examples in the project tab (alone while the projects have not been read) */
  const gallery = (
    <ExamplesGallery
      key={examples?.example ?? ''}
      heading={null}
      embedded
      {...(examples?.example ? { initial: examples.example } : {})}
      onStart={(example) => setGithub({ url: example.url, start: true, title: example.title })}
      /* over a film: the example pointed at in its chat, for the agent to follow (as the Community does) */
      {...(currentProjectId && studioHost?.refer ? { onReference: (example: Example, part: ExamplePart) => {
        void sourcesApi.exampleFolder(example.id).catch(() => {});
        studioHost?.refer?.({
          kind: 'example', id: example.id, title: example.title, url: example.url, ...(example.description ? { description: example.description } : {}),
          ...(part ? { start: part.from, end: part.to, ...(part.segment ? { segment: part.segment } : {}) } : {}),
        });
        onClose?.();
      } } : {})}
      {...(currentProjectId && onUseCanvas ? { onUseCanvas } : {})}
      /* over a film: how it was made, asked in its chat */
      {...(currentProjectId && studioHost?.ask ? { onExplain: (example: Example, canvas: boolean) => {
        void sourcesApi.exampleFolder(example.id).catch(() => {});
        studioHost?.ask?.({
          text: t(canvas ? 'gallery.explainAskCanvas' : 'gallery.explainAsk'),
          refs: [{ kind: 'example', id: example.id, title: example.title, url: example.url, ...(example.description ? { description: example.description } : {}), ...(canvas ? { canvas: true } : {}) }],
        });
        onClose?.();
      } } : {})}
    />
  );

  /* in the desktop sidebar's page: the page's frame (components/SidePage), whose bar the projects draw (ProjectsView);
     the ways to start are New's menu at the bar's end, and the cards of the empty page (ProjectStarts) */
  const framed = (node: React.ReactNode) => !embedded ? node : (
    <SidePageFrame kind="projects" data={{ 'data-projects-page': '' }}>{node}</SidePageFrame>
  );
  const ways: ProjectStartWays = {
    busy: busy !== null, onNew: () => void newProject(null, 'edit'), onCanvas: () => void newProject(null, 'canvas'),
    onFolder: () => void openFolder(), onGitHub: () => setGithub({}),
  };

  const content = (
    <>
      {!embedded && <div className="fixed inset-0 z-[10040] bg-black/60" onMouseDown={close} />}
      <div
        role={embedded ? 'region' : 'dialog'}
        aria-label={t('resourceCenter.title')}
        aria-modal={embedded ? undefined : true}
        className={embedded ? 'relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden' : `${resourceStyles.dialog} fixed left-1/2 top-1/2 z-[10050] flex ${LARGE_DIALOG_SIZE} -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden ${LARGE_DIALOG_SURFACE}`}
        onDragOver={onDragOver}
        onDrop={onDrop}
      >
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
          {cover.picker}
          {framed(<div className={`${resourceStyles.resourceFrame}${standalone ? ` ${resourceStyles.standalone}` : ''}`}>
            {!embedded && <ProjectsSidebar
              place={view === 'recycle' ? 'projects' : view}
              onPlace={(place) => (place === 'projects' ? navigateProjects(null) : setView(place))}
              onStart={(workbench) => void newProject(null, workbench)}
              starting={busy !== null}
              showAccount={!standalone}
            />}
            <div className={resourceStyles.resourceContent}>
          {/* OpenFilm's recycle bin (the projects' toolbar opens it): back to the projects from it */}
          {view === 'recycle' ? <RecycleBinView onBack={() => setView('projects')} onClose={onClose} onRestored={lib.retryLoad} /> : (
            <>
              {/* the place's name and the way out of the window */}
              {!embedded && <header className={sideStyles.pageHead}>
                <h2>{t(view === 'examples' ? 'projects.sideExamples' : 'projects.sideProjects')}</h2>
                <span className={sideStyles.pageTools}>
                  {onClose ? <button type="button" className={sideStyles.pageClose} aria-label={t('project.close')} onClick={onClose}><X size={17} /></button> : null}
                </span>
              </header>}
              {view === 'examples' ? gallery : null}
              {lib.loaded ? (
            <ProjectCoverContext.Provider value={cover.actions}>
              <ProjectsView
                {...(embedded ? { firstStarts: <ProjectStarts {...ways} />, barEnd: <NewProjectButton {...ways} />, onFolder: setFolderShown } : {})}
                shown={view === 'projects'}
                onBin={() => setView('recycle')}
                  display={display} onDisplay={setDisplay} navigation={projectNavigation}
                projects={lib.projects}
                creating={busy !== null}
                onNewProject={(folderId) => void newProject(folderId)}
                onOpenFolder={() => void openFolder()}
                onGetFromGitHub={() => setGithub({})}
                coverFromFrame={coverFromFrame ? { projectId: currentProjectId, run: coverFromFrame } : undefined}
                onLocate={(project) => void locate(project)}
                /* presence is checked again before opening the editor */
                onOpen={(project) => { void openListed(project); }}
                onRename={(projectId, name) => void lib.renameProject(projectId, name)}
                onDuplicate={(project) => void duplicateProject(project)}
                onRemoveFromList={(ids) => void lib.removeFromList(ids)}
                /* an agent working in one: said at once, before asking (the server refuses it too) */
                onDelete={(ids) => void lib.workingIn(ids).then((working) => {
                  if (working) lib.flash(lib.agentRunning(working, ids.length));
                  else setPendingDelete(ids);
                })}
                onDeleteItems={(projectIds, folderIds) => {
                  const selectedFolders = lib.folders.filter(f => folderIds.includes(f.id));
                  const held = new Set(lib.folders.filter(f => folderTrail(lib.folders, f.id).some(up => folderIds.includes(up.id))).map(f => f.id));
                  const allIds = [...new Set([...projectIds, ...lib.projects.filter(p => p.folderId && held.has(p.folderId)).map(p => p.id)])];
                  void lib.workingIn(allIds).then(working => {
                    if (working) lib.flash(lib.agentRunning(working, allIds.length));
                    else setPendingBatch({ projectIds, folders: selectedFolders });
                  });
                }}
                folders={lib.folders}
                onCreateFolder={lib.createFolder}
                onRenameFolder={lib.renameFolder}
                onDeleteFolder={(folder) => {
                  const held = new Set(lib.folders.filter(f => folderTrail(lib.folders, f.id).some(up => up.id === folder.id)).map(f => f.id));
                  const inside = lib.projects.filter((p) => p.folderId && held.has(p.folderId)).map((p) => p.id);
                  void lib.workingIn(inside).then((working) => {
                    if (working) lib.flash(lib.agentRunning(working, inside.length));
                    else setPendingFolder(folder);
                  });
                }}
                onMoveToFolder={lib.moveProject}
                onMoveFolder={lib.moveFolder}
              />
              </ProjectCoverContext.Provider>
              ) : view !== 'projects' ? null : <>{embedded ? (
                /* the page's head while the projects are read (they draw it once they are) */
<>
                  <SidePageBar><SidePageSteps /><nav className="side-page-way"><span aria-current="page">{t('projects.sideProjects')}</span></nav></SidePageBar>
                  <SidePageHead title={<span>{t('projects.sideProjects')}</span>} note={t('desktopNavigation.projectsNote')} />
                </>
              ) : null}{lib.loadFailed ? (
                <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-3 text-[13px] text-[var(--text-muted)]">
                  {t('projects.loadFailed')}
                  <button
                    type="button"
                    onClick={lib.retryLoad}
                    className="h-8 rounded-lg bg-[var(--bg-field)] px-3 text-[12.5px] font-medium text-[var(--text)] transition hover:bg-[var(--bg-hover)]"
                  >
                    {t('projects.loadRetry')}
                  </button>
                </div>
              ) : (
                <div className="flex flex-1 items-center justify-center text-[var(--text-muted)]">
                  <Loader2 size={18} className="animate-spin" />
                </div>
              )}</>}
            </>
          )}
            </div>
          </div>)}
        </div>
        {busy ? (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-[var(--bg-panel)]/70">
            <div className="flex items-center gap-2 rounded-lg bg-[var(--bg-raised)] px-4 py-3 text-sm shadow-lg">
              <Loader2 size={16} className="animate-spin" />{t(busy === 'creating' ? 'projects.creating' : busy === 'duplicating' ? 'projects.duplicating' : 'projects.opening')}
            </div>
          </div>
        ) : null}
        {lib.error ? (
          <div role="alert" className="pointer-events-none absolute bottom-4 left-1/2 z-30 -translate-x-1/2 rounded-full border border-[var(--err)]/40 bg-[var(--bg-raised)] px-4 py-2 text-[12.5px] font-medium text-[var(--err)] shadow-[var(--shadow-lg)]">
            {lib.error}
          </div>
        ) : null}
      </div>
      <ConfirmDialog
        open={!!pendingDelete}
        title={deleteTitle}
        description={deleteDesc}
        confirmLabel={onlyMissing ? t('projects.removeFromList') : t('confirm.delete')}
        cancelLabel={t('confirm.cancel')}
        danger={!onlyMissing}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          const ids = pendingDelete;
          setPendingDelete(null);
          if (!ids) return;
          void lib.deleteProjects(ids).then((deleted) => {
            /* their tabs close together, this page's own among them */
            if (deleted.size) void studioHost?.tabs?.gone?.([...deleted]);
            if (deleted.has(currentProjectId)) onCurrentRemoved();
          });
        }}
      />
      {browser ? (
        <FolderBrowserDialog
          mode={browser.mode}
          title={browser.mode === 'locate' ? t('projects.locateTitle').replace('{name}', browser.project.name) : t('projects.browse.title')}
          subtitle={browser.mode === 'locate' ? browser.project.path : undefined}
          onPick={(path, start) => (browser.mode === 'locate' ? locateTo(browser.project, path) : openPicked(path, start))}
          onClose={() => setBrowser(null)}
        />
      ) : null}
      {github ? (
        <GitHubDialog
          url={github.url}
          start={github.start}
          title={github.title}
          onDone={(projectId) => { setGithub(null); go(projectId, 'opening'); }}
          onClose={() => setGithub(null)}
        />
      ) : null}
      <ConfirmDialog
        open={!!askStart}
        title={t('projects.startFilmTitle')}
        description={t('projects.startFilmDesc').replace('{name}', (askStart ?? '').split(/[\\/]/).filter(Boolean).pop() ?? '')}
        confirmLabel={t('projects.startFilm')}
        cancelLabel={t('confirm.cancel')}
        onCancel={() => setAskStart(null)}
        onConfirm={() => {
          const folder = askStart;
          setAskStart(null);
          if (folder) void openPicked(folder, true).catch((e) => lib.flash(t('projects.openFolderFailed').replace('{error}', message(e))));
        }}
      />
      <ConfirmDialog
        open={!!pendingFolder}
        title={pendingFolder ? `${t('projects.deleteFolder')} · ${pendingFolder.name}` : ''}
        description={t(folderHeld === 0 ? 'projects.deleteFolderHintEmpty' : folderHeld === 1 ? 'projects.deleteFolderHintOne' : 'projects.deleteFolderHint').replace('{n}', String(folderHeld))}
        confirmLabel={t('confirm.delete')}
        cancelLabel={t('confirm.cancel')}
        danger
        onCancel={() => setPendingFolder(null)}
        onConfirm={() => {
          const folder = pendingFolder;
          setPendingFolder(null);
          if (!folder) return;
          void lib.deleteFolder(folder).then((deleted) => {
            if (deleted.size) void studioHost?.tabs?.gone?.([...deleted]);
            if (deleted.has(currentProjectId)) onCurrentRemoved();
          });
        }}
      />
      <ConfirmDialog
        open={!!pendingBatch}
        title={t('projectBrowser.deleteTitle')}
        description={t('projectBrowser.deleteDesc')}
        confirmLabel={t('confirm.delete')}
        cancelLabel={t('confirm.cancel')}
        danger
        onCancel={() => setPendingBatch(null)}
        onConfirm={() => {
          const batch = pendingBatch;
          setPendingBatch(null);
          if (!batch) return;
          void (async () => {
            const deleted = new Set<string>();
            // Independent roots only: nested selections are folded into their selected parent by ProjectsView.
            for (const folder of batch.folders) for (const id of await lib.deleteFolder(folder)) deleted.add(id);
            if (batch.projectIds.length) for (const id of await lib.deleteProjects(batch.projectIds)) deleted.add(id);
            if (deleted.size) void studioHost?.tabs?.gone?.([...deleted]);
            if (deleted.has(currentProjectId)) onCurrentRemoved();
          })();
        }}
      />
    </>
  );
  return embedded ? content : createPortal(content, document.body);
}
