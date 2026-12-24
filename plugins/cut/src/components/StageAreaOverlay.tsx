/**
 * The part of the picture a body control works on, over the clip in hand (the inspector's Body): two lines for the
 * legs, a box for what is made slimmer, a circle for what is enlarged (lib/effect-area). Dragged, the picture follows;
 * let go, it is written once: one change, one undo step. Esc during a drag gives it up. Its presses are its own: none
 * reaches the stage, which would move the clip; one elsewhere goes on to the stage as usual.
 */
import * as React from 'react';

import { FRAME_COLOR, type FrameGeometry } from './StageTransformFrame';
import { Stroke } from './StageMaskOverlay';
import { useT } from 'openfilm/studio/react';
import { areaRect, draggedArea, pictureRect, type Area, type AreaPart, type AreaSession, type PictureIn, type PictureRect } from '../lib/effect-area';
import { toLocal } from '../lib/stage-mask';

const CURSOR: Record<AreaPart, string> = { move: 'move', top: 'ns-resize', bottom: 'ns-resize', left: 'ew-resize', right: 'ew-resize' };
/** How far around a line it can be taken hold of (px). */
const REACH = 9;

export function StageAreaOverlay({ frame, picture, session, giveUp }: {
  /** The clip's box, on the overlay (whole: a crop does not move the picture in it). */
  frame: FrameGeometry;
  /** Where its picture is in that box, once the preview has said. */
  picture: PictureIn | null;
  session: AreaSession;
  /** Gives up the drag there is, false without one: what the stage asks on Esc before it lets the clip in hand go. */
  giveUp: React.RefObject<(() => boolean) | null>;
}) {
  const t = useT();
  const root = React.useRef<HTMLDivElement | null>(null);
  const latest = React.useRef(session);
  latest.current = session;
  /* what is drawn while dragging, and after the release until the written area comes back as the session's */
  const [live, setLive] = React.useState<Area | null>(null);
  const drag = React.useRef<{ part: AreaPart; area: Area; from: { x: number; y: number }; frame: FrameGeometry; pic: PictureRect; last: Area } | null>(null);
  const painting = React.useRef(0);
  const settle = React.useRef(0);
  React.useEffect(() => { if (!drag.current) setLive(null); }, [session]);
  React.useEffect(() => () => { cancelAnimationFrame(painting.current); window.clearTimeout(settle.current); }, []);

  const end = () => {
    const d = drag.current;
    drag.current = null;
    cancelAnimationFrame(painting.current);
    painting.current = 0;
    return d;
  };
  const finish = () => {
    const d = end();
    if (!d) return;
    if (d.last === d.area) { setLive(null); return; }
    latest.current.commit(d.last);
    /* a write refused never comes back: the area as written shows again */
    window.clearTimeout(settle.current);
    settle.current = window.setTimeout(() => { if (!drag.current) setLive(null); }, 2000);
  };
  React.useEffect(() => {
    giveUp.current = () => {
      if (!end()) return false;
      setLive(null);
      latest.current.cancel();
      return true;
    };
    return () => { giveUp.current = null; };
  }, [giveUp]);

  const pointer = (e: { clientX: number; clientY: number }, at: FrameGeometry) => {
    const r = root.current?.getBoundingClientRect();
    return toLocal(at, { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) });
  };
  const step = (e: { clientX: number; clientY: number }) => {
    const d = drag.current;
    if (!d) return;
    const p = pointer(e, d.frame), by = { x: p.x - d.from.x, y: p.y - d.from.y };
    if (d.last === d.area && Math.hypot(by.x, by.y) < 1) return;
    d.last = draggedArea(session.tool, d.area, d.part, by, d.pic);
    setLive(d.last);
    if (!painting.current) painting.current = requestAnimationFrame(() => {
      painting.current = 0;
      if (drag.current) latest.current.preview(drag.current.last);
    });
  };

  const { tool } = session;
  const area = live ?? session.area;
  const pic = pictureRect({ w: frame.w, h: frame.h }, frame.r, picture);
  const at = areaRect(tool, area, pic);
  const middle = { x: at.x + at.w / 2, y: at.y + at.h / 2 };
  const sides: { part: AreaPart; x: number; y: number }[] = tool === 'bodyZoom' ? [{ part: 'right', x: at.x + at.w, y: middle.y }] : [
    { part: 'top', x: middle.x, y: at.y },
    { part: 'bottom', x: middle.x, y: at.y + at.h },
    ...(tool === 'bodySlim' ? [{ part: 'left' as const, x: at.x, y: middle.y }, { part: 'right' as const, x: at.x + at.w, y: middle.y }] : []),
  ];
  const line = (y: number) => `M${at.x} ${y}H${at.x + at.w}`;
  const hold = (part: AreaPart, style: React.CSSProperties, face?: React.ReactNode) => (
    <div key={`${part}${face ? '' : '-line'}`} data-area-part={part} aria-label={t(part === 'move' ? 'plugin.cut.stageArea.move' : 'plugin.cut.stageArea.resize')}
      className="pointer-events-auto absolute flex items-center justify-center" style={{ cursor: CURSOR[part], ...style }}>{face}</div>
  );
  return (
    <div
      ref={root}
      data-stage-area={tool}
      className="pointer-events-none absolute left-0 top-0 z-[6]"
      onPointerDown={(e) => {
        const part = (e.target as HTMLElement | null)?.closest('[data-area-part]');
        if (!part || e.button !== 0) return;
        e.stopPropagation();
        e.preventDefault();
        window.clearTimeout(settle.current);
        part.setPointerCapture(e.pointerId);
        drag.current = { part: part.getAttribute('data-area-part') as AreaPart, area, from: pointer(e, frame), frame, pic, last: area };
      }}
      onPointerMove={(e) => { if (!drag.current) return; e.stopPropagation(); step(e); }}
      onPointerUp={(e) => { if (!drag.current) return; e.stopPropagation(); step(e); finish(); }}
      onPointerCancel={(e) => { if (!drag.current) return; e.stopPropagation(); finish(); }}
      /* the system took the pointer: kept where it last was, as the stage's own gestures are */
      onLostPointerCapture={(e) => { e.stopPropagation(); finish(); }}
      onDoubleClick={(e) => { if ((e.target as HTMLElement | null)?.closest('[data-area-part]')) e.stopPropagation(); }}
    >
      <div className="absolute" style={{ left: frame.cx - frame.w / 2, top: frame.cy - frame.h / 2, width: frame.w, height: frame.h, transform: frame.r ? `rotate(${frame.r}deg)` : undefined }}>
        {hold('move', { left: at.x, top: at.y, width: at.w, height: at.h, ...(tool === 'bodyZoom' ? { borderRadius: '50%' } : {}) })}
        <svg aria-hidden className="pointer-events-none absolute left-0 top-0 overflow-visible" width={frame.w} height={frame.h}>
          {tool === 'bodyLegs' ? (
            <>
              <rect x={at.x} y={at.y} width={at.w} height={at.h} fill={FRAME_COLOR} fillOpacity={0.1} />
              <Stroke d={line(at.y)} />
              <Stroke d={line(at.y + at.h)} />
            </>
          ) : (
            <>
              <Stroke rect={{ ...at, r: tool === 'bodyZoom' ? at.w / 2 : 0 }} />
              {tool === 'bodySlim' ? <Stroke d={`M${middle.x} ${at.y}V${at.y + at.h}`} thin dashed /> : null}
            </>
          )}
        </svg>
        {/* a line is taken hold of anywhere along it */}
        {tool === 'bodyLegs' ? sides.map((s) => hold(s.part, { left: at.x, top: s.y - REACH, width: at.w, height: 2 * REACH })) : null}
        {sides.map((s) => hold(s.part, { left: s.x - 9, top: s.y - 9, width: 18, height: 18 }, (
          <span className="block rounded-full" style={{ width: 10, height: 10, background: '#fff', border: `1.5px solid ${FRAME_COLOR}`, boxShadow: '0 0 0 .5px rgba(0,0,0,.25), 0 1px 3px rgba(0,0,0,.3)' }} />
        )))}
      </div>
    </div>
  );
}
