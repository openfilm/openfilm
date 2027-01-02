/**
 * "This run" — the right 400 px panel that is open while an automatic run goes: progress and limits
 * up top, then In hand / Waiting / Done this run · reviewed / Waits for you, footer with Pause and E-stop. Everything
 * reads the store's `run` (mirrored from the desktop runner; empty in a browser, where the panel is one line saying runs
 * start in the desktop app). While the panel is open it sets `--plan-right: 400px` plus a `data-run-panel` attribute
 * on the closest workbench root, which the board reserves its right margin from (Workbench's root reads the var).
 *
 * Shared with the other run views here: `useNow` (a ticking clock), `useReserveRight` (the board-shrink var) and
 * `PanelHead` / `PanelRow` (the runpanel's head and row shapes, also used by Presence and Retro). The head carries a
 * "who is online" button: the presence panel takes this panel's right-hand place, the two are alternatives
 * — opening one closes the other (the dock's run line, the notice and the R key open the run panel the same way).
 */
import React from 'react';
import { Check, Clock, Eye, LoaderCircle, Pause, Play, Square, TriangleAlert, Users, X } from 'lucide-react';
import { CardButton } from 'openfilm/studio/ui';
import { planStore, usePlanStore } from '../lib/store';
import { useWords } from '../lib/words';
import { fmtElapsed, fmtElapsedVsLimit, fmtMoney, fmtTime, runModeKey } from '../lib/run-format';
import type { Task } from '../lib/types';

/** A clock that ticks while a panel is open, so elapsed times and heartbeats move. */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

/**
 * Reserve board width for a right panel: sets `--plan-right: <width>px` and `data-run-panel` on the closest workbench
 * root (the element marked `data-plan-workbench`, else any element with "workbench" in its class, else the document
 * root) while `width` is non-null, and clears both when it goes back to null. Attach the returned ref to the panel's
 * root element. The board's padding comes from `padding-right: var(--plan-right, 0px)` — the workbench's root owns that.
 */
export function useReserveRight(width: number | null): React.RefObject<HTMLDivElement | null> {
  const ref = React.useRef<HTMLDivElement | null>(null);
  React.useEffect(() => {
    const panel = ref.current;
    const root: HTMLElement | null = panel?.closest<HTMLElement>('[data-plan-workbench]')
      ?? panel?.closest<HTMLElement>('[class*="workbench"]')
      ?? document.documentElement;
    if (width) {
      root.style.setProperty('--plan-right', `${width}px`);
      root.setAttribute('data-run-panel', String(width));
    } else {
      root.style.removeProperty('--plan-right');
      root.removeAttribute('data-run-panel');
    }
    return () => {
      root.style.removeProperty('--plan-right');
      root.removeAttribute('data-run-panel');
    };
  }, [width]);
  return ref;
}

/** The head every run-side panel shares: icon, title, one muted line, close on the right. */
export function PanelHead({ icon, title, sub, extra, onClose, ariaLabel }: {
  icon: React.ReactNode;
  title: React.ReactNode;
  sub?: React.ReactNode;
  /** a small control between the title line and the close button (the run panel's "who is online" button) */
  extra?: React.ReactNode;
  onClose: () => void;
  ariaLabel?: string;
}) {
  return (
    <div className="flex flex-none items-center gap-2 text-[13px]">
      {icon}
      <b className="font-semibold">{title}</b>
      {sub ? <span className="min-w-0 truncate text-[12px] text-[var(--text-faint)]">{sub}</span> : null}
      <span className="flex-1" />
      {extra}
      <button type="button" aria-label={ariaLabel} onClick={onClose}
        className="flex h-6 w-6 flex-none items-center justify-center rounded-md text-[var(--text-faint)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
        <X size={14} />
      </button>
    </div>
  );
}

/** One row of a run panel: state-tinted icon, title over a muted line, an accent action on the right. */
export function PanelRow({ icon, tone, title, sub, right, onClick, className = '' }: {
  icon: React.ReactNode;
  /** doing = the pale accent ground (in hand); review = the pale amber one (waits for the person); stuck = red icon. */
  tone?: 'doing' | 'review' | 'stuck';
  title: React.ReactNode;
  sub?: React.ReactNode;
  right?: React.ReactNode;
  onClick?: () => void;
  className?: string;
}) {
  const ground = tone === 'doing'
    ? 'bg-[var(--accent-soft)]'
    : tone === 'review'
      ? 'bg-[color-mix(in_srgb,var(--warn)_12%,transparent)]'
      : '';
  const ink = tone === 'doing' ? 'text-[var(--accent)]' : tone === 'review' ? 'text-[var(--warn)]' : tone === 'stuck' ? 'text-[var(--err)]' : 'text-[var(--text-muted)]';
  return (
    <div role={onClick ? 'button' : undefined} tabIndex={onClick ? 0 : undefined}
      onClick={onClick} onKeyDown={onClick ? (e) => { if (e.key === 'Enter') onClick(); } : undefined}
      className={`flex min-w-0 items-center gap-2.5 rounded-lg px-2 py-1.5 text-[12.5px] transition ${ground} ${onClick ? 'cursor-pointer' : ''} ${className}`}>
      <span className={`flex-none ${ink}`}>{icon}</span>
      <span className="min-w-0 flex-1">
        <b className="block truncate font-semibold text-[var(--text)]">{title}</b>
        {sub ? <span className="block truncate text-[11.5px] text-[var(--text-faint)]">{sub}</span> : null}
      </span>
      {right ? <span className="ml-auto inline-flex flex-none items-center gap-2.5 whitespace-nowrap text-[12px] font-medium text-[var(--accent)]">{right}</span> : null}
    </div>
  );
}

/** A section head inside a run panel: the small caps title and, when waiting on the person, an amber count pill. */
function Section({ title, count, children }: { title: React.ReactNode; count?: number; children: React.ReactNode }) {
  return (
    <section className="mt-1">
      <h4 className="mb-1 flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--text-faint)]">
        {title}
        {count ? <span className="rounded-full bg-[var(--warn)] px-1.5 text-[10.5px] font-semibold leading-4 text-white">{count}</span> : null}
      </h4>
      <div className="flex flex-col gap-0.5">{children}</div>
    </section>
  );
}

const spin = 'animate-spin';

/** `'/ 3 times'` against a limit; `0` is no limit, shown as ∞. */
const limitSuffix = (limit: number, unit: string): string => (limit > 0 ? `/ ${limit} ${unit}` : '/ ∞');

/** The `− n +` stepper (the autonomy limits, the parallel count). `min`..`max` bound it; a zero value may read ∞. */
export function Stepper({ value, onChange, min = 0, max = 999, ariaLabel, zeroAsInfinity = false }: {
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  ariaLabel?: string;
  zeroAsInfinity?: boolean;
}) {
  return (
    <span role="group" aria-label={ariaLabel} className="inline-flex h-[26px] flex-none items-center rounded-[7px] bg-[var(--bg-field)] text-[13px]">
      <button type="button" disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))}
        className="w-[26px] text-center font-semibold text-[var(--text-muted)] transition hover:text-[var(--text)] disabled:pointer-events-none disabled:opacity-40">
        −
      </button>
      <b className="min-w-[30px] text-center font-semibold tabular-nums">{value === 0 && zeroAsInfinity ? '∞' : value}</b>
      <button type="button" disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))}
        className="w-[26px] text-center font-semibold text-[var(--text-muted)] transition hover:text-[var(--text)] disabled:pointer-events-none disabled:opacity-40">
        +
      </button>
    </span>
  );
}

/** The E-stop button of the panel footer: red text, red inset ring, transparent ground. */
function EStopButton({ label, onClick, disabled }: { label: React.ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled}
      style={{ boxShadow: 'inset 0 0 0 1px color-mix(in srgb, var(--err) 45%, transparent)' }}
      className="inline-flex h-7 flex-none items-center gap-1.5 rounded-lg px-3 text-[12px] font-medium text-[var(--err)] transition hover:bg-[color-mix(in_srgb,var(--err)_10%,transparent)] disabled:pointer-events-none disabled:opacity-50">
      <Square size={11} fill="currentColor" />
      {label}
    </button>
  );
}

/** "This run" (`panels.run`): the automatic run's one panel. */
export function RunPanel() {
  const run = usePlanStore((s) => s.run);
  const open = usePlanStore((s) => s.panels.run);
  const plan = usePlanStore((s) => s.plan);
  const desktop = usePlanStore((s) => s.desktop);
  const blockedBy = usePlanStore((s) => s.ready.blockedBy);
  const t = useWords();
  const ref = useReserveRight(open ? 400 : null);
  const now = useNow(open ? 1000 : 60000);
  const close = () => planStore.close('run');

  if (!open) return null;

  const head = (
    <PanelHead
      icon={<LoaderCircle size={16} className={`text-[var(--accent)] ${run.phase === 'running' || run.phase === 'stopping' ? spin : ''}`} />}
      title={t('run.title')}
      sub={run.run ? `${t(runModeKey(run.run))} · ${t('run.manager', { name: run.run.manager?.agent ?? '—' })}` : undefined}
      onClose={close}
      ariaLabel={t('run.close')}
      /* "who is online" in the head: the presence panel takes this panel's place — the two are alternatives */
      extra={(
        <button type="button" aria-label={t('presence.title')}
          onClick={() => { planStore.open('presence', true); planStore.close('run'); }}
          className="inline-flex h-6 flex-none items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
          <Users size={13} className="flex-none" />
          {t('presence.title')}
          <b className="tabular-nums">{run.run?.workers.length ?? 0}</b>
        </button>
      )}
    />
  );

  /* In a browser there is no runner: one line saying runs start in the desktop app. */
  if (!desktop) {
    return (
      <aside ref={ref} className="absolute inset-y-0 right-0 z-[22] flex w-[400px] flex-col gap-2 border-l border-[var(--border)] bg-[var(--bg-raised)] px-4 py-3 text-[var(--text)]">
        {head}
        <p className="text-[12px] leading-relaxed text-[var(--text-faint)]">{t('run.desktopOnly')}</p>
      </aside>
    );
  }

  const current = run.run;
  const limits = current?.limits;
  const usage = current?.usage;
  const taskById = new Map<string, Task>((plan?.tasks ?? []).map((task) => [task.id, task]));
  /* the tasks taken this run — the count the task limit is spent against, so the head and the tile below say one number */
  const doneCount = usage?.tasks ?? 0;
  const total = limits?.tasks ?? 0;
  const percent = total > 0 ? Math.min(100, Math.round((doneCount / total) * 100)) : 0;
  const waiting = current?.pendingReview ?? [];
  const stuck = (plan?.tasks ?? []).filter((task) => task.status === 'stuck');
  const openTask = (id: string) => {
    planStore.select(id);
    planStore.open('detail', { id });
  };
  const titleOf = (id: string): string => taskById.get(id)?.title ?? id;

  return (
    <aside ref={ref} className="absolute inset-y-0 right-0 z-[22] flex w-[400px] flex-col gap-3 overflow-hidden border-l border-[var(--border)] bg-[var(--bg-raised)] px-4 py-3 text-[12.5px] text-[var(--text)]">
      {head}

      {/* progress + elapsed against the minute limit */}
      <div className="flex-none">
        <div className="h-1.5 overflow-hidden rounded-full bg-[var(--bg-field)]">
          <i className="block h-full rounded-full bg-[var(--accent)] transition-all" style={{ width: `${percent}%` }} />
        </div>
        <div className="mt-1.5 flex items-center justify-between text-[12px] text-[var(--text-muted)]">
          <span>{t('run.doneOf', { done: doneCount, total: total > 0 ? total : '∞' })}</span>
          <span className="inline-flex items-center gap-1">
            <Clock size={13} />
            {fmtElapsedVsLimit(current?.startedAt, limits?.minutes ?? 0, now, t('run.unitMinutes'))}
          </span>
        </div>
      </div>

      {/* the four counts: two kinds of generation, tasks, money */}
      <div className="grid flex-none grid-cols-4 gap-1.5">
        {[
          { label: t('run.tileVideos'), value: String(usage?.videos ?? 0), sub: limitSuffix(limits?.videos ?? 0, t('run.unitTimes')) },
          { label: t('run.tileDubs'), value: String(usage?.dubs ?? 0), sub: limitSuffix(limits?.dubs ?? 0, t('run.unitTimes')) },
          { label: t('run.tileTasks'), value: String(usage?.tasks ?? 0), sub: limitSuffix(limits?.tasks ?? 0, t('run.unitTasks')) },
          { label: t('run.tileSpent'), value: fmtMoney(usage?.spent ?? 0), sub: '' },
        ].map((tile) => (
          <div key={tile.label} className="flex flex-col items-center gap-0.5 rounded-[9px] bg-[var(--bg-field)] px-1 py-2 text-[11px] text-[var(--text-faint)]">
            <span>{tile.label}</span>
            <b className="text-[14px] font-semibold tabular-nums text-[var(--text)]">{tile.value}</b>
            <span>{tile.sub}</span>
          </div>
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {/* in hand */}
        {current && current.workers.length > 0 ? (
          <Section title={t('run.doing')}>
            {current.workers.map((worker) => {
              const task = taskById.get(worker.task);
              const checks = task?.checklist?.length
                ? ` · ${t('run.checklist', { n: task.checklist.filter((c) => c.done).length, m: task.checklist.length })}`
                : '';
              return (
                <PanelRow key={worker.task} tone="doing" onClick={() => openTask(worker.task)}
                  icon={<LoaderCircle size={14} className={spin} />}
                  title={task?.title ?? worker.task}
                  sub={`${worker.runner.agent} · ${fmtElapsed(worker.startedAt, now)}${checks}`}
                  right={<span role="button" tabIndex={0} onClick={(e) => { e.stopPropagation(); openTask(worker.task); }}>{t('run.takeLook')}</span>} />
              );
            })}
          </Section>
        ) : null}

        {/* waiting for a slot */}
        {current && current.queue.length > 0 ? (
          <Section title={t('run.queue')}>
            {current.queue.map((id) => {
              const blocked = blockedBy[id] ?? [];
              const blocker = blocked[0];
              const sub = blocker
                ? t('common.blocked', { task: titleOf(blocker) })
                : t('run.waitSlot');
              return (
                <PanelRow key={id} onClick={() => openTask(id)}
                  icon={<span className="flex h-3.5 w-3.5 items-center justify-center"><span className="h-2.5 w-2.5 rounded-full border-[1.5px] border-current" /></span>}
                  title={titleOf(id)} sub={sub} />
              );
            })}
          </Section>
        ) : null}

        {/* done this run · reviewed; `by` is the agent that reviewed it ("agent B · review passed") */}
        {current && current.done.length > 0 ? (
          <Section title={t('run.doneGroup')}>
            {current.done.map((entry) => {
              const when = fmtTime(entry.at);
              const verdict = entry.by
                ? t('run.reviewedBy', { who: entry.by })
                : entry.reviewed ? t('run.reviewedOk') : t('run.youOk');
              return (
                <PanelRow key={entry.task} onClick={() => openTask(entry.task)}
                  icon={<Check size={14} className="text-[var(--ok)]" />}
                  title={titleOf(entry.task)}
                  sub={[verdict, when].filter(Boolean).join(' · ')} />
              );
            })}
          </Section>
        ) : null}

        {/* waits for you (N): what the agent finished without a person's yes, plus whatever got stuck */}
        {(waiting.length > 0 || stuck.length > 0) && current ? (
          <Section title={t('run.retroGroup')} count={waiting.length + stuck.length}>
            {waiting.map((id) => {
              const task = taskById.get(id);
              return (
                <PanelRow key={id} tone="review" onClick={() => openTask(id)}
                  icon={<Eye size={14} />}
                  title={task?.title ?? id}
                  sub={task?.autoAccepted ? t('run.autoPassed') : t('run.waitingYou')}
                  right={desktop ? (
                    <>
                      <span role="button" tabIndex={0} onClick={(e) => { e.stopPropagation(); void planStore.answer(id, true); }}>{t('run.pass')}</span>
                      <span role="button" tabIndex={0} onClick={(e) => { e.stopPropagation(); planStore.open('reject', { id }); }}>{t('run.sendBack')}</span>
                    </>
                  ) : (
                    <span role="button" tabIndex={0} onClick={(e) => { e.stopPropagation(); openTask(id); }}>{t('run.takeLook')}</span>
                  )} />
              );
            })}
            {stuck.map((task) => (
              <PanelRow key={task.id} tone="stuck" onClick={() => openTask(task.id)}
                icon={<TriangleAlert size={14} />}
                title={task.title}
                sub={t('run.stuckLine', { why: task.why ?? t('common.stuck') })}
                right={<span role="button" tabIndex={0} onClick={(e) => { e.stopPropagation(); openTask(task.id); }}>{t('run.handle')}</span>} />
            ))}
          </Section>
        ) : null}
      </div>

      {/* footer: the standing promise + the two stops */}
      <div className="mt-auto flex flex-none items-center gap-2 border-t border-[var(--border)] pt-3">
        <span className="min-w-0 flex-1 truncate text-[11.5px] text-[var(--text-faint)]">{t('run.foot')}</span>
        {run.phase === 'running' ? (
          <CardButton weight="secondary" onClick={() => void planStore.pause()}>
            <Pause size={13} />
            {t('run.pause')}
          </CardButton>
        ) : null}
        {run.phase === 'paused' ? (
          <CardButton weight="secondary" onClick={() => void planStore.resume()}>
            <Play size={13} />
            {t('run.resume')}
          </CardButton>
        ) : null}
        <EStopButton label={t('run.estop')} disabled={run.phase === 'stopping'} onClick={() => planStore.open('emergency')} />
      </div>
    </aside>
  );
}
