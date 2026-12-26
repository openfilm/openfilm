import * as React from 'react';

/**
 * Something dragged (a divider, a clip, a row) gives the whole window its cursor until it is let go. The release may
 * never reach the page: the mouse let go on another desktop, over a system window, or the thing dragged gone from the
 * page. The first move with no button down is the end of it then, whoever set the cursor.
 */
export function useHeldCursor(): void {
  React.useEffect(() => {
    const onMove = (event: PointerEvent) => {
      if (event.buttons) return;
      for (const { style } of [document.documentElement, document.body]) {
        if (style.cursor) { style.cursor = ''; style.userSelect = ''; }
      }
    };
    window.addEventListener('pointermove', onMove, true);
    return () => window.removeEventListener('pointermove', onMove, true);
  }, []);
}
