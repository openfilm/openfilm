/** Home is a short selection. More opens the corresponding collection in the community. */
import * as React from 'react';
import { BookOpen, ChevronLeft, ChevronRight, Clapperboard, CopyPlus, Heart, Search, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { homeFirst, type Featured } from '@/lib/community-featured';
import { useActivities } from '@/lib/activities';
import { matchesMaker } from '@/lib/community-profiles';
import { setLiked, useSocial } from '@/lib/community-social';
import { articleAbout, articleEntry, articleTitle, hasCover, tutorialsApi, useArticles } from '@/lib/community-tutorials';
import { wordIn } from '@/lib/community-words';
import { filmsLeft, moreFilms } from '@/lib/community-feed';
import { filmKinds, filmStyles, groupsAmong, isPicked, pickKey, pickOf } from '@/lib/film-kinds';
import { canRemix, filmEntry, useFilms, useKindName, type FilmExample, type PictureLook } from '@/lib/film-pages';
import { pickEntry, picksFirst, useFeatured } from '@/lib/film-picks';
import { streamConfig } from '@/lib/film-stream';
import { filmTags } from '@/lib/film-tags';
import { openExample, openPlugins, openTutorial } from '@/lib/plugins-window';
import { useFestival } from '../festival/campaign';
import { FestivalHub } from '../festival/FestivalHub';
import { ActivityTile } from '../library/ActivityCards';
import { CardPicture } from '../library/CardPicture';
import { FilmKinds } from '../library/FilmKinds';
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
  film: FilmExample;
}

function useIdeas() {
  const language = useLanguage();
  const name = useKindName();
  const films = useFilms();
  const featured = useFeatured();

  return React.useMemo(() => {
    const videos: Idea[] = picksFirst(films ?? [], featured).map(film => ({
      id: pickEntry(film), title: wordIn(film.words, 'title', language, film.title),
      keywords: [film.owner, ...[...filmKinds(film), ...filmStyles(film)].map(name), filmTags(film).join(' ')].join(' '), film,
      cover: film.picture ?? film.poster ?? '', direct: film.pictureAt, look: film.look,
    }));
    return { videos, featured, waiting: films === null };
  }, [language, name, films, featured]);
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

/** What one takes part in: those that are on, then the latest that closed, as large as the films under the other tabs. The rest are on their own page. */
function Activities({ columns }: { columns: number }) {
  const t = useT(), all = useActivities();
  const { visible: festivalEnabled } = useFestival();
  if (festivalEnabled) return <FestivalHub all={all} fromHome />;
  if (!all) return <div aria-busy="true" />;
  if (!all.length) return <p role="status" className={styles.none}>{t('activity.none')}</p>;
  const on = all.filter(({ running }) => running), closed = all.filter(({ running }) => !running);
  return [...on, ...closed.slice(0, Math.max(columns * 2 - on.length, 0))]
    .map((one) => <div key={one.id} className={styles.tile} data-inspiration-item={'activity:' + one.id}><ActivityTile activity={one} fromHome /></div>);
}

/** Move just the category strip, never the page, as a label is focused or the sidebar changes width. */
function revealFilter(rail: HTMLElement, button: HTMLElement) {
  const room = Math.min(20, Math.max(0, (rail.clientWidth - button.offsetWidth) / 2));
  const left = button.offsetLeft - room, right = button.offsetLeft + button.offsetWidth + room;
  if (left < rail.scrollLeft) rail.scrollLeft = left;
  else if (right > rail.scrollLeft + rail.clientWidth) rail.scrollLeft = right - rail.clientWidth;
}

function Categories({ filters, active, onChoose }: {
  filters: { id: string; label: string }[]; active: string; onChoose: (id: string) => void;
}) {
  const t = useT();
  const rail = React.useRef<HTMLDivElement>(null);
  const [edges, setEdges] = React.useState({ prev: false, next: false });
  React.useLayoutEffect(() => {
    const el = rail.current!;
    const strip = el.parentElement!, labels = el.firstElementChild!;
    const read = () => {
      // Measure against the whole strip so the arrows never keep themselves on screen.
      const overflow = el.scrollWidth > strip.clientWidth;
      const prev = overflow && el.scrollLeft > 1, next = overflow && el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setEdges(old => old.prev === prev && old.next === next ? old : { prev, next });
    };
    const resize = () => {
      const button = el.querySelector<HTMLElement>('button:focus-visible') ?? el.querySelector<HTMLElement>('[aria-pressed="true"]');
      if (button) revealFilter(el, button);
      read();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    observer.observe(labels);
    el.addEventListener('scroll', read);
    resize();
    return () => { observer.disconnect(); el.removeEventListener('scroll', read); };
  }, [active]);
  const turn = (by: number) => rail.current?.scrollBy({ left: by * rail.current.clientWidth * .8,
    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  const navigate = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? filters.length - 1
      : event.key === 'ArrowLeft' ? index - 1 : event.key === 'ArrowRight' ? index + 1 : null;
    if (next === null) return;
    event.preventDefault();
    rail.current?.querySelectorAll('button')[next]?.focus();
  };
  const title = t('communityHome.featuredCategories');
  return (
    <div className={styles.strip}>
      <div ref={rail} className={styles.scroll} data-inspiration-scroll="" data-prev={edges.prev || undefined} data-next={edges.next || undefined}>
        <div className={styles.filters} role="group" aria-label={title}>
          {filters.map(({ id, label }, index) => <button key={id} type="button" data-inspiration-filter={id} data-label={label} aria-pressed={active === id}
            onFocus={event => { if (event.currentTarget.matches(':focus-visible')) revealFilter(rail.current!, event.currentTarget); }}
            onKeyDown={event => navigate(event, index)} onClick={() => onChoose(id)}>
            {id === 'activities' ? <span className={styles.eventLabel}>{label}</span> : label}
          </button>)}
        </div>
      </div>
      {(edges.prev || edges.next) && <div className={styles.turns}>
        <button type="button" data-inspiration-turn="prev" aria-label={title + ' · ' + t('assetDrawer.pagerPrev')} disabled={!edges.prev} onClick={() => turn(-1)}><ChevronLeft size={16} aria-hidden /></button>
        <button type="button" data-inspiration-turn="next" aria-label={title + ' · ' + t('assetDrawer.pagerNext')} disabled={!edges.next} onClick={() => turn(1)}><ChevronRight size={16} aria-hidden /></button>
      </div>}
    </div>
  );
}

export function Inspiration() {
  const t = useT();
  const name = useKindName();
  const { videos, featured, waiting } = useIdeas();
  const [tab, setTab] = React.useState(ALL);
  const line = tab === 'articles' ? 'tutorials' : tab === 'creators' ? 'creators' : tab === 'activities' ? 'activities' : 'examples';
  const [searches, setSearches] = React.useState({ examples: '', tutorials: '', creators: '', activities: '' });
  const query = searches[line];
  const setQuery = (value: string) => setSearches(previous => ({ ...previous, [line]: value }));
  const [columns, setColumns] = React.useState(4);
  const search = React.useRef<HTMLInputElement>(null);
  const grid = React.useRef<HTMLDivElement>(null);
  const tabs = React.useRef<HTMLDivElement>(null);
  const heading = React.useRef<HTMLDivElement>(null);
  const returnTo = React.useRef<HTMLButtonElement | null>(null);
  const { remix, dialog } = useRemix();
  /* a group of films, or the styles', and what is chosen in it (lib/film-kinds), kept in the tab's own word */
  const pick = pickOf(tab.startsWith('category:') ? tab.slice(9) : '');
  const films = React.useMemo(() => videos.map(item => item.film), [videos]);
  const filters = [
    { id: ALL, label: t('homePage.recommended') },
    { id: 'activities', label: t('activity.title') },
    ...groupsAmong(films).map(id => ({ id: 'category:' + id, label: name(id) })),
    { id: 'articles', label: t('articles.title') },
    { id: 'creators', label: t('communityHome.creators') },
    { id: 'benchmark', label: t('communityHome.benchmark') },
  ];
  const words = query.trim().toLocaleLowerCase();
  const selected = pick.group ? videos.filter(item => isPicked(item.film, pick)) : videos;
  const matches = words ? selected.filter(item => (item.title + ' ' + item.keywords).toLocaleLowerCase().includes(words)) : selected;
  const cards = matches.slice(0, columns * 8);
  /* a kind with few films among those the index carries: the rest of the films read until it is full or they are all here */
  const short = Boolean(pick.group) && !waiting && selected.length < columns * 8;
  React.useEffect(() => { if (short && filmsLeft()) void moreFilms(); }, [short, films]);
  React.useLayoutEffect(() => {
    returnTo.current?.focus({ preventScroll: true });
    returnTo.current = null;
    const el = grid.current;
    if (!el) return;
    const read = () => setColumns(Number(getComputedStyle(el).getPropertyValue('--columns')) || 4);
    const row = tabs.current, head = heading.current, scroller = el.closest('[data-scroller]');
    if (!row || !head || !scroller) return;
    // Sticky handles layout. Only paint the full-width backing once the heading has passed the row.
    const pin = () => row.toggleAttribute('data-pinned', head.getBoundingClientRect().bottom < row.getBoundingClientRect().top);
    const measure = () => {
      read();
      el.parentElement?.style.setProperty('--tab-height', row.offsetHeight + 'px');
      pin();
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    observer.observe(row);
    observer.observe(scroller);
    scroller.addEventListener('scroll', pin, { passive: true });
    return () => {
      observer.disconnect();
      scroller.removeEventListener('scroll', pin);
    };
  }, []);

  // When switching deep in the grid, start the new collection just below the sticky row.
  const choose = (id: string) => {
    const row = tabs.current, head = heading.current;
    if (row && head) {
      const offset = head.getBoundingClientRect().bottom - row.getBoundingClientRect().top;
      if (offset < -1) row.closest('[data-scroller]')?.scrollBy({ top: offset, behavior: 'instant' });
    }
    setTab(id);
  };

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
  /* few enough to be looked over: nothing to search among them */
  const board = tab === 'benchmark' || tab === 'activities';
  return (
    <section className={styles.feed} data-home-inspiration="" aria-label={title}>
      <div ref={heading} className={styles.heading}>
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
      <div ref={tabs} className={styles.categories}>
        <Categories filters={filters} active={pick.group ? 'category:' + pick.group : tab} onChoose={choose} />
        {tab === 'benchmark'
          ? <span className={styles.browse} aria-hidden="true">{t('homePage.more')}</span>
          : <button type="button" className={styles.browse} data-inspiration-browse="" onClick={browse}>{t('homePage.more')}</button>}
      </div>
      {pick.group ? <FilmKinds films={films} pick={pick} onPick={next => setTab('category:' + pickKey(next))} className={styles.kinds} /> : null}
      <div className={styles.grid} ref={grid} aria-busy={!board && line === 'examples' && waiting}>
        {tab === 'activities' ? <Activities columns={columns} /> : board ? (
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
