/**
 * The project read by Studio's shell, with a workbench in the page or none: the project and its film as the folder
 * has them (or why they could not be read), and its files as the folder lists them, kept fresh by the folder's events.
 * A project that is gone is left. What a workbench draws from the film (its picture, film.html missing) it reads
 * itself from the same events; what it reads of the project again is put here with the operations this gives it.
 */
import * as React from 'react';
import { api, ApiError, projectEvents, type Listing, type ProjectRead } from '@/api';
import { leaveProject } from '@/lib/navigate';

/**
 * How long each read of the project is waited for, one after another. A read is quick (a few milliseconds), but a Studio
 * that is busy (an export, an agent's long turn, a large folder on a slow disk) can take seconds to answer; given up at
 * the first wait, the page was left with "signal timed out" and nothing else (2026-12-04, a person on Windows switching
 * conversations). So it is asked again, each time waiting longer, the loading screen saying so, and only Studio saying
 * the project cannot be read, or not answering for about a minute, is a failure, which can be tried again.
 */
const READ_WAITS = [8_000, 15_000, 35_000];

/** Studio did not answer in time, or could not be reached (starting again): not its answer about the project. */
const unanswered = (e: unknown) => !(e instanceof ApiError) && (e instanceof TypeError || (e instanceof DOMException && (e.name === 'TimeoutError' || e.name === 'AbortError')));

/**
 * `navigation`: whether its page is the one in front (lib/page-front; one behind leaves nothing when its project goes),
 * and whether it shows the Projects window. A deletion can arrive through the project event stream before the Projects
 * window gets its HTTP response.
 */
export function useProjectRead(projectId: string, navigation: { current: { front: boolean; projectsOpen: boolean } }) {
  /* how many times the project's files changed since it opened (see the folder's events below) */
  const [filesTick, setFilesTick] = React.useState(0);
  const [loaded, setLoaded] = React.useState<ProjectRead | null>(null);
  const [failure, setFailure] = React.useState<string | null>(null);
  /** the read is waited for longer than usual (`slow`), or Studio never answered it (`stuck`, with `failure`) */
  const [slow, setSlow] = React.useState(false);
  const [stuck, setStuck] = React.useState(false);
  /** how many times the person asked for the project to be read again, after it failed */
  const [attempt, setAttempt] = React.useState(0);
  const [rawListing, setRawListing] = React.useState<Listing | null>(null);
  /** the first read's answer, once it is taken (a workbench reads what film.html was then from it) */
  const [firstRead, setFirstRead] = React.useState<ProjectRead | null>(null);
  /* snapshots taken from elsewhere (adoptFilm): a first read answered after one of them is of an older film */
  const filmReads = React.useRef(0);

  /* A focus check must not displace a full read. An older answer can still arrive during cancellation. */
  const listing = React.useRef<AbortController | null>(null);
  const listFiles = React.useCallback(async (linksOnly = false) => {
    if (linksOnly && listing.current) return;
    listing.current?.abort();
    const request = new AbortController();
    listing.current = request;
    try {
      const next = await api.files(projectId, request.signal);
      if (request.signal.aborted) return;
      setRawListing((now) => linksOnly && JSON.stringify(now?.links ?? {}) === JSON.stringify(next.links ?? {}) ? now : next);
    } catch { /* keep the last listing until the next file event */ }
    finally { if (listing.current === request) listing.current = null; }
  }, [projectId]);
  /** Read the project and its film again (a version put back), and take what is read. */
  const readFilm = React.useCallback(() => {
    void api.read(projectId).then((f) => { setLoaded(f); }, () => {});
  }, [projectId]);
  /** A snapshot of the project read elsewhere (a page reconnecting): the film as first loaded stays, the project is read. */
  const adoptFilm = React.useCallback((latest: ProjectRead) => {
    filmReads.current += 1;
    setLoaded((current) => current?.doc ? current : latest);
    setFailure(null); setSlow(false); setStuck(false);
  }, []);
  /** The project read again after it failed: the loading screen until it is. */
  const readAgain = React.useCallback(() => { setFailure(null); setStuck(false); setSlow(false); setAttempt((n) => n + 1); }, []);

  /* ── the project, its film and its files ── */
  React.useEffect(() => {
    let live = true;
    const first = filmReads.current;
    const leaveIfShown = () => {
      const { front, projectsOpen } = navigation.current;
      if (front) leaveProject(projectsOpen ? '/projects' : '/');
      return front;
    };
    const read = (i: number) => api.read(projectId, AbortSignal.timeout(READ_WAITS[i]!)).then((l) => {
      if (!live || first !== filmReads.current) return;
      setLoaded(l); setFirstRead(l); setSlow(false);
    }, (e: Error) => {
      if (!live || first !== filmReads.current) return;
      /* not answered yet: asked again, waiting longer (READ_WAITS); not reached (Studio starting again): after a moment */
      if (unanswered(e) && i + 1 < READ_WAITS.length) {
        setSlow(true);
        setTimeout(() => { if (live && first === filmReads.current) void read(i + 1); }, e instanceof TypeError ? 2000 : 0);
        return;
      }
      setSlow(false);
      if (unanswered(e)) { setStuck(true); setFailure(e.message || 'Studio did not answer.'); return; }
      /* a project the list no longer has (deleted meanwhile, a tab of it opened again): gone, so this page leaves it */
      if (e instanceof ApiError && (e.status === 404 || e.status === 410) && leaveIfShown()) return;
      setFailure(e.message);
    });
    void read(0);
    void api.opened(projectId).catch(() => {});
    void listFiles();
    const stop = projectEvents(projectId, (event) => {
      /* deleted (here, in another tab, by an agent), or its folder gone: this page leaves it (with tabs, its tab closes) */
      if (event.type === 'gone') { leaveIfShown(); return; }
      /* renamed from another tab, or the projects list */
      if (event.type === 'project') {
        setLoaded(l => {
          if (!l || l.project.id !== event.project.id) return l;
          const outer = event.parent && l.outer?.id === event.parent.id ? { ...l.outer, name: event.parent.name } : l.outer;
          return { ...l, project: event.project, outer };
        });
        return;
      }
      if (event.type !== 'files') return;
      void listFiles();
      /* a page's picture depends on the files it loads (its styles, code, pictures): its thumbnails are asked again
         (the server answers an unchanged one in a word) */
      setFilesTick((n) => n + 1);
    });
    return () => { live = false; listing.current?.abort(); listing.current = null; stop(); };
  }, [projectId, listFiles, attempt, navigation]);

  return { loaded, setLoaded, failure, slow, stuck, readAgain, filesTick, rawListing, firstRead, listFiles, readFilm, adoptFilm };
}
