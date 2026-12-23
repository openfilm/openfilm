import type { Turn, LibraryVideo, PromptDisplay, TurnAttachment } from '@openfilm/shared';
import { readFileChanges, type FileChange, type TurnFileChanges } from './file-changes.ts';
import { readBalance, type Balance, type TurnBalance } from './balance.ts';
import { readChatQuotes, type ChatQuoteItem, type TurnChatQuotes } from './chat-quotes.ts';

/**
 * A project's conversation: each of its turns, in time order.
 *
 * Not every turn makes a film: a turn can be only talk, or stop before a film. So the list is every turn of the
 * conversation; a film only decides whether a row has a poster and counts as a version, not whether it exists.
 */
export interface ProjectVersionEntry {
  assetId: string;
  /** Turns that made a film get a version (v1..vN); a turn that only talked has none. */
  label: string;
  title: string;
  /** What the person sent in this turn; the content of its bubble. */
  prompt: string;
  /**
   * The message as written in the composer (with pill markers). When present it is rendered, pills as pills.
   *
   * Empty in two cases, both falling back to `prompt`: the message referenced no pill (the two are identical),
   * or it was sent before this field existed.
   */
  promptDisplay?: PromptDisplay;
  /** What came with the message (names and thumbnails); empty when nothing did. */
  attachments: TurnAttachment[];
  /** The poster of the film this turn made; empty when it made none (talk, running, failed). */
  posterUrl?: string;
  status: 'ready' | 'active' | 'failed';
  current: boolean;
  /** Which agent answered (codex, claude…). */
  agent?: string;
  /** The model name shown, e.g. "gpt-5.5 · Medium". */
  model?: string;
  /** How long the turn ran. Only for settled turns whose times make sense. */
  durationMs?: number;
  /** How the turn stopped when it didn't finish normally. Empty when it did. */
  outcome?: 'stopped' | 'failed' | 'balance';
  /** outcome 'balance': which service had no balance left, and its page */
  balance?: Balance;
  /** outcome 'failed': why, as the turn kept it */
  error?: string;
  /** When the message was sent (ISO). Hovering under the bubble says "N minutes ago". */
  createdAt?: string;
  /** When the turn settled (ISO), only for settled turns. Hovering under the reply says "N minutes ago". */
  settledAt?: string;
  /** What the turn changed in the project's files (lib/file-changes); none when nothing did. */
  fileChanges?: FileChange[];
  /** Studio keeps the files as the turn found them in the project's history, so the turn can be undone. */
  undoable?: boolean;
  /** What the turn changed in the files was undone, the turn kept in the conversation (an earlier turn's). */
  changesUndone?: boolean;
  /** 'background': the agent started it by itself, a background task of its own having come back (no message) */
  origin?: 'background';
  /** Assistant reply quotes and comments attached to this user message (lib/chat-quotes). */
  chatQuotes?: ChatQuoteItem[];
}

/** Longest believable turn: anything longer most likely means a later write touched updatedAt. */
const DURATION_MAX_MS = 3 * 60 * 60 * 1000;

function frameOf(asset: Turn): Pick<ProjectVersionEntry, 'agent' | 'model' | 'durationMs' | 'outcome' | 'balance' | 'error' | 'createdAt' | 'settledAt'> {
  const settled = asset.status === 'ready' || asset.status === 'error' || asset.status === 'cancelled';
  const ms = Date.parse(asset.updatedAt) - Date.parse(asset.createdAt);
  const model = asset.localAgent?.model ?? null;
  /* no balance left: said by the service's name, the same for every one */
  const balance = asset.status === 'error' ? readBalance((asset as Turn & TurnBalance).balance) : null;
  const outcome = asset.status === 'cancelled' ? 'stopped' as const
    : balance ? 'balance' as const : asset.status === 'error' ? 'failed' as const : null;
  /* a turn saved before turns named their agent: which one is not known */
  const agent = asset.localAgent?.id ?? null;
  return {
    ...(agent ? { agent } : {}),
    ...(model ? { model } : {}),
    ...(settled && Number.isFinite(ms) && ms > 0 && ms < DURATION_MAX_MS ? { durationMs: ms } : {}),
    ...(outcome ? { outcome } : {}),
    ...(balance ? { balance } : {}),
    ...(outcome === 'failed' && asset.error ? { error: asset.error } : {}),
    ...(asset.createdAt ? { createdAt: asset.createdAt } : {}),
    ...(settled && asset.updatedAt ? { settledAt: asset.updatedAt } : {}),
  };
}

function statusOf(asset: Turn, hasFilm: boolean): ProjectVersionEntry['status'] {
  if (asset.status === 'generating' || asset.status === 'failing' || asset.status === 'canceling') {
    return 'active';
  }
  /* Ready without a film means the turn only talked; it didn't fail. Marked failed, a simple question like
     "how long is this film" would get a red label. */
  if (asset.status === 'ready') return 'ready';
  return hasFilm ? 'ready' : 'failed';
}

/** A saved message can predate the current pill format. Without its references, show the expanded prompt
 * and the attachment row, just as for a message that had no display copy. */
function readableDisplay(display: Turn['promptDisplay']): display is PromptDisplay {
  return typeof display?.text === 'string' && Array.isArray(display.references)
    && display.references.every(pill => typeof pill?.id === 'string' && typeof pill.kind === 'string'
      && typeof pill.label === 'string' && (pill.detail == null || typeof pill.detail === 'string'));
}

function readableAttachments(files: Turn['attachments']): TurnAttachment[] {
  if (!Array.isArray(files)) return [];
  const usable = (file: TurnAttachment) => typeof file?.name === 'string' && (file.kind === 'document' || file.kind === 'image')
    && (file.thumb == null || typeof file.thumb === 'string');
  return files.every(usable) ? files : files.filter(usable);
}

export function deriveProjectTurns(
  turns: Turn[],
  videos: LibraryVideo[],
  selectedId: string | null,
): ProjectVersionEntry[] {
  /* The order is set here: callers pass lists from mergeAssetLists, newest first, which would render the
     conversation backwards. */
  const ordered = [...turns].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  let filmCount = 0;
  return ordered.map((asset) => {
    const film = videos.find((item) => item.turnId === asset.id);
    if (film) filmCount += 1;
    const fileChanges = readFileChanges((asset as Turn & TurnFileChanges).fileChanges);
    const chatQuotes = readChatQuotes((asset as Turn & TurnChatQuotes).chatQuotes);
    return {
      assetId: asset.id,
      label: film ? `v${filmCount}` : '',
      title: asset.prompt,
      prompt: asset.prompt,
      ...(readableDisplay(asset.promptDisplay) ? { promptDisplay: asset.promptDisplay } : {}),
      attachments: readableAttachments(asset.attachments),
      ...(film?.result.posterUrl ? { posterUrl: film.result.posterUrl } : {}),
      status: statusOf(asset, Boolean(film)),
      current: asset.id === selectedId,
      ...frameOf(asset),
      ...(fileChanges ? { fileChanges } : {}),
      ...(chatQuotes ? { chatQuotes } : {}),
      ...((asset as Turn & { undoable?: unknown }).undoable === true ? { undoable: true } : {}),
      ...((asset as Turn & { changesUndone?: unknown }).changesUndone === true ? { changesUndone: true } : {}),
      ...((asset as Turn & { origin?: unknown }).origin === 'background' ? { origin: 'background' as const } : {}),
    };
  });
}
