import { useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import type { FestivalEvent } from './catalog';
import { FestivalCover } from './FestivalCover';
import { festivalLabels } from './i18n/labels';
import comparison from './art/stills/first-solo-split.webm';
import css from './GuideCover.module.css';

function DoorPreview({ en }: { en: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [started, setStarted] = useState(false);
  const [failed, setFailed] = useState(false);
  const title = festivalLabels(en).shortTitle;
  function toggle() {
    const el = video.current!;
    if (el.paused) void el.play().catch(() => setPlaying(false));
    else el.pause();
  }
  const action = en ? (playing ? 'Pause ' : 'Play ') : (playing ? '暂停' : '播放');
  const label = en ? title + ' · clay render on the left, final render on the right' : `《${title}》左侧白模，右侧成片`;
  if (failed) return null;
  return (
    <button type="button" className={css.comparison} onClick={toggle} aria-label={action + label} data-season-preview="">
      <video ref={video} playsInline preload="none" src={comparison} aria-hidden
        hidden={!started} onPlaying={() => { setStarted(true); setPlaying(true); }}
        onPause={() => setPlaying(false)} onEnded={() => setStarted(false)} onError={() => setFailed(true)} />
      <span aria-hidden>{playing ? <Pause size={13} fill="currentColor" /> : <Play size={13} fill="currentColor" />}</span>
    </button>
  );
}

export function GuideCover({ event, en }: { event: FestivalEvent; en: boolean }) {
  return <>
    <FestivalCover event={event} en={en} />
    {event.id === 'whale' && <DoorPreview en={en} />}
  </>;
}
