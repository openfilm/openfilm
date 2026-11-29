/**
 * The Community's Films, set as its Articles are (library/ArticlesPage): its name and a line, its sorts as chips (those
 * it has), where they come from and their order at the right; the most liked first and large, its preview playing
 * (FilmFeature, only for all of them by likes), then the rest three across (FilmCard), and at the end the way to
 * publish one's own. A search narrows them by name, words and sort.
 */
import * as React from 'react';
import { ArrowUpDown, Languages, ListFilter, Plus } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { byOpenFilm } from '@/lib/library';
import { askPublishKind, askShareFilm } from '@/lib/community-share';
import { useSocial } from '@/lib/community-social';
import type { Example } from '@/lib/project-sources';
import { filmEntry, filmSort, spokenName, useFilmKind, useFilms, type FilmExample } from '@/lib/film-pages';
import { SidePageMenuButton } from '../SidePage';
import { FilmCard, FilmFeature } from './FilmCard';
import { useRemix } from './ExamplePage';
import styles from './FilmsPage.module.css';

type Source = 'all' | 'official' | 'creators';
type Order = 'popular' | 'newest' | 'length' | 'title';
const ALL = '*';

/* what the person chose last, for the next visit in this window */
let chosen: { sort: string; source: Source; order: Order; spoken: string } = { sort: ALL, source: 'all', order: 'popular', spoken: ALL };

export function FilmsPage({ examples, query = '', projectId }: {
  /** the films, when the caller has read them (else read here) */
  examples?: readonly Example[] | null; query?: string; projectId: string | null;
}) {
  const t = useT();
  const language = useLanguage();
  const social = useSocial();
  const kindOf = useFilmKind();
  const films = useFilms(examples);
  const { remix, dialog } = useRemix();
  const [choice, setChoice] = React.useState(chosen);
  const choose = (patch: Partial<typeof chosen>) => setChoice((now) => { chosen = { ...now, ...patch }; return chosen; });

  const all = films ?? [];
  const likes = (f: FilmExample) => { const e = filmEntry(f); return e ? social.counts[e]?.likes ?? 0 : 0; };
  const sorts = [...new Set(all.map((f) => filmSort(f.category)).filter(Boolean))].sort((a, b) => (kindOf(a) ?? a).localeCompare(kindOf(b) ?? b, language));
  const sort = choice.sort !== ALL && sorts.includes(choice.sort) ? choice.sort : ALL;
  /* what is spoken in them: each language some film is in, and none (no words) */
  const spokens = [...new Set(all.map((f) => f.spoken).filter((s): s is string => Boolean(s)))].sort((a, b) => (a === 'none' ? 1 : b === 'none' ? -1 : a.localeCompare(b)));
  const spoken = choice.spoken !== ALL && spokens.includes(choice.spoken) ? choice.spoken : ALL;
  const spokenWords = (s: string) => (s === ALL ? t('film.languageAll') : s === 'none' ? t('film.noDialogue') : spokenName(s, language) ?? s);
  const q = query.trim().toLowerCase();
  const list = all
    .filter((f) => sort === ALL || filmSort(f.category) === sort)
    .filter((f) => choice.source === 'all' || byOpenFilm(f.owner) === (choice.source === 'official'))
    .filter((f) => spoken === ALL || (f.spoken ?? '') === spoken)
    .filter((f) => !q || [f.title, f.description, kindOf(f.category) ?? '', f.owner ?? ''].some((w) => w.toLowerCase().includes(q)))
    .sort((a, b) => (choice.order === 'title' ? a.title.localeCompare(b.title, language)
      : choice.order === 'newest' ? (Date.parse(b.at ?? '') || 0) - (Date.parse(a.at ?? '') || 0) || a.title.localeCompare(b.title, language)
      : choice.order === 'length' ? (b.duration ?? 0) - (a.duration ?? 0)
        : likes(b) - likes(a) || a.title.localeCompare(b.title, language)));
  /* the first large: all of them, by likes, not searched, and more than one */
  const featured = sort === ALL && choice.source === 'all' && choice.order === 'popular' && !q && list.length > 1 ? list[0]! : null;
  const rest = featured ? list.slice(1) : list;
  const sourceWords: Record<Source, string> = { all: t('film.sourceAll'), official: t('communityHome.official'), creators: t('film.sourceCreators') };
  const orderWords: Record<Order, string> = { popular: t('communityHome.sort_popular'), newest: t('communityHome.sort_latest'), length: t('film.orderLength'), title: t('film.orderTitle') };
  const publish = () => { if (projectId) askShareFilm(projectId); else askPublishKind('film'); };

  return (
    <div className={styles.page} data-community-scroll="" data-community-films="">
      <div className={styles.column}>
        <header className={styles.head}>
          <h1>{t('communityHome.films')}</h1>
          <p>{t('film.pageNote')}</p>
        </header>
        <div className={styles.filters}>
          <div className={styles.chips} role="tablist" aria-label={t('communityHome.films')}>
            {[ALL, ...sorts].map((key) => (
              <button key={key} type="button" role="tab" aria-selected={sort === key} className={styles.chip} onClick={() => choose({ sort: key })} data-film-sort={key}>
                {key === ALL ? t('communityHome.profileAll') : kindOf(key)}
              </button>
            ))}
          </div>
          <div className={styles.menus}>
            <SidePageMenuButton icon={<ListFilter size={15} aria-hidden />} label={sourceWords[choice.source]}
              items={(['all', 'official', 'creators'] as const).map((s) => ({ id: s, label: sourceWords[s], checked: choice.source === s, onSelect: () => choose({ source: s }) }))} />
            <SidePageMenuButton icon={<ArrowUpDown size={15} aria-hidden />} label={orderWords[choice.order]}
              items={(['popular', 'newest', 'length', 'title'] as const).map((o) => ({ id: o, label: orderWords[o], checked: choice.order === o, onSelect: () => choose({ order: o }) }))} />
            {spokens.length > 1 ? (
              <SidePageMenuButton icon={<Languages size={15} aria-hidden />} label={spokenWords(spoken)}
                items={[ALL, ...spokens].map((s) => ({ id: s, label: spokenWords(s), checked: spoken === s, onSelect: () => choose({ spoken: s }) }))} />
            ) : null}
          </div>
        </div>

        {films === null ? (
          <div className={styles.grid} aria-busy="true">{Array.from({ length: 6 }, (_, i) => <div key={i} className={styles.skeleton} />)}</div>
        ) : !list.length ? (
          <div className={styles.empty}>
            <p>{all.length ? (q ? t('library.noMatches') : t('film.noneHere')) : t('communityHome.filmsNone')}</p>
            {!q ? <button type="button" onClick={publish}>{t('film.publishTile')}</button> : null}
          </div>
        ) : (
          <>
            {featured ? <div className={styles.feature}><FilmFeature film={featured} onRemix={() => remix(featured)} /></div> : null}
            <div className={styles.grid}>
              {rest.map((f) => <FilmCard key={f.id} film={f} />)}
              {!q ? (
                <button type="button" className={styles.publish} onClick={publish} data-film-publish="">
                  <span className={styles.publishBox}>
                    <span className={styles.publishMark}><Plus size={18} aria-hidden /></span>
                    <b>{t('film.publishTile')}</b>
                    <span>{t('film.publishTileNote')}</span>
                  </span>
                </button>
              ) : null}
            </div>
          </>
        )}
      </div>
      {dialog}
    </div>
  );
}
