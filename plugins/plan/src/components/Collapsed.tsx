/**
 * The collapsed view's unfold chip: the selected group's dashed frame gets an "expand" chip
 * on its top-right edge, which unfolds the board and selects the group's first task that can start. `Bands`
 * draws the dashed frames and their label and "doing, not folded" note (with the layout and the zoom); this draws
 * only the chip, so the frame never carries its words twice.
 *
 * Drawn absolutely positioned from `view.zoom`/`view.pan` (the same transform React Flow gives its viewport), not in
 * a `ViewportPortal`: this way the component works wherever the workbench mounts it, with no React Flow context
 * around it. The layout comes from the adapter's cache — the same cached call the bands make — so the chip lines up
 * with the frames, and no store tick recomputes the whole board.
 */
import { planStore, usePlanStore, useWords } from '../lib/store';
import { boardLayout } from '../lib/layout-adapter';

export function CollapsedChrome() {
  const words = useWords();
  const view = usePlanStore((s) => s.view);
  const plan = usePlanStore((s) => s.plan);
  const ready = usePlanStore((s) => s.ready);
  const selection = usePlanStore((s) => s.selection);

  if (!view.collapsed || !plan) return null;
  /* the cached layout, the very call the bands make, so the chip lands on the frame Bands drew */
  const { groups } = boardLayout(plan, view);
  if (groups.length === 0) return null;

  const taskOf = (id: string) => plan.tasks.find((t) => t.id === id);

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" style={{ zIndex: 3 }}>
      {/* the board's own transform: React Flow's viewport is translate(pan) scale(zoom), origin at the top left */}
      <div
        style={{
          position: 'absolute', left: 0, top: 0,
          transform: `translate(${view.pan.x}px, ${view.pan.y}px) scale(${view.zoom})`,
          transformOrigin: '0 0',
        }}
      >
        {groups.map((group, i) => {
          const stage = typeof group.stage === 'number' ? group.stage : 0;
          const tasks = Array.isArray(group.tasks) ? (group.tasks as string[]) : [];
          const selected = selection !== null && tasks.includes(selection);
          if (!selected) return null;
          const expand = () => {
            planStore.setView({ collapsed: false });
            const firstReady = tasks.find((id) => ready.ready.includes(id));
            const firstOpen = tasks.find((id) => taskOf(id) !== undefined && taskOf(id)?.status !== 'done');
            const pick = firstReady ?? firstOpen ?? tasks[0];
            if (pick) planStore.select(pick);
          };
          return (
            <div key={`${group.cat}-${stage}-${i}`} style={{ position: 'absolute', left: group.x, top: group.y, width: group.w, height: group.h }}>
              {/* unfold and go to the first task that can start (only the selected group's frame carries it) */}
              <button
                type="button"
                onClick={expand}
                className="pointer-events-auto inline-flex items-center whitespace-nowrap font-semibold transition hover:brightness-110"
                style={{
                  position: 'absolute', right: 10, top: -9, height: 18, padding: '0 8px', borderRadius: 6,
                  background: 'var(--accent)', color: 'var(--on-accent)', fontSize: 11, lineHeight: '18px',
                }}
              >
                {words('collapsed.expand')}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
