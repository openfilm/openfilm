/**
 * A film's cover as it is published (library/FilmPublishPage): its project's cover, as its card will show it, and two
 * ways to put another in its place (the project's cover changed with it): 从视频选一帧, a frame of the film picked in a
 * window of its own (CoverFrameDialog), as video sites have a cover picked from the upload, and 上传图片, a picture of
 * one's own. Until 2026-12-18 nothing was picked from the film here (River, 2026-12-06: people set the cover in their
 * project, and uploading one in its place was enough); then a person asked to drag along the film for a frame of it
 * (#701), and River chose to (2026-12-18: "701选b"). Pressed, the cover opens large, over the page (River, 2026-12-11,
 * "the publish page's cover can be clicked to view it large").
 */
import { Film, ImageOff, Loader2, Upload, X } from 'lucide-react';
import * as React from 'react';
import { createPortal } from 'react-dom';
import { useT } from '@/i18n';
import { timeOf } from '@/lib/film-pages';
import { posterRetryDelay, posterTry } from '@/lib/projects-page';
import { PublishDialog } from './PublishDialog';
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

/** The film's length and a moment of it drawn, for a frame of it to be picked as its cover (CoverFrameDialog). */
export interface CoverFrames {
  /** its length, in seconds */
  duration: number;
  /** the moment the window opens at, in seconds: where the film's player is */
  start?: () => number;
  /** the film drawn at `ms`, `w` pixels wide: a picture's address */
  frame: (ms: number, w: number) => string;
  /** the frame picked put in as its cover, as a picture put in is; false when it could not be (said already) */
  put: (picture: Blob) => Promise<boolean>;
  /** what putting it in changes, said beside 设为封面 */
  note: string;
}

export function FilmCoverPicker({ cover, large, busy, onPicture, frames, hint }: {
  /** the cover as it is now */
  cover: ReturnType<typeof useFilmCover>;
  /** the same cover drawn larger, for it opened large (none: `poster`) */
  large?: string | undefined;
  /** a picture being put in */
  busy: boolean;
  onPicture: () => void;
  /** a frame of the film picked as its cover (none: a picture of one's own only) */
  frames?: CoverFrames | null | undefined;
  /** what a picture put in changes (none: the project's cover with it) */
  hint?: string | undefined;
}) {
  const t = useT();
  const { poster, failed, retrying, onError } = cover;
  const [open, setOpen] = React.useState(false);
  const [picking, setPicking] = React.useState(false);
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
        <span className={styles.coverButtons}>
          {frames ? (
            <button type="button" className={styles.coverUpload} onClick={() => setPicking(true)} disabled={busy} data-film-cover-frame="">
              <Film size={15} aria-hidden />{t('filmPublish.coverFrame')}
            </button>
          ) : null}
          <button type="button" className={styles.coverUpload} onClick={onPicture} disabled={busy} data-film-cover-upload="">
            <Upload size={15} aria-hidden />{t('filmPublish.coverUpload')}
          </button>
        </span>
        <small className={styles.coverHint}>{hint ?? t('filmPublish.coverUploadHint')}</small>
      </div>
      {open && !failed ? <CoverLarge poster={poster} large={large ?? poster} onClose={() => setOpen(false)} /> : null}
      {picking && frames ? <CoverFrameDialog frames={frames} onClose={() => setPicking(false)} /> : null}
    </div>
  );
}

/** The film is stepped along a frame at a time (at 30 a second), a second with ⇧. */
const FRAME_S = 1 / 30;
/** How many of its frames go along the strip under the picture. */
const STRIP_N = 8;
/** How wide the strip's frames are drawn (on a sharp screen, twice), cut to their place on it. */
const STRIP_W = 96;
/** How wide the moment's picture is drawn: as wide as the window shows it (on a sharp screen, twice). */
const SHOWN_W = 512;
/** The longest side of a frame put in as the cover: the most the film's frames are drawn at (pageframes.mjs MAX_W). */
const COVER_SIDE = 1920;

/** A moment as it is picked: the time, and the tenth of a second it is in. */
const momentOf = (s: number) => `${timeOf(s)}.${Math.floor((s % 1) * 10 + 1e-6)}`;

/**
 * A picture asked for again and again (the film at the moment a drag has got to): drawn one at a time, the newest asked
 * for next once one is done, the last one drawn shown meanwhile. `ratio`: the shape of the one shown.
 */
function useLatestPicture(url: string) {
  const [shown, setShown] = React.useState<{ url: string; ratio: number } | null>(null);
  const [failed, setFailed] = React.useState<string | null>(null);
  const state = React.useRef({ wanted: url, loading: false, alive: true });
  state.current.wanted = url;
  React.useEffect(() => {
    const s = state.current;
    s.alive = true;
    return () => { s.alive = false; };
  }, []);
  React.useEffect(() => {
    const s = state.current;
    /* one being drawn asks for the newest itself once it is done */
    if (s.loading) return;
    const load = (asked: string) => {
      s.loading = true;
      const img = new Image();
      const done = (ok: boolean) => {
        if (!s.alive) return;
        s.loading = false;
        if (ok) {
          setShown({ url: asked, ratio: img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : 16 / 9 });
          setFailed(null);
        } else setFailed(asked);
        if (s.wanted !== asked) load(s.wanted);
      };
      img.onload = () => done(true);
      img.onerror = () => done(false);
      img.src = asked;
    };
    load(url);
  }, [url]);
  return { shown, ready: shown?.url === url, failed: failed === url, waiting: shown?.url !== url && failed !== url };
}

/**
 * A frame of the film picked as its cover, in a window of its own: the film large at a moment, and under it a strip of
 * its frames along its length, pressed or dragged along to go there (← → a frame, ⇧ a second, Home and End its ends).
 * The film is drawn as an export draws it, with or without its render, so its picture follows the strip as it is
 * drawn (the last one shown meanwhile); the strip's frames are drawn after the first moment, one by one, so the moment
 * never waits behind them. 设为封面 puts that frame in as a picture of one's own is, drawn in the film's own shape.
 */
function CoverFrameDialog({ frames, onClose }: { frames: CoverFrames; onClose: () => void }) {
  const t = useT();
  const { duration, frame } = frames;
  /* its last frame: a moment at its very end shows nothing */
  const last = Math.max(0, duration - FRAME_S);
  const onGrid = (s: number) => (Number.isFinite(s) ? Math.min(last, Math.max(0, Math.round(s / FRAME_S) * FRAME_S)) : 0);
  const [at, setAt] = React.useState(() => onGrid(frames.start?.() ?? 0));
  const ms = Math.round(at * 1000);
  const sharp = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
  const picture = useLatestPicture(frame(ms, Math.round(SHOWN_W * sharp)));
  /* the strip's frames, one by one once the first moment is drawn (or could not be) */
  const [strip, setStrip] = React.useState(0);
  React.useEffect(() => { if ((picture.shown || picture.failed) && strip === 0) setStrip(1); }, [picture.shown, picture.failed, strip]);
  const next = (i: number) => setStrip((n) => (n === i + 1 ? Math.min(STRIP_N, n + 1) : n));

  /* it has the keyboard from the start: ← → go at once */
  const track = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => { track.current?.focus({ preventScroll: true }); }, []);
  const go = (x: number) => {
    const box = track.current?.getBoundingClientRect();
    if (box?.width) setAt(onGrid(((x - box.left) / box.width) * duration));
  };
  const [dragging, setDragging] = React.useState(false);
  const press = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.focus({ preventScroll: true });
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    go(e.clientX);
  };
  const key = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 1 : FRAME_S;
    const to = e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? at - step
      : e.key === 'ArrowRight' || e.key === 'ArrowUp' ? at + step
        : e.key === 'Home' ? 0 : e.key === 'End' ? last : null;
    if (to == null) return;
    e.preventDefault();
    setAt(onGrid(to));
  };

  /* the frame put in: drawn in the film's own shape, its longest side as long as the film's frames are drawn */
  const [putting, setPutting] = React.useState(false);
  const [unmade, setUnmade] = React.useState(false);
  const alive = React.useRef(true);
  React.useEffect(() => () => { alive.current = false; }, []);
  const put = async () => {
    if (putting || !picture.ready) return;
    setPutting(true);
    setUnmade(false);
    const ratio = picture.shown?.ratio ?? 16 / 9;
    try {
      const res = await fetch(frame(ms, Math.round(ratio >= 1 ? COVER_SIDE : COVER_SIDE * ratio)));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (await frames.put(await res.blob())) { onClose(); return; }
    } catch {
      if (alive.current) setUnmade(true);
    }
    if (alive.current) setPutting(false);
  };

  return (
    <PublishDialog title={t('filmPublish.coverFrame')} note={t('filmPublish.coverFrameHow')} onClose={onClose} data={{ 'data-film-cover-frames': '' }}
      foot={(
        <>
          {unmade ? <span className={styles.frameWarn}>{t('filmPublish.coverFrameFailed')}</span> : <span className={styles.footNote}>{frames.note}</span>}
          <span className={styles.footSpace} />
          <button type="button" className={styles.primary} onClick={() => void put()} disabled={putting || !picture.ready} data-film-cover-frame-set="">
            {t('filmPublish.coverFrameSet')}
          </button>
        </>
      )}>
      <div className={styles.frameShow} data-film-cover-frame-picture={picture.ready ? ms : undefined}>
        {picture.shown ? <img src={picture.shown.url} alt="" draggable={false} /> : null}
        {picture.failed ? <span className={styles.frameNone}><ImageOff size={22} aria-hidden />{t('filmPublish.coverFrameFailed')}</span> : null}
        {picture.waiting || putting ? <span className={styles.coverBusy}><Loader2 size={20} className={styles.spin} aria-hidden /></span> : null}
      </div>
      <div ref={track} className={styles.frameTrack} role="slider" tabIndex={0} aria-label={t('filmPublish.coverFrame')}
        aria-valuemin={0} aria-valuemax={Math.round(last * 1000) / 1000} aria-valuenow={Math.round(at * 1000) / 1000} aria-valuetext={momentOf(at)}
        data-dragging={dragging || undefined} data-film-cover-frame-track=""
        onPointerDown={press}
        onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) go(e.clientX); }}
        onPointerUp={() => setDragging(false)} onPointerCancel={() => setDragging(false)}
        onKeyDown={key}>
        <span className={styles.frameStrip}>
          {Array.from({ length: STRIP_N }, (_, i) => (
            <span key={i}>
              {i < strip ? (
                <img src={frame(Math.round(onGrid(((i + 0.5) * duration) / STRIP_N) * 1000), Math.round(STRIP_W * sharp))} alt="" draggable={false}
                  onLoad={() => next(i)} onError={() => next(i)} />
              ) : null}
            </span>
          ))}
        </span>
        <span className={styles.frameHead} style={{ left: `${(at / (duration || 1)) * 100}%` }} aria-hidden />
      </div>
      <p className={styles.frameTime}>{momentOf(at)} / {timeOf(duration)}</p>
    </PublishDialog>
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
