import { festivalLabels } from './i18n/labels';
import { useLayoutEffect, useRef, useState } from 'react';
import { Columns2, Play, X } from 'lucide-react';
import firstSolo from './art/stills/first-solo.mp4';
import firstSoloSplit from './art/stills/first-solo-split.webm';
import { festivalModal } from './dialog';
import styles from './FestivalFilm.module.css';

// The festival trailer is an inspiration piece. Its delivery format differs from the contest brief.
export function FestivalFilm({ en }: { en: boolean }) {
  const t = festivalLabels(en);
  const [open, setOpen] = useState(false);
  const title = t.shortTitle;
  return <>
    <button type="button" className={styles.play} onClick={() => setOpen(true)} aria-haspopup="dialog"
      aria-label={t.watchLabel}>
      <span className={styles.chip}><Play fill="currentColor" size={14} />
      {t.watchTitle}<span>0:06</span></span>
    </button>
    {open && <Screening title={title} en={en} close={() => setOpen(false)} />}
  </>;
}

function Screening({ title, en, close }: { title: string; en: boolean; close: () => void }) {
  const t = festivalLabels(en);
  const dialog = useRef<HTMLDialogElement>(null);
  const player = useRef<HTMLVideoElement>(null);
  const [view, setView] = useState({ split: true, time: 0, playing: true });
  const [failed, setFailed] = useState(false);
  function toggleComparison() {
    const video = player.current!;
    // Keep the requested frame if another switch arrives while the source is loading.
    const loading = video.readyState === HTMLMediaElement.HAVE_NOTHING;
    setView({
      split: !view.split,
      time: loading ? view.time : video.currentTime,
      playing: loading ? view.playing : !video.paused && !video.ended,
    });
    setFailed(false);
  }
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog {...festivalModal} ref={dialog} className={styles.theater} aria-label={title}
      onClick={event => { if (event.target === event.currentTarget) close(); }}
      onCancel={close}>
      <div>
        <header>
          <span>{t.festivalShort}</span>
          <strong>{title}</strong>
          <button type="button" className={styles.compare} aria-pressed={view.split}
            title={view.split
              ? (en ? 'Switch to the final film' : '只看成片')
              : (en ? 'Compare the clay render with the final film' : '对照白模与成片')}
            onClick={toggleComparison}>
            <Columns2 size={14} aria-hidden="true" />{en ? 'Clay comparison' : '白模对照'}
          </button>
          <button type="button" className={styles.close} aria-label={t.close} onClick={close}><X size={18} /></button>
        </header>
        <video ref={player} src={view.split ? firstSoloSplit : firstSolo} playsInline controls
          autoPlay={view.playing} aria-label={title}
          onLoadedMetadata={event => { if (view.time) event.currentTarget.currentTime = view.time; }}
          onError={() => setFailed(true)} onPlaying={() => setFailed(false)} />
        {failed && <p role="alert">{t.playFailed}</p>}
        <p>{t.shortRules}</p>
      </div>
    </dialog>
  );
}
