/**
 * The chat's two-way mode switch (quick edit | goal) and, beside it, how far the agent goes on its own (how far to ask ▾:
 * one step at a time / to the next person's node / in parallel / full auto), under the composer. The plan
 * file's `mode` and `autonomy` are the only source of truth: both are written through the app's `plan:set-mode` IPC,
 * whose handler runs the plan plugin's own apply on disk. Picking full auto opens the full-auto
 * warning first (AutonomyWarning); until it is confirmed, the switch stays where it was. Nothing here without a
 * project: where no project is open the switch does not draw at all.
 *
 * In a plain browser (no app around) there is no runner and no IPC: it hides itself there too.
 */
import React from 'react';
import { Shield, SlidersHorizontal, Target, Zap } from 'lucide-react';
import { MenuSelect } from 'openfilm/studio-ui/components/MenuSelect.tsx';
import { app, type Project } from '../app-bridge';
import type { PlanRunState, PlanSummary } from '../lib/desktop-bridge';
import { useT } from '@/i18n';
import { AutonomyWarning } from './AutonomyWarning';

/** The chat's side of the plan: this project's mode and counts, and the run's state as the app tells it. */
export interface PlanChat {
  project: Project | null;
  summary: PlanSummary | null;
  run: PlanRunState | null;
  /** Write the plan file's mode and/or autonomy (the app applies it with the plugin's own rules). */
  setMode(patch: { mode?: 'quick' | 'goal'; autonomy?: 'step' | 'human' | 'parallel' | 'auto' }): Promise<void>;
  /** Read the summary again now. */
  refresh(): void;
}

/**
 * The plan's state for one mount of a composer: the project shown, its plan summary (the capsule's counts and the
 * mode), and the run's state as the runner tells it. The summary is read again every few seconds (the board's own
 * writes — the page's, an agent's, a command's — say nothing to the chat), the run's state is pushed.
 */
export function usePlanChat(): PlanChat {
  const [project, setProject] = React.useState<Project | null>(null);
  const [summary, setSummary] = React.useState<PlanSummary | null>(null);
  const [run, setRun] = React.useState<PlanRunState | null>(null);
  const plan = app?.plan ?? null;
  React.useEffect(() => {
    /* nothing of the plan without the app's plan bridge: the controls stay hidden, and nothing here asks the rest of
       the bridge for it (a bench that mounts the chat over a stub — the UI tests — has no hello to give a project) */
    if (!plan || typeof app?.hello !== 'function' || typeof app.onProject !== 'function') return undefined;
    let alive = true;
    void app.hello().then((h) => { if (alive) setProject(h.project); }).catch(() => {});
    const stop = app.onProject((p) => setProject(p));
    return () => { alive = false; stop(); };
  }, [plan]);
  const refresh = React.useCallback(() => {
    if (!project?.id || !plan?.summary) { setSummary(null); return; }
    void plan.summary(project.id).then((s) => setSummary(s)).catch(() => setSummary(null));
  }, [project, plan]);
  React.useEffect(() => {
    if (!project?.id || !plan?.summary) { setSummary(null); return; }
    refresh();
    const timer = setInterval(refresh, 5000);
    return () => clearInterval(timer);
  }, [project, plan, refresh]);
  React.useEffect(() => (plan ? plan.onState((state) => setRun(state)) : undefined), [plan]);
  const setMode = React.useCallback(async (patch: { mode?: 'quick' | 'goal'; autonomy?: 'step' | 'human' | 'parallel' | 'auto' }) => {
    if (!project?.id || !plan?.setMode) return;
    try {
      await plan.setMode({ project: project.id, ...patch });
    } catch (error) {
      /* the write did not land (no plan file, the file said no): the switch stays where it was, and the reason is
         told rather than swallowed — a broken link must be findable */
      console.warn('[plan] setMode did not land', error);
    }
    refresh();
  }, [project, plan, refresh]);
  return { project, summary, run, setMode, refresh };
}

const AUTONOMIES = ['step', 'human', 'parallel', 'auto'] as const;
type Autonomy = (typeof AUTONOMIES)[number];

/**
 * The mode switch and the autonomy menu, one row under the composer's words (the mock's bottom row). Reads the plan
 * file through `usePlanChat`; with no project, no app, or no plan file yet, nothing is drawn.
 */
export function PlanModeSwitch() {
  const t = useT();
  const { project, summary, setMode } = usePlanChat();
  const [warning, setWarning] = React.useState(false);
  const plan = app?.plan ?? null;
  if (!project?.id || !plan || summary === null || summary.ok === false) return null;
  const mode = summary.mode ?? 'quick';
  const autonomy = (AUTONOMIES as readonly string[]).includes(summary.autonomy ?? '') ? (summary.autonomy as Autonomy) : 'step';
  const segment = (value: 'quick' | 'goal', icon: React.ReactNode, label: string) => (
    <button type="button" aria-pressed={mode === value} onClick={() => { if (mode !== value) void setMode({ mode: value }); }}
      className={`flex h-[26px] items-center gap-1 rounded-[8px] px-2 text-[12px] leading-none transition-colors duration-150 ${
        mode === value ? 'bg-[var(--bg-hover)] text-[var(--text)]' : 'text-[var(--text-muted)] hover:text-[var(--text)]'}`}>
      {icon}<span data-plan-mode-label>{label}</span>
    </button>
  );
  return (
    <>
      <div role="group" data-plan-mode="" aria-label={t('plan.modeLabel')} className="flex items-center gap-0.5">
        {segment('quick', <Zap size={12} aria-hidden />, t('plan.modeQuick'))}
        {segment('goal', <Target size={12} aria-hidden />, t('plan.modeGoal'))}
      </div>
      <div data-plan-autonomy="" className={autonomy === 'auto'
        ? '[&>button]:border-[var(--err)] [&>button]:text-[var(--err)] [&>button]:hover:border-[var(--err)]'
        : undefined}>
        <MenuSelect
          label={t('plan.autonomyLabel')}
          value={autonomy}
          size="xs"
          prefix={autonomy === 'auto' ? <Shield size={11} aria-hidden /> : <SlidersHorizontal size={11} aria-hidden />}
          groups={[{
            choices: AUTONOMIES.map((value) => ({
              value,
              label: t(`plan.autonomy.${value}`),
              shown: `${t('plan.autonomyLabel')} · ${t(`plan.autonomy.${value}`)}`,
            })),
          }]}
          onPick={(value) => {
            if (value === 'auto') { setWarning(true); return; }
            void setMode({ autonomy: value as Autonomy });
          }}
        />
      </div>
      <AutonomyWarning open={warning} onCancel={() => setWarning(false)} onConfirm={() => { setWarning(false); void setMode({ autonomy: 'auto' }); }} />
    </>
  );
}
