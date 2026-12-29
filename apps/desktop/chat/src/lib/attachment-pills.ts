/**
 * Files brought into a message (pasted, picked with +, let go beside its words) stand over the words in the composer,
 * and in the message itself they are pills after its last word (`withHeld`), which is how a draft keeps them and how
 * they are sent. One let go on the words is a pill there, like a file picked with `@`. Each one's record
 * (desktop-attachments) is kept under its pill's id, so the message decides which files go and in what order: a pill
 * taken out leaves its file behind, and undo brings both back.
 *
 * No React here, so the tests can import it.
 */
import type { PromptDisplay, PromptReference, Turn, TurnAttachment } from '@openfilm/shared';
import { promptReferenceToken, splitPromptReferenceText } from '../../../../../packages/shared/src/prompt-reference.ts';

/** What a pill needs of a file brought in (DesktopAttachment has all of it). */
export interface AttachmentRecord {
  id: string;
  name: string;
  kind: 'image' | 'document';
  size: number;
  state?: 'pending' | 'ready' | 'failed';
  folder?: boolean;
  path?: string;
  /** an image itself, while it is in the composer (a blob: address) */
  previewUrl?: string;
  /** a video's frame, or an image's small copy */
  thumb?: string;
}

/* The id prefix of a file brought in: the rest is only a key, since a pasted file has no path until it is kept. */
const ATTACHMENT_PILL_PREFIX = 'attachment:';

export function newAttachmentPillId(): string {
  return `${ATTACHMENT_PILL_PREFIX}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function isAttachmentPill(id: string): boolean {
  return id.startsWith(ATTACHMENT_PILL_PREFIX);
}

const SIZE_UNITS = ['B', 'KB', 'MB', 'GB'];
export function formatFileSize(bytes: number): string {
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < SIZE_UNITS.length - 1) { value /= 1024; unit += 1; }
  return `${unit ? value.toFixed(value < 10 ? 1 : 0) : value} ${SIZE_UNITS[unit]}`;
}

/** The same folder mark as project references. Only the path sent to the agent needs a trailing slash. */
export function attachmentPill(file: AttachmentRecord): PromptReference & { kind: 'file' } {
  if (file.folder) return { id: file.id, kind: 'file', label: file.name, icon: 'folder' };
  const picture = file.kind === 'image' ? file.previewUrl ?? file.thumb : file.thumb;
  return {
    id: file.id,
    kind: 'file',
    label: file.name,
    ...(file.state && file.state !== 'ready' ? {} : { detail: formatFileSize(file.size) }),
    ...(picture ? { image: { src: picture } } : {}),
  };
}

/** The message: what is written, and after it the files that stand over the words. */
export function withHeld(written: string, held: readonly string[]): string {
  return held.length ? [written.trimEnd(), ...held.map(promptReferenceToken)].filter(Boolean).join(' ') : written;
}

/** The other way: the files after the last word, of those `known` here, stand over the words again. */
export function liftHeld(text: string, known: (id: string) => boolean): { written: string; held: string[] } {
  const parts = splitPromptReferenceText(text), held: string[] = [];
  let end = parts.length;
  while (end > 0) {
    const part = parts[end - 1]!;
    if (part.kind === 'text' ? part.value.trim() : !isAttachmentPill(part.id) || !known(part.id)) break;
    if (part.kind === 'reference') held.unshift(part.id);
    end -= 1;
  }
  if (!held.length) return { written: text, held };
  return { written: parts.slice(0, end).map((part) => (part.kind === 'text' ? part.value : promptReferenceToken(part.id))).join('').trimEnd(), held };
}

/** The files whose pills are in the text, in the order of its pills (the editor's references: in order, each once). */
export function attachmentsInText<T extends AttachmentRecord>(files: readonly T[], pills: readonly { id: string }[]): T[] {
  const byId = new Map(files.map((file) => [file.id, file]));
  return pills.flatMap((pill) => byId.get(pill.id) ?? []);
}

/**
 * What the agent reads in place of the pill: where the file is (its own path on the disk, or where a pasted one was
 * kept in the project). A folder's path ends in "/". A path with a space is set in backticks, so where it ends is
 * plain in the sentence. Null until it has a path.
 */
export function attachmentWords(file: Pick<AttachmentRecord, 'path' | 'folder'>): string | null {
  if (!file.path) return null;
  const path = file.folder ? `${file.path.replace(/[\\/]+$/, '')}/` : file.path;
  if (!/[\s`]/.test(path)) return path;
  const ticks = [...path.matchAll(/`+/g)].reduce((longest, match) => Math.max(longest, match[0].length), 0);
  const fence = '`'.repeat(ticks + 1);
  // Code spans keep backslashes literal. A longer fence and padding keep any backticks in the path literal too.
  const content = ticks || (path.startsWith(' ') && path.endsWith(' ')) ? ` ${path} ` : path;
  return `${fence}${content}${fence}`;
}

/**
 * The path if it is inside the project (relative to it), null if it is somewhere else on the disk (absolute, on a Mac
 * or on Windows): only the project's own files are in Studio to point at.
 */
export function projectFilePath(path: string | null): string | null {
  if (!path || /^(?:[\\/]|[A-Za-z]:[\\/])/.test(path)) return null;
  return path;
}

/**
 * The pill as the sent message keeps it: without its picture, whose address lasts only while it is in the composer
 * (the message keeps the thumbnails with its attachments, `displayWithAttachments`). Other pills are kept as they are.
 */
export function sentPill<R extends PromptReference>(reference: R): R {
  if (!isAttachmentPill(reference.id) || !reference.image) return reference;
  const { image: _image, ...rest } = reference;
  return rest as R;
}

const pathName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

/** Only folders keep their local path in TurnAttachment. Older versions appended "/" to their names. */
export function storedFolderPath(file: TurnAttachment): string | null {
  if (file.kind !== 'document' || file.thumb || file.sha256 || typeof file.path !== 'string' || !file.path || projectFilePath(file.path)) return null;
  const name = pathName(file.path);
  return file.name === name || file.name === `${name}/` ? file.path : null;
}

/** Attachment targets are reconstructed from the matching record, never from persisted pill metadata. */
export function withoutAttachmentTargets(display: PromptDisplay): PromptDisplay {
  if (!display.references.some(pill => pill.target && isAttachmentPill(pill.id))) return display;
  return { ...display, references: display.references.map(pill => {
    if (!isAttachmentPill(pill.id)) return pill;
    const { target: _target, ...rest } = pill;
    return rest;
  }) };
}

/** Files are kept in first-use order, including when two folders have the same name. */
function pairedPills(display: PromptDisplay, attachments: readonly TurnAttachment[]) {
  const pills = display.references.filter(pill => isAttachmentPill(pill.id));
  const ids = [...new Set(splitPromptReferenceText(display.text).flatMap(s => s.kind === 'reference' && isAttachmentPill(s.id) ? [s.id] : []))];
  if (pills.length !== attachments.length || ids.length !== pills.length) return null;
  if (!pills.every((pill, i) => {
    if (pill.kind !== 'file' || pill.id !== ids[i]) return false;
    const file = attachments[i]!;
    const path = storedFolderPath(file);
    if (!path) return !file.path && pill.label === file.name && pill.icon !== 'folder';
    const name = pathName(path);
    return pill.label === name || pill.label === `${name}/`;
  })) return null;
  return pills;
}

/** Undo can recheck the original folders, but cannot recreate the files that were sent with the message. */
export function foldersToRestore(display: PromptDisplay, attachments: readonly TurnAttachment[]) {
  return (pairedPills(display, attachments) ?? []).flatMap((pill, i) => {
    const path = storedFolderPath(attachments[i]!);
    return path ? [{ id: pill.id, path }] : [];
  });
}

/** Restore thumbnails and folder paths. Unpaired attachments keep their separate row in older conversations. */
export function displayWithAttachments(
  display: PromptDisplay | null | undefined,
  attachments: readonly TurnAttachment[],
): PromptDisplay | null {
  if (!display || !attachments.length || !pairedPills(display, attachments)) return null;
  let index = 0;
  const references = withoutAttachmentTargets(display).references.map((pill) => {
    if (!isAttachmentPill(pill.id)) return pill;
    const file = attachments[index++]!;
    const path = storedFolderPath(file);
    if (path) return { id: pill.id, kind: 'file', label: pathName(path), icon: 'folder', target: { folderPath: path } };
    return file.thumb && !pill.image ? { ...pill, image: { src: file.thumb } } : pill;
  });
  return { ...display, references };
}

/** Check a stopped message against the visible turn before looking up any external paths. */
export async function canResumeAttachments(
  turn: Pick<Turn, 'id' | 'sessionId' | 'prompt' | 'promptDisplay' | 'attachments'>,
  message: { id: string; sessionId: string; instruction: string; files: readonly AttachmentRecord[] },
  describePaths: (paths: string[]) => Promise<Array<{ path: string; folder: boolean; size?: number } | { path: string; error: string }>>,
): Promise<boolean> {
  try {
    const { files } = message;
    const { promptDisplay: display, attachments } = turn;
    if (turn.id !== message.id || turn.sessionId !== message.sessionId || turn.prompt !== message.instruction) return false;
    if (!Array.isArray(files) || files.length !== (attachments?.length ?? 0)) return false;
    const pills = display ? pairedPills(display, attachments ?? []) : [];
    if (!pills || pills.some((pill, i) => pill.id !== files[i]!.id)) return false;
    // When the display was too long to keep, the bubble shows the expanded prompt and attachment row.
    const local: AttachmentRecord[] = [];
    let cursor = 0;
    for (const [i, file] of files.entries()) {
      const saved = attachments![i]!;
      if (!isAttachmentPill(file.id) || file.state !== 'ready' || !file.path || file.kind !== saved.kind || file.thumb !== saved.thumb) return false;
      const words = attachmentWords(file)!;
      const at = turn.prompt.indexOf(words, cursor);
      if (at < 0) return false;
      cursor = at + words.length;
      if (file.folder) {
        if (storedFolderPath(saved) !== file.path || file.name !== pathName(file.path)) return false;
      } else if (saved.path || file.name !== saved.name) return false;
      if (projectFilePath(file.path)) {
        if (!/^\.openfilm\/attachments\/[^/\\]+$/.test(file.path) || file.folder) return false;
      } else {
        if (file.name !== pathName(file.path)) return false;
        local.push(file);
      }
    }
    if (!local.length) return true;
    const found = await describePaths(local.map(f => f.path!));
    return found.length === local.length && found.every((info, i) => {
      const file = local[i]!;
      return !('error' in info) && info.path === file.path && info.folder === Boolean(file.folder) && (info.folder || info.size === file.size);
    });
  } catch { return false; }
}
