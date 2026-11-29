/**
 * The film along a line under the cover, as 放映's bar is: a strip of its frames and a white line on the moment the cover
 * shows. A press goes there (the cover shows the film there at once, from the edit's own player), a drag runs it along,
 * and letting go takes that moment. The time under the pointer is said over it; scrolling or pinching over it brings the
 * film closer around the pointer (down to two seconds across it) or farther, sideways (or with ⇧) moves along it, as does
 * a drag held past either end; − + and the whole film beside it do the same. The start of each shot is a tick under it.
 * Once it has the keyboard, ← → take the frame before or after, ⇧ a second.
 */
import React from 'react';
import { Maximize2, Minus, Plus } from 'lucide-react';
import { useT } from 'openfilm/studio/react';
import { coverClock } from './CoverChrome';

/** A part of the film shown along the strip, seconds. */
type View = { from: number; span: number };
const STRIP_H = 46;
/** The closest the strip comes: this many seconds across it. */
const LEAST_S = 2;
const FRAME_S = 1 / 30;

const fitted = (v: View, d: number): View => {
  const span = Math.max(Math.min(LEAST_S, d), Math.min(d, v.span));
  return { from: Math.max(0, Math.min(d - span, v.from)), span };
};
const zoomed = (v: View, at: number, factor: number, d: number): View => {
  const span = Math.max(Math.min(LEAST_S, d), Math.min(d, v.span * factor));
  return fitted({ from: at - ((at - v.from) * span) / v.span, span }, d);
};
/** Seconds each picture on the strip stands for: about a picture's width, on a round grid (a frame closer in). */
function tileStep(span: number, width: number, tile: number): number {
  if (!(span > 0 && width > 0)) return 0;
  const raw = (span * tile) / width;
  return raw < 0.1 ? Math.max(FRAME_S, Math.round(raw / FRAME_S) * FRAME_S) : Math.ceil(raw * 10) / 10;
}
/** A tick every so often closer in, about 80 px apart. */
function tickStep(span: number, width: number): number {
  const want = (span * 80) / Math.max(1, width);
  return [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300].find((s) => s >= want) ?? 600;
}

export function CoverStrip({ lengthMs, at, shots, aspect, frameAt, disabled, onPress, onMove, onRelease }: {
  lengthMs: number;
  /** the moment the cover shows (seconds), or the one being picked; null: none of the film's */
  at: number | null;
  /** where the film's shots start (ms) */
  shots: readonly number[];
  /** the film's width over its height: each picture on the strip is that shape */
  aspect: number;
  /** the film's picture at a moment (ms), `w` px wide, standing for `stepMs` of it */
  frameAt: (ms: number, w: number, stepMs?: number) => string | null;
  disabled: boolean;
  /** pressed at a moment: the cover shows the film there */
  onPress: (seconds: number) => void;
  /** dragged to a moment */
  onMove: (seconds: number) => void;
  /** let go at a moment, which is taken (null: the press was taken back) */
  onRelease: (seconds: number | null) => void;
}) {
  const t = useT();
  const wrap = React.useRef<HTMLDivElement>(null);
  const strip = React.useRef<HTMLDivElement>(null);
  const [width, setWidth] = React.useState(0);
  React.useLayoutEffect(() => {
    const el = strip.current;
    if (!el) return undefined;
    const fit = () => setWidth(el.clientWidth);
    fit();
    const seen = new ResizeObserver(fit);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  const duration = lengthMs / 1000;
  const [shown, setShown] = React.useState<View | null>(null);
  const v: View = shown && duration ? fitted(shown, duration) : { from: 0, span: duration };
  const close = duration > 0 && v.span < duration - 1e-3;
  const live = React.useRef({ v, duration });
  live.current = { v, duration };
  const show = React.useCallback((next: View | null) => {
    const d = live.current.duration;
    setShown(!next || next.span >= d - 1e-3 ? null : fitted(next, d));
  }, []);
  const zoomAt = React.useCallback((s: number, factor: number) => {
    const { v: now, duration: d } = live.current;
    if (d) show(zoomed(now, s, factor, d));
  }, [show]);

  /* scrolling or pinching over the strip: closer or farther around the pointer; sideways (or ⇧): along the film */
  React.useEffect(() => {
    const el = wrap.current;
    if (!el) return undefined;
    const wheel = (e: WheelEvent) => {
      const { v: now, duration: d } = live.current;
      if (!d || !strip.current) return;
      e.preventDefault();
      const line = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      const dx = e.deltaX * line, dy = e.deltaY * line;
      const r = strip.current.getBoundingClientRect();
      if (e.shiftKey && !e.ctrlKey && !e.metaKey) { if (now.span < d) show({ from: now.from + ((dy || dx) / r.width) * now.span, span: now.span }); }
      else if (e.ctrlKey || e.metaKey || Math.abs(dy) > Math.abs(dx)) {
        const s = now.from + Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * now.span;
        /* a pinch comes as small steps with Ctrl held; a wheel as large ones */
        zoomAt(s, Math.exp(Math.max(-60, Math.min(60, dy)) * (e.ctrlKey ? 0.02 : 0.005)));
      } else if (now.span < d) show({ from: now.from + (dx / r.width) * now.span, span: now.span });
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [zoomAt, show]);

  const left = (s: number) => `${v.span ? ((s - v.from) / v.span) * 100 : 0}%`;
  const seen = (s: number) => s >= v.from && s <= v.from + v.span;
  const timeAt = (clientX: number) => {
    const r = strip.current!.getBoundingClientRect();
    return v.from + Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * v.span;
  };
  /* the pictures along the strip: each stands for `step` s of the film, placed where that film is */
  const tile = Math.max(24, Math.round(STRIP_H * (aspect || 16 / 9)));
  const step = tileStep(v.span, width, tile);
  const tiles = React.useMemo(() => {
    if (!step || !duration) return [];
    const out: { at: number; src: string | null }[] = [];
    for (let k = Math.floor(v.from / step); k * step < v.from + v.span; k++) {
      const mid = Math.min(k * step + step / 2, duration - 1e-3);
      out.push({ at: k * step, src: frameAt(mid * 1000, 160, step * 1000) });
    }
    return out;
  }, [step, v.from, v.span, duration, frameAt]);
  const tick = close ? tickStep(v.span, width) : 0;
  const ticks = tick ? Array.from({ length: Math.max(0, Math.floor((v.from + v.span) / tick) - Math.ceil(v.from / tick) + 1) }, (_, i) => (Math.ceil(v.from / tick) + i) * tick) : [];

  /* ── a press goes there, a drag runs the film along, letting go takes the moment ── */
  const pressed = React.useRef(false);
  const [drag, setDrag] = React.useState<number | null>(null);
  const [hover, setHover] = React.useState<{ s: number; x: number } | null>(null);
  const frame = React.useRef(0);
  const usable = !disabled && duration > 0;
  const down = (e: React.PointerEvent) => {
    if (e.button !== 0 || !usable) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pressed.current = true;
    const s = timeAt(e.clientX);
    setDrag(s);
    onPress(s);
  };
  const move = (e: React.PointerEvent) => {
    const r = strip.current!.getBoundingClientRect();
    const s = timeAt(e.clientX);
    setHover({ s, x: Math.max(0, Math.min(r.width, e.clientX - r.left)) });
    if (!pressed.current) return;
    /* held past an end, closer in: the film moves along under it */
    const past = e.clientX < r.left ? e.clientX - r.left : e.clientX > r.right ? e.clientX - r.right : 0;
    if (past && close) show({ from: v.from + (past / r.width) * v.span * 0.25, span: v.span });
    setDrag(s);
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => onMove(s));
  };
  const up = (e: React.PointerEvent) => {
    if (!pressed.current) return;
    pressed.current = false;
    cancelAnimationFrame(frame.current);
    const s = timeAt(e.clientX);
    setDrag(null);
    onRelease(s);
  };
  const cancel = () => {
    if (!pressed.current) return;
    pressed.current = false;
    cancelAnimationFrame(frame.current);
    setDrag(null);
    onRelease(null);
  };
  const key = (e: React.KeyboardEvent) => {
    if (!usable || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    e.stopPropagation();
    const s = Math.max(0, Math.min(duration - FRAME_S, (at ?? 0) + (e.shiftKey ? 1 : FRAME_S) * (e.key === 'ArrowLeft' ? -1 : 1)));
    onPress(s);
    onRelease(s);
  };
  const shown$ = drag ?? at;
  const decimals = close ? 2 : 1;
  const icon = 'flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-35';
  return (
    <div ref={wrap} data-cover-strip-bar="" className="flex items-center gap-3">
      <span className="w-[66px] shrink-0 text-right font-mono text-[12px] tabular-nums text-[var(--text)]" data-cover-at="">
        {shown$ != null ? coverClock(shown$, true) : '--:--.--'}
      </span>
      <div className="relative min-w-0 flex-1">
        <div ref={strip} role="slider" tabIndex={usable ? 0 : -1} aria-label={t('plugin.cut.covers.strip')} aria-valuemin={0} aria-valuemax={Math.round(duration)}
          aria-valuenow={shown$ ?? 0} aria-valuetext={shown$ != null ? coverClock(shown$, true) : undefined} aria-disabled={!usable} data-cover-strip=""
          className={`relative touch-none select-none overflow-hidden rounded-[8px] bg-black/45 outline-none ring-1 ring-white/[.07] focus-visible:ring-[var(--accent)] ${usable ? 'cursor-pointer' : 'opacity-60'}`}
          style={{ height: STRIP_H }}
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel} onPointerLeave={() => setHover(null)} onKeyDown={key}>
          <div className="pointer-events-none absolute inset-0">
            {tiles.map(({ at: s, src }) => (
              <span key={s} className="absolute inset-y-0 bg-cover bg-center shadow-[inset_-1px_0_0_rgb(0_0_0/.45)]"
                style={{ left: left(s), width: `calc(${(step / (v.span || 1)) * 100}% + 0.5px)`, ...(src ? { backgroundImage: `url("${src}")` } : {}) }} />
            ))}
            {/* closer in: a line every so often, so a second can be told */}
            {ticks.map((s) => <span key={s} className="absolute top-0 h-[6px] w-px bg-white/60" style={{ left: left(s) }} />)}
            {/* where each shot starts */}
            {shots.map((ms) => (ms > 40 && ms < lengthMs - 40 && seen(ms / 1000)
              ? <span key={ms} className="absolute bottom-0 h-[8px] w-[1.5px] -translate-x-1/2 rounded-full bg-white/90 shadow-[0_0_0_1px_rgb(0_0_0/.35)]" style={{ left: left(ms / 1000) }} />
              : null))}
            {hover && drag == null ? <span className="absolute inset-y-0 w-px bg-white/55" style={{ left: hover.x }} /> : null}
            <span className="absolute inset-0 rounded-[8px] shadow-[inset_0_0_0_1px_rgb(255_255_255/.06),inset_0_10px_14px_-10px_rgb(0_0_0/.6)]" />
          </div>
        </div>
        {/* the moment: a white line with a knob over the strip */}
        {shown$ != null && duration > 0 && seen(shown$) ? (
          <span data-cover-playhead="" className="pointer-events-none absolute -bottom-[3px] -top-[7px] z-10 w-[2px] -translate-x-1/2 rounded-full bg-white shadow-[0_0_0_1px_rgb(0_0_0/.35),0_0_10px_rgb(255_255_255/.35)]"
            style={{ left: left(shown$) }}>
            <span className="absolute -top-[3px] left-1/2 h-[9px] w-[9px] -translate-x-1/2 rounded-full bg-white shadow-[0_0_0_1px_rgb(0_0_0/.4)]" />
          </span>
        ) : null}
        {/* over the strip: the time under the pointer */}
        {hover && duration ? (
          <span className="pointer-events-none absolute bottom-full z-20 mb-2.5 -translate-x-1/2 rounded-[6px] bg-black/80 px-1.5 py-[3px] font-mono text-[11px] leading-[15px] tabular-nums text-white shadow-[0_4px_14px_rgb(0_0_0/.3)] backdrop-blur"
            style={{ left: Math.max(36, Math.min(hover.x, width - 36)) }}>
            {coverClock(hover.s, decimals === 2)}
          </span>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        <button type="button" className={icon} disabled={!usable || !close} onClick={() => zoomAt(shown$ ?? v.from + v.span / 2, 2)} aria-label={t('plugin.cut.covers.zoomOut')} title={t('plugin.cut.covers.zoomOut')}><Minus size={14} /></button>
        <button type="button" className={icon} disabled={!usable || v.span <= LEAST_S + 1e-3} onClick={() => zoomAt(shown$ ?? v.from + v.span / 2, 0.5)} aria-label={t('plugin.cut.covers.zoomIn')} title={t('plugin.cut.covers.zoomIn')}><Plus size={14} /></button>
        <button type="button" className={icon} disabled={!usable || !close} onClick={() => show(null)} aria-label={t('plugin.cut.covers.zoomAll')} title={t('plugin.cut.covers.zoomAll')}><Maximize2 size={13} /></button>
      </div>
    </div>
  );
}
