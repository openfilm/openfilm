/**
 * One media file looked at in the place of the film: what a source monitor does when a clip is picked in the media
 * pane. Video and sound play once from their start with a playhead of their own; a still is shown. The film stays loaded
 * behind it, so going back costs nothing: Esc, or whoever shows it lets it go. What is under the picture is its host's
 * (`bar`): Cut has a source monitor's, Screening its player's own row.
 *
 * While it is up the keys are its own, as a source monitor's: I and O mark the part of the file to use (X lets the
 * marks go), and `,` inserts it at the film's playhead, `.` overwrites there (lib/media-place); ⌘L (Ctrl+L) puts it in
 * the message being written in the app's chat, the part marked as a stretch of the file (`#t=`). The arrows step the file
 * a frame (⇧ ten), as they step the film when it is shown; ↑ / ↓ still take the film's playhead from cut to cut.
 */
import React from 'react';
import { useT, useVideoPlayback } from 'openfilm/studio/react';
import { cuePlain, readVtt, voiceTranscriptText } from '../../lib/captions.mjs';
import { STILL_DROP_MS } from '../lib/asset-timeline.ts';
import type { FileInHand } from '../lib/film-trying.ts';
import type { SourceRange } from '../lib/media-place.ts';
import { exactRate, snapToFrame, stepFrames, useTimecodeFps } from '../lib/timecode.ts';
import { JUMP_FRAMES } from '../lib/transport-keys.ts';
import { anchorTime, type Anchor } from '../player/player.ts';
import {
  clearResourceDrag, dragPicture, keyAction, setResourceDragData, type MediaSources,
  type ProjectFile as WorkspaceResource,
} from 'openfilm/studio';
import { CLEAR, isTypingTarget, KIND_ICON, MediaPreview } from 'openfilm/studio/ui';

/** A file's in and out marks (its own seconds), kept while Studio is open: back on a file, its marks are there. */
export type SourceMarks = { in: number | null; out: number | null };
const marksByPath = new Map<string, SourceMarks>();

/** The marked part as the timeline takes it (ms of the file), or null for all of it. */
function rangeOf(marks: SourceMarks, duration: number): SourceRange | null {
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
export type SourceAction = 'mark-in' | 'mark-out' | 'clear-range' | 'insert-source' | 'overwrite-source' | 'refer';

/**
 * The source's keys while it is up (before the editor's own: these are the source monitor's): I / O mark, X lets the
 * marks go, `,` / `.` put the part marked on the film (by default; lib/keymap), ⌘L puts it in the chat. Not while
 * typing. `act` does the same for its bar's buttons; it says whether it did anything.
 */
function useSourceKeys(path: string, time: number, duration: number, { onPlace, onRefer, marking = true }: SourcePreviewProps) {
  const [marks, setMarksState] = React.useState<SourceMarks>(() => marksByPath.get(path) ?? { in: null, out: null });
  React.useEffect(() => { setMarksState(marksByPath.get(path) ?? { in: null, out: null }); }, [path]);
  const setMarks = React.useCallback((next: SourceMarks) => { marksByPath.set(path, next); setMarksState(next); }, [path]);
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
    if (!marking) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target) || e.defaultPrevented) return;
      if ((e.target as Element | null)?.closest?.('[role="dialog"]')) return;
      if (!act(keyAction(e))) return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [act, marking]);
  return { marks, act };
}

const STEPS: Readonly<Record<string, number>> = { 'frame-back': -1, 'frame-forward': 1, 'jump-back': -JUMP_FRAMES, 'jump-forward': JUMP_FRAMES };

/**
 * ← / → step what is shown a frame (⇧ ten), Home and End go to its ends, on the frames its timecode counts. Heard after
 * the page's own controls: a list that goes from file to file with the arrows, a slider or a menu in hand keeps them.
 * `now`: where it is (s); `go`: there, still.
 */
function useStepKeys(on: boolean, now: () => number, duration: number, go: (sec: number) => void, { withinDialog, marking = true }: SourcePreviewProps) {
  const latest = React.useRef({ now, duration, go });
  latest.current = { now, duration, go };
  React.useEffect(() => {
    if (!on || !marking) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isTypingTarget(e.target)) return;
      const el = e.target as Element | null;
      if (el?.closest?.('[role="slider"], input[type="range"], [role="menu"], [role="listbox"]') || (!withinDialog && el?.closest?.('[role="dialog"]'))) return;
      const action = keyAction(e) ?? '', frames = STEPS[action];
      if (!frames && action !== 'start' && action !== 'end') return;
      const { now: at, duration: end, go: to } = latest.current;
      if (!(end > 0)) return;
      e.preventDefault();
      to(action === 'start' ? 0 : action === 'end' ? end : Math.min(end, stepFrames(at() * 1000, frames!) / 1000));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [on, marking, withinDialog]);
}

/** A press on the viewer: the keys are its own from then on, no longer the list's the file was picked in. */
function takeKeys() {
  const at = document.activeElement;
  if (at instanceof HTMLElement && at.closest('[data-media-dropzone], [data-film-library]') && !isTypingTarget(at)) at.blur();
}

/** So far past a frame's start is a video sought to it: on the start itself some show the frame before. */
const INTO_FRAME_S = 1e-4;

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
  /** What stands under the picture. */
  bar: (source: SourceShown) => React.ReactNode;
  /** false: no part of it is marked here, and the keys that would are not its own. */
  marking?: boolean;
  /** How loud it plays here; none: as it is. */
  sound?: { volume: number; muted: boolean };
  /** Pressed beside the picture; none: that plays or stops it, as a press on it does. */
  onAside?: () => void;
  /** The ground it stands on, and the room about its picture. */
  ground?: string;
  room?: string;
}

/** The file as it is shown, for what stands under its picture. */
export interface SourceShown {
  file: WorkspaceResource;
  /** it has a length to play and go along; else it only stands there */
  timed: boolean;
  /** not there yet, or it can not be shown here */
  ready: boolean;
  failed: boolean;
  /** a part of it can be marked */
  parted: boolean;
  /** s */
  time: number;
  duration: number;
  playing: boolean;
  marks: SourceMarks;
  toggle: () => void;
  seek: (sec: number) => void;
  /** what a key of its own does; whether it did anything */
  act: (action: SourceAction) => boolean;
  fullscreen: () => void;
}

/* its ground, and the room about its picture, where its host says nothing of them */
const GROUND = 'bg-[var(--bg-panel)]';
const ROOM = 'px-3 py-2.5';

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
  if (!lines.length) return <p className="text-[11.5px] text-[var(--text-faint)]">{t('plugin.film.source.transcriptEmpty')}</p>;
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

/** Files that read as they are written; of a long one, its beginning. */
const TEXT = /\.(?:txt|md|markdown|srt|ass|csv|json|log)$/i, TEXT_MOST = 200_000;
function TextLines({ url, children }: { url: string; /** when there is nothing to read */ children: React.ReactNode }) {
  const [text, setText] = React.useState<string | null>(null);
  React.useEffect(() => {
    let current = true;
    setText(null);
    fetch(url).then((r) => (r.ok ? r.text() : '')).then((said) => { if (current) setText(said.slice(0, TEXT_MOST)); }, () => { if (current) setText(''); });
    return () => { current = false; };
  }, [url]);
  if (text === null) return null;
  return text.trim() ? <pre className="whitespace-pre-wrap break-words font-[inherit] text-[13px] leading-[21px] text-[var(--text)]">{text}</pre> : <>{children}</>;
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

function MediaPreviewPane(props: SourcePreviewProps) {
  const { file, sources, onClose, onPlace, withinDialog, saved, bar, sound, onAside, ground = GROUND, room = ROOM } = props;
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
  const { marks, act } = useSourceKeys(file.path, timed ? time : 0, timed ? duration : 0, props);

  /**
   * Where the keys have stepped to, until the file is there: held down, they come faster than it can seek, so it goes to
   * one place at a time, each the one the keys are at by then. `sought`: the one asked of it last.
   */
  const stepping = React.useRef<{ to: number; sought: number | null } | null>(null);
  const seekStep = (media: HTMLMediaElement) => {
    const step = stepping.current;
    if (!step || media.seeking) return;
    if (step.sought === step.to) { stepping.current = null; return; }
    step.sought = step.to;
    media.currentTime = step.to + INTO_FRAME_S;
  };
  const stepTo = (sec: number) => {
    const media = mediaRef.current;
    if (!media) return;
    media.pause();
    if (stepping.current) stepping.current.to = sec; else stepping.current = { to: sec, sought: null };
    setTime(sec);
    if (stepping.current.sought !== sec) seekStep(media);
  };
  useStepKeys(timed && !failed, () => stepping.current?.to ?? mediaRef.current?.currentTime ?? 0, duration, stepTo, props);

  const toggle = React.useCallback(() => {
    const media = mediaRef.current;
    if (!media) return;
    stepping.current = null;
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

  const loud = sound ? (sound.muted ? 0 : sound.volume) : null;
  const level = React.useCallback((media: HTMLMediaElement | null) => { if (media && loud !== null) media.volume = loud; }, [loud]);
  React.useEffect(() => level(mediaRef.current), [level]);

  /* the playhead follows the media every frame while it plays (timeupdate is 4 Hz) */
  React.useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const step = () => { const m = mediaRef.current; if (m) setTime(stepping.current?.to ?? m.currentTime); raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  /* the picture's shape once known: it is then laid out at it (fitted), its clear ground on it alone */
  const [shape, setShape] = React.useState<number | null>(null);
  React.useEffect(() => setShape(null), [file.path]);
  const shapeOf = (w: number, h: number) => { if (w > 0 && h > 0) setShape(w / h); };
  const mediaEvents = {
    onPlay: (e: React.SyntheticEvent<HTMLMediaElement>) => { level(e.currentTarget); setPlaying(true); },
    onPause: () => setPlaying(false),
    onEnded: () => setPlaying(false),
    onLoadedMetadata: (e: React.SyntheticEvent<HTMLMediaElement>) => { if (Number.isFinite(e.currentTarget.duration)) setDuration(e.currentTarget.duration); },
    onTimeUpdate: (e: React.SyntheticEvent<HTMLMediaElement>) => setTime(stepping.current?.to ?? e.currentTarget.currentTime),
    onSeeked: (e: React.SyntheticEvent<HTMLMediaElement>) => seekStep(e.currentTarget),
    onError: () => setFailed(true),
  };

  /* a file Studio does not play: what it is, by its icon and name */
  const unplayed = (
    <div className="flex min-w-0 flex-col items-center gap-2 text-center">
      {React.createElement(KIND_ICON[file.kind], { size: 40, strokeWidth: 1.4, className: 'text-[var(--text-muted)]' })}
      <span className="max-w-full truncate text-[13px] font-medium text-[var(--text)]">{file.name}</span>
      <p className="text-[12.5px] text-[var(--text-muted)]">{t('plugin.film.source.cannotPreview')}</p>
    </div>
  );
  return (
    <div ref={rootRef} data-source-preview={file.kind} onPointerDownCapture={takeKeys} className={`absolute inset-0 z-20 flex flex-col ${ground}`}>
      <div className={`relative flex min-h-0 flex-1 items-center justify-center ${room} [container-type:size]`}
        onClick={(e) => { if (onAside && e.target === e.currentTarget) onAside(); else if (timed) toggle(); }}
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
          <p className="text-[12.5px] text-[var(--text-muted)]">{t('plugin.film.source.cannotPreview')}</p>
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
        ) : TEXT.test(file.name) ? (
          <div data-asset-preview-control="" className="h-full w-full max-w-[640px] select-text overflow-y-auto py-2">
            <p className="mb-3 truncate text-[13px] font-medium text-[var(--text)]">{file.name}</p>
            <TextLines url={src}>{unplayed}</TextLines>
          </div>
        ) : unplayed}
      </div>
      {bar({
        file, timed, ready: !(file.kind === 'video' && video.preparing), failed, parted: timed && !failed, time, duration, playing, marks, act, toggle,
        seek: (sec) => { const media = mediaRef.current; stepping.current = null; if (media) media.currentTime = sec; setTime(sec); },
        fullscreen: () => toggleFullscreen(rootRef.current),
      })}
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
function PagePreview(props: SourcePreviewProps) {
  const { file, sources, onClose, onPlace, withinDialog, saved, bar, onAside, ground = GROUND, room = ROOM } = props;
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
  const { marks, act } = useSourceKeys(file.path, timedPage ? time : 0, timedPage ? duration : 0, props);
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
  useStepKeys(Boolean(size) && !failed, () => (line.current ? anchorTime(line.current, performance.now()) : time), duration, still, props);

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
    <div ref={rootRef} data-source-preview={file.kind} onPointerDownCapture={takeKeys} className={`absolute inset-0 z-20 flex flex-col ${ground}`}>
      <div ref={boxRef} className={`relative flex min-h-0 flex-1 items-center justify-center overflow-hidden ${room}`}
        onClick={(e) => { if (onAside && e.target === e.currentTarget) onAside(); else toggle(); }}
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
        {failed || !surface ? <p className="text-[12.5px] text-[var(--text-muted)]">{t('plugin.film.source.cannotPreview')}</p> : (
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
      {bar({
        file, timed: true, ready: Boolean(size), failed: failed || !surface, parted: timedPage, time, duration, playing, marks, act, toggle,
        seek: still, fullscreen: () => toggleFullscreen(rootRef.current),
      })}
    </div>
  );
}

/** A file in hand (`openfilm/studio` HandThing) as the viewer takes it. */
export const viewedFile = (thing: FileInHand): WorkspaceResource => thing.file ?? {
  path: thing.path, name: thing.path.split('/').pop() ?? thing.name, dir: thing.path.split('/').slice(0, -1).join('/'), size: 0, mtimeMs: 0,
  kind: thing.kind === 'page' ? 'mg' : thing.kind, ...(thing.durationMs ? { durationMs: thing.durationMs } : {}), ...(thing.w && thing.h ? { w: thing.w, h: thing.h } : {}),
};
