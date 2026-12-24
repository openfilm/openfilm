/**
 * A mask's shape drawn on the picture: a press puts a point, a press dragged bends the line through it, a press on the
 * first point (or a double-click, or Enter) closes it, and the mask is written once. Delete takes the last point back,
 * Esc gives the drawing up. Every press and key is the drawing's own meanwhile: none reaches what is under it.
 */
import * as React from 'react';

import { useT } from 'openfilm/studio/react';
import { placedPoints, sideOf, type PathPoint } from '@openfilm/film/page';
import { drawnPen, toLocal, type MaskSession } from '../lib/stage-mask';
import { PointMark, Stroke } from './StageMaskOverlay';
import type { FrameGeometry } from './StageTransformFrame';

type P = { x: number; y: number };
/** As near to the first point as this (px on the overlay), a press closes the line. */
const NEAR = 10;
/** The drawing reaches this far past the picture: a point can lie on its very edge, or off it. */
const PAST = 24;

export function StageMaskDraw({ frame, session, keys }: {
  /** The box the mask is drawn in, on the overlay. */
  frame: FrameGeometry;
  session: MaskSession;
  /** A key pressed, before anything else has it: true when it was the drawing's. */
  keys: React.RefObject<((e: KeyboardEvent) => boolean) | null>;
}) {
  const t = useT();
  const rootRef = React.useRef<HTMLDivElement | null>(null);
  /* the points so far, in shares of the box: the picture may be zoomed meanwhile */
  const [points, setPoints] = React.useState<PathPoint[]>([]);
  const [hover, setHover] = React.useState<P | null>(null);
  const bend = React.useRef<{ from: P; id: number } | null>(null);
  const closing = React.useRef(false);

  const box = { w: Math.max(1, frame.w), h: Math.max(1, frame.h) };
  const placed = placedPoints(points, box.w, box.h);
  const share = (e: { clientX: number; clientY: number }): P => {
    const r = rootRef.current?.getBoundingClientRect();
    const p = toLocal(frame, { x: e.clientX - (r?.left ?? 0) - PAST, y: e.clientY - (r?.top ?? 0) - PAST });
    return { x: p.x / box.w, y: p.y / box.h };
  };
  /* three points, or two with a bend, hold something in */
  const whole = (list: readonly PathPoint[]) => list.length > 2 || (list.length === 2 && list.some((p) => p.ox || p.oy || p.ix || p.iy));
  const atFirst = (p: P) => { const first = points[0]; return Boolean(first && whole(points) && Math.hypot((first.x - p.x) * box.w, (first.y - p.y) * box.h) <= NEAR); };
  const finish = () => { if (whole(points)) session.draw?.done(drawnPen(points, box, session.mask)); };

  React.useEffect(() => {
    keys.current = (e) => {
      if (e.key === 'Escape') session.draw?.cancel();
      else if (e.key === 'Enter') finish();
      else if (e.key === 'Delete' || e.key === 'Backspace' || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z')) setPoints((list) => list.slice(0, -1));
      else return e.key.startsWith('Arrow');
      return true;
    };
    return () => { keys.current = null; };
  });

  /* the line so far, and from its last point to the pointer */
  const line = placed.slice(1).map((_, i) => { const [a, b, c, d] = sideOf(placed, i); return `${i ? '' : `M${a.x} ${a.y}`}C${b.x} ${b.y} ${c.x} ${c.y} ${d.x} ${d.y}`; }).join('');
  const last = placed[placed.length - 1], near = hover ? atFirst(hover) : false;
  const to = near && placed[0] ? placed[0] : hover ? { x: hover.x * box.w, y: hover.y * box.h } : null;
  const next = last && to && !bend.current ? `M${last.x} ${last.y}C${last.x + last.ox} ${last.y + last.oy} ${near ? `${to.x + placed[0]!.ix} ${to.y + placed[0]!.iy}` : `${to.x} ${to.y}`} ${to.x} ${to.y}` : '';
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const high = hover ? hover.y > 0.5 : false;

  return (
    <div
      ref={rootRef}
      data-mask-draw
      role="application"
      aria-label={t('plugin.cut.stageMask.draw')}
      className="absolute z-[8]"
      style={{ inset: -PAST, touchAction: 'none', cursor: near ? 'pointer' : 'crosshair' }}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.button !== 0) return;
        e.preventDefault();
        const p = share(e);
        if (atFirst(p)) { closing.current = true; return; }
        /* the second press of a double-click is where the first one put its point */
        const before = points[points.length - 1];
        if (before && Math.hypot((before.x - p.x) * box.w, (before.y - p.y) * box.h) < 3) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        bend.current = { from: p, id: e.pointerId };
        setPoints([...points, { x: p.x, y: p.y, ix: 0, iy: 0, ox: 0, oy: 0 }]);
      }}
      onPointerMove={(e) => {
        e.stopPropagation();
        const p = share(e), b = bend.current;
        setHover(p);
        if (!b) return;
        const d = { x: p.x - b.from.x, y: p.y - b.from.y }, far = Math.hypot(d.x * box.w, d.y * box.h) > 3;
        setPoints((list) => list.map((q, i) => (i === list.length - 1 ? { ...q, ox: far ? d.x : 0, oy: far ? d.y : 0, ix: far ? -d.x : 0, iy: far ? -d.y : 0 } : q)));
      }}
      onPointerUp={(e) => {
        e.stopPropagation();
        bend.current = null;
        if (closing.current) { closing.current = false; finish(); }
      }}
      onPointerCancel={(e) => { e.stopPropagation(); bend.current = null; closing.current = false; }}
      onPointerLeave={() => { if (!bend.current) setHover(null); }}
      onDoubleClick={(e) => { e.stopPropagation(); finish(); }}
      onClick={stop}
      onContextMenu={(e) => { e.stopPropagation(); e.preventDefault(); }}
    >
      <div
        className="pointer-events-none absolute"
        style={{ left: PAST + frame.cx - frame.w / 2, top: PAST + frame.cy - frame.h / 2, width: frame.w, height: frame.h, transform: frame.r ? `rotate(${frame.r}deg)` : undefined }}
      >
        <svg aria-hidden className="absolute left-0 top-0 overflow-visible" width={box.w} height={box.h}>
          {line ? <Stroke d={line} /> : null}
          {next ? <Stroke d={next} thin dashed /> : null}
          {last && bend.current && (last.ox || last.oy) ? <Stroke d={`M${last.x + last.ix} ${last.y + last.iy}L${last.x + last.ox} ${last.y + last.oy}`} thin /> : null}
        </svg>
        {placed.map((p, i) => <PointMark key={i} at={p} i={i} on={i === 0 ? near : i === placed.length - 1} />)}
      </div>
      {/* what to do, away from where the pointer is */}
      <div
        className="pointer-events-none absolute left-1/2 z-[1] -translate-x-1/2 whitespace-nowrap rounded-[6px] px-2.5 py-1 text-[11px] font-medium leading-[16px] text-white"
        style={{ ...(high ? { top: PAST + 10 } : { bottom: PAST + 10 }), background: 'rgba(30,30,30,.86)' }}
      >
        {t(points.length ? 'plugin.cut.stageMask.drawMore' : 'plugin.cut.stageMask.drawHint')}
      </div>
    </div>
  );
}
