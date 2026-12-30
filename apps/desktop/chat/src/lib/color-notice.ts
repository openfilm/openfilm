import { gradeZh } from '../i18n/color-notice.zh-CN.ts';
/**
 * Studio's notice that the person deleted an AI colour filter: whether the chat should have its agent reply at once,
 * and the words of that reply. Pure TypeScript (no React, no DOM), kept here so the test can run it directly.
 */

/** Only a conversation the person was active in within this long may be answered by itself. */
export const COLOR_NOTICE_IDLE_MS = 15 * 60 * 1000;
/** Deletions in quick succession are one notice: waited this long after the last one before the agent is asked. */
export const COLOR_NOTICE_MERGE_MS = 4000;

export interface ColorNoticeInput {
  projectId?: string;
  title: string;
  summary?: string;
}

/**
 * Whether a Studio colour-filter notice should send the agent a reply of its own now: the notice is for the project
 * shown, a conversation is shown, nothing is being answered there, the person was active within 15 minutes (and not
 * in the future), and the chat is online (online unknown counts as online).
 */
export function shouldAutoReplyColorNotice(o: {
  projectIdMatches: boolean;
  hasConversation: boolean;
  hasActiveTurn: boolean;
  idleMs: number;
  online?: boolean;
}): boolean {
  return o.projectIdMatches
    && o.hasConversation
    && !o.hasActiveTurn
    && Number.isFinite(o.idleMs) && o.idleMs >= 0 && o.idleMs <= COLOR_NOTICE_IDLE_MS
    && o.online !== false;
}

const clean = (text: string) => text.replace(/\s+/g, ' ').trim();
const unique = (list: string[]) => [...new Set(list.map(clean).filter(Boolean))];

const DISPLAY_HEAD = gradeZh.heading;
const DISPLAY_TAIL = gradeZh.notified;
const DISPLAY_MAX = 140;
/** The fixed guidance at the end of every instruction, after what was deleted. */
const INSTRUCTION_TAIL = gradeZh.instruction;

/**
 * The two things a notice becomes: the line shown in the conversation (compact, at most 140 characters, names merged
 * and deduplicated, saying the AI was already told), and the instruction given to the agent (the deduplicated
 * summaries joined, or the titles when none, followed by the fixed guard rails).
 */
export function buildColorNoticeMessage(o: { titles: string[]; summaries: string[] }): { displayText: string; instruction: string } {
  const titles = unique(o.titles);
  const summaries = unique(o.summaries);

  const names = titles.join('、');
  const lead = titles.length ? gradeZh.namedLead(DISPLAY_HEAD) : gradeZh.defaultLead(DISPLAY_HEAD);
  const close = titles.length ? `」。${DISPLAY_TAIL}` : `。${DISPLAY_TAIL}`;
  const room = DISPLAY_MAX - lead.length - close.length;
  const shown = names.length <= room ? names : `${names.slice(0, Math.max(0, room - 1))}…`;
  const displayText = room > 0 ? lead + shown + close : `${DISPLAY_HEAD}：${DISPLAY_TAIL}`;

  const detail = summaries.length
    ? summaries.join('\n')
    : titles.length ? gradeZh.deletedTitles(titles.join('、')) : gradeZh.deleted;
  const instruction = gradeZh.notice(detail, INSTRUCTION_TAIL);
  return { displayText, instruction };
}

/**
 * The bubble's promptDisplay for a colour notice. Never pass `buildPromptDisplay(displayText, [])` here: with no pill
 * references that helper returns undefined (it assumes no pills means the display equals the sent text), which would
 * make the bubble show the raw internal instruction with its guard rails and <color_events> tag names instead.
 */
export function colorNoticeDisplay(displayText: string): { text: string; references: never[] } {
  return { text: displayText, references: [] };
}
