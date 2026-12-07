/**
 * The Community's Films, as YouTube's home lays out its videos (River, 2026-12-06: "对标youtube", the page filled, not
 * a column with wide margins), under a billboard of its picks (library/FilmBillboard, River 2026-12-06: "用C"): those
 * a maintainer put first on the Community's first page, then the most liked, of the sort chosen; none while searching.
 * Its sorts as chips (only those some film is of, the most films first) in a bar that stays at the top, where they come from,
 * their order, the films' search and the way to publish one's own at its right (a button, not a place among the films:
 * River, 2026-12-05; the search in the page, not the window's bar: River, 2026-12-07: no search or Publish in the window's top
 * bar, they belong to each page); then the films in a grid across the whole page, 1 to 5 across, the page at most 2260 wide
 * (FilmCard). What is typed narrows them by name, words and sort. The last chip, while there are any, is the makers' collections, in the
 * same grid (library/FilmCollections), as a YouTube channel's playlists.
 */
import * as React from 'react';
import { ArrowUpDown, Languages, ListFilter } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { byOpenFilm } from '@/lib/library';
import { askPublishKind } from '@/lib/community-share';
import { useSocial } from '@/lib/community-social';
import type { Example } from '@/lib/project-sources';
import { filmEntry, filmSort, spokenName, useFilmKind, useFilms, type FilmExample } from '@/lib/film-pages';
import { kindRank } from '@/lib/film-kinds';
import { filmsLeft, moreFilms, useNearEnd } from '@/lib/community-feed';
import { SidePageMenuButton } from '../SidePage';
import { StoreBar } from './StoreBar';
import { FilmCard } from './FilmCard';
import { CollectionGrid } from './FilmCollections';
import { useCollections } from '@/lib/film-collections';
import { homeFirst, type Featured } from '@/lib/community-featured';
import { seenFeatured, sourcesApi } from '@/lib/project-sources';
import { FilmBillboard } from './FilmBillboard';
import { useRemix } from './ExamplePage';
import styles from './FilmsPage.module.css';

type Source = 'all' | 'official' | 'creators';
type Order = 'popular' | 'newest' | 'length' | 'title';
const ALL = '*';
/* the chip of the makers' collections (no film's sort is named so) */
const COLLECTIONS = '#collections';

/* the most the billboard shows */
const PICKS = 5;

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
  const [choice, setChoice] = React.useState(chosen);
  const choose = (patch: Partial<typeof chosen>) => setChoice((now) => { chosen = { ...now, ...patch }; return chosen; });
  const { remix, dialog } = useRemix();
  /* what is typed in the films' own search (else what the Community's search asked) */
  const [find, setFind] = React.useState('');
  /* the films a maintainer put first on the Community's first page (lib/community-featured), as read last */
  const [featured, setFeatured] = React.useState<Featured | null>(() => seenFeatured());
  React.useEffect(() => { let live = true; void sourcesApi.featured().then((f) => { if (live) setFeatured(f); }); return () => { live = false; }; }, []);

  const all = films ?? [];
  const likes = (f: FilmExample) => { const e = filmEntry(f); return e ? social.counts[e]?.likes ?? 0 : 0; };
  /* only the kinds some film is of (River, 2026-12-06: only the kinds that have films), the most films first,
     then in the order kinds are offered (lib/film-kinds) */
  const counts = new Map<string, number>();
  for (const f of all) { const k = filmSort(f.category); if (k) counts.set(k, (counts.get(k) ?? 0) + 1); }
  const sorts = [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)! || kindRank(a) - kindRank(b) || (kindOf(a) ?? a).localeCompare(kindOf(b) ?? b, language));
  const collections = useCollections();
  const sort = choice.sort === COLLECTIONS && collections.length ? COLLECTIONS : choice.sort !== ALL && sorts.includes(choice.sort) ? choice.sort : ALL;
  /* what is spoken in them: each language some film is in, and none (no words) */
  const spokens = [...new Set(all.map((f) => f.spoken).filter((s): s is string => Boolean(s)))].sort((a, b) => (a === 'none' ? 1 : b === 'none' ? -1 : a.localeCompare(b)));
  const spoken = choice.spoken !== ALL && spokens.includes(choice.spoken) ? choice.spoken : ALL;
  const spokenWords = (s: string) => (s === ALL ? t('film.languageAll') : s === 'none' ? t('film.noDialogue') : spokenName(s, language) ?? s);
  const q = (find.trim() || query.trim()).toLowerCase();
  const list = all
    .filter((f) => sort === ALL || filmSort(f.category) === sort)
    .filter((f) => choice.source === 'all' || byOpenFilm(f.owner) === (choice.source === 'official'))
    .filter((f) => spoken === ALL || (f.spoken ?? '') === spoken)
    .filter((f) => !q || [f.title, f.description, kindOf(f.category) ?? '', f.owner ?? ''].some((w) => w.toLowerCase().includes(q)))
    .sort((a, b) => (choice.order === 'title' ? a.title.localeCompare(b.title, language)
      : choice.order === 'newest' ? (Date.parse(b.at ?? '') || 0) - (Date.parse(a.at ?? '') || 0) || a.title.localeCompare(b.title, language)
      : choice.order === 'length' ? (b.duration ?? 0) - (a.duration ?? 0)
        : likes(b) - likes(a) || a.title.localeCompare(b.title, language)));
  /* the billboard's: of the sort chosen, with a picture, the maintainer's first (on All), then the most liked */
  const picks = q || sort === COLLECTIONS ? [] : homeFirst(
    all.filter((f) => (f.picture ?? f.poster) && (sort === ALL || filmSort(f.category) === sort)).sort((a, b) => likes(b) - likes(a) || a.title.localeCompare(b.title, language)),
    (f) => filmEntry(f) ?? f.id, sort === ALL ? featured?.homeItems?.films : undefined,
  ).slice(0, PICKS);
  /* the collections, as the same menus and search narrow and order them */
  const shelf = collections
    .filter((c) => choice.source === 'all' || byOpenFilm(c.owner) === (choice.source === 'official'))
    .filter((c) => !q || [c.title, c.description, c.owner].some((w) => w.toLowerCase().includes(q)))
    .sort((a, b) => (choice.order === 'title' ? a.title.localeCompare(b.title, language)
      : choice.order === 'newest' ? (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0) : 0));
  const sourceWords: Record<Source, string> = { all: t('film.sourceAll'), official: t('communityHome.official'), creators: t('film.sourceCreators') };
  const orderWords: Record<Order, string> = { popular: t('communityHome.sort_popular'), newest: t('communityHome.sort_latest'), length: t('film.orderLength'), title: t('film.orderTitle') };
  /* the project chosen first, the one open now among them, then its own publish page (River, 2026-12-06: Publish should ask
     for the project first, not jump here) */
  const publish = () => askPublishKind('film', projectId ?? undefined);
  /* more than the Community's index carries: the next films read as the list's end comes near (lib/community-feed) */
  const left = films !== null && filmsLeft();
  const nearEnd = useNearEnd(() => { void moreFilms(); }, left, all.length);

  return (
    <div className={styles.page} data-community-scroll="" data-community-films="">
      <div className={styles.column}>
        <h1 className={styles.hidden}>{t('communityHome.films')}</h1>
        {picks.length ? <FilmBillboard films={picks} onRemix={remix} /> : null}
        <StoreBar label={t('communityHome.films')} chosen={sort} onChip={(key) => choose({ sort: key })}
          chips={[ALL, ...sorts, ...(collections.length ? [COLLECTIONS] : [])].map((key) => ({ key, data: { 'data-film-sort': key },
            label: key === ALL ? t('communityHome.profileAll') : key === COLLECTIONS ? t('collection.many') : kindOf(key) ?? key }))}
          search={{ value: find, onChange: setFind, placeholder: t('stores.searchFilms') }}
          menus={<>
            <SidePageMenuButton icon={<ListFilter size={15} aria-hidden />} label={sourceWords[choice.source]}
              items={(['all', 'official', 'creators'] as const).map((s) => ({ id: s, label: sourceWords[s], checked: choice.source === s, onSelect: () => choose({ source: s }) }))} />
            <SidePageMenuButton icon={<ArrowUpDown size={15} aria-hidden />} label={orderWords[choice.order]}
              items={(['popular', 'newest', 'length', 'title'] as const).map((o) => ({ id: o, label: orderWords[o], checked: choice.order === o, onSelect: () => choose({ order: o }) }))} />
            {spokens.length > 1 ? (
              <SidePageMenuButton icon={<Languages size={15} aria-hidden />} label={spokenWords(spoken)}
                items={[ALL, ...spokens].map((s) => ({ id: s, label: spokenWords(s), checked: spoken === s, onSelect: () => choose({ spoken: s }) }))} />
            ) : null}
          </>}
          publish={{ label: t('publishGuide.publish_film'), run: publish, data: { 'data-film-publish': '' } }} />

        {sort === COLLECTIONS ? (
          shelf.length ? <div className={styles.collections}><CollectionGrid collections={shelf} /></div>
            : <div className={styles.empty}><p>{t('library.noMatches')}</p></div>
        ) : films === null ? (
          <div className={styles.grid} aria-busy="true">{Array.from({ length: 6 }, (_, i) => <div key={i} className={styles.skeleton} />)}</div>
        ) : !list.length ? (
          <div className={styles.empty}>
            <p>{all.length ? (q ? t('library.noMatches') : t('film.noneHere')) : t('communityHome.filmsNone')}</p>
          </div>
        ) : (
          <>
            <div className={styles.grid}>
              {list.map((f) => <FilmCard key={f.id} film={f} />)}
            </div>
            {left ? <div ref={nearEnd} className={styles.more} aria-busy="true" data-films-more="" /> : null}
          </>
        )}
      </div>
      {dialog}
    </div>
  );
}
