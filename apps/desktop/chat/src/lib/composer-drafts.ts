import { promptReferenceSchema, splitPromptReferenceText } from '../../../../../packages/shared/src/prompt-reference.ts';
import type { Reference } from '../app-bridge';
import type { PromptReference } from '../components/prompt-editor';
import { refFromPill } from '../studio-refs.ts';
import { attachmentPill, attachmentsInText, isAttachmentPill, projectFilePath, sentPill } from './attachment-pills.ts';
import { readDraftQuotes, type ChatQuoteDraftItem } from './chat-quotes.ts';
import type { DesktopAttachment } from './desktop-attachments';

export interface ComposerDraft {
  text: string;
  quotes: ChatQuoteDraftItem[];
  references: PromptReference[];
  studio: Map<string, Reference>;
  files: PromptReference[];
  skills: PromptReference[];
}

export interface DraftBook {
  last: string | null;
  rows: Map<string, ComposerDraft>;
  attachments: DesktopAttachment[];
  failed?: boolean;
}

/* a picture carried in a pill itself (a place pointed at in the film, as the window was then) */
const PICTURE = /^data:image\/(?:jpeg|png|webp);base64,[\w+/=]+$/;
/** What a draft's pictures may take, characters: a project's drafts are kept in 4 MB (src/chat-drafts.mjs). A pill past it is kept without its picture. */
const PICTURES_MAX = 1_500_000;

// Only pills still in the sentence are part of the draft. The editor retains others for Undo.
// A File and its blob URL belong to this process. Save the path and small thumbnail instead.
export function storeDraft(draft: ComposerDraft, files: readonly DesktopAttachment[]) {
  let room = PICTURES_MAX;
  const references = draft.references.map(sentPill).map(pill => {
    if (!pill.image?.src.startsWith('data:') || (room -= pill.image.src.length) >= 0) return pill;
    const { image: _image, ...bare } = pill;
    return bare;
  });
  const attachments = attachmentsInText(files, references).map(({ id, name, kind, mediaType, size, folder, path, thumb }) =>
    ({ id, name, kind, mediaType, size, folder, path, thumb }));
  return { text: draft.text, quotes: draft.quotes, references, attachments };
}

function readAttachment(pill: PromptReference, file?: Partial<DesktopAttachment>): DesktopAttachment {
  const failed: DesktopAttachment = { id: pill.id, name: pill.label, kind: 'document', mediaType: '', size: 0, state: 'failed' };
  if (!file || file.name !== pill.label || typeof file.path !== 'string' || !file.path
    || typeof file.size !== 'number' || file.size < 0 || !Number.isFinite(file.size)
    || (file.kind !== 'document' && file.kind !== 'image')) return failed;
  const folder = file.folder === true;
  if (projectFilePath(file.path)
    ? folder || !/^\.openfilm\/attachments\/[^/\\]+$/.test(file.path)
    : file.path.split(/[\\/]/).filter(Boolean).at(-1) !== file.name) return failed;
  const thumb = typeof file.thumb === 'string' && PICTURE.test(file.thumb) ? file.thumb : undefined;
  return { ...failed, kind: file.kind, size: file.size, folder, path: file.path, thumb,
    mediaType: typeof file.mediaType === 'string' ? file.mediaType : '', state: 'pending' };
}

export function readDrafts(saved: { last: string | null; drafts: Array<{ id: string; data: unknown }>; failed?: boolean }): DraftBook {
  const rows = new Map<string, ComposerDraft>();
  const attachments: DesktopAttachment[] = [];
  for (const { id, data } of saved.drafts) {
    if (!data || typeof data !== 'object') continue;
    const raw = data as Record<string, unknown>;
    const quotes = readDraftQuotes(raw.quotes);
    if (typeof raw.text !== 'string' || (!raw.text.trim() && !quotes.length)) continue;
    const draft: ComposerDraft = { text: raw.text, quotes, references: [], studio: new Map(), files: [], skills: [] };
    const ids = new Set(splitPromptReferenceText(draft.text).flatMap(part => part.kind === 'reference' ? [part.id] : []));
    const files = new Map<string, Partial<DesktopAttachment>>();
    if (Array.isArray(raw.attachments)) for (const file of raw.attachments) {
      if (typeof file?.id === 'string') files.set(file.id, file);
    }
    for (const entry of Array.isArray(raw.references) ? raw.references : []) {
      /* a pill's picture is an address, or the picture itself, which is far longer than an address may be */
      const picture = typeof entry?.image?.src === 'string' && PICTURE.test(entry.image.src) ? entry.image : undefined;
      const parsed = promptReferenceSchema.safeParse(picture ? { ...entry, image: undefined } : entry);
      if (!parsed.success || !ids.delete(parsed.data.id)) continue;
      const pill = { ...parsed.data, ...(picture ? { image: { src: picture.src } } : {}) } as PromptReference;
      if (isAttachmentPill(pill.id)) {
        const file = readAttachment(pill, files.get(pill.id));
        attachments.push(file);
        draft.references.push(attachmentPill(file));
        continue;
      }
      if (pill.kind === 'thing') {
        const target = refFromPill(pill);
        if (!target) continue;
        draft.studio.set(pill.id, target);
      } else if (pill.kind === 'skill') draft.skills.push(pill);
      else if (pill.kind === 'file') draft.files.push(pill);
      else continue;
      draft.references.push(pill);
    }
    rows.set(id, draft);
  }
  return { rows, attachments, last: saved.last && rows.has(saved.last) ? saved.last : null, failed: saved.failed };
}
