/**
 * The film along a line under the cover, drawn as 放映's bar is: a strip of its frames with a white line on the moment
 * the cover shows, and under it a row of controls as 放映's are (white, on the dark around the cover): a frame back
 * and on, the moment and the film's length; at its right what the cover is (its shape and size, where its picture is
 * from), closer, farther and the whole film.
 *
 * A press goes there (the cover shows the film there at once, from the edit's own player), a drag runs it along, and
 * letting go takes that moment. The time under the pointer is said over it, with how the strip is used until it has
 * been; scrolling or pinching over it brings the film closer around the pointer (down to a second across it) or
 * farther, sideways (or with ⇧) moves along it, as does a drag held past either end. The start of each shot is a tick
 * along its foot. Once it has the keyboard, ← → take the frame before or after (⇧ a second), + − 0 come closer, go
 * farther and show the whole film.
 */
import React from 'react';
import { ChevronLeft, ChevronRight, Maximize2, Minus, Plus, Redo2, Undo2 } from 'lucide-react';
import { useT } from 'openfilm/studio/react';
import { Tooltip } from 'openfilm/studio/ui';

/** A part of the film shown along the strip, seconds. */
type View = { from: number; span: number };
/** The strip's height, as 放映's: each picture on it is as wide as the film's shape makes it at that height. */
const STRIP_H = 36;
/** The closest the strip comes: this many seconds across it. */
const LEAST_S = 1;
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
/** A time as 放映 says it: 1:42, or 0:12.40 to a hundredth. */
function timeLabel(s: number, decimals = 0): string {
  const m = Math.floor(s / 60), sec = s - m * 60;
  return decimals ? `${m}:${sec.toFixed(decimals).padStart(3 + decimals, '0')}` : `${m}:${String(Math.floor(sec)).padStart(2, '0')}`;
}

/* What the person has learned of the strip, so its hints go once it has been used (kept in this browser; none kept:
   said again next time). */
type Learned = { pick: boolean; zoom: boolean };
const LEARNED = 'openfilm.cut.coverStrip';
function learnedNow(): Learned {
  try { return { pick: false, zoom: false, ...JSON.parse(localStorage.getItem(LEARNED) ?? '{}') as Partial<Learned> }; } catch { return { pick: false, zoom: false }; }
}
function keepLearned(l: Learned): void {
  try { localStorage.setItem(LEARNED, JSON.stringify(l)); } catch { /* not kept */ }
}

/** A bare white button of the row, as 放映's, with Studio's tooltip. */
function Btn({ label, shortcut, disabled, onClick, children }: { label: string; shortcut?: string; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <Tooltip label={disabled ? undefined : label} shortcut={shortcut}>
      <button type="button" aria-label={label} disabled={disabled} onClick={onClick}
        /* no focus on click: the next arrow would go to the button, not the strip */
        onMouseDown={(e) => e.preventDefault()}
        className="flex h-7 shrink-0 items-center justify-center rounded-[6px] px-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:pointer-events-none disabled:opacity-30">
        {children}
      </button>
    </Tooltip>
  );
}

export function CoverStrip({ lengthMs, at, shots, aspect, frameAt, disabled, aside, history, onPress, onMove, onRelease }: {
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
  /** said at the row's right: what the cover is */
  aside?: string;
  /** undo and redo, at the row's left (River, 2026-12-09: the undo and redo buttons at the strip's bottom left) */
  history?: { canUndo: boolean; canRedo: boolean; onUndo: () => void; onRedo: () => void } | null;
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
  const [learned, setLearned] = React.useState(learnedNow);
  const learn = React.useCallback((what: keyof Learned) => {
    setLearned((had) => {
      if (had[what]) return had;
      const next = { ...had, [what]: true };
      keepLearned(next);
      return next;
    });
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
    if (!d) return;
    show(zoomed(now, s, factor, d));
    if (factor < 1) learn('zoom');
  }, [show, learn]);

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
    learn('pick');
    onRelease(s);
  };
  const cancel = () => {
    if (!pressed.current) return;
    pressed.current = false;
    cancelAnimationFrame(frame.current);
    setDrag(null);
    onRelease(null);
  };
  const shown$ = drag ?? at;
  /* a frame or a second before or after the moment shown, taken */
  const nudge = (by: number) => {
    if (!usable) return;
    const s = Math.max(0, Math.min(duration - FRAME_S, (shown$ ?? 0) + by));
    onPress(s);
    onRelease(s);
  };
  const key = (e: React.KeyboardEvent) => {
    if (!usable) return;
    const k = e.key;
    if (k === 'ArrowLeft' || k === 'ArrowRight') nudge((e.shiftKey ? 1 : FRAME_S) * (k === 'ArrowLeft' ? -1 : 1));
    else if (k === '=' || k === '+') zoomAt(shown$ ?? v.from + v.span / 2, 0.5);
    else if (k === '-') zoomAt(shown$ ?? v.from + v.span / 2, 2);
    else if (k === '0') show(null);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const decimals = close ? 2 : 1;
  const hints = [...(learned.pick ? [] : [t('plugin.cut.covers.stripHintPick')]), ...(learned.zoom ? [] : [t('plugin.cut.covers.stripHintZoom')])];
  return (
    <div ref={wrap} data-cover-strip-bar="" className="flex flex-col">
      <div className="relative">
        <div ref={strip} role="slider" tabIndex={usable ? 0 : -1} aria-label={t('plugin.cut.covers.strip')} aria-valuemin={0} aria-valuemax={Math.round(duration)}
          aria-valuenow={shown$ ?? 0} aria-valuetext={shown$ != null ? timeLabel(shown$, 2) : undefined} aria-disabled={!usable} data-cover-strip=""
          className={`relative touch-none select-none overflow-hidden rounded-[6px] bg-black/40 outline-none focus-visible:shadow-[0_0_0_2px_var(--accent)] ${usable ? 'cursor-pointer' : 'opacity-50'}`}
          style={{ height: STRIP_H }}
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel} onPointerLeave={() => setHover(null)} onKeyDown={key}>
          <div className="pointer-events-none absolute inset-0">
            {tiles.map(({ at: s, src }) => (
              <span key={s} className="absolute inset-y-0 bg-cover bg-[center_35%] shadow-[inset_-1px_0_0_rgb(0_0_0/.4)]"
                style={{ left: left(s), width: (step / (v.span || 1)) * width + 0.5, ...(src ? { backgroundImage: `url("${src}")` } : {}) }} />
            ))}
            <span className="absolute inset-0 rounded-[6px] shadow-[inset_0_0_0_1px_rgb(255_255_255/.08)]" />
            {/* closer in: a line every so often, so a second can be told */}
            {ticks.map((s) => <span key={s} className="absolute top-0 h-[5px] w-px bg-white/60" style={{ left: left(s) }} />)}
            {/* where each shot starts */}
            {shots.map((ms) => (ms > 40 && ms < lengthMs - 40 && seen(ms / 1000)
              ? <span key={ms} className="absolute bottom-0 h-[6px] w-[1.5px] -translate-x-1/2 rounded-full bg-white/80" style={{ left: left(ms / 1000) }} />
              : null))}
            {hover && drag == null ? <span className="absolute inset-y-0 w-px bg-white/50" style={{ left: hover.x }} /> : null}
            {/* the moment: a white line, as 放映's playhead */}
            {shown$ != null && duration > FRAME_S && seen(shown$) ? (
              <span data-cover-playhead="" className="absolute inset-y-0 w-[2px] -translate-x-1/2 rounded-full bg-white shadow-[0_0_0_1px_rgb(0_0_0/.35),0_0_8px_rgb(255_255_255/.35)]"
                style={{ left: left(shown$) }} />
            ) : null}
          </div>
        </div>
        {/* over the strip: the time under the pointer, and how the strip is used until it has been */}
        {hover && duration ? (
          <div className="pointer-events-none absolute bottom-full z-40 mb-1.5 flex -translate-x-1/2 flex-col items-center"
            style={{ left: Math.max(70, Math.min(hover.x, width - 70)) }}>
            <span className="flex flex-col items-center rounded-[6px] bg-black/75 px-1.5 py-[3px] text-white shadow-[0_4px_14px_rgb(0_0_0/.3)] backdrop-blur">
              <span className="font-mono text-[11px] leading-[15px] tabular-nums">{timeLabel(hover.s, decimals)}</span>
              {hints.length ? <span className="whitespace-nowrap text-[10px] leading-[14px] text-white/55">{hints.join(' · ')}</span> : null}
            </span>
          </div>
        ) : null}
      </div>
      {/* undo and redo at the left, the frame steps and the moment in the middle, the strip's zoom at the right */}
      <div className="-mx-1.5 grid h-10 grid-cols-[1fr_auto_1fr] items-center gap-2 text-[var(--text)]" data-cover-strip-controls="">
        <div className="flex min-w-0 items-center gap-0.5" data-cover-history="">
          {history ? (
            <>
              <Btn label={t('plugin.cut.covers.undo')} shortcut="⌘Z" disabled={!history.canUndo} onClick={history.onUndo}><Undo2 size={16} /></Btn>
              <Btn label={t('plugin.cut.covers.redo')} shortcut="⇧⌘Z" disabled={!history.canRedo} onClick={history.onRedo}><Redo2 size={16} /></Btn>
            </>
          ) : null}
        </div>
        <div className="flex items-center gap-0.5">
          <Btn label={t('plugin.cut.covers.frameBack')} shortcut="←" disabled={!usable} onClick={() => nudge(-FRAME_S)}><ChevronLeft size={18} /></Btn>
          <span className="min-w-[92px] shrink-0 whitespace-nowrap px-1 text-center text-[12.5px] tabular-nums text-[var(--text)]" data-cover-at="">
            {shown$ != null ? timeLabel(shown$, 2) : '–:––'} <span className="text-[var(--text-faint)]">/ {timeLabel(duration)}</span>
          </span>
          <Btn label={t('plugin.cut.covers.frameOn')} shortcut="→" disabled={!usable} onClick={() => nudge(FRAME_S)}><ChevronRight size={18} /></Btn>
        </div>
        <div className="flex min-w-0 items-center justify-end gap-0.5">
          {aside ? <span className="mr-2 min-w-0 truncate text-[11.5px] tabular-nums text-[var(--text-faint)]" data-cover-strip-said="">{aside}</span> : null}
          <Btn label={t('plugin.cut.covers.zoomOut')} shortcut="−" disabled={!usable || !close} onClick={() => zoomAt(shown$ ?? v.from + v.span / 2, 2)}><Minus size={16} /></Btn>
          <Btn label={t('plugin.cut.covers.zoomIn')} shortcut="+" disabled={!usable || v.span <= LEAST_S + 1e-3} onClick={() => zoomAt(shown$ ?? v.from + v.span / 2, 0.5)}><Plus size={16} /></Btn>
          <Btn label={t('plugin.cut.covers.zoomAll')} shortcut="0" disabled={!usable || !close} onClick={() => show(null)}><Maximize2 size={14} /></Btn>
        </div>
      </div>
    </div>
  );
}
