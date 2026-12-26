/**
 * The Community's Films, laid out as a video site's home (River, 2026-12-06: the page filled, not
 * a column with wide margins), under a billboard of its picks (library/FilmBillboard, River 2026-12-06: "用C"): those
 * a maintainer put first on the Community's first page, then the most liked, of the sort chosen; none while searching.
 * Its sorts as chips (only those some film is of, the most films first) in a bar that stays at the top; at its right the
 * filter (where they come from, what is spoken, the models they were made with), the order, the films' search and the way to publish one's own (a button, not a place among the films:
 * River, 2026-12-05; the search in the page, not the window's bar: River, 2026-12-07: no search or Publish in the window's top
 * bar, they belong to each page); then the films in a grid across the whole page, 1 to 5 across, the page at most 2260 wide
 * (FilmCard). What is typed narrows them by name, words and sort. The last chip, while there are any, is the makers' collections, in the
 * same grid (library/FilmCollections).
 */
import * as React from 'react';
import { ArrowUpDown, ListFilter } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { byOpenFilm } from '@/lib/library';
import { askPublishKind } from '@/lib/community-share';
import { usePluginsWindow } from '@/lib/plugins-window';
import { useCommunityIndexEra } from '@/lib/community-live';
import { useSocial } from '@/lib/community-social';
import type { Example } from '@/lib/project-sources';
import { filmEntry, filmSort, spokenName, useFilmKind, useFilms, type FilmExample } from '@/lib/film-pages';
import { kindRank } from '@/lib/film-kinds';
import { hasModel, modelsAmong, onFilmsMadeWith, takeAskedModel } from '@/lib/film-models';
import { filmsLeft, moreFilms, useNearEnd } from '@/lib/community-feed';
import { SidePageMenuButton } from '../SidePage';
import { StoreBar } from './StoreBar';
import { workScore } from '@/lib/community-search';
import { StoreSearch } from './StoreSearch';
import { FilmCard } from './FilmCard';
import { CollectionGrid } from './FilmCollections';
import { useCollections } from '@/lib/film-collections';
import { homeFirst, type Featured } from '@/lib/community-featured';
import { seenFeatured, sourcesApi } from '@/lib/project-sources';
import { FilmBillboard } from './FilmBillboard';
import { useRemix } from './ExamplePage';
import styles from './FilmsPage.module.css';

type Source = 'all' | 'official' | 'creators';
type Order = 'featured' | 'popular' | 'newest' | 'length' | 'title';
const ALL = '*';
/* the chip of the makers' collections (no film's sort is named so) */
const COLLECTIONS = '#collections';

/* the most the billboard shows */
const PICKS = 5;

/* what the person chose last, for the next visit in this window */
let chosen: { sort: string; source: Source; order: Order; spoken: string; model: string } = { sort: ALL, source: 'all', order: 'featured', spoken: ALL, model: ALL };

export function FilmsPage({ examples, query = '', projectId }: {
  /** the films, when the caller has read them (else read here) */
  examples?: readonly Example[] | null; query?: string; projectId: string | null;
}) {
  const t = useT();
  const language = useLanguage();
  const social = useSocial();
  const { fromHome } = usePluginsWindow();
  const kindOf = useFilmKind();
  const films = useFilms(examples);
  /* a model asked for from a film's page before this opened: the films made with it, of every sort */
  const [choice, setChoice] = React.useState(() => {
    const asked = takeAskedModel();
    if (asked) chosen = { ...chosen, sort: ALL, model: asked };
    if (fromHome) return { ...chosen, sort: fromHome.category ?? ALL, source: 'all' as const, model: ALL, spoken: ALL };
    return chosen;
  });
  const choose = (patch: Partial<typeof chosen>) => setChoice((now) => { chosen = { ...now, ...patch }; return chosen; });
  React.useEffect(() => onFilmsMadeWith((model) => choose({ sort: ALL, model })), []);
  const { remix, dialog } = useRemix();
  /* what was asked for in the films' own search, with Enter or 查看全部结果 (else what the Community's search asked) */
  const [find, setFind] = React.useState(fromHome?.query ?? '');
  /* the films a maintainer put first on the Community's first page (lib/community-featured), as read last */
  const indexEra = useCommunityIndexEra();
  const [featured, setFeatured] = React.useState<Featured | null>(() => seenFeatured());
  React.useEffect(() => { let live = true; void sourcesApi.featured().then((f) => { if (live) setFeatured(f); }); return () => { live = false; }; }, [indexEra]);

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
  /* the models they were made with, the most films first (River, 2026-12-10: "films can be filtered by model") */
  const madeWith = modelsAmong(all);
  const model = choice.model !== ALL ? madeWith.find((m) => m.toLowerCase() === choice.model.toLowerCase()) ?? ALL : ALL;
  const q = (find.trim() || query.trim()).toLowerCase();
  const matches = all
    .filter((f) => sort === ALL || filmSort(f.category) === sort)
    .filter((f) => choice.source === 'all' || byOpenFilm(f.owner) === (choice.source === 'official'))
    .filter((f) => spoken === ALL || (f.spoken ?? '') === spoken)
    .filter((f) => model === ALL || hasModel(f.models ?? [], model))
    .filter((f) => !q || workScore(q, f) >= 0 || [kindOf(f.category) ?? '', f.owner ?? ''].some((w) => w.toLowerCase().includes(q)))
    .sort((a, b) => (choice.order === 'title' ? a.title.localeCompare(b.title, language)
      : choice.order === 'newest' || choice.order === 'featured' ? (Date.parse(b.at ?? '') || 0) - (Date.parse(a.at ?? '') || 0) || a.title.localeCompare(b.title, language)
      : choice.order === 'length' ? (b.duration ?? 0) - (a.duration ?? 0)
        : likes(b) - likes(a) || a.title.localeCompare(b.title, language)));
  // Keep explicit sorts and search results independent of the editorial order.
  const list = choice.order === 'featured' && !q
    ? homeFirst(matches, (f) => filmEntry(f) ?? f.id, featured?.homeItems?.films)
    : matches;
  /* the billboard's: of the sort chosen, with a picture, the maintainer's first (on All), then the most liked; none while
     the films of a model are shown */
  const picks = q || sort === COLLECTIONS || model !== ALL ? [] : homeFirst(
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
  /* how many of the filters narrow the films now (the filter's mark lit while any does) */
  const filtered = (choice.source === 'all' ? 0 : 1) + (spoken === ALL ? 0 : 1) + (model === ALL ? 0 : 1);
  const orderWords: Record<Order, string> = { featured: t('assetDrawer.place_featured'), popular: t('communityHome.sort_popular'), newest: t('communityHome.sort_latest'), length: t('film.orderLength'), title: t('film.orderTitle') };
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
        {picks.length ? <FilmBillboard key={featured?.homeItems?.films?.join()} films={picks} onRemix={remix} /> : null}
        <StoreBar label={t('communityHome.films')} chosen={sort} onChip={(key) => choose({ sort: key })}
          chips={[ALL, ...sorts, ...(collections.length ? [COLLECTIONS] : [])].map((key) => ({ key, data: { 'data-film-sort': key },
            label: key === ALL ? t('communityHome.profileAll') : key === COLLECTIONS ? t('collection.many') : kindOf(key) ?? key }))}
          search={<StoreSearch asked={find} onAsk={setFind} placeholder={t('stores.searchFilms')} kind="films" projectId={projectId} />}
          searchLabel={t('stores.searchFilms')}
          menus={<>
            {/* the filter (where they come from, what is spoken in them) and the order, marks only, their words their tips
                (River, 2026-12-08: the language is one of the filters; filter and sort need only their marks) */}
            <SidePageMenuButton iconOnly icon={<ListFilter size={16} strokeWidth={1.8} aria-hidden />} label={filtered ? `${t('desktopNavigation.libFilter')} · ${filtered}` : t('desktopNavigation.libFilter')}
              data={filtered ? { 'data-active': '', 'data-film-filter': String(filtered) } : { 'data-film-filter': '0' }}
              items={[
                { id: 'source', label: t('film.filterSource'), submenu: (['all', 'official', 'creators'] as const).map((s) => ({ id: s, label: sourceWords[s], checked: choice.source === s, onSelect: () => choose({ source: s }) })) },
                ...(spokens.length > 1 ? [{ id: 'spoken', label: t('film.filterLanguage'), submenu: [ALL, ...spokens].map((s) => ({ id: s, label: spokenWords(s), checked: spoken === s, onSelect: () => choose({ spoken: s }) })) }] : []),
                ...(madeWith.length ? [{ id: 'model', label: t('film.filterModel'), submenu: [ALL, ...madeWith].map((m) => ({ id: m, label: m === ALL ? t('film.modelAll') : m, checked: model === m, onSelect: () => choose({ model: m }) })) }] : []),
              ]} />
            <SidePageMenuButton iconOnly icon={<ArrowUpDown size={16} strokeWidth={1.8} aria-hidden />} label={`${t('desktopNavigation.libSortLabel')} · ${orderWords[choice.order]}`}
              data={{ 'data-film-order': choice.order }}
              items={(['featured', 'popular', 'newest', 'length', 'title'] as const).map((o) => ({ id: o, label: orderWords[o], checked: choice.order === o, onSelect: () => choose({ order: o }) }))} />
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
              {list.map((f) => <FilmCard key={f.id} film={f} onRemix={remix} />)}
            </div>
            {left ? <div ref={nearEnd} className={styles.more} aria-busy="true" data-films-more="" /> : null}
          </>
        )}
      </div>
      {dialog}
    </div>
  );
}
