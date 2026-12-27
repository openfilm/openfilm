/** Home is a short selection. More opens the corresponding collection in the community. */
import * as React from 'react';
import { BookOpen, Clapperboard, CopyPlus, Heart, Search, Trophy, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { homeFirst, type Featured } from '@/lib/community-featured';
import { activityPicture, entered, inLanguage, openActivity, useActivities, useActivityDays, withoutPicture } from '@/lib/activities';
import { useCommunityIndexEra } from '@/lib/community-live';
import { matchesMaker } from '@/lib/community-profiles';
import { exampleEntry, setLiked, useSocial } from '@/lib/community-social';
import { articleAbout, articleEntry, articleTitle, hasCover, tutorialsApi, useArticles } from '@/lib/community-tutorials';
import { wordIn } from '@/lib/community-words';
import { canRemix, filmEntry, filmSort, useFilmKind, useFilms, type FilmExample, type PictureLook } from '@/lib/film-pages';
import { streamConfig } from '@/lib/film-stream';
import { openExample, openPlugins, openTutorial } from '@/lib/plugins-window';
import { seenFeatured, sourcesApi } from '@/lib/project-sources';
import { CardPicture } from '../library/CardPicture';
import { MakerMark } from '../library/CommunityHome';
import { useSocialSaid } from '../library/CommunitySocial';
import { useRemix } from '../library/ExamplePage';
import { MakerName, MakerPicture, compactCount } from '../library/WorkPage';
import styles from './Inspiration.module.css';

const BenchmarkOverview = React.lazy(() => import('../library/ModelBenchmark').then(module => ({ default: module.BenchmarkOverview })));
const ALL = 'recommended';

interface Idea {
  id: string;
  title: string;
  keywords: string;
  cover: string;
  direct?: string | undefined;
  look?: PictureLook | undefined;
  category?: string;
  film: FilmExample;
}

function useIdeas() {
  const language = useLanguage();
  const kind = useFilmKind();
  const films = useFilms();
  const [featured, setFeatured] = React.useState(seenFeatured);
  const era = useCommunityIndexEra();
  React.useEffect(() => {
    let live = true;
    void sourcesApi.featured().then(next => { if (live) setFeatured(next); }, () => {});
    return () => { live = false; };
  }, [era]);

  return React.useMemo(() => {
    const key = (film: FilmExample) => exampleEntry({ ...film, owner: film.owner ?? '' });
    const order = featured?.homeItems;
    const ranked = homeFirst(films ?? [], key, [...(order?.hero ?? []), ...(order?.films ?? [])]);
    const videos: Idea[] = ranked.map(film => ({
      id: key(film), title: wordIn(film.words, 'title', language, film.title),
      keywords: [film.owner, kind(film.category), film.tags?.join(' ')].join(' '),
      category: filmSort(film.category), film,
      cover: film.picture ?? film.poster ?? '', direct: film.pictureAt, look: film.look,
    }));
    return { videos, featured, waiting: films === null };
  }, [language, kind, films, featured]);
}

type Picture = Pick<Idea, 'cover' | 'direct' | 'look'>;

function Artwork({ idea, article }: { idea: Picture; article?: boolean }) {
  const [failed, setFailed] = React.useState('');
  if (idea.cover && failed !== idea.cover) {
    return <CardPicture src={idea.cover} direct={idea.direct} look={idea.look} onFailed={() => setFailed(idea.cover)} />;
  }
  const Icon = article ? BookOpen : Clapperboard;
  return <Icon aria-hidden className={styles.missing} size={34} strokeWidth={1.4} />;
}

/** Prefer the short clip. Never fetch a project folder just because its cover was hovered. */
function Preview({ film }: { film: FilmExample }) {
  const video = React.useRef<HTMLVideoElement>(null);
  const preview = film.playback?.preview || film.video;
  const stream = preview ? null : film.playback?.master;
  React.useEffect(() => {
    const el = video.current;
    if (!el) return;
    let gone = false;
    let hls: import('hls.js').default | undefined;
    if (stream) {
      void import('hls.js').then(({ default: Hls }) => {
        if (gone) return;
        if (!Hls.isSupported()) {
          if (el.canPlayType('application/vnd.apple.mpegurl')) el.src = stream;
          return;
        }
        hls = new Hls({ ...streamConfig(), maxBufferLength: 6, maxMaxBufferLength: 12, backBufferLength: 0 });
        hls.loadSource(stream);
        hls.attachMedia(el);
      }, () => {});
    }
    return () => { gone = true; el.pause(); hls?.destroy(); };
  }, [stream, preview]);
  return preview || stream ? <video ref={video} src={preview || undefined} autoPlay muted loop playsInline aria-hidden disablePictureInPicture
    onPlaying={event => { event.currentTarget.dataset.playing = ''; }}
    onError={event => { delete event.currentTarget.dataset.playing; }} /> : null;
}

function Like({ entry }: { entry: string }) {
  const t = useT();
  const language = useLanguage();
  const social = useSocial();
  const said = useSocialSaid();
  const [busy, setBusy] = React.useState(false);
  const [notice, setNotice] = React.useState('');
  const liked = social.liked.has(entry);
  const label = t(liked ? 'social.liked' : 'social.like');
  React.useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(''), 3500);
    return () => window.clearTimeout(timeout);
  }, [notice]);
  const toggle = async () => {
    if (busy) return;
    setBusy(true);
    setNotice('');
    try { await setLiked(entry, !liked); }
    catch (error) { setNotice(said(error)); }
    finally { setBusy(false); }
  };
  return <>
    <button type="button" className={styles.like} data-inspiration-like="" aria-pressed={liked}
      aria-label={label} title={label} aria-busy={busy} onClick={toggle}>
      <Heart size={15} strokeWidth={1.8} fill={liked ? 'currentColor' : 'none'} aria-hidden />
      {compactCount(social.counts[entry]?.likes ?? 0, language)}
    </button>
    {notice && <span role="status" className={styles.notice}>{notice}</span>}
  </>;
}

function Tile({ idea, remix }: {
  idea: Idea;
  remix: (film: FilmExample) => void;
}) {
  const t = useT();
  const [pointed, setPointed] = React.useState(false);
  const { film, title } = idea;
  const owner = film.owner;
  const entry = filmEntry(film);
  return (
    <div className={styles.tile} data-inspiration-item={idea.id}
      onPointerEnter={event => { if (event.pointerType !== 'touch') setPointed(true); }}
      onPointerLeave={() => setPointed(false)} onPointerCancel={() => setPointed(false)}>
      <button type="button" className={styles.open} data-inspiration-open="" aria-label={title}
        onClick={() => { setPointed(false); openExample(film.id); }}>
        <span className={styles.cover}>
          <Artwork idea={idea} />
          {pointed && <Preview film={film} />}
        </span>
        <Caption owner={owner} title={title} />
      </button>
      {entry && <Like entry={entry} />}
      {!film.videoOnly && film.url && canRemix(film) && (
        <button type="button" className={styles.remix} data-inspiration-remix="" title={t('film.remixHow')}
          onClick={() => { setPointed(false); remix(film); }}>
          <CopyPlus size={15} aria-hidden />{t('film.remix')}
        </button>
      )}
    </div>
  );
}

function Caption({ owner, title }: { owner: string | null | undefined; title?: string }) {
  return (
    <span className={styles.caption}>
      {owner && <MakerPicture name={owner} size={38} fallback={<MakerMark name={owner} size={38} />} />}
      <span className={styles.byline}>
        <strong>{title ?? (owner && <MakerName name={owner} />)}</strong>
        {owner && <span>{title ? <MakerName name={owner} /> : '@' + owner}</span>}
      </span>
    </span>
  );
}

/** Load the article index only when the reader asks for articles or their authors. */
function CommunityPicks({ tab, words, limit, videos, featured, waiting }: {
  tab: 'articles' | 'creators'; words: string; limit: number; videos: Idea[]; featured: Featured | null; waiting: boolean;
}) {
  const t = useT();
  const language = useLanguage();
  const { articles, failed, retry } = useArticles();
  const posts = homeFirst(articles ?? [], articleEntry, featured?.homeItems?.posts);
  if (tab === 'articles') {
    if (failed) return <p role="status" className={styles.none}>{t('articles.failed')} <button type="button" onClick={retry}>{t('articles.retry')}</button></p>;
    if (!articles) return <div aria-busy="true" />;
    const matches = words ? posts.filter(a => [articleTitle(a, language), articleAbout(a, language), a.owner, ...(a.tags ?? [])].join(' ').toLocaleLowerCase().includes(words)) : posts;
    if (!matches.length) return <p role="status" className={styles.none}>{t(words ? 'homePage.noIdeas' : 'articles.empty')}</p>;
    return matches.slice(0, limit).map(a => {
      const title = articleTitle(a, language);
      const id = articleEntry(a);
      return <div key={id} className={styles.tile} data-inspiration-item={id}>
        <button type="button" className={styles.open} data-inspiration-open="" aria-label={title} onClick={() => openTutorial(a.owner, a.name)}>
          <span className={styles.cover}><Artwork article idea={{ cover: hasCover(a) ? tutorialsApi.cover(a) : '', look: a.look }} /></span>
          <Caption title={title} owner={a.owner} />
        </button>
      </div>;
    });
  }

  // A creator's preview is a small portfolio of their published films and articles.
  const makers = new Map<string, { name: string; count: number; pictures: Picture[] }>();
  const add = (owner: string | null | undefined, picture: Picture) => {
    if (!owner) return;
    const name = owner.toLowerCase();
    const maker = makers.get(name) ?? { name, count: 0, pictures: [] };
    maker.count++;
    if (picture.cover && maker.pictures.length < 3) maker.pictures.push(picture);
    makers.set(name, maker);
  };
  for (const video of videos) add(video.film.owner, video);
  for (const a of posts) add(a.owner, { cover: hasCover(a) ? tutorialsApi.cover(a) : '', look: a.look });
  const order = [...(featured?.homeItems?.creators ?? []), ...(featured?.makers ?? [])].map(name => name.toLowerCase());
  const ranked = homeFirst([...makers.values()].sort((a, b) => b.count - a.count), maker => maker.name, order);
  const matches = ranked.filter(({ name }) => matchesMaker(name, words));
  if (!matches.length) {
    if (waiting || (!articles && !failed)) return <div aria-busy="true" />;
    return <p role="status" className={styles.none}>{t(words ? 'homePage.noIdeas' : 'homePage.noCreators')}</p>;
  }
  return matches.slice(0, limit).map(({ name, pictures }) => (
    <div key={name} className={styles.tile} data-inspiration-item={'creator:' + name}>
      <button type="button" className={styles.open} data-inspiration-open="" onClick={() => openPlugins({ line: 'author:' + name })}>
        <span className={styles.portfolio} data-size={pictures.length}>
          {pictures.map((picture, index) => <span key={index}><Artwork idea={picture} /></span>)}
          {!pictures.length && <MakerMark name={name} size={64} />}
        </span>
        <Caption owner={name} />
      </button>
    </div>
  ));
}

/** What one takes part in: running first, then those that ended, each with when it is, what is given and how many films it has. */
function Activities({ videos }: { videos: readonly Idea[] }) {
  const t = useT(), language = useLanguage(), all = useActivities(), daysOf = useActivityDays();
  if (!all) return <div aria-busy="true" />;
  if (!all.length) return <p role="status" className={styles.none}>{t('activity.none')}</p>;
  return all.map(activity => {
    const title = inLanguage(activity.title, language), { days, stands } = daysOf(activity), films = videos.filter(({ film }) => entered(activity, film.tags)).length;
    return <div key={activity.id} className={styles.tile} data-inspiration-item={'activity:' + activity.id}>
      <button type="button" className={styles.open} data-inspiration-open="" aria-label={title} onClick={() => openActivity(activity.id, true)}>
        <span className={styles.cover}>
          {activity.picture ? <img src={activityPicture(activity)} alt="" loading="lazy" decoding="async" draggable={false} onError={withoutPicture} /> : <Trophy aria-hidden className={styles.missing} size={34} strokeWidth={1.4} />}
          <span className={styles.stands} data-over={activity.running ? undefined : ''}>{stands}</span>
        </span>
        <span className={styles.caption}><span className={styles.byline}><strong>{title}</strong><span>{[days, inLanguage(activity.reward, language) || (films ? t('activity.count').replace('{n}', String(films)) : '')].filter(Boolean).join(' · ')}</span></span></span>
      </button>
    </div>;
  });
}

export function Inspiration() {
  const t = useT();
  const kind = useFilmKind();
  const { videos, featured, waiting } = useIdeas();
  const [tab, setTab] = React.useState(ALL);
  const line = tab === 'articles' ? 'tutorials' : tab === 'creators' ? 'creators' : 'examples';
  const [searches, setSearches] = React.useState({ examples: '', tutorials: '', creators: '' });
  const query = searches[line];
  const setQuery = (value: string) => setSearches(previous => ({ ...previous, [line]: value }));
  const [columns, setColumns] = React.useState(4);
  const search = React.useRef<HTMLInputElement>(null);
  const grid = React.useRef<HTMLDivElement>(null);
  const returnTo = React.useRef<HTMLButtonElement | null>(null);
  const { remix, dialog } = useRemix();
  const categories = [...new Set(videos.flatMap(item => item.category ? [item.category] : []))];
  const filters = [
    { id: ALL, label: t('homePage.recommended') },
    ...categories.slice(0, 7).map(id => ({ id: 'category:' + id, label: kind(id) })),
    { id: 'activities', label: t('activity.title') },
    { id: 'articles', label: t('articles.title') },
    { id: 'creators', label: t('communityHome.creators') },
    { id: 'benchmark', label: t('communityHome.benchmark') },
  ];
  const words = query.trim().toLocaleLowerCase();
  const selected = tab === ALL ? videos : videos.filter(item => 'category:' + item.category === tab);
  const matches = words ? selected.filter(item => (item.title + ' ' + item.keywords).toLocaleLowerCase().includes(words)) : selected;
  const cards = matches.slice(0, columns * 8);
  React.useLayoutEffect(() => {
    returnTo.current?.focus({ preventScroll: true });
    returnTo.current = null;
    const el = grid.current;
    if (!el) return;
    const read = () => setColumns(Number(getComputedStyle(el).getPropertyValue('--columns')) || 4);
    read();
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const browse = (event: React.MouseEvent<HTMLButtonElement>) => {
    returnTo.current = event.currentTarget;
    openPlugins({ line, fromHome: {
      query: query.trim(),
      category: tab.startsWith('category:') ? tab.slice(9) : null,
    } });
  };
  const title = t('homePage.inspiration');
  const placeholder = t(tab === 'articles' ? 'articles.searchPosts' : tab === 'creators' ? 'stores.searchCreators' : 'homePage.searchIdeas');
  const footer = t(tab === 'articles' ? 'homePage.moreArticles' : tab === 'creators' ? 'homePage.moreCreators' : 'homePage.moreVideos');
  /* all there is of these is here: nothing to look for among them, and no more of them elsewhere */
  const board = tab === 'benchmark' || tab === 'activities';
  return (
    <section className={styles.feed} data-home-inspiration="" aria-label={title}>
      <div className={styles.heading}>
        <h2>{title}</h2>
        {!board && <div className={styles.search}>
          <Search size={16} aria-hidden />
          <input ref={search} type="search" aria-label={placeholder} placeholder={placeholder}
            value={query} onChange={event => setQuery(event.target.value)}
            onKeyDown={event => {
              if (event.key !== 'Escape') return;
              event.stopPropagation(); event.preventDefault();
              if (query) setQuery(''); else event.currentTarget.blur();
            }} />
          {query && <button type="button" aria-label={t('communityHome.searchClear')} onClick={() => { setQuery(''); search.current?.focus(); }}><X size={14} /></button>}
        </div>}
      </div>
      <div className={styles.categories}>
        <div className={styles.filters} role="group" aria-label={t('communityHome.featuredCategories')}>
          {filters.map(({ id, label }) => <button key={id} type="button" data-inspiration-filter={id} data-label={label} aria-pressed={tab === id}
            onClick={() => setTab(id)}>{label}</button>)}
        </div>
        {board
          ? <span className={styles.browse} aria-hidden="true">{t('homePage.more')}</span>
          : <button type="button" className={styles.browse} data-inspiration-browse="" onClick={browse}>{t('homePage.more')}</button>}
      </div>
      <div className={styles.grid} ref={grid} aria-busy={!board && line === 'examples' && waiting}>
        {tab === 'activities' ? <Activities videos={videos} /> : board ? (
          <div className={styles.boards} data-inspiration-benchmark="">
            <React.Suspense fallback={<div aria-busy="true" />}>
              <BenchmarkOverview onOpen={key => openPlugins({ line: 'benchmark', sub: key })} />
            </React.Suspense>
          </div>
        ) : tab === 'articles' || tab === 'creators' ? (
          <CommunityPicks tab={tab} words={words} limit={columns * 3} videos={videos} featured={featured} waiting={waiting} />
        ) : !waiting && !cards.length ? (
          <p className={styles.none} role="status">{t(words ? 'homePage.noIdeas' : 'homePage.noVideos')}</p>
        ) : cards.map(idea => <Tile key={idea.id} idea={idea} remix={remix} />)}
      </div>
      {!board && <button type="button" className={styles.footer} data-inspiration-footer="" onClick={browse}>
        <span>{footer}</span>
      </button>}
      {dialog}
    </section>
  );
}
