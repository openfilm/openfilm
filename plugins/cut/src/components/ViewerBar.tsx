/**
 * The transport bar under the picture: the timecode on the left, play in the center, the playback settings
 * and full screen on the right. As tall (32px) as the pane bar above the picture, so the picture sits evenly between two equal edges.
 */
import type React from 'react';
import { Highlighter } from 'lucide-react';
import { useT } from 'openfilm/studio/react';
import { formatTimecode, FullscreenButton, Icon, mediaButton, PATH_PAUSE, PATH_PLAY, useTimecodeFps } from '@openfilm/film/page';
import { LiveText, type PlaybackClock } from './LiveTime';
import { PlaybackMenu, type PlaybackSettings } from './PlaybackMenu';
import { Tooltip } from 'openfilm/studio/ui';

/** The speed's and full screen's icons in this bar (Screening's, in a taller bar, are larger: plugins/film/src/controls/MediaButtons). */
const MEDIA_ICON = 18;

/**
 * Mark, on or off: on, a box drawn on the picture points at that part of it in the app's chat; off, it selects what it
 * goes around (FilmStageSelect `marking`).
 */
export function MarkButton({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  const t = useT();
  return (
    <Tooltip label={t(on ? 'plugin.cut.viewer.markOn' : 'plugin.cut.viewer.markOff')} action="mark-picture">
      <button type="button" data-mark-picture="" aria-label={t('plugin.cut.viewer.mark')} aria-pressed={on} onMouseDown={(e) => e.preventDefault()} onClick={onToggle}
        className={`${mediaButton(on, MEDIA_ICON)} ${on ? '!text-[var(--accent)]' : ''}`}>
        <Highlighter size={MEDIA_ICON - 2} strokeWidth={1.8} aria-hidden />
      </button>
    </Tooltip>
  );
}

/** The bar's buttons: the pane-bar size (22×22, icon 14) plus a keyboard focus ring (Tab must show where it is). */

export function ViewerBar({
  timeMs,
  clock,
  totalMs,
  playing,
  meters,
  onTimecodeContextMenu,
  onPlayPause,
  onFullscreen,
  playback,
  extra,
}: {
  timeMs: number;
  /** The time on the clock (playing, scrubbing): only the timecode follows it, the rest of the bar stays still. */
  clock?: PlaybackClock | null;
  totalMs: number;
  playing: boolean;
  meters?: React.ReactNode;
  onTimecodeContextMenu?: React.MouseEventHandler<HTMLSpanElement>;
  onPlayPause: () => void;
  /** Full screen; the button is disabled while the film has no length. */
  onFullscreen?: () => void;
  /** Loop and speed (see PlaybackMenu). Without it there is no settings button. */
  playback?: PlaybackSettings | null;
  /** Shown before the buttons on the right (the source viewer: the part marked). */
  extra?: React.ReactNode;
}) {
  const t = useT();
  /* frames are counted at the project's rate: shown anew when it changes */
  const fps = useTimecodeFps();
  const playable = totalMs > 0;

  /* Equal sides center Play while there is room. Reserve the film controls' full width even when zoom and
     loop are on: the timecode can shrink, but those buttons must never reach across Play. The source viewer's
     range label can truncate on the right as before. */
  return (
    <div className="@container grid h-10 shrink-0 grid-cols-[minmax(0,1fr)_auto_1fr] items-center gap-2 px-2">
      <div className="flex min-w-0 items-center gap-1 @xs:gap-2">
        {/* Both timecodes keep the hour field. The duration clips first in narrow panes. */}
        <span data-viewer-timecode="" onContextMenu={onTimecodeContextMenu}
          className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-[11px] tabular-nums text-[var(--text)]">
          <LiveText clock={clock} timeMs={timeMs} format={(ms) => formatTimecode(ms, { fps })} />
          <span className="text-[var(--text-faint)]">{' / '}{formatTimecode(totalMs, { fps })}</span>
        </span>
        {meters}
      </div>
      <Tooltip label={playing ? t('plugin.cut.viewer.pause') : t('plugin.cut.viewer.play')} action="play-pause">
        <button
          type="button"
          onClick={() => { if (playable) onPlayPause(); }}
          aria-disabled={!playable}
          /* no focus on click: the next Space would land on the button and draw a focus ring; Tab focus is kept */
          onMouseDown={(e) => e.preventDefault()}
          className={mediaButton(false, MEDIA_ICON)}
          aria-label={playing ? t('plugin.cut.viewer.pause') : t('plugin.cut.viewer.play')}
        >
          <Icon d={playing ? PATH_PAUSE : PATH_PLAY} size={MEDIA_ICON} />
        </button>
      </Tooltip>
      <div className={`flex items-center justify-end ${onFullscreen ? 'min-w-max gap-0 @xs:gap-1' : 'min-w-0 gap-1'}`}>
        {extra}
        {playback ? (
          <PlaybackMenu settings={playback} disabled={!playable} size={MEDIA_ICON} />
        ) : null}
        {onFullscreen ? (
          <FullscreenButton label={t('plugin.cut.viewer.fullscreen')} action="preview-fullscreen" size={MEDIA_ICON} disabled={!playable} onClick={() => { if (playable) onFullscreen(); }} />
        ) : null}
      </div>
    </div>
  );
}
