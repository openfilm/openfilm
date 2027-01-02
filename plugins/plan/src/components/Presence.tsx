/**
 * "Who is online" — the right 360 px panel: a row per worker and the manager — a 32 px round avatar
 * (online pale teal with a green dot, stalled pale amber with an amber dot, offline 75 % faded), name over kind ·
 * state and the task in hand, the last heartbeat and a take-back button on the right — then the parallel stepper and
 * the manager line, and the offline rule at the bottom. Reads the store's `run` (the desktop runner); in a browser it shows
 * just the person's own row. While open it reserves board width with `--plan-right: 360px` (see RunPanel's
 * `useReserveRight`).
 */
import { Bot, ChevronDown, Layers, Sparkles, UserRound, Users } from 'lucide-react';
import { CardButton } from 'openfilm/studio/ui';
import { planStore, usePlanStore } from '../lib/store';
import { useWords } from '../lib/words';
import { heartbeatOf } from '../lib/run-format';
import type { Runner, Task } from '../lib/types';
import { PanelHead, useNow, useReserveRight } from './RunPanel';

/** The runner flags a worker stalled after this many minutes without a heartbeat; the panel says the same rule. */
const STALL_MINUTES = 3;

const kindIcon = (kind: Runner['kind']) => (kind === 'internal' ? Sparkles : kind === 'external' ? Bot : UserRound);
const kindKey = (kind: Runner['kind']) => `presence.kind.${kind}`;
const stateKey = (state: 'working' | 'stalled' | 'offline') => `presence.state.${state}`;

interface Row {
  key: string;
  name: string;
  kind: Runner['kind'];
  state: 'working' | 'stalled' | 'offline';
  taskLine?: string;
  heartbeatAt?: string;
  /** set: the row's task can be taken back */
  taskId?: string;
}

/** "Who is online" (`panels.presence`). */
export function Presence() {
  const open = usePlanStore((s) => s.panels.presence);
  const run = usePlanStore((s) => s.run);
  const plan = usePlanStore((s) => s.plan);
  const ready = usePlanStore((s) => s.ready);
  const desktop = usePlanStore((s) => s.desktop);
  const t = useWords();
  const ref = useReserveRight(open ? 360 : null);
  const now = useNow(open ? 1000 : 60000);
  const current = run.run;

  if (!open) return null;

  const taskById = new Map<string, Task>((plan?.tasks ?? []).map((task) => [task.id, task]));
  const rows: Row[] = [];
  if (current?.manager) {
    const next = ready.next ? taskById.get(ready.next) : undefined;
    rows.push({
      key: 'manager',
      name: current.manager.agent,
      kind: current.manager.kind,
      state: 'working',
      taskLine: next ? t('presence.nextTask', { task: next.title }) : t('presence.noNext'),
    });
  }
  for (const worker of current?.workers ?? []) {
    const title = taskById.get(worker.task)?.title ?? worker.task;
    rows.push({
      key: worker.task + worker.runner.sessionKey,
      name: worker.runner.agent,
      kind: worker.runner.kind,
      state: worker.state,
      taskLine: worker.state === 'stalled'
        ? t('presence.noReport', { task: title, n: heartbeatOf(worker.heartbeatAt, STALL_MINUTES, now).minutes })
        : title,
      heartbeatAt: worker.heartbeatAt,
      taskId: worker.task,
    });
  }
  const waitingYou = (current?.pendingReview ?? []).map((id) => taskById.get(id)).find((task): task is Task => !!task);
  rows.push({
    key: 'me',
    name: t('common.me'),
    kind: 'person',
    state: 'working',
    taskLine: waitingYou ? `${waitingYou.title} · ${t('presence.waitingYou')}` : undefined,
  });

  /* the header counts the person among the online, the agents among the connected */
  const online = 1 + rows.filter((row) => row.key !== 'me' && row.state === 'working').length;
  const connected = rows.filter((row) => row.key !== 'me').length;

  return (
    <aside ref={ref} className="absolute inset-y-0 right-0 z-[22] flex w-[360px] flex-col gap-1 overflow-hidden border-l border-[var(--border)] bg-[var(--bg-raised)] px-4 py-3 text-[12.5px] text-[var(--text)]">
      <PanelHead
        icon={<Users size={16} className="flex-none text-[var(--text-muted)]" />}
        title={t('presence.title')}
        sub={connected > 0 ? t('presence.count', { n: online, total: connected }) : t('presence.none')}
        onClose={() => planStore.close('presence')}
        ariaLabel={t('common.close')}
      />

      <div className="min-h-0 flex-1 overflow-y-auto">
        {rows.map((row) => {
          const Icon = kindIcon(row.kind);
          const on = row.state === 'working';
          const lost = row.state === 'stalled';
          return (
            <div key={row.key}
              className={`flex items-center gap-2.5 rounded-[9px] px-2 py-2 ${row.state === 'offline' || row.key === 'me' ? 'opacity-75' : ''}`}>
              <span aria-hidden
                className={`relative flex h-8 w-8 flex-none items-center justify-center rounded-full ${
                  lost ? 'text-[var(--warn)]' : on && row.key !== 'me' ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'bg-[var(--bg-field)] text-[var(--text-muted)]'}`}
                style={lost ? { background: 'color-mix(in srgb, var(--warn) 14%, transparent)' } : undefined}>
                <Icon size={16} />
                {lost || (on && row.key !== 'me') ? (
                  <span className="absolute bottom-[-1px] right-[-1px] h-[9px] w-[9px] rounded-full"
                    style={{ background: lost ? 'var(--warn)' : 'var(--ok)', boxShadow: '0 0 0 2px var(--bg-raised)' }} />
                ) : null}
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <b className="truncate text-[12.5px] font-semibold">{row.name}</b>
                <span className={`truncate text-[11px] ${lost ? 'text-[var(--warn)]' : 'text-[var(--text-faint)]'}`}>
                  {`${t(kindKey(row.kind))} · ${t(stateKey(row.state))}${row.key === 'manager' ? ` · ${t('presence.managerTag')}` : ''}`}
                </span>
                {row.taskLine ? <span className="truncate text-[11px] text-[var(--text-muted)]">{row.taskLine}</span> : null}
              </span>
              <span className="flex-none text-[11px] text-[var(--text-faint)]">
                {on && row.heartbeatAt ? (() => {
                  const beat = heartbeatOf(row.heartbeatAt, STALL_MINUTES, now);
                  return beat.kind === 'just' ? t('presence.justNow') : t('presence.minAgo', { n: beat.minutes });
                })() : '—'}
              </span>
              {row.taskId && lost && desktop ? (
                <CardButton weight="secondary" onClick={() => void planStore.reclaim(row.taskId!)}>{t('presence.reclaim')}</CardButton>
              ) : null}
            </div>
          );
        })}
      </div>

      {/* parallel + manager */}
      <section className="mt-2 flex-none">
        <h4 className="mb-1 text-[11.5px] font-semibold text-[var(--text-faint)]">{t('presence.parallel')}</h4>
        <div className="flex items-center gap-2.5 px-2 py-1 text-[12.5px]">
          <Layers size={15} className="flex-none text-[var(--text-muted)]" />
          <span className="min-w-0 flex-1">{t('presence.parallelRow')}</span>
          <span className="inline-flex h-[26px] flex-none items-center rounded-[7px] bg-[var(--bg-field)] text-[13px]">
            <button type="button" disabled={run.parallel <= 1} onClick={() => void planStore.setParallel(run.parallel - 1)}
              className="w-[26px] text-center font-semibold text-[var(--text-muted)] transition hover:text-[var(--text)] disabled:pointer-events-none disabled:opacity-40">−</button>
            <b className="min-w-[30px] text-center font-semibold tabular-nums">{run.parallel}</b>
            <button type="button" disabled={run.parallel >= 8} onClick={() => void planStore.setParallel(run.parallel + 1)}
              className="w-[26px] text-center font-semibold text-[var(--text-muted)] transition hover:text-[var(--text)] disabled:pointer-events-none disabled:opacity-40">+</button>
          </span>
          <span className="w-7 flex-none text-right text-[12px] text-[var(--text-faint)]">{t('presence.parallelUnit')}</span>
        </div>
        {/* the manager line: a display of who runs the show — the desktop app has no way to switch managers yet */}
        <div className="mt-1 flex h-8 items-center gap-2 rounded-lg bg-[var(--bg-field)] px-2 text-[13px] text-[var(--text)]">
          <Sparkles size={15} className="flex-none text-[var(--text-muted)]" />
          <span className="min-w-0 flex-1 truncate">{t('presence.managerRow', { name: current?.manager?.agent ?? t('presence.managerNone') })}</span>
          <ChevronDown size={14} className="flex-none text-[var(--text-muted)]" />
        </div>
      </section>

      <p className="flex-none border-t border-[var(--border)] pt-2.5 text-[11.5px] leading-relaxed text-[var(--text-faint)]">
        {t('presence.foot', { n: STALL_MINUTES })}
      </p>
    </aside>
  );
}
