/**
 * The viewer showing one media file instead of the film: what an editor's source monitor does when a clip is picked
 * in the media pane. Video and sound play with their own playhead; a still is shown. The film stays
 * loaded behind it, so going back costs nothing: Esc, or picking anything on the timeline (the host clears it).
 *
 * While it is up the keys are its own, as a source monitor's: I and O mark the part of the file to use (X lets the
 * marks go), and `,` inserts it at the film's playhead, `.` overwrites there (lib/media-place); ⌘L (Ctrl+L) puts it in
 * the message being written in the app's chat, the part marked as a stretch of the file (`#t=`).
 */
import React from 'react';
import { ArrowLeftToLine, ArrowRightToLine, BetweenVerticalStart, Expand, MessageSquarePlus, Replace } from 'lucide-react';
import {
  anchorTime, cuePlain, exactRate, formatTimecode, readVtt, snapToFrame, STILL_DROP_MS, useTimecodeFps,
  voiceTranscriptText, type Anchor,
} from '@openfilm/film/page';
import { useT, useVideoPlayback } from 'openfilm/studio/react';
import type { SourceRange } from '@openfilm/film/page';
import {
  clearResourceDrag, dragPicture, keyAction, setResourceDragData, type MediaSources,
  type ProjectFile as WorkspaceResource,
} from 'openfilm/studio';
import { CLEAR, isTypingTarget, KIND_ICON, MediaPreview, PANE_BTN, PANE_ICON, Tooltip } from 'openfilm/studio/ui';
import { ViewerBar } from './ViewerBar';

/** A file's in and out marks (its own seconds), kept while Studio is open: back on a file, its marks are there. */
type Marks = { in: number | null; out: number | null };
const marksByPath = new Map<string, Marks>();

/** The marked part as the timeline takes it (ms of the file), or null for all of it. */
function rangeOf(marks: Marks, duration: number): SourceRange | null {
  if (marks.in == null && marks.out == null) return null;
  const inSec = marks.in ?? 0;
  const outSec = marks.out ?? duration;
  return outSec > inSec ? { inMs: Math.round(inSec * 1000), outMs: Math.round(outSec * 1000) } : null;
}
/** The part marked of a file in here, asked by who puts it in from beside; null: all of it. */
export const partMarked = (path: string, durationMs = 0): SourceRange | null => {
  const marks = marksByPath.get(path);
  return marks && (marks.out != null || durationMs > 0) ? rangeOf(marks, durationMs / 1000) : null;
};

/** What the source's keys and its bar's buttons do. */
type SourceAction = 'mark-in' | 'mark-out' | 'clear-range' | 'insert-source' | 'overwrite-source' | 'refer';

/**
 * The source's keys while it is up (before the editor's own: these are the source monitor's): I / O mark, X lets the
 * marks go, `,` / `.` put the part marked on the film (by default; lib/keymap), ⌘L puts it in the chat. Not while
 * typing. `act` does the same for its bar's buttons; it says whether it did anything.
 */
function useSourceKeys(path: string, time: number, duration: number, onPlace: SourcePreviewProps['onPlace'], onRefer?: SourcePreviewProps['onRefer']) {
  const [marks, setMarksState] = React.useState<Marks>(() => marksByPath.get(path) ?? { in: null, out: null });
  React.useEffect(() => { setMarksState(marksByPath.get(path) ?? { in: null, out: null }); }, [path]);
  const setMarks = React.useCallback((next: Marks) => { marksByPath.set(path, next); setMarksState(next); }, [path]);
  const now = React.useRef({ time, duration, marks });
  now.current = { time, duration, marks };
  const act = React.useCallback((action: string | null): boolean => {
    const { time: at, duration: dur, marks: m } = now.current;
    /* on the file's own frame grid, as the film's marks are on the film's */
    const sec = Math.min(dur, snapToFrame(at * 1000) / 1000);
    if (action === 'mark-in') setMarks({ in: sec, out: m.out != null && m.out > sec ? m.out : null });
    else if (action === 'mark-out') setMarks({ in: m.in != null && m.in < sec ? m.in : null, out: sec });
    else if (action === 'clear-range') setMarks({ in: null, out: null });
    else if ((action === 'insert-source' || action === 'overwrite-source') && onPlace) onPlace(action === 'insert-source' ? 'insert' : 'overwrite', rangeOf(m, dur));
    else if (action === 'refer' && onRefer) onRefer(rangeOf(m, dur));
    else return false;
    return true;
  }, [onPlace, onRefer, setMarks]);
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target) || e.defaultPrevented) return;
      if ((e.target as Element | null)?.closest?.('[role="dialog"]')) return;
      if (!act(keyAction(e))) return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [act]);
  return { marks, act };
}

/**
 * Where the source is, as a line across the viewer: the part played filled, a knob while the pointer is over it or
 * dragging. Clicking anywhere on it goes there; dragging scrubs.
 */
function Scrubber({ time, duration, onSeek, label, marks }: { time: number; duration: number; onSeek: (sec: number) => void; label: string; marks?: Marks }) {
  const [dragging, setDragging] = React.useState(false);
  const at = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width))) * duration;
  };
  const part = duration > 0 ? Math.min(1, Math.max(0, time / duration)) : 0;
  return (
    <div
      role="slider"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={duration}
      aria-valuenow={time}
      /* not focusable: the arrow keys stay the film's (its playhead is where `,` and `.` put the part marked) */
      className="group relative mx-3 flex h-3 shrink-0 cursor-pointer items-center"
      onPointerDown={(e) => { if (!(duration > 0)) return; e.currentTarget.setPointerCapture(e.pointerId); setDragging(true); onSeek(at(e)); }}
      onPointerMove={(e) => { if (dragging) onSeek(at(e)); }}
      onPointerUp={() => setDragging(false)}
      onPointerCancel={() => setDragging(false)}
    >
      <div className={`relative w-full overflow-hidden rounded-full bg-white/15 transition-[height] ${dragging ? 'h-1' : 'h-0.5 group-hover:h-1'}`}>
        <div className="absolute inset-y-0 left-0 bg-[var(--accent)]" style={{ width: `${part * 100}%` }} />
      </div>
      {/* the part marked with I and O: a band over the line, its ends standing up from it */}
      {marks && duration > 0 && (marks.in != null || marks.out != null) ? (() => {
        const from = Math.max(0, Math.min(1, (marks.in ?? 0) / duration));
        const to = Math.max(0, Math.min(1, (marks.out ?? duration) / duration));
        return (
          <span aria-hidden data-source-marks={`${marks.in ?? ''}-${marks.out ?? ''}`} className="pointer-events-none absolute inset-y-0" style={{ left: `${from * 100}%`, width: `${Math.max(0, to - from) * 100}%` }}>
            <span className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-[var(--accent)] opacity-70" />
            {marks.in != null ? <span className="absolute -top-0.5 bottom-[-2px] left-0 w-[2px] rounded-full bg-[var(--accent)]" /> : null}
            {marks.out != null ? <span className="absolute -top-0.5 bottom-[-2px] right-0 w-[2px] rounded-full bg-[var(--accent)]" /> : null}
          </span>
        );
      })() : null}
      <span
        className={`pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 rounded-full bg-[var(--accent)] shadow transition-opacity ${dragging ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}
        style={{ left: `${part * 100}%` }}
      />
    </div>
  );
}

/** The source's own transport: its scrub line, then the bar the film's viewer has (time, play, and its name). */
function SourceBar({ time, duration, playing, onToggle, onSeek, disabled, marks, onAct, canPlace = false, canRefer = false, onFullscreen }: {
  time: number; duration: number; playing: boolean; onToggle: () => void; onSeek: (sec: number) => void; disabled?: boolean;
  marks?: Marks;
  /** its buttons (a source monitor's): mark in and out, then insert or overwrite at the film's playhead, or into the chat */
  onAct?: (action: SourceAction) => boolean;
  canPlace?: boolean;
  /** the app has a chat: the part marked can go into the message being written */
  canRefer?: boolean;
  onFullscreen: () => void;
}) {
  const t = useT();
  const marked = marks && (marks.in != null || marks.out != null)
    ? `${formatTimecode((marks.in ?? 0) * 1000)} – ${formatTimecode((marks.out ?? duration) * 1000)}`
    : null;
  /* the keys did it all, and people did not find them (2026-12-02: how to put a marked part of a file on the timeline):
     the same, pressed, with their keys in their tips */
  const button = (action: SourceAction, label: string, icon: React.ReactNode) => (
    <Tooltip key={action} label={label} action={action}>
      <button type="button" aria-label={label} data-source-action={action} disabled={disabled}
        onMouseDown={(e) => e.preventDefault()} onClick={() => onAct?.(action)} className={PANE_BTN}>{icon}</button>
    </Tooltip>
  );
  const actions = onAct && !disabled ? (
    <span className="flex shrink-0 items-center gap-0.5" role="group" aria-label={t('plugin.cut.media.sourceMarksHint')}>
      {button('mark-in', t('plugin.cut.media.markIn'), <ArrowRightToLine size={PANE_ICON} />)}
      {button('mark-out', t('plugin.cut.media.markOut'), <ArrowLeftToLine size={PANE_ICON} />)}
      {canPlace ? <>
        {button('insert-source', t('plugin.cut.media.insertSource'), <BetweenVerticalStart size={PANE_ICON} />)}
        {button('overwrite-source', t('plugin.cut.media.overwriteSource'), <Replace size={PANE_ICON} />)}
      </> : null}
      {/* the part marked into the chat (people, 2026-12-11: a part could go on the timeline but not into the chat) */}
      {canRefer ? button('refer', t('plugin.cut.media.referSource'), <MessageSquarePlus size={PANE_ICON} />) : null}
    </span>
  ) : null;
  return (
    <div className="shrink-0 pt-1">
      <Scrubber time={time} duration={disabled ? 0 : duration} onSeek={onSeek} label={t('plugin.cut.media.scrub')} marks={marks} />
      <ViewerBar
        timeMs={time * 1000}
        totalMs={disabled ? 0 : duration * 1000}
        playing={playing}
        onPlayPause={onToggle}
        onFullscreen={onFullscreen}
        /* the part marked with I and O, while there is one, and the buttons that mark it and put it on the film */
        extra={marked || actions ? <span className="flex min-w-0 items-center gap-2">
          {actions}
          {marked ? <span data-source-range="" className="min-w-0 truncate text-[11px] tabular-nums text-[var(--accent)]">{marked}</span> : null}
        </span> : undefined}
      />
    </div>
  );
}

/** The preview full screen, or back (the same button). */
function toggleFullscreen(el: HTMLElement | null) {
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  else void el?.requestFullscreen?.().catch(() => {});
}

export interface SourcePreviewProps {
  file: WorkspaceResource;
  sources: MediaSources;
  onClose: () => void;
  /** The resource center owns a modal preview; its transport keys remain local to that preview. */
  withinDialog?: boolean;
  /** A preview from Saved keeps its import identity when dragged onto the film. */
  saved?: boolean;
  /** Put the file on the film at its playhead: the part marked (null: all of it), inserted or over what is there. */
  onPlace?: (mode: 'insert' | 'overwrite', range: SourceRange | null) => void;
  /** Put the file in the message being written in the app's chat: the part marked (null: all of it). None: no chat. */
  onRefer?: (range: SourceRange | null) => void;
}

/** A WebVTT's lines as they read (a transcript, a subtitle file): each one's time, and what it says. */
function VttLines({ url, path }: { url: string; path: string }) {
  const t = useT();
  const [lines, setLines] = React.useState<{ start: number; text: string }[] | null>(null);
  React.useEffect(() => {
    let current = true;
    setLines(null);
    fetch(url).then((r) => (r.ok ? r.text() : '')).then(
      (text) => { if (current) setLines(readVtt(voiceTranscriptText(path, text)).cues.map((c) => ({ start: c.start, text: cuePlain(c.text) }))); },
      () => { if (current) setLines([]); },
    );
    return () => { current = false; };
  }, [url, path]);
  if (!lines) return null;
  if (!lines.length) return <p className="text-[11.5px] text-[var(--text-faint)]">{t('plugin.cut.media.transcriptEmpty')}</p>;
  return (
    <ol className="flex flex-col gap-1.5">
      {lines.map((line, i) => (
        <li key={i} className="flex gap-2 text-[12px] leading-[17px]">
          <span className="shrink-0 tabular-nums text-[var(--text-faint)]">{clockOf(line.start)}</span>
          <span className="min-w-0 break-words text-[var(--text)]">{line.text}</span>
        </li>
      ))}
    </ol>
  );
}

/** Seconds as a line's time: 0:04, 1:12. */
const clockOf = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

/** A picture or a video laid out at its own shape (`fitted`), as large as the room around it allows (its cq units). */
const FIT = 'block shrink-0 object-contain';
const fitted = (shape: number | null): React.CSSProperties => (shape
  ? { ...CLEAR, aspectRatio: String(shape), width: `min(100cqw, calc(100cqh * ${shape}))`, height: 'auto' }
  : { width: '100%', height: '100%' });

export function SourcePreview(props: SourcePreviewProps) {
  /* a web page is previewed on its own: its own timeline from 0, driven here through Studio's bridge. Each file is a
     preview of its own (keyed by its path): another one picked starts at 0, paused, with nothing of the last one's
     clock (a frame of its playback could land after a reset and carry its time over) */
  return props.file.kind === 'mg'
    ? <PagePreview key={props.file.path} {...props} />
    : <MediaPreviewPane key={props.file.path} {...props} />;
}

function MediaPreviewPane({ file, sources, onClose, onPlace, onRefer, withinDialog, saved }: SourcePreviewProps) {
  const t = useT();
  const rootRef = React.useRef<HTMLDivElement>(null);
  const mediaRef = React.useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const [playing, setPlaying] = React.useState(false);
  const [time, setTime] = React.useState(0);
  const [duration, setDuration] = React.useState((file.durationMs ?? 0) / 1000);
  const [failedFile, setFailed] = React.useState(false);
  const video = useVideoPlayback(file, sources);
  const failed = file.kind === 'video' ? video.failed : failedFile;
  const timed = file.kind === 'video' || file.kind === 'audio';
  const src = sources.file(file);

  React.useEffect(() => { setPlaying(false); setTime(0); setFailed(false); setDuration((file.durationMs ?? 0) / 1000); }, [file.path, file.durationMs]);
  /* a still has no part to mark: `,` and `.` put it whole, ⌘L names it whole */
  const { marks, act } = useSourceKeys(file.path, timed ? time : 0, timed ? duration : 0, onPlace, onRefer);

  const toggle = React.useCallback(() => {
    const media = mediaRef.current;
    if (!media) return;
    if (media.paused) { if (media.ended || media.currentTime >= media.duration - 0.05) media.currentTime = 0; void media.play().catch(() => {}); }
    else media.pause();
  }, []);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;
      if (e.defaultPrevented || (!withinDialog && (e.target as Element | null)?.closest?.('[role="dialog"]'))) return;
      if (keyAction(e) === 'preview-fullscreen') { e.preventDefault(); e.stopPropagation(); if (!e.repeat) toggleFullscreen(rootRef.current); return; }
      if (e.key === 'Escape') { e.preventDefault(); if (document.fullscreenElement) void document.exitFullscreen(); else onClose(); }
      /* space plays the source while it is up, not the film behind it */
      if (keyAction(e) === 'play-pause' && timed) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) toggle(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose, timed, toggle, withinDialog]);

  /* the playhead follows the media every frame while it plays (timeupdate is 4 Hz) */
  React.useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const step = () => { const m = mediaRef.current; if (m) setTime(m.currentTime); raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  /* the picture's shape once known: it is then laid out at it (fitted), its clear ground on it alone */
  const [shape, setShape] = React.useState<number | null>(null);
  React.useEffect(() => setShape(null), [file.path]);
  const shapeOf = (w: number, h: number) => { if (w > 0 && h > 0) setShape(w / h); };
  const mediaEvents = {
    onPlay: () => setPlaying(true),
    onPause: () => setPlaying(false),
    onEnded: () => setPlaying(false),
    onLoadedMetadata: (e: React.SyntheticEvent<HTMLMediaElement>) => { if (Number.isFinite(e.currentTarget.duration)) setDuration(e.currentTarget.duration); },
    onTimeUpdate: (e: React.SyntheticEvent<HTMLMediaElement>) => setTime(e.currentTarget.currentTime),
    onError: () => setFailed(true),
  };

  return (
    <div ref={rootRef} className="absolute inset-0 z-20 flex flex-col bg-[var(--bg-panel)]">
      <div className="relative flex min-h-0 flex-1 items-center justify-center px-3 py-2.5 [container-type:size]" onClick={timed ? toggle : undefined}
        draggable={Boolean(onPlace) && !failed} data-source-drag="" data-drag-home=""
        onDragStart={(e) => {
          mediaRef.current?.pause();
          const range = timed ? rangeOf(marks, duration) : null;
          setResourceDragData(e.dataTransfer, { ...file, ...(saved ? { saved: file.path } : {}), ...(duration > 0 ? { durationMs: duration * 1000 } : {}), ...(range ? { range } : {}) });
          e.dataTransfer.effectAllowed = 'copy';
          dragPicture(e);
        }}
        onDragEnd={clearResourceDrag}>
        {failed ? (
          <p className="text-[12.5px] text-[var(--text-muted)]">{t('plugin.cut.media.cannotPreview')}</p>
        ) : file.kind === 'video' && video.preparing ? (
          <p role="status" className="text-[12.5px] text-[var(--text-muted)]">{video.message(t)}</p>
        ) : file.kind === 'video' ? (
          <video
            key={file.path}
            data-asset-preview-control=""
            ref={mediaRef}
            src={video.src}
            /* a poster that fails to load covers the first frame in black: only when there is one */
            poster={sources.poster?.(file)}
            playsInline
            /* picked to be seen: it plays from the start at once (the click that picked it lets the sound play) */
            autoPlay
            preload="auto"
            className={FIT}
            style={fitted(shape)}
            {...mediaEvents}
            onError={video.onError}
            onLoadedMetadata={(e) => { shapeOf(e.currentTarget.videoWidth, e.currentTarget.videoHeight); mediaEvents.onLoadedMetadata?.(e); }}
          />
        ) : file.kind === 'image' ? (
          <img data-asset-preview-control="" draggable={false} src={sources.still?.(file) ?? src} alt={file.name} className={FIT} style={fitted(shape)} onError={() => setFailed(true)}
            onLoad={(e) => shapeOf(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)} />
        ) : file.kind === 'audio' ? (
          <div data-asset-preview-control="" className="relative h-[42%] w-full max-w-[920px] overflow-hidden rounded-md">
            <MediaPreview file={file} sources={sources} />
            {duration > 0 ? <span className="pointer-events-none absolute inset-y-0 w-px bg-white/90" style={{ left: `${(time / duration) * 100}%` }} /> : null}
            <audio key={file.path} ref={mediaRef} src={src} preload="auto" autoPlay {...mediaEvents} />
          </div>
        ) : /\.vtt$/i.test(file.name) ? (
          /* a subtitle or transcript file: its lines, as they read */
          <div data-asset-preview-control="" className="h-full w-full max-w-[640px] overflow-y-auto py-2">
            <p className="mb-3 truncate text-[13px] font-medium text-[var(--text)]">{file.name}</p>
            <VttLines url={src} path={file.path} />
          </div>
        ) : (
          /* a file Studio does not play: what it is, by its icon and name */
          <div className="flex min-w-0 flex-col items-center gap-2 text-center">
            {React.createElement(KIND_ICON[file.kind], { size: 40, strokeWidth: 1.4, className: 'text-[var(--text-muted)]' })}
            <span className="max-w-full truncate text-[13px] font-medium text-[var(--text)]">{file.name}</span>
            <p className="text-[12.5px] text-[var(--text-muted)]">{t('plugin.cut.media.cannotPreview')}</p>
          </div>
        )}
      </div>
      {timed ? (
        <SourceBar
          time={time}
          duration={duration}
          playing={playing}
          onToggle={toggle}
          onSeek={(v) => { const m = mediaRef.current; if (m) m.currentTime = v; setTime(v); }}
          marks={marks}
          onAct={act}
          canPlace={Boolean(onPlace)}
          canRefer={Boolean(onRefer)}
          onFullscreen={() => toggleFullscreen(rootRef.current)}
        />
      ) : (
        <div className="flex h-8 shrink-0 items-center gap-2 px-3 text-[12px] text-[var(--text-muted)]">
          <span className="min-w-0 flex-1 truncate">{file.w && file.h ? `${file.w} × ${file.h}` : ''}</span>
          {onRefer && !failed ? (
            <Tooltip label={t('plugin.cut.media.referSource')} action="refer">
              <button type="button" aria-label={t('plugin.cut.media.referSource')} data-source-action="refer" onMouseDown={(e) => e.preventDefault()} onClick={() => act('refer')} className={PANE_BTN}>
                <MessageSquarePlus size={PANE_ICON} />
              </button>
            </Tooltip>
          ) : null}
          <Tooltip label={t('plugin.cut.viewer.fullscreen')} action="preview-fullscreen">
            <button type="button" aria-label={t('plugin.cut.viewer.fullscreen')} onMouseDown={(e) => e.preventDefault()} onClick={() => toggleFullscreen(rootRef.current)} className={PANE_BTN}>
              <Expand size={PANE_ICON} />
            </button>
          </Tooltip>
        </div>
      )}
    </div>
  );
}

/** Clock readings asked of a page as it comes up: the one answered soonest says best where its clock is. */
const CLOCK_PINGS = 5;

/**
 * One web page on its own, the way the preview plays the film: on the film's origin (a page is its author's code; on
 * the editor's origin it could reach the editor), with Studio's bridge in it, driven by messages. Still, it is told the
 * moment to draw (seek t → frame(t)); playing, the line it plays on, and it draws its own frames from it, on the
 * project's frame grid (plugins/film/server/bridge.js `play`): no message a frame, so a busy editor does not hold the picture.
 * A page clip of Saved plays as the film had it: laid out at its clip's size, with the changes made in it.
 */
function PagePreview({ file, sources, onClose, onPlace, onRefer, withinDialog, saved }: SourcePreviewProps) {
  const t = useT();
  const rootRef = React.useRef<HTMLDivElement>(null);
  const frameRef = React.useRef<HTMLIFrameElement>(null);
  const boxRef = React.useRef<HTMLDivElement>(null);
  const seq = React.useRef(0);
  const surface = sources.pageSurface?.(file) ?? null;
  /* what a page without a size of its own is laid out at: its clip's size, else 1920 × 1080 as a page on its own */
  const laid = file.bundle?.size ?? { w: 1920, h: 1080 };
  const overrides = file.bundle?.overrides ?? null;
  const origin = React.useMemo(() => {
    try { return surface ? new URL(surface, window.location.href).origin : null; } catch { return null; }
  }, [surface]);
  const [size, setSize] = React.useState<{ w: number; h: number; duration: number } | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [playing, setPlaying] = React.useState(false);
  const [time, setTime] = React.useState(0);
  const [scale, setScale] = React.useState(1);
  /* playing draws each frame of the project's rate, as the film would draw the page, none between */
  const fps = exactRate(useTimecodeFps());
  const fpsRef = React.useRef(fps);
  fpsRef.current = fps;

  const post = React.useCallback((message: object) => {
    if (!origin) return;
    frameRef.current?.contentWindow?.postMessage({ source: 'openfilm-studio', ...message }, origin);
  }, [origin]);
  /* the picture at t: at the very end of a page with a duration its last frame (it draws below its duration) */
  const end = size?.duration ? size.duration - 1e-3 : Infinity;
  const draw = React.useCallback((at: number) => {
    post({ type: 'seek', seq: ++seq.current, t: Math.max(0, Math.min(at, end)) });
  }, [post, end]);
  /*
   * Playing: the line the page plays on (null while still), on this page's clock. The page's clock starts elsewhere
   * (another document, another process), so it is told the line by how far its clock is from this one, read with a
   * few pings and taken from the one answered soonest (the time a message takes is the error, a fraction of a
   * millisecond).
   */
  const line = React.useRef<Anchor | null>(null);
  const clock = React.useRef<{ offset: number; rtt: number } | null>(null);
  const tellPlay = React.useCallback(() => {
    const a = line.current;
    if (!a) return;
    post({ type: 'play', t: a.t, at: a.at + (clock.current?.offset ?? 0), rate: a.rate, fps: fpsRef.current });
  }, [post]);

  React.useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as {
        source?: unknown; type?: unknown; duration?: unknown; width?: unknown; height?: unknown; origin?: unknown; ping?: unknown; now?: unknown;
      } | null;
      if (event.source !== frameRef.current?.contentWindow || event.origin !== origin || data?.source !== 'openfilm-film') return;
      if (data.type === 'error') { setFailed(true); return; }
      if (data.type === 'clock') {
        const rtt = performance.now() - Number(data.ping);
        if (!(rtt >= 0) || (clock.current && clock.current.rtt <= rtt)) return;
        clock.current = { offset: Number(data.now) - (Number(data.ping) + rtt / 2), rtt };
        /* playing on it: told the line again, on its clock as now read */
        tellPlay();
        return;
      }
      if (data.type !== 'ready') return;
      const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : fallback);
      setSize({ w: num(data.width, laid.w), h: num(data.height, laid.h), duration: num(data.duration, 0) });
      if (overrides) post({ type: 'overrides', list: overrides });
      /* where its clock is: first by where each clock started, then by pings */
      clock.current = Number(data.origin) > 0 ? { offset: performance.timeOrigin - Number(data.origin), rtt: Infinity } : null;
      for (let i = 0; i < CLOCK_PINGS; i++) setTimeout(() => post({ type: 'clock', ping: performance.now() }), 40 * i);
      draw(0);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [draw, origin, post, tellPlay, laid.w, laid.h, overrides]);

  React.useEffect(() => {
    const box = boxRef.current;
    if (!box || !size) return;
    const fit = () => setScale(Math.min(box.clientWidth / size.w, box.clientHeight / size.h));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    return () => ro.disconnect();
  }, [size]);

  /* a page without a duration has no end: it plays over the length a drop on the timeline gives it */
  const duration = size ? size.duration || STILL_DROP_MS / 1000 : 0;
  /* a page without a duration has no part to mark: it goes with the length a drop gives it */
  const timedPage = Boolean(size?.duration);
  const { marks, act } = useSourceKeys(file.path, timedPage ? time : 0, timedPage ? duration : 0, onPlace, onRefer);
  const play = React.useCallback(() => {
    if (!size) return;
    const from = time >= duration - 0.05 ? 0 : time;
    line.current = { t: from, at: performance.now(), rate: 1 };
    tellPlay();
    setPlaying(true);
  }, [time, duration, size, tellPlay]);
  /* still at `at` (a pause, the end, a scrub): the page stops playing and draws that moment */
  const still = React.useCallback((at: number) => {
    line.current = null;
    setPlaying(false);
    setTime(at);
    draw(at);
  }, [draw]);
  /* stopped on the frame being shown: the timecode, the picture and a mark all mean that frame */
  const pause = React.useCallback(() => {
    const a = line.current;
    if (a) still(Math.min(duration, snapToFrame(anchorTime(a, performance.now()) * 1000) / 1000));
  }, [duration, still]);
  /* picked to be seen: it plays from the start once the page is ready (once: a pause stays a pause) */
  const started = React.useRef(false);
  React.useEffect(() => {
    if (!size || started.current) return;
    started.current = true;
    play();
  }, [size, play]);
  const toggle = React.useCallback(() => (playing ? pause() : play()), [playing, play, pause]);

  /* the page draws itself while it plays; the timecode and the scrub line follow its line here, to its end */
  React.useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const step = () => {
      const a = line.current;
      if (!a) return;
      const at = Math.min(anchorTime(a, performance.now()), duration);
      if (at >= duration) { still(duration); return; }
      setTime(at);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, duration, still]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;
      if (e.defaultPrevented || (!withinDialog && (e.target as Element | null)?.closest?.('[role="dialog"]'))) return;
      if (keyAction(e) === 'preview-fullscreen') { e.preventDefault(); e.stopPropagation(); if (!e.repeat) toggleFullscreen(rootRef.current); return; }
      if (e.key === 'Escape') { e.preventDefault(); if (document.fullscreenElement) void document.exitFullscreen(); else onClose(); }
      if (keyAction(e) === 'play-pause') { e.preventDefault(); e.stopPropagation(); if (!e.repeat) toggle(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose, toggle, withinDialog]);

  return (
    <div ref={rootRef} className="absolute inset-0 z-20 flex flex-col bg-[var(--bg-panel)]">
      <div ref={boxRef} className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden px-3 py-2.5" onClick={toggle}
        draggable={Boolean(onPlace) && Boolean(size) && !failed} data-source-drag="" data-drag-home=""
        onDragStart={(e) => {
          pause();
          const range = timedPage ? rangeOf(marks, duration) : null;
          setResourceDragData(e.dataTransfer, { ...file, ...(saved ? { saved: file.path } : {}), durationMs: duration * 1000, ...(!timedPage ? { endless: true } : {}), ...(range ? { range } : {}) });
          e.dataTransfer.effectAllowed = 'copy';
          dragPicture(e);
        }}
        onDragEnd={clearResourceDrag}>
        {/* nothing to play it on (no surface for this page) is the same as a page that failed */}
        {failed || !surface ? <p className="text-[12.5px] text-[var(--text-muted)]">{t('plugin.cut.media.cannotPreview')}</p> : (
          /* on a checkerboard: what the page leaves clear is seen to be clear (a page made to go over others) */
          <div data-asset-preview-control="" className="relative shrink-0 overflow-hidden" style={size ? { width: size.w * scale, height: size.h * scale, ...CLEAR } : { width: 1, height: 1, opacity: 0 }}>
            <iframe
              ref={frameRef}
              key={file.path}
              src={surface}
              title={file.name}
              className="pointer-events-none absolute left-0 top-0 origin-top-left border-0"
              /* the page's own color scheme, so the browser lays no opaque ground of its own under it */
              style={{ width: size?.w ?? laid.w, height: size?.h ?? laid.h, transform: `scale(${scale})`, colorScheme: 'normal' }}
            />
          </div>
        )}
      </div>
      <SourceBar
        time={time}
        duration={duration}
        playing={playing}
        onToggle={toggle}
        onSeek={still}
        disabled={!size}
        marks={marks}
        {...(timedPage ? { onAct: act } : {})}
        canPlace={Boolean(onPlace)}
        canRefer={Boolean(onRefer)}
        onFullscreen={() => toggleFullscreen(rootRef.current)}
      />
    </div>
  );
}
