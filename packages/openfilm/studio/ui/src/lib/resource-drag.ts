/**
 * A project file dragged from the media pane, while it is being dragged.
 *
 * A type of our own rather than `text/plain`: a bare path cannot be told apart from text dragged in from elsewhere.
 * `text/plain` is written too, so dropping into another app leaves the path.
 *
 * While a drag passes over the timeline the browser hides the data (protected mode: types only), yet the timeline's
 * preview needs the file's length, name and kind. So the file being dragged is also kept here (`peekResourceDrag`);
 * the drop itself still reads the data (`readResourceDragData`).
 *
 * Media pane: on `dragstart` call `setResourceDragData(e.dataTransfer, file)` (and `dragPicture(e)`), on `dragend`
 * `clearResourceDrag()`.
 */
import type { Reference } from './references';

export const RESOURCE_DRAG_TYPE = 'application/x-openfilm-resource';
export const RESOURCE_DRAG_ITEMS_TYPE = 'application/x-openfilm-resource-items';

// A folder in the shared library or another project has no path in this project.
// Resolve it only for a drop into this window's chat. Never put native paths in
// the transferable payload or accept paths supplied by an external drag.
export const LOCAL_MEDIA_DRAG = 'application/x-openfilm-local-media';
let localMedia: { token: string; paths: () => Promise<string[]> } | null = null;

export function dragLocalMedia(data: Pick<DataTransfer, 'setData'>, paths: () => Promise<string[]>) {
  const token = crypto.randomUUID();
  localMedia = { token, paths };
  data.setData(LOCAL_MEDIA_DRAG, token);
}

export function localMediaOf(data: Pick<DataTransfer, 'getData'>) {
  return localMedia && data.getData(LOCAL_MEDIA_DRAG) === localMedia.token ? localMedia.paths : null;
}

// Something of the Library beside a film, let go of on what one writes to the AI: what it is said by there is asked for
// only then (a file is brought into the project first), of the window the drag began in.
export const SAID_DRAG = 'application/x-openfilm-said';
let said: { token: string; references: () => Promise<Reference[] | null> } | null = null;

/** `references`: null when what it is let go of for has begun already (a skill's own window). */
export function dragSaid(data: Pick<DataTransfer, 'setData'>, references: () => Promise<Reference[] | null>) {
  const token = crypto.randomUUID();
  said = { token, references };
  data.setData(SAID_DRAG, token);
}

export function saidOf(data: Pick<DataTransfer, 'getData'>) {
  return said && data.getData(SAID_DRAG) === said.token ? said.references : null;
}

export function localMediaPaths(root: string, keys: readonly string[], saved: boolean): string[] {
  if (!root) return [];
  const separator = root.includes('\\') ? '\\' : '/';
  return keys.flatMap(key => {
    if (saved && !key.startsWith('saved/')) return [];
    const parts = (saved ? key.slice('saved/'.length) : key).split('/');
    if (parts.some(part => !part || part === '.' || part === '..' || /[\\\0]/.test(part) || (separator === '\\' && part.includes(':')))) return [];
    return [root.replace(/[\\/]$/, '') + separator + parts.join(separator)];
  });
}

export type ResourceKind = 'video' | 'image' | 'audio' | 'mg' | 'other';

/** The payload: a project file as the media pane lists it, serialized as JSON under RESOURCE_DRAG_TYPE. */
export interface ResourceDragItem {
  /** Project-relative path; what film.html's `src` gets. */
  path: string;
  /** Display name (the file name when absent). */
  name: string;
  kind: ResourceKind;
  /** Folder within the project ('' at the root). */
  dir?: string;
  size?: number;
  mtimeMs?: number;
  /** Probed media length; without it a drop is drawn and written with a default length. */
  durationMs?: number;
  /** The source viewer's marked part, in source milliseconds. */
  range?: { inMs: number; outMs: number };
  /** A web page without a duration (no end): written with a length of its own, as a still. */
  endless?: boolean;
  /** A web page that sets no size of its own (its `w` × `h` is the size it is shown at alone). */
  reflows?: boolean;
  w?: number;
  h?: number;
  fps?: number;
  /** A saved thing (lib/saved), not a file of the project: its files are brought in as it lands. */
  saved?: string;
  /** A file of another project's media (its id; `path` is that project's): copied into this one's as it lands. */
  fromProject?: string;
  /** Not a clip but what goes on one (a look, lib/library) or on a cut (a fade): dropped there, not on a track. */
  apply?: 'look' | 'fade';
  /** Words of the library: what they say once put in (the timeline's preview says it too); '': a title made by a page of its own, saying what its tile says. */
  words?: string;
  /** A line of the library's words in a look of the person's own (a saved preset): its CSS variables. */
  vars?: Record<string, string>;
}

const KINDS: readonly ResourceKind[] = ['video', 'image', 'audio', 'mg', 'other'];

let liveResourceDrag: ResourceDragItem[] = [];
/** of those, the one held */
let heldResource: ResourceDragItem | null = null;

export function peekResourceDrag(): ResourceDragItem | null {
  return heldResource;
}

export function peekResourceDragItems(): readonly ResourceDragItem[] {
  return liveResourceDrag;
}

export function clearResourceDrag(): void {
  liveResourceDrag = [];
  heldResource = null;
  localMedia = null;
  said = null;
}

/** `file`: the one held; `files`: all that go with it, in the order they are put down in, whichever of them is held. */
export function setResourceDragData(
  data: Pick<DataTransfer, 'setData'>,
  file: ResourceDragItem,
  files?: readonly ResourceDragItem[],
): void {
  const item = normalizeResourceDragItem(file);
  if (!item) return;
  const all = (files ?? []).map(normalizeResourceDragItem).filter((f): f is ResourceDragItem => f != null);
  const items = all.some((f) => f.path === item.path) ? all : [item, ...all];
  liveResourceDrag = items;
  heldResource = item;
  data.setData(RESOURCE_DRAG_TYPE, JSON.stringify(item));
  data.setData('text/plain', item.path);
  if (items.length > 1) data.setData(RESOURCE_DRAG_ITEMS_TYPE, JSON.stringify(items));
}

/* ── the picture that follows the pointer ──
   The browser's own drag picture cannot be hidden or changed once a drag has begun, yet over the timeline the thing
   should become the clip it will be (the timeline draws it where it lands). So the browser is given a blank one and the
   dragged element's copy follows the pointer here, hidden while the timeline shows the clip instead. */

let picture: { source: HTMLElement; holder: HTMLElement } | null = null;

/** A folder is both draggable and a drop target. Never highlight it as a target for itself. */
export function isDragSource(element: EventTarget): boolean {
  return picture?.source === element;
}

const BLANK = typeof Image === 'undefined' ? null : Object.assign(new Image(), { src: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7' });

const follow = (e: DragEvent) => {
  /* the last dragover of some browsers says 0, 0 */
  if (picture && (e.clientX || e.clientY)) picture.holder.style.translate = `${e.clientX}px ${e.clientY}px`;
};
/* let go where it came from (a panel marked `data-drag-home`: the library, the media pane), and nothing there takes
   it: taken as a drop that does nothing, so it ends at once. Refused, the browser would first fly its picture back to
   where the drag began, and the drag would end only after that */
const atHome = (e: Event) => e.target instanceof Element && Boolean(e.target.closest('[data-drag-home]'));
const home = (e: DragEvent) => {
  if (!picture || e.defaultPrevented || !atHome(e)) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = e.dataTransfer.effectAllowed.includes('move') ? 'move' : 'copy';
};
const dropPicture = (e?: Event) => {
  /* let go at home: nothing done there (not its path typed into a field it was let go on) */
  if (e?.type === 'drop' && atHome(e)) e.preventDefault();
  picture?.holder.remove();
  picture = null;
  document.removeEventListener('dragover', follow, true);
  document.removeEventListener('dragover', home);
  document.removeEventListener('dragend', dropPicture, true);
  document.removeEventListener('drop', dropPicture, true);
};

/**
 * At `dragstart`: the element dragged (`e.currentTarget`) follows the pointer as it was grabbed, a little see-through,
 * in place of the browser's picture.
 */
/** `own`: a picture made for it (placed from the pointer) instead of a copy of the element. */
export function dragPicture(e: { currentTarget: EventTarget; dataTransfer: DataTransfer; clientX: number; clientY: number }, own?: HTMLElement): void {
  const from = e.currentTarget as HTMLElement;
  if (!BLANK || !(from instanceof HTMLElement)) return;
  dropPicture();
  const box = from.getBoundingClientRect();
  const copy = own ?? from.cloneNode(true) as HTMLElement;
  if (!own) copy.style.cssText = `position:absolute;left:${box.left - e.clientX}px;top:${box.top - e.clientY}px;width:${box.width}px;height:${box.height}px;margin:0`;
  const holder = document.createElement('div');
  holder.setAttribute('aria-hidden', 'true');
  holder.style.cssText = `position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;opacity:.85;translate:${e.clientX}px ${e.clientY}px`;
  holder.append(copy);
  document.body.append(holder);
  picture = { source: from, holder };
  e.dataTransfer.setDragImage(BLANK, 0, 0);
  document.addEventListener('dragover', follow, true);
  /* after the page's own handlers (bubbling): a place that takes the drop decides first */
  document.addEventListener('dragover', home);
  document.addEventListener('dragend', dropPicture, true);
  document.addEventListener('drop', dropPicture, true);
}

/** While the timeline draws the dragged thing as the clip it will be: its picture is not shown. */
export function hideDragPicture(hidden: boolean): void {
  if (picture) picture.holder.style.visibility = hidden ? 'hidden' : '';
}

/**
 * The file back on drop. Anything unreadable or of the wrong shape is ignored: drag data comes from outside and may
 * not be what we put there.
 */
export function readResourceDragData(
  data: Pick<DataTransfer, 'getData'>,
): ResourceDragItem | null {
  let raw = '';
  try {
    raw = data.getData(RESOURCE_DRAG_TYPE);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    return normalizeResourceDragItem(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function readResourceDragItems(
  data: Pick<DataTransfer, 'getData'>,
): ResourceDragItem[] {
  try {
    const parsed: unknown = JSON.parse(data.getData(RESOURCE_DRAG_ITEMS_TYPE) || 'null');
    const items = Array.isArray(parsed) ? parsed.map(normalizeResourceDragItem).filter((f): f is ResourceDragItem => Boolean(f)) : [];
    if (items.length) return items;
  } catch { /* fall back to the single item */ }
  const item = readResourceDragData(data);
  return item ? [item] : [];
}

function normalizeResourceDragItem(value: unknown): ResourceDragItem | null {
  const item = value as Partial<ResourceDragItem> | null;
  if (!item || typeof item !== 'object' || typeof item.path !== 'string' || !item.path) return null;
  const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);
  const durationMs = num(item.durationMs);
  const w = num(item.w);
  const h = num(item.h);
  const fps = num(item.fps);
  const range = item.range;
  const outMs = range && typeof range.outMs === 'number' ? Math.min(range.outMs, durationMs ?? Infinity) : NaN;
  const marked = range && Number.isFinite(range.inMs) && range.inMs >= 0 && Number.isFinite(outMs) && outMs > range.inMs
    ? { inMs: range.inMs, outMs } : undefined;
  return {
    path: item.path,
    name: typeof item.name === 'string' && item.name ? item.name : item.path.slice(item.path.lastIndexOf('/') + 1),
    kind: KINDS.includes(item.kind as ResourceKind) ? item.kind as ResourceKind : 'other',
    dir: typeof item.dir === 'string' ? item.dir : '',
    size: typeof item.size === 'number' && Number.isFinite(item.size) ? item.size : 0,
    mtimeMs: typeof item.mtimeMs === 'number' && Number.isFinite(item.mtimeMs) ? item.mtimeMs : 0,
    ...(durationMs === undefined ? {} : { durationMs }),
    ...(marked ? { range: marked } : {}),
    ...(item.endless === true ? { endless: true } : {}),
    ...(item.reflows === true ? { reflows: true } : {}),
    ...(w === undefined ? {} : { w }),
    ...(h === undefined ? {} : { h }),
    ...(fps === undefined ? {} : { fps }),
    ...(typeof item.saved === 'string' && item.saved ? { saved: item.saved } : {}),
    ...(typeof item.fromProject === 'string' && item.fromProject ? { fromProject: item.fromProject } : {}),
    ...(item.apply === 'look' || item.apply === 'fade' ? { apply: item.apply } : {}),
    ...(typeof item.words === 'string' ? { words: item.words } : {}),
    ...(item.vars && typeof item.vars === 'object' && Object.values(item.vars).every((v) => typeof v === 'string') ? { vars: item.vars } : {}),
  };
}

/**
 * Whether a drag carries files from the computer (Finder, the desktop): not one of the media pane's own, which may
 * carry a file too (a picture dragged from a tile).
 */
export function isComputerFileDrag(data: Pick<DataTransfer, 'types'>): boolean {
  return data.types.includes('Files') && !data.types.includes(RESOURCE_DRAG_TYPE);
}

/**
 * A stand-in for the first file of a drag from the computer, while it is dragged: the browser shows only the files'
 * types until the drop, so it is named by kind and has no length yet (the preview draws a default one). A type the
 * browser does not know (an .mkv, often) is taken for a video; null when its type says it is no media.
 */
export function computerFileDragItem(data: Pick<DataTransfer, 'items'>, name: string): ResourceDragItem | null {
  const type = [...(data.items ?? [])].find((it) => it.kind === 'file')?.type ?? '';
  const kind: ResourceKind | null = type.startsWith('video/') || type === '' ? 'video'
    : type.startsWith('image/') ? 'image' : type.startsWith('audio/') ? 'audio' : null;
  if (!kind) return null;
  /* the ending says what a clip is (a still has a length of its own): one of the kind's own */
  const path = `assets/${name}.${kind === 'video' ? 'mp4' : kind === 'image' ? 'png' : 'mp3'}`;
  return { path, name, kind, dir: '', size: 0, mtimeMs: 0 };
}
