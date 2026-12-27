/**
 * The film along a line, as a strip of its frames, the playhead a line on it: a click goes there, a drag runs the
 * picture along. What is pointed at is marked on it. A pinch over it, or the
 * wheel with ⌘, Ctrl or ⌥ held as over Cut's timeline, brings the film closer (down to a second across the strip) or
 * farther, around the pointer. Closer in, the wheel alone moves along it, whichever way it turns (a mouse has but the
 * one), as does a drag held past either end. The bar under it does both, with nothing to know or hold (ViewBar).
 *
 * While the pointer is on it, the marks row shows above it: a click there points at that moment, a drag picks a
 * stretch (the picture following the pointer; Esc lets go of it). What the message being written points at is
 * numbered there as the chat numbers it, shown always: a number goes to its place, its × takes it out. */
import * as React from 'react';
import { Plus, X } from 'lucide-react';
import type { HandWhere } from 'openfilm/studio';
import { stripCellStyle, type FilmRef as StudioRef } from '@openfilm/film/page';
import { useStripPictures, type StripLayer, type StripSource } from './strip-pictures';
import { ViewBar, VIEW_BAR_H } from './ViewBar';
import { fitted, tickStep, tileStep, timeLabel, timeOf, zoomed, type Clock, type Mark, type View } from './screening-model';

/** A value of a Clock, kept current in React. */
export function useClock(source: Clock): number {
  return React.useSyncExternalStore(source.subscribe, source.get, source.get);
}

/**
 * How a mark is shown besides itself: `lit` while its pill in the chat is under the pointer, `flash` a moment after
 * its pill (or its number here) was pressed, so it is found; null: plainly.
 */
export type MarkState = 'lit' | 'flash' | null;

/** What the bar can be asked from outside (the keys, the time's zoom chip). */
export interface ScrubberHandle { zoomIn(): void; zoomOut(): void; whole(): void }

/** How far the pointer moves before a press on the marks row is a drag (a stretch), px. */
const DRAG_PX = 4;
/** The marks row's height, and its numbers' (a pin's head, a capsule's height). */
const LANE_H = 18;
const BADGE = 16;
/** The strip's height, px (the cover's tile beside it is as tall, as at the head of Cut's track); each picture on it is as wide as the film's shape makes it at that height. */
export const STRIP_H = 44;
/** A frame, s. */
const FRAME = 1 / 30;
/** The closest the bar comes: this many seconds across it. */
const LEAST_S = 1;
/** The most one turn of the wheel, or one step of a pinch, brings it closer (e to this). */
const ZOOM_STEP = 0.3;
/** How long the way to come closer is said after the wheel was turned with nothing to move along to, ms. */
const NUDGE_MS = 1800;
/** Playing on, it goes no faster than this many seconds a second, give or take `JUMP_S`; further on is a jump. */
const FASTEST = 5;
const JUMP_S = 0.5;

export const Scrubber = React.forwardRef<ScrubberHandle, {
  duration: number; clock: Clock; playing: boolean;
  /** the film's width over its height */
  aspect: number;
  /** what the pictures along it are drawn from */
  pictures: StripSource;
  marks: readonly Mark[];
  /** where what is tried from the Library would go, or where it has just gone (`went`) */
  place: { where: HandWhere; went: boolean } | null;
  /** something carried over from the Library can be let go of on the strip: held at that second (null: no longer), and let go of there */
  carry: { over: (t: number | null) => void; put: () => void } | null;
  /**
   * `lane`: said in the empty marks row (null: nothing); `laneHints`, `barHints`: how each is used, said under the time
   * while the pointer is on it; `closer`: how it is brought closer, said when the wheel is turned over the whole film
   */
  words: { go: string; remove: string; lane: string | null; laneHints: readonly string[]; barHints: readonly string[]; viewHints: readonly string[]; closer: string };
  onSeek: (t: number) => void; onMoment: (t: number) => void; onRange: (a: number, b: number) => void;
  onGo: (mark: Mark) => void; onRemove: (ref: StudioRef) => void;
  /** how each mark is shown (its pill hovered or pressed in the chat); the pointer over a mark here (null: off it) */
  stateOf: (ref: StudioRef) => MarkState; onHoverMark: (ref: StudioRef | null) => void;
  /** the part of the film the bar shows now */
  onView: (view: View) => void;
  /** moved along the film by hand, closer in; the bar under it was used */
  onAlong: () => void; onBar: () => void;
}>(function Scrubber({ duration, clock, playing, aspect, pictures, marks, place, carry, words, onSeek, onMoment, onRange, onGo, onRemove, stateOf, onHoverMark, onView, onAlong, onBar }, handle) {
  const wrap = React.useRef<HTMLDivElement>(null);
  const strip = React.useRef<HTMLDivElement>(null);
  const width = useWidth(strip);
  /* the part shown; null: the whole film */
  const [shown, setShown] = React.useState<View | null>(null);
  const v: View = shown && duration ? fitted(shown, duration) : { from: 0, span: duration };
  const close = duration > 0 && v.span < duration - 1e-3;
  const live = React.useRef({ v, duration });
  live.current = { v, duration };
  const show = React.useCallback((next: View | null) => {
    const d = live.current.duration, to = !next || next.span >= d - 1e-3 ? null : fitted(next, d);
    /* known at once: the wheel turns, and the film plays on, more than once before it is drawn there */
    live.current = { v: to ?? { from: 0, span: d }, duration: d };
    setShown(to);
  }, []);
  const zoomAt = React.useCallback((at: number, factor: number) => {
    const { v, duration } = live.current;
    if (duration) show(zoomed(v, at, factor, duration, LEAST_S));
  }, [show]);
  React.useImperativeHandle(handle, () => ({
    zoomIn: () => zoomAt(clock.get(), 0.5),
    zoomOut: () => zoomAt(clock.get(), 2),
    whole: () => show(null),
  }), [zoomAt, show, clock]);
  React.useEffect(() => { onView(v); }, [v.from, v.span, onView]); // eslint-disable-line react-hooks/exhaustive-deps

  /* the pointer on the bar (its rows come round it then), over which row, and its place */
  const [inside, setInside] = React.useState(false);
  const [hover, setHover] = React.useState<{ row: 'lane' | 'strip' | 'view'; x: number } | null>(null);
  const [span, setSpan] = React.useState<{ a: number; b: number } | null>(null);
  const press = React.useRef<{ row: 'lane' | 'strip'; x: number; t: number; moved: boolean } | null>(null);
  const [held, setHeld] = React.useState(false);
  const x = (t: number) => (v.span ? ((t - v.from) / v.span) * width : 0);
  const left = (t: number) => `${v.span ? ((t - v.from) / v.span) * 100 : 0}%`;
  const across = (a: number, b: number) => `${v.span ? (Math.max(0, Math.min(b, v.from + v.span) - Math.max(a, v.from)) / v.span) * 100 : 0}%`;
  const seen = (a: number, b = a) => b >= v.from && a <= v.from + v.span;
  const timeAt = (clientX: number) => {
    const r = strip.current!.getBoundingClientRect();
    return v.from + Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * v.span;
  };
  const xAt = (clientX: number) => clientX - strip.current!.getBoundingClientRect().left;
  /* the marks row: shown while the pointer is on the bar, or something on it is held */
  const rows = inside || held || Boolean(span);

  /* a pinch, or the wheel with ⌘, Ctrl or ⌥: closer or farther around the pointer; the wheel alone: along the film */
  const [nudged, setNudged] = React.useState(0);
  React.useEffect(() => {
    if (!nudged) return undefined;
    const timer = window.setTimeout(() => setNudged(0), NUDGE_MS);
    return () => window.clearTimeout(timer);
  }, [nudged]);
  /** moved along by hand: the playhead playing on out of sight is let go, until it is started again or jumps */
  const away = React.useRef(false);
  const plays = React.useRef(playing);
  plays.current = playing;
  React.useEffect(() => { if (playing) away.current = false; }, [playing]);
  const along = React.useRef(onAlong);
  along.current = onAlong;
  React.useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      const { v, duration } = live.current;
      if (!duration || !strip.current) return;
      e.preventDefault();
      const line = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      const dx = e.deltaX * line, dy = e.deltaY * line;
      const r = strip.current.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey || e.altKey) {
        const at = v.from + Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * v.span;
        /* a pinch comes as small steps with Ctrl held; a wheel as large ones */
        const by = (dy || dx) * (e.ctrlKey ? 0.02 : 0.005);
        setNudged(0);
        zoomAt(at, Math.exp(Math.max(-ZOOM_STEP, Math.min(ZOOM_STEP, by))));
        return;
      }
      const by = Math.abs(dx) >= Math.abs(dy) ? dx : dy;
      if (!by) return;
      if (v.span >= duration - 1e-3) { setNudged((n) => n + 1); return; }
      away.current = true;
      show({ from: v.from + (by / r.width) * v.span, span: v.span });
      along.current();
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [zoomAt, show]);

  /* closer in, the playhead is kept in sight: past the end the next part is shown, a jump puts it in the middle */
  const last = React.useRef({ t: 0, at: 0 });
  React.useEffect(() => clock.subscribe(() => {
    const { v, duration } = live.current;
    const t = clock.get(), end = v.from + v.span, before = last.current;
    last.current = { t, at: performance.now() };
    if (!duration || v.span >= duration - 1e-3 || press.current) return;
    if (t >= v.from && t <= end) { away.current = false; return; }
    const playsOn = plays.current && t >= before.t && t - before.t < ((last.current.at - before.at) / 1000) * FASTEST + JUMP_S;
    if (away.current && playsOn) return;
    away.current = false;
    show({ from: t > end && t - end < v.span * 0.25 ? t - v.span * 0.05 : t - v.span / 2, span: v.span });
  }), [clock, show]);

  /* a stretch being picked is let go of with Esc */
  React.useEffect(() => {
    if (!span) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      press.current = null;
      setSpan(null);
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [span]);

  /* the pictures along the strip: each stands for `step` s of film, placed where that film is */
  const tile = Math.max(24, Math.round(STRIP_H * (aspect || 16 / 9)));
  const step = tileStep(v.span, width, tile, FRAME);
  const first = step ? Math.floor(v.from / step) : 0;
  const count = step && duration ? Math.max(0, Math.ceil((v.from + v.span) / step - 1e-9) - first) : 0;
  const times = React.useMemo(() => Array.from({ length: count }, (_, i) => Math.min((first + i) * step + step / 2, duration - 1e-3)), [first, count, step, duration]);
  const layersAt = useStripPictures(pictures, times, step);
  const tileW = v.span ? (step / v.span) * width : 0;
  const tick = close ? tickStep(v.span, width) : 0;
  const ticks = tick ? Array.from({ length: Math.floor((v.from + v.span) / tick) - Math.ceil(v.from / tick) + 1 }, (_, i) => (Math.ceil(v.from / tick) + i) * tick) : [];

  /* ── the strip: a press goes there, a drag runs the picture along ── */
  const stripDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || !duration) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    press.current = { row: 'strip', x: e.clientX, t: timeAt(e.clientX), moved: false };
    setHeld(true);
    onSeek(timeAt(e.clientX));
  };
  const stripMove = (e: React.PointerEvent) => {
    const t = timeAt(e.clientX);
    setHover({ row: 'strip', x: xAt(e.clientX) });
    if (press.current?.row !== 'strip') return;
    /* held past an end, closer in: the film moves along under it */
    const r = strip.current!.getBoundingClientRect();
    const past = e.clientX < r.left ? e.clientX - r.left : e.clientX > r.right ? e.clientX - r.right : 0;
    if (past && close) show({ from: v.from + (past / r.width) * v.span * 0.25, span: v.span });
    onSeek(t);
  };
  const stripUp = () => { press.current = null; setHeld(false); };
  /* ── the marks row: a click points at that moment, a drag at a stretch, the picture following ── */
  const laneDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || !duration) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    press.current = { row: 'lane', x: e.clientX, t: timeAt(e.clientX), moved: false };
  };
  const laneMove = (e: React.PointerEvent) => {
    const t = timeAt(e.clientX);
    setHover({ row: 'lane', x: xAt(e.clientX) });
    const p = press.current;
    if (p?.row !== 'lane') return;
    if (!p.moved && Math.abs(e.clientX - p.x) < DRAG_PX) return;
    p.moved = true;
    setSpan({ a: p.t, b: t });
    onSeek(t);
  };
  const laneUp = () => {
    const p = press.current;
    press.current = null;
    if (p?.row !== 'lane') return;
    if (p.moved) { if (span) onRange(Math.min(span.a, span.b), Math.max(span.a, span.b)); setSpan(null); return; }
    onMoment(p.t);
  };
  const decimals = close ? (v.span <= 4 ? 2 : 1) : 0;
  const hints = nudged ? [words.closer] : hover?.row === 'lane' ? words.laneHints : hover?.row === 'view' ? words.viewHints : words.barHints;
  const fade = `transition-opacity duration-150 ${rows ? 'opacity-100' : 'pointer-events-none opacity-0'}`;

  return (
    <div ref={wrap} className="relative min-w-0" onPointerEnter={() => setInside(true)} onPointerLeave={() => { setInside(false); setHover(null); }}>
      {/* the marks row */}
      <div data-lane="" className="relative cursor-crosshair touch-none select-none" style={{ height: LANE_H }}
        onPointerDown={laneDown} onPointerMove={laneMove} onPointerUp={laneUp} onPointerLeave={() => setHover(null)}>
        <div className={`pointer-events-none absolute inset-0 overflow-hidden rounded-full ${fade} ${hover?.row === 'lane' ? 'bg-[color-mix(in_srgb,var(--text)_8%,transparent)]' : 'bg-[color-mix(in_srgb,var(--text)_4%,transparent)]'}`}>
          {!marks.length && !span && words.lane ? <span className="absolute inset-0 flex items-center pl-3 text-[11px] text-[var(--text-faint)]">{words.lane}</span> : null}
        </div>
        {/* what is pointed at: always shown, numbered as the chat numbers it. A stretch is a capsule from its start to
            its end, its number at its start; a moment and a box are a pin on their moment */}
        <div className="pointer-events-none absolute inset-0">
          {marks.map((m) => (m.ref.kind === 'range' && m.ref.end - m.ref.start < duration - 0.05 && seen(m.ref.start, m.ref.end)
            ? <span key={`r${m.n}`} className={`absolute rounded-full transition-colors ${stateOf(m.ref) ? 'bg-[color-mix(in_srgb,var(--accent)_42%,transparent)] shadow-[inset_0_0_0_1.5px_var(--accent),0_0_12px_color-mix(in_srgb,var(--accent)_55%,transparent)]' : 'bg-[color-mix(in_srgb,var(--accent)_18%,transparent)] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--accent)_60%,transparent)]'}`}
                style={{ top: (LANE_H - BADGE) / 2, height: BADGE, left: left(Math.max(m.ref.start, v.from)), width: `max(${BADGE}px, ${across(m.ref.start, m.ref.end)})` }} />
            : null))}
          {span ? <span className="absolute rounded-full bg-[color-mix(in_srgb,var(--accent)_32%,transparent)] shadow-[inset_0_0_0_1px_var(--accent)]"
            style={{ top: (LANE_H - BADGE) / 2, height: BADGE, left: left(Math.min(span.a, span.b)), width: `max(${BADGE}px, ${across(Math.min(span.a, span.b), Math.max(span.a, span.b))})` }} /> : null}
          {/* where a click would point */}
          {hover?.row === 'lane' && !span ? (
            <span className="absolute grid -translate-x-1/2 place-items-center rounded-full border border-dashed border-[var(--accent)] bg-[color-mix(in_srgb,var(--accent)_14%,transparent)] text-[var(--accent)]"
              style={{ left: hover.x, top: (LANE_H - BADGE) / 2, width: BADGE, height: BADGE }}><Plus size={11} strokeWidth={2.6} /></span>
          ) : null}
        </div>
        {placeNumbers(marks, (m) => {
          const t = m.ref.kind === 'range' ? Math.max(m.ref.start, v.from) : timeOf(m.ref);
          return t == null || !seen(t, m.ref.kind === 'range' ? m.ref.end : t) ? null : x(t) + (m.ref.kind === 'range' ? BADGE / 2 : 0);
        }).map(({ mark, x }) => (
          <span key={mark.n} className="absolute z-10 -translate-x-1/2" style={{ left: x, top: (LANE_H - BADGE) / 2 }}>
            <MarkNumber mark={mark} state={stateOf(mark.ref)} go={words.go} remove={words.remove} onGo={() => onGo(mark)} onRemove={() => onRemove(mark.ref)} onHover={(on) => onHoverMark(on ? mark.ref : null)} />
          </span>
        ))}
      </div>
      {/* the film */}
      <div className="relative mt-[4px]">
      <div ref={strip} role="slider" aria-valuemin={0} aria-valuemax={Math.round(duration)} aria-label="film"
        className="relative cursor-pointer touch-none select-none overflow-hidden rounded-[6px] bg-[var(--bg-pressed)] dark:bg-black/40"
        style={{ height: STRIP_H }}
        {...(carry ? {
          onDragOver: (e: React.DragEvent) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; carry.over(timeAt(e.clientX)); },
          onDragLeave: () => carry.over(null),
          onDrop: (e: React.DragEvent) => { e.preventDefault(); carry.put(); },
        } : {})}
        onPointerDown={stripDown} onPointerMove={stripMove} onPointerUp={stripUp} onPointerCancel={stripUp} onPointerLeave={() => setHover(null)}>
        <div className="pointer-events-none absolute inset-0">
          {times.map((t, i) => <Picture key={(first + i) * step} layers={layersAt(t)} left={x((first + i) * step)} width={tileW + 0.5} aspect={aspect || 16 / 9} />)}
          <span className="absolute inset-0 rounded-[6px] shadow-[inset_0_0_0_1px_rgb(255_255_255/.08)]" />
          {/* closer in: a line every so often, so a second can be told */}
          {ticks.map((t) => <span key={t} className="absolute top-0 h-[5px] w-px bg-white/60" style={{ left: x(t) }} />)}
          {/* what is pointed at, carried down from the marks */}
          {marks.map((m) => (m.ref.kind === 'range' && m.ref.end - m.ref.start < duration - 0.05 && seen(m.ref.start, m.ref.end)
            ? <span key={`r${m.n}`} className={`absolute inset-y-0 transition-colors ${stateOf(m.ref) ? 'bg-[color-mix(in_srgb,var(--accent)_34%,transparent)]' : 'bg-[color-mix(in_srgb,var(--accent)_16%,transparent)]'}`} style={{ left: left(Math.max(m.ref.start, v.from)), width: across(m.ref.start, m.ref.end) }} />
            : null))}
          {span ? <span className="absolute inset-y-0 bg-[color-mix(in_srgb,var(--accent)_22%,transparent)]" style={{ left: left(Math.min(span.a, span.b)), width: across(Math.min(span.a, span.b), Math.max(span.a, span.b)) }} /> : null}
          {marks.map((m) => ((m.ref.kind === 'time' || m.ref.kind === 'region') && seen(m.ref.time) ? <span key={`t${m.n}`} className="absolute inset-y-0 w-[1.5px] -translate-x-1/2 bg-[var(--accent)]" style={{ left: left(m.ref.time) }} /> : null))}
          {hover && hover.row !== 'view' && !press.current ? <span className={`absolute inset-y-0 w-px ${hover.row === 'lane' ? 'bg-[var(--accent)]' : 'bg-white/50'}`} style={{ left: hover.x }} /> : null}
          {/* none on a film with nothing in it (its length is less than a frame) */}
          {duration > FRAME ? <Playhead clock={clock} at={(t) => (seen(t) ? left(t) : null)} /> : null}
        </div>
      </div>
      {place && duration > FRAME ? <Place {...place} seen={seen} left={left} across={across} from={v.from} /> : null}
      </div>
      {/* the part of the film it shows, to be taken hold of: there while the pointer is about, and as long as it is closer */}
      <div style={{ height: VIEW_BAR_H }} onPointerMove={(e) => setHover({ row: 'view', x: xAt(e.clientX) })} onPointerLeave={() => setHover(null)}>
        {duration > LEAST_S ? <ViewBar view={v} duration={duration} width={width} least={LEAST_S} shown={rows || close}
          onView={(next) => { away.current = true; show(next); onBar(); }} onHold={(grip) => setHeld(grip != null)} /> : null}
      </div>
      {/* over the bar: the time under the pointer (or the stretch being picked), and how that row is used until it has been */}
      {hover && duration ? (
        <div className="pointer-events-none absolute bottom-full z-40 mb-1.5 flex -translate-x-1/2 flex-col items-center"
          style={{ left: Math.max(70, Math.min(hover.x, width - 70)) }}>
          <span className="flex flex-col items-center rounded-[6px] bg-black/75 px-1.5 py-[3px] text-white shadow-[0_4px_14px_rgb(0_0_0/.3)] backdrop-blur">
            <span data-strip-time="" className="font-mono text-[11px] leading-[15px] tabular-nums">
              {span ? `${timeLabel(Math.min(span.a, span.b), decimals)} – ${timeLabel(Math.max(span.a, span.b), decimals)}`
                : hover.row === 'view' ? `${timeLabel(v.from, decimals)} – ${timeLabel(v.from + v.span, decimals)}` : timeLabel(v.from + (width ? Math.max(0, Math.min(1, hover.x / width)) : 0) * v.span, decimals)}
            </span>
            {!span && hints.length ? <span className="whitespace-nowrap text-[10px] leading-[14px] text-white/55">{hints.join(' · ')}</span> : null}
          </span>
        </div>
      ) : null}
    </div>
  );
});

/**
 * A picture on the strip: the film's shape over its place, what of it does not fit cut (more of its foot than of its
 * head), and each clip's part of it laid in it.
 */
const Picture = React.memo(function Picture({ layers, left, width, aspect }: { layers: readonly StripLayer[]; left: number; width: number; aspect: number }) {
  const w = Math.max(width, STRIP_H * aspect), h = w / aspect;
  return (
    <span data-strip-picture={layers.length ? '' : 'none'} className="absolute inset-y-0 overflow-hidden" style={{ left, width }}>
      <span className="absolute" style={{ width: w, height: h, left: (width - w) / 2, top: (STRIP_H - h) * 0.35 }}>
        {layers.map(({ url, cell, box }, i) => (
          <span key={i} className="absolute bg-cover bg-center" style={{
            ...(box ? { left: `${box.left}%`, top: `${box.top}%`, width: `${box.width}%`, height: `${box.height}%` } : { inset: 0 }),
            ...(cell ? stripCellStyle(cell, box ? (w * box.width) / 100 : w, box ? (h * box.height) / 100 : h) : { backgroundImage: `url(${JSON.stringify(url)})` }),
          }} />
        ))}
      </span>
      <span className="absolute inset-y-0 right-0 w-px bg-black/40" />
    </span>
  );
}, (a, b) => a.left === b.left && a.width === b.width && a.aspect === b.aspect && a.layers.length === b.layers.length
  && a.layers.every((l, i) => l.url === b.layers[i]!.url && l.box?.left === b.layers[i]!.box?.left && l.box?.top === b.layers[i]!.box?.top && l.box?.width === b.layers[i]!.box?.width && l.box?.height === b.layers[i]!.box?.height));

/**
 * Where what is tried would go, over the strip and a little out of it: a stretch, or a line where two shots meet; lit once
 * as it goes in.
 */
function Place({ where, went, seen, left, across, from }: {
  where: HandWhere; went: boolean; seen: (a: number, b?: number) => boolean; left: (t: number) => string; across: (a: number, b: number) => string; from: number;
}) {
  if (where.on === 'none') return null;
  const a = where.from / 1000, b = where.to / 1000;
  const lit = `pointer-events-none absolute -inset-y-[3px] ${went ? 'animate-pulse motion-reduce:animate-none' : ''}`;
  if (where.on === 'joint') {
    const at = (a + b) / 2;
    return seen(at) ? <span data-film-place="joint" className={`${lit} w-[3px] -translate-x-1/2 rounded-full bg-[var(--accent)] shadow-[0_0_0_1px_rgb(0_0_0/.35)]`} style={{ left: left(at) }} /> : null;
  }
  if (!seen(a, b)) return null;
  return <span data-film-place={where.on} className={`${lit} rounded-[8px] bg-[color-mix(in_srgb,var(--accent)_18%,transparent)] shadow-[inset_0_0_0_2px_var(--accent)]`}
    style={{ left: left(Math.max(a, from)), width: `max(6px, ${across(a, b)})` }} />;
}

/** How wide it is, px; out of sight (full screen), as it was. */
function useWidth(ref: React.RefObject<HTMLElement | null>): number {
  const [width, setWidth] = React.useState(0);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => { if (el.clientWidth) setWidth(el.clientWidth); };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    return () => watch.disconnect();
  }, [ref]);
  return width;
}

/** Where each shown mark's number sits on its row, px (`xOf`; null: out of sight), moved along so none covers another. */
function placeNumbers(marks: readonly Mark[], xOf: (mark: Mark) => number | null): { mark: Mark; x: number }[] {
  const GAP = BADGE + 4;
  const placed = marks.flatMap((mark) => {
    const x = xOf(mark);
    return x == null ? [] : [{ mark, x }];
  }).sort((a, b) => a.x - b.x || a.mark.n - b.mark.n);
  for (let i = 1; i < placed.length; i++) placed[i]!.x = Math.max(placed[i]!.x, placed[i - 1]!.x + GAP);
  return placed;
}

function Playhead({ clock, at }: { clock: Clock; at: (t: number) => string | null }) {
  const left = at(useClock(clock));
  return left == null ? null : <span className="absolute inset-y-0 w-[2px] -translate-x-1/2 rounded-full bg-white shadow-[0_0_0_1px_rgb(0_0_0/.35),0_0_8px_rgb(255_255_255/.35)]" style={{ left }} />;
}

/**
 * A mark's number: a click goes to it; its × (under the pointer) takes it out. A moment's is a pin, its tip on the
 * strip; a box's pin has a square head, as its box; a stretch's sits at its start, in its capsule.
 */
export function MarkNumber({ mark, state, go, remove, onGo, onRemove, onHover }: {
  mark: Mark; state: MarkState; go: string; remove: string; onGo: () => void; onRemove: () => void; onHover: (on: boolean) => void;
}) {
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const pin = mark.ref.kind !== 'range';
  const shape = mark.ref.kind === 'region' ? 'rounded-[5px]' : 'rounded-full';
  return (
    <span className="group/n relative flex" onPointerEnter={() => onHover(true)} onPointerLeave={() => onHover(false)}>
      {/* found: a ring going out from it, the once */}
      {state === 'flash' ? <span className={`pointer-events-none absolute inset-0 animate-ping bg-[var(--accent)] opacity-70 ${shape}`} style={{ animationIterationCount: 2 }} /> : null}
      <button type="button" aria-label={`${go} ${mark.n}`} title={go} onPointerDown={stop} onPointerUp={stop} onClick={(e) => { stop(e); onGo(); }}
        className={`relative grid cursor-pointer place-items-center bg-[var(--accent)] px-[4px] text-[10.5px] font-semibold leading-none tabular-nums text-[var(--on-accent)] transition hover:brightness-110 ${shape} ${state ? 'scale-110 shadow-[0_0_0_2px_var(--bg-viewer),0_0_0_3.5px_var(--accent)]' : ''}`}
        style={{ height: BADGE, minWidth: BADGE }}>
        {mark.n}
      </button>
      {/* the pin's tip, down to the strip */}
      {pin ? <span className="pointer-events-none absolute left-1/2 top-full -mt-px h-0 w-0 -translate-x-1/2 border-x-[4px] border-t-[5px] border-x-transparent border-t-[var(--accent)]" /> : null}
      <button type="button" aria-label={`${remove} ${mark.n}`} title={remove} onPointerDown={stop} onPointerUp={stop} onClick={(e) => { stop(e); onRemove(); }}
        className="absolute -right-[7px] -top-[7px] hidden h-[14px] w-[14px] cursor-pointer place-items-center rounded-full bg-[var(--bg-raised)] text-[var(--text)] shadow ring-1 ring-[var(--border-strong)] transition hover:bg-[var(--err)] hover:text-white group-hover/n:grid">
        <X size={8} strokeWidth={3} />
      </button>
    </span>
  );
}
