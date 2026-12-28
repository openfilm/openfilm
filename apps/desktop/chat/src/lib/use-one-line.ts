/** Whether what is written fits on the composer's one line, between its buttons; if not, it has the whole width over them. */
import * as React from 'react';

/** A line of what is written, in px (PromptEditor's `leading-[22px]` in a conversation). */
export const COMPOSER_LINE = 22;

/**
 * `box`: the words ([data-prompt-editor]) between what is marked data-composer-start and data-composer-end, which are as
 * wide in either shape: so the answer is the same whichever it has now. Were it ever not, it would change with every
 * picture drawn (0.6.1: the words had 2 px at either side on one line that were not reckoned with), so the same words
 * that did not fit are not put back on one line until they or the room change. `away`: the voice's row stands where the
 * buttons are, so they are found again after it.
 */
export function useOneLine(box: React.RefObject<HTMLElement | null>, text: string, away: boolean): boolean {
  const [fits, setFits] = React.useState(true);
  const read = React.useRef(() => {});
  const over = React.useRef<{ text: string; room: number } | null>(null);
  read.current = () => {
    const el = box.current, words = el?.querySelector<HTMLElement>('[data-prompt-editor]');
    if (!el || !words || !el.clientWidth) return;
    if (!text.trim()) { setFits(true); return; }
    /* the voice's row stands in place of the buttons for a while: as it was, until they are back */
    const start = el.querySelector<HTMLElement>('[data-composer-start]'), end = el.querySelector<HTMLElement>('[data-composer-end]');
    if (!start || !end) return;
    const style = getComputedStyle(el), px = (value: string) => Number.parseFloat(value) || 0;
    const room = el.clientWidth - px(style.paddingLeft) - px(style.paddingRight) - start.offsetWidth - end.offsetWidth - 2 * px(style.columnGap);
    const range = document.createRange();
    /* what is in its paragraph, not the paragraph, which is as wide as there is room */
    range.selectNodeContents(words.firstElementChild ?? words);
    const { width, height } = range.getBoundingClientRect();
    const fit = !text.includes('\n') && height < COMPOSER_LINE * 1.6 && width <= room - 2;
    if (!fit) over.current = { text, room };
    setFits(fit && !(over.current?.text === text && room <= over.current.room));
  };
  React.useLayoutEffect(() => read.current(), [text]);
  React.useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const seen = new ResizeObserver(() => read.current());
    seen.observe(el);
    /* buttons come and go at its end while a turn runs */
    for (const part of el.querySelectorAll('[data-prompt-editor], [data-composer-start], [data-composer-end]')) seen.observe(part);
    return () => seen.disconnect();
  }, [box, away]);
  return fits;
}
