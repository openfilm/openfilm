/**
 * The zoom menu: zoom in and out, fit the board, then the fixed steps with a tick on the one the board
 * is at. It hangs at the point `panels.zoom` carries — the corner's percentage button opens it above itself — and a
 * click outside it or Esc takes it back (store.close('zoom')). Drawn with Studio's `.of-menu`, as every menu is.
 */
import React from 'react';
import { Check, Scan, ZoomIn, ZoomOut } from 'lucide-react';
import { planStore, usePlanStore } from '../lib/store';
import { useWords } from '../lib/words';
import { MOD } from '../lib/shortcuts';

/** the steps the menu offers */
const STEPS = [25, 50, 75, 100, 150, 200] as const;
const ZOOM_MIN = 0.25;
const ZOOM_MAX = 2;

export function ZoomMenu() {
  const t = useWords();
  const at = usePlanStore((s) => s.panels.zoom);
  const zoom = usePlanStore((s) => s.view.zoom);
  const menu = React.useRef<HTMLDivElement>(null);
  /* a press outside the menu closes it, and so does Escape (only Escape: it does not close the other panels) */
  React.useEffect(() => {
    if (!at) return undefined;
    const away = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node)) planStore.close('zoom');
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        planStore.close('zoom');
      }
    };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', escape, true);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', escape, true);
    };
  }, [at]);

  if (!at) return null;
  const pct = Math.round(zoom * 100);
  const step = (direction: 1 | -1) => {
    const next = zoom * 1.2 ** direction;
    planStore.zoomTo(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, next)));
    planStore.close('zoom');
  };
  const row = 'of-menu-item';
  const hint = 'of-menu-hint [font-family:inherit]';

  return (
    <div ref={menu} role="menu" className="of-menu pointer-events-auto absolute z-30 w-[220px]"
      style={{ left: at.x, top: at.y, transform: 'translate(-100%, -100%)' }}>
      <button type="button" role="menuitem" className={row} onClick={() => step(1)}>
        <span className="of-menu-icon"><ZoomIn /></span>
        <span className="min-w-0 flex-1 truncate">{t('zoom.in')}</span>
        <kbd className={hint}>{MOD} +</kbd>
      </button>
      <button type="button" role="menuitem" className={row} onClick={() => step(-1)}>
        <span className="of-menu-icon"><ZoomOut /></span>
        <span className="min-w-0 flex-1 truncate">{t('zoom.out')}</span>
        <kbd className={hint}>{MOD} −</kbd>
      </button>
      <button type="button" role="menuitem" className={row} onClick={() => { planStore.fitView(); planStore.close('zoom'); }}>
        <span className="of-menu-icon"><Scan /></span>
        <span className="min-w-0 flex-1 truncate">{t('zoom.fit')}</span>
        <kbd className={hint}>{MOD} 0</kbd>
      </button>
      <div className="of-menu-sep" />
      {STEPS.map((z) => (
        <button type="button" role="menuitem" key={z} className={row}
          onClick={() => { planStore.zoomTo(z / 100); planStore.close('zoom'); }}>
          <span className="of-menu-icon">{pct === z ? <Check className="text-[var(--accent)]" /> : null}</span>
          <span className="min-w-0 flex-1 truncate">{z}%</span>
          {pct === z ? <span className="of-menu-hint">{t('zoom.current')}</span> : null}
        </button>
      ))}
    </div>
  );
}
