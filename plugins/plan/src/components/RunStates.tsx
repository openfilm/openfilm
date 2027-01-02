/**
 * The run's three states around the board, all rendered by one component the
 * Workbench mounts:
 *
 * - the dry-run sheet — a top-left float showing the order a dry run worked out, numbered, parallel steps on one line
 *   with "∥", the stop-at-human step pale amber with ⏸ for its number; Cancel dismisses, Start starts the real run;
 * - the emergency-stop confirmation — a `ConfirmDialog danger` (red square, "stop every agent right now?", the aside
 *   "don't ask next time"), confirming through `store.stop()`;
 * - the stopped notice — one line at the top (Stopped + the reason's sentence + view this run), dismissed by the
 *   person or by the next run.
 *
 * It also opens the run panel once as a run starts (tracked by the run's id so a person who closed
 * it again is not re-opened for the same run), stepping the presence panel aside.
 *
 * The dry-run sheet shows when the runner sent a dry run (`run.run.dryRun` set) with `dryRunOnly` while idle — the
 * real run replaces it. The "don't ask again" choice is kept in localStorage `openfilm.plan.emergencyAsk` until the
 * settings grow a proper place.
 */
import React from 'react';
import { BellRing, CircleCheck, Eye, Pause, Play, Square, TriangleAlert, X } from 'lucide-react';
import { ConfirmDialog, CardButton } from 'openfilm/studio/ui';
import { usePlanStore } from '../lib/store';
import { useWords } from '../lib/words';
import { fmtMoney, stopReasonKey, subIconOf } from '../lib/run-format';
import type { PlanStore, Words } from '../lib/store-api';
import type { Task } from '../lib/types';

const EMERGENCY_ASK_KEY = 'openfilm.plan.emergencyAsk';

/** The mock's checkbox: a small square, green with a check when on, an inset ring when off. */
export function CheckFlag({ checked, onChange, label }: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: React.ReactNode;
}) {
  return (
    <button type="button" role="checkbox" aria-checked={checked} onClick={() => onChange(!checked)}
      className="flex items-center gap-2 text-left text-[12.5px] text-[var(--text-muted)]">
      <span aria-hidden className={`flex h-[15px] w-[15px] flex-none items-center justify-center rounded-[4px] text-[11px] leading-none ${
        checked ? 'bg-[var(--ok)] text-white' : 'text-transparent shadow-[inset_0_0_0_1.5px_var(--border-strong)]'}`}>
        ✓
      </span>
      {label}
    </button>
  );
}

/** The flag on a dry-run step whose task would stop the run waiting for the person. */
const stopsForHuman = (task: Task): boolean => !!task.review && task.blocksDownstream !== false;

/** How many of the dry run's steps end at a human node (the sheet's "will ask you N times"). */
const humanStops = (groups: string[][], tasks: Task[]): number =>
  groups.filter((group) => group.some((id) => {
    const task = tasks.find((candidate) => candidate.id === id);
    return task ? stopsForHuman(task) : false;
  })).length;

/** Step rows of the dry-run sheet: one row per group, parallel tasks on one shared line. */
function DryStep({ index, group, store, t }: {
  index: number;
  group: string[];
  store: PlanStore;
  t: Words;
}) {
  const tasks = group.map((id) => store.plan?.tasks.find((task) => task.id === id)).filter((task): task is Task => !!task);
  if (tasks.length === 0) return null;
  const first = tasks[0]!;
  const human = tasks.some(stopsForHuman);
  const doing = tasks.some((task) => task.status === 'doing');
  const tone = human ? 'stop' : doing ? 'doing' : '';
  const Icon = subIconOf(first.cat, first.sub);
  let sub: string;
  if (human) sub = t('runStates.humanRow');
  else if (tasks.length > 1) sub = t('runStates.parallelSub');
  else if (doing) sub = t('runStates.doingRow', { agent: first.by ?? '' });
  else {
    const undoneDep = first.deps.map((id) => store.plan?.tasks.find((task) => task.id === id)).find((dep) => dep && dep.status !== 'done');
    sub = undoneDep ? t('common.blocked', { task: undoneDep.title }) : t('common.ready');
  }
  return (
    <div className={`flex items-center gap-2 rounded-lg px-1.5 py-1.5 ${tone === 'doing' ? 'bg-[var(--accent-soft)]' : ''}`}
      style={tone === 'stop' ? { background: 'color-mix(in srgb, var(--warn) 12%, transparent)' } : undefined}>
      <span className={`flex h-5 w-5 flex-none items-center justify-center rounded-full text-[11px] font-semibold ${
        tone === 'doing' ? 'bg-[color-mix(in_srgb,var(--accent)_18%,transparent)] text-[var(--accent)]' : 'bg-[var(--bg-field)] text-[var(--text-muted)]'}`}>
        {human ? <Pause size={11} className="text-[var(--warn)]" /> : index}
      </span>
      {human
        ? <TriangleAlert size={14} className="flex-none text-[var(--warn)]" />
        : <Icon size={14} className={`flex-none ${tone === 'doing' ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'}`} />}
      <span className="min-w-0 flex-1">
        <b className="block truncate text-[12.5px] font-semibold text-[var(--text)]">
          {tasks.map((task) => task.title).join(' ∥ ')}
        </b>
        <span className="block truncate text-[11px] text-[var(--text-faint)]">{sub}</span>
      </span>
    </div>
  );
}

/** Dry-run sheet, emergency-stop confirmation, stopped notice — the board's run states. */
export function RunStates() {
  const store = usePlanStore();
  const t = useWords();
  const run = store.run;
  const current = run.run;
  const runId = current?.id ?? null;
  /* the runner's own expectations of this run; present once the runner has worked a dry run out */
  const estimate = current?.estimate ?? null;

  /* dry-run sheet: the runner sent a dry run, we are idle, the person has not dismissed it */
  const [sheetGone, setSheetGone] = React.useState(false);
  React.useEffect(() => { setSheetGone(false); }, [runId]);
  const showSheet = !!(current?.dryRun?.length && run.dryRunOnly && run.phase === 'idle' && !sheetGone);

  /* emergency confirm: the person may have asked not to be asked again */
  const [askAgain, setAskAgain] = React.useState(false);
  const emergencyOpen = store.panels.emergency;
  React.useEffect(() => {
    if (!emergencyOpen) return;
    let skip = false;
    try { skip = localStorage.getItem(EMERGENCY_ASK_KEY) === 'skip'; } catch { /* no storage: keep asking */ }
    if (skip) {
      void store.stop();
      store.close('emergency');
    }
  }, [emergencyOpen]);

  /* stopped notice: back on with every new run */
  const [noticeGone, setNoticeGone] = React.useState(false);
  const phase = run.phase;
  React.useEffect(() => { setNoticeGone(false); }, [runId, phase]);
  const showNotice = phase === 'stopped' && !noticeGone;

  /* a run that starts opens the run panel by itself — while it runs you can always look:
     once per run, so a person who closed it again is not dragged back while the same run goes; the presence
     panel shares the right edge with the run panel, so it steps aside */
  const runPanelShown = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (run.phase === 'idle') {
      runPanelShown.current = null;
      return;
    }
    if (!current || runPanelShown.current === current.id) return;
    if (run.phase === 'running' || run.phase === 'paused' || run.phase === 'stopping') {
      runPanelShown.current = current.id;
      if (!store.panels.run) {
        store.open('run', true);
        store.close('presence');
      }
    }
  }, [run.phase, current, store]);

  if (!showSheet && !emergencyOpen && !showNotice) return null;

  const startForReal = () => {
    if (!current) return;
    setSheetGone(true);
    void store.runPlan({ mode: current.mode, parallel: run.parallel, maxTasks: run.maxTasks, dryRun: false, limits: current.limits });
  };
  const confirmStop = () => {
    if (askAgain) {
      try { localStorage.setItem(EMERGENCY_ASK_KEY, 'skip'); } catch { /* no storage: ask next time */ }
    }
    store.close('emergency');
    void store.stop();
  };
  const stopIcon = current?.stopReason === 'emergency'
    ? <Square size={13} fill="currentColor" className="text-[var(--err)]" />
    : current?.stopReason === 'failed'
      ? <TriangleAlert size={15} className="text-[var(--err)]" />
      : <CircleCheck size={15} className="text-[var(--ok)]" />;

  return (
    <>
      {/* dry run only — the dry run's order, top-left over the board */}
      {showSheet ? (
        <div className="absolute left-3 top-3 z-[22] flex w-[312px] flex-col gap-1 rounded-xl px-3 py-2.5 text-[12.5px] text-[var(--text)]"
          style={{ background: 'var(--bg-raised)', border: '0.5px solid var(--border)', boxShadow: '0 8px 24px -12px rgba(0,0,0,0.25), 0 1px 3px rgba(0,0,0,0.06)' }}>
          <div className="mb-1.5 flex items-center gap-2 text-[13px]">
            <Eye size={16} className="flex-none text-[var(--text-muted)]" />
            <b className="font-semibold">{t('runStates.sheetTitle')}</b>
            <span className="min-w-0 truncate text-[12px] text-[var(--text-faint)]">{t('runStates.sheetSub')}</span>
          </div>
          {(current?.dryRun ?? []).map((group, i) => (
            <DryStep key={group.join('|')} index={i + 1} group={group} store={store} t={t} />
          ))}
          <div className="mt-1.5 flex items-center gap-1.5 text-[11.5px] text-[var(--text-faint)]">
            <BellRing size={13} className="flex-none" />
            <span className="min-w-0 flex-1">
              {t('runStates.sheetFoot', { n: estimate ? estimate.asks : humanStops(current?.dryRun ?? [], store.plan?.tasks ?? []) })}
              {estimate ? ` · ${t('runStates.estimate', { minutes: estimate.minutes, cost: fmtMoney(estimate.cost) })}` : ''}
            </span>
          </div>
          <div className="mt-1 flex items-center justify-end gap-2">
            <CardButton weight="secondary" onClick={() => setSheetGone(true)}>{t('common.cancel')}</CardButton>
            <CardButton weight="primary" onClick={startForReal}>
              <Play size={13} />
              {t('runStates.start')}
            </CardButton>
          </div>
        </div>
      ) : null}

      {/* emergency confirm — ConfirmDialog danger, red square, the "don't ask again" aside */}
      <ConfirmDialog
        open={emergencyOpen}
        danger
        title={t('runStates.emergencyTitle')}
        description={t('runStates.emergencyBody', { n: current?.workers.length ?? 0 })}
        aside={<CheckFlag checked={askAgain} onChange={setAskAgain} label={t('runStates.emergencyAside')} />}
        cancelLabel={t('runStates.emergencyCancel')}
        confirmLabel={t('runStates.emergencyConfirm')}
        onCancel={() => store.close('emergency')}
        onConfirm={confirmStop}
      >
        {/* ConfirmDialog has no icon slot; the red square rides in as its children, above the buttons */}
        <span className="flex h-10 w-10 items-center justify-center rounded-xl text-[var(--err)]"
          style={{ background: 'color-mix(in srgb, var(--err) 14%, transparent)' }}>
          <Square size={20} fill="currentColor" />
        </span>
      </ConfirmDialog>

      {/* after the stop — one line at the top until the person dismisses it or the next run begins */}
      {showNotice ? (
        <div className="absolute left-[calc((100%_-_var(--plan-right,0px))/2)] top-3 z-[22] flex max-w-[min(90%,720px)] -translate-x-1/2 items-center gap-2 rounded-[10px] py-2 pl-3 pr-2 text-[12.5px] text-[var(--text-muted)]"
          style={{ background: 'var(--bg-raised)', boxShadow: '0 0 0 1px var(--border), 0 8px 24px -12px rgba(0,0,0,.35)' }}>
          {stopIcon}
          <b className="flex-none font-semibold text-[var(--text)]">{t('runStates.stoppedTitle')}</b>
          <span className="min-w-0 truncate">{current?.stopReason ? t(stopReasonKey(current)) : t('runStates.stoppedDefault')}</span>
          <button type="button" onClick={() => { store.open('run', true); store.close('presence'); }}
            className="flex-none text-[12px] font-medium text-[var(--accent)] hover:underline">
            {t('runStates.viewRun')}
          </button>
          <button type="button" aria-label={t('common.close')} onClick={() => setNoticeGone(true)}
            className="flex h-6 w-6 flex-none items-center justify-center rounded-md text-[var(--text-faint)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
            <X size={14} />
          </button>
        </div>
      ) : null}
    </>
  );
}
