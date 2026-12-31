/**
 * The film as it is now, played here as Cut plays it: film.html followed by the film library's `useFilm` (each version
 * of it drawn behind the one shown, then shown whole; one that cannot be read keeps the last that could; a read that
 * failed made again; looked at again as the window comes back), its picture drawn again as the files it is made of
 * change, and footage this computer cannot play waited for until it has a copy it can.
 */
import * as React from 'react';
import { projectEvents, srcHitsAsset } from 'openfilm/studio';
import { useFrame } from 'openfilm/studio/react';
import {
  audioRepairOf, emptyFilm, exactRate, FILM, filmSrcIsStill, footageFps, isCoverPath, refreshCaptionTracks, soundVersions, useAgentWorking, useFilm, useFilmFiles, useFilmProblem,
  type Film, type PreviewHandle, type ProjectFilm,
} from '@openfilm/film/page';

/** How long the project's files stand still before the strip's pages are asked for again, ms. */
const PAGES_SETTLE_MS = 400;

/**
 * Whether the picture is left undrawn (the app sets it on the page: opened again after the picture took the page down),
 * until the person asks for it; `stop` is called as it is set.
 */
export function usePreviewPaused(stop: () => void): [boolean, () => void] {
  const [paused, setPaused] = React.useState(() => document.documentElement.hasAttribute('data-openfilm-preview-paused'));
  const stopNow = React.useRef(stop);
  stopNow.current = stop;
  React.useLayoutEffect(() => {
    const skip = () => { stopNow.current(); setPaused(true); };
    window.addEventListener('openfilm:preview-paused', skip);
    return () => window.removeEventListener('openfilm:preview-paused', skip);
  }, []);
  const resume = React.useCallback(() => {
    document.documentElement.removeAttribute('data-openfilm-preview-paused');
    setPaused(false);
    window.dispatchEvent(new CustomEvent('openfilm:preview-resumed'));
  }, []);
  return [paused, resume];
}

export function useLiveFilm(projectId: string, preview: React.RefObject<PreviewHandle | null>, { paused, ...words }: { paused: boolean; unreadable: string; changedMeanwhile: string }) {
  const frame = useFrame(projectId);
  const { adoptFilm, rawListing, facts, probeMedia, proxies, prefsTick } = frame;
  /* the project as the shell read it, with what the film library adds as it opens it: the film */
  const loaded = frame.loaded as ProjectFilm | null, firstRead = frame.firstRead as ProjectFilm | null;
  const working = useAgentWorking();

  /* film.html not in the folder: `none`, there is no film yet (an empty one is shown, and the first thing put in starts
     it); `gone`, it was there and went (an agent writes it again): the one shown stays until it is back */
  const [missing, setMissing] = React.useState<'none' | 'gone' | null>(null);
  const none = React.useRef(false);
  none.current = missing === 'none';
  const [firstSeen, setFirstSeen] = React.useState<typeof firstRead>(null);
  if (firstRead && firstRead !== firstSeen) {
    setFirstSeen(firstRead);
    none.current = Boolean(firstRead.filmMissing);
    setMissing(firstRead.filmMissing ? 'none' : null);
  }
  React.useEffect(() => projectEvents(projectId, (event) => {
    if (event.type === 'followed' && (event.file == null || event.file === FILM) && event.missing) setMissing((was) => (was === 'none' ? 'none' : 'gone'));
  }), [projectId]);

  const initial = React.useMemo(() => (loaded?.doc && loaded.value ? { value: loaded.value, rev: loaded.rev }
    : loaded?.filmMissing ? { value: emptyFilm(), rev: loaded.rev } : null), [loaded?.doc, loaded?.value, loaded?.rev, loaded?.filmMissing]);
  /** the film with every edit made here, at once */
  const now = React.useRef<Film | null>(initial?.value ?? null);
  const film = useFilm(projectId, initial, React.useCallback((value: Film, _kind: 'edit' | 'server', head?: string, presented?: boolean) => {
    now.current = value;
    if (!presented) preview.current?.update(value, head);
  }, [preview]), (latest) => {
    adoptFilm(latest);
    setMissing((was) => (!latest.filmMissing ? null : was === 'none' ? 'none' : 'gone'));
  }, { presentOnDraw: true, editUnavailable: words.unreadable, changedMeanwhile: words.changedMeanwhile, noFilmYet: () => none.current });
  now.current = film.film;
  const { candidate, present, showUndrawn } = film;

  /* why the picture could not draw the film: the film is shown all the same, its clips where film.html puts them */
  const [pictureError, setPictureError] = React.useState<string | null>(null);
  const pictureErrorRef = React.useRef(pictureError);
  pictureErrorRef.current = pictureError;
  React.useEffect(() => { if ((pictureError || paused) && candidate) showUndrawn(); }, [pictureError, paused, candidate, showUndrawn]);
  const revision = React.useMemo(() => (candidate ? { rev: candidate.rev, present: () => present(candidate) } : null), [candidate, present]);

  /* ── its files ── */
  const srcs = React.useMemo(() => {
    const out = new Set<string>();
    for (const track of film.film?.tracks ?? []) for (const clip of track.clips) {
      out.add(clip.src);
      out.add(clip.src.split('#')[0]!);
      const repair = audioRepairOf(clip);
      if (repair) out.add(repair.src);
    }
    return out;
  }, [film.film]);
  const srcsRef = React.useRef(srcs);
  srcsRef.current = srcs;
  useFilmFiles(projectId, preview, { failed: () => pictureErrorRef.current !== null, used: () => srcsRef.current, prefsTick });
  /* how often a file the pages may be drawn from was written since the room was opened (the strip's pictures of them) */
  const [pages, setPages] = React.useState(0);
  React.useEffect(() => {
    let timer = 0;
    const stop = projectEvents(projectId, (event) => {
      if (event.type !== 'files' || (event.paths?.length && event.paths.every(isCoverPath))) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setPages((n) => n + 1), PAGES_SETTLE_MS);
    });
    return () => { window.clearTimeout(timer); stop(); };
  }, [projectId]);
  const written = React.useMemo(() => new Map([...(rawListing?.files ?? []), ...(rawListing?.pages ?? [])].map((f) => [f.path, f.mtime])), [rawListing]);
  const version = React.useCallback((path: string) => written.get(path) ?? 0, [written]);
  const soundVersion = React.useMemo(() => soundVersions(frame.folder, written, rawListing?.assets), [frame.folder, written, rawListing?.assets]);
  /* lengths and rates of what plays, and which of its pages cannot be drawn */
  const value = film.film ?? candidate?.value ?? (film.broken ? null : initial?.value ?? null);
  React.useEffect(() => { if (!paused) probeMedia(value?.tracks.flatMap((track) => track.clips.map((clip) => clip.src)) ?? []); }, [value, probeMedia, paused]);
  /* the caption tracks' files: read again when the folder changed (the agent may have written one) */
  const captionsRead = React.useRef<() => void>(() => {});
  React.useEffect(() => {
    if (!rawListing) return;
    refreshCaptionTracks(projectId);
    captionsRead.current();
  }, [rawListing, projectId]);
  /* the rate its frames are counted in: its footage's, else 30 */
  const fps = React.useMemo(() => footageFps((film.film?.tracks ?? []).flatMap((track) => track.clips)
    .filter((clip) => !filmSrcIsStill(clip.src)).map((clip) => facts.get(clip.src.split('#')[0]!)?.fps)), [film.film, facts]);

  /* ── film.html cannot be read, or went: said a moment after it broke, an agent at work given longer ── */
  const unreadable = film.broken ?? (!film.film && loaded && !loaded.doc && !loaded.filmMissing ? loaded : null);
  const problem = missing === 'gone' ? 'missing' : unreadable?.rev ?? null;
  const said = useFilmProblem(problem, working);

  /** Footage waited for: how far the copy it can be played from is, by its path. */
  const preparing = React.useMemo(() => Object.entries(proxies).filter(([, p]) => p.needed && p.state !== 'ready'), [proxies]);
  const preparingOf = React.useCallback((src: string) => preparing.find(([path]) => srcHitsAsset(src, path))?.[1] ?? null, [preparing]);

  return {
    /** the film as it is shown; `value`: that, or the one being drawn for the first time */
    film: film.film, value, now, edit: film.edit, record: film.record, undo: film.undo, redo: film.redo, last: film.last,
    canUndo: film.canUndo, canRedo: film.canRedo, error: film.error, rev: film.rev, savedRevision: film.savedRevision, refresh: film.refresh,
    missing, problem, problemSaid: said, working, fps: exactRate(fps),
    folder: frame.folder, title: frame.title, version, soundVersion, pages, pageFailures: frame.pageFailures, srcs, captionsRead,
    preparing: preparing.length ? preparingOf : null, prioritizePlayback: frame.prioritizePlayback,
    /** what the picture is drawn with (Preview) */
    picture: {
      managed: true as const, revision, onRevisionNeeded: film.refresh, onError: setPictureError, onUndecoded: frame.onUndecoded,
      waiting: working, filmUnavailable: problem !== null, fps: exactRate(fps),
    },
  };
}
