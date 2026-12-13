/**
 * The export window's stage, one kit for every kind (River, 2026-12-07: the design consistent in every corner and case): the film at
 * one moment in the export's frame, as large as the stage takes it with what sits under it (`StageColumn`), and the
 * film as one strip of frames (`FilmStrip`).
 *
 * The strip is the same wherever it shows. A press or a drag on it moves the moment shown above; ←/→ step a frame
 * (Shift: a second). Given `parts`, the stretches exported are framed on it, the one being edited with a handle at
 * each end that sits just outside the stretch (dragged, the stretch and the picture above follow the end as it moves;
 * ←/→ on a focused handle move it a frame), the film outside them dimmed. Given `marks`, the moments picked are pins on
 * it: a press on one picks it, a drag moves it. The time under the pointer, or of what is dragged, is said on the
 * strip's own top edge, so nothing above it is covered. Clip edges pull an end or a pin within a few pixels.
 *
 * A long film is picked finely by zooming in (River, 2026-12-07: the strip zoomed by scrolling, to pick a place more exactly): the
 * wheel or a pinch zooms about the pointer (=/− and 0 on the focused strip), sideways scrolling moves along, down to
 * about thirty frames across. Zoomed in, a bar under the strip shows the whole film with what is in view as a thumb to
 * drag, and a drag held at an end carries the view along. The frames are fixed per zoom level, so panning and zooming
 * back ask the server for nothing new; one not drawn yet shows a wider level's.
 *
 * The server draws each requested frame as an export draws it. On Windows the overview can first show marked
 * pictures borrowed from the editor's main track. They never enter the frame cache or the stage.
 */
import { Loader2 } from 'lucide-react';
import React from 'react';

import { formatFilmTime, formatTimecode, snapToFrame, stepFrames, type FilmFrameBox } from '@openfilm/film/page';
import { useT } from 'openfilm/studio/react';
import { filmFrames, type StageFrame } from '../../lib/export-frames';
import { stripOrder, type StripPreview } from '../../lib/export-strip-preview';
import { parseStripCell, stripCellStyle } from '../../lib/thumb-strips';
import { momentAt } from '../../lib/export-moments';

/** A stretch on the strip, film ms. */
export interface StripPart { from: number; to: number }

/** How wide a handle is, and so how far the frames sit in from each end while there are handles. */
const HANDLE = 10;
/** How close (px) a clip edge pulls an end or a pin. */
const PULL = 6;
/** The gap between the picture and what sits under it. */
const STAGE_GAP = 18;

/** The strip's height for its width: a long, low band, never so low a frame cannot be read. */
export const stripHeight = (w: number) => Math.min(52, Math.max(40, Math.round(w / 14.2)));

/** The frames drawn so far, by address (as pictures held in this page). */
export type Frames = Pick<ReturnType<typeof filmFrames>, 'get' | 'failed' | 'retry'>;

/**
 * The width the stage's picture is drawn at: the film's own, as a 1080p export makes it (the server draws a page's
 * frame up to this width, pageframes.mjs), so the picture is sharp at the stage's size on any screen. Drawn in about
 * 70 ms once the page is open, so a drag shows one new sharp picture after another.
 */
export const STILL_W = 1920;
/** The strip's frames: small, many, drawn first after the picture. */
export const THUMB_W = 240;

/**
 * The stage's picture: the moment's own once drawn; till then the last one drawn (sharp, a moment behind, as a drag
 * goes on), or a smaller picture at the exact same time.
 */
export function useStill(frames: Frames, still: StageFrame) {
  const last = React.useRef<{ frames: Frames; src: string } | null>(null);
  const own = frames.get(still.url);
  if (own) last.current = { frames, src: own };
  // Never show a previous moment or a temporary snapshot in place of a failed frame.
  if (frames.failed(still.url)) return { src: undefined, retry: frames.retry };
  return { src: own ?? (last.current?.frames === frames ? last.current.src : undefined) ?? frames.get(still.thumb) };
}

/** Keep frames only for this project, revision and open dialog. Media at the same path can change between visits. */
export function useFilmFrames(projectId: string, still: StageFrame | null, thumbs: readonly string[], revision?: string | null): Frames {
  const [, drawn] = React.useReducer((n: number) => n + 1, 0);
  const enabled = !!still || thumbs.length > 0;
  const frames = React.useMemo(() => filmFrames(drawn, typeof navigator !== 'undefined' && /^Win/i.test(navigator.platform)),
    [enabled, projectId, revision]);
  React.useEffect(() => frames.clear, [frames]);
  React.useEffect(() => { if (enabled) frames.request(still, thumbs); }, [frames, enabled, still?.url, still?.thumb, thumbs.join('\n')]);
  return frames;
}

/** An element's size, kept up to date. */
function useSize<T extends HTMLElement>(): [React.RefObject<T | null>, { w: number; h: number }] {
  const ref = React.useRef<T>(null);
  const [size, setSize] = React.useState({ w: 0, h: 0 });
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = () => setSize((was) => (was.w === el.clientWidth && was.h === el.clientHeight ? was : { w: el.clientWidth, h: el.clientHeight }));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, size];
}

/**
 * What the stage shows, centred as one group: the picture (`still`, as large as the room left takes a box of
 * `ratio`), or `body` (`grow`: it takes the room, scrolling inside itself), and under it what is `below` (the range and
 * the strip), the full width of the stage.
 */
export function StageColumn({ ratio, still, body, grow, below }: {
  ratio?: number;
  still?: (size: { w: number; h: number }) => React.ReactNode;
  body?: React.ReactNode;
  grow?: boolean;
  below?: React.ReactNode;
}) {
  const [room, roomSize] = useSize<HTMLDivElement>();
  const [under, underSize] = useSize<HTMLDivElement>();
  const gap = below ? STAGE_GAP : 0;
  let size: { w: number; h: number } | null = null;
  if (still && ratio && roomSize.w > 0) {
    const h = Math.max(0, roomSize.h - underSize.h - gap);
    const w = Math.min(roomSize.w, h * ratio);
    size = w > 8 ? { w: Math.floor(w), h: Math.floor(w / ratio) } : null;
  }
  return (
    <div ref={room} className="flex min-h-0 min-w-0 flex-1 flex-col justify-center" style={{ gap }}>
      {still ? <div className="flex shrink-0 justify-center">{size ? still(size) : null}</div>
        : <div className={grow ? 'flex min-h-0 min-w-0 flex-1 flex-col' : 'flex min-w-0 shrink-0 flex-col'}>{body}</div>}
      {below ? <div ref={under} className="flex min-w-0 shrink-0 flex-col gap-2.5">{below}</div> : <div ref={under} hidden />}
    </div>
  );
}

/** The film at one moment in the export's frame, at `size`: bars where the film does not reach the frame, cut where it
 *  overflows. Until its picture is drawn, a temporary picture or a spinner. */
export function StageStill({ box, size, src, label, retry, children }: {
  box: FilmFrameBox; size: { w: number; h: number }; src: string | undefined; label: string; retry?: () => void; children?: React.ReactNode;
}) {
  const t = useT();
  return (
    <div role={retry ? 'group' : 'img'} aria-label={label}
      className="relative overflow-hidden rounded-[6px] bg-black shadow-[0_18px_50px_rgba(0,0,0,0.32),0_0_0_0.5px_rgba(255,255,255,0.1)] transition-[width,height] duration-[220ms] ease-out motion-reduce:transition-none"
      style={{ width: size.w, height: size.h }}>
      {src ? (
        <img
          src={src}
          alt=""
          draggable={false}
          className="absolute max-w-none select-none"
          style={{
            left: `${(box.inner.left / box.w) * 100}%`,
            top: `${(box.inner.top / box.h) * 100}%`,
            width: `${(box.inner.w / box.w) * 100}%`,
            height: `${(box.inner.h / box.h) * 100}%`,
          }}
        />
      ) : retry ? (
        <div className="absolute inset-0 flex items-center justify-center gap-2 text-xs text-white/70">
          <span role="status">{t('plugin.cut.exportCenter.previewUnavailable')}</span>
          <button type="button" onClick={retry} className="text-white underline underline-offset-2 hover:text-white/80">
            {t('plugin.cut.exportCenter.retryPreview')}
          </button>
        </div>
      ) : <Loader2 size={18} className="absolute left-1/2 top-1/2 -ml-[9px] -mt-[9px] animate-spin text-white/50" />}
      {children}
    </div>
  );
}

type Drag =
  | { kind: 'edge'; edge: 'from' | 'to'; part: StripPart }
  | { kind: 'mark'; from: number; at: number }
  | { kind: 'scrub' }
  | { kind: 'rail' };

/** What the strip shows of the film: from `from`, `span` ms of it (the whole film unless zoomed in). */
interface View { from: number; span: number }

/** The least a zoomed strip shows: about thirty frames, each then wide enough to pick, and never under a second. */
const leastSpan = (totalMs: number, fps: number) => Math.min(totalMs, Math.max(1000, (30 * 1000) / fps));
/** How near a strip's end (px) a drag starts to carry what it shows along, while zoomed in. */
const EDGE = 24;

/**
 * The film as one strip of frames. See the file's head for what a press, a drag and the keys do.
 */
export function FilmStrip({
  totalMs, fps, ratio, frameSrc, preview, onCells, playhead, onPlayhead,
  parts, active = 0, onActive, onPart, marks, selectedMark, onMark, onMoveMark,
  snaps = [], label, labels,
}: {
  totalMs: number;
  fps: number;
  /** a frame's width over its height */
  ratio: number;
  /** the picture drawn of the film at a moment, once it is */
  frameSrc: (ms: number) => string | undefined;
  preview?: StripPreview;
  /** the moments the strip's frames show, as they change with its width and zoom: the pictures to ask for */
  onCells: (ms: readonly number[]) => void;
  /** the moment shown above */
  playhead: number;
  onPlayhead: (ms: number) => void;
  /** the stretches exported; the `active` one has handles */
  parts?: readonly StripPart[];
  active?: number;
  onActive?: (index: number) => void;
  /** the active stretch's ends moved (dragged or stepped) */
  onPart?: (part: StripPart) => void;
  /** the moments picked */
  marks?: readonly number[];
  selectedMark?: number | null;
  onMark?: (ms: number) => void;
  onMoveMark?: (from: number, to: number) => void;
  /** the clip edges: an end or a pin dragged near one lands on it */
  snaps?: readonly number[];
  label: string;
  /** the handles' names, the button that shows the whole film again, the line on how to zoom */
  labels?: { from?: string; to?: string; fit?: string; zoom?: string; preview?: string };
}) {
  const [outer, size] = useSize<HTMLDivElement>();
  const inset = parts ? HANDLE : 0;
  const w = size.w;
  const trackW = Math.max(1, w - 2 * inset);
  const h = stripHeight(w || 600);
  const frame = 1000 / fps;
  const least = leastSpan(totalMs, fps);

  /* what is shown: kept in a ref too, for the window's listeners and the wheel's, which run between renders */
  const [view, setView] = React.useState<View>({ from: 0, span: totalMs });
  const viewNow = React.useRef(view);
  const show = React.useCallback((next: View) => {
    const span = Math.min(totalMs, Math.max(least, next.span));
    const from = Math.min(totalMs - span, Math.max(0, next.from));
    if (Math.abs(from - viewNow.current.from) < 1e-6 && Math.abs(span - viewNow.current.span) < 1e-6) return;
    viewNow.current = { from, span };
    setView(viewNow.current);
  }, [totalMs, least]);
  React.useEffect(() => { viewNow.current = { from: 0, span: totalMs }; setView(viewNow.current); }, [totalMs]);
  const v = view.span > 0 ? view : { from: 0, span: Math.max(1, totalMs) };
  const zoomed = v.span < totalMs - 0.5;

  const x = (ms: number) => inset + ((ms - v.from) / v.span) * trackW;
  /** the film ms under a pointer, on a frame (`inView`: no further than what is shown, as a drag is) */
  const msAt = (clientX: number, inView = false) => {
    const r = outer.current!.getBoundingClientRect();
    const now = viewNow.current;
    const ms = now.from + ((clientX - r.left - inset) / Math.max(1, r.width - 2 * inset)) * now.span;
    const lo = inView ? now.from : 0;
    const hi = inView ? now.from + now.span : totalMs;
    return Math.min(totalMs, Math.max(0, snapToFrame(Math.min(hi, Math.max(lo, ms)), fps)));
  };

  /* the frames: one a frame's width apart over the whole film, halved as the strip zooms in (each zoom level's
     moments fixed, so panning and zooming back ask for nothing new); one not drawn yet stands in with the frame of a
     wider level that covers it */
  const cellW = h * Math.max(0.2, ratio);
  const n0 = w > 0 ? Math.max(1, Math.ceil(trackW / cellW)) : 0;
  const step0 = n0 ? totalMs / n0 : totalMs;
  const level = n0 ? Math.max(0, Math.ceil(Math.log2(step0 / (v.span / Math.max(1, trackW / cellW))) - 1e-9)) : 0;
  const step = step0 / 2 ** level;
  const cells = React.useMemo(() => {
    if (!n0) return [] as { i: number; ms: number }[];
    const first = Math.max(0, Math.floor(v.from / step) - 1);
    const last = Math.min(n0 * 2 ** level - 1, Math.ceil((v.from + v.span) / step));
    const list: { i: number; ms: number }[] = [];
    for (let i = first; i <= last; i++) list.push({ i, ms: momentAt((i + 0.5) * step, totalMs, fps) });
    return list;
  }, [n0, level, step, v.from, v.span, totalMs, fps]);
  const previews = React.useMemo(() => {
    const shots = new Map<number, string>();
    if (preview && !zoomed && step >= frame) for (const { i, ms } of cells) {
      const shot = preview(ms, i * step, (i + 1) * step);
      if (shot) shots.set(ms, shot);
    }
    return shots;
  }, [cells, step, frame, zoomed, preview]);
  const wanted = stripOrder(cells.map(c => c.ms), playhead, previews);
  const cellKey = wanted.join(',');
  React.useEffect(() => { onCells(wanted); }, [cellKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const cellSrc = (i: number, ms: number) => {
    const own = frameSrc(ms);
    if (own) return own;
    const t = (i + 0.5) * step;
    for (let k = level - 1; k >= 0; k--) {
      const d = step0 / 2 ** k;
      const src = frameSrc(momentAt((Math.floor(t / d) + 0.5) * d, totalMs, fps));
      if (src) return src;
    }
    return undefined;
  };
  const pictures = cells.map(({ i, ms }) => {
    const src = cellSrc(i, ms);
    return { i, src, shot: src ? undefined : previews.get(ms) };
  });
  const cellWidth = Math.ceil((step / v.span) * trackW) + 0.5;

  const [drag, setDrag] = React.useState<Drag | null>(null);
  const dragging = React.useRef(false);
  const [hover, setHover] = React.useState<number | null>(null);
  /** a clip edge within reach of `ms`, else `ms` */
  const pull = (ms: number) => {
    let best = ms;
    let gap = (PULL / trackW) * viewNow.current.span;
    for (const s of snaps) if (Math.abs(s - ms) < gap) { gap = Math.abs(s - ms); best = s; }
    return best;
  };
  const edgeTo = (part: StripPart, edge: 'from' | 'to', ms: number): StripPart => (edge === 'from'
    ? { from: Math.max(0, Math.min(ms, part.to - frame)), to: part.to }
    : { from: part.from, to: Math.min(totalMs, Math.max(ms, part.from + frame)) });

  /* a drag held on the window: it goes on outside the strip, and ends wherever the button is let go. Zoomed in, a
     pointer held near or past an end carries what is shown along (faster the further past), the drag going with it.
     Let go, the time under the pointer is where it was let go (nothing, off the strip): the hover isn't followed while
     a drag goes on, and the time and its line went back to where the press began (River, 2026-12-09: "dragging the bar in
     the export, on letting go the time and the line jump back to where they began") */
  const follow = (apply: (clientX: number) => void, end: () => void) => {
    let lastX: number | null = null;
    let frameId = 0;
    const carry = () => {
      frameId = 0;
      const r = outer.current?.getBoundingClientRect();
      const now = viewNow.current;
      if (lastX == null || !r || now.span >= totalMs) return;
      const past = lastX < r.left + EDGE ? lastX - (r.left + EDGE) : lastX > r.right - EDGE ? lastX - (r.right - EDGE) : 0;
      if (!past) return;
      show({ from: now.from + Math.max(-1.5, Math.min(1.5, past / EDGE)) * now.span * 0.012, span: now.span });
      apply(lastX);
      frameId = requestAnimationFrame(carry);
    };
    const move = (ev: PointerEvent) => {
      lastX = ev.clientX;
      apply(ev.clientX);
      if (!frameId) frameId = requestAnimationFrame(carry);
    };
    const up = (ev: PointerEvent) => {
      cancelAnimationFrame(frameId);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      dragging.current = false;
      end();
      const r = outer.current?.getBoundingClientRect();
      const over = ev.type === 'pointerup' && ev.pointerType === 'mouse' && r != null
        && ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom;
      setHover(over ? msAt(ev.clientX) : null);
    };
    dragging.current = true;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const shown = parts ?? [];
  const activePart = drag?.kind === 'edge' ? drag.part : shown[active];
  /* what the window's listeners call: the newest, as the screen re-draws while a drag goes on */
  const onPartNow = React.useRef(onPart);
  onPartNow.current = onPart;
  const onPlayheadNow = React.useRef(onPlayhead);
  onPlayheadNow.current = onPlayhead;
  /* an end dragged: the stretch changes as it moves (the times above and the picture with it), not on letting go */
  const grabEdge = (edge: 'from' | 'to') => (e: React.PointerEvent) => {
    if (e.button !== 0 || !activePart) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).focus({ preventScroll: true });
    let live = activePart;
    setDrag({ kind: 'edge', edge, part: live });
    follow((clientX) => {
      const next = edgeTo(live, edge, pull(msAt(clientX, true)));
      if (next.from === live.from && next.to === live.to) return;
      live = next;
      setDrag({ kind: 'edge', edge, part: live });
      onPlayheadNow.current(momentAt(live[edge], totalMs, fps));
      onPartNow.current?.(live);
    }, () => setDrag(null));
  };
  const stepEdge = (edge: 'from' | 'to') => (e: React.KeyboardEvent) => {
    if (!activePart) return;
    const dir = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
    if (!dir) return;
    e.preventDefault();
    e.stopPropagation();
    const ms = e.shiftKey ? activePart[edge] + dir * 1000 : stepFrames(activePart[edge], dir, fps);
    const next = edgeTo(activePart, edge, snapToFrame(ms, fps));
    onPart?.(next);
    onPlayhead(momentAt(next[edge], totalMs, fps));
  };
  const grabMark = (ms: number) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    outer.current?.focus({ preventScroll: true });
    onMark?.(ms);
    onPlayhead(ms);
    let at = ms;
    setDrag({ kind: 'mark', from: ms, at });
    follow((clientX) => {
      at = momentAt(pull(msAt(clientX, true)), totalMs, fps);
      setDrag({ kind: 'mark', from: ms, at });
      onPlayheadNow.current(at);
    }, () => {
      setDrag(null);
      if (at !== ms) onMoveMark?.(ms, at);
    });
  };
  /* a press elsewhere: the moment under it shown (a press inside another stretch makes it the one edited) */
  const press = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    outer.current?.focus({ preventScroll: true });
    const ms = msAt(e.clientX);
    const hit = shown.findIndex((p, i) => i !== active && ms >= p.from && ms <= p.to);
    if (hit >= 0) onActive?.(hit);
    onPlayhead(momentAt(ms, totalMs, fps));
    setDrag({ kind: 'scrub' });
    follow((clientX) => onPlayheadNow.current(momentAt(msAt(clientX, true), totalMs, fps)), () => setDrag(null));
  };

  /* zoom: by `k` (under 1 nearer), `at` staying where it is on the strip */
  const zoomBy = (k: number, at: number) => {
    const now = viewNow.current;
    const span = Math.min(totalMs, Math.max(least, now.span * k));
    show({ from: at - ((at - now.from) / now.span) * span, span });
  };
  /* the wheel, held on the element (React's is passive): up and down (a pinch too) zoom about the pointer, sideways
     (or Shift and the wheel) moves along the film while zoomed in */
  const zoomNow = React.useRef(zoomBy);
  zoomNow.current = zoomBy;
  React.useEffect(() => {
    const el = outer.current;
    if (!el) return undefined;
    const wheel = (e: WheelEvent) => {
      const now = viewNow.current;
      const r = el.getBoundingClientRect();
      const per = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? r.width : 1;
      let dx = e.deltaX * per;
      let dy = e.deltaY * per;
      if (e.shiftKey && !dx) { dx = dy; dy = 0; }
      const pinch = e.ctrlKey || e.metaKey;
      if (!pinch && Math.abs(dx) > Math.abs(dy)) {
        if (now.span >= totalMs) return;
        e.preventDefault();
        show({ from: now.from + (dx / Math.max(1, r.width - 2 * inset)) * now.span, span: now.span });
        return;
      }
      if (!dy) return;
      e.preventDefault();
      const at = now.from + ((e.clientX - r.left - inset) / Math.max(1, r.width - 2 * inset)) * now.span;
      zoomNow.current(Math.exp(dy * (pinch ? 0.01 : 0.0025)), at);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [inset, totalMs, show]);
  /* the moment shown kept in sight while zoomed in: moved to by a key, a time typed or a pick, what is shown follows */
  React.useEffect(() => {
    const now = viewNow.current;
    if (dragging.current || now.span >= totalMs) return;
    const pad = now.span * 0.08;
    if (playhead < now.from) show({ from: playhead - pad, span: now.span });
    else if (playhead > now.from + now.span) show({ from: playhead - now.span + pad, span: now.span });
  }, [playhead]); // eslint-disable-line react-hooks/exhaustive-deps

  const keys = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    let ms: number | null = null;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const dir = e.key === 'ArrowLeft' ? -1 : 1;
      ms = e.shiftKey ? playhead + dir * 1000 : stepFrames(playhead, dir, fps);
    } else if (e.key === 'Home') ms = 0;
    else if (e.key === 'End') ms = totalMs;
    else if (e.key === '=' || e.key === '+' || e.key === '-' || e.key === '0') {
      e.preventDefault();
      if (e.key === '0') show({ from: 0, span: totalMs });
      else zoomBy(e.key === '-' ? 1.6 : 1 / 1.6, playhead);
      return;
    }
    if (ms == null) return;
    e.preventDefault();
    onPlayhead(momentAt(ms, totalMs, fps));
  };

  /* the bar under the strip while zoomed in: the whole film, what is shown on it as a thumb to drag, the stretches */
  const rail = React.useRef<HTMLDivElement>(null);
  const grabRail = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !rail.current) return;
    e.preventDefault();
    const r = rail.current.getBoundingClientRect();
    const now = viewNow.current;
    const at = ((e.clientX - r.left) / Math.max(1, r.width)) * totalMs;
    /* pressed on the thumb: held where it was taken; elsewhere: the thumb centred there first */
    const onThumb = at >= now.from && at <= now.from + now.span;
    const grip = onThumb ? at - now.from : now.span / 2;
    if (!onThumb) show({ from: at - grip, span: now.span });
    setDrag({ kind: 'rail' });
    const go = (clientX: number) => show({ from: ((clientX - r.left) / Math.max(1, r.width)) * totalMs - grip, span: viewNow.current.span });
    const move = (ev: PointerEvent) => go(ev.clientX);
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      setDrag(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  /* the film outside every stretch, dimmed */
  const dims: StripPart[] = [];
  const spans = shown.map((p, i) => (drag?.kind === 'edge' && i === active ? drag.part : p)).sort((a, b) => a.from - b.from);
  if (parts) {
    let at = 0;
    for (const p of spans) {
      if (p.from > at) dims.push({ from: at, to: p.from });
      at = Math.max(at, p.to);
    }
    if (at < totalMs) dims.push({ from: at, to: totalMs });
  }
  const said = drag?.kind === 'edge' ? drag.part[drag.edge] : drag?.kind === 'mark' ? drag.at : drag?.kind === 'scrub' ? playhead : drag ? null : hover;
  const pinned = drag?.kind === 'mark' ? drag.from : selectedMark;
  const inView = (ms: number) => ms >= v.from - frame / 2 && ms <= v.from + v.span + frame / 2;

  /* the stretch edited, cut where it leaves what is shown (no handle on that side) */
  let box: { left: number; right: number; from: boolean; to: boolean } | null = null;
  if (activePart && activePart.to >= v.from && activePart.from <= v.from + v.span) {
    const from = inView(activePart.from);
    const to = inView(activePart.to);
    box = { left: from ? x(activePart.from) - HANDLE : 0, right: to ? x(activePart.to) + HANDLE : w, from, to };
  }

  return (
    <div className="group/strip flex w-full min-w-0 shrink-0 flex-col gap-1.5">
      <div
        ref={outer}
        role="group"
        aria-label={label}
        tabIndex={0}
        onPointerDown={press}
        onPointerMove={(e) => { if (!drag && e.pointerType === 'mouse') setHover(msAt(e.clientX)); }}
        onPointerLeave={() => setHover(null)}
        onKeyDown={keys}
        className="relative w-full shrink-0 cursor-pointer touch-none select-none rounded-[7px] outline-none focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--accent)_55%,transparent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--stage-bg)]"
        style={{ height: h }}
      >
        <div aria-hidden className="absolute inset-0 overflow-hidden rounded-[7px] bg-black">
          {pictures.map(({ i, src, shot }) => {
            const tile = shot && parseStripCell(shot);
            return (
              <div key={`${level}:${i}`} className="absolute inset-y-0 overflow-hidden" style={{ left: x(i * step), width: cellWidth }}>
                {src ? <img src={src} alt="" draggable={false} className="h-full w-full object-cover" />
                  : shot ? <div data-source-preview="" className="absolute inset-0 border-b-2 border-dashed border-white/90">
                    {tile ? <span className="absolute inset-0 opacity-65" style={stripCellStyle(tile, cellWidth, h)} />
                      : <img src={shot} alt="" draggable={false} className="h-full w-full object-cover opacity-65" />}
                  </div>
                  : <div className="h-full border-r border-black/30 bg-white/10 motion-safe:animate-pulse" />}
              </div>
            );
          })}
          {dims.map((d) => (
            <div key={`${d.from}-${d.to}`} className="absolute inset-y-0 bg-[rgba(10,10,12,0.66)]"
              style={{ left: d.from <= 0 ? Math.min(0, x(0)) : x(d.from), right: d.to >= totalMs ? Math.min(0, w - x(totalMs)) : w - x(d.to) }} />
          ))}
          {/* the other stretches: lit, a quiet line round each */}
          {shown.map((p, i) => (i === active ? null : (
            <div key={`p${i}`} className="absolute inset-y-0 rounded-[3px] shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--accent)_70%,transparent)]"
              style={{ left: x(p.from), width: Math.max(2, x(p.to) - x(p.from)) }} />
          )))}
          {(marks ?? []).map((ms) => {
            const on = pinned != null && Math.abs(ms - pinned) < frame / 2;
            const at = drag?.kind === 'mark' && on ? drag.at : ms;
            return (
              <span key={ms} className={`absolute inset-y-0 w-[2px] -translate-x-1/2 ${on ? 'bg-[var(--accent)]' : 'bg-[color-mix(in_srgb,var(--accent)_75%,transparent)]'}`}
                style={{ left: x(at) }} />
            );
          })}
          {hover != null && !drag ? <span className="absolute inset-y-0 w-px -translate-x-1/2 bg-white/45" style={{ left: x(hover) }} /> : null}
          {inView(playhead) ? <span className="absolute inset-y-0 w-[2px] -translate-x-1/2 rounded-full bg-white shadow-[0_0_0_0.5px_rgba(0,0,0,0.4)]" style={{ left: x(playhead) }} /> : null}
        </div>

        {/* the moments picked: a pin on each, pressed to pick it, dragged to move it */}
        {(marks ?? []).map((ms) => {
          const on = pinned != null && Math.abs(ms - pinned) < frame / 2;
          const at = drag?.kind === 'mark' && on ? drag.at : ms;
          if (!inView(at)) return null;
          return (
            <button key={ms} type="button" tabIndex={-1} aria-label={formatTimecode(ms, { fps })} onPointerDown={grabMark(ms)}
              className="absolute -top-[5px] z-[1] flex h-[14px] w-[14px] -translate-x-1/2 cursor-grab items-center justify-center active:cursor-grabbing"
              style={{ left: x(at) }}>
              <span className={`block h-[9px] w-[9px] rounded-full ring-2 ${on ? 'bg-white ring-[var(--accent)]' : 'bg-[var(--accent)] ring-[var(--stage-bg)]'}`} />
            </button>
          );
        })}

        {/* the stretch edited: a frame round it, a handle at each end just outside it */}
        {box && activePart ? (
          <div className={`pointer-events-none absolute inset-y-0 border-y-2 border-[var(--accent)] ${box.from ? 'rounded-l-[7px]' : ''} ${box.to ? 'rounded-r-[7px]' : ''}`}
            style={{ left: Math.max(0, box.left), width: Math.max(0, Math.min(w, box.right) - Math.max(0, box.left)) }}>
            {(['from', 'to'] as const).map((edge) => (box![edge] ? (
              <button
                key={edge}
                type="button"
                aria-label={`${labels?.[edge] ?? edge}: ${formatTimecode(activePart[edge], { fps })}`}
                onPointerDown={grabEdge(edge)}
                onKeyDown={stepEdge(edge)}
                className={`pointer-events-auto absolute -inset-y-[2px] flex w-[10px] cursor-ew-resize items-center justify-center bg-[var(--accent)] outline-none focus-visible:bg-[color-mix(in_srgb,var(--accent)_80%,white)] ${
                  edge === 'from' ? 'left-0 rounded-l-[7px]' : 'right-0 rounded-r-[7px]'
                }`}
              >
                <span className="h-3.5 w-[2px] rounded-full bg-black/45" />
              </button>
            ) : null))}
          </div>
        ) : null}

        {/* the time under the pointer, or of what is dragged, inside the strip's top edge (nothing above it is covered):
            an end's beside it, inside the stretch; the rest centred on the line */}
        {said != null && inView(said) ? (
          <span
            className={`pointer-events-none absolute top-1 z-[2] h-4 whitespace-nowrap rounded-[4px] bg-[rgba(0,0,0,0.72)] px-1 text-[10.5px] font-medium leading-4 tabular-nums text-white ${
              drag?.kind === 'edge' ? (drag.edge === 'from' ? '' : '-translate-x-full') : '-translate-x-1/2'
            }`}
            style={{ left: drag?.kind === 'edge' ? x(said) + (drag.edge === 'from' ? 4 : -4) : Math.min(w - 24, Math.max(24, x(said))) }}
          >
            {formatFilmTime(said)}
          </span>
        ) : null}
      </div>

      {/* under the strip, always the same height (the picture above never jumps): zoomed in, the whole film as a bar with
          what is shown on it, and the way back to all of it; else, while the pointer is on the strip, how to zoom */}
      <div className="flex h-3 min-w-0 items-center gap-2" style={{ paddingLeft: inset, paddingRight: zoomed ? 0 : inset }}>
        {pictures.some(p => p.shot) && (
          <span className="shrink-0 text-[10.5px] leading-3 text-[var(--text-muted)]">{labels?.preview}</span>
        )}
        {zoomed ? (
          <>
            <div ref={rail} aria-hidden onPointerDown={grabRail} className="relative h-3 min-w-0 flex-1 cursor-pointer touch-none">
              <div className="absolute inset-x-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-[color-mix(in_srgb,var(--text)_14%,transparent)]">
                {spans.map((p) => (
                  <span key={`${p.from}-${p.to}`} className="absolute inset-y-0 rounded-full bg-[color-mix(in_srgb,var(--accent)_70%,transparent)]"
                    style={{ left: `${(p.from / totalMs) * 100}%`, width: `${Math.max(0.4, ((p.to - p.from) / totalMs) * 100)}%` }} />
                ))}
                {(marks ?? []).map((ms) => (
                  <span key={ms} className="absolute inset-y-0 w-[2px] -translate-x-1/2 bg-[var(--accent)]" style={{ left: `${(ms / totalMs) * 100}%` }} />
                ))}
              </div>
              <div className={`absolute top-1/2 h-[9px] -translate-y-1/2 rounded-full bg-[color-mix(in_srgb,var(--text)_10%,transparent)] shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--text)_55%,transparent)] ${drag?.kind === 'rail' ? 'cursor-grabbing' : 'cursor-grab'}`}
                style={{ left: `${(v.from / totalMs) * 100}%`, width: `max(10px, ${(v.span / totalMs) * 100}%)` }} />
            </div>
            <button type="button" onClick={() => show({ from: 0, span: totalMs })} title={labels?.fit} aria-label={labels?.fit}
              className="flex h-5 shrink-0 items-center rounded-[5px] px-1.5 text-[11px] text-[var(--text-muted)] outline-none transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text)] focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--accent)_45%,transparent)]">
              {labels?.fit}
            </button>
          </>
        ) : labels?.zoom ? (
          <span className="ml-auto truncate text-[10.5px] leading-3 text-[var(--text-faint)] opacity-0 transition-opacity duration-200 group-hover/strip:opacity-100 motion-reduce:transition-none">
            {labels.zoom}
          </span>
        ) : null}
      </div>
    </div>
  );
}
