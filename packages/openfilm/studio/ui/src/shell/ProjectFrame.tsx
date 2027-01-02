/**
 * The project's frame: what Studio's shell holds of a project for whichever workbench is shown in it, and tells it
 * through shell/frame. Its files as the folder lists them, with what is known of each (its media facts, its proxy, how
 * it was made); the media pane's operations on them (bring in, link, move, delete, reveal); the project as it was read;
 * and the toast, which the shell draws. Which workbench is shown, and the elements the plugins on bring, put where their
 * manifests and the layout say (the edit among the page's panels, the canvas in a box of its own, another plugin's
 * surface in the panes' place),
 * are the shell's too (shell/workbenches), and so are the library, its pane and its drawer (shell/library), the top bar
 * with the page's own windows (shell/top-bar), and how the window is laid out (shell/layout).
 *
 * The project and its files are read here (shell/project-read), with a workbench in the page or none; the app's
 * commands are taken here too, and those that are not the page's are the workbench's. What a workbench has that an
 * operation here needs (its picture drawn again, the files its film plays, what an app's command asks of it) is reached
 * through the wiring, when the operation runs.
 */
import * as React from 'react';
import { api, PROXY_PREFS_EVENT, projectEvents, type MediaMade, type MissingMedia } from '@/api';
import { renameProjectError } from '@/lib/rename-error';
import { useT } from '@/i18n';
import { batchMap } from '@/lib/batch-map';
import { decodes, type PlayCheck } from '@/lib/decodes';
import { studioHost, type StudioCommand } from '@/lib/host';
import { claimantOf, linkOfCommand, parseLink, routeLink } from '@/lib/links';
import { setAppMode, useChatHere } from '@/lib/app-mode';
import { commandOfOwn, exampleFolder, referenceOf, studioRefOf } from '@/lib/own-references';
import type { Reference } from '@/lib/references';
import { holdMediaQueue, mediaFetch } from '@/lib/media-queue';
import { previewPriority } from '@/lib/preview-priority';
import { mediaProbeTargets, pageFailureOf, withPageFailure, type PageFailure } from '@/lib/media-probes';
import { useHoverOpen } from '@/lib/hover-open';
import { leaveProject } from '@/lib/navigate';
import { FrontContext } from '@/lib/page-front';
import { communityTarget, takeHostCommands } from '@/lib/host-commands';
import { setChatStart, useChatStart, useSidePageShown } from '@/lib/side-page';
import { recycleRefusalOf } from '@/lib/recycle';
import { macHeic } from '../../../../src/media-kind.mjs';
import { factsOfProbe, mediaListingOf, srcHitsAsset, usesStudioPoster, warmProjectMedia, type MediaListing, type MediaProxy, type MediaResult, type MediaSources, type WorkspaceResource } from '@/lib/workspace-resources';
import type { ImportProgress } from '@/components/MediaPool';
import { Toast, useToast } from '@/components/Toast';
import { BrandLoadingScreen } from '@/components/BrandLoadingScreen';
import { NewWorkbenchPage } from '@/components/NewWorkbenchPage';
import { completeReference, declareOpens, describeLinks, draftReferences, forgetAsked, frameOf, holderNameOf, hoverReference, revealReference, setOpener, showIn, tellCommand, workbenchOpens } from '@/studio/hub';
import { ownWindow, shownHere } from '@/lib/workbench-windows';
import { usePlugins } from '@/lib/plugins';
import { usePublishFrame, wiringStore } from './frame';
import { Arrangement } from './arrangement';
import { LayoutOver, useLayout } from './layout';
import { LibraryPlace, useLibraryShown } from './library';
import { openPlugins, openYourSkills } from '@/lib/plugins-window';
import { useProjectRead } from './project-read';
import { useWindowProject } from '@/lib/workbench-start';
import { PageAsks, PageWindows, TopBar, usePageWindows } from './top-bar';
import { AmongPanes, EditorPending, InPanesPlace, useWorkbenchShown } from './workbenches';

const isPreviewPaused = () => document.documentElement.hasAttribute('data-openfilm-preview-paused');
const BULK_MEDIA = 48;
function watchPreviewPause(changed: () => void) {
  window.addEventListener('openfilm:preview-paused', changed);
  window.addEventListener('openfilm:preview-resumed', changed);
  return () => {
    window.removeEventListener('openfilm:preview-paused', changed);
    window.removeEventListener('openfilm:preview-resumed', changed);
  };
}

/* the app's commands go to the frame in front (lib/page-front via lib/host-commands) */

/**
 * What the shell holds of the project `projectId`: every name a workbench is given of it (shell/frame's `Frame`).
 * `front`: whether its page is the one in front (lib/page-front); behind, it tells the app nothing.
 */
export function useProjectFrame(projectId: string, front = true) {
  const t = useT();
  const toast = useToast();
  const navigation = React.useRef({ front, projectsOpen: false });

  /* ── the project and its files, as the folder has them (shell/project-read) ── */
  const read = useProjectRead(projectId, navigation);
  const { loaded, setLoaded, filesTick, rawListing, listFiles } = read;
  const bulk = !!rawListing && rawListing.files.length + rawListing.pages.length + (rawListing.others?.length ?? 0) >= BULK_MEDIA;
  const [facts, setFacts] = React.useState<Map<string, ReturnType<typeof factsOfProbe> & { audio?: boolean }>>(new Map());

  /* media facts (length, size, sound) of the project's videos, stills and sounds and its web pages, probed once each: a
     page without a duration has no end, and is dropped on the timeline with a length of its own; a picture's size
     gives its clip a box in its own shape */
  /* A path has one owner, including during the delay before its answer is published. */
  type Probe = { version: number; listed: boolean; state: 'background' | 'visible' | 'known' | 'imported' | 'failed'; request?: AbortController; failedAt?: number };
  const probed = React.useRef(new Map<string, Probe>());
  const listed = React.useRef(new Map<string, number>());
  const [pageFailures, setPageFailures] = React.useState<ReadonlyMap<string, PageFailure>>(() => new Map());
  const factsIn = React.useMemo(() => batchMap<string, { owner: Probe; facts: ReturnType<typeof factsOfProbe> & { audio?: boolean } }>((batch) => {
    const current = [...batch].filter(([path, answer]) => probed.current.get(path) === answer.owner);
    if (current.length) setFacts((m) => { const next = new Map(m); for (const [path, answer] of current) next.set(path, answer.facts); return next; });
  }, 250), []);
  React.useLayoutEffect(() => {
    const active = probed.current;
    return () => {
      factsIn.cancel();
      for (const probe of active.values()) probe.request?.abort();
      active.clear();
    };
  }, [projectId, factsIn]);
  /* A replacement must not inherit the old duration, shape, audio or failed page. Files outside the listing
     use the folder change number as their version. Facts already on the listing win over a pending probe. */
  React.useLayoutEffect(() => {
    const versions = new Map(mediaProbeTargets(rawListing, [], filesTick).map(({ path, version }) => [path, version]));
    listed.current = versions;
    const stale: string[] = [];
    for (const [path, probe] of probed.current) {
      if (probe.listed ? versions.get(path) === probe.version : !versions.has(path) && probe.version === filesTick) continue;
      probe.request?.abort();
      probed.current.delete(path);
      stale.push(path);
    }
    const known: [string, ReturnType<typeof factsOfProbe> & { audio?: boolean }][] = [];
    for (const f of [...(rawListing?.files ?? []), ...(rawListing?.others ?? [])]) {
      if (!f.facts) continue;
      const had = probed.current.get(f.path);
      if (had?.state === 'imported') continue;
      had?.request?.abort();
      probed.current.set(f.path, { version: f.mtime, listed: true, state: 'imported' });
      known.push([f.path, { ...factsOfProbe(f.facts), audio: f.facts.audio }]);
    }
    if (stale.length || known.length) setFacts((m) => {
      const next = new Map(m);
      for (const path of stale) next.delete(path);
      for (const [path, f] of known) next.set(path, f);
      return next;
    });
    if (stale.length) setPageFailures((m) => {
      if (!m.size) return m;
      const next = new Map(m);
      for (const path of stale) next.delete(path);
      return next;
    });
  }, [rawListing, filesTick]);
  const previewPaused = React.useSyncExternalStore(watchPreviewPause, isPreviewPaused);
  const probeMedia = React.useCallback((sources: readonly string[]) => {
    const first = new Set(sources.map((src) => src.split(/[?#]/)[0]));
    for (const { path, page, version } of mediaProbeTargets(rawListing, sources, filesTick)) {
      if (page && previewPaused) continue;
      const priority = first.has(path) ? 'visible' : 'background';
      const had = probed.current.get(path);
      if (had?.version === version && (had.state === 'known' || had.state === 'imported' || had.state === 'visible' || had.state === priority || had.failedAt === filesTick)) continue;
      had?.request?.abort();
      const request = new AbortController();
      const owner: Probe = { version, listed: listed.current.has(path), state: priority, request };
      probed.current.set(path, owner);
      const queue = priority === 'visible' && first.size >= BULK_MEDIA ? 'timeline' : priority;
      void mediaFetch(`/api/projects/${encodeURIComponent(projectId)}/media?what=probe&path=${encodeURIComponent(path)}&v=${version}`, { signal: request.signal }, queue)
        .then(async (r) => {
          const body = await r.json().catch(() => null);
          if (probed.current.get(path) !== owner) return;
          if (!r.ok || !body) {
            const failure = page && r.status === 422 ? pageFailureOf(body) : null;
            if (failure) {
              probed.current.set(path, { version, listed: owner.listed, state: 'failed', failedAt: filesTick });
              setPageFailures((m) => withPageFailure(m, path, failure));
            } else probed.current.delete(path);
            return;
          }
          owner.state = 'known';
          delete owner.request;
          if (page) setPageFailures((m) => withPageFailure(m, path, null));
          factsIn.set(path, { owner, facts: {
            ...factsOfProbe(body), audio: Boolean(body.audio),
            ...(page && !(body.duration > 0) ? { endless: true } : {}),
            ...(page && body.reflows ? { reflows: true } : {}),
          } });
        }).catch(() => { if (probed.current.get(path) === owner) probed.current.delete(path); });
    }
  }, [rawListing, filesTick, projectId, factsIn, previewPaused]);
  React.useEffect(() => {
    /* Let the workbench name the film's sources first. Otherwise a large film aborts and queues hundreds
       of probes again as soon as its timeline arrives. probeMedia also covers the rest of the folder. */
    if (!bulk) return probeMedia([]);
    const timer = window.setTimeout(() => probeMedia([]), 750);
    return () => window.clearTimeout(timer);
  }, [bulk, probeMedia]);

  /*
   * proxies (studio/server/proxies.mjs): asked for the project's heavy footage whenever its files change or the
   * preferences do, followed while they are made, and for the footage this browser does not decode (lib/decodes.ts),
   * whose proxy is all it shows, proxies on or off. One ready for footage on the film, or other preferences, load the
   * preview again behind the picture, so it plays what it should.
   */
  const [proxies, setProxies] = React.useState<Record<string, MediaProxy>>({});
  /* the videos the preview could not play though this browser said it would (their src): told as not decoded too */
  const unplayed = React.useRef(new Set<string>());
  const askProxies = React.useRef<(() => void) | null>(null);
  const onUndecoded = React.useCallback((src: string) => {
    if (unplayed.current.has(src)) return;
    unplayed.current.add(src);
    askProxies.current?.();
  }, []);
  /* A viewer's lease also covers cueing. During a brief seek only contact the encoder if there's optional
     work to put on hold. Necessary compatibility copies keep running under either lease. */
  const optionalCopies = React.useRef(false);
  const prioritizePlayback = React.useCallback((reason: 'playback' | 'seek' = 'playback') => {
    const release = holdMediaQueue(reason);
    if (reason === 'seek' && !optionalCopies.current) return release;
    const viewer = crypto.randomUUID();
    const tell = (playing: boolean) => {
      void fetch(`/api/projects/${encodeURIComponent(projectId)}/proxies/playing`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ viewer, playing }),
      }).catch(() => {});
    };
    tell(true);
    const timer = window.setInterval(() => tell(true), 5000);
    return () => { window.clearInterval(timer); tell(false); release(); };
  }, [projectId]);
  const priority = React.useMemo(() => previewPriority(
    () => prioritizePlayback('seek'), (reason) => wiringStore.get()?.reloadPicture?.(reason),
  ), [prioritizePlayback]);
  React.useLayoutEffect(() => front ? priority.activate() : undefined, [front, priority]);
  /* Give the first picture a head start over a large bin's thumbnails and probes. */
  React.useLayoutEffect(() => { if (front && bulk) priority.seek(); }, [front, bulk, priority]);
  /* Only the front project owns the wiring. Keep the last states it saw across tab switches so a copy
     completed while hidden can repair its picture on return. A cached copy was already available at load. */
  const shownProxies = React.useRef<Record<string, MediaProxy>>({});
  React.useEffect(() => {
    if (!front) return;
    const before = shownProxies.current;
    shownProxies.current = proxies;
    const ready = Object.entries(proxies).filter(([path, s]) => s.state === 'ready' && (
      (before[path] && before[path].state !== 'ready') ||
      (s.needed && !before[path]?.needed)
    ));
    if (!ready.length) return;
    const wiring = wiringStore.get();
    /* A video with playable audio but no picture may never fire a decode error. Recover the current clip too. */
    const blocked = [...unplayed.current, ...(wiring?.srcsInUse?.(true) ?? [])];
    if (ready.some(([path, s]) => s.needed && blocked.some((src) => srcHitsAsset(src, path)))) priority.proxyReady(true);
    else {
      const sources = wiring?.srcsInUse?.() ?? [];
      if (ready.some(([path]) => before[path] && before[path].state !== 'ready' && sources.some((src) => srcHitsAsset(src, path)))) priority.proxyReady(false);
    }
  }, [front, proxies, priority]);

  const folder = loaded?.folder ?? '';
  const mediaSources = React.useMemo<MediaSources>(() => {
    const media = (what: string, path: string, mtime: number | string) => `/api/projects/${encodeURIComponent(projectId)}/media?what=${what}&path=${encodeURIComponent(path)}&v=${mtime}`;
    return {
      file: (f) => `${folder}${f.path.split('/').map(encodeURIComponent).join('/')}?of-original=1&v=${Math.round(f.mtimeMs)}`,
      videoCopy: (f) => `/api/projects/${encodeURIComponent(projectId)}/playback?path=${encodeURIComponent(f.path)}&v=${Math.round(f.mtimeMs)}`,
      poster: (f) => (usesStudioPoster(f) ? media('poster', f.path, Math.round(f.mtimeMs)) : undefined),
      still: (f) => (macHeic(f.path) ? `${folder}${f.path.split('/').map(encodeURIComponent).join('/')}?v=${Math.round(f.mtimeMs)}` : undefined),
      wave: (f) => media('wave', f.path, Math.round(f.mtimeMs)),
      frame: (f, ms, width) => `${media('frame', f.path, Math.round(f.mtimeMs))}&ms=${Math.round(ms)}&w=${width}`,
      probe: (f) => media('probe', f.path, Math.round(f.mtimeMs)),
      pagePoster: (f) => media('poster', f.path, `${Math.round(f.mtimeMs)}.${filesTick}`),
      pageSurface: (f) => `${folder}${f.path.split('/').map(encodeURIComponent).join('/')}`,
    };
  }, [projectId, folder, filesTick]);
  const [prefsTick, setPrefsTick] = React.useState(0);
  React.useEffect(() => {
    const changed = () => setPrefsTick((n) => n + 1);
    window.addEventListener(PROXY_PREFS_EVENT, changed);
    return () => window.removeEventListener(PROXY_PREFS_EVENT, changed);
  }, []);
  React.useEffect(() => {
    if (!rawListing) return undefined;
    let alive = true;
    let timer = 0;
    let before: Record<string, MediaProxy> | null = null;
    const undecoded = new Set<string>();
    const listed = rawListing.files.filter(({ kind }) => kind === 'video');
    const paths = new Set(listed.map(file => file.path));
    const focusSources = new Map<string, string>();
    let published: string | null = null;
    let follow: string | true = true;
    let busy = false, again = false, rescan = false, failures = 0;
    const reported = new Set<string>();
    /* A decode failure may arrive while an earlier batch is being probed. One request at a time keeps the
       cursor moving in order, with a single immediate follow-up for any newly reported files. */
    const ask = async () => {
      window.clearTimeout(timer);
      if (busy) { again = true; return; }
      busy = true;
      if (rescan) { follow = true; rescan = false; }
      for (const src of unplayed.current) {
        if (reported.has(src)) continue;
        reported.add(src);
        let path = src.split(/[?#]/)[0]!.replace(/^(?:\.\/)+/, '');
        const listedPath = listed.find((file) => srcHitsAsset(path, file.path))?.path;
        if (!listedPath) try { path = decodeURIComponent(path); } catch { /* as written */ }
        if (listedPath || path) undecoded.add(listedPath ?? path);
      }
      const focus = navigation.current.front ? wiringStore.get()?.proxyFocus?.().flatMap(([src, at]) => {
        const path = src.replace(/^(?:\.\/)+/, '');
        // Remember the film-relative name too. Its page resolves paths relative
        // to film.html, which need not live in the project root.
        const local = path.replace(/^(?:\.\.\/)+/, '');
        const match = paths.has(path) ? path : paths.has(local) ? local : listed.find(file => srcHitsAsset(src, file.path))?.path;
        if (!match) return [];
        focusSources.set(match, src);
        return [[match, at]];
      }) ?? null : undefined;
      const answer = await fetch(`/api/projects/${encodeURIComponent(projectId)}/proxies`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ undecoded: [...undecoded], follow, focus }),
      }).then((r) => r.ok ? r.json() : null).catch(() => null) as {
        windows?: { path: string; from: number; to: number }[];
        states?: Record<string, MediaProxy>; checks?: Record<string, PlayCheck>; follow?: string; more?: boolean; playing?: boolean;
      } | null;
      if (!alive) return;
      if (!answer) {
        busy = false;
        rescan = true;
        timer = window.setTimeout(ask, Math.min(30_000, 1500 * 2 ** failures++));
        return;
      }
      failures = 0;
      follow = answer.follow ?? true;
      const windows = (answer.windows ?? []).map(w => ({ ...w, path: focusSources.get(w.path) ?? w.path }));
      const key = JSON.stringify(windows);
      const wiring = navigation.current.front && wiringStore.get();
      if (wiring && wiring.proxyWindows && published !== key) {
        wiring.proxyWindows(windows);
        published = key;
      }
      undecoded.clear();
      const states = answer.states ?? {};
      const entries = Object.entries(states);
      optionalCopies.current = !!answer.more || entries.some(([, s]) => !s.needed && (s.state === 'waiting' || s.state === 'making'));
      const changed = !before || entries.length !== Object.keys(before).length || entries.some(([path, s]) => {
        const old = before?.[path];
        return !old || s.state !== old.state || s.ratio !== old.ratio || s.needed !== old.needed || s.reason !== old.reason;
      });
      if (changed) { setProxies(states); before = states; }
      await Promise.all(Object.entries(answer.checks ?? {}).map(async ([path, check]) => {
        if (!states[path]?.needed && !await decodes(check)) undecoded.add(path);
      }));
      if (!alive) return;
      busy = false;
      if (again || undecoded.size) { again = false; void ask(); }
      else if (answer.more || entries.some(([, s]) => s.state === 'waiting' || s.state === 'making')) {
        timer = window.setTimeout(ask, answer.more && !answer.playing ? 200 : 1500);
      }
    };
    askProxies.current = () => { void ask(); };
    void ask();
    /* a file a plugin follows changed (the film): a long video's proxy is of the parts the project plays
       (studio/server/proxies.mjs), asked for again a moment after the changes stop, so the parts it plays now get theirs */
    let filmTimer = 0;
    const stopFilm = projectEvents(projectId, (event) => {
      if (event.type !== 'followed' || event.missing) return;
      window.clearTimeout(filmTimer);
      filmTimer = window.setTimeout(() => { rescan = true; void ask(); }, 1500);
    });
    return () => { alive = false; window.clearTimeout(timer); window.clearTimeout(filmTimer); stopFilm(); askProxies.current = null; };
  }, [rawListing, projectId, prefsTick]);
  const listing = React.useMemo<MediaListing | null>(
    /* a part of a project (a timeline) lists its project's media, named from it: from the folder it names them in */
    () => (rawListing ? mediaListingOf(rawListing, (path) => ({ ...facts.get(path), ...(proxies[path] ? { proxy: proxies[path] } : {}) }), (rawListing as { made?: string[] }).made, rawListing.assets ?? 'assets') : null),
    [rawListing, facts, proxies],
  );
  React.useEffect(() => {
    if (listing && !previewPaused) warmProjectMedia(projectId, listing, mediaSources, isPreviewPaused);
  }, [projectId, listing, mediaSources, previewPaused]);
  /* how the project's media was made (studio/server/media-made.mjs), by path: read with the files, and again when a
     run of `get` has put what it landed on record. A file pointed at for the agent says it too */
  const [mediaMade, setMediaMade] = React.useState<Record<string, MediaMade>>({});
  React.useEffect(() => {
    let live = true;
    void api.mediaMade(projectId).then((made) => { if (live) setMediaMade(made); }, () => {});
    return () => { live = false; };
  }, [projectId, filesTick]);

  /* ── media pane actions ── */
  const { show: showToast, showError } = toast;
  const projectApi = `/api/projects/${encodeURIComponent(projectId)}`;
  const mediaResult = async (res: Response): Promise<MediaResult> => (res.ok ? 'ok' : res.status === 409 ? recycleRefusalOf(await res.json().catch(() => null)) ?? 'taken' : 'failed');
  /* media kept on this computer (files.mjs bringIn): picked in the system's dialog (the app's own for a folder, when
     it has one; 'no-dialog' where there is none), copied in (cloned where the disk can) or linked where it is kept (a
     NAS). A link pointed elsewhere, or copied into the project in its place */
  const postJson = React.useCallback(async (path: string, body: unknown) => {
    const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const answer = await res.json().catch(() => ({})) as Record<string, unknown>;
    return { ok: res.ok, status: res.status, answer };
  }, []);
  const onPick = React.useCallback(async (title: string, folder: boolean): Promise<string[] | 'no-dialog'> => {
    if (folder && studioHost?.folders?.pick) { const path = await studioHost.folders.pick({ title }); return path ? [path] : []; }
    if (!folder && studioHost?.folders?.pickFiles) return studioHost.folders.pickFiles({ title });
    const { ok, status, answer } = await postJson(folder ? '/api/pick-folder' : '/api/pick-files', { title });
    if (status === 501) return 'no-dialog';
    if (!ok) return [];
    return folder ? (typeof answer.path === 'string' ? [answer.path] : []) : Array.isArray(answer.paths) ? answer.paths.map(String) : [];
  }, [postJson]);
  const onBring = React.useCallback(async (paths: string[], into: string, mode: 'auto' | 'copy' | 'link'): Promise<string[]> => {
    const { ok, answer } = await postJson(`${projectApi}/files/bring`, { paths, into, mode });
    if (!ok) throw new Error(String(answer.error ?? t('assets.uploadFailed')));
    /* big media that could only come in as a second copy was left where it is kept, and linked: said, so it is no surprise */
    if (mode === 'auto' && Array.isArray(answer.linked) && answer.linked.length) showToast(t('media.keptInPlace').replace('{n}', String(answer.linked.length)));
    return Array.isArray(answer.landed) ? answer.landed.map(String) : [];
  }, [projectApi, postJson, t, showToast]);
  const onRelink = React.useCallback(async (path: string, folder: boolean): Promise<MediaResult> => {
    const to = (await onPick(t('media.pickRelink'), folder));
    if (to === 'no-dialog' || !to.length) return 'ok';
    return (await postJson(`${projectApi}/files/relink`, { path, to: to[0] })).ok ? 'ok' : 'failed';
  }, [projectApi, postJson, onPick, t]);
  const onCollect = React.useCallback(async (path: string): Promise<MediaResult> => (
    (await postJson(`${projectApi}/files/collect`, { path })).ok ? 'ok' : 'failed'
  ), [projectApi, postJson]);
  /* media that cannot be found (studio/server/media-reconnect.mjs): the workbench asks for it, as it knows the
     clips whose file is gone (ProjectView), and the person points at the folder it is in now (findMissing below) */
  const [missingMedia, setMissingMedia] = React.useState<MissingMedia[]>([]);
  /* how the project's media was made (studio/server/media-made.mjs), by path: read with the files, and again when a
     run of `get` has put what it landed on record. The media pane searches the words and shows versions as one; the
     inspector says it all, and asks for the same once more (`mediaMade`, read above with the files) */
  const madeWords = React.useCallback((file: WorkspaceResource) => mediaMade[file.path]?.words, [mediaMade]);
  const madeVersions = React.useCallback((file: WorkspaceResource) => mediaMade[file.path]?.versions, [mediaMade]);
  /* media kept elsewhere is renamed or moved without the project's folder changing: its links are looked at again
     when the person comes back to the window, and the listing is taken when one of them changed */
  const hasLinks = React.useMemo(() => Object.keys(rawListing?.links ?? {}).length > 0, [rawListing]);
  React.useEffect(() => {
    if (!hasLinks) return undefined;
    const back = () => { void listFiles(true); };
    window.addEventListener('focus', back);
    return () => window.removeEventListener('focus', back);
  }, [hasLinks, listFiles]);
  const findMissing = React.useCallback(async () => {
    const picked = await onPick(t('media.pickMissingFolder'), true);
    if (picked === 'no-dialog') { toast.show(t('media.noDialog')); return; }
    if (!picked[0]) return;
    try {
      const { found, missing } = await api.reconnectMedia(projectId, picked[0]);
      setMissingMedia(missing);
      if (found) wiringStore.get()?.reloadPicture?.();
      toast.show(!found ? t('media.reconnectNone')
        : missing.length ? t('media.reconnectedSome').replace('{n}', String(found)).replace('{left}', String(missing.length))
          : t('media.reconnected').replace('{n}', String(found)));
    } catch (e) { toast.showError(e instanceof Error ? e.message : String(e)); }
  }, [projectId, onPick, toast, t]);
  /*
   * resolves with where each file landed (a taken name gets a number); one that is no readable media is said at once.
   * Each file's progress is its bytes sent (XMLHttpRequest: fetch cannot tell how much of a body has gone), then 1 and
   * where it landed
   */
  const onImport = React.useCallback(async (files: File[], into: string, onProgress: ImportProgress): Promise<string[]> => {
    const landed: string[] = [];
    /* in the app a dropped file's path is known: copied on this computer (cloned where the disk can: at once, and no
       more room taken), not sent through the page */
    const paths = files.map((file) => studioHost?.folders?.pathOf(file) ?? '');
    if (paths.length && paths.every(Boolean)) {
      for (const [i, path] of paths.entries()) {
        onProgress(i, -1);
        // eslint-disable-next-line no-await-in-loop
        const [at] = await onBring([path], into, 'auto');
        if (at) landed.push(at);
        onProgress(i, 1, at);
      }
      return landed;
    }
    for (const [i, file] of files.entries()) {
      // eslint-disable-next-line no-await-in-loop
      const { ok, body } = await new Promise<{ ok: boolean; body: { path?: string; error?: string; unreadable?: string } }>((done) => {
        const xhr = new XMLHttpRequest();
        xhr.open('PUT', `${projectApi}/files?path=${encodeURIComponent(`${into}/${file.name}`)}`);
        xhr.upload.onprogress = (e) => { if (e.lengthComputable && e.total > 0) onProgress(i, Math.min(0.99, e.loaded / e.total)); };
        xhr.onload = () => {
          let body = {};
          try { body = JSON.parse(xhr.responseText); } catch { /* no answer to read */ }
          done({ ok: xhr.status >= 200 && xhr.status < 300, body });
        };
        xhr.onerror = () => done({ ok: false, body: {} });
        xhr.send(file);
      });
      if (!ok) throw new Error(String(body.error ?? t('assets.uploadFailed')));
      if (body.path) landed.push(body.path);
      if (body.unreadable) toast.show(t('assets.unreadable').replace('{name}', file.name).replace('{why}', body.unreadable));
      onProgress(i, 1, body.path);
    }
    return landed;
  }, [projectApi, t, toast, onBring]);
  const onMove = React.useCallback(async (from: string, to: string) => mediaResult(await fetch(`${projectApi}/files`, {
    method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ from, to }),
  })), [projectApi]);
  const onMoveCheck = React.useCallback(async (from: string, to: string) => {
    const res = await fetch(`${projectApi}/files`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ from, to, check: true }) });
    const body = await res.json().catch(() => ({})) as { unseen?: { file: string; unseen: string[] }[] };
    return res.ok ? body.unseen ?? [] : [];
  }, [projectApi]);
  const onDelete = React.useCallback(async (path: string) => mediaResult(await fetch(`${projectApi}/files?path=${encodeURIComponent(path)}`, { method: 'DELETE' })), [projectApi]);
  const onExtractAudio = React.useCallback(async (path: string) => mediaResult(await fetch(`${projectApi}/files/audio`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path }),
  })), [projectApi]);
  const onNewFolder = React.useCallback(async (path: string) => mediaResult(await fetch(`${projectApi}/folders`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path }),
  })), [projectApi]);
  /** Shown in the system's file manager ('': the project's own folder). */
  const reveal = React.useCallback((path: string, original?: boolean) => {
    void postJson(`${projectApi}/reveal`, { path, ...(original ? { original } : {}) }).then(({ ok, status }) => {
      if (!ok) showError(t(status === 404 ? 'projects.linkedFileMissing' : 'resourceCenter.sourceOffline'));
    }, () => showError(t('resourceCenter.sourceOffline')));
  }, [projectApi, postJson, showError, t]);
  /* the project under another name, from its own panel: its title and its folder follow; why not is said */
  const renameProject = React.useCallback(async (name: string): Promise<boolean> => {
    try {
      const project = await api.rename(projectId, name);
      setLoaded((l) => (l ? { ...l, project } : l));
      return true;
    } catch (e) { toast.showError(renameProjectError(e, name, t)); return false; }
  }, [projectId, setLoaded, toast, t]);
  /* a file of the project the library does not list (an export kept outside assets/), as a link to it asks: opened
     by the server in the app the system plays it with, or shown in the file manager; said when it is gone (#540) */
  const openUnlisted = React.useCallback((path: string) => {
    void fetch(`${projectApi}/open`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path }) })
      .then((r) => { if (!r.ok) toast.showError(t('projects.linkedFileMissing')); }, () => toast.showError(t('projects.linkedFileMissing')));
  }, [projectApi, toast, t]);

  /* ── the workbench shown (shell/workbenches) ── */
  /* whether the page's panels are being rearranged: the layout's, and the workbench shown stays the one it is meanwhile */
  const rearranging = React.useRef(false);
  const [editorPutAway, setHideEditor] = React.useState(false);
  /* the project of the window's tab and its chat: one of its timelines shown, still that project (shell/top-bar), from
     before the page is read (lib/workbench-start useWindowProject) */
  const windowProjectId = useWindowProject(projectId, loaded && loaded.project.id === projectId ? (loaded.outer?.kind === 'timeline' ? loaded.outer.id : null) : undefined);
  const startingChat = useChatStart(windowProjectId);
  const hideEditor = editorPutAway || startingChat;
  const shown = useWorkbenchShown(projectId, loaded?.project.id, toast.showError, rearranging, hideEditor, front, windowProjectId);

  /* ── how the window is laid out: the app's panel, the library, the kept workbenches' boxes and the workbench's panes (shell/layout) ── */
  const projectSidebar = useHoverOpen();
  const kept = [...shown.held].flatMap(([name, own]) => (own.kept ? [name] : []));
  const layout = useLayout({ dockSidebar: projectSidebar.docked && !ownWindow(), keptOpen: shown.keptOpen, kept, noBench: shown.noBench, among: shown.among, specs: shown.specs, inPage: shown.inPage, rearranging, hideEditor, startingChat, front,
    where: loaded ? { page: projectId, window: loaded.outer?.kind === 'timeline' ? loaded.outer.id : projectId } : null });
  const chatOpen = layout.chat?.open;
  React.useEffect(() => {
    if (!front || !startingChat) return;
    if (shown.inChat || !chatOpen) setChatStart(null);
    else wiringStore.get()?.pause?.();
  }, [front, startingChat, shown.inChat, chatOpen]);
  React.useEffect(() => { if (!chatOpen) setHideEditor(false); }, [chatOpen]);
  /* every workbench of the main window's gone into windows of their own: the chat alone in it, while it is open (the
     editor shown again, the new tab); one of them back while none is shown, the editor shown again with it */
  const chatAlone = React.useCallback((alone: boolean) => {
    if (alone && !chatOpen) return;
    if (alone) wiringStore.get()?.pause?.();
    setHideEditor(alone);
  }, [chatOpen]);

  /* ── the library: what its pane shows of the project, whichever workbench is shown (shell/library) ── */
  const library = useLibraryShown(projectId, { listing, mediaSources, mediaMade, toast, showing: shown.showing, openLibrary: layout.openLibrary });

  /* ── the page's own windows (the projects, Settings, the desktop app's dialog), and the project's name (shell/top-bar) ── */
  const windows = usePageWindows(loaded, front);
  navigation.current = { front, projectsOpen: windows.projectsOpen };

  /* ── links (lib/links): the workbench that shows the link's file (studio/hub workbenchOpens: what each said it shows,
     `provide`'s `opens`) is shown, unless it is, and told to show it (`show`, kept until it is in the page); a file no
     workbench on shows is pointed out in the library ── */
  /* what each workbench's plugin says it shows (its manifest's `opens`): a link opens a workbench not in the page yet */
  const plugins = usePlugins();
  const chatBench = useChatHere();
  React.useEffect(() => {
    declareOpens([...plugins.filter((p) => p.id !== chatBench?.id), ...(chatBench ? [chatBench] : [])].flatMap((p) => (p.workbench && p.opens?.length ? [[p.workbench, p.opens] as const] : [])));
  }, [plugins, chatBench]);
  /* in Chat (lib/app-mode) the film is always there, an editor put away in Studio or not */
  React.useEffect(() => { if (front && shown.inChat) setHideEditor(false); }, [front, shown.inChat]);
  /* A link or workbench only Studio can show, requested in Chat. Replay it once Studio is active. */
  const inStudio = React.useRef<(() => void) | null>(null);
  React.useEffect(() => {
    const asked = inStudio.current;
    if (shown.inChat || !asked) return;
    inStudio.current = null;
    asked();
  }, [shown.inChat]);
  /* `fromApp`: the app's chat asked (every page of the project is asked: each shows what is shown in it, lib/workbench-windows),
     else something of the page's own */
  /* one the library lists is pointed out there; one it does not (a video exported to outputs/) is opened */
  const showFile = (path: string) => {
    const listed = !listing || [...listing.pages, ...listing.files].some((f) => f.path === path);
    if (listed) library.showFile(path); else openUnlisted(path);
  };
  const openLink = React.useRef<(link: string, fromApp?: boolean) => void>(() => {});
  openLink.current = (link, fromApp = false) => {
    /* the workbench shown first, then the one whose element shows it (Color is the edit's): one that shows the file
       too keeps the person where they are */
    const { nowShown, showing } = shown;
    const claims = [...workbenchOpens()];
    const rank = (name: string) => (name === nowShown ? 0 : name === showing ? 1 : 2);
    const route = routeLink(link, [...claims].sort(([a], [b]) => rank(a) - rank(b)), shown.workModes);
    if (!route) return;
    if (shown.inChat && 'file' in route && claimantOf(route.file, claims, shown.studioModes)) {
      inStudio.current = () => openLink.current(link, fromApp);
      setAppMode('studio');
      return;
    }
    /* an editor's own window shows what its workbench shows, and in front; the rest is the main window's (the files, the
       other workbenches), where one of its own links goes. The main window leaves what is shown in such a window to it */
    const own = ownWindow();
    if (own && ('file' in route || route.workbench !== own.workbench)) {
      if (!fromApp) studioHost?.windows?.toMain({ type: 'open', link });
      return;
    }
    if (!('file' in route) && !shownHere(windowProjectId, route.workbench)) return;
    if (own) studioHost?.windows?.raise();
    if ('file' in route) { showFile(route.file); return; }
    setChatStart(null);
    setHideEditor(false);
    if ((route.workbench !== showing && route.workbench !== nowShown) || shown.newWorkbenchTab === 'active') shown.showWorkbench(route.workbench);
    showIn(route.workbench, route.link);
  };
  /* openfilm/studio `open`, from any plugin's element: the page in front's to show, not that of a timeline kept behind it */
  React.useEffect(() => (front ? setOpener((link) => openLink.current(link)) : undefined), [front]);
  /* the app's: the same, from its chat */
  const openFromApp = (link: string) => openLink.current(link, true);

  /* ── the app's commands (lib/host.ts StudioCommand): what the page shows is done here; one that names a thing a link
     names (a clip, a moment, a stretch, a canvas's node, a file) is opened as that link, and the rest are told to
     whoever listens (openfilm/studio onCommand: the edit) ── */
  const appCommand = React.useRef<(command: StudioCommand) => void>(() => {});
  appCommand.current = (command) => {
    /* in an editor's own window: only what its workbench shows (the app asks every page of the project) */
    const own = ownWindow();
    if (own && (command.type === 'set-editor-hidden' || command.type === 'show-workbench' || command.type === 'settings' || command.type === 'show-examples')) return;
    if (command.type === 'set-editor-hidden') {
      if (command.projectId !== projectId || (command.hidden && (!chatOpen || !shown.nowShown || rearranging.current))) return;
      if (!command.hidden) setChatStart(null);
      if (!hideEditor && command.hidden) wiringStore.get()?.pause?.();
      setHideEditor(command.hidden);
      return;
    }
    if (command.type === 'show-workbench') {
      /* the app names the project of the window's tab (an agent driving its browser: src/browser-door.mjs), which a
         timeline of it in front is still the page of */
      const ours = command.projectId === projectId || (loaded?.outer?.kind === 'timeline' && command.projectId === loaded.outer.id);
      if (ours && shown.inChat && !shown.workModes.includes(command.workbench) && shown.studioModes.includes(command.workbench)) {
        inStudio.current = () => appCommand.current(command);
        setAppMode('studio');
        return;
      }
      if (ours && shown.workModes.includes(command.workbench)) {
        /* one in a window of its own: that window in front, the main window as it is */
        if (!shownHere(windowProjectId, command.workbench)) { studioHost?.windows?.show(windowProjectId, command.workbench); return; }
        setChatStart(null);
        setHideEditor(false);
        if (shown.nowShown !== command.workbench || shown.newWorkbenchTab === 'active') shown.showWorkbench(command.workbench);
      }
      return;
    }
    if (command.type === 'open') { if (typeof command.link === 'string') openFromApp(command.link); return; }
    /* the app's chat, of a reference: Studio's own things as its code knows them (a file lit by every workbench that
       shows one, `highlight`); a plugin's by the workbenches it is a thing of (studio/hub) */
    if (command.type === 'show-reference') {
      const ours = studioRefOf(command.reference);
      if (ours) { appCommand.current(commandOfOwn(ours)); return; }
      /* a thing of a workbench: the page that shows that workbench shows it (none here: an editor's window leaves it) */
      const holder = holderNameOf(command.reference);
      if (holder ? !shownHere(windowProjectId, holder) : own) return;
      if (own) studioHost?.windows?.raise();
      revealReference(command.reference);
      return;
    }
    if (command.type === 'highlight-reference') {
      const own = studioRefOf(command.reference);
      tellCommand({ type: 'highlight', ref: own });
      hoverReference(own ? null : command.reference);
      return;
    }
    if (command.type === 'draft-references') { draftReferences(command.references); return; }
    /* a file of the project around the timeline shown, as the timeline names it (`../../assets/a.mp4`): no link's path */
    const around = command.type === 'show-file' && typeof command.path === 'string' && command.path.startsWith('../') ? command.path : null;
    const link = around ? null : linkOfCommand(command);
    if (link) { openFromApp(link); return; }
    if (own) return;
    if (around) { showFile(around); return; }
    if (command.type === 'show-folder') { library.showFolder(command.path); return; }
    if (command.type === 'settings') { windows.setSettingsOpen(command.section === 'providers' ? 'models' : command.section ?? 'agents'); return; }
    if (command.type === 'show-examples') {
      /* the Community window: on Discover, on its skills ("More skills"), on a skill's page, on its example films or one's page;
         the person's own skills (the chat's Manage skills): the Library's */
      if (command.open?.kind === 'your-skills') openYourSkills();
      else openPlugins(communityTarget(command.open));
      return;
    }
    tellCommand(command);
  };
  React.useEffect(() => takeHostCommands(projectId, (command) => appCommand.current(command)), [projectId]);

  /* ── references (lib/references), as the app's chat asks of them: what a link names (as the workbench that shows its
     file describes it; a file of the project as the library lists it; else a plain one), and where a reference's
     picture of the viewer is on screen ── */
  const fileReference = React.useRef<(path: string) => Reference | null>(() => null);
  fileReference.current = (path) => {
    const file = listing?.files.find((f) => f.path === path) ?? listing?.pages.find((f) => f.path === path);
    return file ? referenceOf(library.refOfFile(file)) : null;
  };
  React.useEffect(() => {
    if (!front) return;
    studioHost?.serve?.({
      describe: async (links) => {
        const described = await describeLinks(links);
        return described.map((reference, i) => {
          /* a workbench's own description stands; a plain one of a file is the library's */
          if (!reference || reference.owner) return reference;
          const read = parseLink(links[i]!);
          return read && !read.fragment ? fileReference.current(read.path) ?? reference : reference;
        });
      },
      frame: (reference) => (studioRefOf(reference) ? null : frameOf(reference)),
      /* an example's folder is fetched as its message is sent (where its files are read) */
      complete: (references) => Promise.all(references.map(async (reference) => {
        const own = studioRefOf(reference);
        if (own?.kind !== 'example') return own ? reference : completeReference(reference);
        if (own.folder) return reference;
        const folder = await exampleFolder(own.id).catch(() => undefined);
        return folder ? { ...referenceOf({ ...own, folder }), ...(reference.image ? { image: reference.image } : {}) } : reference;
      })),
    });
  }, [front]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => {
    if (front && shown.pluginsRead && loaded?.project.id === projectId) {
      studioHost?.workbenchChanged?.({ projectId, current: shown.nowShown, available: shown.workModes, hidden: layout.editorHidden });
    }
  }, [front, projectId, loaded?.project.id, shown.pluginsRead, shown.nowShown, shown.workModes, layout.editorHidden]);
  /* going behind: what plays in its workbench stops (the wiring is still its own this moment: shell/frame) */
  const wasFront = React.useRef(front);
  React.useLayoutEffect(() => {
    if (wasFront.current && !front) wiringStore.get()?.pause?.();
    wasFront.current = front;
  }, [front]);
  /* what was asked of a workbench that was not there yet (studio/hub) is not given to one of the next project */
  React.useEffect(() => forgetAsked, [projectId]);

  /* ── the page's places: what a workbench draws outside its own element goes into one of them ── */
  const [slotOver, setSlotOver] = React.useState<HTMLDivElement | null>(null);
  const [slotOverLibrary, setSlotOverLibrary] = React.useState<HTMLDivElement | null>(null);
  /** `over`: over the page (dialogs), before the page's own windows and the library's pane, which the shell draws;
   *  `overLibrary`: over the page after the pane (what is laid over it). */
  const slots = React.useMemo(() => (slotOver && slotOverLibrary ? { over: slotOver, overLibrary: slotOverLibrary } : null), [slotOver, slotOverLibrary]);
  const slotRefs = React.useMemo(() => ({ over: setSlotOver, overLibrary: setSlotOverLibrary }), []);

  return {
    projectId, windowProjectId, chatAlone, toast, showToast, slots, slotRefs,
    loaded, setLoaded, failure: read.failure, slowRead: read.slow, stuckRead: read.stuck, readAgain: read.readAgain, firstRead: read.firstRead, adoptFilm: read.adoptFilm, readFilm: read.readFilm, listFiles: read.listFiles,
    filesTick, rawListing, facts, pageFailures, probeMedia, proxies, onUndecoded, prioritizePlayback, prioritizeSeek: priority.seek, prefsTick, folder, mediaSources, listing,
    mediaMade, madeWords, madeVersions, missingMedia, setMissingMedia, findMissing,
    projectApi, onPick, onBring, onRelink, onCollect, onImport, onMove, onMoveCheck, onDelete, onExtractAudio, onNewFolder, reveal, renameProject,
    projectSidebar,
    ...shown,
    ...layout,
    ...library,
    ...windows,
  };
}

/** A place of the page's that takes no room of its own: what is put in it is laid out as its parent's. */
const PLACE = { display: 'contents' } as const;

/**
 * The project's page: its frame told, and the page itself, which is the shell's. The top bar is drawn first
 * (shell/top-bar); the arrangement among the page's panels, its blocks' slots laid out (shell/arrangement), and the
 * elements that draw into them (the edit's, a plugin's: shell/workbenches) go where the panes are, and after them what
 * takes their place: a plugin's surface, a kept workbench's box (shell/workbenches); the page's own windows, the library's pane
 * (shell/library) and the layout's seams and editor (shell/layout) are drawn over the page; the other places are
 * filled by the workbench for now (see `slots`), each until it is the shell's own. Nothing of a workbench is drawn
 * before the frame is told with its places, so one never reads an empty frame. While the project is being read the
 * loading screen is here, and why it could not be read once it could not, and the page is not shown. The toast is
 * drawn over everything.
 */
/* a page kept behind the one in front (lib/page-front): laid out as it would be, unseen, untouched */
const FRONT_LAYER: React.CSSProperties = { display: 'contents' };
const BEHIND_LAYER: React.CSSProperties = { position: 'fixed', inset: 0, zIndex: -1, visibility: 'hidden', pointerEvents: 'none' };

export function ProjectFrame({ projectId, front = true }: { projectId: string; front?: boolean }) {
  const t = useT();
  const state = useProjectFrame(projectId, front);
  usePublishFrame(state, front);
  const { loaded, failure, slots, slotRefs } = state;
  /* set after the frame is told (the layout effect above runs first), and drawn again before the page is painted */
  const [told, setTold] = React.useState(false);
  React.useLayoutEffect(() => { setTold(true); }, []);
  const read = Boolean(loaded) && !failure;
  const picking = read && state.newWorkbenchTab === 'active' && !state.chatPending;
  const editorDisplay = state.editorHidden ? { display: 'none' } : PLACE;
  /* until the chat says its conversation, no editor is shown: its place says the project is opening (shell/workbenches
     useChatPending, EditorPending) */
  const pendingDisplay = state.chatPending ? { ...editorDisplay, visibility: 'hidden' as const } : editorDisplay;
  /* a sidebar page (the Community, the library, the projects) drawn over the editor: the editor under it takes no
     focus and no keys (2026-11-30: Cut's speed window opened over the Community) */
  const covered = useSidePageShown();
  /* and what plays in it stops, as it does going behind or as another workbench is shown: unseen under the Community,
     Cut's film played on (River, 2026-12-11, its export's Share to Community) */
  const wasCovered = React.useRef(covered);
  React.useLayoutEffect(() => {
    if (front && covered && !wasCovered.current) wiringStore.get()?.pause?.();
    wasCovered.current = covered;
  }, [front, covered]);
  /* the toast in the middle of the editor's room, not the window's: the app's chat column (lib/host `panel`) is drawn
     over the page, and a pill centered in the window went half under it (2026-12-11, Cut's "captions made" notice).
     The room is the arrangement shown's, between the column, the docked library and the window's edge. */
  const dock = (state.keptOpen != null ? state.keptDocks[state.keptOpen] : undefined) ?? state.amongDock;
  const toastRoom = React.useMemo(() => (state.editorHidden ? undefined : { left: dock.inset.left, right: dock.inset.right, bottom: dock.inset.bottom }),
    [state.editorHidden, dock.inset.left, dock.inset.right, dock.inset.bottom]);
  return (
    <FrontContext.Provider value={front}>
    {/* in front, the page as it is; behind (lib/page-front), laid out unseen and untouched, its state kept */}
    {/* Keep fast switches on the previous frame. Once Studio retries, the desktop can show its progress. */}
    <div data-page-layer="" data-page-front={front ? '' : undefined}
      data-project-opening={front && state.slowRead && !loaded && !failure ? state.windowProjectId : undefined}
      style={front ? FRONT_LAYER : BEHIND_LAYER} inert={!front} aria-hidden={front ? undefined : true}>
      {/* why it could not be read, and the way to read it again (Studio busy for long, or its answer) or to leave it */}
      {failure ? (
        <div data-page-ready="error" className="workspace-shell flex flex-col items-center justify-center gap-4 bg-[var(--bg-app)] px-8 text-center text-[13px] text-[var(--text-muted)]">
          <p className="max-w-[420px] leading-[20px]">{state.stuckRead ? t('projects.openStuck') : failure}</p>
          <div className="flex items-center gap-2">
            <button type="button" onClick={state.readAgain} className="rounded-lg bg-[var(--text)] px-3 py-1.5 font-medium text-[var(--bg-app)] hover:opacity-90">{t('projects.openAgain')}</button>
            <button type="button" onClick={() => leaveProject('/projects')} className="rounded-lg border border-[var(--border)] px-3 py-1.5 hover:bg-[var(--bg-hover)]">{t('nav.projects')}</button>
          </div>
        </div>
      ) : null}
      {!loaded && !failure ? <BrandLoadingScreen labelKey="projects.opening" noteKey={state.slowRead ? 'projects.openingSlow' : undefined} /> : null}
      {/* `data-project-shown`: the project is laid out (lib/navigate showProjectHere waits for it) */}
      <div className="workspace-shell flex flex-col bg-[var(--bg-app)]" style={read ? undefined : { display: 'none' }} data-project-shown={read && told && slots ? projectId : undefined}>
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          {/* the lines between the panels are this ground */}
          <div className="relative z-10 grid min-h-0 min-w-0 flex-1 bg-[var(--dock-line)]" style={{ gridTemplateColumns: 'minmax(0, 1fr)', gridTemplateRows: 'auto minmax(0, 1fr)', gridTemplateAreas: '"bar" "main"' }}>
            <TopBar frame={state} />
            <div style={pendingDisplay} inert={picking || state.editorHidden || covered || state.chatPending}>
              {told && slots ? <><Arrangement frame={state} /><AmongPanes frame={state} /></> : null}
              <InPanesPlace frame={state} />
            </div>
            {state.chatPending && !state.editorHidden ? <EditorPending frame={state} /> : null}
          </div>
        </div>
        {picking && <div style={editorDisplay}><NewWorkbenchPage frame={state} /></div>}
        <div ref={slotRefs.over} style={editorDisplay} />
        <PageWindows frame={state} />
        <LibraryPlace frame={state} />
        {!state.editorHidden && <LayoutOver frame={state} />}
        <div ref={slotRefs.overLibrary} style={editorDisplay} />
        <PageAsks frame={state} />
      </div>
      {/* in a layer of its own, as the page is one: the toast stays under the dialogs put on the body */}
      <div className="fixed"><Toast toast={state.toast.current} room={toastRoom} /></div>
    </div>
    </FrontContext.Provider>
  );
}
