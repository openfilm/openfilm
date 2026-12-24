/**
 * One of the icons of Chat's home held by the pointer. It is carried anywhere on the page. Over the icons they make room
 * for it, and let go there it stands there; let go on the place to write it is taken into use, and on the place that is
 * there meanwhile at the top of the page it is taken off it. Escape lets it go where it was.
 */
import * as React from 'react';
import { placed, type ThingId } from '@/lib/home-page';
import type { Thing } from './things';

export interface Held {
  thing: Thing;
  /** where its icon is, in the window */
  x: number; y: number;
  /** the icons as they stand with it among them */
  order: readonly ThingId[];
  /** what is under it */
  over: 'pad' | 'say' | 'off' | null;
}

/* how far the pointer goes, in px, before a press is a drag */
const SLACK = 6;
/* how near the icons it has to be for them to make room */
const NEAR = 44;
const within = (box: DOMRect, x: number, y: number, by = 0) => x >= box.left - by && x <= box.right + by && y >= box.top - by && y <= box.bottom + by;

export function useHolding({ ids, onPlace, onUse, onOff }: { ids: readonly ThingId[]; onPlace: (order: readonly ThingId[], thing: Thing) => void; onUse: (thing: Thing) => void; onOff: (thing: Thing) => void }) {
  const [held, setHeld] = React.useState<Held | null>(null);
  /* where it was let go, for its icon to come from (Pad) */
  const landed = React.useRef<{ id: ThingId; x: number; y: number } | null>(null);
  /* the click that ends a drag is none */
  const dragged = React.useRef(false);
  const latest = React.useRef({ ids, onPlace, onUse, onOff });
  latest.current = { ids, onPlace, onUse, onOff };

  const hold = React.useCallback((event: React.PointerEvent<HTMLElement>, thing: Thing) => {
    if (event.button !== 0) return;
    const from = { x: event.clientX, y: event.clientY }, face = (event.currentTarget.querySelector('[data-face]') ?? event.currentTarget).getBoundingClientRect();
    const grip = { x: (from.x - face.left) / face.width, y: (from.y - face.top) / face.height };
    const began = latest.current.ids;
    let now: Held | null = null;
    const move = (e: PointerEvent) => {
      if (!e.buttons) { end(false); return; }
      if (!now && Math.hypot(e.clientX - from.x, e.clientY - from.y) < SLACK) return;
      const pad = document.querySelector<HTMLElement>('[data-home-pad]'), say = document.querySelector('[data-chat-home-composer]')?.getBoundingClientRect(), off = document.querySelector('[data-home-off]')?.getBoundingClientRect();
      const box = pad?.getBoundingClientRect(), side = Number(pad?.dataset.side) || face.width;
      let order = now?.order ?? began;
      const over = off && within(off, e.clientX, e.clientY, 18) ? 'off' : say && within(say, e.clientX, e.clientY) ? 'say' : box && within(box, e.clientX, e.clientY, NEAR) ? 'pad' : null;
      if (over === 'pad' && pad && box) {
        /* the nearest place there is, wherever they are on their way to now (a tile moves by its transform alone) */
        let nearest = 0, least = Infinity;
        [...pad.querySelectorAll<HTMLElement>('[data-thing], [data-plus]')].forEach((tile, i) => {
          const away = Math.hypot(e.clientX - (box.left + tile.offsetLeft + tile.offsetWidth / 2), e.clientY - (box.top + tile.offsetTop + side / 2));
          if (away < least) { least = away; nearest = i; }
        });
        order = placed(order, thing.id, nearest);
      } else if (!began.includes(thing.id)) order = began;
      now = { thing, x: e.clientX - Math.min(1, Math.max(0, grip.x)) * side, y: e.clientY - Math.min(1, Math.max(0, grip.y)) * side, order, over };
      setHeld(now);
    };
    const end = (kept: boolean) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', key, true);
      if (!now) return;
      dragged.current = true;
      setTimeout(() => { dragged.current = false; }, 0);
      const last = now;
      now = null;
      landed.current = { id: thing.id, x: last.x, y: last.y };
      setHeld(null);
      if (!kept) return;
      if (last.over === 'say') latest.current.onUse(thing);
      else if (last.over === 'off') latest.current.onOff(thing);
      else if (last.order !== began) latest.current.onPlace(last.order, thing);
    };
    const up = () => end(true), cancel = () => end(false);
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && now) { e.preventDefault(); e.stopImmediatePropagation(); end(false); } };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', key, true);
  }, []);
  return { held, hold, landed, dragged };
}
export type Holding = ReturnType<typeof useHolding>;
