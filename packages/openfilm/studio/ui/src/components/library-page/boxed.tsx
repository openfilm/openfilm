/**
 * Several things picked at once by a box drawn over them, begun where there are none (Studio; in Chat they are ticked
 * one by one). With ⌘ or ⇧ they are picked beside what was picked before. Near the top or the foot of the page it goes on
 * scrolling, and Esc puts the box away with what was picked as it was.
 *
 * What the box touches is asked of what lays things out (the wall, the list: of those only what is in sight is on the
 * page at all) and read off the page for everything else. The tiles light up as it goes over them; what is told of them,
 * beside the page and at its foot, waits until the box is let go of (library-picked holdPicked).
 */
import * as React from 'react';
import { clearPicked, holdPicked, pickedNow, setPicked, together } from '@/lib/library-picked';
import type { Box } from '@/lib/wall-layout';
import { BodyContext } from './body';
import { useDesk } from './desk';
import css from './page.module.css';
import type { Thing } from './things';

/** The keys of the things a box touches; the box as it is on the screen. */
type Touches = (box: Box) => readonly string[];
const layouts = new Set<Touches>();
/** For what draws only the things in sight: it says itself what a box touches (and says so on its element, `data-laid-out`). */
export function useLaidOut(touches: Touches): void {
  React.useEffect(() => { layouts.add(touches); return () => { layouts.delete(touches); }; }, [touches]);
}

/** What a box is not begun on. */
const TAKEN = '[data-thing], button, a, input, textarea, select, label, [role="button"], [role="slider"], [data-keep-picked]';
/** A hand is never quite still: how far it goes before it means a box (px). */
const MEANT = 5;
/** This near the page's top or foot it scrolls, the faster the further. */
const EDGE = 28;
const FASTEST = 30;
const between = (n: number, least: number, most: number) => Math.min(most, Math.max(least, n));

export function Boxed() {
  const desk = useDesk();
  const body = React.useContext(BodyContext);
  const box = React.useRef<HTMLElement>(null);
  React.useEffect(() => {
    const el = body.current;
    const drawn = box.current;
    if (!el || !drawn) return undefined;
    let stop: ((back?: boolean) => void) | null = null;
    const down = (event: PointerEvent) => {
      stop?.();
      if (event.button !== 0 || event.pointerType === 'touch' || (event.target as Element).closest(TAKEN)) return;
      /* on the scroll bar */
      if (event.clientX >= el.getBoundingClientRect().left + el.clientWidth) return;
      const from = { x: event.clientX, y: event.clientY + el.scrollTop };
      const beside = event.metaKey || event.ctrlKey || event.shiftKey;
      const was = pickedNow<Thing>();
      const long = el.scrollHeight;
      let at = { x: event.clientX, y: event.clientY };
      let on = false;
      let asked = 0;
      let had = '';
      el.style.userSelect = 'none';
      const touched = (over: Box): ReadonlySet<string> => {
        const keys = new Set<string>();
        for (const touches of layouts) for (const key of touches(over)) keys.add(key);
        for (const one of el.querySelectorAll<HTMLElement>('[data-thing]')) {
          if (one.closest('[data-laid-out]')) continue;
          const { left, top, right, bottom } = one.getBoundingClientRect();
          if (left < over.right && right > over.left && top < over.bottom && bottom > over.top) keys.add(one.dataset.thing!);
        }
        return keys;
      };
      const draw = () => {
        asked = 0;
        const room = el.getBoundingClientRect();
        const past = at.y < room.top + EDGE ? at.y - room.top - EDGE : at.y > room.bottom - EDGE ? at.y - room.bottom + EDGE : 0;
        if (past) {
          const stood = el.scrollTop;
          el.scrollTop = between(stood + between(past / 3, -FASTEST, FASTEST), 0, long - el.clientHeight);
          if (el.scrollTop !== stood) soon();
        }
        const y = from.y - el.scrollTop;
        const over: Box = { left: Math.min(from.x, at.x), right: Math.max(from.x, at.x), top: Math.min(y, at.y), bottom: Math.max(y, at.y) };
        const [left, right] = [between(over.left - room.left, 0, el.clientWidth), between(over.right - room.left, 0, el.clientWidth)];
        const [top, bottom] = [between(over.top - room.top + el.scrollTop, 0, long), between(over.bottom - room.top + el.scrollTop, 0, long)];
        drawn.style.cssText = `display:block;left:${left}px;top:${top}px;width:${right - left}px;height:${bottom - top}px`;
        const keys = touched(over);
        const inside = desk.order.current.filter((thing) => keys.has(thing.key));
        const now = inside.map((thing) => thing.key).join('\n');
        if (now === had) return;
        had = now;
        setPicked({ list: together(beside ? [...was.list.filter((thing) => !keys.has(thing.key)), ...inside] : inside), anchor: inside.at(-1)?.key ?? null });
      };
      const soon = () => { if (!asked) asked = requestAnimationFrame(draw); };
      const move = (to: PointerEvent) => {
        at = { x: to.clientX, y: to.clientY };
        if (!on) {
          if (Math.hypot(at.x - event.clientX, at.y - event.clientY) < MEANT) return;
          on = true;
          if (!beside) clearPicked();
          holdPicked(true);
          try { el.setPointerCapture(event.pointerId); } catch { /* it is up again already */ }
          el.dataset.boxing = '';
        }
        soon();
      };
      const up = () => stop?.();
      const key = (press: KeyboardEvent) => { if (on && press.key === 'Escape') { press.preventDefault(); press.stopImmediatePropagation(); stop?.(true); } };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
      window.addEventListener('blur', up);
      window.addEventListener('keydown', key, true);
      stop = (back) => {
        stop = null;
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        window.removeEventListener('blur', up);
        window.removeEventListener('keydown', key, true);
        el.style.userSelect = '';
        if (!on) return;
        /* the last of it, where it was let go of */
        if (asked) { cancelAnimationFrame(asked); if (!back) { draw(); cancelAnimationFrame(asked); } }
        drawn.style.display = '';
        delete el.dataset.boxing;
        if (back) setPicked(was);
        holdPicked(false);
        /* the click that comes as the hand lets go is no press beside the things: at once, or, put away with Esc, later;
           with the next press it is over in any case */
        const swallow = (click: MouseEvent) => { click.preventDefault(); click.stopImmediatePropagation(); off(); };
        const off = () => { window.removeEventListener('click', swallow, true); window.removeEventListener('pointerdown', off, true); };
        window.addEventListener('click', swallow, true);
        window.addEventListener('pointerdown', off, true);
        if (!back) setTimeout(off, 0);
      };
    };
    el.addEventListener('pointerdown', down);
    return () => { el.removeEventListener('pointerdown', down); stop?.(true); };
  }, [body, desk]);
  return <i ref={box} className={css.boxed} aria-hidden data-library-box="" />;
}
