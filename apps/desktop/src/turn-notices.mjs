/**
 * The system notifications for the chat's turns, while OpenFilm is not in front (#230): a turn done, one stopped by an
 * error, and an agent waiting for the person's answer (a question, a permission). Clicking one shows its project's tab
 * (main.mjs). Settings › Advanced switches them on (`notify`, chat-ipc.mjs preferences); off by default.
 *
 * Pure: no Electron, so `node --test` runs it.
 */
import { redact } from 'openfilm/problems';
import { TURN_NOTICE_WORDS } from './i18n/turn-notices.mjs';
import { PLAN_NOTICE_WORDS } from './i18n/plan-notices.mjs';

/**
 * How a turn ended, for its notification: 'done', 'failed', or null for one the person stopped (they were there).
 * @param {{ ok: boolean, stopReason?: unknown }} result what the prompt answered (local-agents-ipc.mjs)
 * @returns {'done' | 'failed' | null}
 */
export function turnOutcome(result) {
  if (!result.ok) return 'failed';
  const reason = typeof result.stopReason === 'object' && result.stopReason ? /** @type {any} */ (result.stopReason).stopReason : result.stopReason;
  return reason === 'cancelled' ? null : 'done';
}

/**
 * A notification's title and words, or null for none: OpenFilm in front (the person sees the chat), or notifications
 * switched off. The project is the title. An error is redacted, as a problem report is (a notification shows on the
 * lock screen and stays in Notification Center and Action Center), and cut long: it shows a line or two.
 * @param {'done' | 'failed' | 'asking'} kind
 * @param {{ project: string, agent: string | null, error?: string, language: string, inFront: boolean, on: boolean }} o
 * `agent`: its name; null for the app's own agent (the own key), named "the agent".
 */
export function turnNotice(kind, { project, agent, error = '', language, inFront, on }) {
  if (!on || inFront) return null;
  const words = /** @type {Record<string, Record<string, string>>} */ (TURN_NOTICE_WORDS)[language] ?? TURN_NOTICE_WORDS.en;
  const why = redact(error).replace(/\s+/g, ' ').trim();
  const body = words[kind].replace('{agent}', agent ?? words.agent).replace('{error}', why.length > 140 ? `${why.slice(0, 139)}…` : why);
  return { title: project, body };
}

/**
 * What the plan's run says of itself, for the same notification as the chat's turns get (main.mjs noticePlanState),
 * while the window is not in front and the same `notify` setting is on. The reasons: a task waiting for the person's
 * review, one stuck, the run stopped at one of its limits, a proposal the agent made, or every task done. A pause the
 * person made themselves (⏸), an emergency stop they pressed, and a dry run say nothing: they were there.
 * @param {{ phase: string, run: { id?: string, dryRun?: string[][], stopReason?: string, pendingReview?: string[], asks?: string[], events?: Array<{ kind: string, text?: string, task?: string }> } | null } | null} state
 *   the runner's RunState (plan-runner.mjs)
 * @param {{ project: string, language: string, inFront: boolean, on: boolean }} o
 * @returns {{ title: string, body: string } | null}
 */
export function planNotice(state, { project, language, inFront, on }) {
  if (!on || inFront) return null;
  const run = state?.run;
  if (!run || run.dryRun) return null;
  const events = run.events ?? [];
  const kind = planNoticeKind(state);
  if (!kind) return null;
  const words = /** @type {Record<string, Record<string, string>>} */ (PLAN_NOTICE_WORDS)[language] ?? PLAN_NOTICE_WORDS.en;
  let error = '';
  if (kind === 'review') {
    const task = [...(run.pendingReview ?? []), ...(run.asks ?? [])][0];
    error = task ? `task ${task}` : '';
  } else if (kind === 'stuck') {
    const fail = [...events].reverse().find((e) => e.kind === 'fail');
    error = String(fail?.text ?? '');
  } else if (kind === 'limit') {
    error = String(events[events.length - 1]?.text ?? '');
  }
  const why = redact(error).replace(/\s+/g, ' ').trim();
  const body = words[kind].replace('{error}', why.length > 140 ? `${why.slice(0, 139)}…` : why);
  return { title: project, body };
}

/** What a run's state wants said, without the words: the same decision the notification makes (planNotice). */
export function planNoticeKind(state) {
  const run = state?.run;
  if (!run || run.dryRun) return null;
  const events = run.events ?? [];
  const proposals = events.filter((e) => e.kind === 'log' && String(e.text ?? '').startsWith('a proposal arrived')).length;
  if (state.phase === 'paused') {
    if ((run.pendingReview?.length ?? 0) + (run.asks?.length ?? 0) > 0) return 'review';
    if (run.stopReason === 'limit') {
      if (events.some((e) => e.kind === 'fail')) return 'stuck';
      return 'limit';
    }
    if (proposals > 0) return 'proposal';
    return null; /* the person paused it themselves, or answered in the page */
  }
  if (state.phase === 'done') {
    if (run.stopReason === 'emergency') return null; /* they pressed it: they are there */
    if (events.some((e) => e.kind === 'log' && e.text === 'all tasks are done')) return 'alldone';
    if (proposals > 0) return 'proposal';
    return null;
  }
  return null;
}

/** What the last notification was said of, so the same state is not said twice (main.mjs noticePlanState). */
export function planNoticeKey(state) {
  const run = state?.run;
  const kind = planNoticeKind(state);
  if (!run || !kind) return null;
  return [run.id, state.phase, kind, (run.pendingReview?.length ?? 0) + (run.asks?.length ?? 0),
    (run.events ?? []).filter((e) => e.kind === 'log' && String(e.text ?? '').startsWith('a proposal arrived')).length].join('|');
}
