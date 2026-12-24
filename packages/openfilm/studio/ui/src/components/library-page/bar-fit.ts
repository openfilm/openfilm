/**
 * A bar that holds as much as there is room for, whatever the language and however long a film's name: with everything
 * in it first, then without what matters least, and so on, until nothing lies over anything. What goes at which step is
 * the bar's style to say, by `data-tight~="n"`: at step 3 it has "1 2 3".
 */
import * as React from 'react';

export function useBarFit(steps: number): React.RefObject<HTMLDivElement | null> {
  const bar = React.useRef<HTMLDivElement | null>(null);
  /* after every render: what is in it is another then */
  React.useLayoutEffect(() => {
    const el = bar.current;
    if (!el) return undefined;
    const fit = () => {
      const gone: number[] = [];
      for (;;) {
        el.dataset.tight = gone.join(' ');
        if (gone.length >= steps || el.scrollWidth <= el.clientWidth + 1) return;
        gone.push(gone.length + 1);
      }
    };
    fit();
    /* its place is another, or what is in it: a film's name comes when the films do */
    const sizes = new ResizeObserver(fit);
    sizes.observe(el.parentElement!);
    const words = new MutationObserver(fit);
    words.observe(el, { childList: true, characterData: true, subtree: true });
    return () => { sizes.disconnect(); words.disconnect(); };
  });
  return bar;
}
