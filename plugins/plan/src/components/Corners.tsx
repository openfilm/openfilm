/**
 * The two bars at the board's bottom corners, the canvas's ToolCorner and CornerBar (chrome.tsx) with the plan's
 * buttons. Left: the shortcut sheet, and the tool in use (select or hand; a click takes the other).
 * Right: the outline, the overview map, the critical path, and how far it is zoomed — the percentage opens the zoom
 * menu (ZoomMenu.tsx). Off buttons are dimmer, so the ones on stand out. The right bar also steps aside while a
 * right panel is open (the workbench's `--plan-right` width), so its buttons never sit under the panel.
 */
import { ChevronDown, Hand, Keyboard, ListTree, Map, MousePointer2, Route } from 'lucide-react';
import { Tooltip } from 'openfilm/studio/ui';
import { planStore, usePlanStore } from '../lib/store';
import { useWords } from '../lib/words';

/** the corner bars, the canvas's `CORNER` with the plan's theme variables */
const CORNER = 'pointer-events-auto absolute bottom-3 z-20 flex h-10 items-center gap-1 rounded-[12px] border-[0.5px] !border-[var(--dock-line)] bg-[var(--bg-raised)] px-1.5';
/** a corner's small button, the canvas's `SMALL` */
const SMALL = 'flex h-7 min-w-7 items-center justify-center rounded-[8px] px-1 text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]';
/** a small button switched on: the canvas's `ON`, a clearly lighter ground */
const ON = '!bg-[var(--bg-pressed)] !text-[var(--text)]';
const SMALL_ICON = { size: 15, strokeWidth: 1.75 } as const;

export function Corners() {
  const t = useWords();
  const plan = usePlanStore((s) => s.plan);
  const view = usePlanStore((s) => s.view);
  const panels = usePlanStore((s) => s.panels);
  if (!plan) return null;
  /* the one tool button shows the tool in use and a click takes the other, as the canvas's does */
  const other = view.hand ? 'select' : 'hand';
  return (
    <>
      <div className={`${CORNER} left-2`}>
        <Tooltip label={t('corners.keys')} side="top">
          <button type="button" aria-label={t('corners.keys')} aria-expanded={panels.shortcuts}
            onClick={() => (panels.shortcuts ? planStore.close('shortcuts') : planStore.open('shortcuts'))}
            className={`${SMALL} ${panels.shortcuts ? ON : ''}`}>
            <Keyboard {...SMALL_ICON} />
          </button>
        </Tooltip>
        <span className="mx-0.5 h-4 w-px shrink-0 bg-[var(--dock-line)]" />
        <Tooltip label={t(`corners.${other}`)} side="top">
          <button type="button" aria-label={t(`corners.${view.hand ? 'hand' : 'select'}`)}
            onClick={() => planStore.setView({ hand: !view.hand })} className={`${SMALL} ${ON}`}>
            {view.hand ? <Hand {...SMALL_ICON} /> : <MousePointer2 {...SMALL_ICON} />}
          </button>
        </Tooltip>
      </div>
      <div className={`${CORNER} right-[calc(0.5rem_+_var(--plan-right,0px))]`}>
        <Tooltip label={t('corners.outline')} side="top">
          <button type="button" aria-label={t('corners.outline')} aria-pressed={view.outline}
            onClick={() => planStore.setView({ outline: !view.outline })} className={`${SMALL} ${view.outline ? ON : ''}`}>
            <ListTree {...SMALL_ICON} />
          </button>
        </Tooltip>
        <Tooltip label={t('corners.minimap')} side="top">
          <button type="button" aria-label={t('corners.minimap')} aria-pressed={view.minimap}
            onClick={() => planStore.setView({ minimap: !view.minimap })} className={`${SMALL} ${view.minimap ? ON : ''}`}>
            <Map {...SMALL_ICON} />
          </button>
        </Tooltip>
        <Tooltip label={t('corners.critical')} side="top">
          <button type="button" aria-label={t('corners.critical')} aria-pressed={view.critical}
            onClick={() => planStore.setView({ critical: !view.critical })} className={`${SMALL} ${view.critical ? ON : ''}`}>
            <Route {...SMALL_ICON} />
          </button>
        </Tooltip>
        <span className="mx-0.5 h-4 w-px shrink-0 bg-[var(--dock-line)]" />
        <Tooltip label={t('zoom.title')} side="top">
          <button type="button" aria-label={t('zoom.title')} aria-expanded={!!panels.zoom}
            onClick={(event) => {
              const box = event.currentTarget.getBoundingClientRect();
              /* the menu opens with its bottom-right corner at the button's top-right, above it */
              planStore.open('zoom', { x: box.right, y: box.top });
            }}
            className={`${SMALL} !px-1.5 text-[12.5px] tabular-nums ${panels.zoom ? ON : ''}`}>
            {Math.round(view.zoom * 100)}%
            <ChevronDown size={12} className="shrink-0 text-[var(--text-faint)]" />
          </button>
        </Tooltip>
      </div>
    </>
  );
}

/** the zoom menu lives in its own file; both import paths work (the contract names Corners.tsx, the row names ZoomMenu.tsx) */
export { ZoomMenu } from './ZoomMenu';
