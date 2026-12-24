import React from 'react';
import { Loader2 } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { useMyName } from '@/lib/community-profiles';
import { useFilms } from '@/lib/film-pages';
import { usePart } from '@/studio/parts';
import { FilmPlayer } from './FilmPlayer';
import styles from './FilmPublishPage.module.css';

/** Both the page left open during the export and My works use the committed submission.
 * A listed film may already have an entirely different video with the same name. */
export function FilmReview({ film, submission, at, title, children }: {
  film: string; submission: string; at?: string | undefined; title: string; children?: React.ReactNode;
}) {
  const t = useT();
  const language = useLanguage();
  const me = useMyName();
  const preview = usePart('community.film')?.preview;
  const mine = me && film.startsWith(`films/${me}/`);
  const [result, setResult] = React.useState<{ film: string; submission: string; url: string | null }>();
  React.useEffect(() => {
    if (!mine || !preview) return;
    let live = true;
    void preview(film, submission).catch(() => null).then((url) => {
      if (live) setResult({ film, submission, url });
    });
    return () => { live = false; };
  }, [mine, preview, film, submission]);
  const url = !mine || !preview ? null : result?.film === film && result.submission === submission ? result.url : undefined;
  const films = useFilms(url === 'listed' ? undefined : null);
  const listed = url === 'listed' ? films?.find((f) => f.id === film.slice(6).replace('/', '.')) : null;
  const src = url === 'listed' ? listed?.playback?.master ?? listed?.video ?? null : url;
  const loading = url === undefined || (url === 'listed' && films === null);
  const sent = at && Number.isFinite(Date.parse(at)) ? new Date(at).toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' }) : '';
  return (
    <section className={styles.review} data-film-review={submission}>
      <div className={styles.banner}>
        <b>{t('filmPublish.review')}</b>
        <span>{sent ? <time dateTime={at}>{t('filmPublish.reviewSent').replace('{when}', sent)} · </time> : null}{t('filmPublish.reviewText')}</span>
        {children}
      </div>
      {src ? (
        <div className={styles.reviewVideo} data-review-video={listed ? 'listed' : 'local'}>
          <FilmPlayer key={src} src={src} poster={listed?.poster ?? null} duration={listed?.duration ?? null} chapters={[]} label={title} still />
          <p>{t(listed ? 'filmPublish.reviewKept' : 'filmPublish.reviewLocal')}</p>
        </div>
      ) : (
        <p role="status">{loading ? <Loader2 size={16} className={styles.spin} aria-label={t('film.preparing')} /> : t('filmPublish.reviewMissing')}</p>
      )}
    </section>
  );
}
