/**
 * A film's cover as it is published (library/FilmPublishPage): its project's cover, as its card will show it, and a
 * picture of one's own put in its place by 上传图片 (the project's cover changed with it). The cover is set where the
 * film is made, so nothing is picked from the film here (River, 2026-12-06: no picking a frame, as people set the cover
 * in their project: it is the project's cover, and uploading one in its place is enough). Pressed, it opens large, over
 * the page (River, 2026-12-11, "the publish page's cover can be clicked to view it large").
 */
import { ImageOff, Loader2, Upload, X } from 'lucide-react';
import * as React from 'react';
import { createPortal } from 'react-dom';
import { useT } from '@/i18n';
import { posterRetryDelay, posterTry } from '@/lib/projects-page';
import styles from './FilmPublishParts.module.css';

/** A newly chosen design may still be drawing. Keep the card, player and large view on the same try. */
export function useFilmCover(url: string) {
  const [attempt, setAttempt] = React.useState<{ url: string; n: number; failed: boolean } | null>(null);
  const { n, failed } = attempt?.url === url ? attempt : { n: 0, failed: false };
  const delay = failed && url.startsWith('/api/projects/') ? posterRetryDelay(n) : null;
  React.useEffect(() => {
    if (delay == null) return;
    const timer = window.setTimeout(() => setAttempt({ url, n: n + 1, failed: false }), delay);
    return () => window.clearTimeout(timer);
  }, [url, n, delay]);
  return { poster: posterTry(url, n), failed, retrying: delay != null, onError: () => setAttempt({ url, n, failed: true }) };
}

export function FilmCoverPicker({ cover, large, busy, onPicture, hint }: {
  /** the cover as it is now */
  cover: ReturnType<typeof useFilmCover>;
  /** the same cover drawn larger, for it opened large (none: `poster`) */
  large?: string | undefined;
  /** a picture being put in */
  busy: boolean;
  onPicture: () => void;
  /** what a picture put in changes (none: the project's cover with it) */
  hint?: string | undefined;
}) {
  const t = useT();
  const { poster, failed, retrying, onError } = cover;
  const [open, setOpen] = React.useState(false);
  return (
    <div className={styles.cover}>
      <figure className={styles.coverBig} data-film-cover="">
        {!failed ? (
          <button type="button" className={styles.coverOpen} onClick={() => setOpen(true)} aria-label={t('filmPublish.coverLarge')} title={t('filmPublish.coverLarge')} data-film-cover-open="">
            <img src={poster} alt="" onError={onError} />
          </button>
        ) : retrying ? null : (
          <span className={styles.coverNone}><ImageOff size={22} aria-hidden />{t('filmPublish.coverNone')}</span>
        )}
        {busy || retrying ? <span className={styles.coverBusy}><Loader2 size={20} className={styles.spin} aria-hidden /></span> : null}
      </figure>
      <div className={styles.coverSide}>
        <button type="button" className={styles.coverUpload} onClick={onPicture} disabled={busy} data-film-cover-upload="">
          <Upload size={15} aria-hidden />{t('filmPublish.coverUpload')}
        </button>
        <small className={styles.coverHint}>{hint ?? t('filmPublish.coverUploadHint')}</small>
      </div>
      {open && !failed ? <CoverLarge poster={poster} large={large ?? poster} onClose={() => setOpen(false)} /> : null}
    </div>
  );
}

/** How many times the large cover is asked for again while it is being drawn (the server says 503, ask again soon). */
const LARGE_TRIES = 8;

/**
 * The cover large over the page, as large as the window allows: the card's picture at once, then the larger one in its
 * place when it is drawn (seconds the first time). Never shown past the larger one's own size: a cover that comes no
 * larger than the card's is shown at that. Esc, ×, or a press on the dark around it closes it.
 */
function CoverLarge({ poster, large, onClose }: { poster: string; large: string; onClose: () => void }) {
  const t = useT();
  const shut = React.useRef(onClose);
  shut.current = onClose;
  const box = React.useRef<HTMLDivElement>(null);
  const [shown, setShown] = React.useState(poster);
  /* the larger one still being drawn: the card's is shown as large meanwhile, then at no more than its own width */
  const [pending, setPending] = React.useState(large !== poster);
  /* the picture's shape (from the first one drawn), and the width of the one shown */
  const [ratio, setRatio] = React.useState<number | null>(null);
  const [own, setOwn] = React.useState<number | null>(null);
  React.useEffect(() => {
    box.current?.focus();
    /* Esc is this window's, not the page's under it */
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      shut.current();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, []);
  React.useEffect(() => {
    if (large === poster) return;
    setPending(true);
    let gone = false;
    let url: string | null = null;
    void (async () => {
      for (let n = 0; n < LARGE_TRIES && !gone; n++) {
        const res = await fetch(large).catch(() => null);
        if (gone) return;
        if (res?.ok) {
          url = URL.createObjectURL(await res.blob());
          if (gone) { URL.revokeObjectURL(url); return; }
          setShown(url);
          setPending(false);
          return;
        }
        /* still being drawn: asked again when the server says; anything else keeps the card's picture */
        if (res?.status !== 503) break;
        const wait = Math.min(5, Math.max(1, Number(res.headers.get('retry-after')) || 2));
        await new Promise((done) => setTimeout(done, wait * 1000));
      }
      if (!gone) setPending(false);
    })();
    return () => { gone = true; if (url) URL.revokeObjectURL(url); };
  }, [large, poster]);
  const loaded = (img: HTMLImageElement) => {
    if (!img.naturalWidth || !img.naturalHeight) return;
    setRatio((r) => r ?? img.naturalWidth / img.naturalHeight);
    setOwn(img.naturalWidth);
  };
  const size = { ...(ratio ? { '--ratio': String(ratio) } : {}), ...(own && !pending ? { '--most': `${own}px` } : {}) } as React.CSSProperties;
  return createPortal(
    <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={t('filmPublish.coverLarge')} className={styles.coverLarge} data-film-cover-large=""
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <button type="button" className={styles.coverLargeClose} onClick={onClose} aria-label={t('filmPublish.coverLargeClose')} title={t('filmPublish.coverLargeClose')}>
        <X size={16} aria-hidden />
      </button>
      <img src={shown} alt="" draggable={false} style={size} onLoad={(e) => loaded(e.currentTarget)} data-film-cover-large-picture={shown === poster ? 'card' : 'large'} />
    </div>,
    document.body,
  );
}
