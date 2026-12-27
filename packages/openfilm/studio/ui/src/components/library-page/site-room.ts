/**
 * Where on the page a website goes. It is not of the page: the app draws it over the window, at the place it is told. So
 * it is told that place whenever it changes, and that there is none while something of the page's lies over it (a menu, a
 * question, a thing seen large), for the site would hide it.
 */
import * as React from 'react';
import { studioHost } from '@/lib/host';

const GRID = 5;
const EDGE = 10;

/** Whether something else of the page is in front of `room`: looked for on a grid of its points, and wherever a layer meets it. */
function covered(room: HTMLElement, { left, top, right, bottom }: DOMRect): boolean {
  const other = (x: number, y: number): Element | null => {
    const front = document.elementFromPoint(x, y);
    return !front || room.contains(front) || front.contains(room) ? null : front;
  };
  const inner = { left: left + EDGE, top: top + EDGE, right: right - EDGE, bottom: bottom - EDGE };
  for (let i = 0; i <= GRID; i += 1) for (let j = 0; j <= GRID; j += 1) if (other(inner.left + ((inner.right - inner.left) * i) / GRID, inner.top + ((inner.bottom - inner.top) * j) / GRID)) return true;
  for (const layer of document.querySelectorAll('[role="menu"], [role="dialog"], [role="listbox"], [role="tooltip"], dialog[open]')) {
    const box = layer.getBoundingClientRect();
    const l = Math.max(box.left, inner.left), r = Math.min(box.right, inner.right), t = Math.max(box.top, inner.top), b = Math.min(box.bottom, inner.bottom);
    if (r - l < 2 || b - t < 2) continue;
    const front = other((l + r) / 2, (t + b) / 2);
    if (front && layer.contains(front)) return true;
  }
  return false;
}

export function useSiteRoom(ref: React.RefObject<HTMLElement | null>, on: boolean): void {
  React.useEffect(() => {
    const host = studioHost?.sites;
    const room = ref.current;
    if (!host || !room) return undefined;
    let last: string | null = null;
    const put = (box: { x: number; y: number; width: number; height: number } | null) => {
      const as = box ? `${box.x},${box.y},${box.width},${box.height}` : '';
      if (as === last) return;
      last = as;
      void host.place(box);
    };
    if (!on) { put(null); return undefined; }
    let frame = 0;
    const look = () => {
      frame = 0;
      const box = room.getBoundingClientRect();
      const there = box.width > 40 && box.height > 40 && document.visibilityState === 'visible' && !covered(room, box);
      /* its edges are rounded, not its size: at a display scale that is no whole number a gap would show beside it */
      const x = Math.round(box.left), y = Math.round(box.top);
      put(there ? { x, y, width: Math.round(box.right) - x, height: Math.round(box.bottom) - y } : null);
    };
    const soon = () => { frame ||= requestAnimationFrame(look); };
    soon();
    const size = new ResizeObserver(soon);
    size.observe(room);
    const layers = new MutationObserver(soon);
    layers.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'open', 'aria-expanded', 'data-state'] });
    window.addEventListener('resize', soon);
    document.addEventListener('visibilitychange', soon);
    /* what moves it without a word (a column beside it drawn wider with a transition) */
    const slow = setInterval(soon, 500);
    return () => {
      cancelAnimationFrame(frame);
      size.disconnect();
      layers.disconnect();
      window.removeEventListener('resize', soon);
      document.removeEventListener('visibilitychange', soon);
      clearInterval(slow);
      put(null);
    };
  }, [ref, on]);
}
