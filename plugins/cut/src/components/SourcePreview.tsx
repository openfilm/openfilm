/**
 * The viewer showing one media file instead of the film (the film library's SourcePreview), with what a source monitor has
 * under its picture: the line it plays along with the part marked on it, the film viewer's own bar, and the buttons that
 * mark a part and put it on the film or into the chat.
 */
import React from 'react';
import { ArrowLeftToLine, ArrowRightToLine, BetweenVerticalStart, Expand, MessageSquarePlus, Replace } from 'lucide-react';
import { formatTimecode, SourcePreview as Preview, type SourceAction, type SourceMarks, type SourcePreviewProps, type SourceShown } from '@openfilm/film/page';
import { useT } from 'openfilm/studio/react';
import { PANE_BTN, PANE_ICON, Tooltip } from 'openfilm/studio/ui';
import { ViewerBar } from './ViewerBar';

/**
 * Where the source is, as a line across the viewer: the part played filled, a knob while the pointer is over it or
 * dragging. Clicking anywhere on it goes there; dragging scrubs.
 */
function Scrubber({ time, duration, onSeek, label, marks }: { time: number; duration: number; onSeek: (sec: number) => void; label: string; marks?: SourceMarks }) {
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
      /* not focusable: the arrow keys step the file wherever the last press was (the film library's useStepKeys) */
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
  marks?: SourceMarks;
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

/** Under a still: its size, and what is done with it. */
function StillBar({ source, canRefer }: { source: SourceShown; canRefer: boolean }) {
  const t = useT();
  const { file, failed, act, fullscreen } = source;
  return (
    <div className="flex h-8 shrink-0 items-center gap-2 px-3 text-[12px] text-[var(--text-muted)]">
      <span className="min-w-0 flex-1 truncate">{file.w && file.h ? `${file.w} × ${file.h}` : ''}</span>
      {canRefer && !failed ? (
        <Tooltip label={t('plugin.cut.media.referSource')} action="refer">
          <button type="button" aria-label={t('plugin.cut.media.referSource')} data-source-action="refer" onMouseDown={(e) => e.preventDefault()} onClick={() => act('refer')} className={PANE_BTN}>
            <MessageSquarePlus size={PANE_ICON} />
          </button>
        </Tooltip>
      ) : null}
      <Tooltip label={t('plugin.cut.viewer.fullscreen')} action="preview-fullscreen">
        <button type="button" aria-label={t('plugin.cut.viewer.fullscreen')} onMouseDown={(e) => e.preventDefault()} onClick={fullscreen} className={PANE_BTN}>
          <Expand size={PANE_ICON} />
        </button>
      </Tooltip>
    </div>
  );
}

export function SourcePreview(props: Omit<SourcePreviewProps, 'bar'>) {
  const [canPlace, canRefer] = [Boolean(props.onPlace), Boolean(props.onRefer)];
  return (
    <Preview {...props} bar={(source) => (source.timed ? (
      <SourceBar time={source.time} duration={source.duration} playing={source.playing} onToggle={source.toggle} onSeek={source.seek} disabled={!source.ready} marks={source.marks}
        {...(source.parted || source.file.kind !== 'mg' ? { onAct: source.act } : {})} canPlace={canPlace} canRefer={canRefer} onFullscreen={source.fullscreen} />
    ) : <StillBar source={source} canRefer={canRefer} />)} />
  );
}
