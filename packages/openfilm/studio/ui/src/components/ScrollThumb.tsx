/**
 * The scrollbar of the app's pages: one for all of them, over whichever of them moves. It takes no room beside the page,
 * is there while the page moves and goes away a moment after. While it is there it can be dragged, and it stays for as
 * long as the pointer is on it. A page asks for it in its style (`--page-bar: 1`, with `scrollbar-width: none` to put its
 * own away; globals.css). Place and length are written straight to the element, so that scrolling draws nothing anew.
 */
import * as React from 'react';
import styles from './ScrollThumb.module.css';

/* how long it stays once nothing moves, the least it is long, and how far it keeps from the page's ends */
const STAYS_MS = 900, LEAST = 36, ENDS = 4;

export function ScrollThumb() {
  const track = React.useRef<HTMLDivElement>(null), thumb = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const along = track.current, bar = thumb.current;
    if (!along || !bar) return undefined;
    let page: Element | null = null, asks = false, on = false, held: { from: number; top: number } | null = null, gone: ReturnType<typeof setTimeout> | undefined;
    /* how far the page and the bar can go */
    const room = (of: Element) => { const long = of.clientHeight - ENDS * 2, length = Math.min(long, Math.max(LEAST, long * of.clientHeight / of.scrollHeight)); return { page: of.scrollHeight - of.clientHeight, bar: long - length, long, length }; };
    const hide = () => { clearTimeout(gone); on = false; held = null; delete along.dataset.shown; delete along.dataset.held; };
    const rest = () => { clearTimeout(gone); gone = setTimeout(() => { if (!on && !held) hide(); }, STAYS_MS); };
    const place = () => {
      if (!page) return;
      const { top, right, height } = page.getBoundingClientRect(), by = room(page);
      if (!height || by.page <= 0) { hide(); return; }
      along.style.top = `${top + ENDS}px`; along.style.left = `${right}px`; along.style.height = `${by.long}px`;
      bar.style.height = `${by.length}px`;
      bar.style.transform = `translateY(${by.bar * Math.min(1, Math.max(0, page.scrollTop / by.page))}px)`;
    };
    /* the page may be another size, or gone, before its bar is */
    const sized = new ResizeObserver(() => { if ('shown' in along.dataset) place(); });
    const moved = ({ target }: Event) => {
      if (!(target instanceof Element) || (held && target !== page)) return;
      if (target !== page) {
        hide(); sized.disconnect();
        page = target; asks = getComputedStyle(page).getPropertyValue('--page-bar').trim() === '1';
        if (asks) sized.observe(page);
      }
      if (!asks || page.scrollHeight <= page.clientHeight) return;
      /* it is of the colour of what is written on the page, which is read on it */
      if (!('shown' in along.dataset)) along.style.color = getComputedStyle(page).color;
      along.dataset.shown = '';
      place(); rest();
    };
    const said = {
      pointerenter: () => { on = true; }, pointerleave: () => { on = false; rest(); },
      pointerdown: (event: PointerEvent) => {
        if (event.button !== 0 || !page) return;
        event.preventDefault();
        held = { from: event.clientY, top: page.scrollTop };
        bar.setPointerCapture(event.pointerId);
        along.dataset.held = '';
      },
      pointermove: (event: PointerEvent) => { if (!held || !page) return; const by = room(page); if (by.bar > 0) page.scrollTop = held.top + (event.clientY - held.from) * by.page / by.bar; },
      pointerup: () => { held = null; delete along.dataset.held; rest(); },
      pointercancel: () => { held = null; delete along.dataset.held; rest(); },
      /* the wheel over it moves the page it is of */
      wheel: (event: WheelEvent) => { page?.scrollBy({ top: event.deltaY }); },
    };
    /* scrolling is told to the one that scrolls alone, and heard here on its way there */
    document.addEventListener('scroll', moved, { capture: true, passive: true });
    for (const [name, does] of Object.entries(said)) bar.addEventListener(name, does as EventListener, { passive: name === 'wheel' });
    return () => {
      clearTimeout(gone); sized.disconnect();
      document.removeEventListener('scroll', moved, { capture: true });
      for (const [name, does] of Object.entries(said)) bar.removeEventListener(name, does as EventListener);
    };
  }, []);
  return <div ref={track} className={styles.track} aria-hidden data-scroll-thumb=""><div ref={thumb} /></div>;
}
