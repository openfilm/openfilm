/**
 * Reselect part (the clip's menu and the inspector's Timing), a slip edit picked on the file: the clip's whole file
 * along the bottom (its pictures, or its sound's waveform), the part the clip plays as a window on it as long as the
 * clip, dragged to pick another part; that part's first frame large above, and played from its start with Space or
 * the button. OK writes it (lib/clip-reselect: the slip edit, one step to undo); Cancel or its × leaves the clip as
 * it was. The clip keeps its place and its length on the film.
 *
 * It closes by its × and Cancel only, as Studio's dialogs do since 2026-12-02 (River: "以后就叉掉才关闭"): a click on
 * the backdrop does nothing (a drag of the window let go outside the dialog ends in a click there), and Esc closes it
 * only while no other part is picked.
 *
 * Keys while it is up: ← → a frame (⇧ a second), Home / End to either end, Space plays, Enter is OK.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { Loader2, Pause, Play, ZoomIn, ZoomOut } from 'lucide-react';
import { formatTimecode, useTimecodeFps, type TimelineBlock } from '@openfilm/film/page';
import { useT, useVideoPlayback } from 'openfilm/studio/react';
import { Card, CardActions, CardButton } from 'openfilm/studio/ui';
import type { MediaSources, ProjectFile as WorkspaceResource } from 'openfilm/studio';
import { placeWindow, type ReselectWindow } from '../lib/clip-reselect';
import { parseStripCell, stripCell, stripCellStyle, type ThumbStrip } from '../lib/thumb-strips';
import { BlockWaveform } from './BlockWaveform';
import { useTimeUnit } from './inspector-fields';

/** The strip's height, and one picture's width on it (16:9). */
const STRIP_H = 56;
const CELL_W = Math.round((STRIP_H * 16) / 9);
/** Zoomed in at most until the window is a third of the strip; never past this many times. */
const ZOOM_MOST = 400;
/** The slowest and fastest a browser plays a file at. */
const RATE_MIN = 0.0625;
const RATE_MAX = 16;

/** The index of the strip's picture nearest `atMs` (its times are sorted). */
function nearestShot(times: readonly number[], atMs: number): number {
  let lo = 0;
  let hi = times.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid]! < atMs) lo = mid + 1; else hi = mid;
  }
  return lo > 0 && atMs - times[lo - 1]! < times[lo]! - atMs ? lo - 1 : lo;
}

export function ReselectDialog({ block, window: w, bounds, file, sources, strip, waveUrl, onApply, onClose }: {
  block: TimelineBlock;
  /** The part the clip plays now (lib/clip-reselect reselectWindow). */
  window: ReselectWindow;
  /** How far the window can go, as in points (source ms), the clips moving with it counted. */
  bounds: { minMs: number; maxMs: number };
  /** The clip's file in the project's listing, to play; null when the listing does not have it (nothing plays). */
  file: WorkspaceResource | null;
  sources: MediaSources;
  /** A video's pictures along its whole file (lib/thumb-strips), once loaded. */
  strip?: ThumbStrip | undefined;
  /** A sound's waveform (its clip's, the stream it plays). */
  waveUrl?: string | undefined;
  /** Writes the part from `inMs` (source ms): null, or why not. */
  onApply: (inMs: number) => Promise<string | null>;
  onClose: () => void;
}) {
  const t = useT();
  const [unit] = useTimeUnit();
  const fps = useTimecodeFps();
  const frameMs = 1000 / fps;
  const sound = block.kind !== 'video';
  const [inMs, setInMs] = React.useState(w.inMs);
  const inRef = React.useRef(inMs);
  inRef.current = inMs;
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [playing, setPlaying] = React.useState(false);
  /* the playhead while the part plays (source ms); null while it does not */
  const [headMs, setHeadMs] = React.useState<number | null>(null);
  const media = React.useRef<HTMLMediaElement | null>(null);
  const label = (ms: number) => (unit === 'timecode' ? formatTimecode(ms) : `${(Math.round(ms / 100) / 10).toFixed(1)}s`);

  /* ── the strip: as wide as the dialog, times the zoom; scrolled when zoomed ── */
  const scroller = React.useRef<HTMLDivElement | null>(null);
  const [viewW, setViewW] = React.useState(0);
  const [scrollX, setScrollX] = React.useState(0);
  const [zoom, setZoom] = React.useState(1);
  React.useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return undefined;
    const measure = () => setViewW(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const zoomMost = Math.max(1, Math.min(ZOOM_MOST, w.totalMs / Math.max(1, w.spanMs) / 3));
  const innerW = Math.max(1, viewW * zoom);
  const pxOf = (ms: number) => (ms / w.totalMs) * innerW;
  /* zoomed, the window comes to the middle of the view */
  const zoomTo = (next: number) => {
    const z = Math.max(1, Math.min(zoomMost, next));
    setZoom(z);
    requestAnimationFrame(() => {
      const el = scroller.current;
      if (el) el.scrollLeft = ((inRef.current + w.spanMs / 2) / w.totalMs) * viewW * z - el.clientWidth / 2;
    });
  };

  /* ── the picture (or sound): the part's first moment shown; Space plays the part once, at the clip's speed ── */
  const firstMs = (at: number) => (w.reverse ? Math.max(at, at + w.spanMs - frameMs) : at);
  const show = React.useCallback((at: number) => {
    const el = media.current;
    if (!el || !Number.isFinite(at)) return;
    try { el.currentTime = at / 1000; } catch { /* not loaded yet: shown once it is (onLoadedMetadata) */ }
  }, []);
  const stop = React.useCallback(() => {
    media.current?.pause();
    setPlaying(false);
    setHeadMs(null);
  }, []);
  const play = () => {
    const el = media.current;
    if (!el) return;
    if (playing) { stop(); show(firstMs(inRef.current)); return; }
    el.playbackRate = Math.max(RATE_MIN, Math.min(RATE_MAX, w.speed));
    show(inRef.current);
    void el.play().then(() => setPlaying(true), () => setPlaying(false));
  };
  /* while it plays: the playhead along, and a stop at the part's end (back on its first moment) */
  React.useEffect(() => {
    if (!playing) return undefined;
    let raf = 0;
    const tick = () => {
      const el = media.current;
      if (!el) return;
      const at = el.currentTime * 1000;
      if (at >= inRef.current + w.spanMs - 1 || el.ended) { stop(); show(firstMs(inRef.current)); return; }
      setHeadMs(at);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, stop, show, w.spanMs]);
  React.useEffect(() => () => { media.current?.pause(); }, []);

  /* the window moved: its part's first moment shown (a frame at a time while dragging) */
  const shownFor = React.useRef<number | null>(null);
  const moveTo = (raw: number) => {
    const next = placeWindow(w, bounds, raw, frameMs);
    setInMs(next);
    setProblem(null);
    if (playing) stop();
    if (shownFor.current == null) {
      requestAnimationFrame(() => { const at = shownFor.current; shownFor.current = null; if (at != null) show(firstMs(at)); });
    }
    shownFor.current = next;
  };

  /* ── dragging: the window by its body; a press elsewhere on the strip brings the window there first ── */
  const drag = React.useRef<{ x: number; from: number } | null>(null);
  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || busy) return;
    e.preventDefault();
    const box = e.currentTarget.getBoundingClientRect();
    const at = ((e.clientX - box.left) / box.width) * w.totalMs;
    let from = inRef.current;
    if (at < from || at > from + w.spanMs) {
      from = placeWindow(w, bounds, at - w.spanMs / 2, frameMs);
      moveTo(from);
    }
    drag.current = { x: e.clientX, from };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    moveTo(d.from + ((e.clientX - d.x) / innerW) * w.totalMs);
  };
  const onUp = () => { drag.current = null; };

  const apply = async () => {
    if (busy) return;
    if (Math.abs(inRef.current - w.inMs) < 0.5) { onClose(); return; }
    stop();
    setBusy(true);
    setProblem(null);
    try {
      const why = await onApply(inRef.current);
      if (why) setProblem(why); else onClose();
    } finally { setBusy(false); }
  };

  /*
   * The dialog's keys come first, and none reaches the editor behind it while it is up (Space would play the film,
   * Delete take the clip away, ⌘Z undo there). A button or the zoom slider in focus keeps its own Enter, Space and
   * arrows.
   */
  const keys = React.useRef({ apply, play, moveTo, onClose, busy });
  keys.current = { apply, play, moveTo, onClose, busy };
  const stripRef = React.useRef<HTMLDivElement | null>(null);
  React.useEffect(() => { stripRef.current?.focus({ preventScroll: true }); }, []);
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = keys.current;
      e.stopImmediatePropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        if (!k.busy && Math.abs(inRef.current - w.inMs) < 0.5) k.onClose();
        return;
      }
      if ((e.target as Element | null)?.closest?.('[data-reselect] :is(button, input)')) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const step = e.shiftKey ? 1000 * w.speed : frameMs * w.speed;
      let handled = true;
      if (e.key === 'Enter') void k.apply();
      else if (e.key === ' ') k.play();
      else if (e.key === 'ArrowLeft') k.moveTo(inRef.current - step);
      else if (e.key === 'ArrowRight') k.moveTo(inRef.current + step);
      else if (e.key === 'Home') k.moveTo(bounds.minMs);
      else if (e.key === 'End') k.moveTo(bounds.maxMs);
      else handled = false;
      if (handled) e.preventDefault();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [w.speed, w.inMs, frameMs, bounds.minMs, bounds.maxMs]);

  /* ── what the strip draws: the pictures in view (a long file zoomed in is thousands), or the waveform ── */
  const cells = React.useMemo(() => {
    if (sound || !strip?.times.length || !(innerW > 1)) return [];
    const first = Math.max(0, Math.floor(scrollX / CELL_W) - 1);
    const last = Math.min(Math.ceil(innerW / CELL_W), Math.ceil((scrollX + viewW) / CELL_W) + 1);
    const out: { left: number; style: React.CSSProperties }[] = [];
    for (let i = first; i < last; i++) {
      const at = (((i + 0.5) * CELL_W) / innerW) * w.totalMs;
      const cell = parseStripCell(stripCell(strip, nearestShot(strip.times, at)));
      if (cell) out.push({ left: i * CELL_W, style: stripCellStyle(cell, CELL_W, STRIP_H) });
    }
    return out;
  }, [sound, strip, innerW, scrollX, viewW, w.totalMs]);

  const left = pxOf(inMs);
  const width = Math.max(6, pxOf(w.spanMs));

  return createPortal(
    <div className="fixed inset-0 z-[10100] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]" data-reselect-backdrop="">
      <div role="dialog" aria-modal="true" aria-label={t('plugin.cut.reselect.title')} data-reselect="" className="w-full max-w-[720px]">
        <Card title={t('plugin.cut.reselect.title')} body={t('plugin.cut.reselect.about').replace('{clip}', block.title).replace('{length}', label(w.spanMs / w.speed))} onClose={busy ? undefined : onClose}>
          <div className="relative mt-3 aspect-video max-h-[46vh] w-full overflow-hidden rounded-lg"
            style={{ background: sound ? 'color-mix(in srgb, var(--clip-audio, #1c5757) 45%, #000)' : '#000' }}>
            {file ? (
              sound ? (
                <SoundView file={file} sources={sources} waveUrl={waveUrl} inMs={inMs} spanMs={w.spanMs} reverse={w.reverse} media={media}
                  onReady={() => show(firstMs(inRef.current))} />
              ) : (
                <PictureView file={file} sources={sources} media={media} onReady={() => show(firstMs(inRef.current))} />
              )
            ) : (
              <p className="absolute inset-0 grid place-items-center text-[12.5px] text-white/70">{t('plugin.cut.media.cannotPreview')}</p>
            )}
            <div className="absolute inset-x-0 bottom-0 flex items-center gap-2.5 bg-gradient-to-t from-black/60 to-transparent px-3 pb-2 pt-6 font-mono text-[11px] tabular-nums text-white">
              <button type="button" data-reselect-play="" aria-label={t(playing ? 'plugin.cut.reselect.pause' : 'plugin.cut.reselect.play')} disabled={!file}
                onClick={play}
                className="grid h-7 w-7 place-items-center rounded-full bg-white/90 text-black transition hover:bg-white disabled:opacity-40">
                {playing ? <Pause size={12} fill="currentColor" /> : <Play size={12} fill="currentColor" className="translate-x-px" />}
              </button>
              <span>{label(headMs ?? firstMs(inMs))}</span>
              <span className="text-white/60">/ {label(w.totalMs)}</span>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
            <span data-reselect-range="">
              {t('plugin.cut.reselect.picked')} <span className="text-[var(--text)]">{label(inMs)} – {label(inMs + w.spanMs)}</span>
            </span>
            <span>{t('plugin.cut.reselect.whole').replace('{length}', label(w.totalMs))}</span>
          </div>

          <div className="mt-1.5 flex items-center gap-2.5">
            <div
              ref={scroller}
              className="min-w-0 flex-1 overflow-x-auto overflow-y-hidden rounded-md [scrollbar-width:thin]"
              onScroll={(e) => setScrollX(e.currentTarget.scrollLeft)}
            >
              <div
                ref={stripRef}
                data-reselect-strip=""
                role="slider"
                tabIndex={0}
                aria-label={t('plugin.cut.reselect.strip')}
                aria-valuemin={Math.round(bounds.minMs)}
                aria-valuemax={Math.round(bounds.maxMs)}
                aria-valuenow={Math.round(inMs)}
                aria-valuetext={`${label(inMs)} – ${label(inMs + w.spanMs)}`}
                className="relative touch-none select-none overflow-hidden rounded-md outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent)]"
                style={{ width: innerW, height: STRIP_H, background: sound ? 'var(--clip-audio, #1c5757)' : 'var(--clip-video, #354f6a)' }}
                onPointerDown={onDown}
                onPointerMove={onMove}
                onPointerUp={onUp}
                onPointerCancel={onUp}
              >
                {cells.map((c) => (
                  <span key={c.left} aria-hidden className="absolute top-0 border-r border-black/30" style={{ left: c.left, width: CELL_W, height: STRIP_H, ...c.style }} />
                ))}
                {sound && waveUrl ? (
                  <BlockWaveform url={waveUrl} width={innerW} height={STRIP_H} color="var(--tl-wave)" inMs={0} durMs={w.totalMs}
                    visiblePx={{ from: Math.max(0, scrollX - viewW), to: scrollX + 2 * viewW }} />
                ) : null}
                <span aria-hidden className="pointer-events-none absolute inset-y-0 left-0 bg-black/60" style={{ width: left }} />
                <span aria-hidden className="pointer-events-none absolute inset-y-0 right-0 bg-black/60" style={{ left: left + width }} />
                <span
                  aria-hidden
                  data-reselect-window=""
                  title={t('plugin.cut.reselect.hint')}
                  className="absolute inset-y-0 cursor-grab rounded-md active:cursor-grabbing"
                  style={{ left, width, boxShadow: 'inset 0 0 0 2.5px #fff, 0 0 0 1px rgba(0,0,0,0.5)' }}
                >
                  <span className="absolute left-[5px] top-1/2 h-[18px] w-[3px] -translate-y-1/2 rounded-full bg-white" />
                  <span className="absolute right-[5px] top-1/2 h-[18px] w-[3px] -translate-y-1/2 rounded-full bg-white" />
                </span>
                {headMs != null ? (
                  <span aria-hidden className="pointer-events-none absolute -inset-y-px w-[2px] bg-[var(--accent)]" style={{ left: pxOf(headMs) }} />
                ) : null}
              </div>
            </div>
            {zoomMost > 1.5 ? (
              <div className="flex shrink-0 items-center gap-1 text-[var(--text-faint)]">
                <button type="button" aria-label={t('plugin.cut.reselect.zoomOut')} onClick={() => zoomTo(zoom / 2)} className="grid h-6 w-6 place-items-center rounded hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"><ZoomOut size={13} /></button>
                <input
                  type="range"
                  data-reselect-zoom=""
                  aria-label={t('plugin.cut.reselect.zoom')}
                  min={0}
                  max={1000}
                  value={Math.round((Math.log(zoom) / Math.log(zoomMost)) * 1000)}
                  onChange={(e) => zoomTo(zoomMost ** (Number(e.currentTarget.value) / 1000))}
                  className="w-[76px] accent-[var(--text-muted)]"
                />
                <button type="button" aria-label={t('plugin.cut.reselect.zoomIn')} onClick={() => zoomTo(zoom * 2)} className="grid h-6 w-6 place-items-center rounded hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"><ZoomIn size={13} /></button>
              </div>
            ) : null}
          </div>

          {problem ? <p role="alert" className="mt-2 break-words text-[11.5px] text-[var(--err)]">{problem}</p> : null}
          <CardActions>
            <span className="mr-auto text-[11px] text-[var(--text-faint)]">{t('plugin.cut.reselect.keys')}</span>
            <CardButton weight="quiet" disabled={busy} onClick={onClose}>{t('plugin.cut.confirm.cancel')}</CardButton>
            <CardButton weight="primary" data-reselect-ok="" disabled={busy} onClick={() => void apply()}>
              {busy ? <Loader2 size={13} className="animate-spin" /> : null}{t('plugin.cut.reselect.ok')}
            </CardButton>
          </CardActions>
        </Card>
      </div>
    </div>,
    document.body,
  );
}

/** The clip's video, large: the part's first frame, played from the dialog; a copy it can play is made when needed. */
function PictureView({ file, sources, media, onReady }: {
  file: WorkspaceResource;
  sources: MediaSources;
  media: React.MutableRefObject<HTMLMediaElement | null>;
  onReady: () => void;
}) {
  const t = useT();
  const video = useVideoPlayback(file, sources);
  if (video.failed) return <p className="absolute inset-0 grid place-items-center text-[12.5px] text-white/70">{t('plugin.cut.media.cannotPreview')}</p>;
  if (video.preparing) return <p role="status" className="absolute inset-0 grid place-items-center text-[12.5px] text-white/70">{video.message(t)}</p>;
  return (
    <video
      key={video.src}
      ref={(el) => { media.current = el; }}
      src={video.src}
      playsInline
      preload="auto"
      className="absolute inset-0 h-full w-full object-contain"
      onLoadedMetadata={onReady}
      onError={video.onError}
    />
  );
}

/** A sound clip's part, large: its waveform (the part the window holds), heard from the dialog. */
function SoundView({ file, sources, waveUrl, inMs, spanMs, reverse, media, onReady }: {
  file: WorkspaceResource;
  sources: MediaSources;
  waveUrl?: string | undefined;
  inMs: number;
  spanMs: number;
  reverse: boolean;
  media: React.MutableRefObject<HTMLMediaElement | null>;
  onReady: () => void;
}) {
  const box = React.useRef<HTMLDivElement | null>(null);
  const [size, setSize] = React.useState({ w: 0, h: 0 });
  React.useLayoutEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={box} className="absolute inset-x-[4%] inset-y-[16%]" style={{ background: 'transparent' }}>
      {waveUrl && size.w > 0 ? (
        <BlockWaveform url={waveUrl} width={size.w} height={size.h} color="var(--tl-wave)" inMs={inMs} durMs={spanMs} reverse={reverse} />
      ) : null}
      <audio ref={(el) => { media.current = el; }} src={sources.file(file)} preload="auto" onLoadedMetadata={onReady} />
    </div>
  );
}
