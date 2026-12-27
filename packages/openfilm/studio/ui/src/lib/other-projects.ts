/**
 * Other projects' media, seen from where the person is (the drawer's Media › Other projects, the Library's Projects):
 * each project's own files as its media pane lists them, served from its own folder. They are only looked at there:
 * a file used in a film is copied into that film's assets first (api.fromProject), so every project keeps its own.
 */
import * as React from 'react';
import { api, type Listing, type Project } from '@/api';
import { macHeic } from '../../../../src/media-kind.mjs';
import { batchMap } from './batch-map';
import { mediaProbeTargets } from './media-probes';
import { mediaFetch } from './media-queue';
import { factsOfProbe, mediaListingOf, usesStudioPoster, type MediaListing, type MediaSources } from './workspace-resources';

/** How a project's files are reached: from its folder on the film's origin, its posters and waves by its id. */
export function projectMediaSources(projectId: string, folder: string, tick: number | string = 0): MediaSources {
  const id = encodeURIComponent(projectId);
  const media = (what: string, path: string, mtime: number | string) => `/api/projects/${id}/media?what=${what}&path=${encodeURIComponent(path)}&v=${mtime}`;
  const onOrigin = (path: string) => `${folder}${path.split('/').map(encodeURIComponent).join('/')}`;
  return {
    file: (f) => `${onOrigin(f.path)}?of-original=1&v=${Math.round(f.mtimeMs)}`,
    videoCopy: (f) => `/api/projects/${id}/playback?path=${encodeURIComponent(f.path)}&v=${Math.round(f.mtimeMs)}`,
    poster: (f) => (usesStudioPoster(f) ? media('poster', f.path, Math.round(f.mtimeMs)) : undefined),
    still: (f) => (macHeic(f.path) ? `${onOrigin(f.path)}?v=${Math.round(f.mtimeMs)}` : undefined),
    frame: (f, ms, width) => `${media('frame', f.path, Math.round(f.mtimeMs))}&ms=${Math.round(ms)}&w=${width}`,
    probe: (f) => media('probe', f.path, Math.round(f.mtimeMs)),
    wave: (f) => media('wave', f.path, Math.round(f.mtimeMs)),
    pagePoster: (f) => media('poster', f.path, `${Math.round(f.mtimeMs)}.${tick}`),
    pageSurface: (f) => onOrigin(f.path),
  };
}

/** The person's projects but `except` (the one open) and those gone, the latest opened first; null until read (or with no `ask`; asked again as it changes). */
export function useOtherProjects(except: string | null, ask: string | boolean = true): Project[] | null {
  const [projects, setProjects] = React.useState<Project[] | null>(null);
  React.useEffect(() => {
    if (!ask) return;
    let live = true;
    void api.projects().then((list) => { if (live) setProjects(list); }, () => { if (live) setProjects([]); });
    return () => { live = false; };
  }, [ask]);
  return React.useMemo(() => projects
    ?.filter((p) => p.id !== except && !p.missing)
    .sort((a, b) => (b.openedAt ?? 0) - (a.openedAt ?? 0)) ?? null, [projects, except]);
}

/** A project's media (its files under assets/, its pages left out), each with its length and size once probed (as the
    project's own pane has them: a video dragged from it lands as long as it is), and how they are reached; null while
    read; `failed`: it could not be. */
export function useProjectMedia(projectId: string | null): { listing: MediaListing; sources: MediaSources } | { failed: true } | null {
  const [read, setRead] = React.useState<{ id: string; raw: (Listing & { folder: string }) | null } | null>(null);
  const [facts, setFacts] = React.useState<Map<string, ReturnType<typeof factsOfProbe>>>(() => new Map());
  React.useEffect(() => {
    if (!projectId) return;
    let live = true;
    setFacts(new Map());
    const factsIn = batchMap<string, ReturnType<typeof factsOfProbe>>((batch) => {
      if (live) setFacts((m) => { const next = new Map(m); for (const [path, f] of batch) next.set(path, f); return next; });
    }, 250);
    void api.filesWithFolder(projectId).then(
      (raw) => {
        if (!live) return;
        setRead({ id: projectId, raw });
        for (const { path, page, version } of mediaProbeTargets(raw, [], 0)) {
          if (page) continue;
          void mediaFetch(`/api/projects/${encodeURIComponent(projectId)}/media?what=probe&path=${encodeURIComponent(path)}&v=${version}`, undefined, 'background')
            .then((r) => (r.ok ? r.json() : null)).then((probe) => { if (probe && live) factsIn.set(path, factsOfProbe(probe)); }, () => {});
        }
      },
      () => { if (live) setRead({ id: projectId, raw: null }); },
    );
    return () => { live = false; factsIn.cancel(); };
  }, [projectId]);
  return React.useMemo(() => {
    if (!read || read.id !== projectId) return null;
    if (!read.raw) return { failed: true as const };
    const listing = mediaListingOf(read.raw, (path) => facts.get(path));
    return { listing: { ...listing, pages: [] }, sources: projectMediaSources(read.id, read.raw.folder) };
  }, [read, projectId, facts]);
}
