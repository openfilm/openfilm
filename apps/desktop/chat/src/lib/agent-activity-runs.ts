import type { AgentActAsset } from '@openfilm/shared';
import type { BrowserFailure } from './browser-step';

/**
 * How a turn's activity is laid out in rows.
 *
 * One rule: while a turn runs, a row already on screen may change in place but never disappear. If a running
 * action had its own row and merged into the group above when done, every finish would collapse a row and shift
 * everything below; with many actions in parallel the list jumps up and down.
 *
 * So:
 *   · actions appear in the list from the moment they start, in the same row and group when they finish;
 *   · adjacent actions between two messages fold into one row, including pending actions, so completing an
 *     action never moves it out of the status line or merges away a row;
 *   · the agent's messages, plans and notices each get a row.
 *
 * Some are only status words, not work (thinking, working, planning, reconnecting): shown in the status row
 * while current, gone when done. They are not folded with the tools nor kept as rows: "thought for 6s" between
 * "read 3 files · ran 2 commands" would read like a tool.
 */

export interface ActivityRunItem {
  kind: 'text' | 'input' | 'act' | 'notice' | 'thought' | 'plan';
  /** A message sent during this turn. Once delivered, it has no outstanding input state. */
  inputState?: 'steer' | 'followUp' | 'unsent' | 'unknown';
  phase?: 'commentary' | 'final_answer';
  outcome?: 'completed' | 'failed' | 'interrupted';
  browserFailure?: BrowserFailure;
  /** Fraction supplied by the tool, absent for indeterminate work. */
  progress?: number;
  pending?: boolean;
  /** The i18n key. Status rows are recognized by it and dropped when done. */
  label?: string;
  text?: string;
  /** What this step made (audio, an image, a film check frame). */
  asset?: unknown;
}

export interface ActivityRun<T extends ActivityRunItem> {
  items: T[];
}

/** Status rows with no past tense: shown in the status row while current, gone when done, never in the summary. */
export const EPHEMERAL_ACT_LABELS = new Set([
  'act.working',
  'act.stillWorking',
  'act.thinking',
  'act.planning',
  'act.connecting',
]);

function isEphemeral(item: ActivityRunItem): boolean {
  return item.kind === 'act' && !unfinished(item) && !!item.label && EPHEMERAL_ACT_LABELS.has(item.label);
}

/** What a browser step failed on that the person can put right; the rest (a button covered, a page changed) is the agent's own to try again. */
const FOR_THE_PERSON = new Set<BrowserFailure['reason']>(['off', 'noSession', 'closed', 'unreachable', 'crashed', 'held']);

/**
 * A step kept in sight, apart from the work: one cut off, or a browser step only the person can put right.
 *
 * A step that failed is not: an agent tries things, some fail, and it goes another way. It folds with the rest,
 * under a name that does not say it was done (`stepLabel`). A turn that fails says so itself.
 */
export function unfinished(item: ActivityRunItem): boolean {
  return item.outcome === 'interrupted' || (item.outcome === 'failed' && !!item.browserFailure && FOR_THE_PERSON.has(item.browserFailure.reason));
}

/** The i18n key a step goes by: its own, or what kind of step it was when it was not done. A command that failed was run all the same. */
export function stepLabel(item: ActivityRunItem): string {
  const label = item.label ?? '';
  if (!item.outcome || item.outcome === 'completed' || (item.outcome === 'failed' && label === 'act.command.run')) return label;
  return label === 'act.external' ? 'activityStep.external'
    : label === 'act.command.run' ? 'activityStep.command'
      : label.startsWith('act.files.') ? 'activityStep.files' : 'activityStep.tool';
}

/** A question to the person gets its own row, not folded into a summary: the question and answer must show at a glance. */
const STANDALONE_ACT_LABELS = new Set(['act.chat.ask']);

/**
 * Work (tool calls). It folds into one summary row, including steps that made something (voice, sound,
 * music, an image, a frame), so a turn with many of them doesn't push the answer away. Expanded, each result still
 * hangs under the row that made it.
 */
function isWork(item: ActivityRunItem): boolean {
  return item.kind === 'act' && !isEphemeral(item) && !unfinished(item)
    && !(item.label != null && STANDALONE_ACT_LABELS.has(item.label));
}

/* up to 0.6.0 the app's own agent wrote this into the conversation every two minutes: conversations kept from then have
   rows of it, between the steps they part */
const OLD_HEARTBEAT = 'Still working on this turn.';

export function buildRuns<T extends ActivityRunItem>(items: T[]): ActivityRun<T>[] {
  const runs: ActivityRun<T>[] = [];
  /* Whether the last run is work. Only the last run matters, so one flag is enough; this runs every frame
     while live and must not rescan the run on every merge. */
  let lastIsWork = false;
  for (const item of items) {
    /* Status words (thinking, working…) stay in the status line, not the tool list. */
    if (item.kind === 'thought' || isEphemeral(item) || (item.kind === 'notice' && item.text === OLD_HEARTBEAT)) continue;
    const last = runs[runs.length - 1];
    const work = isWork(item);
    if (last && lastIsWork && work) {
      last.items.push(item);
      continue;
    }
    runs.push({ items: [item] });
    lastIsWork = work;
  }
  return runs;
}

/** Work still running now (for the status row). */
export function pendingWork<T extends ActivityRunItem>(items: readonly T[]): T[] {
  return items.filter((item) => (item.kind === 'act' || item.kind === 'thought') && item.pending && !isEphemeral(item));
}

/** Quiet this long, "Working" reads "Still working". */
export const QUIET_MS = 30_000;
/** Quiet this long, the app's own agent says it waits for the model: some think for minutes before they answer. */
export const MODEL_WAIT_MS = 120_000;

/** What the status row says when nothing is reported, after `idleMs` of quiet; `ownAgent` for the app's own agent. */
export function idleStatus(idleMs: number, ownAgent: boolean): 'act.working' | 'act.stillWorking' | 'act.waitingForModel' {
  if (ownAgent && idleMs >= MODEL_WAIT_MS) return 'act.waitingForModel';
  return idleMs >= QUIET_MS ? 'act.stillWorking' : 'act.working';
}


/**
 * The folded row's summary: which kinds of things were done and how often, in order of first appearance, the same
 * order as the expanded list. Counts are ×N, avoiding plurals in five languages. The renderer decides how many
 * parts to show.
 */
export function actGroupParts<T extends ActivityRunItem>(items: readonly T[]): Array<{ label: string; count: number }> {
  const parts: Array<{ label: string; count: number }> = [];
  const at = new Map<string, number>();
  items.forEach((item) => {
    const label = item.kind === 'thought' ? 'turnFrame.thoughtShort' : stepLabel(item);
    const found = at.get(label);
    if (found === undefined) { at.set(label, parts.length); parts.push({ label, count: 1 }); }
    else parts[found]!.count += 1;
  });
  return parts.map(({ label, count }) => ({ label, count }));
}

/**
 * After a turn ends, which part is the process and which the answer.
 *
 * The answer is the messages after the last piece of work (action, thought or plan). Everything before folds into
 * one row, "Worked 3m 40s · 14 steps", expanded on click. This applies only to turns not watched live (after a
 * reload, older turns); a turn watched to its end stays as it is until the next message is sent (see
 * ProjectConversation).
 *
 * Returns the index where the answer starts. -1: the turn did no work (a question and a reply, at most some
 * thinking), so there is nothing to fold; a "Worked 5s" row with nothing inside would be empty.
 * items.length: work ran to the end with no message (stopped or cut off); the process folds and the answer is empty.
 */
export function answerStart<T extends ActivityRunItem>(items: readonly T[]): number {
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i]!;
    /* Status words and thoughts are not work: one popping up just before the end must not empty the answer. */
    if (isEphemeral(item) || item.kind === 'thought') continue;
    if (item.kind === 'act' || item.kind === 'plan' || (item.kind === 'input' && !item.inputState)
      || (item.kind === 'text' && item.phase === 'commentary')) return i + 1;
  }
  return -1;
}

/** The "N steps" of the folded row: visible actions (status rows with no past tense don't count). */
export function countedSteps<T extends ActivityRunItem>(items: readonly T[]): number {
  let n = 0;
  for (const item of items) {
    if (item.kind === 'act' && !isEphemeral(item) && !unfinished(item)) n += 1;
  }
  return n;
}

/** Film inspection documents a check; it is not produced or found media. */
export function isInspectionActivity(item: { label?: string; asset?: AgentActAsset }): boolean {
  return item.label === 'act.film.check' || item.label === 'act.film.look';
}

/** Only deliverable media stays visible outside collapsed tool/work records. */
export function activityDeliverables(items: readonly { label?: string; query?: string; asset?: AgentActAsset }[]): Array<{ asset: AgentActAsset; label?: string }> {
  return items.flatMap((item) => item.asset && !isInspectionActivity(item)
    ? [{ asset: item.asset, ...(item.query ? { label: item.query } : {}) }] : []);
}
