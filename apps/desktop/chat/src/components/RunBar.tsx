/**
 * The chat's run bar and the goal-mode capsule,
 * above the composer. The capsule (goal mode · plan 6/17 · the next step) shows while the project's plan file says
 * `mode: 'goal'`; clicking it opens or closes the bar. The bar shows while a run is on (running, paused, stopping), or
 * opened by the person: ▶ to the next person's node (the label follows how far the agent may go on its own), pause and
 * go on, how many may work at once (− n +), at most how many tasks this run takes, the dry-run toggle to publish the order without
 * starting anything, and emergency stop (red) to cancel every session and put everything back. A run is started with the limits
 * the person set for full auto (AutonomyWarning's remembered ones), or the standard ones.
 */
import React from 'react';
import { Eye, Pause, Play, Square, Target, Users } from 'lucide-react';
import { DEFAULT_LIMITS } from '../../../../../plugins/plan/src/lib/palette';
import { app } from '../app-bridge';
import type { PlanLimits, PlanRunState } from '../lib/desktop-bridge';
import { useT } from '@/i18n';
import { rememberedLimits } from './AutonomyWarning';
import { usePlanChat } from './PlanModeSwitch';

const AUTONOMY_MODE: Record<string, 'human' | 'parallel' | 'auto'> = { step: 'human', human: 'human', parallel: 'parallel', auto: 'auto' };
const START_LABEL: Record<string, string> = { step: 'plan.runStep', human: 'plan.runStart', parallel: 'plan.runParallelStart', auto: 'plan.runAuto' };
const RUN_ON = new Set(['running', 'paused', 'stopping']);

/** The capsule (goal mode) and the run bar, one block above the composer's card. */
export function RunBar() {
  const t = useT();
  const { project, summary, run, refresh } = usePlanChat();
  const plan = app?.plan ?? null;
  const [opened, setOpened] = React.useState(false);
  const [maxTasks, setMaxTasks] = React.useState(10);
  const [parallel, setParallel] = React.useState(2);
  const [dryRun, setDryRun] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  if (!project?.id || !plan) return null;
  const mode = summary?.mode ?? 'quick';
  const autonomy = summary?.autonomy ?? 'step';
  const on = RUN_ON.has(run?.phase ?? 'idle');
  const runState: PlanRunState | null = run;
  const shown = on || (mode === 'goal' && opened);
  const limits = (): PlanLimits => rememberedLimits() ?? { ...DEFAULT_LIMITS };
  const act = async (run_: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try { await run_(); } catch { /* the app said no (another run, no plan file): the state says so */ }
    finally { setBusy(false); refresh(); }
  };
  const start = () => void act(async () => {
    await plan.start({
      mode: AUTONOMY_MODE[autonomy] ?? 'human',
      parallel,
      maxTasks: autonomy === 'step' ? 1 : maxTasks,
      dryRun,
      limits: limits(),
    });
    setOpened(false);
  });
  const changeMax = (by: number) => {
    const next = Math.max(1, maxTasks + by);
    setMaxTasks(next);
    if (on) void plan.setLimits({ ...limits(), tasks: next }).catch(() => {});
  };
  const changeParallel = (by: number) => {
    const next = Math.max(1, Math.min(8, parallel + by));
    setParallel(next);
    if (on) void plan.setParallel(next).catch(() => {});
  };
  const capsule = mode === 'goal' ? (
    <button type="button" onClick={() => setOpened((was) => !was)} aria-expanded={shown}
      className="flex w-fit items-center gap-1.5 rounded-[8px] border px-2.5 py-1 text-[12px] leading-none transition-colors"
      style={{ borderColor: 'color-mix(in oklab, var(--accent) 45%, transparent)', background: 'color-mix(in oklab, var(--accent) 10%, transparent)', color: 'var(--accent)' }}>
      <Target size={12} aria-hidden />
      <span className="font-medium">{t('plan.capsule.goal')}</span>
      <span className="text-[var(--text-muted)]">·</span>
      <span className="tabular-nums">{t('plan.capsule.plan').replace('{done}', String(summary?.done ?? 0)).replace('{total}', String(summary?.total ?? 0))}</span>
      {summary?.nextTitle ? (
        <>
          <span className="text-[var(--text-muted)]">·</span>
          <span className="max-w-[160px] truncate">{t('plan.capsule.next').replace('{title}', summary.nextTitle)}</span>
        </>
      ) : null}
    </button>
  ) : null;
  if (!shown) return capsule ? <div className="mb-2 flex justify-start px-1">{capsule}</div> : null;
  const usage = runState?.run?.usage;
  const paused = runState?.phase === 'paused';
  return (
    <div className="mb-2 flex flex-col items-start gap-1.5 px-1">
      {capsule}
      <div className="flex w-full flex-wrap items-center gap-1.5 rounded-[10px] border border-[var(--border)] bg-[var(--chat-composer-bg)] px-2 py-1.5">
        {!on ? (
          <button type="button" disabled={busy} onClick={start}
            className="flex h-7 items-center gap-1.5 rounded-[8px] px-2.5 text-[12px] font-medium leading-none text-white transition-opacity hover:opacity-90 disabled:opacity-50"
            style={{ background: 'var(--accent)' }}>
            <Play size={12} aria-hidden />{t(START_LABEL[autonomy] ?? 'plan.runStart')}
          </button>
        ) : null}
        {on ? (
          <button type="button" aria-label={paused ? t('plan.runResume') : t('plan.runPause')} disabled={busy}
            onClick={() => void act(paused ? () => plan.resume() : () => plan.pause())}
            className="flex h-7 w-7 items-center justify-center rounded-[8px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
            {paused ? <Play size={13} aria-hidden /> : <Pause size={13} aria-hidden />}
          </button>
        ) : null}
        <div className="flex h-7 items-center gap-1 rounded-[8px] px-1 text-[12px] text-[var(--text-muted)]">
          <Users size={12} aria-hidden />
          <span>{t('plan.runParallelLabel')}</span>
          <button type="button" aria-label={t('plan.less')} onClick={() => changeParallel(-1)}
            className="flex h-5 w-5 items-center justify-center rounded-[5px] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">−</button>
          <span className="w-4 text-center tabular-nums text-[var(--text)]">{on ? (runState?.parallel ?? parallel) : parallel}</span>
          <button type="button" aria-label={t('plan.more')} onClick={() => changeParallel(+1)}
            className="flex h-5 w-5 items-center justify-center rounded-[5px] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">+</button>
        </div>
        <div className="flex h-7 items-center gap-1 rounded-[8px] px-1 text-[12px] text-[var(--text-muted)]">
          <span>{t('plan.runMaxLabel')}</span>
          <button type="button" aria-label={t('plan.less')} onClick={() => changeMax(-1)}
            className="flex h-5 w-5 items-center justify-center rounded-[5px] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">−</button>
          <span className="w-5 text-center tabular-nums text-[var(--text)]">{on ? (runState?.maxTasks ?? maxTasks) : maxTasks}</span>
          <button type="button" aria-label={t('plan.more')} onClick={() => changeMax(+1)}
            className="flex h-5 w-5 items-center justify-center rounded-[5px] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">+</button>
          <span>{t('plan.runMaxUnit')}</span>
        </div>
        {!on ? (
          <button type="button" role="switch" aria-checked={dryRun} onClick={() => setDryRun((was) => !was)}
            className={`flex h-7 items-center gap-1.5 rounded-[8px] border px-2 text-[12px] leading-none transition-colors ${
              dryRun ? 'border-[var(--accent)] text-[var(--accent)]' : 'border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]'}`}>
            <Eye size={12} aria-hidden />{t('plan.runDry')}
          </button>
        ) : null}
        {on && usage ? (
          <span className="text-[11px] tabular-nums text-[var(--text-faint)]">
            {t('plan.runUsage').replace('{videos}', String(usage.videos)).replace('{tasks}', String(usage.tasks)).replace('{minutes}', String(usage.minutes))}
          </span>
        ) : null}
        <span className="ml-auto flex items-center gap-1.5">
          {on ? <span className="h-4 w-px bg-[var(--border)]" aria-hidden /> : null}
          {on ? (
            <button type="button" disabled={busy} onClick={() => void act(() => plan.stop())}
              className="flex h-7 items-center gap-1 rounded-[8px] px-2 text-[12px] font-medium leading-none text-[var(--err)] transition-colors hover:bg-[color-mix(in_oklab,var(--err)_10%,transparent)] disabled:opacity-50">
              <Square size={9} fill="currentColor" aria-hidden />{t('plan.runStop')}
            </button>
          ) : null}
        </span>
      </div>
    </div>
  );
}
