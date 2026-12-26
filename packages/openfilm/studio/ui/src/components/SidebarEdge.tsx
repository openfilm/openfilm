/**
 * The docked sidebar's right edge: dragged (or arrowed) to make it wider or narrower, within SIDEBAR_WIDTH; pressed and
 * let go where it was (or Enter), it puts the sidebar away. The page follows the drag as it goes; every tab is told the
 * width once, when it is let go (lib/sidebar-state).
 */
import * as React from 'react';
import { useT } from '@/i18n';
import { clampSidebarWidth, setSidebarWidth, SIDEBAR_WIDTH } from '@/lib/sidebar-state';
import styles from './ProjectTabs.module.css';

/** A hand is never quite still: a press that went no further than this is a click (px). */
const STILL = 3;

export function SidebarEdge({ width, top, onFold }: { width: number; top: number; onFold: () => void }) {
  const t = useT();
  const drag = React.useRef<{ x: number; width: number; moved: boolean } | null>(null);
  const end = (keepAt?: number) => {
    drag.current = null;
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    if (keepAt !== undefined) setSidebarWidth(keepAt);
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={t('layout.resizeBlock').replace('{name}', t('projectBrowser.sidebar'))}
      aria-valuemin={SIDEBAR_WIDTH.min}
      aria-valuemax={SIDEBAR_WIDTH.max}
      aria-valuenow={width}
      title={t('desktopNavigation.sidebarEdge')}
      tabIndex={0}
      data-sidebar-edge=""
      className={styles.sidebarEdge}
      style={{ top }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { x: event.clientX, width, moved: false };
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';
      }}
      onPointerMove={(event) => {
        const from = drag.current;
        if (!from) return;
        /* let go where the page could not hear it (another desktop, a system window) */
        if (!event.buttons) { end(from.moved ? width : undefined); return; }
        if (!from.moved && Math.abs(event.clientX - from.x) <= STILL) return;
        from.moved = true;
        setSidebarWidth(from.width + event.clientX - from.x, false);
      }}
      onPointerUp={(event) => {
        const from = drag.current;
        if (!from) return;
        if (from.moved) { end(clampSidebarWidth(from.width + event.clientX - from.x)); return; }
        end();
        onFold();
      }}
      onPointerCancel={() => { if (drag.current) end(drag.current.moved ? drag.current.width : undefined); }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') { event.preventDefault(); onFold(); return; }
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        setSidebarWidth(width + (event.key === 'ArrowRight' ? 12 : -12));
      }}
    />
  );
}
