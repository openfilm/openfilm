/**
 * Send back (panels.reject): a menu-like card anchored at the detail's reject button (the
 * button found by its data attribute; centered over the board when there is none). The title says who sees the
 * reason, the input takes it with the accent edge, the two radios choose redo (up to the task's max tries) or mark
 * stuck. Under a run the answer goes to the runner (`planStore.answer(task, false, reason)`), which sends it back and
 * holds the downstream; otherwise the ops go straight to the file: back to todo (and a try counted), or stuck with
 * the reason in `why`, and the claim released either way.
 */
import * as React from 'react';
import { CircleOff, Undo2 } from 'lucide-react';
import { planStore, usePlanStore, useTask } from '../lib/store';
import { useWords } from '../lib/words';
import { Btn, FloatCard } from './task-ui';

export function RejectPopover() {
    const w = useWords();
  const panel = usePlanStore((s) => s.panels.reject);
  const run = usePlanStore((s) => s.run);
  const task = useTask(panel?.id ?? null);
  const [reason, setReason] = React.useState('');
  const [redo, setRedo] = React.useState(true);
  const [at, setAt] = React.useState<{ x: number; y: number } | null>(null);
  const close = () => planStore.close('reject');

  /* where the detail's reject button is, so the box hangs from it (mock: over the footer's left) */
  React.useLayoutEffect(() => {
    const btn = document.querySelector('[data-plan-reject-btn]');
    if (!btn) { setAt(null); return; }
    const r = btn.getBoundingClientRect();
    const below = window.innerHeight - r.bottom > 300;
    setAt({ x: r.left, y: below ? r.bottom + 8 : Math.max(12, r.top - 300) });
  }, [panel]);

  if (!panel || !task) return null;
  const maxTries = task.maxTries ?? 2;
  const who = task.by ?? w('reject.defaultWho');

  const confirm = () => {
    if (run.phase !== 'idle') {
      void planStore.answer(task.id, false, reason.trim() || undefined);
      close();
      return;
    }
    const ops = redo
      ? [
          { op: 'set' as const, id: task.id, field: 'status', from: 'review' as const, to: 'todo' as const },
          { op: 'set' as const, id: task.id, field: 'tries', from: task.tries, to: (task.tries ?? 0) + 1 },
          { op: 'release' as const, id: task.id },
        ]
      : [
          { op: 'set' as const, id: task.id, field: 'status', from: 'review' as const, to: 'stuck' as const },
          { op: 'set' as const, id: task.id, field: 'why', from: task.why, to: reason.trim() || undefined },
          { op: 'release' as const, id: task.id },
        ];
    void planStore.apply(ops);
    close();
  };

  return (
    <FloatCard x={at?.x ?? Math.round(window.innerWidth / 2 - 200)} y={at?.y ?? 200} w={400} onClose={close}>
      <div className="flex min-h-0 flex-col p-1.5">
        <div className="px-2.5 pb-1.5 pt-1 text-[12px] text-[var(--text-faint)]">{w('reject.title', { who })}</div>
        <input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={w('reject.reasonPlaceholder')}
          aria-label={w('reject.title', { who })}
          className="mx-1.5 mb-2 h-[34px] shrink-0 rounded-[8px] bg-[var(--bg-field)] px-2.5 text-[12.5px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]"
          style={{ boxShadow: 'inset 0 0 0 1px var(--accent)' }}
        />
        <button
          type="button"
          onClick={() => setRedo(true)}
          className="flex h-[30px] items-center gap-2 rounded-[7px] px-2.5 text-left text-[12.5px] hover:bg-[var(--bg-hover)]"
        >
          <Undo2 size={15} strokeWidth={1.75} className="text-[var(--text-muted)]" aria-hidden />
          <span>{w('reject.redo')}</span>
          <span className="ml-auto text-[11.5px] text-[var(--text-faint)]">{w('reject.redoHint', { n: maxTries })}</span>
          <span
            className={`ml-2 grid h-[15px] w-[15px] shrink-0 place-items-center rounded-full ${redo ? '' : 'shadow-[inset_0_0_0_1.5px_var(--border-strong)]'}`}
            style={redo ? { boxShadow: 'inset 0 0 0 4.5px var(--accent)' } : undefined}
            aria-hidden
          />
        </button>
        <button
          type="button"
          onClick={() => setRedo(false)}
          className="flex h-[30px] items-center gap-2 rounded-[7px] px-2.5 text-left text-[12.5px] hover:bg-[var(--bg-hover)]"
        >
          <CircleOff size={15} strokeWidth={1.75} className="text-[var(--text-muted)]" aria-hidden />
          <span>{w('reject.stuck')}</span>
          <span
            className={`ml-auto h-[15px] w-[15px] shrink-0 rounded-full ${redo ? 'shadow-[inset_0_0_0_1.5px_var(--border-strong)]' : ''}`}
            style={!redo ? { boxShadow: 'inset 0 0 0 4.5px var(--accent)' } : undefined}
            aria-hidden
          />
        </button>
        <div className="mt-1 flex shrink-0 items-center justify-end gap-2 border-t border-[var(--menu-line)] px-1 pb-0.5 pt-2">
          <Btn kind="secondary" sm onClick={close}>{w('common.cancel')}</Btn>
          <Btn danger sm onClick={confirm}>
            <Undo2 size={14} strokeWidth={1.75} aria-hidden />
            {w('reject.apply')}
          </Btn>
        </div>
      </div>
    </FloatCard>
  );
}
