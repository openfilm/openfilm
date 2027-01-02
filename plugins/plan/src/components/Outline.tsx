/**
 * The outline, the right floating panel: the plan's tasks as a list, grouped by stage, to find
 * one on a full board and jump to it. A search, the four count chips, collapsible stage heads
 * ("v stage 2/10"), and rows of status icon, name (a flag for a milestone), type, and the ready mark; the one in
 * progress sits on a soft accent ground. A click selects the card and fits the board. Shows while `view.outline`.
 */
import React from 'react';
import { ChevronDown, Flag, Search, X } from 'lucide-react';
import { planStore, usePlanStore } from '../lib/store';
import { useWords } from '../lib/words';
import { StatusIcon } from './Legend';
import type { Plan, Task } from '../lib/types';

/** The board's column for every task (the longest path through its deps), so the list runs in the board's order. */
function columnOf(plan: Plan): Map<string, number> {
  const column = new Map<string, number>();
  /* repeat until nothing moves; a cycle cannot deepen past a pass, and check.mjs reports cycles elsewhere */
  for (let pass = 0; pass <= plan.tasks.length; pass += 1) {
    let moved = false;
    for (const task of plan.tasks) {
      const next = task.deps.length ? Math.max(...task.deps.map((dep) => (column.get(dep) ?? -1) + 1)) : 0;
      if (next !== column.get(task.id)) {
        column.set(task.id, next);
        moved = true;
      }
    }
    if (!moved) break;
  }
  return column;
}

type Only = 'all' | 'needsMe' | 'ready' | 'stuck';

export function Outline() {
  const plan = usePlanStore((s) => s.plan);
  const view = usePlanStore((s) => s.view);
  const ready = usePlanStore((s) => s.ready);
  const selection = usePlanStore((s) => s.selection);
  const t = useWords();
  const [query, setQuery] = React.useState('');
  const [only, setOnly] = React.useState<Only>('all');
  const [closed, setClosed] = React.useState<ReadonlySet<number>>(() => new Set());

  const tasks = plan?.tasks ?? [];
  const readySet = React.useMemo(() => new Set(ready.ready), [ready.ready]);
  const needle = query.trim().toLowerCase();
  const matches = (task: Task): boolean => {
    if (needle && !task.title.toLowerCase().includes(needle)) return false;
    if (only === 'needsMe') return task.status === 'review';
    if (only === 'ready') return readySet.has(task.id);
    if (only === 'stuck') return task.status === 'stuck';
    return true;
  };
  const chip = (on: boolean) =>
    `h-6 shrink-0 rounded-full px-2.5 text-[12px] transition ${on ? 'bg-[var(--primary)] text-[var(--on-primary)]' : 'bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--text)]'}`;

  if (!plan || !view.outline) return null;

  const column = columnOf(plan);
  const inOrder = tasks
    .map((task, index) => ({ task, index, column: column.get(task.id) ?? 0 }))
    .sort((a, b) => a.column - b.column || a.index - b.index);
  const counts = {
    all: tasks.length,
    needsMe: tasks.filter((task) => task.status === 'review').length,
    ready: readySet.size,
    stuck: ready.counts.stuck,
  };
  const groups = plan.stages
    .map((name, stage) => ({ name, stage, rows: inOrder.filter((row) => row.task.stage === stage) }))
    .filter((group) => group.rows.length > 0);
  const milestones = tasks.filter((task) => task.milestone).length;
  const shown = groups.reduce((n, group) => n + group.rows.filter((row) => matches(row.task)).length, 0);

  return (
    <div className="pointer-events-auto absolute bottom-[60px] right-2 top-3 z-20 flex w-[320px] flex-col overflow-hidden rounded-[12px] bg-[var(--bg-raised)] text-[var(--text)] shadow-[inset_0_0_0_1px_var(--border),var(--shadow-lg)]">
      <div className="flex shrink-0 items-center gap-1 py-2 pl-3.5 pr-2">
        <span className="text-[13px] font-medium">{t('outline.title')}</span>
        <span className="flex-1" />
        <button type="button" aria-label={t('outline.close')} onClick={() => planStore.setView({ outline: false })}
          className="flex h-7 w-7 items-center justify-center rounded-[8px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
          <X size={14} />
        </button>
      </div>
      <label className="mx-2 mb-1 flex h-8 shrink-0 items-center gap-2 rounded-lg bg-[var(--bg-hover)] px-2 text-[12.5px]">
        <Search size={13} className="shrink-0 text-[var(--text-faint)]" />
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('outline.search')}
          className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-[var(--text-faint)]" />
      </label>
      <div className="mx-2 mb-1 flex shrink-0 flex-wrap gap-1">
        <button type="button" aria-pressed={only === 'all'} onClick={() => setOnly('all')} className={chip(only === 'all')}>
          {t('outline.all')} {counts.all}
        </button>
        {counts.needsMe > 0 ? (
          <button type="button" aria-pressed={only === 'needsMe'} onClick={() => setOnly(only === 'needsMe' ? 'all' : 'needsMe')} className={chip(only === 'needsMe')}>
            {t('outline.needsMe')} {counts.needsMe}
          </button>
        ) : null}
        {counts.ready > 0 ? (
          <button type="button" aria-pressed={only === 'ready'} onClick={() => setOnly(only === 'ready' ? 'all' : 'ready')} className={chip(only === 'ready')}>
            {t('common.ready')} {counts.ready}
          </button>
        ) : null}
        {counts.stuck > 0 ? (
          <button type="button" aria-pressed={only === 'stuck'} onClick={() => setOnly(only === 'stuck' ? 'all' : 'stuck')} className={chip(only === 'stuck')}>
            {t('common.stuck')} {counts.stuck}
          </button>
        ) : null}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-1">
        {shown === 0 ? <div className="px-3 py-6 text-center text-[12px] text-[var(--text-faint)]">{t('outline.empty')}</div> : null}
        {groups.map((group) => {
          const rows = group.rows.filter((row) => matches(row.task));
          if (rows.length === 0) return null;
          const folded = closed.has(group.stage);
          const done = group.rows.filter((row) => row.task.status === 'done').length;
          return (
            <div key={group.stage}>
              <button type="button" aria-expanded={!folded} onClick={() => {
                const next = new Set(closed);
                if (folded) next.delete(group.stage); else next.add(group.stage);
                setClosed(next);
              }}
                className="flex w-full items-center gap-1 px-1.5 py-1.5 text-[12px] font-semibold text-[var(--text-muted)] transition hover:text-[var(--text)]">
                <ChevronDown size={13} className={`shrink-0 transition ${folded ? '-rotate-90' : ''}`} />
                {group.name}
                <span className="ml-auto font-medium text-[var(--text-faint)]">{done}/{group.rows.length}</span>
              </button>
              {folded ? null : rows.map(({ task }) => {
                const doing = task.status === 'doing';
                const selected = selection === task.id;
                return (
                  <button type="button" key={task.id} onClick={() => { planStore.select(task.id); planStore.fitView(); }}
                    className={`flex h-7 w-full items-center gap-2 rounded-[7px] pl-[22px] pr-1.5 text-left text-[12.5px] transition hover:bg-[var(--bg-hover)] ${doing ? 'bg-[var(--accent-soft)]' : ''} ${selected && !doing ? 'bg-[var(--bg-hover)]' : ''}`}>
                    <StatusIcon status={task.status} />
                    <span className="flex min-w-0 flex-1 items-center gap-1 truncate">
                      <span className="truncate">{task.title}</span>
                      {task.milestone ? <Flag size={12} className="shrink-0 text-[var(--warn)]" /> : null}
                    </span>
                    <span className="shrink-0 text-[11px] text-[var(--text-faint)]">{t(`cat.${task.cat}`)}</span>
                    {readySet.has(task.id) ? (
                      <span className="shrink-0 text-[10.5px] font-semibold text-[var(--accent)]">{t('common.ready')}</span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
      <div className="shrink-0 border-t border-[var(--border)] px-3.5 py-2 text-[11.5px] text-[var(--text-faint)]">
        {t('common.tasks', { n: counts.all })} · {t('common.brief')} · {t('outline.footer', { stages: plan.stages.length, milestones })}
      </div>
    </div>
  );
}
