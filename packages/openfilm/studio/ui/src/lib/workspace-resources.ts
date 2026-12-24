/**
 * The project's media as the media pane, the source viewer and the inspector see it, and the few things they need
 * from the host: where a file's bytes, poster, waveform and page surface are (`MediaSources`), and what a change came
 * to (`MediaResult`).
 *
 * The host fills a `MediaListing` from Studio's API (`GET files`, plus `media?what=probe` for lengths and sizes) with
 * `mediaListingOf`, and turns the pane's callbacks into `PUT/PATCH/DELETE files` and `POST folders`.
 */
import { clipKind, macHeic, soundOnly } from '../../../../src/media-kind.mjs';
import { mediaFetch } from './media-queue.ts';
import type { RecycleRefusal } from './recycle.ts';

export type WorkspaceResourceKind = 'video' | 'image' | 'audio' | 'mg' | 'other';

/** One file of the project: a media file under assets/, or a web page (`kind: 'mg'`, one of the film's scenes). */
export interface WorkspaceResource {
  /** Project-relative path (`assets/clips/a.mp4`, `scenes/intro.html`): what clips name in film.html. */
  path: string;
  /** What the pane calls it: the file name, or a scene's name (see `pageName`). */
  name: string;
  /** Its folder under the media root ('' at the top). */
  dir: string;
  size: number;
  kind: WorkspaceResourceKind;
  mtimeMs: number;
  /** When it came into the project (a link: when it was made); its mtime when the server does not say */
  addedMs?: number;
  /**
   * The probed length. Dragging a clip onto the timeline needs it (a clip cannot be pulled longer than its source);
   * missing when it could not be probed, and the timeline then uses a cautious default.
   */
  durationMs?: number;
  /** A web page without a duration: it has no end, so on the timeline it takes a length of its own, as a still. */
  endless?: boolean;
  /** A web page that sets no size of its own: `w` × `h` is the size it is shown at alone (1920 × 1080). */
  reflows?: boolean;
  w?: number;
  h?: number;
  /** Source frame rate: shown, because 25 and 30 fps footage mixed in one film repeats frames after export. */
  fps?: number;
  /** A link to media kept elsewhere (a NAS, another disk): where it leads, and whether it can be reached now. */
  link?: MediaLink;
  /** Heavy footage's proxy for the preview (studio/server/proxies.mjs): waiting, being made (`ratio`), ready, failed. */
  proxy?: MediaProxy;
  /** In Saved, what Studio saved from a film (studio/server/saved.mjs): a clip, clips together, or a page with its files. */
  bundle?: SavedBundle;
}

/**
 * What a bundle of Saved is: a clip, a group of `count` clips, or a page; `props`: a component, the properties it offers.
 * A page, or a clip of one: `page`, where its page is in the library (from its top); a clip's `size` (what its page is
 * laid out at) and `overrides` (the changes made in it), so it plays as the film had it. A clip of a sound, a video or
 * a picture: `file`, its file (a `saved/` path), heard, played and pictured as the file itself.
 */
export interface SavedBundle {
  kind: 'clip' | 'group' | 'page';
  count?: number;
  props?: number;
  page?: string;
  file?: string;
  size?: { w: number; h: number };
  /** a clip's overrides of its page, as the plugin that saved it wrote them */
  overrides?: readonly Record<string, unknown>[];
}

/** A proxy of footage for the preview: `needed` when this browser does not decode the footage (nothing shows without
    it); `reason`, why it could not be made. */
export interface MediaProxy { state: 'waiting' | 'making' | 'ready' | 'failed'; ratio?: number; needed?: boolean; reason?: string }

/** What to say of a proxy (`t`: the UI's words): of one this browser needs, that the footage is being prepared to play. */
export function proxyText(proxy: MediaProxy, t: (path: string) => string): string {
  const percent = String(Math.round((proxy.ratio ?? 0) * 100));
  if (proxy.needed) {
    return proxy.state === 'making' ? t('media.copyMaking').replace('{p}', percent) : proxy.state === 'waiting' ? t('media.copyWaiting')
      : proxy.state === 'failed' ? t('media.copyFailed').replace('{reason}', proxy.reason ?? '') : t('media.copyReady');
  }
  return proxy.state === 'making' ? t('media.proxyMaking').replace('{p}', percent) : proxy.state === 'waiting' ? t('media.proxyWaiting')
    : proxy.state === 'failed' ? (proxy.reason ? t('media.proxyFailedWhy').replace('{reason}', proxy.reason) : t('media.proxyFailed')) : t('media.proxyReady');
}

/** Where a linked file or folder is kept (`to`, a full path); `missing`: it cannot be reached (a NAS that is off). */
export interface MediaLink { to: string; missing?: boolean }

export interface MediaListing {
  /** The media root's own name (`assets`), so folder paths relative to it can be made project paths. */
  dir: string;
  /** Every file under the media root (the pane shows the video, images and sound among them). */
  files: readonly WorkspaceResource[];
  /** Folders under the media root, relative to it, empty ones included. */
  dirs: readonly string[];
  /**
   * Folders a person made on purpose (relative to the media root): shown while empty. Any other folder shows only
   * with media in it. Missing: every listed folder counts as made.
   */
  made?: readonly string[];
  /** The film's pages, as `kind: 'mg'` resources. */
  pages: readonly WorkspaceResource[];
  /** Folders that are links to media kept elsewhere (relative to the media root). */
  linkedDirs?: Readonly<Record<string, MediaLink>>;
  /**
   * The project's other files (outside the media root, no page: what an agent made beside the film), each with its
   * folder relative to the project's (`dir`, '' its top), and those folders: what the pane shows under "Project files".
   */
  others?: readonly WorkspaceResource[];
  otherDirs?: readonly string[];
  scannedDirs?: readonly string[];
  loading?: boolean;
}

/** Where the pane's pictures, sounds and pages come from. Addresses should carry the file's version (its mtime). */
export interface MediaSources {
  /** The file's own bytes, including for downloading and sharing. */
  file(file: WorkspaceResource): string;
  /** POST queues a compatibility copy; GET serves it when ready. */
  videoCopy?(file: WorkspaceResource): string;
  /** A small picture of a video (or still), when there is one; undefined: none (a still then shows itself). */
  poster?(file: WorkspaceResource): string | undefined;
  /**
   * A still at its full size as the film shows it, when a browser does not draw the file's own bytes (a HEIC photo,
   * which the film's server makes a picture of). Undefined: the file itself is drawn.
   */
  still?(file: WorkspaceResource): string | undefined;
  /** A video's picture at a moment (ms), so many pixels wide. */
  frame?(file: WorkspaceResource, ms: number, width: number): string | undefined;
  /** What is found out of a file as it is looked into: JSON `{ duration, width, height, fps }`, in seconds. */
  probe?(file: WorkspaceResource): string | undefined;
  /** A sound's waveform, JSON `{ peaks: number[] }` with peaks 0..1 (a 503 is asked again: still being written). */
  wave(file: WorkspaceResource): string;
  /** A web page's own poster (its middle frame); undefined falls back to the timeline's frame, then an icon. */
  pagePoster?(file: WorkspaceResource): string | undefined;
  /**
   * A web page on its own, on the film's origin with Studio's bridge in it (`openfilm-studio` seek and play messages,
   * `openfilm-film` answers): the viewer plays a picked scene through it. Undefined: cannot be previewed.
   */
  pageSurface?(file: WorkspaceResource): string | undefined;
}

/** What a change to the files came to: done, refused because the name is taken, left where it is because the Recycle
 * Bin would not take it (Windows; lib/recycle.ts), or failed. */
export type MediaResult = 'ok' | 'taken' | 'failed' | RecycleRefusal;

/** What a probe found out about a media file (`media?what=probe`, in ms and px). */
export interface MediaFacts {
  durationMs?: number;
  /** Whether it has a sound: with no picture (`w`), a video file is a sound alone (film-doc soundOnly). */
  audio?: boolean;
  /** How many sounds it holds, when more than one (a recording with the microphone and the computer's sound apart). */
  sounds?: number;
  endless?: boolean;
  proxy?: MediaProxy;
  reflows?: boolean;
  w?: number;
  h?: number;
  fps?: number;
}

/** Studio's `GET files` answer. */
export interface FilesListing {
  files: readonly { path: string; kind: string; size: number; mtime: number; added?: number; saved?: SavedBundle & { durationMs?: number; w?: number; h?: number } }[];
  folders: readonly string[];
  /** `part`: in a part of the project (a folder the plugins' `parts` name), placed by what makes it */
  pages: readonly { path: string; size: number; mtime: number; part?: boolean }[];
  /** Links to media kept elsewhere, by project path (files and folders). */
  links?: Readonly<Record<string, MediaLink>>;
  /** The media folder as this project names it: `assets`, or a part's of its project (`../../assets`, a timeline's). */
  assets?: string;
  /** The project's other files (outside assets/, no page: an agent's brief, a picture it wrote at the top) and their folders. */
  others?: readonly { path: string; kind: string; size: number; mtime: number; added?: number }[];
  otherFolders?: readonly string[];
}

const MEDIA_KINDS: readonly string[] = ['video', 'image', 'audio'];

/** A scene in its own folder is called after the folder (`clips/orbit/index.html` is "orbit"), else by its file name. */
export function pageName(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return /^index\.html?$/i.test(name) && path.includes('/') ? path.split('/').slice(-2)[0]! : name.replace(/\.html?$/i, '');
}

/** A probe's answer (`{ duration, width, height, fps, audio }`, seconds) as `MediaFacts`. */
export function factsOfProbe(probe: { duration?: number; width?: number; height?: number; fps?: number; audio?: boolean; sounds?: number } | null | undefined): MediaFacts {
  const out: MediaFacts = {};
  if (probe?.duration && probe.duration > 0) out.durationMs = Math.round(probe.duration * 1000);
  if (probe?.width) out.w = probe.width;
  if (probe?.height) out.h = probe.height;
  if (probe?.fps) out.fps = probe.fps;
  if (typeof probe?.audio === 'boolean') out.audio = probe.audio;
  if (probe?.sounds && probe.sounds > 1) out.sounds = probe.sounds;
  return out;
}

/**
 * What a file is to the pane, from its name, as Studio's `GET files` says it (files.mjs kindOf); with what probing it
 * found, a video file that is a sound alone (a song kept as an .mp4, film-doc soundOnly) is a sound.
 */
export function resourceKindOf(path: string, facts?: MediaFacts | null): WorkspaceResourceKind {
  const kind = clipKind(path.slice(path.lastIndexOf('/') + 1));
  if (soundOnly(path, facts)) return 'audio';
  return kind === 'still' ? 'image' : kind === 'sound' ? 'audio' : kind === 'page' ? 'mg' : kind === 'video' ? 'video' : 'other';
}

/** Whether Studio's poster is the picture of this file: a video's, or a Mac HEIC photo's, which a browser cannot draw. */
export function usesStudioPoster(file: WorkspaceResource): boolean {
  return file.kind === 'video' || (file.kind === 'image' && macHeic(file.path));
}

/**
 * The pane's listing from Studio's `GET files`. `facts` adds what probes found (length, size, frame rate) per path, and
 * makes a video file found to be a sound alone (a song kept as an .mp4) the sound it is; `made` names the folders a
 * person made (project-relative), when the host knows them.
 */
export function mediaListingOf(
  raw: FilesListing,
  facts?: (path: string) => MediaFacts | undefined,
  made?: readonly string[],
  root = 'assets',
): MediaListing {
  const rel = (path: string) => (path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path);
  const dirOf = (path: string) => { const r = rel(path); return r.includes('/') ? r.slice(0, r.lastIndexOf('/')) : ''; };
  const linkOf = (path: string): MediaLink | undefined => {
    if (raw.links?.[path]) return raw.links[path];
    const parent = Object.entries(raw.links ?? {}).filter(([root]) => path.startsWith(`${root}/`)).sort((a, b) => b[0].length - a[0].length)[0];
    return parent ? { ...parent[1], to: parent[1].to + path.slice(parent[0].length) } : undefined;
  };
  return {
    dir: root,
    /* a page put in a folder here is a page still: its poster, its preview, an mg clip */
    files: raw.files.map((f) => ({
      path: f.path,
      name: f.kind === 'page' && !f.saved ? pageName(f.path) : f.path.slice(f.path.lastIndexOf('/') + 1),
      dir: dirOf(f.path),
      size: f.size,
      kind: (f.kind === 'page' ? 'mg' : soundOnly(f.path, facts?.(f.path)) ? 'audio' : MEDIA_KINDS.includes(f.kind) ? f.kind : 'other') as WorkspaceResourceKind,
      mtimeMs: f.mtime,
      addedMs: f.added ?? f.mtime,
      /* a bundle of Saved says its own length and size (it is no file to probe) */
      ...(f.saved ? {
        bundle: {
          kind: f.saved.kind,
          ...(f.saved.count ? { count: f.saved.count } : {}),
          ...(f.saved.props ? { props: f.saved.props } : {}),
          ...(f.saved.page ? { page: f.saved.page } : {}),
          ...(f.saved.file ? { file: f.saved.file } : {}),
          ...(f.saved.size ? { size: f.saved.size } : {}),
          ...(f.saved.overrides ? { overrides: f.saved.overrides } : {}),
        },
        ...(f.saved.durationMs ? { durationMs: f.saved.durationMs } : {}),
        ...(f.saved.w ? { w: f.saved.w } : {}),
        ...(f.saved.h ? { h: f.saved.h } : {}),
      } : {}),
      ...facts?.(f.path),
      ...(linkOf(f.path) ? { link: linkOf(f.path)! } : {}),
    })),
    dirs: raw.folders.filter((d) => d.startsWith(`${root}/`)).map(rel),
    linkedDirs: Object.fromEntries(Object.entries(raw.links ?? {}).filter(([path]) => raw.folders.includes(path)).map(([path, link]) => [rel(path), link])),
    ...(made ? { made: made.filter((d) => d.startsWith(`${root}/`)).map(rel) } : {}),
    /* the project's other files, placed in the project's own folders (a part's paths named from it: `../../brief.md`) */
    ...(raw.others ? (() => {
      const base = root === 'assets' ? '' : root.replace(/\/?assets$/, '');
      const fromBase = (path: string) => (base && path.startsWith(`${base}/`) ? path.slice(base.length + 1) : path);
      return {
        others: raw.others.map((f) => {
          const own = fromBase(f.path);
          return {
            path: f.path, name: own.slice(own.lastIndexOf('/') + 1), dir: own.includes('/') ? own.slice(0, own.lastIndexOf('/')) : '',
            size: f.size, kind: (soundOnly(f.path, facts?.(f.path)) ? 'audio' : MEDIA_KINDS.includes(f.kind) ? f.kind : 'other') as WorkspaceResourceKind,
            mtimeMs: f.mtime, addedMs: f.added ?? f.mtime, ...facts?.(f.path),
          };
        }),
        otherDirs: (raw.otherFolders ?? []).map(fromBase),
      };
    })() : {}),
    /* a page in a part of the project (a compound clip's film, a cover: Studio says `part`) is placed by what makes it, not from here */
    pages: raw.pages.filter((p) => !p.part).map((p) => ({
      path: p.path,
      name: pageName(p.path),
      dir: '',
      size: p.size,
      kind: 'mg' as const,
      mtimeMs: p.mtime,
      addedMs: p.mtime,
      ...facts?.(p.path),
    })),
  };
}

/**
 * A file or folder name as the person typed it, less only what file systems refuse: `/ \ : * ? " < > |` and control
 * characters (a run of them, with the spaces around it, becomes one space). Spaces, `&` and every script stay; trimmed,
 * no leading dots (a hidden file the pane never lists), at most 120 characters with the extension kept. The server
 * cleans every import, rename, move and new folder by the same rule (files.mjs cleanName); this is it ahead of time,
 * so the pane knows the name a rename comes to. Empty when nothing is left.
 */
export function safeName(raw: string): string {
  const clean = String(raw ?? '').replace(/\s*[/\\:*?"<>|\u0000-\u001f\u007f]+\s*/g, ' ').trim().replace(/^[.\s]+/, '');
  if (clean.length <= 120) return clean;
  const dot = clean.lastIndexOf('.');
  const ext = dot > 0 && clean.length - dot <= 13 ? clean.slice(dot) : '';
  let cut = 120 - ext.length;
  /* a cut between a surrogate pair would leave half a character in the name */
  if (clean.charCodeAt(cut - 1) >= 0xd800 && clean.charCodeAt(cut - 1) <= 0xdbff) cut -= 1;
  return `${clean.slice(0, cut).trimEnd()}${ext}`;
}

/** The extension a name ends in (`.mp4`), or '' when it has none: letters and digits after the last dot, 12 at most. */
const extOf = (name: string) => /\.[\p{L}\p{N}]{1,12}$/u.exec(name)?.[0] ?? '';

/**
 * Where a rename puts a file or folder: the new name beside the old one. A file renamed without an extension keeps
 * its old one. Null when the name comes out empty or unchanged (nothing to do).
 */
export function renamedPath(path: string, rawName: string, folder: boolean): string | null {
  const cut = path.lastIndexOf('/');
  const parent = cut >= 0 ? path.slice(0, cut + 1) : '';
  const current = path.slice(cut + 1);
  const safe = safeName(rawName);
  if (!safe) return null;
  const named = folder || extOf(safe) ? safe : `${safe}${extOf(current)}`;
  if (named === current) return null;
  return `${parent}${named}`;
}

/**
 * Whether renaming a file to `to` changes what it is by its ending (a picture named .mp3 would be taken for a sound):
 * the server refuses such a rename (files.mjs moveFile), and the pane says why ahead of time. Another ending of the
 * same kind (.jpeg → .jpg) is fine.
 */
export function renameChangesKind(from: string, to: string): boolean {
  return clipKind(from.slice(from.lastIndexOf('/') + 1)) !== clipKind(to.slice(to.lastIndexOf('/') + 1));
}

/**
 * Whether a name matches what was typed in the media search: case and runs of spaces ignored, so "long tone" finds
 * "long  tone" (a name's double space is hard to see, and harder to type back).
 */
export function mediaNameMatches(name: string, query: string): boolean {
  const fold = (text: string) => text.toLowerCase().replace(/\s+/g, ' ');
  const needle = fold(query).trim();
  return !needle || fold(name).includes(needle);
}

/* Waveform peaks by address; null = asked and there is none (do not ask again). Capped, oldest out first. */
const WAVE_PEAKS_MAX = 256;
const WAVE_PEAKS = new Map<string, number[] | null>();
const WAVE_FLIGHT = new Map<string, Promise<number[] | null>>();

/** Peaks already in memory, synchronously (undefined = not asked yet). */
export function warmedWavePeaks(url: string): number[] | null | undefined {
  return WAVE_PEAKS.get(url);
}

/** The waveform, asked again while the server says it is not ready yet (503: a file an agent has just written). */
async function fetchWhenReady(url: string, background: boolean, tries = 30): Promise<Response> {
  const res = await mediaFetch(url, undefined, background ? 'background' : 'normal');
  if (res.status !== 503 || tries <= 1) return res;
  const wait = Math.min(Math.max(Number(res.headers.get('retry-after')) || 1, 0.5), 5) * 1000;
  await new Promise((done) => setTimeout(done, wait));
  return fetchWhenReady(url, background, tries - 1);
}

/** Load a waveform once and remember it; one request in flight per address. */
export function loadWavePeaks(url: string, background = false): Promise<number[] | null> {
  const hit = WAVE_PEAKS.get(url);
  if (hit !== undefined) return Promise.resolve(hit);
  let flight = WAVE_FLIGHT.get(url);
  if (!flight) {
    flight = fetchWhenReady(url, background)
      .then((res) => (res.ok ? res.json() : res.status === 503 ? undefined : null))
      .then((body: { peaks?: number[] } | null | undefined) => {
        /* still not ready after the retries: not "no waveform", so the next look asks again */
        if (body === undefined) return null;
        const peaks = body?.peaks?.length ? body.peaks : null;
        WAVE_PEAKS.set(url, peaks);
        while (WAVE_PEAKS.size > WAVE_PEAKS_MAX) WAVE_PEAKS.delete(WAVE_PEAKS.keys().next().value as string);
        return peaks;
      })
      /* a network failure is not remembered: it means "not this time", not "no waveform" */
      .catch(() => null)
      .finally(() => WAVE_FLIGHT.delete(url));
    WAVE_FLIGHT.set(url, flight);
  }
  return flight;
}

const WARMED = new Set<string>();

/** Warm a project's waveforms one at a time in the background. Only visible cards ask for their posters. */
export function warmProjectMedia(projectId: string, listing: MediaListing | null, sources: MediaSources, paused: () => boolean): void {
  if (!projectId || !listing || WARMED.has(projectId)) return;
  /* an empty project has nothing to warm: try again once it has media */
  if (!listing.files.length) return;
  WARMED.add(projectId);
  void (async () => {
    for (const file of listing.files) {
      if (file.kind !== 'audio') continue;
      /* A pause can arrive while the previous file loads. Resume from cached peaks when the preview returns. */
      if (paused()) { WARMED.delete(projectId); return; }
      await loadWavePeaks(sources.wave(file), true);
    }
  })().catch(() => {});
}

/**
 * Does a clip's `src` point at this file? Clips may name a file relative to the film or with a leading folder the
 * listing does not have, so either side may be the longer one.
 */
export function srcHitsAsset(src: string, path: string): boolean {
  if (!src) return false;
  const file = src.split(/[?#]/)[0]!.replace(/^(?:\.\/)+/, '');
  const same = (name: string) => name === path || path.endsWith(`/${name}`) || name.endsWith(`/${path}`);
  if (same(file)) return true;
  try { return same(decodeURIComponent(file)); } catch { return false; }
}

const SIZE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];

/** "12.3 MB": the order of magnitude is what a person reads, not the exact byte count. */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < SIZE_UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  /* no decimals for bytes or past three digits ("248 MB" reads better than "248.3 MB") */
  const text = value.toFixed(unit === 0 || value >= 100 ? 0 : 1);
  /* 1023.97 KB rounds to 1024.0, which is 1 MB */
  return Number(text) >= 1024 && unit < SIZE_UNITS.length - 1
    ? `1.0 ${SIZE_UNITS[unit + 1]}`
    : `${text} ${SIZE_UNITS[unit]}`;
}

/**
 * A clip length as the pane shows it, one way for every length: minutes and seconds ("0:05", "1:25"), hours when
 * there are any ("1:02:03"), as the Projects window shows a film's. Rounded to the second, never "0:00" for a clip
 * that has a length. Empty for an unknown or zero length, so the caller shows no badge.
 */
export function formatClipDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const total = Math.max(1, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const ss = String(total % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
