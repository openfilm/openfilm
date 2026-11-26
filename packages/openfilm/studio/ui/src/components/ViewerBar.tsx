/**
 * The transport bar under the picture: the timecode on the left, play in the center, the playback settings and full
 * screen on the right. As tall (32px) as the pane bar above the picture, so the picture sits evenly between two equal edges.
 */
import type React from 'react';
import { useT } from 'openfilm/studio/react';
import { formatTimecode, useTimecodeFps } from '@/lib/timecode';
import { LiveText, type PlaybackClock } from './LiveTime';
import { PlaybackMenu, type PlaybackSettings } from './PlaybackMenu';
import { Tooltip } from 'openfilm/studio/ui';
import { FullscreenButton, mediaButton } from './player-controls/MediaButtons';
import { Icon, PATH_PAUSE, PATH_PLAY } from './player-controls/controls-bar';

/** The speed's and full screen's icons in this bar (Screening's, in a taller bar, are larger: player-controls/MediaButtons). */
const MEDIA_ICON = 18;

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

  /* `minmax(0,1fr)` rather than `1fr`: a 1fr column will not shrink below its content, and two full timecodes are 25
     characters — a narrow pane would push the play button over the timecode. These columns shrink and clip. */
  return (
    <div className="@container grid h-10 shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 px-2">
      <div className="flex min-w-0 items-center gap-2">
        {/* Both timecodes keep the hour field. The duration clips first in narrow panes. */}
        <span data-viewer-timecode="" onContextMenu={onTimecodeContextMenu}
          className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-[11px] tabular-nums text-[var(--text)]">
          <LiveText clock={clock} timeMs={timeMs} format={(ms) => formatTimecode(ms, { fps })} />
          <span className="text-[var(--text-faint)]">{' / '}{formatTimecode(totalMs, { fps })}</span>
        </span>
        {meters}
      </div>
      <Tooltip label={playing ? t('viewer.pause') : t('viewer.play')} action="play-pause">
        <button
          type="button"
          onClick={() => { if (playable) onPlayPause(); }}
          aria-disabled={!playable}
          /* no focus on click: the next Space would land on the button and draw a focus ring; Tab focus is kept */
          onMouseDown={(e) => e.preventDefault()}
          className={mediaButton(false, MEDIA_ICON)}
          aria-label={playing ? t('viewer.pause') : t('viewer.play')}
        >
          <Icon d={playing ? PATH_PAUSE : PATH_PLAY} size={MEDIA_ICON} />
        </button>
      </Tooltip>
      <div className="flex items-center justify-end gap-1">
        {extra}
        {playback ? (
          <PlaybackMenu settings={playback} disabled={!playable} size={MEDIA_ICON} />
        ) : null}
        {onFullscreen ? (
          <FullscreenButton label={t('viewer.fullscreen')} action="preview-fullscreen" size={MEDIA_ICON} disabled={!playable} onClick={() => { if (playable) onFullscreen(); }} />
        ) : null}
      </div>
    </div>
  );
}
