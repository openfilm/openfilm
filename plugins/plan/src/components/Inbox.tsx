/**
 * The proposal inbox: the top-right button with the count of things waiting for the person,
 * and the right panel where the person decides them — an agent's added tasks (to the board / undo), its wire
 * proposals (agree / disagree) and its prompt changes (a red/green diff + keep the original). An agent cannot delete
 * a card or rewire the board; it can only ask here, through the proposals below.
 *
 * Workbench mounts it whether or not it shows: the button draws whenever something waits or the panel is open,
 * the panel draws while `panels.inbox` is set. While the panel is open it reserves 360px of the workbench's right
 * edge (`useReserveRight`, the same mechanism the run and presence panels use), so the board can step aside for it.
 * Decisions go through the store as a `decide` op;
 * putting a task on the board also clears its `proposed` flag, taking it back removes it — all in one all-or-none
 * batch. That `decide` with `accept` also applies the proposal's own change (the wire, the prompt text) is the
 * store's `apply` to answer; this file only says yes or no.
 */
import * as React from 'react';
import {
  Captions,
  Check,
  Circle,
  Clapperboard,
  ClipboardList,
  GitBranch,
  Inbox as InboxIcon,
  Music,
  Scissors,
  Send,
  SlidersHorizontal,
  Sparkles,
  SquarePen,
  WandSparkles,
  X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { toast } from 'openfilm/studio';
import { useLanguage } from 'openfilm/studio/react';
import { subOf } from '../lib/cats';
import { catStyle } from '../lib/palette';
import type { Words } from '../lib/store-api';
import { usePlanStore } from '../lib/store';
import { useWords } from '../lib/words';
import { useReserveRight } from './RunPanel';
import type { CategoryKey, Op, Plan, Proposal, Task } from '../lib/types';

/** The icon of each task type (lib/cats.ts names them; imported here by name, as the mock's `ico` did). */
export const CAT_ICON: Record<CategoryKey, LucideIcon> = {
  plan: ClipboardList,
  shoot: Clapperboard,
  edit: Scissors,
  fx: WandSparkles,
  grade: SlidersHorizontal,
  sound: Music,
  sub: Captions,
  deliver: Send,
};

/** The panels' small button: raised and outlined (Studio's secondary); `red` and `accent` the solid ones. */
export function Btn({ kind = 'secondary', icon: Icon, disabled, title, onClick, children }: {
  kind?: 'secondary' | 'red' | 'accent';
  icon?: LucideIcon;
  disabled?: boolean;
  title?: string;
  onClick?: () => void;
  children: React.ReactNode;
}) {
  const look = kind === 'red'
    ? 'bg-[var(--err)] text-white hover:brightness-110'
    : kind === 'accent'
      ? 'bg-[var(--accent)] text-[var(--on-accent)] hover:brightness-110'
      : 'bg-[var(--bg-raised)] text-[var(--text)] shadow-[inset_0_0_0_1px_var(--border)] hover:bg-[var(--bg-hover)]';
  return (
    <button type="button" title={title} disabled={disabled} onClick={onClick}
      className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium transition-colors disabled:cursor-default disabled:opacity-40 ${look}`}>
      {Icon ? <Icon size={13} className="shrink-0" /> : null}
      {children}
    </button>
  );
}

/** A panel row (the mock's `.rp-row`): an icon, a bold line, a grey one under it, and the actions at its right. */
function Row({ icon: Icon, tone, title, sub, children }: {
  icon: LucideIcon;
  tone?: 'review';
  title: React.ReactNode;
  sub?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div className={`flex items-center gap-[9px] rounded-lg px-2 py-1.5 text-[12.5px] ${tone === 'review' ? 'bg-[color-mix(in_srgb,var(--warn)_12%,transparent)]' : ''}`}>
      <Icon size={14} className={`shrink-0 ${tone === 'review' ? 'text-[var(--warn)]' : 'text-[var(--text-muted)]'}`} />
      <div className="min-w-0 flex-1">
        <b className="block truncate font-semibold text-[var(--text)]">{title}</b>
        {sub ? <span className="block truncate text-[11.5px] text-[var(--text-faint)]">{sub}</span> : null}
      </div>
      {children ? <span className="flex shrink-0 gap-2.5 pt-0.5 text-[12px] font-medium text-[var(--accent)]">{children}</span> : null}
    </div>
  );
}

/** A section of the panel (the mock's `.rp-sec`): a small heading with a count pill, then its rows. */
function Section({ title, count, accent, children }: {
  title: React.ReactNode;
  count?: number;
  accent?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div>
      <h4 className="mb-1.5 flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--text-faint)]">
        {title}
        {count ? (
          <span className={`rounded-full px-1.5 text-[10.5px] font-medium leading-[16px] text-white ${accent ? 'bg-[var(--accent)]' : 'bg-[var(--warn)]'}`}>
            {count}
          </span>
        ) : null}
      </h4>
      {children}
    </div>
  );
}

/** The proposed task as the board will have it: 190 wide, dashed teal, the tag over its edge (the mock's `.ib-card`). */
function ProposedCard({ task }: { task: Task }) {
  const t = useWords();
  const Icon = CAT_ICON[task.cat];
  return (
    <div className="relative mb-1.5 mt-3 h-[66px] w-[190px]">
      <div className="flex h-full w-full flex-col rounded-lg border-[1.5px] border-dashed border-[var(--accent)] bg-[var(--pc1)] px-[11px] pb-2 pt-[9px]"
        style={{ ...catStyle(task.cat) } as React.CSSProperties}>
        <div className="flex min-w-0 items-center gap-1.5">
          <Circle size={12} className="shrink-0 text-[var(--pc5)] opacity-55" />
          <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-[var(--pc5)]">{task.title}</span>
          <Sparkles size={12} className="shrink-0 text-[var(--pc5)] opacity-80" />
        </div>
        <div className="mt-auto flex items-center gap-1.5 text-[11px] text-[var(--pc5)]">
          <span className="min-w-0 truncate opacity-80">{t('inbox.waitingYou')}</span>
          <span className="ml-auto flex shrink-0 items-center gap-1">
            <Icon size={11} />
            {t(`sub.${task.cat}.${subOf(task.cat, task.sub).key}`)}
          </span>
        </div>
      </div>
      <span className="absolute -top-[9px] right-2 whitespace-nowrap rounded-full bg-[var(--bg-raised)] px-1.5 text-[10.5px] font-medium leading-[16px] text-[var(--accent)] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--accent)_45%,transparent)]">
        {t('common.proposed')}
      </span>
    </div>
  );
}

/** The count the button badge shows: the proposed tasks and the pending proposals, each ask once. */
export function pendingCount(plan: Plan): number {
  const proposals = plan.proposals ?? [];
  const asked = new Set(proposals.filter((p) => p.kind === 'task').map((p) => p.taskId));
  const orphanTasks = plan.tasks.filter((x) => x.proposed && !asked.has(x.id)).length;
  return proposals.length + orphanTasks;
}

/** Where a proposed task sits, in the mock's words: between its first dependency and the first task behind it. */
function placementOf(plan: Plan, task: Task, t: Words): string {
  const byId = new Map(plan.tasks.map((x) => [x.id, x]));
  const before = task.deps.map((id) => byId.get(id)?.title).filter((x): x is string => !!x);
  const after = plan.tasks.filter((x) => x.deps.includes(task.id)).map((x) => x.title);
  if (before.length && after.length) return t('inbox.placedBetween', { a: before[0]!, b: after[0]! });
  if (before.length) return t('inbox.placedAfter', { a: before[before.length - 1]! });
  if (after.length) return t('inbox.placedBefore', { a: after[0]! });
  return t('inbox.placedFirst');
}

/** Whether the proposed task carries its prompt (and its checks), as the mock's line says. */
function promptOf(task: Task, t: Words): string {
  if (task.prompt && task.acceptance?.length) return t('inbox.withPromptAndChecks');
  return task.prompt ? t('inbox.withPrompt') : t('inbox.noPrompt');
}

/** A wire proposal in one line: what now waits for what (the mock's English-subs-wait-for-stickers line). */
function edgeText(plan: Plan, p: Proposal, t: Words): string {
  const byId = new Map(plan.tasks.map((x) => [x.id, x]));
  const task = byId.get(p.taskId);
  if (!task) return '';
  const names = (ids: string[] | undefined) => (ids ?? []).map((id) => byId.get(id)?.title ?? id).join(t('inbox.nameSep'));
  const parts: string[] = [];
  if (p.addDeps?.length) parts.push(t('inbox.waitsFor', { task: task.title, deps: names(p.addDeps) }));
  if (p.removeDeps?.length) parts.push(t('inbox.notWaitsFor', { task: task.title, deps: names(p.removeDeps) }));
  return parts.join(t('inbox.clauseSep')) || task.title;
}

/** The lines each prompt has that the other has not, in order (an LCS on lines; a naive one past a cap). */
export function lineDiff(oldText: string, newText: string): { del: string[]; add: string[] } {
  const a = oldText ? oldText.split('\n') : [];
  const b = newText ? newText.split('\n') : [];
  if (a.length * b.length > 40_000) {
    const kept = new Set(b);
    const gone = new Set(a);
    return { del: a.filter((line) => !kept.has(line)), add: b.filter((line) => !gone.has(line)) };
  }
  const n = a.length;
  const m = b.length;
  const table: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i]![j] = a[i] === b[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
    }
  }
  const del: string[] = [];
  const add: string[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { i++; j++; }
    else if (table[i + 1]![j]! >= table[i]![j + 1]!) del.push(a[i++]!);
    else add.push(b[j++]!);
  }
  while (i < n) del.push(a[i++]!);
  while (j < m) add.push(b[j++]!);
  return { del, add };
}

/** What was decided this session, for the decided section (the file keeps no record of a decided proposal). */
interface Decided { title: string; at: number }
const decidedLog: Decided[] = [];

/** A time as a clock says it (the mock's "+42 chars · −8 chars · 14:20"). */
function clockOf(iso: string, language: string): string {
  const at = new Date(iso).getTime();
  return Number.isFinite(at) ? new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit', hour12: false }).format(at) : '';
}

export function Inbox() {
  const store = usePlanStore();
  const t = useWords();
  const language = useLanguage();
  const plan = store.plan;
  const open = store.panels.inbox;
  /* while the panel is open, the board steps aside for it — the same reservation the run and presence panels make */
  const panelRef = useReserveRight(open && plan ? 360 : null);
  const [, setTick] = React.useState(0);
  const [closedDiffs, setClosedDiffs] = React.useState<ReadonlySet<string>>(new Set());

  const log = React.useCallback((title: string) => {
    decidedLog.push({ title, at: Date.now() });
    if (decidedLog.length > 20) decidedLog.splice(0, decidedLog.length - 20);
    setTick((n) => n + 1);
  }, []);

  if (!plan) return null;

  const count = pendingCount(plan);
  if (!open && count === 0) return null;

  const proposals = plan.proposals ?? [];
  const proposedTasks = plan.tasks.filter((x) => x.proposed);
  const taskProposals = new Map(proposals.filter((p) => p.kind === 'task').map((p) => [p.taskId, p]));
  const edgeProposals = proposals.filter((p) => p.kind === 'edge');
  const promptProposals = proposals.filter((p) => p.kind === 'prompt');
  const titleOf = (id: string) => plan.tasks.find((x) => x.id === id)?.title ?? id;

  const sayFailed = (result: { ok: boolean; reasons?: string[] }) => {
    if (result.ok) return false;
    toast(`${t('inbox.decideFailed')}${result.reasons?.[0] ? `: ${result.reasons[0]}` : ''}`, { error: true });
    return true;
  };

  /** A proposed task, decided: on the board (`proposed` cleared), or taken back (removed). A refused proposal
   *  takes its task off the plan itself, so a recorded one is only refused; a task flagged `proposed` with no
   *  proposal left behind (an orphan) is removed by hand. */
  const decideTask = async (task: Task, accept: boolean) => {
    const p = taskProposals.get(task.id);
    const ops: Op[] = [];
    if (p) ops.push({ op: 'decide', proposal: p.id, accept });
    if (accept) ops.push({ op: 'set', id: task.id, field: 'proposed', from: true, to: false });
    else if (!p) ops.push({ op: 'removeTask', id: task.id });
    if (sayFailed(await store.apply(ops))) return;
    log(`${task.title} → ${t(accept ? 'inbox.logBoard' : 'inbox.logUndo')}`);
  };

  /** A wire or prompt proposal, decided; `apply` carries the change out on accept. */
  const decideProposal = async (p: Proposal, accept: boolean) => {
    if (sayFailed(await store.apply([{ op: 'decide', proposal: p.id, accept }]))) return;
    log(`${edgeOrPromptText(p)} · ${t(accept ? 'inbox.logAgree' : 'inbox.logReject')}`);
  };

  const edgeOrPromptText = (p: Proposal): string =>
    p.kind === 'edge' ? edgeText(plan, p, t) : `${titleOf(p.taskId)} · ${t('inbox.promptChanges')}`;

  /** Every proposed task onto the board in one batch. */
  const boardAll = async () => {
    const ops: Op[] = [];
    const names: string[] = [];
    for (const task of proposedTasks) {
      const p = taskProposals.get(task.id);
      if (p) ops.push({ op: 'decide', proposal: p.id, accept: true });
      ops.push({ op: 'set', id: task.id, field: 'proposed', from: true, to: false });
      names.push(task.title);
    }
    if (!ops.length || sayFailed(await store.apply(ops))) return;
    for (const name of names) log(`${name} → ${t('inbox.logBoard')}`);
  };

  const flipDiff = (id: string) => {
    setClosedDiffs((was) => {
      const next = new Set(was);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const head = (
    <div className="flex items-center gap-2 text-[13px]">
      <InboxIcon size={16} className="shrink-0 text-[var(--text-muted)]" />
      <b className="shrink-0 font-semibold">{t('inbox.title')}</b>
      <span className="min-w-0 truncate text-[12px] text-[var(--text-faint)]">
        {t('inbox.count', { n: count })} · {t('inbox.subtitle')}
      </span>
      <button type="button" aria-label={t('common.close')} onClick={() => store.close('inbox')}
        className="ml-auto flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--text-faint)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
        <X size={14} />
      </button>
    </div>
  );

  if (!open) {
    /* the outline owns the workbench's right edge while it is on: the button steps aside with it */
    if (store.view.outline) return null;
    return (
      <div className="contents">
        <button type="button" onClick={() => store.open('inbox', true)} aria-label={t('inbox.title')}
          className="fixed right-3 top-3 z-30 inline-flex h-[30px] items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] font-semibold text-[var(--accent)] transition-colors bg-[color-mix(in_srgb,var(--accent)_10%,var(--bg-raised))] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--accent)_35%,transparent)] hover:bg-[color-mix(in_srgb,var(--accent)_18%,var(--bg-raised))]">
          <InboxIcon size={14} />
          {t('inbox.title')}
          <span className="rounded-full bg-[var(--accent)] px-1.5 text-[10.5px] font-medium leading-[16px] text-[var(--on-accent)]">{count}</span>
        </button>
      </div>
    );
  }

  return (
    <div ref={panelRef}>
      <aside role="dialog" aria-label={t('inbox.title')}
        className="absolute inset-y-0 right-0 z-40 flex w-[360px] flex-col gap-3 overflow-hidden border-l border-[var(--frame-line)] bg-[var(--bg-raised)] px-4 py-3.5 text-[12.5px] text-[var(--text)]">
        {head}
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto">
          {count === 0 ? <p className="py-6 text-center text-[12px] text-[var(--text-faint)]">{t('inbox.empty')}</p> : null}

          {proposedTasks.length ? (
            <Section title={t('inbox.addedTasks')} count={proposedTasks.length} accent>
              {proposedTasks.map((task) => (
                <React.Fragment key={task.id}>
                  <ProposedCard task={task} />
                  <Row icon={Sparkles} tone="review"
                    title={t('inbox.addedBy', { who: task.addedBy || t('inbox.anAgent'), task: task.title })}
                    sub={`${t(`cat.${task.cat}`)} · ${placementOf(plan, task, t)} · ${promptOf(task, t)}`}>
                    <button type="button" onClick={() => void decideTask(task, true)}>{t('inbox.putOnBoard')}</button>
                    <button type="button" onClick={() => void decideTask(task, false)}>{t('inbox.undo')}</button>
                  </Row>
                </React.Fragment>
              ))}
            </Section>
          ) : null}

          {edgeProposals.length ? (
            <Section title={t('inbox.edgeChanges')} count={edgeProposals.length}>
              {edgeProposals.map((p) => (
                <Row key={p.id} icon={GitBranch} tone="review"
                  title={t('inbox.proposedBy', { who: p.by, what: edgeText(plan, p, t) })}
                  sub={p.reason ? t('inbox.reason', { reason: p.reason }) : undefined}>
                  <button type="button" onClick={() => void decideProposal(p, true)}>{t('inbox.agree')}</button>
                  <button type="button" onClick={() => void decideProposal(p, false)}>{t('inbox.disagree')}</button>
                </Row>
              ))}
            </Section>
          ) : null}

          {promptProposals.length ? (
            <Section title={t('inbox.promptChanges')} count={promptProposals.length}>
              {promptProposals.map((p) => {
                const task = plan.tasks.find((x) => x.id === p.taskId);
                const diff = lineDiff(task?.prompt ?? '', p.text ?? '');
                const rows = [...diff.del.map((line) => ({ line, kind: 'del' as const })), ...diff.add.map((line) => ({ line, kind: 'add' as const }))];
                const hidden = closedDiffs.has(p.id);
                const shown = hidden ? [] : rows.slice(0, 8);
                return (
                  <React.Fragment key={p.id}>
                    <Row icon={SquarePen} tone="review"
                      title={t('inbox.changedPrompt', { who: p.by, task: titleOf(p.taskId) })}
                      sub={t('inbox.diffStat', { add: diff.add.join('').length, del: diff.del.join('').length, time: clockOf(p.at, language) })}>
                      <button type="button" onClick={() => flipDiff(p.id)}>
                        {hidden ? t('inbox.seeChanges') : t('inbox.hideChanges')}
                      </button>
                      <button type="button" onClick={() => void decideProposal(p, false)}>{t('inbox.keepOriginal')}</button>
                    </Row>
                    {shown.length ? (
                      <div className="mx-2 mt-1 overflow-hidden rounded-lg text-[11px] leading-[1.6]" style={{ fontFamily: 'var(--font-mono)' }}>
                        {shown.map((r) => (
                          <div key={`${r.kind}-${r.line}`}
                            className={`overflow-hidden text-ellipsis whitespace-nowrap px-2 py-0.5 ${r.kind === 'del' ? 'bg-[color-mix(in_srgb,var(--err)_12%,transparent)] text-[var(--err)]' : 'bg-[color-mix(in_srgb,var(--ok)_14%,transparent)] text-[var(--ok)]'}`}>
                            {r.kind === 'del' ? '− ' : '+ '}
                            {r.line}
                          </div>
                        ))}
                        {rows.length > 8 ? (
                          <div className="px-2 py-0.5 text-[var(--text-faint)]">{t('inbox.diffMore', { n: rows.length - 8 })}</div>
                        ) : null}
                      </div>
                    ) : null}
                  </React.Fragment>
                );
              })}
            </Section>
          ) : null}

          {decidedLog.length ? (
            <Section title={t('inbox.processed')}>
              {decidedLog.slice(-6).reverse().map((d) => (
                <Row key={`${d.at}-${d.title}`} icon={Check} title={d.title} sub={t('inbox.byYou')} />
              ))}
            </Section>
          ) : null}
        </div>
        <div className="mt-auto flex flex-none items-center gap-2 border-t border-[var(--border)] pt-3">
          <span className="min-w-0 flex-1 text-[11.5px] leading-[1.5] text-[var(--text-faint)]">{t('inbox.footnote')}</span>
          {proposedTasks.length ? <Btn onClick={() => void boardAll()}>{t('inbox.putAll')}</Btn> : null}
        </div>
      </aside>
    </div>
  );
}
