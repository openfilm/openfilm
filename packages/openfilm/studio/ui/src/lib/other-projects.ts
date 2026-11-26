/**
 * Other projects' media, seen from where the person is (the drawer's Media › Other projects, the Library's Projects):
 * each project's own files as its media pane lists them, served from its own folder. They are only looked at there:
 * a file used in a film is copied into that film's assets first (api.fromProject), so every project keeps its own.
 */
import * as React from 'react';
import { api, type Project } from '@/api';
import { mediaListingOf, type MediaListing, type MediaSources } from './workspace-resources';

/** How a project's files are reached: from its folder on the film's origin, its posters and waves by its id. */
export function projectMediaSources(projectId: string, folder: string, tick: number | string = 0): MediaSources {
  const id = encodeURIComponent(projectId);
  const media = (what: string, path: string, mtime: number | string) => `/api/projects/${id}/media?what=${what}&path=${encodeURIComponent(path)}&v=${mtime}`;
  const onOrigin = (path: string) => `${folder}${path.split('/').map(encodeURIComponent).join('/')}`;
  return {
    file: (f) => `${onOrigin(f.path)}?of-original=1&v=${Math.round(f.mtimeMs)}`,
    videoCopy: (f) => `/api/projects/${id}/playback?path=${encodeURIComponent(f.path)}&v=${Math.round(f.mtimeMs)}`,
    poster: (f) => (f.kind === 'video' ? media('poster', f.path, Math.round(f.mtimeMs)) : undefined),
    wave: (f) => media('wave', f.path, Math.round(f.mtimeMs)),
    pagePoster: (f) => media('poster', f.path, `${Math.round(f.mtimeMs)}.${tick}`),
    pageSurface: (f) => onOrigin(f.path),
  };
}

/** The person's projects but `except` (the one open) and those gone, the latest opened first; null until read (or with no `ask`). */
export function useOtherProjects(except: string | null, ask = true): Project[] | null {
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

/** A project's media (its files under assets/, its pages left out) and how they are reached; null while read; `failed`: it could not be. */
export function useProjectMedia(projectId: string | null): { listing: MediaListing; sources: MediaSources } | { failed: true } | null {
  const [read, setRead] = React.useState<{ id: string; got: { listing: MediaListing; sources: MediaSources } | { failed: true } } | null>(null);
  React.useEffect(() => {
    if (!projectId) return;
    let live = true;
    void api.filesWithFolder(projectId).then(
      (raw) => {
        if (!live) return;
        const listing = mediaListingOf(raw);
        setRead({ id: projectId, got: { listing: { ...listing, pages: [] }, sources: projectMediaSources(projectId, raw.folder) } });
      },
      () => { if (live) setRead({ id: projectId, got: { failed: true } }); },
    );
    return () => { live = false; };
  }, [projectId]);
  return read && read.id === projectId ? read.got : null;
}
