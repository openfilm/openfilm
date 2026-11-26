/**
 * Studio's API, as the editor calls it (studio/server/server.mjs). Same origin, so the launch key travels as the
 * cookie `/open` set; writes are refused from any other origin.
 */
import type { ExportJob } from '@/lib/export-jobs';
import type { SubtitleStyle } from '@/lib/subtitles';
import { studioHost, type HostWritingModel } from '@/lib/host';
import { watchStudioVersion } from '@/lib/studio-version';

/** `working`: an agent of the app's chat is working in it right now (it cannot be deleted meanwhile). */
/** GET /api/version: this Studio's, and npm's latest (null when never learnt; `checking` false: never asked). */
export interface StudioVersion { version: string; latest: string | null; newer: boolean; checkedAt: number | null; checking: boolean; source: boolean;
  /** the update Studio runs from the top bar (lib/web-update), or one that failed */
  update?: { status: 'updating' | 'failed'; version: string; error?: string } }

/** `cover`: when the person set a cover of its own (studio/server/cover.mjs), absent when it has none. */
export type Project = { id: string; path: string; name: string; openedAt: number; missing: boolean; missingReason?: 'folder'; working?: boolean; cover?: number;
  /** taken off the desktop sidebar's list (still on the projects list) */
  offSidebar?: boolean };
export type Clip = { src: string; id: string; at?: number; time?: [number] | [number, number]; disabled?: true; reverse?: true;
  box?: { x: number; y: number; w?: number; h?: number; r?: number }; volume?: number; speed?: number; overrides?: unknown[];
  /** a page that sets no size of its own: the px it is laid out at (the stage's without it) */
  size?: { w: number; h: number };
  /** a video's sound alone (an <audio> of its file) */
  sound?: true;
  /** a sound: which of its file's sounds it plays, from 1 (film.html's #track=); the first without one */
  stream?: number;
  /** its look: class names for the film's styles, and its own CSS */
  class?: string; style?: string; attrs?: Record<string, string> };
/** A caption track's `<track>` (SPEC §1 Captions): its WebVTT file on the film's time, its language and name. */
export type TrackCaptions = { src: string; kind: 'captions' | 'subtitles'; srclang?: string; label?: string };
export type Track = { clips: Clip[]; locked?: boolean; hidden?: boolean; muted?: boolean; attrs?: Record<string, string>; captions?: TrackCaptions };
/** `keyframes`: the film's @keyframes by name (its clips' own, Studio's: src/clip-motion.mjs). */
export type Film = { stage?: { w: number; h: number }; tracks: Track[]; keyframes?: Record<string, string> };
/** `value`: film.html as read, every clip named (a clip with no id takes its file's name, as the server and preview do). */
/** `filmMissing`: the folder is there but film.html is not (read as an empty film; see FolderEvent `film-missing`). */
/** `outer`: a compound clip's film or a cover is in that project (studio/server/parts.mjs, covers.mjs), `folder` its own folder's name, `kind` which. */
export type ProjectFilm = { project: Project; folder: string; text: string; rev: string; value: Film | null; doc: Film | null; problems: string[]; filmMissing?: boolean; outer?: { id: string; name: string; folder: string; kind?: 'cover' | 'part' } };
export type MediaFile = { path: string; kind: 'video' | 'image' | 'audio' | 'page' | 'other'; size: number; mtime: number; added?: number };
/** A project's editor settings (studio/server/project-settings.mjs). */
export type MotionBlur = { enabled: boolean; samples: number; shutter: number };
export type ProjectSettings = { fps?: number; trackNames?: { name: string; index: number; clips: string[] }[]; trackHeights?: { height: number; index: number; clips: string[] }[]; motionBlur?: MotionBlur };
export type Listing = { files: MediaFile[]; folders: string[]; pages: { path: string; size: number; mtime: number }[]; links?: Record<string, { to: string; missing?: boolean }> };
/** Media a project is missing (studio/server/media-reconnect.mjs): a link that leads nowhere (`linked`), or a file its clips name that is gone; `was`: where it was. */
/** What the listed projects take on disk, the biggest first, in bytes: `clearable` is the cache that is made again when needed. */
/** What OpenFilm takes on disk (studio/server/storage.mjs): each project by kind (`linked`: a folder elsewhere, opened in
    place), and OpenFilm's other folders */
export type ProjectUsage = { id: string; name: string; path: string; linked?: boolean; total: number; media: number; cache: number; clearable: number; history: number; talk: number };
export type StorageUsage = {
  projects: ProjectUsage[]; total: number; clearable: number;
  places?: { saved: number; skills: number; app: number };
};
export type MissingMedia = { path: string; name: string; folder: boolean; linked: boolean; was: string };
/**
 * How a media file was made (studio/server/media-made.mjs): the words it was asked with, who made it with which model,
 * the rest of what was asked, the files it was made from (each where it is now; null: gone), every version of the
 * thing in the project (this one among them, the oldest first; alone: none), whose it is when it was found on the
 * web, and the same asked once more.
 */
export interface MediaMade {
  verb: string; found: boolean; words: string; by: string; model?: string; at: number; args: Record<string, string>;
  refs?: { as: string; path: string | null; name: string }[]; versions?: string[]; credit?: string; page?: string;
  again?: { verb: string; args: Record<string, string | true | string[]>; via: string; model?: string };
}
export type Op =
  | { op: 'set'; clip: string; field: string; value?: unknown }
  | { op: 'move'; clip: string; at: number; track?: number; newTrack?: number; newTrackAttrs?: Track['attrs'] }
  | { op: 'insert'; clip?: Partial<Clip> & { src: string }; from?: string; at?: number; after?: string; track?: number | { insert: number }; newTrack?: number; newTrackAttrs?: Track['attrs']; link?: string | null }
  | { op: 'remove'; clip: string }
  | { op: 'split'; clip: string; at: number; time: [number, number]; restTime: [number, number] }
  | { op: 'split'; clip: string; left: Record<string, PropValue>; right: Record<string, PropValue>; rightId?: string }
  | { op: 'track'; track: number; field: 'locked' | 'hidden' | 'muted'; value: boolean }
  | { op: 'track-layout'; at: number; from: string[][]; to: string[][] }
  | { op: 'reorder'; from: number; to: number; clip?: string; below?: string; above?: string }
  /** a caption track put in at track `at`, known by its WebVTT file (SPEC §1 Captions); `uncaptions` takes one out */
  | { op: 'captions'; at: number; captions: { src: string; kind?: 'captions' | 'subtitles'; srclang?: string; label?: string } }
  | { op: 'uncaptions'; src: string }
  | { op: 'props'; edits: PropEdit[] }
  | { op: 'stage'; w: number; h: number }
  | { op: 'fields'; clip: string; fields: Record<string, unknown> }
  | { op: 'keyframes'; set: Record<string, string | null> };

/** A value a clip's property takes (null removes it). */
export type PropValue = number | string | boolean | readonly number[] | Record<string, unknown> | null;
/** One property of one clip, by the clip's id (see studio/server/ops.mjs). */
export type PropEdit = { clip: string; prop: string; value: PropValue };

/** one of a project's canvases: the first is `main`; `nodes`, how many it has */
export interface CanvasBoard { id: string; name?: string; nodes: number }
/** one of the person's characters: its pictures by what they show */
/** a subject kept to reuse: a character, an object or a place */
export type SubjectKind = 'person' | 'object' | 'place';
export interface CanvasCharacter { id: string; name: string; kind: SubjectKind; about?: string; created: number; pictures: Array<{ role: 'face' | 'body' | 'expressions' | 'turnaround' | 'other'; url: string }> }
/** one thing a canvas made: in this project, or (`project`) another */
export interface CanvasMade { path: string; make: 'image' | 'video' | 'sfx' | 'music'; prompt?: string; via?: string; model?: string; at: number; project?: string; projectName?: string }

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly body: Record<string, unknown>) {
    super(message);
  }
}

/** Writes on their way (edits, renames…): a reload for a new Studio waits for them (studioVersion). */
let writing = 0;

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

/** Studio's own preferences, the same for every project (studio/server/prefs.mjs). */
export interface StudioPrefs {
  proxies: { on: boolean; height: 540 | 720 | 1080 };
  seenVersion: string | null;
  projectsFolder: string | null;
  /** the keyboard shortcuts: the scheme in use and the custom ones (lib/keymap `KeyPrefs`, checked there) */
  keys?: unknown;
  /** whether open projects save versions on their own (studio/server/auto-versions.mjs) */
  autoVersions?: boolean;
  /** the library drawer's categories as arranged in Settings › Advanced (lib/library-categories), null: OpenFilm's */
  libraryCategories?: { order: string[]; off: string[] } | null;
  /** names the person gave packs that are not theirs (a note: the pack's own name kept), by the pack's id */
  packNames?: Record<string, string> | null;
  /** the library's things the person took out of their packs, by their ids */
  hiddenItems?: string[] | null;
}
/** Where the projects library is (src/locations.mjs): the folder, its default, whether the person chose it, the free space on its disk, how many projects are in it. */
export interface StudioLocation { path: string; default: string; chosen: boolean; free: number | null; count: number }
export interface StudioLocations { projects: StudioLocation; saved: { path: string; target: string; followsProjects: boolean } }
interface StorageMove {
  moved: number;
  failed: { name: string; error: string }[];
  left: { name: string; path: string; error: string }[];
  savedMove: { recycled: boolean; from: string } | null;
  locations: StudioLocations;
}
/** Said on the window when they change, for what plays by them (the preview's proxies). */
export const PREFS_EVENT = 'openfilm:prefs';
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

export const api = {
  /** this Studio's version and the latest openfilm on npm; `check`: ask npm now */
  version: (check = false) => call<StudioVersion>(`version${check ? '?check=1' : ''}`),
  /** the newest openfilm, run in the background (`openfilm update`): Studio starts again on it; refused (ApiError, `body.code`) while busy */
  update: () => call<{ update: NonNullable<StudioVersion['update']> }>('update', { method: 'POST', json: {} }),
  /** `openfilm doctor`, run by this Studio: the report to paste into an issue (src/doctor.mjs) */
  doctor: (signal?: AbortSignal) => call<{ ok: boolean; text: string }>('doctor', { signal }),
  /** what went wrong in the last two weeks, newest first (src/problems.mjs) */
  problems: () => call<{ problems: StudioProblem[] }>('diagnostics/problems').then((r) => r.problems),
  /** the diagnostic file (server/diagnostics.mjs): `report` and the rest, zipped into the exports folder and shown there */
  exportDiagnostics: (report: string, conversations: boolean) => call<{ path: string; files: string[]; conversations: boolean }>('diagnostics/export', { method: 'POST', json: { report, conversations } }),
  projects: () => call<{ projects: Project[] }>('projects').then((r) => r.projects),
  prefs: () => call<StudioPrefs>('prefs'),
  /** where new projects and personal assets go, and the free space on the projects disk */
  locations: () => call<StudioLocations>('locations'),
  /** the room every project takes and what of it is cache that can be cleared (studio/server/storage.mjs); cleared, the bytes that came back */
  storage: () => call<StorageUsage>('storage'),
  clearStorage: () => call<StorageUsage & { freed: number }>('storage/clear', { method: 'POST', json: {} }),
  /** move the library to `path` (null: the default); with `move`, its projects go too (those that could not are in `failed`) */
  /** `failed`: projects that stay where they were; `left`: moved across disks, their old folder left there (the trash would not take it) */
  moveLibrary: (path: string | null, move: boolean) => call<StorageMove>('locations/projects', { method: 'PUT', json: { path, move } }).then((done) => {
    window.dispatchEvent(new Event(LIBRARY_EVENT));
    return done;
  }),
  moveSaved: () => call<StorageMove>('locations/saved', { method: 'PUT' }),
  /** a project's folder, shown in the system's file manager */
  revealProject: (id: string) => call<object>(`projects/${encodeURIComponent(id)}/reveal`, { method: 'POST', json: {} }),
  /** one of them in the system's file manager */
  openLocation: (which: keyof StudioLocations) => call<{ ok: true }>(`locations/${which}`, { method: 'POST', json: {} }),
  setPrefs: (patch: { proxies?: Partial<StudioPrefs['proxies']>; seenVersion?: string; projectsFolder?: string | null; keys?: unknown; autoVersions?: boolean; libraryCategories?: StudioPrefs['libraryCategories']; packNames?: StudioPrefs['packNames']; hiddenItems?: StudioPrefs['hiddenItems'] }) => call<StudioPrefs>('prefs', { method: 'PATCH', json: patch }).then((prefs) => {
    window.dispatchEvent(new Event(PREFS_EVENT));
    return prefs;
  }),
  /** the system's folder dialog, opened by Studio (a page in a browser cannot learn a path): the folder, or null when
      cancelled; throws (501) where this system has none */
  pickFolder: (title: string, at?: string) => call<{ path: string | null }>('pick-folder', { method: 'POST', json: { title, ...(at ? { at } : {}) } }).then((r) => r.path),
  newProject: (name?: string, subtitleStyle?: SubtitleStyle) => call<{ project: Project }>('projects', { method: 'POST', json: { name, subtitleStyle } }).then((r) => r.project),
  duplicateProject: (id: string, name: string) => call<{ project: Project }>(`${p(id)}/duplicate`, { method: 'POST', json: { name } }).then((r) => r.project),
  /** open a folder (its full path) as a project: made one when it is not yet */
  openFolder: (path: string) => call<{ project: Project }>('projects', { method: 'POST', json: { path } }).then((r) => r.project),
  rename: (id: string, name: string) => call<{ project: Project }>(p(id), { method: 'PATCH', json: { name } }).then((r) => {
    studioHost?.projectChanged?.(r.project);
    return r.project;
  }),
  deleteProject: (id: string) => call<object>(p(id), { method: 'DELETE' }),
  unlistProject: (id: string) => call<object>(`${p(id)}/listing`, { method: 'DELETE' }),
  /** off the desktop sidebar's list only: the projects list keeps it, and opening it puts it back there */
  offSidebar: (id: string) => call<object>(`${p(id)}/sidebar`, { method: 'DELETE' }),
  film: async (id: string, signal?: AbortSignal) => {
    const film = await call<ProjectFilm>(p(id), { signal });
    if (typeof film?.rev !== 'string' || !film.project) throw new Error('Studio did not return the project film.');
    return film;
  },
  /** the person opened it here: the one `openfilm open` alone comes back to */
  opened: (id: string) => call<{ project: Project }>(`${p(id)}/opened`, { method: 'POST' }),
  /* `undo`: the edit puts back an earlier one (Studio keeps the person's edits over an agent's writes until then) */
  /** A compound clip's film written in a folder of its own under parts/ (studio/server/parts.mjs): that folder. */
  writePartFilm: (id: string, name: string, film: Film) => call<{ folder: string }>(`${p(id)}/films`, { method: 'POST', json: { name, film } }),
  /** A compound clip's film opened to edit: a project of its own, served from this one's folder. */
  openPartFilm: (id: string, folder: string) => call<{ project: Project }>(`${p(id)}/films/open`, { method: 'POST', json: { folder } }),
  /** A compound clip's film, as it says. */
  readPartFilm: (id: string, folder: string) => call<{ film: Film }>(`${p(id)}/films?folder=${encodeURIComponent(folder)}`),
  /** The film started as it is, empty, in a project with no film yet: film.html written (nothing done to one with a film). */
  startFilm: (id: string) => call<{ rev: string }>(`${p(id)}/film`, { method: 'POST' }),
  edit: (id: string, base: string | null, ops: Op[], undo = false) => call<{ text: string; rev: string; value: Film; doc: Film; rebased: boolean }>(`${p(id)}/edit`, { method: 'POST', json: { base, ops, ...(undo ? { undo: true } : {}) } }),
  files: (id: string) => call<Listing>(`${p(id)}/files`),
  /** another project's media, with where its files are served (the drawer's Other projects, the Library's Projects) */
  filesWithFolder: (id: string) => call<Listing & { folder: string }>(`${p(id)}/files?folder=1`),
  /** a file of another project's media copied into this one's assets: its path here */
  fromProject: (id: string, project: string, path: string) => call<{ path: string }>(`${p(id)}/files/from-project`, { method: 'POST', json: { project, path } }).then((r) => r.path),
  /** what the project's media is missing, and the same looked for again in a folder the person points at */
  missingMedia: (id: string) => call<{ missing: MissingMedia[] }>(`${p(id)}/files/missing`).then((r) => r.missing),
  /** how the project's media was made, by path */
  mediaMade: (id: string) => call<{ made: Record<string, MediaMade> }>(`${p(id)}/files/made`).then((r) => r.made),
  reconnectMedia: (id: string, folder: string) => call<{ found: number; missing: MissingMedia[] }>(`${p(id)}/files/reconnect`, { method: 'POST', json: { folder } }),
  /** the editor's settings of the project (`.film/settings.json`): its frame rate, its tracks' names */
  settings: (id: string) => call<{ settings: ProjectSettings }>(`${p(id)}/settings`).then((r) => r.settings),
  /** change some of them (null takes one away); answers them all as kept */
  patchSettings: (id: string, patch: { fps?: number | null; trackNames?: ProjectSettings['trackNames'] | null; trackHeights?: ProjectSettings['trackHeights'] | null; motionBlur?: MotionBlur | null }) => (
    call<{ settings: ProjectSettings }>(`${p(id)}/settings`, { method: 'PATCH', json: patch }).then((r) => r.settings)
  ),
  /** its markers (`.film/markers.json`, lib/markers): the whole list, read and written */
  markers: (id: string) => call<{ markers: unknown }>(`${p(id)}/markers`).then((r) => r.markers),
  putMarkers: (id: string, markers: unknown[]) => call<{ markers: unknown }>(`${p(id)}/markers`, { method: 'PUT', json: { markers } }).then((r) => r.markers),
  /** its canvas (`.film/canvas.json`, components/canvas): the whole board, read and written */
  canvas: (id: string, board = 'main') => call<{ nodes: unknown; edges: unknown }>(`${p(id)}/canvas${board === 'main' ? '' : `/${encodeURIComponent(board)}`}`),
  putCanvas: (id: string, canvas: { nodes: unknown[]; edges: unknown[] }, board = 'main') =>
    call<{ nodes: unknown; edges: unknown }>(`${p(id)}/canvas${board === 'main' ? '' : `/${encodeURIComponent(board)}`}`, { method: 'PUT', json: canvas }),
  /** a project's boards (studio/server/canvas.mjs): listed, made (empty or a copy), renamed, deleted into the trash */
  canvasBoards: (id: string) => call<{ boards: CanvasBoard[] }>(`${p(id)}/canvases`).then((r) => r.boards),
  newCanvasBoard: (id: string, body: { name?: string; from?: string }) => call<{ id: string; name?: string }>(`${p(id)}/canvases`, { method: 'POST', json: body }),
  renameCanvasBoard: (id: string, board: string, name: string) => call<{ id: string; name?: string }>(`${p(id)}/canvases/${encodeURIComponent(board)}`, { method: 'PATCH', json: { name } }),
  /** what the project's canvases made (studio/server/canvas-history.mjs), or every project's; one brought over from another */
  canvasMade: (id: string, all = false) => call<{ made: CanvasMade[] }>(`${p(id)}/canvas-made${all ? '?all=1' : ''}`).then((r) => r.made),
  canvasMadeFile: (id: string, made: CanvasMade) => `/api/${p(id)}/canvas-made/file?path=${encodeURIComponent(made.path)}${made.project ? `&project=${encodeURIComponent(made.project)}` : ''}`,
  bringMade: (id: string, made: CanvasMade) => call<{ path: string }>(`${p(id)}/canvas-made/bring`, { method: 'POST', json: { project: made.project, path: made.path } }).then((r) => r.path),
  /** the person's characters (studio/server/canvas-characters.mjs): listed, kept from this project's pictures, changed, removed, brought in */
  canvasCharacters: () => call<{ characters: CanvasCharacter[] }>('canvas-characters').then((r) => r.characters),
  saveCanvasCharacter: (id: string, body: { name: string; kind?: SubjectKind; about?: string; pictures: Array<{ role: string; path: string }> }) =>
    call<{ character: CanvasCharacter }>(`${p(id)}/canvas-characters`, { method: 'POST', json: body }).then((r) => r.character),
  updateCanvasCharacter: (id: string, body: { name?: string; kind?: SubjectKind; about?: string }) => call<{ character: CanvasCharacter }>(`canvas-characters/${encodeURIComponent(id)}`, { method: 'PATCH', json: body }),
  removeCanvasCharacter: (id: string) => call<Record<string, never>>(`canvas-characters/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  useCanvasCharacter: (project: string, id: string) => call<{ name: string; kind: SubjectKind; about?: string; pictures: Array<{ role: string; path: string }> }>(`${p(project)}/canvas-characters/${encodeURIComponent(id)}`, { method: 'POST' }),
  removeCanvasBoard: (id: string, board: string) => call<{ boards: CanvasBoard[] }>(`${p(id)}/canvases/${encodeURIComponent(board)}`, { method: 'DELETE' }).then((r) => r.boards),
  /** a text node's words written by the person's own agent (studio/server/canvas.mjs canvasWriteRoute); 409 without one */
  canvasWrite: (id: string, prompt: string, inputs: string[], model?: HostWritingModel, attachments: string[] = []) =>
    call<{ text: string }>(`${p(id)}/canvas-write`, { method: 'POST', json: { prompt, inputs, model, attachments } }),
  /** the same, each piece of the words to `onDelta` as the agent writes it; the whole at the end */
  canvasWriteStream: async (id: string, prompt: string, inputs: string[], model: HostWritingModel | undefined, attachments: string[], onDelta: (delta: string) => void, signal?: AbortSignal): Promise<{ text: string }> => {
    const res = await fetch(`/api/${p(id)}/canvas-write`, {
      method: 'POST', signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt, inputs, model, attachments, stream: true }),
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
  /** the person's canvas templates (studio/server/canvas-templates.mjs): listed, kept from a project's board, laid down on one, removed */
  canvasTemplates: () => call<{ templates: Array<{ id: string; name: string; nodes: number; created: number }> }>('canvas-templates').then((r) => r.templates),
  saveCanvasTemplate: (id: string, name: string, board: { nodes: unknown[]; edges: unknown[] }) =>
    call<{ template: { id: string; name: string; nodes: number } }>(`${p(id)}/canvas-templates`, { method: 'POST', json: { name, ...board } }).then((r) => r.template),
  useCanvasTemplate: (id: string, template: string) => call<{ nodes: unknown; edges: unknown }>(`${p(id)}/canvas-templates/${encodeURIComponent(template)}`, { method: 'POST' }),
  /** an example's canvas laid down on this project's: its files copied into assets/examples/<id>/, its board naming them */
  exampleCanvasInto: (id: string, example: string) => call<{ nodes: unknown; edges: unknown }>(`${p(id)}/example-canvas/${encodeURIComponent(example)}`, { method: 'POST' }),
  removeCanvasTemplate: (template: string) => call<Record<string, never>>(`canvas-templates/${encodeURIComponent(template)}`, { method: 'DELETE' }),
  /**
   * the loudness of a part of a file's sound (its own seconds): integrated LUFS (null: silent) and true peak; `stream`:
   * which of its sounds (film.html's #track=), the first without one
   */
  loudness: (id: string, path: string, from: number, to: number, stream?: number) => call<{ lufs: number | null; peak: number | null }>(
    `${p(id)}/media?what=loudness&path=${encodeURIComponent(path)}&from=${from}&to=${to}${stream && stream > 1 ? `&track=${stream}` : ''}`,
  ),
  /** how loud the film's sound is as mixed, before any loudness target or limiter: integrated LUFS (null: silent) and true peak */
  mixLoudness: (id: string, sounds: readonly unknown[], duration: number) => call<{ lufs: number | null; peak: number | null }>(
    `${p(id)}/mix-loudness`, { method: 'POST', json: { sounds, duration } },
  ),
  /** a video's frame (`ms` of its own time) made a still beside it; answers its path */
  freezeFrame: (id: string, path: string, ms: number) => call<{ path: string }>(`${p(id)}/files/still`, { method: 'POST', json: { path, ms } }).then((r) => r.path),
  /** The project's own cover for its card (studio/server/cover.mjs): a picture from this computer, a picture of the project,
      the film at `ms`, or none (null: its film's poster again). Each answers when it was set. */
  setCover: (id: string, from: { file: Blob } | { path: string } | { ms: number }) => call<{ cover: number | null }>(`${p(id)}/cover`,
    'file' in from ? { method: 'PUT', body: from.file, headers: { 'content-type': 'application/octet-stream' } } : { method: 'POST', json: from }).then((r) => r.cover),
  /** a file of the project into the trash */
  removeFile: (id: string, path: string) => call<object>(`${p(id)}/files?path=${encodeURIComponent(path)}`, { method: 'DELETE' }),
  /** A clip trimmed, its sound or its shots taken out, cropped to a shape, on this computer (studio/server/clip-tools.mjs). */
  clipTool: (id: string, body: { op: 'trim' | 'audio' | 'crop' | 'shots' | 'join'; path: string; from?: number; to?: number; ratio?: string; most?: number; work?: boolean; then?: string }) =>
    call<{ paths: string[]; times?: number[] }>(`${p(id)}/clip-tools`, { method: 'POST', json: body }),
  clearCover: (id: string) => call<{ cover: null }>(`${p(id)}/cover`, { method: 'DELETE' }).then(() => null),
  /**
   * Something made with the person's services, as `openfilm get <verb>` makes it (studio/server/get.mjs): answered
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
  answerAsk: (askId: string, allow: boolean) => call<{ answered: boolean }>(`get/asks/${encodeURIComponent(askId)}`, { method: 'POST', json: { allow } }),
  /** the provider's own page for its balance, opened in the person's browser */
  openBilling: (providerId: string) => call<Record<string, never>>(`providers/${encodeURIComponent(providerId)}/billing`, { method: 'POST' }),
  /** clips (by id), clips together (a group) and files (by path) of a project put in Saved (studio/server/saved.mjs):
      each one's place there */
  save: (id: string, what: { clips?: SavedAsk[]; groups?: Array<SavedAsk & { ids: string[] }>; files?: Array<SavedAsk & { path: string }>; into?: string }) => (
    call<{ paths: string[] }>(`${p(id)}/saved`, { method: 'POST', json: what }).then((r) => r.paths)
  ),
  /** a thing of Saved (its `saved/` path) used in the project: a file imported (its place), or a bundle's files brought in
      and the clip, a group's clips or the page to put on the timeline */
  takeSaved: (id: string, path: string) => call<{ clip: Record<string, unknown> & { src: string }; keyframes?: Record<string, string> } | { clips: SavedGroupClip[]; keyframes?: Record<string, string> } | { path: string }>(
    `${p(id)}/saved/take`, { method: 'POST', json: { path } },
  ),
  /** a page of the project as text, with its rev (studio/server/page-text.mjs) */
  readPage: (id: string, path: string) => call<{ text: string; rev: string }>(`${p(id)}/page?path=${encodeURIComponent(path)}`),
  /** a page written (text null: taken away) when it is still the page of rev `expect` (null: none there yet); its new
      rev. `undo`: the write takes back one of Studio's (a paste undone) */
  writePage: (id: string, path: string, text: string | null, expect: string | null, undo = false) => (
    call<{ rev: string | null }>(`${p(id)}/page`, { method: 'PUT', json: { path, text, expect, ...(undo ? { undo: true } : {}) } }).then((r) => r.rev)
  ),
  /** a clip of project `from` brought into this one with the files it needs (layers pasted from there): its src here */
  bringClip: (id: string, from: string, clip: Record<string, unknown> & { src: string }) => (
    call<{ clip: Record<string, unknown> & { src: string } }>(`${p(id)}/bring`, { method: 'POST', json: { from, clip } }).then((r) => r.clip)
  ),
};

/** A clip of a saved group: its track counted from the group's top one, its time in seconds from the group's start. */
export type SavedGroupClip = { track: number; at: number; clip: Record<string, unknown> & { src: string } };

/** What is said of a thing put in Saved: a clip's id (a file's path beside it), a name, and how long and big it is. */
export type SavedAsk = { id?: string; name?: string; durationMs?: number; w?: number; h?: number };

/** What an agent's `openfilm get` asks the person before it spends (studio/server/get.mjs). */
export type SpendAsk = {
  id: string; kind: 'video'; provider: string; model?: string; seconds?: number; prompt?: string;
};

/** What the person is told without a question (studio/server/get.mjs): a provider with no balance left for a run. */
export type StudioNotice = { id: string; kind: 'balance'; provider: string; providerId: string };

export type FolderEvent = { type: 'film'; rev: string } | { type: 'files'; paths?: string[]; reconnected?: number; made?: boolean } | { type: 'history' } | { type: 'export'; job: ExportJob } | { type: 'open'; to: string }
  | { type: 'history-progress'; op: string; phase: string; done: number; total: number }
  | { type: 'ask'; ask: SpendAsk } | { type: 'asked'; id: string } | { type: 'notice'; notice: StudioNotice } | { type: 'project'; project: Project }
  /* an agent changed the canvas (`openfilm canvas apply`) */
  | { type: 'canvas', reset?: boolean }
  /* its folder is there but film.html is not (an agent writing it again, or it lost): the project stays open and
     says so, until a `film` event says it is back */
  | { type: 'film-missing' }
  /* the project was deleted, or its folder is missing: its pages leave it */
  | { type: 'gone' }
  /* what one of OpenFilm's own plugins told the pages, from its server code (lib/plugin-api `events`) */
  | { type: 'plugin'; plugin: string; data: unknown };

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
const streams = new Map<string, { stop: () => void; listeners: Set<(event: FolderEvent) => void> }>();
export function projectEvents(id: string, on: (event: FolderEvent) => void): () => void {
  let stream = streams.get(id);
  if (!stream) {
    const listeners = new Set<(event: FolderEvent) => void>();
    const tell = (event: FolderEvent) => {
      if (listeners.size && event.type === 'project') studioHost?.projectChanged?.(event.project);
      for (const fn of [...listeners]) fn(event);
    };
    /* back after Studio was away: the film, the files and the history may all have changed meanwhile */
    const stop = listen(`${p(id)}/events`, tell, {
      onBack: () => { tell({ type: 'film', rev: '' }); tell({ type: 'files' }); tell({ type: 'history' }); },
      /* off the list, or missing its folder: gone (an unreadable list says nothing). Without film.html it is a project
         with no film, not a gone one */
      /* every project Studio knows: one taken off the projects list is not gone */
      gone: () => call<{ projects: Project[] }>('projects?all=1').then((r) => { const found = r.projects.find((x) => x.id === id); return !found || found.missing; }),
    });
    stream = { stop, listeners };
    streams.set(id, stream);
  }
  stream.listeners.add(on);
  const mine = stream;
  return () => {
    mine.listeners.delete(on);
    if (!mine.listeners.size && streams.get(id) === mine) { mine.stop(); streams.delete(id); }
  };
}
