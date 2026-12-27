/**
 * A file picked in the Library beside the film, looked at in the film's place (the film library's SourcePreview): played
 * once from its start as it is picked, and under it what plays the film has, for the file: the line it goes along, play,
 * the volume, the time, full screen. A press beside its picture, the ×, or Esc is the film again.
 */
import * as React from 'react';
import { X } from 'lucide-react';
import { savedSources } from 'openfilm/studio';
import { Tooltip } from 'openfilm/studio/ui';
import { FullscreenButton, Icon, PATH_PAUSE, PATH_PLAY, SourcePreview, viewedFile, VolumeControl, type FilmHandHere, type SourceShown } from '@openfilm/film/page';
import { Btn } from './Controls';
import { timeLabel } from './screening-model';

interface Sound { volume: number; muted: boolean; onVolume: (volume: number) => void; onToggleMute: () => void }

export function FileLook({ file, onClose, w, ...sound }: {
  file: NonNullable<FilmHandHere['bare']>; onClose: () => void; w: (key: string) => string;
} & Sound) {
  const shown = React.useMemo(() => viewedFile(file), [file]);
  return (
    <SourcePreview file={shown} sources={file.sources ?? savedSources} saved={file.saved} onClose={onClose} onAside={onClose} marking={false} sound={sound}
      ground="bg-[var(--bg-viewer)]" room="mx-6 mt-4 mb-3"
      bar={(source) => <Bar source={source} name={file.name} onClose={onClose} w={w} {...sound} />} />
  );
}

function Bar({ source, name, onClose, w, volume, muted, onVolume, onToggleMute }: { source: SourceShown; name: string; onClose: () => void; w: (key: string) => string } & Sound) {
  const { timed, ready, failed, time, duration, playing, toggle, seek, fullscreen } = source;
  const plays = timed && !failed, heard = source.file.kind === 'video' || source.file.kind === 'audio';
  return (
    <div className="flex w-full shrink-0 flex-col px-6 pb-2">
      {plays ? <Line time={time} duration={ready ? duration : 0} label={w('position')} onSeek={seek} /> : null}
      <div className="-mx-1.5 flex h-10 items-center gap-0.5 text-[var(--editor-control)] [--player-control:var(--editor-control)]">
        {plays ? <>
          <Tooltip label={playing ? w('pause') : w('play')} shortcut="Space">
            <Btn label={playing ? w('pause') : w('play')} onClick={toggle}><Icon d={playing ? PATH_PAUSE : PATH_PLAY} /></Btn>
          </Tooltip>
          {heard ? <VolumeControl volume={volume} muted={muted} titles={{ mute: w('mute'), unmute: w('unmute') }} onVolumeChange={onVolume} onToggleMute={onToggleMute} /> : null}
          <span className="ml-1.5 shrink-0 whitespace-nowrap text-[12.5px] tabular-nums">{timeLabel(time)} <span className="text-[var(--text-muted)]">/ {timeLabel(duration)}</span></span>
        </> : null}
        <span className="min-w-0 flex-1 truncate px-3 text-center text-[12.5px] text-[var(--text-muted)]" title={name}>{name}</span>
        {failed ? null : <FullscreenButton label={w('kFull')} shortcut="F" size={24} onClick={fullscreen} />}
        <Tooltip label={w('backToFilm')} shortcut="Esc">
          <Btn label={w('backToFilm')} onClick={onClose}><X size={18} strokeWidth={1.8} aria-hidden /></Btn>
        </Tooltip>
      </div>
    </div>
  );
}

/** Where it is, along a line: a press goes there, a drag runs it along. */
function Line({ time, duration, label, onSeek }: { time: number; duration: number; label: string; onSeek: (sec: number) => void }) {
  const [held, setHeld] = React.useState(false);
  const at = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width))) * duration;
  };
  const part = duration > 0 ? Math.max(0, Math.min(1, time / duration)) : 0;
  return (
    <div role="slider" aria-label={label} aria-valuemin={0} aria-valuemax={duration} aria-valuenow={time} data-file-line=""
      className="group relative flex h-4 shrink-0 cursor-pointer touch-none items-center"
      onPointerDown={(e) => { if (e.button !== 0 || !(duration > 0)) return; e.currentTarget.setPointerCapture(e.pointerId); setHeld(true); onSeek(at(e)); }}
      onPointerMove={(e) => { if (held) onSeek(at(e)); }} onPointerUp={() => setHeld(false)} onPointerCancel={() => setHeld(false)}>
      <div className="h-1 w-full overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--text)_16%,transparent)]">
        <div className="h-full bg-[var(--accent)]" style={{ width: `${part * 100}%` }} />
      </div>
      <span className={`pointer-events-none absolute h-3 w-3 -translate-x-1/2 rounded-full bg-[var(--accent)] ${held ? '' : 'opacity-0 group-hover:opacity-100'}`} style={{ left: `${part * 100}%` }} />
    </div>
  );
}
