/**
 * The docked sidebar's right edge: dragged (or arrowed) to make it wider or narrower, within SIDEBAR_WIDTH. The page
 * follows the drag as it goes; every tab is told the width once, when it is let go (lib/sidebar-state).
 */
import * as React from 'react';
import { useT } from '@/i18n';
import { clampSidebarWidth, setSidebarWidth, SIDEBAR_WIDTH } from '@/lib/sidebar-state';
import styles from './ProjectTabs.module.css';

export function SidebarEdge({ width, top }: { width: number; top: number }) {
  const t = useT();
  const drag = React.useRef<{ x: number; width: number } | null>(null);
  const [dragging, setDragging] = React.useState(false);
  const end = (keepAt?: number) => {
    drag.current = null;
    setDragging(false);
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
      tabIndex={0}
      data-sidebar-edge=""
      data-dragging={dragging || undefined}
      className={styles.sidebarEdge}
      style={{ top }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { x: event.clientX, width };
        setDragging(true);
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';
      }}
      onPointerMove={(event) => {
        if (drag.current) setSidebarWidth(drag.current.width + event.clientX - drag.current.x, false);
      }}
      onPointerUp={(event) => {
        if (drag.current) end(clampSidebarWidth(drag.current.width + event.clientX - drag.current.x));
      }}
      onPointerCancel={() => { if (drag.current) end(drag.current.width); }}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        setSidebarWidth(width + (event.key === 'ArrowRight' ? 12 : -12));
      }}
    />
  );
}
