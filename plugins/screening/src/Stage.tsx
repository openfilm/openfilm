/**
 * The picture, as large as fits, on black as the edit's: the film played by the page's own player. A click plays or
 * pauses it; a drag circles a part of it to point at (stopped, the pointer is a crosshair for it, and until a box has
 * been drawn once it says so). With nothing to play yet its place says what will come there, and is out of use; while
 * the agent makes the film it says so, in a slow light. A film that cannot be read right now keeps the picture it had, and
 * says so quietly.
 * The boxes the message being written points at are drawn at their moment, each with its number and its way to take it out,
 * to be moved and drawn out there. What is said over the picture (how to circle a part) floats at its top, so the picture keeps its size.
 */
import * as React from 'react';
import { Loader2, SquareDashed, X } from 'lucide-react';
import { liftedStyle, Preview, Tried, type CoverLivePlace, type FilmHandHere, type FilmInfo, type PreviewHandle } from '@openfilm/film/page';
import { REGION_MIN_PX } from '@openfilm/film/page';
import type { StageBox } from 'openfilm/studio';
import { BrandLogo } from 'openfilm/studio/ui';
import { useClock, type MarkState } from './Scrubber';
import { boxMoved, SAME_S, type Clock, type Grip, type Mark } from './screening-model';

export function Stage({ stage, folder, preview, picture, lifted, live, veil, note, preparing, time, onInfo, onKey, tried, marks, place, clock, playing, hint, idle, paused, unread, nothing, making, put, watching, onToggle, onDragStart, onBox, onGo, onMoved, onRemove, removeLabel, stateOf, onHoverMark }: {
  stage: { w: number; h: number }; folder: string; preview: React.RefObject<PreviewHandle | null>; time: () => number;
  onInfo: (info: FilmInfo) => void; onKey: (e: KeyboardEvent) => void;
  /** what the picture is drawn with (use-live-film), and the largest box it is shown at besides its own */
  picture: Omit<React.ComponentProps<typeof Preview>, 'folder' | 'stage' | 'time' | 'onInfo'>;
  /** the element the picture is in, lifted over the cover while a moment of it is picked there (`live`: where), and the
      place it was lifted out of as it looked then (`veil`) */
  lifted: React.RefObject<HTMLDivElement | null>; live: CoverLivePlace | null; veil: string | null;
  /** said quietly over the picture: the one shown is from before */
  note: string | null;
  /** footage waited for at the moment shown, said in its place; null: none */
  preparing: ((t: number) => string | null) | null;
  /** what of the Library is tried on the picture, said and moved over it */
  tried: FilmHandHere;
  marks: readonly Mark[]; clock: Clock; playing: boolean;
  /** a place just found that the message does not point at (one of a message sent, a link in a reply): shown a while */
  place: { time: number; box: StageBox } | null;
  /** the box last put down, whose picture is taken then */
  put: StageBox | null;
  /** said over the picture while the pointer is on it, stopped: how to circle a part */
  hint: string | null;
  /** nothing to play yet: the picture out of use */
  idle: boolean; unread: string | null;
  /** the picture is left undrawn until it is asked for: said in its place, with the button for it */
  paused: { says: string; resume: string; onResume: () => void } | null;
  /** said in the middle of the picture while the film has nothing in it yet: what will come there */
  nothing: string | null;
  /** said there in its place while the agent is at work on it */
  making: string | null;
  /** full screen: the film alone, nothing on it to point with; a press is the room's */
  watching: boolean;
  onToggle: () => void; onDragStart: () => void; onBox: (box: StageBox) => void; removeLabel: string;
  /** a box there pressed, moved or drawn out, taken out */
  onGo: (mark: Mark) => void; onMoved: (mark: Mark, box: StageBox) => void; onRemove: (mark: Mark) => void;
  /** how each box is shown (its pill hovered or pressed in the chat); the pointer over a box here (null: off it) */
  stateOf: (ref: Mark['ref']) => MarkState; onHoverMark: (ref: Mark['ref'] | null) => void;
}) {
  const room = React.useRef<HTMLDivElement>(null);
  const [size, setSize] = React.useState({ w: 0, h: 0 });
  React.useLayoutEffect(() => {
    const el = room.current;
    if (!el) return;
    const fit = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const k = Math.max(0, Math.min(size.w / stage.w, size.h / stage.h));
  const box = { w: Math.round(stage.w * k), h: Math.round(stage.h * k) };
  const [drag, setDrag] = React.useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const [inside, setInside] = React.useState(false);
  const at = (e: React.PointerEvent) => { const r = e.currentTarget.getBoundingClientRect(); return { x: Math.max(0, Math.min(r.width, e.clientX - r.left)), y: Math.max(0, Math.min(r.height, e.clientY - r.top)) }; };
  return (
    <div ref={room} data-screening-picture="" className="relative grid min-h-0 flex-1 place-items-center">
      {veil ? <img src={veil} alt="" aria-hidden draggable={false} data-cover-veil="" className="pointer-events-none absolute inset-0 z-40 h-full w-full" /> : null}
      {live ? <style>{'[data-cover-live] [data-capture-hide]{visibility:hidden!important}'}</style> : null}
      {/* the corners cut by a clip-path: a frame the browser composites apart (the film's) is not cut by a rounded overflow */}
      <div ref={lifted} data-cover-live={live ? '' : undefined} className={`relative overflow-hidden ${watching ? '' : 'rounded-[8px] [clip-path:inset(0_round_8px)]'} ${unread ?? nothing ? 'bg-[var(--bg-raised)]' : 'bg-black'}`}
        style={live ? liftedStyle(live) : { width: box.w, height: box.h }}>
        {/* `fill`: its place is the film's shape in whole pixels, and the film covers it to the edge */}
        <div className={`contents ${unread ?? nothing ? 'invisible' : ''}`}>{paused ? null : <Preview ref={preview} folder={folder} stage={stage} fill time={time} onInfo={onInfo} onKey={onKey} {...picture} />}</div>
        {/* never out of the way itself while the picture in a box is taken (`data-capture-hide`): a press then would be lost */}
        <div data-film-picture="" className={`absolute inset-0 ${idle || watching ? 'pointer-events-none' : drag || !playing ? 'cursor-crosshair' : 'cursor-default'}`}
          onPointerEnter={() => setInside(true)} onPointerLeave={() => setInside(false)}
          onPointerDown={(e) => { if (e.button !== 0) return; e.currentTarget.setPointerCapture(e.pointerId); const p = at(e); setDrag({ x1: p.x, y1: p.y, x2: p.x, y2: p.y }); }}
          onPointerMove={(e) => {
            if (!drag) return;
            const p = at(e);
            /* a drag, not a click: the film stops, so the box is drawn on one picture */
            if (Math.abs(drag.x2 - drag.x1) < REGION_MIN_PX && Math.abs(p.x - drag.x1) >= REGION_MIN_PX) onDragStart();
            setDrag({ ...drag, x2: p.x, y2: p.y });
          }}
          onPointerUp={() => {
            if (!drag) return;
            const d = drag;
            setDrag(null);
            if (Math.abs(d.x2 - d.x1) < REGION_MIN_PX || Math.abs(d.y2 - d.y1) < REGION_MIN_PX) { if (Math.abs(d.x2 - d.x1) < REGION_MIN_PX && Math.abs(d.y2 - d.y1) < REGION_MIN_PX) onToggle(); return; }
            const x = Math.min(d.x1, d.x2) / k, y = Math.min(d.y1, d.y2) / k;
            onBox({ x: Math.round(x), y: Math.round(y), w: Math.round(Math.abs(d.x2 - d.x1) / k), h: Math.round(Math.abs(d.y2 - d.y1) / k) });
          }}>
          {drag && Math.abs(drag.x2 - drag.x1) >= REGION_MIN_PX ? <span data-capture-hide="" className="absolute rounded-[2px]"
            style={{ boxShadow: LINE, left: Math.min(drag.x1, drag.x2), top: Math.min(drag.y1, drag.y2), width: Math.abs(drag.x2 - drag.x1), height: Math.abs(drag.y2 - drag.y1) }} /> : null}
        </div>
        {watching ? null : <Tried here={tried} preview={preview} stage={stage} />}
        {preparing && !idle && !live ? <Preparing clock={clock} said={preparing} /> : null}
        {unread ?? nothing ? (
          <div className="pointer-events-none absolute -inset-px grid place-items-center bg-[var(--bg-raised)] p-8 text-center text-[13px] text-[var(--text-muted)]">
            {making && !unread ? <span aria-hidden className="absolute inset-0 animate-pulse motion-reduce:animate-none" style={{ animationDuration: '3.6s', background: 'radial-gradient(70% 90% at 50% 42%, color-mix(in srgb, var(--brand-wind-mid) 26%, transparent), transparent)' }} /> : null}
            <div data-capture-hide="" className="relative flex flex-col items-center gap-3">
              {!unread && !paused && !watching && !live ? (
                <span data-screening-brand="" className="inline-flex items-center gap-1.5 text-[17px] font-semibold tracking-tight opacity-75">
                  <BrandLogo size={20} /><span aria-hidden>OpenFilm</span>
                </span>
              ) : null}
              <span role="status" className="inline-flex items-center gap-2">{making && !unread ? <Loader2 size={15} strokeWidth={2} className="animate-spin" aria-hidden /> : null}{unread ?? making ?? nothing}</span>
            </div>
          </div>
        ) : paused ? (
          <div data-preview-paused="" className="absolute -inset-px flex flex-col items-center justify-center gap-3 bg-[var(--bg-raised)] p-8 text-center">
            <p role="status" className="text-[13px] text-[var(--text-muted)]">{paused.says}</p>
            <button type="button" data-resume-preview="" onClick={paused.onResume}
              className="rounded-md bg-[var(--primary)] px-3 py-1.5 text-[13px] text-[var(--on-primary)] transition hover:bg-[var(--primary-hover)]">{paused.resume}</button>
          </div>
        ) : null}
      </div>
      {/* over the picture, and out over its edges (they are not cut as the picture is) */}
      {watching || playing || idle || live || paused || unread || tried.hand.tried ? null : (
        <div className="pointer-events-none absolute" style={{ left: (size.w - box.w) / 2, top: (size.h - box.h) / 2, width: box.w, height: box.h }}>
          <Boxes marks={marks} clock={clock} k={k} stage={stage} free={{ over: (size.h - box.h) / 2 + 12, under: (size.h - box.h) / 2 }} put={put} place={place}
            onGo={onGo} onHold={onDragStart} onMoved={onMoved} onRemove={onRemove} removeLabel={removeLabel} stateOf={stateOf} onHover={onHoverMark} />
        </div>
      )}
      <div data-capture-hide="" className="pointer-events-none absolute inset-x-0 top-4 z-10 flex flex-col items-center gap-2 px-4">
        {note && !live ? <span role="status" data-screening-note="" className="flex h-7 items-center rounded-full bg-black/65 px-3 text-[12px] text-white/90 backdrop-blur-xl">{note}</span> : null}
        {hint && inside && !watching && !drag && !playing && !idle && !unread && !tried.hand.tried ? (
          <span className="flex h-8 items-center gap-1.5 rounded-full bg-black/65 px-3.5 text-[12px] font-medium text-white shadow-[0_8px_24px_rgb(0_0_0/.35)] backdrop-blur-xl">
            <SquareDashed size={13} className="text-[var(--accent)]" />{hint}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/** Footage at the moment shown that cannot be played here until its copy is made: said over its place. */
function Preparing({ clock, said }: { clock: Clock; said: (t: number) => string | null }) {
  const words = said(useClock(clock));
  return words ? (
    <div data-capture-hide="" className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-4">
      <span role="status" className="rounded-lg bg-black/70 px-4 py-2.5 text-center text-[13px] text-white">{words}</span>
    </div>
  ) : null;
}

/** Rung twice around a box just found. */
const Ring = () => <span className="pointer-events-none absolute -inset-[4px] animate-ping rounded-[4px] border-2 border-[var(--accent)]" style={{ animationIterationCount: 2 }} />;

/** A box's line: all of it outside the box, so the picture in it can be taken with the box there (Boxes). */
const LINE = '0 0 0 1px rgb(0 0 0 / .4), 0 0 0 3px var(--accent), 0 0 0 4px rgb(0 0 0 / .4)';
/** The sides and corners of a box taken to draw it out: the corners last, over the sides. */
const GRIPS: ReadonlyArray<Grip & { cursor: string }> = [
  { x: 0, y: -1, cursor: 'ns-resize' }, { x: 0, y: 1, cursor: 'ns-resize' }, { x: -1, y: 0, cursor: 'ew-resize' }, { x: 1, y: 0, cursor: 'ew-resize' },
  { x: -1, y: -1, cursor: 'nwse-resize' }, { x: 1, y: 1, cursor: 'nwse-resize' }, { x: 1, y: -1, cursor: 'nesw-resize' }, { x: -1, y: 1, cursor: 'nesw-resize' },
];
/** How far a press goes before it moves the box, px: less is a press on it. */
const HELD_PX = 3;
/** What a box's number and its × take over it (or under it), px. */
const HEAD_PX = 28;

/**
 * The boxes the message points at, each at its moment while the film stands there: another moment, or the film playing,
 * is another picture. One is moved by a drag on it and drawn out by its sides and corners; one whose pill is under the
 * pointer in the chat is lit, and one just found rings once.
 *
 * As a box is put down the app takes the picture in it for the chat, whatever is drawn over it out of the way meanwhile
 * (`data-capture-hide`): put out of the way itself, the box blinked each time it was moved. So nothing of a box is drawn
 * in it: its line, its corners, its number and its × are all around it, over the picture's edge where it is there, and it
 * stays as it is. Only another box that lies over the one put down (`put`) steps aside for that.
 */
function Boxes({ marks, clock, k, stage, free, put, place, onGo, onHold, onMoved, onRemove, removeLabel, stateOf, onHover }: {
  marks: readonly Mark[]; clock: Clock; k: number; stage: { w: number; h: number };
  /** the room over the picture and under it, px */
  free: { over: number; under: number };
  /** the box last put down (all of the picture: a moment pointed at) */
  put: StageBox | null;
  place: { time: number; box: StageBox } | null;
  onGo: (mark: Mark) => void; onHold: () => void; onMoved: (mark: Mark, box: StageBox) => void; onRemove: (mark: Mark) => void; removeLabel: string;
  stateOf: (ref: Mark['ref']) => MarkState; onHover: (ref: Mark['ref'] | null) => void;
}) {
  const t = useClock(clock);
  /* the one the pointer has: where it was pressed, and the box as it is now (null: not moved yet) */
  const [held, setHeld] = React.useState<{ mark: Mark; was: StageBox; grip: Grip | null; x: number; y: number; box: StageBox | null } | null>(null);
  /* gone from the message meanwhile (its pill taken out, the message sent): let go of, or the next of its number would be it */
  const gone = held && !marks.some((m) => m.n === held.mark.n);
  React.useEffect(() => { if (gone) setHeld(null); }, [gone]);
  const take = (e: React.PointerEvent, mark: Mark, was: StageBox, grip: Grip | null) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setHeld({ mark, was, grip, x: e.clientX, y: e.clientY, box: null });
  };
  const move = (e: React.PointerEvent) => {
    if (!held) return;
    const dx = e.clientX - held.x, dy = e.clientY - held.y;
    if (!held.box) { if (Math.hypot(dx, dy) < HELD_PX) return; onHold(); }
    setHeld({ ...held, box: boxMoved(held.was, held.grip, dx / k, dy / k, stage, Math.ceil(REGION_MIN_PX / k)) });
  };
  const drop = () => {
    if (!held) return;
    setHeld(null);
    if (held.box) onMoved(held.mark, held.box); else onGo(held.mark);
  };
  return (
    <>
      {place && Math.abs(place.time - t) < SAME_S ? (
        <span data-film-place="" data-capture-hide="" className="absolute rounded-[2px]"
          style={{ left: place.box.x * k, top: place.box.y * k, width: place.box.w * k, height: place.box.h * k, boxShadow: LINE }}>
          <Ring />
        </span>
      ) : null}
      {marks.map((m) => {
        if (m.ref.kind !== 'region') return null;
        const own = m.ref.box, mine = held?.mark.n === m.n ? held : null, box = mine?.box ?? own;
        if (!mine && Math.abs(m.ref.time - t) >= SAME_S) return null;
        const state = stateOf(m.ref);
        const at = { left: box.x * k, top: box.y * k, width: box.w * k, height: box.h * k };
        const over = at.top + free.over >= HEAD_PX, under = (stage.h - box.y - box.h) * k + free.under >= HEAD_PX;
        const head: React.CSSProperties = over ? { bottom: 'calc(100% + 7px)' } : under ? { top: 'calc(100% + 7px)' } : { top: 4 };
        const same = put && put.x === box.x && put.y === box.y && put.w === box.w && put.h === box.h;
        const aside = put && !mine && !same && box.x < put.x + put.w + HEAD_PX / k && box.x + box.w > put.x - HEAD_PX / k && box.y < put.y + put.h + HEAD_PX / k && box.y + box.h > put.y - HEAD_PX / k;
        /* what is taken of a side: more outside the box than in it, so a small one can still be moved */
        const reach = Math.min(6, at.width / 4, at.height / 4) + 8;
        return (
          <span key={m.n} data-film-box={m.n} data-capture-hide={aside ? '' : undefined}
            className="pointer-events-auto absolute cursor-move touch-none rounded-[2px]"
            onPointerEnter={() => onHover(m.ref)} onPointerLeave={() => onHover(null)}
            onPointerDown={(e) => take(e, m, own, null)} onPointerMove={move} onPointerUp={drop} onPointerCancel={() => setHeld(null)}
            style={{ ...at, boxShadow: state ? `${LINE}, 0 0 0 7px color-mix(in srgb, var(--accent) 40%, transparent)` : LINE }}>
            {state === 'flash' ? <Ring /> : null}
            {GRIPS.map((grip) => (
              <span key={`${grip.x},${grip.y}`} data-grip={`${grip.x},${grip.y}`} onPointerDown={(e) => take(e, m, own, { x: grip.x, y: grip.y })}
                className="absolute touch-none"
                style={{
                  cursor: grip.cursor,
                  ...(grip.x ? { [grip.x < 0 ? 'left' : 'right']: -8, width: reach } : { left: 0, right: 0 }),
                  ...(grip.y ? { [grip.y < 0 ? 'top' : 'bottom']: -8, height: reach } : { top: 0, bottom: 0 }),
                }}>
                {grip.x && grip.y ? <span className="pointer-events-none absolute border-[var(--accent)]" style={{
                  width: 14, height: 14, [grip.x < 0 ? 'left' : 'right']: 3, [grip.y < 0 ? 'top' : 'bottom']: 3,
                  [grip.x < 0 ? 'borderLeftWidth' : 'borderRightWidth']: 4, [grip.y < 0 ? 'borderTopWidth' : 'borderBottomWidth']: 4,
                }} /> : null}
              </span>
            ))}
            <span data-capture-hide={over || under ? undefined : ''} className="pointer-events-none absolute -left-1 grid h-5 min-w-5 place-items-center rounded-[6px] bg-[var(--accent)] px-1 text-[11px] font-semibold text-[var(--on-accent)] shadow" style={head}>{m.n}</span>
            <button type="button" data-capture-hide={over || under ? undefined : ''} aria-label={`${removeLabel} ${m.n}`} title={removeLabel}
              onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onRemove(m); }} style={{ ...head, right: at.width < 44 ? -28 : -4 }}
              className="absolute grid h-5 w-5 cursor-default place-items-center rounded-full bg-[var(--bg-raised)] text-[var(--text)] shadow ring-1 ring-[var(--border-strong)] transition hover:bg-[var(--err)] hover:text-white">
              <X size={12} strokeWidth={2.4} />
            </button>
          </span>
        );
      })}
    </>
  );
}
