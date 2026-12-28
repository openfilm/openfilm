/**
 * The Community's Films, laid out as a video site's home (River, 2026-12-06: the page filled, not
 * a column with wide margins), under a billboard (library/FilmBillboard, River 2026-12-06: "用C") of the week's most
 * liked, of the sort chosen (lib/film-hot); none while searching. What a maintainer put first is the home's own: opened from
 * there, the page shows what the home does not, the latest first (River, 2026-12-27: the same order inside as outside is
 * no reason to go in).
 * What they are made for as chips, the groups of lib/film-kinds some film is of, after the styles' (how they look), in a bar
 * that stays at the top, the kinds of the group chosen under it (FilmKinds; River, 2026-12-27: two levels); at its right the
 * latest or the most liked, in words; the filter (where they come from, what is spoken, the models they were made with, by
 * length or by name), the films' search and the way to publish one's own (a button, not a place among the films:
 * River, 2026-12-05; the search in the page, not the window's bar: River, 2026-12-07: no search or Publish in the window's top
 * bar, they belong to each page); then the films in a grid across the whole page, 1 to 5 across, the page at most 2260 wide
 * (FilmCard). What is typed narrows them by name, words and sort. The last chip, while there are any, is the makers' collections, in the
 * same grid (library/FilmCollections).
 */
import * as React from 'react';
import { ListFilter } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { byOpenFilm } from '@/lib/library';
import { askPublishKind } from '@/lib/community-share';
import { usePluginsWindow } from '@/lib/plugins-window';
import { useSocial } from '@/lib/community-social';
import type { Example } from '@/lib/project-sources';
import { filmEntry, spokenName, useKindName, useFilms, type FilmExample } from '@/lib/film-pages';
import { filmKinds, filmStyles, groupsAmong, isPicked, pickKey, pickOf } from '@/lib/film-kinds';
import { hasModel, modelsAmong, onFilmsAsk, takeFilmsAsk } from '@/lib/film-models';
import { filmTags, hasTag, tagParts, tagsIn } from '@/lib/film-tags';
import { filmsLeft, moreFilms, useNearEnd } from '@/lib/community-feed';
import { SettingsSegmented } from '../settings/ui';
import { SidePageMenuButton } from '../SidePage';
import { StoreBar } from './StoreBar';
import { workScore } from '@/lib/community-search';
import { StoreSearch } from './StoreSearch';
import { FilmCard } from './FilmCard';
import { FilmKinds } from './FilmKinds';
import { CollectionGrid } from './FilmCollections';
import { useCollections } from '@/lib/film-collections';
import { hottest } from '@/lib/film-hot';
import { FilmBillboard } from './FilmBillboard';
import { useRemix } from './ExamplePage';
import styles from './FilmsPage.module.css';

type Source = 'all' | 'official' | 'creators';
type Order = 'newest' | 'popular' | 'length' | 'title';
const ALL = '*';
/* the chip of the makers' collections (no group of films is named so) */
const COLLECTIONS = '#collections';

/* the most the billboard shows */
const PICKS = 5;

/* what the person chose last, for the next visit in this window; `sort` a pick of the films' kinds in a word (lib/film-kinds) */
let chosen: { sort: string; source: Source; order: Order; spoken: string; model: string } = { sort: ALL, source: 'all', order: 'newest', spoken: ALL, model: ALL };

export function FilmsPage({ examples, query = '', projectId }: {
  /** the films, when the caller has read them (else read here) */
  examples?: readonly Example[] | null; query?: string; projectId: string | null;
}) {
  const t = useT();
  const language = useLanguage();
  const social = useSocial();
  const { fromHome } = usePluginsWindow();
  const kindName = useKindName();
  const films = useFilms(examples);
  /* asked for from a film's page before this opened: the films made with a model, of every sort, those of a kind, or with a tag */
  const [begun] = React.useState(takeFilmsAsk);
  const [choice, setChoice] = React.useState(() => {
    if (begun) chosen = { ...chosen, sort: begun.sort ?? ALL, model: begun.model ?? ALL };
    if (fromHome) return { ...chosen, sort: fromHome.category || ALL, source: 'all' as const, model: ALL, spoken: ALL };
    return chosen;
  });
  const choose = (patch: Partial<typeof chosen>) => setChoice((now) => { chosen = { ...now, ...patch }; return chosen; });
  React.useEffect(() => onFilmsAsk((ask) => { choose({ sort: ask.sort ?? ALL, model: ask.model ?? ALL }); setFind(ask.find ?? ''); }), []);
  const { remix, dialog } = useRemix();
  /* what was asked for in the films' own search, with Enter or 查看全部结果 (else what the Community's search asked) */
  const [find, setFind] = React.useState(begun?.find ?? fromHome?.query ?? '');

  const all = films ?? [];
  const likes = (f: FilmExample) => { const e = filmEntry(f); return e ? social.counts[e]?.likes ?? 0 : 0; };
  /* only the groups some film is of (River, 2026-12-06: only the kinds that have films) */
  const groups = groupsAmong(all);
  const collections = useCollections();
  const asked = pickOf(choice.sort);
  const pick = groups.includes(asked.group) ? asked : pickOf('');
  const sort = choice.sort === COLLECTIONS && collections.length ? COLLECTIONS : pickKey(pick) || ALL;
  /* what is spoken in them: each language some film is in, and none (no words) */
  const spokens = [...new Set(all.map((f) => f.spoken).filter((s): s is string => Boolean(s)))].sort((a, b) => (a === 'none' ? 1 : b === 'none' ? -1 : a.localeCompare(b)));
  const spoken = choice.spoken !== ALL && spokens.includes(choice.spoken) ? choice.spoken : ALL;
  const spokenWords = (s: string) => (s === ALL ? t('film.languageAll') : s === 'none' ? t('film.noDialogue') : spokenName(s, language) ?? s);
  /* the models they were made with, the most films first (River, 2026-12-10: "films can be filtered by model") */
  const madeWith = modelsAmong(all);
  const model = choice.model !== ALL ? madeWith.find((m) => m.toLowerCase() === choice.model.toLowerCase()) ?? ALL : ALL;
  const q = (find.trim() || query.trim()).toLowerCase();
  /* a tag some film has, looked for by itself: the films with that very tag */
  const byTag = tagParts(q).length === 1 ? tagsIn(q)[0] : undefined;
  const tag = byTag && all.some((f) => hasTag(filmTags(f), byTag)) ? byTag : null;
  const list = all
    .filter((f) => isPicked(f, pick))
    .filter((f) => choice.source === 'all' || byOpenFilm(f.owner) === (choice.source === 'official'))
    .filter((f) => spoken === ALL || (f.spoken ?? '') === spoken)
    .filter((f) => model === ALL || hasModel(f.models ?? [], model))
    .filter((f) => (tag ? hasTag(filmTags(f), tag) : !q || workScore(q, f) >= 0 || [...[...filmKinds(f), ...filmStyles(f)].map(kindName), f.owner ?? ''].some((w) => w.toLowerCase().includes(q))))
    /* liked as often, the newer first: most films are liked a few times or not at all */
    .sort((a, b) => (choice.order === 'title' ? 0 : choice.order === 'length' ? (b.duration ?? 0) - (a.duration ?? 0)
      : (choice.order === 'popular' ? likes(b) - likes(a) : 0) || (Date.parse(b.at ?? '') || 0) - (Date.parse(a.at ?? '') || 0))
      || a.title.localeCompare(b.title, language));
  /* the billboard's: of the sort chosen, with a picture, the week's most liked; none while the films of a model are shown.
     Kept as first picked while the sort is: likes come in all the time, and none may take the place of the one playing */
  const picked = React.useRef<{ sort: string; week: boolean; ids: string[] } | null>(null);
  if (picked.current?.sort !== sort) picked.current = null;
  const hot = picked.current ?? hottest(all.filter((f) => (f.picture ?? f.poster) && isPicked(f, pick)), likes, PICKS);
  if (hot.ids.length && Object.keys(social.counts).length) picked.current = { sort, ...hot };
  const picks = q || sort === COLLECTIONS || model !== ALL ? [] : hot.ids.map((id) => all.find((f) => f.id === id)).filter((f): f is FilmExample => Boolean(f));
  /* the collections, as the same menus and search narrow and order them */
  const shelf = collections
    .filter((c) => choice.source === 'all' || byOpenFilm(c.owner) === (choice.source === 'official'))
    .filter((c) => !q || [c.title, c.description, c.owner].some((w) => w.toLowerCase().includes(q)))
    .sort((a, b) => (choice.order === 'title' ? a.title.localeCompare(b.title, language)
      : choice.order === 'newest' ? (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0) : 0));
  const sourceWords: Record<Source, string> = { all: t('film.sourceAll'), official: t('communityHome.official'), creators: t('film.sourceCreators') };
  /* how many of the filter's choices are made now (its mark lit while any is) */
  const others = (['length', 'title'] as const).find((o) => o === choice.order);
  const filtered = (others ? 1 : 0) + (choice.source === 'all' ? 0 : 1) + (spoken === ALL ? 0 : 1) + (model === ALL ? 0 : 1);
  const orderWords: Record<Order, string> = { newest: t('communityHome.sort_latest'), popular: t('communityHome.sort_popular'), length: t('film.orderLength'), title: t('film.orderTitle') };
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
        {picks.length ? <FilmBillboard key={sort} label={hot.week ? t('film.weekHot') : orderWords.popular} films={picks} onRemix={remix} /> : null}
        <StoreBar label={t('communityHome.films')} chosen={sort === COLLECTIONS ? sort : pick.group || ALL} onChip={(key) => choose({ sort: key })}
          chips={[ALL, ...groups, ...(collections.length ? [COLLECTIONS] : [])].map((key) => ({ key, data: { 'data-film-sort': key },
            label: key === ALL ? t('communityHome.profileAll') : key === COLLECTIONS ? t('collection.many') : kindName(key) }))}
          search={<StoreSearch asked={find} onAsk={setFind} placeholder={t('stores.searchFilms')} kind="films" projectId={projectId} />}
          searchLabel={t('stores.searchFilms')}
          menus={<>
            {/* the latest or the most liked, in words on the page (River, 2026-12-27); the rest under the filter's mark, its
                words its tip (River, 2026-12-08: the language is one of the filters; the filter needs only its mark) */}
            <span className={styles.order} data-film-order={choice.order}>
              <SettingsSegmented<Order> label={t('desktopNavigation.libSortLabel')} value={choice.order} onChange={(order) => choose({ order })}
                options={(['newest', 'popular'] as const).map((o) => ({ value: o, label: orderWords[o] }))} />
            </span>
            <SidePageMenuButton iconOnly icon={<ListFilter size={16} strokeWidth={1.8} aria-hidden />} label={filtered ? `${t('desktopNavigation.libFilter')} · ${filtered}` : t('desktopNavigation.libFilter')}
              data={filtered ? { 'data-active': '', 'data-film-filter': String(filtered) } : { 'data-film-filter': '0' }}
              items={[
                { id: 'source', label: t('film.filterSource'), submenu: (['all', 'official', 'creators'] as const).map((s) => ({ id: s, label: sourceWords[s], checked: choice.source === s, onSelect: () => choose({ source: s }) })) },
                ...(spokens.length > 1 ? [{ id: 'spoken', label: t('film.filterLanguage'), submenu: [ALL, ...spokens].map((s) => ({ id: s, label: spokenWords(s), checked: spoken === s, onSelect: () => choose({ spoken: s }) })) }] : []),
                ...(madeWith.length ? [{ id: 'model', label: t('film.filterModel'), submenu: [ALL, ...madeWith].map((m) => ({ id: m, label: m === ALL ? t('film.modelAll') : m, checked: model === m, onSelect: () => choose({ model: m }) })) }] : []),
                { id: 'order', label: t('desktopNavigation.libSortLabel'), submenu: (['length', 'title'] as const).map((o) => ({ id: o, label: orderWords[o], checked: choice.order === o, onSelect: () => choose({ order: choice.order === o ? 'newest' : o }) })) },
              ]} />
          </>}
          publish={{ label: t('publishGuide.publish_film'), run: publish, data: { 'data-film-publish': '' } }} />
        {sort === COLLECTIONS ? null : <FilmKinds films={all} pick={pick} onPick={(next) => choose({ sort: pickKey(next) || ALL })} className={styles.kinds} />}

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
