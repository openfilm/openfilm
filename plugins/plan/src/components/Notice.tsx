/**
 * The in-app top notice: one line at the top of the page — an icon, a bold sentence,
 * a grey one, an action at its right, and an ×. It is what OpenFilm shows while the person is watching; the system
 * notifications while they are not are the desktop's own (apps/desktop/src/turn-notices.mjs and its `notify` setting),
 * so this file never calls the OS.
 *
 * `notify({ kind, title, text?, action? })` raises one, module-level, from anywhere in the page; `useNotice()` reads
 * the one shown. A notice hides itself after 8 s unless the pointer is on it. NoticeBar also watches the store and
 * raises the four notices a run can call for — a run done or stopped, a task waiting for review, a task stuck, and a
 * proposal arrived — each only while its switch in the notify menu (NotifyMenu) is on. Until Settings grows a home
 * for those switches they persist in localStorage under `openfilm.plan.notify`.
 */
import * as React from 'react';
import { Check, Eye, TriangleAlert, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { usePlanStore } from '../lib/store';
import { useWords } from '../lib/words';

/* ── the emitter ── */

/** How a notice is coloured: green a run finished, amber your answer is wanted, red something is wrong. */
export type NoticeKind = 'done' | 'wait' | 'stuck';

export interface NoticeAction { label: string; run: () => void }

export interface NoticeInput {
  kind: NoticeKind;
  title: string;
  text?: string;
  action?: NoticeAction;
}

interface Current extends NoticeInput { id: number }

/** Auto-hide after this long, unless the pointer rests on the notice. */
const AUTO_HIDE_MS = 8000;

let nextId = 1;
let current: Current | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

const emit = () => {
  for (const listener of listeners) listener();
};

const arm = () => {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    clearNotice();
  }, AUTO_HIDE_MS);
};

/** Raise the in-app notice (the one shown; a newer one takes the older's place). */
export function notify(input: NoticeInput): void {
  current = { ...input, id: nextId++ };
  arm();
  emit();
}

/** Take the notice away (its ×, its action, or the timer). */
export function clearNotice(): void {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  if (current) {
    current = null;
    emit();
  }
}

/** The notice now shown, or null. */
export function useNotice(): Current | null {
  return React.useSyncExternalStore(
    (onStoreChange) => {
      listeners.add(onStoreChange);
      return () => listeners.delete(onStoreChange);
    },
    () => current,
  );
}

/* ── the switches of the notify menu, kept until Settings grows a home for them ── */

export interface NotifyPrefs {
  /** a task is stuck */
  stuck: boolean;
  /** a run finished */
  allDone: boolean;
  /** a task waits for the person's review */
  review: boolean;
  /** an agent proposed a change */
  proposal: boolean;
}

export const NOTIFY_DEFAULTS: NotifyPrefs = { stuck: true, allDone: true, review: true, proposal: false };

const NOTIFY_KEY = 'openfilm.plan.notify';

const pick = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);

export function readNotifyPrefs(): NotifyPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(NOTIFY_KEY) ?? '') as Partial<NotifyPrefs>;
    return {
      stuck: pick(raw.stuck, true),
      allDone: pick(raw.allDone, true),
      review: pick(raw.review, true),
      proposal: pick(raw.proposal, false),
    };
  } catch {
    return { ...NOTIFY_DEFAULTS };
  }
}

export function writeNotifyPrefs(patch: Partial<NotifyPrefs>): NotifyPrefs {
  const next = { ...readNotifyPrefs(), ...patch };
  try {
    localStorage.setItem(NOTIFY_KEY, JSON.stringify(next));
  } catch {
    /* private mode: the switches still work for this session */
  }
  return next;
}

/* ── the bar ── */

const ICON: Record<NoticeKind, LucideIcon> = { done: Check, wait: Eye, stuck: TriangleAlert };
const TONE: Record<NoticeKind, string> = {
  done: 'text-[var(--ok)]',
  wait: 'text-[var(--warn)]',
  stuck: 'text-[var(--err)]',
};

export function NoticeBar() {
  const store = usePlanStore();
  const t = useWords();
  const notice = useNotice();
  const [hover, setHover] = React.useState(false);

  /* hide itself after a while, paused while the pointer is on it */
  React.useEffect(() => {
    if (!notice || hover) return undefined;
    const id = setTimeout(() => clearNotice(), AUTO_HIDE_MS);
    return () => clearTimeout(id);
  }, [notice, hover]);

  /* raise the notices the store asks for, once each change, first paint quiet */
  const plan = store.plan;
  const proposals = plan?.proposals ?? [];
  const proposedTasks = plan?.tasks.filter((x) => x.proposed) ?? [];
  const askedTasks = new Set(proposals.filter((p) => p.kind === 'task').map((p) => p.taskId));
  const proposalCount = proposals.length + proposedTasks.filter((x) => !askedTasks.has(x.id)).length;
  const reviewCount = plan?.tasks.filter((x) => x.status === 'review').length ?? 0;
  const reviewTask = plan?.tasks.find((x) => x.status === 'review') ?? null;
  const stuckCount = plan?.tasks.filter((x) => x.status === 'stuck').length ?? 0;
  const stuckTask = plan?.tasks.find((x) => x.status === 'stuck') ?? null;
  const phase = store.run.phase;
  const retroCount = (store.run.run?.done.filter((d) => !d.reviewed).length) ?? 0;
  const seen = React.useRef({ phase, proposalCount, reviewCount, stuckCount });
  React.useEffect(() => {
    const was = seen.current;
    const quiet = was.phase === phase && was.proposalCount === proposalCount
      && was.reviewCount === reviewCount && was.stuckCount === stuckCount;
    seen.current = { phase, proposalCount, reviewCount, stuckCount };
    if (quiet) return;
    const prefs = readNotifyPrefs();
    if (phase !== was.phase && phase === 'done' && prefs.allDone) {
      notify({
        kind: 'done',
        title: t('notice.doneTitle'),
        text: retroCount > 0 ? t('notice.doneText', { n: retroCount }) : undefined,
        action: { label: t('notice.look'), run: () => { store.open('run', true); store.close('presence'); } },
      });
    }
    /* RunStates draws the stopped notice over the run panel; this one is for when that panel is closed */
    if (phase !== was.phase && phase === 'stopped' && !store.panels.run) {
      notify({
        kind: 'stuck',
        title: t('notice.stoppedTitle'),
        text: t('notice.stoppedText'),
        action: { label: t('notice.viewRun'), run: () => { store.open('run', true); store.close('presence'); } },
      });
    }
    if (proposalCount > was.proposalCount && prefs.proposal) {
      notify({
        kind: 'wait',
        title: t('notice.proposalTitle'),
        text: t('notice.proposalText', { n: proposalCount }),
        action: { label: t('notice.openInbox'), run: () => store.open('inbox', true) },
      });
    }
    if (reviewCount > was.reviewCount && prefs.review && reviewTask) {
      notify({
        kind: 'wait',
        title: t('notice.reviewTitle'),
        text: t('notice.reviewText', { task: reviewTask.title }),
        action: { label: t('notice.review'), run: () => store.open('detail', { id: reviewTask.id }) },
      });
    }
    if (stuckCount > was.stuckCount && prefs.stuck && stuckTask) {
      notify({
        kind: 'stuck',
        title: t('notice.stuckTitle', { task: stuckTask.title }),
        text: stuckTask.why ? t('notice.stuckText', { why: stuckTask.why }) : undefined,
        action: { label: t('notice.handle'), run: () => store.open('detail', { id: stuckTask.id }) },
      });
    }
  }, [phase, proposalCount, reviewCount, stuckCount, retroCount, reviewTask, stuckTask, store, t]);

  if (!notice) return null;
  const Icon = ICON[notice.kind];
  return (
    <div className="absolute left-[calc((100%_-_var(--plan-right,0px))/2)] top-3 z-[70] max-w-[min(90%,720px)] -translate-x-1/2" role="status"
      onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <div className="flex items-center gap-[7px] rounded-[10px] bg-[var(--bg-raised)] px-3 py-[9px] text-[12.5px] text-[var(--text-muted)] shadow-[0_0_0_1px_var(--border),0_8px_24px_-12px_rgba(0,0,0,0.35)]">
        <Icon size={14} className={`shrink-0 ${TONE[notice.kind]}`} />
        <b className="shrink-0 font-semibold text-[var(--text)]">{notice.title}</b>
        {notice.text ? <span className="min-w-0 truncate">· {notice.text}</span> : null}
        {notice.action ? (
          <button type="button" onClick={() => { notice.action?.run(); clearNotice(); }}
            className="ml-auto shrink-0 pl-2 font-medium text-[var(--accent)] hover:opacity-75">
            {notice.action.label}
          </button>
        ) : null}
        <button type="button" aria-label={t('common.close')} onClick={clearNotice}
          className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded text-[var(--text-faint)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
          <X size={13} />
        </button>
      </div>
    </div>
  );
}
