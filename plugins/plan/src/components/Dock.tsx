/**
 * The floating bar at the board's foot, both of its states. At ease: the progress ring, the next step and the count
 * chips at its left, the actions at its right, only the task button solid. While a run is going: the left half
 * becomes the run line (spinner, done of the cap, clock, spent) with pause and the red emergency stop beside it —
 * no other action, fit-the-window lives in the zoom menu at the right corner bar. The run line is a button that
 * opens the run panel (the run is always at hand while it goes); the retro chip turns the board's retro filter on
 * and opens the "show only" menu in a popover above itself. The bar is a size container with an explicit width that
 * stays clear of the two corner bars and follows the board aside for a right panel; when the room gets tight its
 * content hides step by step — first the next task's name, then the chips' words, then the run clock and spend,
 * then the buttons' labels — icons, counts and tooltips stay. Sizes and classes follow the canvas BottomToolbar's
 * (chrome.tsx `BAR`).
 */
import React from 'react';
import {
  Clock, Download, Eye, History, Layers, LayoutTemplate, LoaderCircle, Pause, Play, Plus, Scan, Shrink,
  Square, TriangleAlert, Wallet, Zap,
} from 'lucide-react';
import { Popover, Tooltip } from 'openfilm/studio/ui';
import { planStore, usePlanStore } from '../lib/store';
import { useWords } from '../lib/words';
import { fmtElapsed, fmtMoney } from '../lib/run-format';
import { FilterMenu } from './Retro';

/** the toolbar button, the canvas's `BAR` with a label beside the icon */
const BAR = 'flex h-10 items-center justify-center gap-1.5 rounded-[10px] px-2.5 text-[12.5px] font-medium text-[var(--text)] transition hover:bg-[var(--bg-hover)]';
/** the toolbar's icon-only buttons, the canvas's `BAR` shape */
const BAR_ICON = 'flex h-10 w-10 items-center justify-center rounded-[10px] text-[var(--text)] transition hover:bg-[var(--bg-hover)]';
/** the one solid button: the task button */
const BAR_PRIMARY = 'flex h-10 items-center justify-center gap-1.5 rounded-[10px] bg-[var(--primary)] px-2.5 text-[12.5px] font-medium text-[var(--on-primary)]';
/** a group line, the canvas's `BAR_LINE` */
const SEP = <span className="mx-1 h-5 w-px shrink-0 bg-[var(--dock-line)]" />;
/** the stat line's icons, the mock's 14px */
const ICON = { size: 14, strokeWidth: 1.75 } as const;
const BUTTON_ICON = { size: 20, strokeWidth: 1.75 } as const;

/** A chip in the stat line: a small count and its word, in the state's colour, clicking to filter the board by it.
    The word hides first when the bar runs out of room (the count and the icon stay). */
function Chip({ count, textClass, icon, word, on }: {
  count: number;
  textClass: string;
  icon: React.ReactNode;
  word: string;
  on: () => void;
}) {
  if (count <= 0) return null;
  return (
    <button type="button" onClick={on}
      className={`inline-flex h-5 items-center gap-1 rounded-[6px] bg-[var(--bg-field)] px-2 text-[11.5px] transition hover:bg-[var(--bg-hover)] ${textClass}`}>
      {icon}
      {count} <span className="@max-[920px]:hidden">{word}</span>
    </button>
  );
}

/** The progress ring at the dock's left, the mock's: 22px, r 9, a 3px arc from `--accent` over a faint rail. */
function Ring({ done, total }: { done: number; total: number }) {
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  const r = 9;
  const c = 2 * Math.PI * r;
  return (
    <span className="relative grid h-[22px] w-[22px] shrink-0 place-items-center">
      <svg viewBox="0 0 22 22" className="absolute inset-0 h-full w-full -rotate-90">
        <circle cx="11" cy="11" r={r} fill="none" strokeWidth="3" stroke="color-mix(in srgb, var(--text) 14%, transparent)" />
        <circle cx="11" cy="11" r={r} fill="none" strokeWidth="3" strokeLinecap="round" stroke="var(--accent)"
          strokeDasharray={`${(c * pct) / 100} ${c}`} />
      </svg>
    </span>
  );
}

export function Dock() {
  const t = useWords();
  const plan = usePlanStore((s) => s.plan);
  const ready = usePlanStore((s) => s.ready);
  const view = usePlanStore((s) => s.view);
  const run = usePlanStore((s) => s.run);
  const panels = usePlanStore((s) => s.panels);
  /* the "show only" menu: a popover of the Dock's own — the store's panel state has no slot for it, so it lives here */
  const [filterOpen, setFilterOpen] = React.useState(false);
  /* the clock ticks while a run is going: re-render once a second so the elapsed time moves */
  const [, setTick] = React.useState(0);
  React.useEffect(() => {
    if (run.phase === 'idle' || !run.run) return undefined;
    const timer = window.setInterval(() => setTick((n) => n + 1), 1000);
    return () => window.clearInterval(timer);
  }, [run.phase, run.run]);

  if (!plan) return null;

  const running = run.phase !== 'idle';
  const paused = run.phase === 'paused';
  const stopping = run.phase === 'stopping';
  const nextTask = ready.next ? plan.tasks.find((task) => task.id === ready.next) : null;

  const statLine = 'inline-flex h-10 items-center gap-[7px] text-[12.5px] text-[var(--text-muted)]';

  return (
    <div className="pointer-events-none absolute bottom-3 left-[calc(50%_-_55px_-_var(--plan-right,0px)/2)] z-20 flex w-[calc(100%_-_302px_-_var(--plan-right,0px))] min-w-[300px] -translate-x-1/2 items-center justify-center @container">
      <div className="pointer-events-auto flex max-w-full items-center gap-0.5 overflow-hidden whitespace-nowrap rounded-[14px] border-[0.5px] !border-[var(--dock-line)] bg-[var(--bg-raised)] p-1.5 shadow-[0_8px_24px_-12px_rgba(0,0,0,0.5)]">
        {running ? (
          <>
            {/* the run line opens the run panel (the run is always at hand while the run goes);
                the run and the presence panel share the right edge, so opening one steps the other aside */}
            <Tooltip label={t('run.title')} side="top">
              <button type="button" aria-label={t('run.title')} aria-pressed={panels.run}
                onClick={() => { planStore.open('run', true); planStore.close('presence'); }}
                className={`${statLine} rounded-[10px] px-2.5 font-semibold text-[var(--text)] transition hover:bg-[var(--bg-hover)]`}>
                <LoaderCircle {...ICON} className="shrink-0 animate-spin text-[var(--text-muted)]" />
                {t('dock.running')}
                {run.run ? (
                  <>
                    <b className="font-semibold">{run.run.usage.tasks}/{run.maxTasks}</b>
                    <span className="@max-[880px]:hidden inline-flex items-center gap-[7px]">
                      <span>·</span>
                      <Clock {...ICON} className="shrink-0" />
                      {fmtElapsed(run.run.startedAt, Date.now())}
                      <span>·</span>
                      <Wallet {...ICON} className="shrink-0" />
                      {t('dock.spent', { n: fmtMoney(run.run.usage.spent) })}
                    </span>
                  </>
                ) : null}
              </button>
            </Tooltip>
            {SEP}
            <Tooltip label={paused ? t('dock.resume') : t('dock.pause')} side="top">
              <button type="button" aria-label={paused ? t('dock.resume') : t('dock.pause')} disabled={stopping}
                onClick={() => (paused ? void planStore.resume() : void planStore.pause())} className={BAR_ICON}>
                {paused ? <Play {...BUTTON_ICON} /> : <Pause {...BUTTON_ICON} />}
              </button>
            </Tooltip>
            {/* the emergency stop asks first (RunStates renders the ConfirmDialog at panels.emergency); always visible while running */}
            <Tooltip label={t('dock.emergency')} side="top">
              <button type="button" aria-label={t('dock.emergency')} onClick={() => planStore.open('emergency')}
                className={`${BAR_ICON} text-[var(--err)] hover:bg-[var(--bg-hover)]`}>
                <Square {...BUTTON_ICON} />
              </button>
            </Tooltip>
          </>
        ) : (
          <>
            <span className={`${statLine} pl-2 pr-1`}>
              <Ring done={ready.progress.done} total={ready.progress.total} />
              <b className="font-semibold text-[var(--text)]">{t('common.of', { done: ready.progress.done, total: ready.progress.total })}</b>
              {nextTask ? (
                <span>·</span>
              ) : null}
            </span>
            {nextTask ? (
              <Tooltip label={t('common.next')} side="top">
                <button type="button" aria-label={`${t('common.next')} ${nextTask.title}`}
                  onClick={() => { planStore.select(nextTask.id); planStore.open('detail', { id: nextTask.id }); }}
                  className={`${statLine} rounded-[10px] px-1.5 transition hover:bg-[var(--bg-hover)]`}>
                  <Zap {...ICON} className="shrink-0" />
                  {t('common.next')}
                  <b className="max-w-[160px] truncate font-semibold text-[var(--text)] @max-[1000px]:hidden">{nextTask.title}</b>
                </button>
              </Tooltip>
            ) : null}
            <span className="inline-flex h-10 items-center gap-1 pr-1.5">
              <Chip count={ready.counts.stuck} textClass="text-[var(--err)]" icon={<TriangleAlert size={13} strokeWidth={1.75} />}
                word={t('common.stuck')} on={() => planStore.setView({ filter: view.filter === 'stuck' ? 'all' : 'stuck' })} />
              <Chip count={ready.counts.review} textClass="text-[var(--warn)]" icon={<Eye size={13} strokeWidth={1.75} />}
                word={t('common.reviewPending')} on={() => planStore.setView({ filter: view.filter === 'review' ? 'all' : 'review' })} />
              {/* the retro chip filters the board and opens the "show only" menu above itself (the menu's home) */}
              {ready.counts.retro > 0 ? (
                <Popover open={filterOpen} onOpenChange={setFilterOpen} placement="top" align="end"
                  trigger={(
                    <Chip count={ready.counts.retro} textClass="text-[var(--warn)]" icon={<History size={13} strokeWidth={1.75} />}
                      word={t('common.retro')}
                      on={() => {
                        planStore.setView({ filter: view.filter === 'retro' ? 'all' : 'retro' });
                        setFilterOpen(true);
                      }} />
                  )}>
                  <FilterMenu onClose={() => setFilterOpen(false)} />
                </Popover>
              ) : null}
            </span>
            {SEP}
            <Tooltip label={t('dock.template')} side="top">
              <button type="button" aria-label={t('dock.template')} onClick={() => planStore.open('template')} className={BAR}>
                <LayoutTemplate {...BUTTON_ICON} />
                <span className="@max-[840px]:hidden">{t('dock.template')}</span>
              </button>
            </Tooltip>
            <Tooltip label={view.collapsed ? t('dock.expand') : t('dock.collapse')} side="top">
              <button type="button" aria-label={view.collapsed ? t('dock.expand') : t('dock.collapse')}
                onClick={() => planStore.setView({ collapsed: !view.collapsed })} className={BAR}>
                {view.collapsed ? <Layers {...BUTTON_ICON} /> : <Shrink {...BUTTON_ICON} />}
                <span className="@max-[840px]:hidden">{view.collapsed ? t('dock.expand') : t('dock.collapse')}</span>
              </button>
            </Tooltip>
            <Tooltip label={t('dock.fit')} side="top">
              <button type="button" aria-label={t('dock.fit')} onClick={() => planStore.fitView()} className={BAR}>
                <Scan {...BUTTON_ICON} />
                <span className="@max-[840px]:hidden">{t('dock.fit')}</span>
              </button>
            </Tooltip>
            {SEP}
            <Tooltip label={t('dock.export')} side="top">
              <button type="button" aria-label={t('dock.export')} onClick={() => planStore.open('export')} className={BAR}>
                <Download {...BUTTON_ICON} />
                <span className="@max-[840px]:hidden">{t('dock.export')}</span>
              </button>
            </Tooltip>
            <Tooltip label={t('dock.task')} side="top">
              <button type="button" aria-label={t('dock.task')} onClick={() => planStore.open('form', { id: null })} className={BAR_PRIMARY}>
                <Plus {...BUTTON_ICON} />
                {t('dock.task')}
              </button>
            </Tooltip>
          </>
        )}
      </div>
    </div>
  );
}
