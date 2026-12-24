/**
 * At the foot of Chat's home, one row: some of everything there is, films, skills, templates, connectors, music, making
 * one like a video first, or the person's latest projects. It is there to look at: a press shows what one is, where it is
 * used from, and the plus puts it on the home. Those that stand there already are not shown a second time, but for that
 * first one. One with a film plays under the pointer; one with no picture stands on a quiet ground with its icon.
 */
import * as React from 'react';
import { Check, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { useT } from '@/i18n';
import { FIRST, type ThingId } from '@/lib/home-page';
import { openProject } from '@/lib/navigate';
import { useOtherProjects } from '@/lib/other-projects';
import { posterUrl } from '@/lib/projects-page';
import { kept } from '@/lib/sidebar-state';
import { ProjectPoster } from '../ProjectPoster';
import { ThingCover, hasCover, usePlaying } from './ThingCover';
import { ThingIcon, kindOf, type Thing } from './things';
import styles from './Home.module.css';

const MOST = 16;
type Row = 'popular' | 'projects';
const shownRow = kept<Row>('openfilm.chat-home.row', (raw) => (raw === 'projects' ? 'projects' : 'popular'), (row) => row);

/* what stands after a dot in a name is told where there is room for it */
const shortOf = (name: string) => name.split(' · ')[0]!;

function Popular({ thing, here, onView, onKeep }: { thing: Thing; here: boolean; onView: () => void; onKeep: () => void }) {
  const t = useT();
  const { playing, on } = usePlaying();
  return (
    <div className={styles.cover} {...on}>
      <button type="button" title={[shortOf(thing.name) === thing.name ? '' : thing.name, thing.gist].filter(Boolean).join('\n')} aria-label={t('homePage.viewOne').replace('{name}', thing.name)} onClick={onView} data-popular={thing.id}>
        <i>{hasCover(thing) ? <ThingCover thing={thing} playing={playing} /> : <span className={styles.stand}><ThingIcon thing={thing} size={58} /></span>}</i>
        <b>{shortOf(thing.name)}</b><small>{kindOf(thing, t)}</small>
      </button>
      <button type="button" className={styles.keep} title={t(here ? 'homePage.on' : 'homePage.putOn')} aria-label={t('homePage.putOnOne').replace('{name}', thing.name)} disabled={here} onClick={onKeep} data-put-on={thing.id}>{here ? <Check size={14} strokeWidth={2.6} aria-hidden /> : <Plus size={15} strokeWidth={2} aria-hidden />}</button>
    </div>
  );
}

export function HomeShelf({ things, on, onView, onKeep }: {
  things: readonly Thing[];
  /** what stands on the home */
  on: ReadonlySet<ThingId>;
  onView: (thing: Thing) => void; onKeep: (thing: Thing) => void;
}) {
  const t = useT();
  const projects = useOtherProjects(null);
  const picked = React.useSyncExternalStore(shownRow.subscribe, shownRow.get);
  const has = Boolean(projects?.length), row: Row = has ? picked : 'popular';
  /* one put on the home from here stays in its place till the page is come back to */
  const [stood] = React.useState(() => on);
  const popular = things.filter((thing) => thing.id === FIRST || !stood.has(thing.id)).slice(0, MOST);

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
  }, [look, row, popular.length, projects?.length]);
  const go = (by: 1 | -1) => { const el = strip.current; el?.scrollBy({ left: by * el.clientWidth, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); };

  return (
    <section className={styles.shelf} aria-label={t(`homePage.row_${row}`)} data-home-shelf={row}>
      <header>
        {has ? (
          <div role="tablist" aria-label={t('homePage.shelf')}>
            {(['popular', 'projects'] as const).map((id) => <button key={id} type="button" role="tab" aria-selected={row === id} onClick={() => shownRow.set(id)} data-row={id}>{t(`homePage.row_${id}`)}</button>)}
          </div>
        ) : <h2>{t('homePage.row_popular')}</h2>}
        {more.before || more.after ? (
          <div>
            <button type="button" aria-label={t('chatHome.earlier')} disabled={!more.before} onClick={() => go(-1)}><ChevronLeft size={18} strokeWidth={1.8} aria-hidden /></button>
            <button type="button" aria-label={t('chatHome.later')} disabled={!more.after} onClick={() => go(1)}><ChevronRight size={18} strokeWidth={1.8} aria-hidden /></button>
          </div>
        ) : null}
      </header>
      <div ref={strip} key={row} className={styles.strip} onScroll={look}>
        {row === 'popular'
          ? popular.map((thing) => <Popular key={thing.id} thing={thing} here={on.has(thing.id)} onView={() => onView(thing)} onKeep={() => onKeep(thing)} />)
          : projects!.slice(0, MOST).map((project) => (
            <div key={project.id} className={styles.cover}>
              <button type="button" onClick={() => openProject(project.id)} data-latest={project.id}><i><ProjectPoster project={{ id: project.id, poster: posterUrl(project) }} plain /></i><b>{project.name}</b></button>
            </div>
          ))}
      </div>
    </section>
  );
}
