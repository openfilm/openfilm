/**
 * A mask edited on the picture (the inspector's Mask › Edit on picture): its outline over the clip or layer in hand,
 * turned with it, and its handles — a press inside moves it (anywhere in the box for a line or a band), the squares
 * resize it, the round knob above turns it, the knob below pulled outward feathers it. The geometry is lib/stage-mask's.
 *
 * A drag shows on the picture as it goes (the session's preview, a frame at a time) and is written once, at the
 * release: one change, one undo step. Esc during a drag gives it up. Its presses are its own: none reaches the stage
 * (which would move the clip or start a marquee); a press elsewhere goes on to the stage as usual. The arrow keys move
 * it a pixel of the film at a time (Shift: ten), shown at once and written once they stop.
 *
 * A shape drawn by hand shows its points too: one is dragged, the ends of its bar bend the line there, a press on the
 * line puts a point there, a double-click makes a corner round and a round one a corner. A point pressed is in hand:
 * the arrow keys move it, Delete takes it off the line, Esc lets it go.
 */
import * as React from 'react';

import { FRAME_COLOR, GestureHint, type FrameGeometry } from './StageTransformFrame';
import { useT } from 'openfilm/studio/react';
import { HEART_D, STAR_D, type Mask } from '@openfilm/film/page';
import {
  draggedMask, featherPx, handlePivot, lineInBox, maskFrame, maskHandles, nearestOnLine, penPoints, roundedPoint, toLocal, withPenPoints, withPointOn,
  withoutPoint, type MaskDrag, type MaskHandleId, type MaskSession,
} from '../lib/stage-mask';

type P = { x: number; y: number };

/** A resize cursor for a handle turned `angle` degrees (as the frame's). */
function resizeCursor(angle: number): string {
  const a = ((angle % 180) + 180) % 180;
  if (a < 22.5 || a >= 157.5) return 'ew-resize';
  if (a < 67.5) return 'nwse-resize';
  if (a < 112.5) return 'ns-resize';
  return 'nesw-resize';
}
const HANDLE_ANGLE: Record<MaskHandleId, number> = { e: 0, w: 0, n: 90, s: 90, nw: 45, se: 45, ne: 135, sw: 135 };

const fmt = (n: number) => String(Math.round(n * 10) / 10);

/** Arrow keys write what they moved this long after the last one. */
const NUDGE_WRITE_MS = 350;

export function StageMaskOverlay({ frame, session, giveUp, nudge, keys, px }: {
  /** The box the mask is drawn in, on the overlay (whole: a crop does not move a mask). */
  frame: FrameGeometry;
  session: MaskSession;
  /** Gives up the drag there is, false without one: what the stage asks on Esc before it lets the thing in hand go. */
  giveUp: React.RefObject<(() => boolean) | null>;
  /** Moves it so many of the film's pixels: what the stage does with the arrow keys while its handles are there. */
  nudge: React.RefObject<((dx: number, dy: number) => void) | null>;
  /** A key pressed, before anything else has it: true when it was the mask's own. */
  keys: React.RefObject<((e: KeyboardEvent) => boolean) | null>;
  /** One pixel of the film, on the overlay. */
  px: number;
}) {
  const t = useT();
  const rootRef = React.useRef<HTMLDivElement | null>(null);
  const sessionRef = React.useRef(session);
  sessionRef.current = session;
  /* what is drawn while dragging, and after the release until the written mask comes back as the session's */
  const [live, setLive] = React.useState<Mask | null>(null);
  const [hint, setHint] = React.useState<{ x: number; y: number; text: string } | null>(null);
  const drag = React.useRef<{ kind: MaskDrag; m0: Mask; from: P; frame: FrameGeometry; el: Element; pointerId: number; last: Mask; was: Mask } | null>(null);
  /* the point of a shape drawn by hand that is in hand, and where one would be put on its line (the shape's own px) */
  const [point, setPoint] = React.useState<number | null>(null);
  const [ghost, setGhost] = React.useState<P | null>(null);
  const previewRaf = React.useRef(0);
  const settle = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    if (drag.current || pressed.current) return;
    setLive(null);
  }, [session]);
  React.useEffect(() => () => {
    if (previewRaf.current) cancelAnimationFrame(previewRaf.current);
    if (settle.current) clearTimeout(settle.current);
  }, []);

  const stagePoint = (e: { clientX: number; clientY: number }): P => {
    const r = rootRef.current?.getBoundingClientRect();
    return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) };
  };
  const end = () => {
    const d = drag.current;
    drag.current = null;
    if (previewRaf.current) { cancelAnimationFrame(previewRaf.current); previewRaf.current = 0; }
    setHint(null);
    try { if (d?.el.hasPointerCapture(d.pointerId)) d.el.releasePointerCapture(d.pointerId); } catch { /* gone already */ }
    return d;
  };
  const cancel = () => {
    const d = end();
    if (!d) return;
    setLive(null);
    sessionRef.current.cancel();
  };
  const write = (last: Mask, to: MaskSession) => {
    setLive(last);
    to.commit(last);
    /* a write refused never comes back: the mask as written shows again */
    if (settle.current) clearTimeout(settle.current);
    settle.current = setTimeout(() => { if (!drag.current) setLive(null); }, 2000);
  };
  const finish = () => {
    const d = end();
    if (!d) return;
    if (JSON.stringify(d.last) === JSON.stringify(d.was)) { setLive(null); return; }
    write(d.last, sessionRef.current);
  };
  /* moved by the arrow keys and not written yet: from where, how far (the film's px), and whose it is */
  const pressed = React.useRef<{ m0: Mask; x: number; y: number; last: Mask; session: MaskSession; timer: ReturnType<typeof setTimeout> | null } | null>(null);
  const flush = () => {
    const n = pressed.current;
    pressed.current = null;
    if (!n) return;
    if (n.timer) clearTimeout(n.timer);
    write(n.last, n.session);
  };
  const step = (e: { clientX: number; clientY: number; shiftKey: boolean; altKey: boolean }) => {
    const d = drag.current;
    if (!d) return;
    const p = stagePoint(e);
    const box = { w: Math.max(1, d.frame.w), h: Math.max(1, d.frame.h) };
    const next = draggedMask(d.m0, d.kind, box, d.from, toLocal(d.frame, p), { shift: e.shiftKey, alt: e.altKey });
    d.last = next;
    setLive(next);
    const text = d.kind.kind === 'point' || d.kind.kind === 'way' ? null : d.kind.kind === 'move' ? `X ${fmt(next.x)}%  Y ${fmt(next.y)}%`
      : d.kind.kind === 'turn' ? `${fmt(next.rotate)}°`
        : d.kind.kind === 'feather' ? `${t('plugin.cut.inspector.maskFeather')} ${fmt(next.feather)}%`
          : next.shape === 'mirror' ? `${fmt(next.h)}%` : `${fmt(next.w)}% × ${fmt(next.h)}%`;
    setHint(text ? { x: p.x, y: p.y, text } : null);
    if (!previewRaf.current) {
      previewRaf.current = requestAnimationFrame(() => {
        previewRaf.current = 0;
        if (drag.current) sessionRef.current.preview(drag.current.last);
      });
    }
  };

  React.useEffect(() => {
    giveUp.current = () => {
      if (!drag.current) return false;
      cancel();
      return true;
    };
    return () => { giveUp.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const flushRef = React.useRef(flush);
  flushRef.current = flush;
  React.useEffect(() => () => flushRef.current(), []);

  const m = live ?? session.mask;
  const box = { w: Math.max(1, frame.w), h: Math.max(1, frame.h) };
  React.useEffect(() => {
    nudge.current = (dx, dy) => {
      if (drag.current) return;
      const n = pressed.current ?? { m0: m, x: 0, y: 0, last: m, session: sessionRef.current, timer: null };
      n.x += dx; n.y += dy;
      /* along the film, however the thing it is on is turned */
      const from = toLocal(frame, { x: frame.cx, y: frame.cy }), to = toLocal(frame, { x: frame.cx + n.x * px, y: frame.cy + n.y * px });
      n.last = draggedMask(n.m0, pen && point != null && points[point] ? { kind: 'point', i: point } : { kind: 'move' }, box, from, to, { shift: false, alt: false });
      if (n.timer) clearTimeout(n.timer);
      n.timer = setTimeout(() => flushRef.current(), NUDGE_WRITE_MS);
      pressed.current = n;
      setLive(n.last);
      n.session.preview(n.last);
    };
    return () => { nudge.current = null; };
  });
  const f = maskFrame(m, box);
  const handles = maskHandles(m, box);
  const pen = m.shape === 'pen';
  const points = pen ? penPoints(m, box) : [];
  /** A place of the overlay in the shape's own px, as its points are said in. */
  const ownPx = (p: P): P => { const dx = p.x - f.cx, dy = p.y - f.cy; return { x: dx * ux.x + dy * ux.y, y: dx * uy.x + dy * uy.y }; };
  React.useEffect(() => { if (!pen) { setPoint(null); setGhost(null); } }, [pen]);
  React.useEffect(() => {
    keys.current = (e) => {
      if (!pen || point == null || !points[point] || drag.current) return false;
      if (e.key === 'Escape') { setPoint(null); return true; }
      if ((e.key !== 'Delete' && e.key !== 'Backspace') || e.metaKey || e.ctrlKey || e.altKey) return false;
      flush();
      const next = withoutPoint(points, point);
      setPoint(null);
      if (next) write(withPenPoints(m, box, next), sessionRef.current);
      return true;
    };
    return () => { keys.current = null; };
  });
  const fpx = featherPx(m, box);
  const line = m.shape === 'linear' || m.shape === 'mirror';
  const rad = (f.r * Math.PI) / 180;
  const ux = { x: Math.cos(rad), y: Math.sin(rad) };
  const uy = { x: -Math.sin(rad), y: Math.cos(rad) };
  const at = (a: number, b: number): P => ({ x: f.cx + ux.x * a + uy.x * b, y: f.cy + ux.y * a + uy.y * b });
  const segment = (off: number, key: string, dashed?: boolean) => {
    const seg = lineInBox(at(0, off), ux, box.w, box.h);
    return seg ? <Stroke key={key} d={`M${seg[0].x} ${seg[0].y}L${seg[1].x} ${seg[1].y}`} dashed={dashed} /> : null;
  };
  /* an ellipse `grow` px out of the mask's (its feather's outer edge) */
  const ellipsePath = (grow: number) => {
    const w = Math.max(0, f.w / 2 + grow);
    const h = Math.max(0, f.h / 2 + grow);
    return `M${f.cx - w} ${f.cy}a${w} ${h} 0 1 0 ${2 * w} 0a${w} ${h} 0 1 0 ${-2 * w} 0Z`;
  };

  return (
    <div
      ref={rootRef}
      className="pointer-events-none absolute left-0 top-0 z-[6]"
      onPointerDown={(e) => {
        const part = (e.target as HTMLElement | null)?.closest('[data-mask-kind]');
        if (!part || e.button !== 0) { setPoint(null); return; }
        e.stopPropagation();
        e.preventDefault();
        const kind = part.getAttribute('data-mask-kind');
        const from = toLocal(frame, stagePoint(e));
        const begin = (dk: MaskDrag, m0: Mask, last: Mask) => {
          flush();
          if (settle.current) { clearTimeout(settle.current); settle.current = null; }
          /* what is pressed may be drawn anew as it is dragged (a point just put on the line): the overlay keeps the pointer */
          const el = dk.kind === 'point' || dk.kind === 'way' ? e.currentTarget : part;
          el.setPointerCapture(e.pointerId);
          drag.current = { kind: dk, m0, from, frame, el, pointerId: e.pointerId, last, was: m };
        };
        if (kind === 'side') {
          const on = nearestOnLine(points, ownPx(from));
          const more = withPenPoints(m, box, withPointOn(points, on.side, on.t));
          begin({ kind: 'point', i: on.side + 1 }, more, more);
          setPoint(on.side + 1); setGhost(null); setLive(more);
          return;
        }
        const i = Number(part.getAttribute('data-mask-point') ?? -1);
        if (kind === 'point' || kind === 'way') {
          begin(kind === 'point' ? { kind, i } : { kind, i, side: part.getAttribute('data-mask-way') === 'in' ? 'in' : 'out' }, m, m);
          setPoint(i);
          return;
        }
        setPoint(null);
        const handle = part.getAttribute('data-mask-handle') as MaskHandleId | null;
        const dk: MaskDrag | null = kind === 'move' ? { kind: 'move' } : kind === 'turn' ? { kind: 'turn' } : kind === 'feather' ? { kind: 'feather' }
          : kind === 'resize' && handle ? { kind: 'resize', handle: handlePivot(handle) } : null;
        if (dk) begin(dk, m, m);
      }}
      onPointerMove={(e) => {
        if (drag.current) { e.stopPropagation(); step(e); return; }
        if (!pen) return;
        const over = (e.target as Element | null)?.getAttribute?.('data-mask-kind') === 'side';
        setGhost(over ? nearestOnLine(points, ownPx(toLocal(frame, stagePoint(e)))).at : null);
      }}
      onPointerLeave={() => setGhost(null)}
      onPointerUp={(e) => { if (!drag.current) return; e.stopPropagation(); step(e); finish(); }}
      onPointerCancel={(e) => { if (!drag.current) return; e.stopPropagation(); finish(); }}
      /* the system took the pointer: kept where it last was, as the stage's own gestures are */
      onLostPointerCapture={(e) => { e.stopPropagation(); if (drag.current) finish(); }}
      onDoubleClick={(e) => {
        /* (a point pressed gave the overlay the pointer, and with it this event: what is under it is asked) */
        const part = document.elementsFromPoint(e.clientX, e.clientY).find((el) => el.hasAttribute('data-mask-kind') && e.currentTarget.contains(el));
        if (!part) return;
        e.stopPropagation();
        const i = Number(part.getAttribute('data-mask-point') ?? -1);
        if (part.getAttribute('data-mask-kind') === 'point' && points[i]) write(withPenPoints(m, box, roundedPoint(points, i)), sessionRef.current);
      }}
    >
      <div
        className="absolute"
        style={{
          left: frame.cx - frame.w / 2,
          top: frame.cy - frame.h / 2,
          width: frame.w,
          height: frame.h,
          transform: frame.r ? `rotate(${frame.r}deg)` : undefined,
        }}
      >
        {/* moved from inside the shape; a line or a band from anywhere in the box */}
        <div
          data-mask-kind="move"
          aria-label={t('plugin.cut.stageMask.move')}
          className={`pointer-events-auto absolute ${drag.current?.kind.kind === 'move' ? 'cursor-grabbing' : 'cursor-move'}`}
          style={line ? { inset: 0 } : {
            left: f.cx - Math.max(f.w, 12) / 2,
            top: f.cy - Math.max(f.h, 12) / 2,
            width: Math.max(f.w, 12),
            height: Math.max(f.h, 12),
            transform: f.r ? `rotate(${f.r}deg)` : undefined,
          }}
        />
        <svg aria-hidden className="pointer-events-none absolute left-0 top-0 overflow-visible" width={box.w} height={box.h}>
          {m.shape === 'linear' ? (
            <>
              {segment(0, 'line')}
              {fpx > 0 ? <>{segment(fpx / 2, 'a', true)}{segment(-fpx / 2, 'b', true)}</> : null}
            </>
          ) : m.shape === 'mirror' ? (
            <>
              {segment(-f.h / 2, 'top')}
              {segment(f.h / 2, 'bottom')}
              {fpx > 0 ? <>{segment(-f.h / 2 - fpx / 2, 'ta', true)}{segment(f.h / 2 + fpx / 2, 'ba', true)}</> : null}
            </>
          ) : m.shape === 'ellipse' ? (
            <>
              <Stroke d={ellipsePath(0)} />
              {fpx > 0 ? <Stroke d={ellipsePath(fpx / 2)} dashed /> : null}
            </>
          ) : m.shape === 'rect' ? (
            <g transform={`rotate(${f.r} ${f.cx} ${f.cy})`}>
              <Stroke rect={{ x: f.cx - f.w / 2, y: f.cy - f.h / 2, w: f.w, h: f.h, r: Math.min((m.radius / 100) * Math.min(box.w, box.h), f.w / 2, f.h / 2) }} />
              {fpx > 0 ? <Stroke rect={{ x: f.cx - f.w / 2 - fpx / 2, y: f.cy - f.h / 2 - fpx / 2, w: f.w + fpx, h: f.h + fpx, r: 0 }} dashed /> : null}
            </g>
          ) : (
            <g transform={`translate(${f.cx} ${f.cy}) rotate(${f.r}) scale(${Math.max(f.w, 0.01) / 2} ${Math.max(f.h, 0.01) / 2})`}>
              <Stroke d={m.shape === 'star' ? STAR_D : m.shape === 'heart' ? HEART_D : m.path} scaled />
              {pen ? (
                <path
                  data-mask-kind="side"
                  d={m.path}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={14}
                  vectorEffect="non-scaling-stroke"
                  style={{ pointerEvents: 'stroke', cursor: 'copy' }}
                />
              ) : null}
            </g>
          )}
          {/* the knobs' stems */}
          {handles.turn && !line && !pen ? <Stroke d={`M${at(0, -f.h / 2).x} ${at(0, -f.h / 2).y}L${handles.turn.x} ${handles.turn.y}`} thin /> : null}
          {pen ? (() => {
            /* the frame its corner squares are the corners of, a little off the line */
            const [nw, ne, se, sw] = (['nw', 'ne', 'se', 'sw'] as const).map((id) => handles.resize.find((r) => r.id === id)!.at);
            return <Stroke d={`M${nw!.x} ${nw!.y}L${ne!.x} ${ne!.y}L${se!.x} ${se!.y}L${sw!.x} ${sw!.y}Z`} thin dashed />;
          })() : null}
          {handles.feather && !pen ? (() => {
            const from = line ? at(0, m.shape === 'mirror' ? -f.h / 2 : 0) : at(0, f.h / 2);
            return <Stroke d={`M${from.x} ${from.y}L${handles.feather.at.x} ${handles.feather.at.y}`} thin dashed />;
          })() : null}
          {handles.turn && line ? <Stroke d={`M${f.cx} ${f.cy}L${handles.turn.x} ${handles.turn.y}`} thin /> : null}
        </svg>
        {/* the point a line or a band goes through */}
        {line ? <Dot at={{ x: f.cx, y: f.cy }} size={8} kind="move" label={t('plugin.cut.stageMask.move')} cursor="move" /> : null}
        {handles.resize.map((h) => (
          <div
            key={h.id}
            data-mask-kind="resize"
            data-mask-handle={h.id}
            aria-label={t('plugin.cut.stageMask.resize')}
            className="pointer-events-auto absolute flex items-center justify-center"
            style={{
              left: h.at.x - 7,
              top: h.at.y - 7,
              width: 14,
              height: 14,
              transform: f.r ? `rotate(${f.r}deg)` : undefined,
              cursor: resizeCursor(HANDLE_ANGLE[h.id] + f.r + frame.r),
            }}
          >
            <span className="block h-[8px] w-[8px] bg-white" style={{ border: `1px solid ${FRAME_COLOR}` }} />
          </div>
        ))}
        {ghost && point == null ? <PointMark at={at(ghost.x, ghost.y)} ghost /> : null}
        {points.map((p, i) => {
          const here = at(p.x, p.y), on = point === i;
          return (
            <React.Fragment key={i}>
              {on ? ([['in', p.ix, p.iy], ['out', p.ox, p.oy]] as const).filter(([, x, y]) => x || y).map(([side, x, y]) => (
                <Way key={side} from={here} at={at(p.x + x, p.y + y)} i={i} side={side} label={t('plugin.cut.stageMask.bend')} />
              )) : null}
              <PointMark at={here} i={i} on={on} label={t('plugin.cut.stageMask.point')} />
            </React.Fragment>
          );
        })}
        {handles.turn ? <Dot at={handles.turn} size={10} kind="turn" label={t('plugin.cut.stageMask.turn')} cursor="grab" /> : null}
        {handles.feather ? (
          <Dot at={handles.feather.at} size={10} kind="feather" label={t('plugin.cut.stageMask.feather')} cursor={resizeCursor(90 + f.r + frame.r)} filled />
        ) : null}
      </div>
      {hint ? <GestureHint x={hint.x} y={hint.y} text={hint.text} /> : null}
    </div>
  );
}

/** An outline: a dark line under a white one, to show on any picture. */
export function Stroke({ d, rect, dashed, thin, scaled }: {
  d?: string;
  rect?: { x: number; y: number; w: number; h: number; r: number };
  dashed?: boolean;
  thin?: boolean;
  /** Drawn in a scaled group: the stroke keeps its width on screen. */
  scaled?: boolean;
}) {
  const common = { fill: 'none', vectorEffect: scaled ? 'non-scaling-stroke' as const : undefined, strokeLinejoin: 'round' as const };
  const shape = (stroke: string, width: number, dash?: string) => (rect
    ? <rect x={rect.x} y={rect.y} width={Math.max(0, rect.w)} height={Math.max(0, rect.h)} rx={rect.r} stroke={stroke} strokeWidth={width} strokeDasharray={dash} {...common} />
    : <path d={d} stroke={stroke} strokeWidth={width} strokeDasharray={dash} {...common} />);
  return (
    <>
      {shape('rgba(0,0,0,.45)', thin ? 2 : 3, dashed ? '4 3' : undefined)}
      {shape(dashed ? 'rgba(255,255,255,.8)' : '#fff', thin ? 1 : 1.5, dashed ? '4 3' : undefined)}
    </>
  );
}

/** A point of a shape drawn by hand; one in hand is filled. Without a `label` it is only seen, and takes no press. */
export function PointMark({ at, i, on, ghost, label }: { at: P; i?: number; on?: boolean; ghost?: boolean; label?: string }) {
  return (
    <div
      {...(label ? { role: 'button', 'data-mask-kind': 'point', 'data-mask-point': i, 'aria-label': label, 'aria-pressed': Boolean(on) } : { 'aria-hidden': true, 'data-drawn-point': i })}
      className={`absolute flex items-center justify-center ${label ? 'pointer-events-auto cursor-move' : 'pointer-events-none'} ${ghost ? 'opacity-70' : ''}`}
      style={{ left: at.x - 8, top: at.y - 8, width: 16, height: 16 }}
    >
      <span
        className="block rounded-full"
        style={{
          width: 9, height: 9, background: on ? FRAME_COLOR : '#fff', border: `1.5px solid ${on ? '#fff' : FRAME_COLOR}`, boxShadow: '0 0 0 0.5px rgba(0,0,0,.25), 0 1px 3px rgba(0,0,0,.3)',
        }}
      />
    </div>
  );
}

/** One end of a point's bar, and the bar to it. */
function Way({ from, at, i, side, label }: { from: P; at: P; i: number; side: 'in' | 'out'; label: string }) {
  const length = Math.hypot(at.x - from.x, at.y - from.y);
  return (
    <>
      <div
        aria-hidden
        className="pointer-events-none absolute h-px origin-left"
        style={{ left: from.x, top: from.y - 0.5, width: length, background: FRAME_COLOR, transform: `rotate(${Math.atan2(at.y - from.y, at.x - from.x)}rad)` }}
      />
      <div
        data-mask-kind="way"
        data-mask-point={i}
        data-mask-way={side}
        aria-label={label}
        className="pointer-events-auto absolute flex cursor-move items-center justify-center"
        style={{ left: at.x - 8, top: at.y - 8, width: 16, height: 16 }}
      >
        <span className="block h-[7px] w-[7px] rounded-full" style={{ background: FRAME_COLOR, border: '1px solid #fff' }} />
      </div>
    </>
  );
}

/** A round knob. */
function Dot({ at, size, kind, label, cursor, filled }: { at: P; size: number; kind: 'move' | 'turn' | 'feather'; label: string; cursor: string; filled?: boolean }) {
  return (
    <div
      data-mask-kind={kind}
      aria-label={label}
      title={label}
      className="pointer-events-auto absolute flex items-center justify-center"
      style={{ left: at.x - 8, top: at.y - 8, width: 16, height: 16, cursor }}
    >
      <span
        className="block rounded-full"
        style={{
          width: size,
          height: size,
          background: filled ? FRAME_COLOR : '#fff',
          border: `1.5px solid ${filled ? '#fff' : FRAME_COLOR}`,
          boxShadow: '0 0 0 0.5px rgba(0,0,0,.25), 0 1px 3px rgba(0,0,0,.3)',
        }}
      />
    </div>
  );
}
