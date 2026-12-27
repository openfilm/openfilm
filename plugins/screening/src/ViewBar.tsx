/**
 * The bar under the strip: the part of the film the strip shows, on the whole of it, for a mouse to take hold of. Its
 * middle dragged moves along the film, either end dragged brings the strip closer or farther, a press beside it goes
 * there. Drawn as the bar under Cut's timeline.
 */
import * as React from 'react';
import { stretched, thumbOf, type View } from './screening-model';

/** The bar's height, px: what the pointer has to take hold of; what is seen of it is thinner. */
export const VIEW_BAR_H = 14;
/** The least of it there is to hold, and each end's part of that, px. */
const THUMB_MIN = 48;
const END_W = 14;

export type ViewGrip = 'middle' | 'start' | 'end';

export function ViewBar({ view, duration, width, least, shown, onView, onHold }: {
  view: View; duration: number;
  /** its width, the strip's, px */
  width: number;
  /** the shortest part the strip shows, s */
  least: number;
  shown: boolean;
  onView: (view: View) => void;
  /** taken hold of, and let go of (null) */
  onHold: (grip: ViewGrip | null) => void;
}) {
  const drag = React.useRef<{ grip: ViewGrip; x: number; view: View } | null>(null);
  const thumb = thumbOf(view, duration, width, THUMB_MIN);
  const whole = view.span >= duration - 1e-3;
  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !width) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
    let from = view;
    if (x < thumb.left || x > thumb.left + thumb.width) {
      /* beside it: there, as far as it goes, and held */
      const room = width - thumb.width;
      from = { from: room > 0 ? (Math.max(0, Math.min(room, x - thumb.width / 2)) / room) * (duration - view.span) : 0, span: view.span };
      onView(from);
    }
    const grip = from !== view ? 'middle' : x < thumb.left + END_W ? 'start' : x > thumb.left + thumb.width - END_W ? 'end' : 'middle';
    drag.current = { grip, x: e.clientX, view: from };
    onHold(grip);
  };
  const move = (e: React.PointerEvent) => {
    const held = drag.current;
    if (!held) return;
    const dx = e.clientX - held.x;
    if (held.grip !== 'middle') { onView(stretched(held.view, held.grip, (dx / width) * duration, duration, least)); return; }
    const room = width - thumbOf(held.view, duration, width, THUMB_MIN).width;
    if (room > 0) onView({ from: held.view.from + (dx / room) * (duration - held.view.span), span: held.view.span });
  };
  const up = () => { if (drag.current) { drag.current = null; onHold(null); } };
  const end = 'absolute inset-y-0 grid cursor-ew-resize place-items-center';
  const line = 'h-[8px] w-[3px] rounded-full bg-[var(--text)] opacity-70';
  return (
    <div data-view-bar="" role="scrollbar" aria-orientation="horizontal" aria-valuemin={0} aria-valuemax={Math.round(duration)} aria-valuenow={Math.round(view.from)}
      className={`tl-range relative touch-none select-none transition-opacity duration-150 ${shown ? 'opacity-100' : 'opacity-0'}`} style={{ height: VIEW_BAR_H }}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up}>
      <span className="tl-range-thumb pointer-events-none absolute" style={{ left: thumb.left, width: thumb.width }} />
      <span className="absolute inset-y-0" style={{ left: thumb.left, width: thumb.width, cursor: whole ? 'default' : 'grab' }}>
        <span data-view-end="start" className={`${end} left-0`} style={{ width: END_W }}><span className={line} /></span>
        <span data-view-end="end" className={`${end} right-0`} style={{ width: END_W }}><span className={line} /></span>
      </span>
    </div>
  );
}
