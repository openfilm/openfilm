/**
 * At the foot of Chat's home: the person's latest projects, the one opened last first, each with its cover and when that
 * was; a press goes back to it, and 全部 is the way to every one of them. Someone who has none yet has nothing there.
 */
import * as React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { openProject } from '@/lib/navigate';
import { useOtherProjects } from '@/lib/other-projects';
import { posterUrl } from '@/lib/projects-page';
import { ProjectPoster } from '../ProjectPoster';
import { ago } from '../library/CommunitySocial';
import styles from './Home.module.css';

const MOST = 16;

export function HomeShelf({ covers, onAll }: {
  /** how many are seen at once */
  covers: number;
  onAll: () => void;
}) {
  const t = useT();
  const language = useLanguage();
  const projects = useOtherProjects(null), some = projects?.slice(0, MOST) ?? [];

  /* ── the arrows, where there is more to one side ── */
  const strip = React.useRef<HTMLDivElement>(null);
  const [more, setMore] = React.useState({ before: false, after: false });
  const look = React.useCallback(() => {
    const el = strip.current;
    if (el) setMore({ before: el.scrollLeft > 4, after: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 });
  }, []);
  React.useEffect(() => {
    look();
    const el = strip.current;
    if (!el) return undefined;
    const seen = new ResizeObserver(look);
    seen.observe(el);
    return () => seen.disconnect();
  }, [look, some.length, covers]);
  const go = (by: 1 | -1) => { const el = strip.current; el?.scrollBy({ left: by * el.clientWidth, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); };

  if (!some.length) return null;
  return (
    <section className={styles.shelf} aria-label={t('homePage.row_projects')} data-home-shelf="">
      <header>
        <h2>{t('homePage.row_projects')}</h2>
        <div>
          {more.before || more.after ? (
            <>
              <button type="button" aria-label={t('chatHome.earlier')} disabled={!more.before} onClick={() => go(-1)}><ChevronLeft size={18} strokeWidth={1.8} aria-hidden /></button>
              <button type="button" aria-label={t('chatHome.later')} disabled={!more.after} onClick={() => go(1)}><ChevronRight size={18} strokeWidth={1.8} aria-hidden /></button>
            </>
          ) : null}
          <button type="button" className={styles.whole} title={t('projects.listTitle')} onClick={onAll} data-home-projects="">{t('homePage.all')}<ChevronRight size={15} strokeWidth={1.9} aria-hidden /></button>
        </div>
      </header>
      <div ref={strip} className={styles.strip} style={{ '--of': covers } as React.CSSProperties} onScroll={look}>
        {some.map((project) => (
          <div key={project.id} className={styles.cover}>
            <button type="button" title={project.name} onClick={() => openProject(project.id)} data-latest={project.id}>
              <i><ProjectPoster project={{ id: project.id, poster: posterUrl(project) }} plain /></i>
              <b>{project.name}</b>{project.openedAt ? <small>{ago(new Date(project.openedAt).toISOString(), language)}</small> : null}
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}
