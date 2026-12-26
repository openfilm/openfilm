/**
 * Files the person picked, dropped or pasted in Chat's home (components/chat-home), held on the page until a film
 * begins with them: what each is, where it is on this computer, and an address to show it by meanwhile.
 *
 * What says where files go is pure, so `node --test` runs it (held-files.test.ts).
 */
import type { AddMode } from './host.ts';
import type { Blank, FileBlank } from './scenes.ts';

export type HeldKind = 'image' | 'video' | 'audio' | 'file';

export interface HeldFile {
  key: string;
  name: string;
  kind: HeldKind;
  /** its path on this computer; '' for one that has none (a picture pasted), which is sent up once there is a project */
  path: string;
  /** a folder, picked as one: pointed at where it is, nothing of it read here */
  folder?: boolean;
  /** picked with +: as a file or by its address (`addModeOf`). Drops and pastes keep their usual import policy. */
  mode?: AddMode | undefined;
  /** what the page was given; none for folders and files already in the library */
  file: File | null;
  /** to show a picture or a video by; let go with the file (`letGo`) */
  url: string | null;
}

/* by its ending, for the files the system gives no type (a HEIC photo, an MKV) */
const ENDINGS: Readonly<Record<string, HeldKind>> = {
  jpg: 'image', jpeg: 'image', png: 'image', webp: 'image', gif: 'image', avif: 'image', heic: 'image', heif: 'image', svg: 'image',
  mp4: 'video', mov: 'video', m4v: 'video', webm: 'video', mkv: 'video',
  mp3: 'audio', m4a: 'audio', wav: 'audio', aac: 'audio', flac: 'audio', ogg: 'audio', aiff: 'audio', aif: 'audio',
};

/** What a file is: its ending says it, else the type the system gave. */
export function heldKind(name: string, type = ''): HeldKind {
  const known = ENDINGS[/\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? ''];
  if (known) return known;
  const kind = type.split('/')[0];
  return kind === 'image' || kind === 'video' || kind === 'audio' ? kind : 'file';
}

/** How one picked with + comes into a project: a picture as a file of the project's own, for it is shown to the agent and
 * drawn in the film; a video, a sound, a document or a folder by its address, left where it is. */
export const addModeOf = (kind: HeldKind): AddMode => (kind === 'image' ? 'copy' : 'link');

/* pictures no page draws, by their ending: Studio draws them for it (components/chat-home HeldFiles `drawnBy`) */
const UNDRAWN = /\.(?:hei[cf]|tiff?|dng)$/i;
/** Whether a page draws a picture of this name itself. */
export const drawsHere = (name: string): boolean => !UNDRAWN.test(name);

const PICTURE = 'image/*,.heic,.heif';
const SOUND = 'audio/*,.mp3,.m4a,.wav,.aac,.flac,.ogg,.aiff,.aif';
const VIDEO = 'video/*,.mkv';

/** What each thing a card asks for takes: the kinds of file, one or more of them, and what the system's file dialog offers. */
export const TAKES: Readonly<Record<FileBlank, { kinds: readonly HeldKind[]; many: boolean; accept: string }>> = {
  photo: { kinds: ['image'], many: false, accept: PICTURE },
  pictures: { kinds: ['image', 'video'], many: true, accept: `${PICTURE},${VIDEO}` },
  footage: { kinds: ['video'], many: true, accept: VIDEO },
  video: { kinds: ['video'], many: false, accept: VIDEO },
  song: { kinds: ['audio'], many: false, accept: SOUND },
  sound: { kinds: ['audio', 'video'], many: false, accept: `${SOUND},${VIDEO}` },
  file: { kinds: ['file'], many: true, accept: '.ppt,.pptx,.key,.pdf,.doc,.docx,.pages,.xls,.xlsx,.numbers,.csv,.tsv,.txt,.md' },
};

/**
 * What is held, by what one would make of it: pictures (one photo alone, videos alone, else all of them together; a
 * folder is taken to be of pictures) before a sound, a sound before something to read.
 */
export type HeldAs = 'nothing' | 'photo' | 'pictures' | 'footage' | 'sound' | 'file';
export function heldAs(files: readonly Pick<HeldFile, 'kind' | 'folder'>[]): HeldAs {
  const seen = files.filter((f) => f.folder || f.kind === 'image' || f.kind === 'video');
  if (seen.length) {
    if (seen.some((f) => f.kind !== 'video')) return seen.length === 1 && !seen[0]!.folder ? 'photo' : 'pictures';
    return 'footage';
  }
  return !files.length ? 'nothing' : files.some((f) => f.kind === 'audio') ? 'sound' : 'file';
}

/** The files of `next` not held already, each once: the same file picked again is the one held. */
export function keepNew<T extends { key: string }>(held: readonly T[], next: readonly T[]): T[] {
  const seen = new Set(held.map((f) => f.key));
  return next.filter((f) => !seen.has(f.key) && seen.add(f.key));
}

/** What a card was given, each file under what it was asked for as. */
export type Given = Readonly<Partial<Record<FileBlank, readonly HeldFile[]>>>;

const goesIn = (blank: FileBlank, { kind, folder }: HeldFile) => (folder ? blank === 'pictures' || blank === 'footage' : TAKES[blank].kinds.includes(kind));
/** `next` put with what was `given`, each where a card that `asks` has its kind go; one it does not ask for is left out. */
export const placed = (asks: readonly Blank[], given: Given, next: readonly HeldFile[]): Given => next.reduce<Given>((now, file) => {
  const blank = asks.find((ask): ask is FileBlank => ask in TAKES && goesIn(ask as FileBlank, file));
  if (!blank) return now;
  const had = now[blank] ?? [];
  return { ...now, [blank]: TAKES[blank].many ? [...had, ...keepNew(had, [file])] : [file] };
}, given);

let pasted = 0;
/** Files as the page holds them; `pathOf`: where a file is, as the app knows it. */
export function hold(files: Iterable<File>, pathOf: (file: File) => string): HeldFile[] {
  return [...files].map((file) => {
    const kind = heldKind(file.name, file.type);
    const path = pathOf(file);
    return {
      key: path || `pasted-${++pasted}`, name: file.name, kind, path, file,
      url: kind === 'image' || kind === 'video' ? URL.createObjectURL(file) : null,
    };
  });
}

export interface DroppedFolder { file: File; entry: FileSystemDirectoryEntry }
/** What was dropped, read while its event is on: the files, and each folder as the one thing it is (`file`: where it is). */
export function dropped({ items }: DataTransfer): { files: File[]; folders: DroppedFolder[] } {
  const files: File[] = [];
  const folders: DroppedFolder[] = [];
  for (const item of items) {
    const file = item.kind === 'file' ? item.getAsFile() : null;
    if (!file) continue;
    const entry = item.webkitGetAsEntry();
    if (entry?.isDirectory) folders.push({ file, entry: entry as FileSystemDirectoryEntry });
    else files.push(file);
  }
  return { files, folders };
}

/* as many files as a film begins with (studio/server/begin.mjs MOST_FILES) */
const MOST_OF_FOLDER = 60;
/** The files directly in a folder dropped, by name, as many as a film begins with. */
export async function filesIn({ entry }: DroppedFolder): Promise<File[]> {
  const reader = entry.createReader();
  const found: FileSystemEntry[] = [];
  /* it gives some at a time, then none */
  for (;;) {
    const some = await new Promise<FileSystemEntry[]>((done, fail) => reader.readEntries(done, fail));
    if (!some.length) break;
    found.push(...some);
  }
  const files = found.filter((one): one is FileSystemFileEntry => one.isFile && !one.name.startsWith('.'))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })).slice(0, MOST_OF_FOLDER);
  return Promise.all(files.map((one) => new Promise<File>((done, fail) => one.file(done, fail))));
}

/** A folder of this computer, by its path. */
export const holdFolder = (path: string): HeldFile => ({ key: path, name: path.split(/[\\/]/).filter(Boolean).at(-1) ?? path, kind: 'file', path, folder: true, file: null, url: null });

/** What was made to show those a page cannot draw (components/chat-home HeldFiles `drawnBy`), by the address each is held
 * by: let go with it. */
export const madeFor = new Map<string, Promise<string | null>>();

export function letGo(files: readonly HeldFile[]): void {
  for (const { url } of files) {
    if (!url?.startsWith('blob:')) continue;
    URL.revokeObjectURL(url);
    const made = madeFor.get(url);
    madeFor.delete(url);
    void made?.then((picture) => { if (picture) URL.revokeObjectURL(picture); });
  }
}
