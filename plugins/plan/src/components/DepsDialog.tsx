/**
 * Add dependencies (panels.deps): a menu-like card of the plan's other tasks, grouped by type,
 * each row a checkbox + name + its state at the right. A row that would close a loop shows the ban mark and cannot be
 * picked, and one line under the list says why. OK saves the difference as `addDep` / `removeDep` ops (`from` the
 * dependency, `to` this task: it starts only when they are done). Opened from the task form for a task not saved yet,
 * there is no task to apply ops to: the card edits the form's draft instead (`useFormDraft` — the form's state), and
 * the form's own save carries the dependencies onto the plan.
 */
import * as React from 'react';
import { Ban, Check, Search, TriangleAlert } from 'lucide-react';
import { planStore, usePlanStore, useTask } from '../lib/store';
import { useWords } from '../lib/words';
import { CATS } from '../lib/cats';
import { wouldCycle } from '../lib/task-fields';
import { Btn, FloatCard, iconOf } from './task-ui';
import { useFormDraft } from './TaskForm';
import type { Task } from '../lib/types';

export function DepsDialog() {
  const plan = usePlanStore((s) => s.plan);
  const panel = usePlanStore((s) => s.panels.deps);
  const task = useTask(panel?.id ?? null);
  const draft = useFormDraft(panel?.id ?? null);
  if (!panel || !plan || (!task && !draft)) return null;
  return (
    <FloatCard center y={96} w={360} onClose={() => planStore.close('deps')}>
      <DepsCard key={panel.id} id={panel.id} />
    </FloatCard>
  );
}

function DepsCard({ id }: { id: string }) {
  const plan = usePlanStore((s) => s.plan)!;
  const w = useWords();
  const task = useTask(id);
  const draft = useFormDraft(id);
  const [picked, setPicked] = React.useState<Set<string>>(() => new Set(task?.deps ?? draft?.form.deps ?? []));
  const [query, setQuery] = React.useState('');
  const close = () => planStore.close('deps');
  if (!task && !draft) return null;
  const ownId = task?.id ?? draft!.id;

  const word = query.trim().toLowerCase();
  const candidates = plan.tasks.filter((t) =>
    t.id !== ownId && (!word || t.title.toLowerCase().includes(word)));
  const cycle = (t: Task) => wouldCycle(plan, ownId, t.id);
  const firstCycle = candidates.find(cycle);

  const ok = () => {
    if (draft && !task) {
      draft.edit({ ...draft.form, deps: [...picked] });
      close();
      return;
    }
    const had = new Set(task!.deps);
    const ops = [
      ...task!.deps.filter((d) => !picked.has(d)).map((d) => ({ op: 'removeDep' as const, from: d, to: task!.id })),
      ...[...picked].filter((d) => !had.has(d)).map((d) => ({ op: 'addDep' as const, from: d, to: task!.id })),
    ];
    if (ops.length) void planStore.apply(ops);
    close();
  };

  return (
    <div className="flex min-h-0 flex-col p-1.5">
      <label className="mb-2 flex h-8 shrink-0 items-center gap-2 rounded-lg bg-[var(--bg-field)] px-2.5 text-[var(--text-faint)]">
        <Search size={14} strokeWidth={1.75} aria-hidden />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={w('deps.search')}
          aria-label={w('deps.search')}
          className="min-w-0 flex-1 bg-transparent text-[12.5px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]"
        />
      </label>
      <div className="quiet-scroll min-h-0 flex-1 overflow-y-auto">
        {CATS.map((cat) => {
          const rows = candidates.filter((t) => t.cat === cat.key);
          if (!rows.length) return null;
          const CatIcon = iconOf(cat.icon);
          return (
            <div key={cat.key}>
              <div className="flex items-center gap-1.5 px-2.5 pb-1 pt-1.5 text-[12px] text-[var(--text-faint)]">
                <CatIcon size={13} strokeWidth={1.75} aria-hidden />
                {w(`cat.${cat.key}`)}
              </div>
              {rows.map((t) => {
                const loops = cycle(t);
                const on = picked.has(t.id);
                return (
                  <button
                    key={t.id}
                    type="button"
                    disabled={loops}
                    onClick={() => {
                      const next = new Set(picked);
                      if (on) next.delete(t.id); else next.add(t.id);
                      setPicked(next);
                    }}
                    className={`flex h-[30px] w-full items-center gap-2 rounded-[7px] px-2.5 text-left text-[12.5px] ${
                      loops ? 'opacity-60' : on ? 'bg-[var(--bg-hover)]' : 'hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    {loops ? (
                      <span className="grid h-4 w-4 shrink-0 place-items-center text-[var(--err)]">
                        <Ban size={14} strokeWidth={1.75} aria-hidden />
                      </span>
                    ) : (
                      <span
                        className={`grid h-4 w-4 shrink-0 place-items-center rounded-[4px] ${
                          on ? 'bg-[var(--accent)] text-[var(--on-accent)]' : 'shadow-[inset_0_0_0_1.5px_var(--border-strong)]'
                        }`}
                      >
                        {on ? <Check size={12} strokeWidth={2.5} aria-hidden /> : null}
                      </span>
                    )}
                    <span className="min-w-0 flex-1 truncate">{t.title}</span>
                    <span className="shrink-0 text-[12px] text-[var(--text-faint)]">{w(`status.${t.status}`)}</span>
                  </button>
                );
              })}
            </div>
          );
        })}
        {!candidates.length ? (
          <p className="px-2.5 py-3 text-center text-[12px] text-[var(--text-faint)]">{w('deps.none')}</p>
        ) : null}
      </div>
      {firstCycle ? (
        <p className="flex shrink-0 items-center gap-2 px-2.5 py-1.5 text-[11.5px] leading-[1.45] text-[var(--text-faint)]">
          <TriangleAlert size={13} strokeWidth={1.75} className="shrink-0 text-[var(--err)]" aria-hidden />
          {w('deps.cycle', { task: firstCycle.title })}
        </p>
      ) : null}
      <div className="mt-1.5 flex shrink-0 items-center gap-2 border-t border-[var(--menu-line)] px-1.5 pb-0.5 pt-2">
        <span className="flex items-center gap-1.5 text-[11.5px] text-[var(--text-faint)]">
          <Check size={13} strokeWidth={2} className="text-[var(--ok)]" aria-hidden />
          {w('deps.foot')}
        </span>
        <span className="flex-1" />
        <Btn kind="primary" sm onClick={ok}>{w('deps.apply')}</Btn>
      </div>
    </div>
  );
}
