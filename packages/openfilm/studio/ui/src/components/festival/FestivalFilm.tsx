import { festivalLabels } from './i18n/labels';
import { useLayoutEffect, useRef, useState } from 'react';
import { Play, X } from 'lucide-react';
import firstSolo from './art/stills/first-solo.mp4';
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
  const [failed, setFailed] = useState(false);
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
          <button type="button" aria-label={t.close} onClick={close}><X size={18} /></button>
        </header>
        <video src={firstSolo} playsInline controls autoPlay aria-label={title}
          onError={() => setFailed(true)} onPlaying={() => setFailed(false)} />
        {failed && <p role="alert">{t.playFailed}</p>}
        <p>{t.shortRules}</p>
      </div>
    </dialog>
  );
}
