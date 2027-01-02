/**
 * Studio's API, as the editor calls it (studio/server/server.mjs). Same origin, so the launch key travels as the
 * cookie `/open` set; writes are refused from any other origin.
 */
import { partsAll } from './studio/parts.ts';
import { studioHost, type HostWatched, type HostWritingModel } from '@/lib/host';
import { notifyProjectRenamed } from '@/lib/projects-page';
import { watchStudioVersion } from '@/lib/studio-version';
import { buildTold } from '@/lib/fresh-page';

/** `working`: an agent of the app's chat is working in it right now (it cannot be deleted meanwhile). */
/** GET /api/outside: the command an agent outside types, the same as an MCP server's, whether it is the desktop app's own (nothing to install), and what each plugin on lets it do. */
export interface OutsideAgents { typed: string; mcp: { command: string; args: string[] }; app: boolean;
  can: Array<{ id: string; title: Record<string, string>; actions: Array<Record<string, string>> }> }
/** GET /api/version: this Studio's, and npm's latest (null when never learnt; `checking` false: never asked). */
export interface StudioVersion { version: string; latest: string | null; newer: boolean; checkedAt: number | null; checking: boolean; source: boolean;
  /** the update Studio runs from the top bar (lib/web-update), or one that failed */
  update?: { status: 'updating' | 'failed'; version: string; error?: string } }

/** `cover`: when a standalone picture was set. `coverVersion`: the editor's designed cover on the projects list. */
export type Project = { id: string; path: string; name: string; openedAt: number; missing: boolean; missingReason?: 'folder'; working?: boolean; cover?: number; coverVersion?: string;
  /** when its folder was made (ms) */
  createdAt?: number };
/**
 * A project as Studio reads it for its page: the project, where its files are served for its pages (`folder`, on the
 * projects' origin), the project it is a part of (`outer`: a part's folder's name and which kind of part it is), and
 * what the plugins on add as they open it (their `opened` hooks: the film library's film as it reads now, its
 * revision, whether film.html is missing), by their names.
 */
export type ProjectRead = { project: Project; folder: string; outer?: { id: string; name: string; folder: string; kind?: string }; [added: string]: unknown };
/** `facts`: what probing a video or sound found before, as Studio lists it (derived.mjs soundsOfVideoFiles). */
export type MediaFile = { path: string; kind: 'video' | 'image' | 'audio' | 'page' | 'other'; size: number; mtime: number; added?: number;
  facts?: { duration?: number; width?: number; height?: number; fps?: number; audio: boolean; sounds?: number } };
/** `assets`: the media folder as the project names it (a part of a project, a timeline: `../../assets`). */
export type Listing = { files: MediaFile[]; folders: string[]; pages: { path: string; size: number; mtime: number; part?: boolean }[]; links?: Record<string, { to: string; missing?: boolean }>; assets?: string;
  /** the project's other files (outside assets/, no page) and their folders, as the project names them */
  others?: MediaFile[]; otherFolders?: string[] };
/** Media a project is missing (studio/server/media-reconnect.mjs): a link that leads nowhere (`linked`), or a file its clips name that is gone; `was`: where it was. */
/** What the listed projects take on disk, the biggest first, in bytes: `clearable` is the cache that is made again when needed. */
/** What OpenFilm takes on disk (studio/server/storage.mjs): each project by kind (`linked`: a folder elsewhere, opened in
    place), and OpenFilm's other folders */
export type ProjectUsage = { id: string; name: string; path: string; linked?: boolean; total: number; media: number; cache: number; clearable: number; history: number; talk: number };
export type StorageUsage = {
  projects: ProjectUsage[]; total: number; clearable: number;
  places?: { saved: number; skills: number; app: number };
  /** the library's own cache (the pictures, waveforms and copies made of its files), apart from its media */
  savedCache?: { cache: number; clearable: number };
};
export type MissingMedia = { path: string; name: string; folder: boolean; linked: boolean; was: string };
/** A region of a video's picture: its middle and its size (% of the picture's width and height), its turn (degrees), and whether it is an ellipse. */
export interface FollowRegion { x: number; y: number; w: number; h: number; turn?: number; round?: boolean }
/** What of a video to follow: the region as it is at `at`, over the part from `from` to `to` (s of the file); `copy`: in its copy a player shows in its place (`?of-grade=` its key), which begins at `from`. */
export interface FollowWhat { at: number; from: number; to: number; region: FollowRegion; copy?: { key: string; from: number } }
/** Where it is at a moment (`t`, s of the file): its middle (%), its size and its turn against the region's, and how sure that is (0 to 1; 0: passed over). */
export interface FollowPlace { t: number; x: number; y: number; size: number; turn: number; sure: number }
export interface FollowEnd { end: 'over' | 'lost' | 'plain'; back?: 'over' | 'lost' }

/**
 * How a media file was made (studio/server/media-made.mjs): the words it was asked with, who made it with which model,
 * the rest of what was asked, the files it was made from (each where it is now; null: gone), every version of the
 * thing in the project (this one among them, the oldest first; alone: none), whose it is when it was found on the
 * web, and the same asked once more.
 */
export interface MediaMade {
  verb: string; found: boolean; words: string; by: string; model?: string; at: number; args: Record<string, string>;
  refs?: { as: string; path: string | null; name: string }[]; versions?: string[]; credit?: string; page?: string;
  finishDraft?: { out: string; expiresAt: number; via: string };
  again?: { verb: string; args: Record<string, string | true | string[]>; via: string; model?: string };
}
export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly body: Record<string, unknown>) {
    super(message);
  }
}

/** Writes on their way (edits, renames…): a reload for a new Studio waits for them (studioVersion). */
let writing = 0;
buildTold({ idle: () => writing === 0 });

/** `/api/<path>`, its JSON answer; an ApiError when Studio refuses (lib/plugin-api calls a plugin's routes this way). */
export async function call<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  const write = (rest.method ?? 'GET') !== 'GET';
  if (write) writing += 1;
  try {
    const res = await fetch(`/api/${path}`, {
      ...rest,
      headers: json === undefined ? rest.headers : { 'content-type': 'application/json', ...rest.headers },
      body: json === undefined ? rest.body : JSON.stringify(json),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) markLocked();
    if (!res.ok) throw new ApiError(String(body.error ?? `Studio answered ${res.status}`), res.status, body);
    return body as T;
  } finally {
    if (write) writing -= 1;
  }
}

const p = (id: string) => `projects/${encodeURIComponent(id)}`;

/** Custom face retouching preset persisted in Studio's home (studio/server/beauty-presets.mjs). */
export interface BeautyPreset {
  id: string;
  name: string;
  vars: Record<string, string>;
  thumbnail: string | null;
  createdAt: string;
}

/**
 * A person's own color preset (studio/server/color-presets.mjs): `layer`, a color file's text; the files after it,
 * each by its path in a project and its name in the store (colorPresetFile reads it); the finish; and a small table of
 * the whole look, for its picture. `over`: a look of several layers, each of them (null: nothing in it).
 */
export interface ColorPreset {
  id: string;
  name: string;
  layer: string | null;
  over?: (string | null)[];
  after: { path: string; file: string; originalFile?: string }[];
  finish: Record<string, string>;
  table: string;
  createdAt: string;
}
/** What one is saved from: the files after its layer with their texts. */
export type ColorPresetInput = Pick<ColorPreset, 'name' | 'layer' | 'over' | 'finish' | 'table'> & { after: { path: string; text: string; originalText?: string }[] };

/** Studio's own preferences, the same for every project (studio/server/prefs.mjs). */
export interface StudioPrefs {
  proxies: { on: boolean; height: 540 | 720 | 1080 };
  seenVersion: string | null;
  projectsFolder: string | null;
  autoVersions: boolean;
  /** the keyboard shortcuts: the scheme in use and the custom ones (lib/keymap `KeyPrefs`, checked there) */
  keys?: unknown;
  /** the library drawer's categories as arranged in Settings › Advanced (lib/library-categories), null: OpenFilm's */
  libraryCategories?: { order: string[]; off: string[] } | null;
  /** names the person gave packs that are not theirs (a note: the pack's own name kept), by the pack's id */
  packNames?: Record<string, string> | null;
  /** the library's things the person took out of their packs, by their ids */
  hiddenItems?: string[] | null;
  /** single files brought into the library stay where they are and are only pointed at */
  filesStay: boolean;
  /** deleting an AI colour filter tells the chat's AI at once, for it to answer (studio/server/prefs.mjs; off by default) */
  colorFilterDeleteNotify: boolean;
}
/** Where the projects library is (src/locations.mjs): the folder, its default, whether the person chose it, the free space on its disk, how many projects are in it. */
export interface StudioLocation { path: string; default: string; chosen: boolean; free: number | null; count: number }
export interface StudioLocations {
  projects: StudioLocation;
  /** `chosen`: a place the person gave it; `default`: where it goes with the projects; `fixed`: OPENFILM_SAVED sets it */
  saved: { path: string; target: string; followsProjects: boolean; chosen?: boolean; default?: string; free?: number | null; fixed?: boolean };
}
/** Cleaning by itself (studio/server/storage.mjs autoClean): its rules in days, the budget the caches are kept under (bytes). */
export type AutoClean = { on: boolean; cacheDays: number; binDays: number; appCacheDays: number; versionDays: number; budget: number; last: { at: string; freed: number } | null };
/**
 * What the desktop sidebar says of the room OpenFilm takes (studio/server/storage.mjs storageHint): the caches that can
 * be cleared and the budget they are kept under (bytes), whether they are kept so, and the disk with projects on it
 * shortest of room when one is short (its free room, the room it keeps, the caches on it).
 */
export type StorageHint = { clearable: number; budget: number; auto: boolean; low: { free: number; keep: number; clearable: number } | null };
/** A part of what OpenFilm keeps for itself (studio/server/storage.mjs appParts). */
export type AppPart = { key: string; bytes: number; paths: string[]; clearable?: number; items?: { name: string; bytes: number }[] };
/** A part of the person's Assets (studio/server/storage.mjs assetParts): a file library (`name`: '' until it is given one), or all of a kind. */
export type AssetPart = { key: 'files' | 'materials' | 'fetched' | 'subjects' | 'brands' | 'boards'; id?: string; name?: string; bytes: number; path: string };
/** One of the person's own skills on the disk. */
export type SkillPart = { name: string; title?: Record<string, string>; bytes: number; path: string };
/** A project in OpenFilm's recycle bin (studio/server/recycle-bin.mjs). */
export type RecycledProject = { id: string; name: string; from: string; at: string; size: number }
interface StorageMove {
  moved: number;
  failed: { name: string; error: string }[];
  left: { name: string; path: string; error: string }[];
  savedMove: { recycled: boolean; from: string } | null;
  locations: StudioLocations;
}
export const PREFS_EVENT = 'openfilm:prefs';
/** Only a change in proxy settings requires the preview to reload. Marking a release seen must leave it playing. */
export const PROXY_PREFS_EVENT = 'openfilm:proxy-prefs';
/** Said on the window when the library moved, for the Projects list. */
export const LIBRARY_EVENT = 'openfilm:library';

/** A problem as Studio keeps it (src/problems.mjs): when, what it was about, what it said. */
export interface StudioProblem {
  t: string;
  area: string;
  what: string;
  agent?: string;
  step?: string;
}

/* the prefs being read now, shared by all who ask while it is made (the keys and What's New, as Studio opens); a
   change asked for lets it go, so a read asked for after the change is not one begun before it */
let prefsReading: Promise<StudioPrefs> | null = null;
function readPrefs(): Promise<StudioPrefs> {
  if (prefsReading) return prefsReading;
  const read: Promise<StudioPrefs> = call<StudioPrefs>('prefs').finally(() => { if (prefsReading === read) prefsReading = null; });
  return (prefsReading = read);
}

export const api = {
  /** this Studio's version and the latest openfilm on npm; `check`: ask npm now */
  version: (check = false) => call<StudioVersion>(`version${check ? '?check=1' : ''}`),
  /** the newest openfilm, run in the background (`openfilm update`): Studio starts again on it; refused (ApiError, `body.code`) while busy */
  update: () => call<{ update: NonNullable<StudioVersion['update']> }>('update', { method: 'POST', json: {} }),
  /** how an agent outside OpenFilm runs it, and what it can do (Settings → MCP) */
  outside: () => call<OutsideAgents>('outside'),
  /** `openfilm doctor`, run by this Studio: the report to paste into an issue (src/doctor.mjs) */
  doctor: (signal?: AbortSignal) => call<{ ok: boolean; text: string }>('doctor', { signal }),
  /** what went wrong in the last two weeks, newest first (src/problems.mjs) */
  problems: () => call<{ problems: StudioProblem[] }>('diagnostics/problems').then((r) => r.problems),
  /** the diagnostic file (server/diagnostics.mjs): `report` and the rest, zipped into the exports folder and shown there */
  exportDiagnostics: (report: string, conversations: boolean) => call<{ path: string; files: string[]; conversations: boolean }>('diagnostics/export', { method: 'POST', json: { report, conversations } }),
  projects: (includeUnlisted = false) => call<{ projects: Project[] }>(`projects${includeUnlisted ? '?all=1' : ''}`).then((r) => r.projects),
  /** one read for all who ask while it is made (the keys and What's New, as Studio opens); a change asked for since is not shared */
  prefs: () => readPrefs(),
  /** where new projects and personal assets go, and the free space on the projects disk */
  locations: () => call<StudioLocations>('locations'),
  /** the room every project takes and what of it is cache that can be cleared (studio/server/storage.mjs); cleared, the bytes that came back */
  storage: (fresh = false) => call<StorageUsage>(fresh ? 'storage?fresh=1' : 'storage'),
  /** cleaning by itself (studio/server/storage.mjs autoClean): on or off, its rules in days, what it freed last */
  autoClean: () => call<AutoClean>('storage/auto'),
  setAutoClean: (on: boolean) => call<AutoClean>('storage/auto', { method: 'PUT', json: { on } }),
  appParts: () => call<{ parts: AppPart[] }>('storage/app').then((r) => r.parts),
  clearAppCache: () => call<{ freed: number; parts: AppPart[] }>('storage/app/clear', { method: 'POST', json: {} }),
  /** what the desktop sidebar says of the room OpenFilm takes; cleared, every project's cache and OpenFilm's own, the bytes that came back */
  storageHint: () => call<StorageHint>('storage/hint'),
  clearForHint: () => call<{ freed: number; hint: StorageHint }>('storage/hint/clear', { method: 'POST', json: {} }),
  assetParts: () => call<{ parts: AssetPart[] }>('storage/assets').then((r) => r.parts),
  skillParts: () => call<{ parts: SkillPart[] }>('storage/skills').then((r) => r.parts),
  openPart: (of: 'assets' | 'skills', path: string) => call<{ ok: true }>(`storage/${of}/open`, { method: 'POST', json: { path } }),
  openAppPart: (key: string) => call<{ ok: true }>('storage/app/open', { method: 'POST', json: { key } }),
  /** clear one project's cache (`id`) */
  clearProjectCache: (id: string) => call<StorageUsage & { freed: number }>('storage/clear', { method: 'POST', json: { id } }),
  recycled: () => call<{ items: RecycledProject[] }>('recycle').then((r) => r.items),
  restoreRecycled: (ids: string[]) => call<object>('recycle/restore', { method: 'POST', json: { ids } }).then((done) => { window.dispatchEvent(new Event(LIBRARY_EVENT)); return done; }),
  deleteRecycled: (ids: string[] | null) => call<object>(ids ? 'recycle/delete' : 'recycle/empty', { method: 'POST', json: ids ? { ids } : {} }),
  clearStorage: () => call<StorageUsage & { freed: number }>('storage/clear', { method: 'POST', json: {} }),
  clearSavedCache: () => call<StorageUsage & { freed: number }>('storage/clear', { method: 'POST', json: { saved: true } }),
  /** move the library to `path` (null: the default); with `move`, its projects go too (those that could not are in `failed`) */
  /** `failed`: projects that stay where they were; `left`: moved across disks, their old folder left there (the trash would not take it) */
  moveLibrary: (path: string | null, move: boolean) => call<StorageMove>('locations/projects', { method: 'PUT', json: { path, move } }).then((done) => {
    window.dispatchEvent(new Event(LIBRARY_EVENT));
    return done;
  }),
  moveSaved: () => call<StorageMove>('locations/saved', { method: 'PUT' }),
  /** give the asset library a place of its own (`path`, a folder: it goes in a Saved folder there, unless named Saved); null: back with the projects */
  chooseSaved: (path: string | null) => call<StorageMove>('locations/saved', { method: 'PUT', json: { path } }),
  /** the library is not where it was: `path` is where it is now (`find`; 404 when no library is there), or where an empty one begins (`fresh`) */
  replaceSaved: (path: string, lost: 'find' | 'fresh') => call<StorageMove>('locations/saved', { method: 'PUT', json: { path, lost } }),
  /** a project's folder, shown in the system's file manager */
  revealProject: (id: string) => call<object>(`projects/${encodeURIComponent(id)}/reveal`, { method: 'POST', json: {} }),
  /** one of them in the system's file manager */
  openLocation: (which: keyof StudioLocations) => call<{ ok: true }>(`locations/${which}`, { method: 'POST', json: {} }),
  setPrefs: (patch: { proxies?: Partial<StudioPrefs['proxies']>; seenVersion?: string; projectsFolder?: string | null; keys?: unknown; autoVersions?: boolean; colorFilterDeleteNotify?: boolean; libraryCategories?: StudioPrefs['libraryCategories']; packNames?: StudioPrefs['packNames']; hiddenItems?: StudioPrefs['hiddenItems']; filesStay?: boolean }) => { prefsReading = null; return call<StudioPrefs>('prefs', { method: 'PATCH', json: patch }).then((prefs) => {
    if (patch.proxies) window.dispatchEvent(new Event(PROXY_PREFS_EVENT));
    if (patch.autoVersions === undefined || Object.keys(patch).length > 1) window.dispatchEvent(new Event(PREFS_EVENT));
    return prefs;
  }); },
  beautyPresets: () => call<{ presets: BeautyPreset[] }>('beauty-presets').then((r) => r.presets),
  saveBeautyPreset: (input: { name: string; vars: Record<string, string>; thumbnail: string | null }) =>
    call<{ preset: BeautyPreset; presets: BeautyPreset[] }>('beauty-presets', { method: 'POST', json: input }),
  renameBeautyPreset: (id: string, name: string) =>
    call<{ preset: BeautyPreset; presets: BeautyPreset[] }>(`beauty-presets/${encodeURIComponent(id)}`, { method: 'PATCH', json: { name } }),
  deleteBeautyPreset: (id: string) =>
    call<{ presets: BeautyPreset[] }>(`beauty-presets/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  colorPresets: () => call<{ presets: ColorPreset[] }>('color-presets').then((r) => r.presets),
  saveColorPreset: (input: ColorPresetInput) => call<{ preset: ColorPreset; presets: ColorPreset[] }>('color-presets', { method: 'POST', json: input }),
  renameColorPreset: (id: string, name: string) => call<{ preset: ColorPreset; presets: ColorPreset[] }>(`color-presets/${encodeURIComponent(id)}`, { method: 'PATCH', json: { name } }),
  deleteColorPreset: (id: string) => call<{ presets: ColorPreset[] }>(`color-presets/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  colorPresetFile: (file: string) => call<{ text: string }>(`color-presets/files/${encodeURIComponent(file)}`).then((r) => r.text),
  /** the system's folder dialog, opened by Studio (a page in a browser cannot learn a path): the folder, or null when
      cancelled; throws (501) where this system has none */
  pickFolder: (title: string, at?: string) => call<{ path: string | null }>('pick-folder', { method: 'POST', json: { title, ...(at ? { at } : {}) } }).then((r) => r.path),
  /** a picture the page cannot draw (a HEIC photo, a TIFF), as a JPEG Studio made of it (studio/server/page-picture.mjs);
      null where it cannot read it either */
  pictureOf: (file: Blob) => fetch('/api/picture', { method: 'POST', body: file, headers: { 'content-type': 'application/octet-stream' } })
    .then((res) => (res.ok ? res.blob() : null), () => null),
  /** a new project: named, and made with what the plugins on add (studio/parts `project.create`, Studio's `created` hooks read it) */
  newProject: (name?: string) => call<{ project: Project }>('projects', { method: 'POST', json: { ...Object.assign({}, ...partsAll('project.create').map((made) => made())), name } }).then((r) => r.project),
  /** a new project with the person's files in it, and the film a template of the library makes of them (studio/server/begin.mjs);
      `files`: where each landed, in the order given; `made`: what an agent is told of that film. `shape`: `tall` or
      `wide` (none: as most of the pictures are). `later`: the film waits for files sent up after (`beginWith`) */
  beginProject: (name: string, { files, fileModes, begin }: { files: string[]; fileModes?: ('copy' | 'link' | 'auto')[]; begin?: { template: string; music?: string; shape?: string; later?: boolean } }) => call<{ project: Project; files?: string[]; made?: string[] }>('projects', { method: 'POST',
    json: { ...Object.assign({}, ...partsAll('project.create').map((made) => made())), name, files, fileModes, ...(begin ? { begin } : {}) } }).then((r) => ({ project: r.project, files: r.files ?? [], made: r.made ?? [] })),
  /** the film a template makes, in a project just made, of the files that are in it now */
  beginWith: (id: string, asked: { files: string[]; begin: { template: string; music?: string; shape?: string } }) => call<{ made: string[] }>(`${p(id)}/begin`, { method: 'POST', json: asked }).then((r) => r.made),
  /** a file the page holds, put in a project: where it landed (a taken name gets a number) */
  sendFile: (id: string, path: string, file: Blob) => call<{ path: string }>(`${p(id)}/files?path=${encodeURIComponent(path)}`, { method: 'PUT', body: file }).then((r) => r.path),
  /** a video of this computer taken apart, and one of the web that was not long ago (studio/server/watched.mjs) */
  takeApart: (file: string) => call<HostWatched>('watched', { method: 'POST', json: { file } }),
  watched: (page: string) => call<HostWatched | null>(`watched?page=${encodeURIComponent(page)}`),
  duplicateProject: (id: string, name: string) => call<{ project: Project }>(`${p(id)}/duplicate`, { method: 'POST', json: { name } }).then((r) => r.project),
  /** open a folder (its full path) as a project: made one when it is not yet */
  openFolder: (path: string) => call<{ project: Project }>('projects', { method: 'POST', json: { path } }).then((r) => r.project),
  rename: (id: string, name: string) => call<{ project: Project }>(p(id), { method: 'PATCH', json: { name } }).then((r) => {
    studioHost?.projectChanged?.(r.project);
    notifyProjectRenamed(r.project);
    return r.project;
  }),
  deleteProject: (id: string) => call<object>(p(id), { method: 'DELETE' }),
  unlistProject: (id: string) => call<object>(`${p(id)}/listing`, { method: 'DELETE' }),
  /** the project as Studio reads it, with what its plugins add (the film library: its film) */
  read: async (id: string, signal?: AbortSignal) => {
    const read = await call<ProjectRead>(p(id), { signal });
    if (typeof read?.rev !== 'string' || !read.project) throw new Error('Studio did not return the project.');
    return read;
  },
  /** the person opened it here: the one `openfilm open` alone comes back to */
  opened: (id: string) => call<{ project: Project }>(`${p(id)}/opened`, { method: 'POST' }),
  files: (id: string, signal?: AbortSignal) => call<Listing>(`${p(id)}/files`, { signal }),
  /** another project's media, with where its files are served (the drawer's Other projects, the Library's Projects) */
  filesWithFolder: (id: string) => call<Listing & { folder: string }>(`${p(id)}/files?folder=1`),
  /** a file of another project's media copied into this one's assets: its path here */
  fromProject: (id: string, project: string, path: string) => call<{ path: string }>(`${p(id)}/files/from-project`, { method: 'POST', json: { project, path } }).then((r) => r.path),
  /** what the project's media is missing, and the same looked for again in a folder the person points at */
  missingMedia: (id: string) => call<{ missing: MissingMedia[] }>(`${p(id)}/files/missing`).then((r) => r.missing),
  /** how the project's media was made, by path */
  mediaMade: (id: string) => call<{ made: Record<string, MediaMade> }>(`${p(id)}/files/made`).then((r) => r.made),
  reconnectMedia: (id: string, folder: string) => call<{ found: number; missing: MissingMedia[] }>(`${p(id)}/files/reconnect`, { method: 'POST', json: { folder } }),
  /** words written by the person's own agent (studio/server/agent-write.mjs): a canvas's note, a prompt; 409 without one; `light`: quick work, at its lightest thinking */
  agentWrite: (id: string, prompt: string, inputs: string[], model?: HostWritingModel, attachments: string[] = [], light = false) =>
    call<{ text: string }>(`${p(id)}/agent-write`, { method: 'POST', json: { prompt, inputs, model, attachments, ...(light ? { light } : {}) } }),
  /** the same, each piece of the words to `onDelta` as the agent writes it; the whole at the end. Optional frames are small base64 JPEGs. */
  agentWriteStream: async (id: string, prompt: string, inputs: string[], model: HostWritingModel | undefined, attachments: string[], onDelta: (delta: string) => void, signal?: AbortSignal, frames?: string[]): Promise<{ text: string }> => {
    const res = await fetch(`/api/${p(id)}/agent-write`, {
      method: 'POST', signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt, inputs, model, attachments, frames, stream: true }),
    });
    if (res.status === 401) markLocked();
    if (!res.ok || !res.body) {
      const body = await res.json().catch(() => ({}));
      throw new ApiError(String(body.error ?? `Studio answered ${res.status}`), res.status, body);
    }
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let rest = '';
    for (;;) {
      const { value, done } = await reader.read();
      rest += value ?? '';
      const lines = done ? [rest] : rest.split('\n');
      rest = done ? '' : lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        const said = JSON.parse(line) as { delta?: string; text?: string; error?: string; code?: string };
        if (typeof said.delta === 'string') onDelta(said.delta);
        else if (typeof said.text === 'string') return { text: said.text };
        else if (said.error) throw new ApiError(said.error, 200, { error: said.error, ...(said.code ? { code: said.code } : {}) });
      }
      if (done) throw new ApiError('The agent stopped without an answer.', 200, {});
    }
  },
  /**
   * the loudness of a part of a file's sound (its own seconds): integrated LUFS (null: silent) and true peak; `stream`:
   * which of its sounds (film.html's #track=), the first without one
   */
  loudness: (id: string, path: string, from: number, to: number, stream?: number) => call<{ lufs: number | null; peak: number | null }>(
    `${p(id)}/media?what=loudness&path=${encodeURIComponent(path)}&from=${from}&to=${to}${stream && stream > 1 ? `&track=${stream}` : ''}`,
  ),
  sceneCuts: (id: string, path: string, from: number, to: number) => call<number[]>(
    `${p(id)}/media?what=scene-cuts&path=${encodeURIComponent(path)}&from=${from}&to=${to}`,
  ),
  /**
   * Where something in a video goes: `region` of its picture (%: the middle, the size; degrees) as it is at `at` (s of
   * the file), followed on to `to` and back to `from`. `onFound` is given the places as they are found; answers how it
   * ended each way ('lost': out of the picture or behind something; 'plain': nothing there to follow it by). Aborting it
   * (`signal`) stops it.
   */
  follow: async (id: string, path: string, what: FollowWhat, onFound: (places: FollowPlace[]) => void, signal?: AbortSignal): Promise<FollowEnd> => {
    const { region: r } = what;
    const query = new URLSearchParams({ what: 'follow', path, at: String(what.at), from: String(what.from), to: String(what.to),
      x: String(r.x), y: String(r.y), w: String(r.w), h: String(r.h), turn: String(r.turn ?? 0), ...(r.round ? { round: '1' } : {}), ...(what.copy ? { copy: what.copy.key, since: String(what.copy.from) } : {}) });
    const res = await fetch(`/api/${p(id)}/media?${query}`, { signal });
    if (res.status === 401) markLocked();
    if (!res.ok || !res.body) {
      const body = await res.json().catch(() => ({}));
      throw new ApiError(String(body.error ?? `Studio answered ${res.status}`), res.status, body);
    }
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let rest = '';
    for (;;) {
      const { value, done } = await reader.read();
      rest += value ?? '';
      const lines = done ? [rest] : rest.split('\n');
      rest = done ? '' : lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        const said = JSON.parse(line) as { places?: FollowPlace[]; error?: string } & Partial<FollowEnd>;
        if (said.places) onFound(said.places);
        else if (said.error) throw new ApiError(said.error, 200, { error: said.error });
        else if (said.end) return { end: said.end, ...(said.back ? { back: said.back } : {}) };
      }
      if (done) throw new ApiError('It stopped before its end.', 200, {});
    }
  },
  /** a video's frame (`ms` of its own time) made a still beside it; answers its path */
  freezeFrame: (id: string, path: string, ms: number) => call<{ path: string }>(`${p(id)}/files/still`, { method: 'POST', json: { path, ms } }).then((r) => r.path),
  /** The project's own cover for its card (studio/server/cover.mjs): a picture from this computer, or a picture of the
      project (a plugin sets one of its own: the film library a frame of the film). Each answers when it was set. */
  setCover: (id: string, from: { file: Blob } | { path: string }) => call<{ cover: number | null }>(`${p(id)}/cover`,
    'file' in from ? { method: 'PUT', body: from.file, headers: { 'content-type': 'application/octet-stream' } } : { method: 'POST', json: from }).then((r) => r.cover),
  /** a file of the project into the trash */
  removeFile: (id: string, path: string) => call<object>(`${p(id)}/files?path=${encodeURIComponent(path)}`, { method: 'DELETE' }),
  /** A clip trimmed, its sound or its shots taken out, cropped to a shape, on this computer (studio/server/clip-tools.mjs). */
  clipTool: (id: string, body: { op: 'trim' | 'audio' | 'crop' | 'shots' | 'join'; path: string; from?: number; to?: number; ratio?: string; most?: number; work?: boolean; then?: string }) =>
    call<{ paths: string[]; times?: number[] }>(`${p(id)}/clip-tools`, { method: 'POST', json: body }),
  clearCover: (id: string) => call<{ cover: null }>(`${p(id)}/cover`, { method: 'DELETE' }).then(() => null),
  /**
   * Something made with the person's services, as `openfilm media get <verb>` makes it (studio/server/get.mjs): answered
   * once it is made, with its receipt (JSON, as text), or why not. A video asks the person first (SpendAsks), unless
   * `yes`: the person asked for it themselves (a node's Make). Not a write a reload waits for: it may take minutes,
   * and aborting it (`signal`) stops it. A run the service's account had too little for throws with `reason: 'balance'`.
   */
  make: async (folder: string, verb: string, args: Record<string, unknown>, pick: { via?: string; model?: string; yes?: boolean }, signal?: AbortSignal) => {
    const res = await fetch('/api/get', { method: 'POST', signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ folder, verb, args, ...pick }) });
    if (res.status === 401) markLocked();
    const body = await res.json().catch(() => ({})) as { ok?: boolean; text?: string; error?: string; reason?: string };
    if (!res.ok || !body.ok) throw Object.assign(new Error(body.text ?? body.error ?? `Studio answered ${res.status}`), body.reason ? { reason: body.reason } : {});
    return body.text ?? '';
  },
  answerAsk: (askId: string, allow: boolean, feedback?: string) => call<{ answered: boolean }>(`get/asks/${encodeURIComponent(askId)}`, { method: 'POST', json: { allow, feedback } }),
  /** the provider's own page for its balance, opened in the person's browser */
  openBilling: (providerId: string) => call<Record<string, never>>(`providers/${encodeURIComponent(providerId)}/billing`, { method: 'POST' }),
  /** clips (by id), clips together (a group) and files (by path) of a project put in Saved (studio/server/saved.mjs):
      each one's place there */
  save: (id: string, what: { clips?: SavedAsk[]; groups?: Array<SavedAsk & { ids: string[]; whole?: boolean }>; files?: Array<SavedAsk & { path: string }>; into?: string }) => (
    call<{ paths: string[] }>(`${p(id)}/saved`, { method: 'POST', json: what }).then((r) => r.paths)
  ),
  /** a thing of Saved (its `saved/` path) used in the project: a file imported (its place), or a bundle's files brought in
      and the clip, a group's clips (`whole`: saved to go in as one, a preset) or the page to put on the timeline */
  takeSaved: (id: string, path: string) => call<{ clip: Record<string, unknown> & { src: string }; keyframes?: Record<string, string> } | { clips: SavedGroupClip[]; keyframes?: Record<string, string>; whole?: boolean } | { path: string }>(
    `${p(id)}/saved/take`, { method: 'POST', json: { path } },
  ),
  /** the same thing ready to be shown in the project's film, which stays as it is (studio/server/tried.mjs): what `takeSaved`
      would give, its files served from the project's address without being in the project */
  tryOut: (id: string, path: string) => call<{ clip: Record<string, unknown> & { src: string }; keyframes?: Record<string, string> } | { clips: SavedGroupClip[]; keyframes?: Record<string, string>; whole?: boolean } | { path: string }>(
    `${p(id)}/saved/try`, { method: 'POST', json: { path } },
  ),
  colorFileGroups: (id: string, paths: string[]) => call<number[]>(`${p(id)}/color-file-groups`, { method: 'POST', json: paths }),
  /** a page of the project as text, with its rev (studio/server/page-text.mjs) */
  readPage: (id: string, path: string) => call<{ text: string; rev: string }>(`${p(id)}/page?path=${encodeURIComponent(path)}`),
  /** a page written (text null: taken away) when it is still the page of rev `expect` (null: none there yet); its new
      rev. `undo`: the write takes back one of Studio's (a paste undone) */
  writePage: (id: string, path: string, text: string | null, expect: string | null, undo = false) => (
    call<{ rev: string | null }>(`${p(id)}/page${/\.cube$/i.test(path) ? `?path=${encodeURIComponent(path)}` : ''}`,
      { method: 'PUT', json: { path, text, expect, ...(undo ? { undo: true } : {}) } }).then((r) => r.rev)
  ),
};

/** A clip of a saved group: its track counted from the group's top one, its time in seconds from the group's start. */
export type SavedGroupClip = { track: number; at: number; clip: Record<string, unknown> & { src: string } };

/** What is said of a thing put in Saved: a clip's id (a file's path beside it), a name, and how long and big it is. */
export type SavedAsk = { id?: string; name?: string; durationMs?: number; w?: number; h?: number };

/** A project page asks before paid video generation. */
export type SpendAsk = {
  id: string; sessionId?: string;
  kind: 'video'; provider: string; model?: string; seconds?: number; resolution?: string; prompt?: string;
};

/** What the person is told without a question (studio/server/get.mjs): a provider with no balance left for a run. */
export type StudioNotice = { id: string; kind: 'balance'; provider: string; providerId: string };

export type FolderEvent = { type: 'followed'; file: string | null; rev?: string; missing?: true } | { type: 'files'; paths?: string[]; reconnected?: number; made?: boolean } | { type: 'history' } | { type: 'open'; to: string }
  | { type: 'project-cover'; projectId: string }
  | { type: 'preview-pressure'; low: boolean }
  | { type: 'history-progress'; op: string; phase: string; done: number; total: number }
  /* a version could not be saved on its own (`code`: why, lib/project-history historyErrorKey), or can again */
  | { type: 'history-auto'; ok: boolean; code?: string }
  | { type: 'ask'; ask: SpendAsk } | { type: 'asked'; id: string } | { type: 'notice'; notice: StudioNotice } | { type: 'project'; project: Project; parent?: Project }
  /* files in Studio's folder put back (an agent's turn undone), which the workbenches that show them read again */
  | { type: 'restored'; paths: string[] }
  /* files an agent's turns wrote while they ran, each by the turns that wrote it (studio/server turn-journal.mjs) */
  | { type: 'writes'; writes: Array<{ path: string; turns: string[] }> }
  /* its folder is there but film.html is not (an agent writing it again, or it lost): the project stays open and
     says so, until a `film` event says it is back */
  /* the project was deleted, or its folder is missing: its pages leave it */
  | { type: 'gone' }
  /* what one of OpenFilm's own plugins told the pages, from its server code (lib/plugin-api `events`) */
  | { type: 'plugin'; plugin: string; data: unknown }
  /* what changed in the Community, or whether Studio hears it now (lib/community-live) */
  | ({ type: 'community' } & import('./lib/community-live').CommunityEvent);

/**
 * Listen to a stream of events (a WebSocket: a browser's six HTTP connections to Studio stay free for the page's
 * requests, however many pages are open); returns a function that stops listening. It reconnects on its own;
 * `onBack` runs when it does (Studio stopped and started again: what changed meanwhile was not told). `watch`: this
 * stream says whether Studio answers (studioConnection), and reloads the page when Studio comes back as another
 * version (lib/studio-version); the page's own one does. It also tells Studio whether the page is in sight, so
 * `openfilm open` opens a browser when no page is (a tab behind others, a minimized window).
 */
export function listen(path: string, on: (event: FolderEvent) => void, { onBack, watch = false, gone }: { onBack?: () => void; watch?: boolean; gone?: () => Promise<boolean> } = {}): () => void {
  const inSight = () => document.visibilityState === 'visible';
  const url = () => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/${path}${watch ? `?visible=${inSight() ? 1 : 0}` : ''}`;
  const tell = () => { if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ visible: inSight() })); };
  if (watch) document.addEventListener('visibilitychange', tell);
  let socket: WebSocket | null = null;
  let stopped = false, lost = false, tries = 0;
  let again: ReturnType<typeof setTimeout> | null = null;
  const watcher = watch ? watchConnection() : null;
  if (watch) studioVersion ??= watchStudioVersion({
    version: () => fetch('/api/health', { cache: 'no-store' }).then((r) => r.json()).then((h) => (typeof h?.version === 'string' ? h.version : null)),
    idle: () => writing === 0,
    reload: () => location.reload(),
    storage: (() => { try { return sessionStorage; } catch { return null; } })(),
  });
  const connect = () => {
    const s = new WebSocket(url());
    socket = s;
    s.onopen = () => {
      tries = 0;
      watcher?.up();
      if (lost) {
        lost = false;
        onBack?.();
        /* back as another version (a newer openfilm, or the desktop app's): this page's code is reloaded to match */
        if (watch) void studioVersion?.back();
      }
    };
    s.onmessage = (e) => { try { on(JSON.parse(String(e.data)) as FolderEvent); } catch { /* not ours */ } };
    s.onclose = () => {
      if (stopped) return;
      lost = true;
      watcher?.down();
      /* refused, not gone: Studio is there but this browser has no key (the stream says no reason, a request does) */
      if (watch && tries === 0) void fetch('/api/version', { cache: 'no-store' }).then((r) => { if (r.status === 401) markLocked(); }, () => {});
      /* soon at first, then every second: Studio restarting (`openfilm open` starts it afresh) is back within one
         or two, and waits a few for the pages before it */
      again = setTimeout(connect, Math.min(1000, 250 * 2 ** tries++));
      /* refused again and again while Studio answers: what it streams may be gone (a project deleted, its folder
         moved away), which reconnecting can't change; asked, and if so said once and left */
      if (gone && (tries === 3 || tries % 20 === 0)) {
        void gone().then((yes) => {
          if (!yes || stopped) return;
          stopped = true;
          if (again) clearTimeout(again);
          on({ type: 'gone' });
        }, () => {});
      }
    };
  };
  connect();
  return () => { stopped = true; if (again) clearTimeout(again); if (watch) document.removeEventListener('visibilitychange', tell); watcher?.stop(); socket?.close(); };
}

/** Which version of Studio served this page (see listen's `watch`). */
let studioVersion: ReturnType<typeof watchStudioVersion> | null = null;

/**
 * Whether Studio answers, for the notice when it does not: 'up', 'lost' (stopped a moment ago, reconnecting), 'gone'
 * (still not back), or 'locked': Studio answers but not this browser, which was never let in (its address was typed
 * or pasted without the key `openfilm open` prints, or its key is another launch's). Waiting does not fix that one.
 */
export type Connection = 'up' | 'lost' | 'gone' | 'locked';
let connection: Connection = 'up';
const connectionListeners = new Set<() => void>();
export const studioConnection = {
  get: () => connection,
  subscribe(fn: () => void) { connectionListeners.add(fn); return () => { connectionListeners.delete(fn); }; },
};
/** Studio answered this page 401: it was never let in (see Connection). */
export function markLocked() { setConnection('locked'); }
function setConnection(next: Connection) {
  if (next === connection || (connection === 'locked' && next !== 'up')) return;
  connection = next;
  for (const fn of [...connectionListeners]) fn();
}
/** A moment without Studio is said, a long one more plainly. */
function watchConnection() {
  let timers: ReturnType<typeof setTimeout>[] = [];
  const clear = () => { for (const timer of timers) clearTimeout(timer); timers = []; };
  return {
    down() {
      if (timers.length || connection !== 'up') return;
      /* a blip (the computer woke, the stream was cut and came straight back) is not worth a notice */
      timers = [setTimeout(() => setConnection('lost'), 2000), setTimeout(() => setConnection('gone'), 20_000)];
    },
    up() { clear(); setConnection('up'); },
    stop: clear,
  };
}
/* One stream per project, shared by everyone listening on the page. */
const streams = new Map<string, { low?: boolean; stop: () => void; listeners: Set<(event: FolderEvent) => void> }>();
export function projectEvents(id: string, on: (event: FolderEvent) => void): () => void {
  let stream = streams.get(id);
  if (!stream) {
    const listeners = new Set<(event: FolderEvent) => void>();
    const tell = (event: FolderEvent) => {
      if (stream && event.type === 'preview-pressure') stream.low = event.low;
      if (listeners.size && event.type === 'project') {
        if (event.parent) studioHost?.projectChanged?.(event.parent);
        studioHost?.projectChanged?.(event.project);
      }
      for (const fn of [...listeners]) fn(event);
    };
    /* back after Studio was away: the film, the files and the history may all have changed meanwhile */
    const stop = listen(`${p(id)}/events`, tell, {
      onBack: () => { if (stream?.low) tell({ type: 'preview-pressure', low: false }); tell({ type: 'followed', file: null, rev: '' }); tell({ type: 'files' }); tell({ type: 'history' }); },
      /* off the list, or missing its folder: gone (an unreadable list says nothing). Without film.html it is a project
         with no film, not a gone one */
      /* every project Studio knows: one taken off the projects list is not gone */
      gone: () => call<{ projects: Project[] }>('projects?all=1').then((r) => { const found = r.projects.find((x) => x.id === id); return !found || found.missing; }),
    });
    stream = { stop, listeners };
    streams.set(id, stream);
  }
  stream.listeners.add(on);
  // A timeline mounted after the shell opened the stream also needs the current pressure.
  if (stream.low) on({ type: 'preview-pressure', low: true });
  const mine = stream;
  return () => {
    mine.listeners.delete(on);
    if (!mine.listeners.size && streams.get(id) === mine) { mine.stop(); streams.delete(id); }
  };
}
