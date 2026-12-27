/**
 * Saved, the person's own library for every project (studio/server/saved.mjs), as the media pane shows it: its files
 * and folders listed as a project's media are (`saved/` in place of `assets/`), with where their pictures, sounds and
 * bytes come from, and the pane's changes made there. Read again whenever something is put in it from anywhere in
 * Studio, and when the window comes back (a file may have been put in its folder from the file manager).
 */
import React from 'react';
import type { ImportProgress } from '@/components/MediaPool';
import { macHeic } from '../../../../src/media-kind.mjs';
import { studioHost } from './host';
import { mediaFetch } from './media-queue';
import {
  factsOfProbe, mediaListingOf, usesStudioPoster, type FilesListing, type MediaFacts, type MediaListing, type MediaResult, type MediaSources, type WorkspaceResource,
} from './workspace-resources';
import { keptList } from './kept-list.ts';
import { recycleRefusalOf } from './recycle.ts';
import type { Thrown } from './library-bin';

/** The library's top folder as its paths name it. */
export const SAVED = 'saved';

let version = 0;
const listeners = new Set<() => void>();
/** The library as the film's origin serves it (its listing says), where a saved page plays: '' until it is read. */
let folder = '';

/** A listing read elsewhere (lib/library-wall) says where the film's origin serves the library, as those read here do. */
export function knowSavedFolder(next: unknown): void { if (typeof next === 'string') folder = next; }

/** Read the library again (something was put in it, or may have been). */
export function refreshSaved(): void {
  version += 1;
  for (const fn of listeners) fn();
}

export function useSavedRevision(): number {
  return React.useSyncExternalStore(
    fn => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    () => version,
    () => version,
  );
}

const enc = (path: string) => encodeURIComponent(path);
const media = (what: string, path: string, v: number) => `/api/saved/media?what=${what}&path=${enc(path)}&v=${v}`;

/** Where the library's pictures, sounds and bytes come from. A bundle is pictured by its poster. */
/** A page of the library, at its place there (from its top), on the film's origin; none before the listing is read. */
const pageAt = (rel: string) => (folder ? `${folder}${rel.split('/').map(encodeURIComponent).join('/')}` : undefined);

/* a bundle with a file of its own (a clip of a sound, a video or a picture) is heard, played and pictured as that file */
const own = (f: { path: string; bundle?: { file?: string } }) => f.bundle?.file?.split('#')[0] ?? f.path;
const fragmentOf = (f: { bundle?: { file?: string } }) => {
  const at = f.bundle?.file?.indexOf('#') ?? -1;
  return at >= 0 ? f.bundle!.file!.slice(at) : '';
};

export const savedSources: MediaSources = {
  file: (f) => (f.bundle && !f.bundle.file ? `/api/saved/poster?path=${enc(f.path)}&v=${Math.round(f.mtimeMs)}` : `/api/saved/file?path=${enc(own(f))}&v=${Math.round(f.mtimeMs)}${fragmentOf(f)}`),
  videoCopy: (f) => `/api/saved/playback?path=${enc(own(f))}&v=${Math.round(f.mtimeMs)}${fragmentOf(f)}`,
  poster: (f) => (f.bundle && (!f.bundle.file || f.kind !== 'video') ? `/api/saved/poster?path=${enc(f.path)}&v=${Math.round(f.mtimeMs)}` : usesStudioPoster(f) ? media('poster', own(f), Math.round(f.mtimeMs)) : undefined),
  still: (f) => (folder && macHeic(own(f)) ? `${pageAt(own(f).slice(SAVED.length + 1))}?v=${Math.round(f.mtimeMs)}` : undefined),
  frame: (f, ms, width) => (f.bundle ? undefined : `${media('frame', own(f), Math.round(f.mtimeMs))}&ms=${Math.round(ms)}&w=${width}`),
  probe: (f) => (f.bundle ? undefined : media('probe', own(f), Math.round(f.mtimeMs))),
  wave: (f) => media('wave', own(f), Math.round(f.mtimeMs)),
  pagePoster: (f) => (f.bundle ? `/api/saved/poster?path=${enc(f.path)}&v=${Math.round(f.mtimeMs)}` : undefined),
  /* a page saved, or a page clip: its page, played as a project's is; a page put in the library as a file: itself */
  pageSurface: (f) => (f.bundle ? (f.bundle.page ? pageAt(f.bundle.page) : undefined) : pageAt(f.path.slice(SAVED.length + 1))),
};

export interface FileNavStats {
  total: number;
  unfiled: number;
  untagged: number;
  /** By path relative to the library root, including indexed files in subfolders. */
  folders: Readonly<Record<string, { count: number; hasChildren: boolean }>>;
}

export interface SavedMediaListing extends MediaListing {
  navStats?: FileNavStats;
  /** what the person said of each file listed (its identity, tags, stars, a note: lib/library-meta), by its path */
  meta: Readonly<Record<string, { id: string; tags?: string[]; rating?: number; note?: string }>>;
  /** listed as duplicates: each file's group (the same bytes) */
  dupes: Readonly<Record<string, string>>;
  ready: boolean;
  loading: boolean;
  error: boolean;
}
/**
 * Only the current directory is read; the recent view uses the already visited index. `base`: a folder of the library
 * (relative to its top) shown as the top, as the media drawer shows a place of the shelf; `at` is then within it.
 */
export function useSavedListing(on: boolean, probe = true, options: { at?: string; view?: string; query?: string; base?: string; probeAll?: boolean } = {}): SavedMediaListing {
  const seen = useSavedRevision();
  const base = options.base ?? '';
  const at = base ? (options.at ? `${base}/${options.at}` : base) : options.at ?? '';
  const view = options.view ?? '';
  const query = options.query ?? '';
  const key = JSON.stringify([at, view, query]);
  type ScopedFiles = FilesListing & { navStats?: FileNavStats; made?: string[]; scanned?: string[]; at?: string; missing?: boolean; catalog?: { items?: Record<string, { id: string; tags?: string[]; rating?: number; note?: string }> }; dupes?: Record<string, string> };
  const [loaded, setLoaded] = React.useState<{ key: string; revision: number; body: ScopedFiles } | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [facts, setFacts] = React.useState<ReadonlyMap<string, MediaFacts>>(new Map());
  const directories = React.useRef(new Set<string>());
  const scanned = React.useRef(new Set<string>());
  React.useEffect(() => {
    if (!on) return;
    let live = true;
    const abort = new AbortController();
    setFailed(false);
    const params = new URLSearchParams({ at: at ? `${SAVED}/${at}` : SAVED });
    if (view) params.set('view', view);
    if (query.trim()) params.set('q', query.trim());
    const timer = setTimeout(() => { void fetch(`/api/saved/files?${params}`, { cache: 'no-store', signal: abort.signal }).then(async response => {
      if (!response.ok) throw new Error('listing failed');
      return response.json() as Promise<ScopedFiles & { folder?: string }>;
    }).then(body => {
      if (!live) return;
      if (typeof body.folder === 'string') folder = body.folder;
      const nextDirs = new Set(body.folders.map(path => path.slice(SAVED.length + 1)));
      const scope = body.at === SAVED ? '' : body.at?.slice(SAVED.length + 1) ?? at;
      if (!body.missing && (!view || view === 'computer')) {
        const removed = [...directories.current].filter(path => path.split('/').slice(0, -1).join('/') === scope && !nextDirs.has(path));
        for (const path of directories.current) if (removed.some(parent => path === parent || path.startsWith(`${parent}/`))) directories.current.delete(path);
      }
      for (const path of nextDirs) directories.current.add(path);
      for (const path of body.scanned ?? []) scanned.current.add(path === SAVED ? '' : path.slice(SAVED.length + 1));
      setLoaded({ key, revision: seen, body });
    }, () => { if (live) setFailed(true); }); }, query.trim() ? 220 : 0);
    return () => { live = false; clearTimeout(timer); abort.abort(); };
  }, [on, seen, key]);
  React.useEffect(() => {
    if (!on) return;
    const back = () => refreshSaved();
    window.addEventListener('focus', back);
    return () => window.removeEventListener('focus', back);
  }, [on]);
  const raw = loaded?.body;
  // Browsing probes one batch. An explicit filter or sort on dimensions or duration
  // needs the facts for all matching files, even those beyond the first page.
  React.useEffect(() => {
    if (!on || !probe || !raw || loaded?.key !== key) return;
    let live = true;
    let next = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const abort = new AbortController();
    const pending = new Map<string, MediaFacts>();
    const candidates = options.probeAll ? raw.files : raw.files.slice(0, 160);
    const offline = Object.entries(raw.links ?? {}).filter(([, link]) => link.missing).map(([path]) => path);
    const flush = () => { clearTimeout(timer); timer = undefined; if (!live || !pending.size) return; const batch = new Map(pending); pending.clear(); setFacts(previous => new Map([...previous, ...batch])); };
    const work = async () => {
      while (live && next < candidates.length) {
        const file = candidates[next++]!;
        const stamp = `${file.path}@${file.mtime}`;
        if (file.saved || !['video', 'audio', 'image'].includes(file.kind) || facts.has(stamp) || offline.some(path => file.path === path || file.path.startsWith(`${path}/`))) continue;
        try {
          const response = await mediaFetch(media('probe', file.path, file.mtime), { signal: abort.signal }, 'background');
          const value = response.ok ? await response.json() : null;
          if (live && value) { pending.set(stamp, factsOfProbe(value)); timer ??= setTimeout(flush, 120); }
        } catch { /* cached/offline rows stay available */ }
      }
      if (live) flush();
    };
    void Promise.all([work(), work()]);
    return () => { live = false; abort.abort(); clearTimeout(timer); };
  }, [raw, key, on, probe, options.probeAll]);
  return React.useMemo(() => {
    const same = loaded?.key === key;
    const sameDirectory = loaded && JSON.parse(loaded.key)[0] === at && JSON.parse(loaded.key)[1] === view;
    const body: ScopedFiles = sameDirectory && raw ? raw : { files: [], folders: [], pages: [], links: raw?.links ?? {} };
    const versions = new Map(body.files.map(file => [file.path, file.mtime]));
    const listing = mediaListingOf(body, path => facts.get(`${path}@${versions.get(path)}`), body.made, base ? `${SAVED}/${base}` : SAVED);
    const dirs = new Set(directories.current);
    for (let path = at; path; path = path.split('/').slice(0, -1).join('/')) dirs.add(path);
    /* folders as the pane names them: from the top shown */
    const within = (paths: Iterable<string>) => (base ? [...paths].flatMap(path => (path.startsWith(`${base}/`) ? [path.slice(base.length + 1)] : [])) : [...paths]);
    return { ...listing, meta: body.catalog?.items ?? {}, dupes: body.dupes ?? {}, dirs: within(dirs), made: within(dirs), scannedDirs: [...within(scanned.current), ...(base && scanned.current.has(base) ? [''] : [])], loading: !same || loaded?.revision !== seen,
      /* read again (the window focused, a file changed): what it had stays shown until the new reading is in, so the
         files never blink out and back */
      // These counts are library-wide and can stay visible while the next directory loads.
      navStats: raw?.navStats, ready: Boolean(same && !failed), error: failed };
  }, [raw, loaded, key, facts, failed, seen, at, base]);
}

const result = async (res: Response): Promise<MediaResult> => (res.ok ? 'ok' : res.status === 409 ? recycleRefusalOf(await res.json().catch(() => null)) ?? 'taken' : 'failed');
const send = (method: string, url: string, body: unknown) => fetch(url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

/** Of many moved at once those that went, with where they are (`copied`: to another disk, and the original stays), and those that did not (`taken`: something is there already). */
export interface MovedMany { moved: { from: string; path: string; copied?: true }[]; failed: { from: string; taken: boolean }[] }
/** What could not come in, by its name, and the server's word for why. */
export interface NotIn { name: string; error: string }
/** How something came in: it `stays` where it was (its path there) and is only pointed at, or was copied from the `card` of that name. */
export interface CameIn { stays?: string; card?: string }
/** What is said while things come in: of each that can not come, which then does not keep the rest out; of each that was `there` already; how each came, in the order they landed; and how far a card is copied. */
export interface Bringing { failed?: (one: NotIn) => void; there?: (path: string) => void; came?: (all: readonly CameIn[]) => void; card?: (done: number, all: number) => void }
/** `own`: files as the person has it in Settings, kept in the library or where they are. */
export type BringMode = 'auto' | 'link' | 'copy' | 'own';
/** How often it is asked how far a card is (ms). */
const CARD_ASKED = 700;

/** The media pane's changes, made in the library; each reads it again. */
export const savedActions = {
  move: async (from: string, to: string) => (await savedActions.moveTo(from, to)).answer,
  /** The same, with where it is now; `copied`: to another disk, and the original stays where it is. */
  moveTo: async (from: string, to: string): Promise<{ answer: MediaResult; path: string; copied: boolean }> => {
    const response = await send('PATCH', '/api/saved/files', { from, to });
    const done = response.ok ? await response.json() as { path: string; copied?: true } : null;
    const answer = await result(response);
    refreshSaved();
    return { answer, path: done?.path ?? to, copied: Boolean(done?.copied) };
  },
  /** Many at once, each for itself; the folders they go to are made. `empties`: folders taken away after that, if nothing is in them. */
  moveMany: async (moves: readonly (readonly [from: string, to: string])[], empties: readonly string[] = []): Promise<MovedMany> => {
    const response = await send('PATCH', '/api/saved/files', { moves, ...(empties.length ? { empties } : {}) });
    const answer = await response.json().catch(() => null) as MovedMany | null;
    refreshSaved();
    if (!response.ok || !answer) throw new Error('move');
    return answer;
  },
  /**
   * Into the system's trash (studio/server library-bin.mjs), a folder with all that is in it, a recording with what is
   * said in it; a folder that is only pointed at is let go of. What can not go does not keep the rest.
   */
  throwAway: async (paths: readonly string[]): Promise<Thrown> => {
    const response = await send('POST', '/api/saved/bin', { paths });
    const answer = await response.json().catch(() => null) as Omit<Thrown, 'at'> | null;
    const at = performance.now();
    refreshSaved();
    if (!response.ok || !answer) throw new Error('bin');
    return { ...answer, at };
  },
  /** Out of the library and left on the disk where they are, for what lies in a folder kept elsewhere; `out` false: listed again. */
  leaveOut: async (paths: readonly string[], out = true): Promise<readonly string[]> => {
    const response = await send('POST', '/api/saved/left', { paths, out });
    const answer = await response.json().catch(() => null) as { left?: string[] } | null;
    refreshSaved();
    if (!response.ok || !answer?.left) throw new Error('left');
    return answer.left;
  },
  remove: async (path: string): Promise<MediaResult> => savedActions.throwAway([path]).then(({ thrown }) => (thrown.length ? 'ok' : 'failed'), () => 'failed'),
  /** Undone, by the ids they are kept by for it: where they were. Answers where each is. */
  putBack: async (ids: readonly string[]): Promise<{ back: { id: string; path: string }[]; failed: { id: string }[] }> => {
    const response = await send('POST', '/api/saved/bin/restore', { ids });
    const answer = await response.json().catch(() => null) as { back: { id: string; path: string }[]; failed: { id: string }[] } | null;
    refreshSaved();
    if (!response.ok || !answer) throw new Error('bin');
    return answer;
  },
  /** What was brought in or made a moment ago is no more (Undo): into the system's trash, one only pointed at let go of. */
  unmake: async (path: string) => { const r = await result(await fetch(`/api/saved/files?path=${enc(path)}`, { method: 'DELETE' })); refreshSaved(); return r; },
  newFolder: async (path: string) => { const r = await result(await send('POST', '/api/saved/folders', { path })); refreshSaved(); return r; },
  /** A clip's frame at `ms` as a picture of its own beside it, dated as its moment was; `into`: the folder for it where
   nothing can be written there. Resolves with where it is. */
  keepFrame: async (file: WorkspaceResource & { takenMs?: number }, ms: number, into: string): Promise<string> => {
    const response = await send('POST', '/api/saved/still', { path: file.path, ms: Math.round(ms), into, ...(file.takenMs ? { taken: file.takenMs } : {}) });
    if (!response.ok) throw new Error('frame');
    const { path } = await response.json() as { path: string };
    refreshSaved();
    return path;
  },
  reveal: (path: string, original = false) => { void send('POST', '/api/saved/reveal', { path, original }); },
  /** Copied out into a folder of this computer, as they are: how many are there now, and the names of those that are not. */
  copyOut: async (paths: readonly string[], to: string): Promise<{ done: string[]; failed: string[] }> => {
    const response = await send('POST', '/api/saved/export', { paths, to });
    const answer = await response.json().catch(() => null) as { done?: string[]; failed?: string[] } | null;
    if (!response.ok || !answer?.done) throw new Error('export');
    return { done: answer.done, failed: answer.failed ?? [] };
  },
  relink: async (path: string, to: string) => { const res = await send('POST', '/api/saved/relink', { path, to }); if (!res.ok) throw new Error(String((await res.json()).error)); refreshSaved(); },
  /** Files or folders of this computer (their paths) brought in, taking no room where the disk allows (`auto`), or
   linked where they are kept (`link`); what is on a camera's card is copied either way. Resolves with where each landed. */
  bring: async (paths: string[], into: string, mode: BringMode = 'auto', { failed, there, came, card }: Bringing = {}): Promise<string[]> => {
    const ticket = card ? crypto.randomUUID() : '';
    const asking = card ? setInterval(() => { void fetch(`/api/saved/files/bring?ticket=${ticket}`).then((r) => r.json()).then((far: { done?: number; all?: number }) => { if (far.all) card(far.done ?? 0, far.all); }, () => {}); }, CARD_ASKED) : undefined;
    const r = await send('POST', '/api/saved/files/bring', { paths, into, mode, ...(failed ? { each: true } : {}), ...(ticket ? { ticket } : {}) }).finally(() => clearInterval(asking));
    const body = await r.json().catch(() => ({})) as { landed?: string[]; there?: string[]; came?: CameIn[]; failed?: NotIn[]; error?: string };
    refreshSaved();
    if (!r.ok) throw new Error(body.error ?? 'failed');
    if (failed) body.failed?.forEach(failed);
    if (there) for (const path of body.there ?? []) there(path);
    came?.(body.came ?? []);
    return body.landed ?? [];
  },
  folders: async (at: string): Promise<string[]> => { const response = await fetch(`/api/saved/files?at=${enc(at ? `${SAVED}/${at}` : SAVED)}`); if (!response.ok) throw new Error('Could not read this folder.'); const body = await response.json() as FilesListing; return body.folders.map(path => path.slice(SAVED.length + 1)); },
  transfer: async (paths: string[], into: string, mode: 'copy' | 'link'): Promise<string[]> => {
    const r = await send('POST', '/api/saved/files/transfer', { paths, into, mode });
    const body = await r.json().catch(() => ({})) as { landed?: string[]; error?: string };
    refreshSaved();
    if (!r.ok) throw new Error(body.error ?? 'failed');
    return body.landed ?? [];
  },
  /** Files sent from the page, one at a time, each one's bytes sent reported as it goes. `onFailed`, `onThere`: as in bring. */
  upload: async (files: File[], into: string, onProgress: ImportProgress, failed: string, onFailed?: (one: NotIn) => void, onThere?: (path: string) => void): Promise<string[]> => {
    const landed: string[] = [];
    for (const [i, file] of files.entries()) {
      // eslint-disable-next-line no-await-in-loop
      const { ok, body } = await new Promise<{ ok: boolean; body: { path?: string; there?: true; error?: string } }>((done) => {
        const xhr = new XMLHttpRequest();
        xhr.open('PUT', `/api/saved/files?path=${enc(`${into}/${file.name}`)}`);
        xhr.upload.onprogress = (e) => { if (e.lengthComputable && e.total > 0) onProgress(i, Math.min(0.99, e.loaded / e.total)); };
        xhr.onload = () => { let body = {}; try { body = JSON.parse(xhr.responseText); } catch { /* none */ } done({ ok: xhr.status >= 200 && xhr.status < 300, body }); };
        xhr.onerror = () => done({ ok: false, body: {} });
        xhr.send(file);
      });
      if (!ok && onFailed) { onFailed({ name: file.name, error: String(body.error ?? failed) }); continue; }
      if (!ok) { refreshSaved(); throw new Error(String(body.error ?? failed)); }
      if (body.path) { if (body.there && !landed.includes(body.path)) onThere?.(body.path); landed.push(body.path); }
      onProgress(i, 1, body.path);
    }
    refreshSaved();
    return landed;
  },
};

/**
 * Files dropped or picked into Mine, into `into`: in the app a dropped file's path is known, so it is brought in on
 * this computer (each card giving way to it as it lands); in a browser it is sent through the page. `told`: as in
 * savedActions.bring.
 */
export function importIntoSaved(files: File[], into: string, onProgress: ImportProgress, failed: string, mode: BringMode = 'auto', told: Bringing = {}): Promise<string[]> {
  const paths = files.map((file) => studioHost?.folders?.pathOf(file) ?? '');
  if (paths.length && paths.every(Boolean)) return savedActions.bring(paths, into, mode, told).then((landed) => { landed.forEach((path, i) => onProgress(i, 1, path)); return landed; });
  // Browser drops without absolute paths cannot be linked. Never silently copy instead.
  if (mode === 'link') return Promise.reject(new Error(failed));
  return savedActions.upload(files, into, onProgress, failed, told.failed, told.there);
}

/** Media of this computer picked in the system's dialog (a folder by the app's own, where there is one): its paths. */
export async function pickFromComputer(title: string, folder: boolean): Promise<string[] | 'no-dialog'> {
  if (folder && studioHost?.folders?.pick) { const path = await studioHost.folders.pick({ title }); return path ? [path] : []; }
  if (!folder && studioHost?.folders?.pickFiles) return studioHost.folders.pickFiles({ title });
  const res = await send('POST', folder ? '/api/pick-folder' : '/api/pick-files', { title });
  if (res.status === 501) return 'no-dialog';
  const answer = await res.json().catch(() => ({})) as { path?: unknown; paths?: unknown };
  if (!res.ok) return [];
  return folder ? (typeof answer.path === 'string' ? [answer.path] : []) : Array.isArray(answer.paths) ? answer.paths.map(String) : [];
}

/* ── the person's own files starred: among the favorites by their identity, shown under 收藏 wherever they are ── */

const starredOf = async (response: Response): Promise<readonly string[] | null> => {
  const body = await response.json().catch(() => null) as { paths?: string[] } | null;
  return response.ok && Array.isArray(body?.paths) ? body.paths : null;
};
const stars = keptList({
  read: async () => starredOf(await fetch('/api/saved/star', { cache: 'no-store' })),
  tell: async ([path], on) => starredOf(await send('PUT', '/api/saved/star', { path, on })),
});
/* for as many tiles as there are, one set of them, and one reading each time the library changed */
let shown: { of: readonly string[] | null; paths: ReadonlySet<string> } = { of: null, paths: new Set() };
const starredNow = () => { const of = stars.now(); if (shown.of !== of) shown = { of, paths: new Set(of) }; return shown.paths; };
let starsReadFor = -1;

/** The places of the person's own files starred, the last starred last. */
export function useStarredSaved(): ReadonlySet<string> {
  const seen = React.useSyncExternalStore(stars.subscribe, starredNow, starredNow);
  const revision = useSavedRevision();
  React.useEffect(() => { if (starsReadFor !== revision) { starsReadFor = revision; void stars.read(); } }, [revision]);
  return seen;
}

/** One of the person's own files starred, or no longer (`on`). */
export async function starSaved(path: string, on: boolean): Promise<void> {
  await stars.change([path], on);
  refreshSaved();
}
