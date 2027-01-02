/**
 * The shortcut sheet, above the dock while `panels.shortcuts`: four columns (Making, Zoom, Moving the
 * canvas, Other), each row "what it does + the key caps at the right", the canvas keys panel's layout with the plan's
 * keys (lib/shortcuts.ts). It centers over the board only — the width a right panel leaves — so an open panel never
 * hides it. It also renders the remove confirm the key handler asks for: Backspace/Delete on a
 * selected task stops here first.
 */
import React from 'react';
import { X } from 'lucide-react';
import { ConfirmDialog } from 'openfilm/studio/ui';
import { planStore, usePlanStore } from '../lib/store';
import { useWords } from '../lib/words';
import { COLUMNS, SHORTCUTS, onRemoveRequest } from '../lib/shortcuts';

/** a column's title, in the canvas's lit-blue (`--cv-edge-lit`; the plan's `--plan-crit`, defined in plan-theme.css) */
const TITLE = 'mb-2 text-[12.5px] font-medium text-[var(--plan-crit,#2160be)] dark:text-[var(--plan-crit,#3b82f6)]';
const ROW = 'flex h-8 items-center justify-between gap-2 text-[12.5px]';
const KEY = 'shrink-0 rounded-[6px] bg-[var(--bg-field)] px-1.5 py-0.5 font-sans text-[11.5px] text-[var(--text)]';

export function Shortcuts() {
  const t = useWords();
  const open = usePlanStore((s) => s.panels.shortcuts);
  const plan = usePlanStore((s) => s.plan);
  /* the key handler's remove asks (Backspace/Delete on a selection) become this dialog */
  const [removeId, setRemoveId] = React.useState<string | null>(null);
  React.useEffect(() => onRemoveRequest((id) => setRemoveId(id)), []);
  const removing = removeId ? plan?.tasks.find((task) => task.id === removeId) : null;

  return (
    <>
      {open ? (
        <div className="pointer-events-none absolute bottom-[74px] left-[calc((100%_-_var(--plan-right,0px))/2)] z-30 w-[min(860px,calc(100%-24px))] -translate-x-1/2">
          <div role="dialog" aria-label={t('shortcuts.keys')}
            className="pointer-events-auto relative grid grid-cols-4 gap-6 rounded-[12px] bg-[var(--bg-raised)] p-5 shadow-[inset_0_0_0_1px_var(--border),var(--shadow-lg)]">
            <button type="button" aria-label={t('common.close')} onClick={() => planStore.close('shortcuts')}
              className="absolute right-3 top-3 text-[var(--text-muted)] transition hover:text-[var(--text)]">
              <X size={15} />
            </button>
            {COLUMNS.map((column) => (
              <div key={column}>
                <div className={TITLE}>{t(`shortcuts.${column}`)}</div>
                {SHORTCUTS.filter((row) => row.when === column).map((row) => (
                  <div key={row.id} className={ROW}>
                    <span className="truncate text-[var(--text-muted)]">{t(row.label)}</span>
                    <kbd className={KEY}>{row.keys}</kbd>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      ) : null}
      <ConfirmDialog open={!!removing} danger
        title={t('shortcuts.confirmTitle')}
        description={t('shortcuts.confirmBody', { title: removing?.title ?? '' })}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        onConfirm={() => {
          if (removeId) void planStore.apply([{ op: 'removeTask', id: removeId }]);
          setRemoveId(null);
        }}
        onCancel={() => setRemoveId(null)} />
    </>
  );
}
