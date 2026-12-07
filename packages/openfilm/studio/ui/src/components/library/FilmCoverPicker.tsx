/**
 * A film's cover as it is published (library/FilmPublishPage): its project's cover, as its card will show it, and a
 * picture of one's own put in its place by 上传图片 (the project's cover changed with it). The cover is set where the
 * film is made, so nothing is picked from the film here (River, 2026-12-06: no picking a frame, as people set the cover
 * in their project: it is the project's cover, and uploading one in its place is enough).
 */
import { ImageOff, Loader2, Upload } from 'lucide-react';
import * as React from 'react';
import { useT } from '@/i18n';
import styles from './FilmPublishParts.module.css';

export function FilmCoverPicker({ poster, busy, onPicture }: {
  /** the cover as it is now */
  poster: string;
  /** a picture being put in */
  busy: boolean;
  onPicture: () => void;
}) {
  const t = useT();
  /* none yet (a film not drawn yet): said so rather than a broken picture */
  const [unloaded, setUnloaded] = React.useState<string | null>(null);
  return (
    <div className={styles.cover}>
      <figure className={styles.coverBig} data-film-cover="">
        {poster !== unloaded ? <img src={poster} alt="" onError={() => setUnloaded(poster)} /> : (
          <span className={styles.coverNone}><ImageOff size={22} aria-hidden />{t('filmPublish.coverNone')}</span>
        )}
        {busy ? <span className={styles.coverBusy}><Loader2 size={20} className={styles.spin} aria-hidden /></span> : null}
      </figure>
      <div className={styles.coverSide}>
        <button type="button" className={styles.coverUpload} onClick={onPicture} disabled={busy} data-film-cover-upload="">
          <Upload size={15} aria-hidden />{t('filmPublish.coverUpload')}
        </button>
        <small className={styles.coverHint}>{t('filmPublish.coverUploadHint')}</small>
      </div>
    </div>
  );
}
