/**
 * "To look over" — the top-left float listing what full-auto finished on another agent's yes: tasks
 * with `autoAccepted` and status done, each row Pass (clears the flag, or answers the runner while a run is live) and
 * Send back (opens the reject popover), footer Pass all. Same file also exports `FilterMenu`, the "show only" menu
 * with the eight filters and their counts, and below the fold the eight type swatches that toggle `view.catFilter`.
 *
 * `FilterMenu` has no panel slot of its own (PanelState has no slot for it): the Dock renders it inside its own Popover,
 * anchored at the "show only" chip, and passes `onClose`.
 */
import { Circle, CirclePlay, Eye, Inbox, Layers, LoaderCircle, ShieldCheck, TriangleAlert } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { CardButton, POPOVER_CHROME } from 'openfilm/studio/ui';
import { planStore, usePlanStore } from '../lib/store';
import { useWords } from '../lib/words';
import { fmtTime, subIconOf } from '../lib/run-format';
import { catStyle } from '../lib/palette';
import { CAT_KEYS } from '../lib/cats';
import type { CategoryKey, Task, ViewState } from '../lib/types';
import { PanelHead, PanelRow } from './RunPanel';

/** "To look over" (`panels.retro`): what full-auto passed on its own, oldest last, newest first. */
export function Retro() {
  const plan = usePlanStore((s) => s.plan);
  const run = usePlanStore((s) => s.run);
  const desktop = usePlanStore((s) => s.desktop);
  const t = useWords();
  const open = usePlanStore((s) => s.panels.retro);
  if (!open) return null;

  const retro = (plan?.tasks ?? []).filter((task) => task.autoAccepted && task.status === 'done');
  /* newest first: the live run's done list is chronological, so its last entries are the most recent */
  const doneIndex = new Map<string, number>((run.run?.done ?? []).map((entry, i) => [entry.task, i]));
  const rows = [...retro].sort((a, b) => (doneIndex.get(b.id) ?? -1) - (doneIndex.get(a.id) ?? -1));

  const runLive = desktop && !!run.run && (run.phase === 'running' || run.phase === 'paused' || run.phase === 'stopping');
  const openTask = (id: string) => {
    planStore.select(id);
    planStore.open('detail', { id });
  };
  const pass = (id: string) => {
    if (runLive) void planStore.answer(id, true);
    else void planStore.apply([{ op: 'set', id, field: 'autoAccepted', to: false }]);
  };
  const passAll = () => {
    if (runLive) for (const task of rows) void planStore.answer(task.id, true);
    else void planStore.apply(rows.map((task) => ({ op: 'set' as const, id: task.id, field: 'autoAccepted', to: false })));
  };
  const lineOf = (task: Task): string => {
    const last = task.evidence?.[task.evidence.length - 1];
    if (!last) return t('retro.reviewedOk');
    return [last.by ? t('retro.reviewedBy', { by: last.by }) : t('retro.reviewedOk'), fmtTime(last.at)].filter(Boolean).join(' · ');
  };

  return (
    <div className="absolute left-3 top-3 z-[22] flex w-[410px] flex-col gap-0.5 rounded-xl px-3.5 py-3 text-[12.5px] text-[var(--text)]"
      style={{ background: 'var(--bg-raised)', border: '0.5px solid var(--border)', boxShadow: '0 8px 24px -12px rgba(0,0,0,0.25), 0 1px 3px rgba(0,0,0,0.06)' }}>
      <PanelHead
        icon={<ShieldCheck size={16} className="flex-none text-[var(--warn)]" />}
        title={t('retro.title')}
        sub={t('retro.sub')}
        onClose={() => planStore.close('retro')}
        ariaLabel={t('common.close')}
      />
      <div className="mt-1 flex max-h-[60vh] flex-col gap-0.5 overflow-y-auto">
        {rows.length === 0 ? <p className="px-2 py-3 text-[12px] text-[var(--text-faint)]">{t('retro.empty')}</p> : null}
        {rows.map((task, i) => {
          const Icon = subIconOf(task.cat, task.sub);
          return (
            <PanelRow key={task.id}
              tone={i === 0 ? 'review' : undefined}
              icon={<Icon size={14} />}
              title={task.title}
              sub={lineOf(task)}
              onClick={() => openTask(task.id)}
              right={(
                <>
                  <span role="button" tabIndex={0} onClick={(e) => { e.stopPropagation(); pass(task.id); }}>{t('retro.pass')}</span>
                  <span role="button" tabIndex={0} onClick={(e) => { e.stopPropagation(); planStore.open('reject', { id: task.id }); }}>{t('retro.sendBack')}</span>
                </>
              )} />
          );
        })}
      </div>
      <div className="mt-2 flex items-center gap-2 border-t border-[var(--border)] pt-2.5">
        <span className="min-w-0 flex-1 text-[11.5px] text-[var(--text-faint)]">{t('retro.foot')}</span>
        {rows.length > 0 ? <CardButton weight="secondary" onClick={passAll}>{t('retro.passAll')}</CardButton> : null}
      </div>
    </div>
  );
}

/* ── the "show only" menu ── */

const FILTER_ROWS: { key: ViewState['filter']; icon: LucideIcon; tone?: 'accent' | 'warn' | 'err' }[] = [
  { key: 'all', icon: Layers },
  { key: 'ready', icon: CirclePlay, tone: 'accent' },
  { key: 'doing', icon: LoaderCircle },
  { key: 'review', icon: Eye },
  { key: 'stuck', icon: TriangleAlert, tone: 'err' },
  { key: 'retro', icon: ShieldCheck, tone: 'warn' },
  { key: 'blocked', icon: Circle },
  { key: 'proposed', icon: Inbox },
];

/** The menu card only: the Dock anchors it at its "show only" chip inside its own Popover. */
export function FilterMenu({ onClose }: { onClose?: () => void }) {
  const t = useWords();
  const view = usePlanStore((s) => s.view);
  const ready = usePlanStore((s) => s.ready);
  const plan = usePlanStore((s) => s.plan);
  const filter = view.filter;
  const catFilter = view.catFilter;
  const tasks = plan?.tasks ?? [];
  const counts: Record<ViewState['filter'], number> = {
    all: tasks.length,
    ready: ready.ready.length,
    doing: ready.counts.doing,
    review: ready.counts.review,
    stuck: ready.counts.stuck,
    retro: ready.counts.retro,
    blocked: Object.keys(ready.blockedBy).length,
    proposed: ready.counts.proposed,
  };
  const pick = (key: ViewState['filter']) => {
    planStore.setView({ filter: filter === key ? 'all' : key });
    onClose?.();
  };
  const toggleCat = (cat: CategoryKey) => {
    planStore.setView({ catFilter: catFilter.includes(cat) ? catFilter.filter((c) => c !== cat) : [...catFilter, cat] });
  };

  return (
    <div style={POPOVER_CHROME} className="w-[250px] py-2 text-[13px] text-[var(--text)]" role="menu" aria-label={t('filter.title')}>
      <div className="px-2.5 pb-1 pt-0.5 text-[11px] font-semibold text-[var(--text-faint)]">{t('filter.title')}</div>
      {FILTER_ROWS.map(({ key, icon: Icon, tone }) => {
        const on = filter === key;
        const ink = tone === 'accent' ? 'text-[var(--accent)]' : tone === 'warn' ? 'text-[var(--warn)]' : tone === 'err' ? 'text-[var(--err)]' : 'text-[var(--text-muted)]';
        return (
          <button key={key} type="button" role="menuitemradio" aria-checked={on} onClick={() => pick(key)}
            className={`flex h-[28px] w-full items-center gap-2 rounded-[7px] px-2.5 text-left text-[13px] transition hover:bg-[var(--bg-hover)] ${on ? 'bg-[var(--accent-soft)]' : ''}`}>
            <Icon size={15} className={`flex-none ${ink}`} />
            <span className="min-w-0 flex-1 truncate">{t(`filter.${key}`)}</span>
            <span className="flex-none text-[12px] tabular-nums text-[var(--text-faint)]">{counts[key]}</span>
          </button>
        );
      })}
      <div className="mx-2.5 my-1.5 border-t border-[var(--border)]" />
      <div className="px-2.5 pb-1 pt-0.5 text-[11px] font-semibold text-[var(--text-faint)]">{t('filter.byCat')}</div>
      <div className="grid grid-cols-2 gap-x-2 px-1.5 pb-1">
        {CAT_KEYS.map((cat) => {
          const on = catFilter.includes(cat);
          return (
            <button key={cat} type="button" aria-pressed={on} onClick={() => toggleCat(cat)} style={catStyle(cat)}
              className={`flex h-7 items-center gap-1.5 rounded-[7px] px-1.5 text-left text-[12.5px] text-[var(--text)] transition ${on ? 'font-medium' : 'hover:bg-[var(--bg-hover)]'}`}>
              <span aria-hidden className="h-[11px] w-[11px] flex-none rounded-[3px]"
                style={{ background: 'var(--pc2)', boxShadow: 'inset -3px 0 0 var(--pc4), inset 0 0 0 1px color-mix(in srgb, var(--pc4) 40%, transparent)' }} />
              <span className="min-w-0 flex-1 truncate">{t(`cat.${cat}`)}</span>
              {on ? <Circle size={11} className="flex-none text-[var(--pc4)]" fill="var(--pc4)" /> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
