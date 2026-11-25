/**
 * The Community's first page as the desktop sidebar shows it (components/CommunityFrame), laid out as a community of
 * makers' work is browsed: a banner of what is put forward this week (a strip of pictures that moves on by itself,
 * with the way to step it and stop it), the places as chips (the frame's), then shelves in the order of those chips:
 * tutorials, films, what a maintainer picked, skills and plugins as lists, the model leaderboard, templates, three
 * large panels for the kinds of things, the makers, and the way to publish.
 *
 * Its things come from library/PluginsPane, already drawn as the store draws them (cards, rows, their buttons): this
 * file lays them out and draws what is its own (the banner, the films, the tutorials, the panels, the makers).
 */
import * as React from 'react';
import { ArrowLeft, ArrowRight, BadgeCheck, BookOpen, Bot, Boxes, CalendarDays, Check, ChevronRight, Clapperboard, Ellipsis, Film, Flag, Globe, Heart, Info, Link2, MapPin, Paintbrush, Pause, PenLine, Play, Plus, Puzzle, Rocket, Share2, SquareTerminal, Upload, UserRound, X, type LucideIcon } from 'lucide-react';
import { WEBSITE, linkWords, platformName, platformOf, type SocialPlatform } from '@/lib/social-links';
import { useLanguage, useT } from '@/i18n';
import { TUTORIALS, tutorialUrl, tutorialsApi, type CommunityTutorial, type CommunityTutorialRead, type Tutorial } from '@/lib/community-tutorials';
import { ArticleBody, ArticleFilmCard, ArticleHead, ArticleHero, ArticleLayout, ArticleToc, DOC_KINDS, docKindOf, parseDoc, readingMinutes, type DocKind } from './Article';
import { ProfileSettings } from './ProfileSettings';
import { makerName, byOpenFilm } from '@/lib/library';
import type { Example } from '@/lib/project-sources';
import { askPublishKind, nameTyped, shareApi, type CommunityPerson, type CommunityProfile, type CommunityProfileWords } from '@/lib/community-share';
import { openExample, openTutorial, showPluginsLine, usePluginsWindow } from '@/lib/plugins-window';
import { sourcesApi } from '@/lib/project-sources';
import { createPortal } from 'react-dom';
import { useSocial } from '@/lib/community-social';
import { useMyName } from '@/lib/community-profiles';
import { CommentsSection, OwnWorkActions, SaidIn, SocialActions } from './CommunitySocial';
import { wordIn } from '@/lib/community-words';
import { ContextMenu } from '../ContextMenu';
import { backgroundCss, backgroundOf } from '@/lib/profile-backgrounds';
import { BackgroundView } from './ProfileBackgrounds';
import { useSidePageLead } from '../SidePage';
import { CommunityPageHead, useCommunityBarSlot } from '../CommunityFrame';
import { BenchmarkPanel } from './ModelBenchmark';
import styles from './CommunityHome.module.css';

export interface HeroTile { key: string; label: string; picture: React.ReactNode; onOpen: () => void }
export interface PanelPlugin { key: string; title: string; mark: React.ReactNode }

/** A shelf's head: its name, the way to all of it in the name itself, a word after it. */
export function Shelf({ title, note, all, children }: { title: string; note?: string | undefined; all?: (() => void) | undefined; children: React.ReactNode }) {
  return (
    <section className={styles.shelf} data-community-shelf={title}>
      <header>
        <h2>{all ? <button type="button" onClick={all}>{title}<ChevronRight size={15} strokeWidth={2} aria-hidden /></button> : title}</h2>
        {note ? <p>{note}</p> : null}
      </header>
      {children}
    </section>
  );
}

/** A colour of someone's own, the same every time: a hue from their name. */
const hueOf = (name: string): number => {
  let hash = 0;
  for (const c of makerName(name)) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  return hash % 360;
};

/** Someone's mark: the first letter of their name on a colour of their own; OpenFilm's, its letter on black. */
export function MakerMark({ name, size = 16 }: { name: string; size?: number }) {
  const official = byOpenFilm(name);
  const shown = makerName(name);
  const hue = hueOf(name);
  return (
    <span aria-hidden className={styles.maker} style={{ width: size, height: size, fontSize: Math.round(size * 0.5),
      ...(official ? { background: '#0f0f0f', color: '#fff', boxShadow: 'inset 0 0 0 1px #3a3a3a' } : { background: `oklch(0.62 0.13 ${hue})`, color: '#fff' }) }}>
      {official ? 'F' : shown.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** Whose it is, as a card's foot says it: their mark, their name, OpenFilm's tick. */
export function Byline({ owner }: { owner?: string | undefined }) {
  if (!owner) return null;
  return (
    <span className={styles.byline}>
      <MakerMark name={owner} />
      <span className={styles.ellipsis}>{makerName(owner)}</span>
      {byOpenFilm(owner) ? <BadgeCheck size={12} strokeWidth={2} aria-label="OpenFilm" className={styles.tick} /> : null}
    </span>
  );
}

/** The week's banner: what it says at the left, the strip of pictures at the right, stepped by itself until stopped. */
function Hero({ tiles }: { tiles: readonly HeroTile[] }) {
  const t = useT();
  const [at, setAt] = React.useState(0);
  const [paused, setPaused] = React.useState(() => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [hover, setHover] = React.useState(false);
  const last = Math.max(0, tiles.length - 3);
  React.useEffect(() => {
    if (paused || hover || last === 0) return undefined;
    const timer = window.setInterval(() => setAt(i => (i >= last ? 0 : i + 1)), 4500);
    return () => window.clearInterval(timer);
  }, [paused, hover, last]);
  const step = (by: number) => setAt(i => (i + by < 0 ? last : i + by > last ? 0 : i + by));
  return (
    <section className={styles.hero} aria-label={t('communityHome.heroEyebrow')} data-community-hero=""
      onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <div className={styles.heroText}>
        <span className={styles.eyebrow}>{t('communityHome.heroEyebrow')}</span>
        <h1>{t('communityHome.heroTitle')}</h1>
        <p>{t('communityHome.heroText')}</p>
        {tiles.length > 3 ? (
          <div className={styles.heroSteps}>
            <button type="button" aria-label={t('communityHome.heroPrev')} title={t('communityHome.heroPrev')} onClick={() => step(-1)}><ArrowLeft size={14} strokeWidth={2} aria-hidden /></button>
            <button type="button" aria-label={t('communityHome.heroNext')} title={t('communityHome.heroNext')} onClick={() => step(1)}><ArrowRight size={14} strokeWidth={2} aria-hidden /></button>
            <button type="button" aria-label={t(paused ? 'communityHome.heroPlay' : 'communityHome.heroPause')} title={t(paused ? 'communityHome.heroPlay' : 'communityHome.heroPause')}
              aria-pressed={paused} onClick={() => setPaused(p => !p)}>
              {paused ? <Play size={12} fill="currentColor" aria-hidden /> : <Pause size={12} fill="currentColor" aria-hidden />}
            </button>
          </div>
        ) : null}
      </div>
      <div className={styles.heroStrip}>
        <div className={styles.heroTrack} style={{ transform: `translateX(calc(${-at} * (var(--tile) + 14px)))` }}>
          {tiles.map(tile => (
            <button key={tile.key} type="button" className={styles.heroTile} aria-label={tile.label} title={tile.label} onClick={tile.onOpen}>
              <span className={styles.fill}>{tile.picture}</span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

/** How long a film is, as m:ss. */
const lengthOf = (seconds: number | null): string | null => (seconds ? `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}` : null);

/** An example film: its poster large, its preview playing over it while pointed at; its name and whose it is under it. */
export function FilmCard({ film, kind, onOpen }: { film: Example; kind: string; onOpen: () => void }) {
  const [hover, setHover] = React.useState(false);
  const length = lengthOf(film.duration);
  return (
    <button type="button" className={styles.film} onClick={onOpen} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
      data-community-example={film.id} title={film.description || undefined}>
      <span className={styles.filmFrame}>
        <span className={styles.art}>
          {film.poster ? <img src={film.poster} alt="" loading="lazy" draggable={false} /> : null}
          {hover && film.video ? <video src={film.video} autoPlay muted loop playsInline /> : null}
        </span>
        {length ? <span className={styles.length}>{length}</span> : null}
      </span>
      <span className={styles.caption}>
        <span className={styles.title}>{film.title}</span>
        <span className={styles.meta}><Byline owner={film.owner} /><span aria-hidden>·</span><span className={styles.ellipsis}>{kind}</span></span>
      </span>
    </button>
  );
}

/** A tutorial: its picture (its number and a sketch of the app, in its colour), its name, how far in it goes. */
/* each tutorial's mark on its picture */
const TUTORIAL_ICON: Record<Tutorial['id'], LucideIcon> = { quickstart: Rocket, intro: Clapperboard, studio: Film, manual: Bot, cli: SquareTerminal, sharing: Share2, skills: PenLine };

/** A tutorial: its picture (its mark on a stage of its colour), its title, how far along it is. */
export function TutorialCard({ tutorial }: { tutorial: Tutorial }) {
  const t = useT();
  const language = useLanguage();
  const index = TUTORIALS.indexOf(tutorial) + 1;
  const accent = tutorial.accent;
  const Icon = TUTORIAL_ICON[tutorial.id];
  return (
    <a className={styles.tutorial} href={tutorialUrl(tutorial, language)} target="_blank" rel="noreferrer" data-community-tutorial={tutorial.id}>
      <span className={styles.tutorialFrame}>
        <span className={styles.cover} style={{ '--accent': accent } as React.CSSProperties} aria-hidden>
          <span className={styles.coverRings} />
          <span className={styles.coverTile}><Icon size={28} strokeWidth={1.8} /></span>
          <span className={styles.coverNum}>{String(index).padStart(2, '0')}</span>
        </span>
      </span>
      <span className={styles.caption}>
        <span className={styles.title}>{t(`communityHome.tutorial_${tutorial.id}_title`)}</span>
        <span className={styles.meta}>
          <span className={styles.level}>{t(tutorial.level === 'start' ? 'communityHome.levelStart' : 'communityHome.levelAdvanced')}</span>
          <span>{t('communityHome.tutorialKind')}</span><span aria-hidden>·</span><span>openfilm.dev</span>
        </span>
      </span>
    </a>
  );
}

/** Someone who shares their work: their mark large, their name, how many things of theirs are here, the way to them. */
export function CreatorCard({ name, count, onOpen }: { name: string; count: number; onOpen: () => void }) {
  const t = useT();
  return (
    <div className={styles.creator} data-community-creator={name} style={{ '--hue': hueOf(name) } as React.CSSProperties}>
      <span className={styles.creatorBanner} style={backgroundCss(backgroundOf(name))} aria-hidden />
      <span className={styles.creatorMark}><MakerMark name={name} size={52} /></span>
      <span className={styles.creatorName}>{makerName(name)}{byOpenFilm(name) ? <BadgeCheck size={13} strokeWidth={2} aria-label="OpenFilm" className={styles.tick} /> : null}</span>
      {count ? <span className={styles.creatorCount}>{t('communityHome.creatorWorks').replace('{n}', count.toLocaleString())}</span> : null}
      <button type="button" className={styles.ghost} onClick={onOpen}>{t('communityHome.creatorOpen')}</button>
    </div>
  );
}

/** The three large panels: the library's things (some of its stickers), music and sound (one track), the editors. */
function CategoryPanels({ stickers, track, plugins, onAssets, onMusic, onPlugins }: {
  stickers: readonly React.ReactNode[]; track: { title: string; by: string } | null; plugins: readonly PanelPlugin[];
  onAssets: () => void; onMusic: () => void; onPlugins: () => void;
}) {
  const t = useT();
  const half = Math.ceil(stickers.length / 2);
  return (
    <div className={styles.panels}>
      <button type="button" className={`${styles.panel} ${styles.panelAssets}`} onClick={onAssets}>
        <span className={styles.panelTitle}>{t('communityHome.catAssets')}</span>
        <span className={styles.panelNote}>{t('communityHome.catAssetsNote')}</span>
        <span className={styles.stickers} aria-hidden>
          <span>{stickers.slice(0, half).map((s, i) => <span key={i} className={styles.sticker}>{s}</span>)}</span>
          <span>{stickers.slice(half).map((s, i) => <span key={i} className={styles.sticker}>{s}</span>)}</span>
        </span>
      </button>
      <button type="button" className={`${styles.panel} ${styles.panelMusic}`} onClick={onMusic}>
        <span className={styles.panelTitle}>{t('communityHome.catMusic')}</span>
        <span className={styles.panelNote}>{t('communityHome.catMusicNote')}</span>
        <span className={styles.trackBack} aria-hidden />
        <span className={styles.track} aria-hidden>
          <span className={styles.trackHead}>
            <span className={styles.trackPlay}><Play size={12} fill="currentColor" /></span>
            <span><b>{track?.title ?? t('communityHome.music')}</b><small>{track?.by ?? 'OpenFilm'}</small></span>
          </span>
          <span className={styles.wave}>{WAVE.map((h, i) => <i key={i} style={{ height: h }} data-played={i < 12 || undefined} />)}</span>
        </span>
      </button>
      <button type="button" className={`${styles.panel} ${styles.panelPlugins}`} onClick={onPlugins}>
        <span className={styles.panelTitle}>{t('communityHome.catPlugins')}</span>
        <span className={styles.panelNote}>{t('communityHome.catPluginsNote')}</span>
        <span className={styles.pills} aria-hidden>
          <span>{plugins.slice(0, 3).map(p => <span key={p.key} className={styles.pill}>{p.mark}{p.title}</span>)}</span>
          <span>{plugins.slice(3, 6).map(p => <span key={p.key} className={styles.pill}>{p.mark}{p.title}</span>)}</span>
        </span>
      </button>
    </div>
  );
}
/* a sound's shape, drawn the same every time (the panel stands for music, it plays nothing) */
const WAVE = [6, 10, 16, 12, 22, 18, 26, 14, 9, 20, 24, 12, 18, 26, 16, 10, 22, 14, 8, 18, 24, 12, 16, 22, 10, 6, 14, 20, 12, 8, 16, 10, 6, 4];

/** The way to publish, at the page's foot. */
function PublishBand({ onPublish }: { onPublish: () => void }) {
  const t = useT();
  return (
    <section className={styles.publish}>
      <span className={styles.publishMark}><Upload size={18} strokeWidth={1.8} aria-hidden /></span>
      <span className={styles.publishText}><b>{t('communityHome.publishTitle')}</b><small>{t('communityHome.publishText')}</small></span>
      <button type="button" className={styles.primary} onClick={onPublish}>{t('communityHome.publish')}</button>
    </section>
  );
}

export function CommunityHome({ searching, status, heroTiles, films, filmKind, onFilm, onFilms, picked, skills, onSkills, plugins, onPlugins,
  templates, onTemplates, stickers, track, panelPlugins, onAssets, onMusic, makers, onMaker, onMakers, onTutorials, onBenchmark, onPublish, results }: {
  /** words were typed in the search: what matches, without the banner and the panels */
  searching: boolean;
  status?: React.ReactNode;
  heroTiles: readonly HeroTile[];
  films: readonly Example[]; filmKind: (film: Example) => string; onFilm: (film: Example) => void; onFilms: () => void;
  /** the shelves a maintainer picked, each its name, its word and its cards */
  picked: ReadonlyArray<{ id: string; title: string; note?: string | undefined; cards: React.ReactNode[] }>;
  skills: readonly React.ReactNode[]; onSkills: () => void;
  plugins: readonly React.ReactNode[]; onPlugins: () => void;
  templates: readonly React.ReactNode[]; onTemplates: () => void;
  stickers: readonly React.ReactNode[]; track: { title: string; by: string } | null; panelPlugins: readonly PanelPlugin[];
  onAssets: () => void; onMusic: () => void;
  makers: ReadonlyArray<{ name: string; count: number }>; onMaker: (name: string) => void; onMakers: () => void;
  onTutorials: () => void; onBenchmark: () => void; onPublish: () => void;
  /** anything else that matched the words typed (packs, things of the library) */
  results?: React.ReactNode;
}) {
  const t = useT();
  const lead = useSidePageLead();
  const docs = useCommunityDocs();
  return (
    <div className={styles.page} data-community-scroll="" data-community-home="">
      <div className={styles.column}>
        {!searching && heroTiles.length ? <Hero tiles={heroTiles} /> : null}
        {lead}
        {status}
        {!searching ? (
          <Shelf title={t('communityHome.tutorials')} all={onTutorials}>
            <div className={styles.gridTutorials}>
              {docs.slice(0, 5).map((doc) => <CommunityTutorialCard key={`${doc.owner}/${doc.name}`} tutorial={doc} onOpen={() => openTutorial(doc.owner, doc.name)} />)}
              {TUTORIALS.slice(0, Math.max(0, 5 - docs.length) || (docs.length ? 0 : TUTORIALS.length)).map(tutorial => <TutorialCard key={tutorial.id} tutorial={tutorial} />)}
            </div>
          </Shelf>
        ) : null}
        {films.length ? (
          <Shelf title={t('communityHome.films')} all={onFilms}>
            <div className={styles.gridFilms}>{films.map(film => <FilmCard key={film.id} film={film} kind={filmKind(film)} onOpen={() => onFilm(film)} />)}</div>
          </Shelf>
        ) : null}
        {picked.map(shelf => (
          <Shelf key={shelf.id} title={shelf.title} note={shelf.note}>
            <div className={styles.gridCards} data-featured-shelf={shelf.id}>{shelf.cards}</div>
          </Shelf>
        ))}
        {skills.length ? <Shelf title={t('assetDrawer.tab_skills')} all={onSkills}><div className={styles.gridRows}>{skills}</div></Shelf> : null}
        {plugins.length ? <Shelf title={t('assetDrawer.tab_plugins')} all={onPlugins}><div className={styles.gridRows}>{plugins}</div></Shelf> : null}
        {templates.length ? <Shelf title={t('communityHome.templates')} all={onTemplates}><div className={styles.gridCards}>{templates}</div></Shelf> : null}
        {results}
        {!searching ? (
          <Shelf title={t('communityHome.featuredCategories')}>
            <CategoryPanels stickers={stickers} track={track} plugins={panelPlugins} onAssets={onAssets} onMusic={onMusic} onPlugins={onPlugins} />
          </Shelf>
        ) : null}
        {!searching && makers.length ? (
          <Shelf title={t('communityHome.creators')} all={onMakers}>
            <div className={styles.gridCreators}>{makers.map(m => <CreatorCard key={m.name} name={m.name} count={m.count} onOpen={() => onMaker(m.name)} />)}</div>
          </Shelf>
        ) : null}
        {/* the model leaderboard last, as its chip is */}
        {!searching ? <BenchmarkPanel top={6} onAll={onBenchmark} /> : null}
        {!searching ? <PublishBand onPublish={onPublish} /> : null}
      </div>
    </div>
  );
}

/** The Community's documents (its tutorials, notes, tips and essays), read once each time a page that shows them opens. */
function useCommunityDocs(): CommunityTutorial[] {
  const [list, setList] = React.useState<CommunityTutorial[]>([]);
  React.useEffect(() => { let live = true; void tutorialsApi.list().then((l) => { if (live) setList(l); }, () => {}); return () => { live = false; }; }, []);
  return list;
}

/**
 * The Tutorials place: every document the Community wrote, by kind (tutorials, notes on how a film was made, tips,
 * essays), then OpenFilm's own guides to using it. One is read here, by its maker and name as the place's sub-level
 * (lib/plugins-window openTutorial), so a link or a card anywhere opens it.
 */
export function TutorialsPage() {
  const t = useT();
  const win = usePluginsWindow();
  const [docs, setDocs] = React.useState<CommunityTutorial[] | null>(null);
  const [kind, setKind] = React.useState<DocKind | 'all'>('all');
  React.useEffect(() => { let live = true; void tutorialsApi.list().then((list) => { if (live) setDocs(list); }, () => { if (live) setDocs([]); }); return () => { live = false; }; }, []);
  const asked = win.line === 'tutorials' && win.sub ? win.sub : null;
  const open = asked && docs ? docs.find((d) => `${d.owner}/${d.name}` === asked) ?? null : null;
  if (open) return <TutorialReader tutorial={open} onBack={() => showPluginsLine('tutorials')} />;
  const kinds = DOC_KINDS.filter((k) => docs?.some((d) => docKindOf(d.tags) === k));
  const shown = (docs ?? []).filter((d) => kind === 'all' || docKindOf(d.tags) === kind);
  return (
    <div className={styles.page} data-community-scroll="" data-community-tutorials="">
      <div className={styles.column}>
        <CommunityPageHead title={t('communityHome.tutorials')} note={t('article.placeNote')} />
        {kinds.length > 1 ? (
          <div className="mb-6 flex flex-wrap gap-2" role="tablist" aria-label={t('article.kinds')}>
            {(['all', ...kinds] as const).map((k) => (
              <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => setKind(k)}
                className={`h-8 rounded-full px-3.5 text-[13px] transition ${kind === k ? 'bg-[var(--text)] text-[var(--bg-app)]' : 'bg-[var(--bg-field)] text-[var(--text-muted)] hover:text-[var(--text)]'}`}>
                {k === 'all' ? t('article.all') : t(`article.kind_${k}`)}
              </button>
            ))}
          </div>
        ) : null}
        {docs === null ? null : shown.length ? (
          <div className={styles.gridTutorialsWide}>{shown.map((doc) => <CommunityTutorialCard key={`${doc.owner}/${doc.name}`} tutorial={doc} onOpen={() => openTutorial(doc.owner, doc.name)} />)}</div>
        ) : <p className="text-[14px] text-[var(--text-faint)]">{t('tutorial.none')}</p>}
        <h3 className="mb-3 mt-12 text-[15px] font-semibold text-[var(--text)]">{t('article.guides')}</h3>
        <div className={styles.gridTutorialsWide}>{TUTORIALS.map(tutorial => <TutorialCard key={tutorial.id} tutorial={tutorial} />)}</div>
      </div>
    </div>
  );
}

/** A document of the Community as a card: its cover, its kind, its title, whose it is and how long it takes to read. */
function CommunityTutorialCard({ tutorial, onOpen }: { tutorial: CommunityTutorial; onOpen: () => void }) {
  const t = useT();
  const language = useLanguage();
  const kind = docKindOf(tutorial.tags);
  return (
    <button type="button" className={styles.tutorial} onClick={onOpen} data-community-tutorial={`${tutorial.owner}/${tutorial.name}`}>
      <span className={styles.tutorialFrame}>
        <img src={tutorialsApi.cover(tutorial)} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
        <span className="absolute left-2.5 top-2.5 rounded-full bg-black/55 px-2 py-0.5 text-[11.5px] font-medium text-white backdrop-blur-sm">{t(`article.kind_${kind}`)}</span>
      </span>
      <span className={styles.caption}>
        <span className={styles.title}>{wordIn(tutorial.words, 'title', language, tutorial.title)}</span>
        <span className={styles.meta}>
          <span>@{tutorial.owner}</span>{byOpenFilm(tutorial.owner) ? <BadgeCheck size={12} strokeWidth={2} aria-label={t('communityHome.official')} /> : null}
          <span aria-hidden>·</span><span>{t('article.minutes').replace('{n}', String(Math.max(1, Math.round(tutorial.length / 450))))}</span>
        </span>
      </span>
    </button>
  );
}

/**
 * A document opened: its head (kind, title, what it is, whose, when, how long), the film it goes with playing at its
 * top (else its cover), the article with its contents beside it and the film's card, then what people said.
 */
function TutorialReader({ tutorial, onBack }: { tutorial: CommunityTutorial; onBack: () => void }) {
  const t = useT();
  const [read, setRead] = React.useState<CommunityTutorialRead | null | 'failed'>(null);
  React.useEffect(() => { let live = true; void tutorialsApi.read(tutorial.owner, tutorial.name).then((r) => { if (live) setRead(r); }, () => { if (live) setRead('failed'); }); return () => { live = false; }; }, [tutorial.owner, tutorial.name]);
  const pictures = React.useMemo(() => new Map((read && read !== 'failed' ? read.pictures : []).map((p) => [p.path.toLowerCase(), p.url])), [read]);
  const doc = React.useMemo(() => (read && read !== 'failed' ? parseDoc(read.body) : null), [read]);
  /* the film it goes with, as the examples list it here (`<owner>.<name>`): its picture, its name, and the film it renders to */
  const filmId = tutorial.film ? tutorial.film.replace(/^example:/, '').replace('/', '.') : null;
  const [film, setFilm] = React.useState<{ title: string; poster: string | null; video: string | null } | null>(null);
  React.useEffect(() => {
    let live = true;
    setFilm(null);
    if (!filmId) return () => { live = false; };
    void sourcesApi.examples().then(async (list) => {
      const e = list.find((x) => x.id === filmId);
      if (!e || !live) return;
      setFilm({ title: e.title, poster: e.poster ?? null, video: e.video ?? null });
      const video = e.video ?? await sourcesApi.exampleVideo(e.id).catch(() => null);
      if (live && video) setFilm({ title: e.title, poster: e.poster ?? null, video });
    });
    return () => { live = false; };
  }, [filmId]);
  const entry = `tutorial:${tutorial.owner}/${tutorial.name}`.toLowerCase();
  const myName = useMyName();
  const own = Boolean(myName && tutorial.owner.toLowerCase() === myName.toLowerCase());
  const minutes = read && read !== 'failed' ? readingMinutes(read.body) : Math.max(1, Math.round(tutorial.length / 450));
  return (
    <div className={styles.page} data-community-scroll="" data-community-tutorial-read={`${tutorial.owner}/${tutorial.name}`}>
      <div className={styles.column}>
        <button type="button" onClick={onBack} className="mb-6 inline-flex items-center gap-1.5 text-[13.5px] text-[var(--text-muted)] hover:text-[var(--text)]"><ArrowLeft size={15} aria-hidden />{t('tutorial.back')}</button>
        <ArticleLayout aside={(
          <>
            {doc ? <ArticleToc headings={doc.headings} /> : null}
            {film && filmId ? <ArticleFilmCard poster={film.poster} title={film.title} meta={t('article.filmMeta')} action={t('article.openFilm')} onOpen={() => openExample(filmId)} /> : null}
          </>
        )}>
          <ArticleHead kind={docKindOf(tutorial.tags)} title={<SaidIn words={tutorial.words} field="title" text={tutorial.title} />}
            lede={tutorial.description ? <SaidIn words={tutorial.words} field="description" text={tutorial.description} /> : null}
            owner={tutorial.owner} official={byOpenFilm(tutorial.owner)} date={read && read !== 'failed' ? read.at : null} minutes={minutes} license={tutorial.license}
            onOwner={() => showPluginsLine(`author:${tutorial.owner}`)} />
          <div className="mt-5">{own ? <OwnWorkActions entry={entry} /> : <SocialActions entry={entry} />}</div>
          <ArticleHero video={film?.video} poster={film?.poster ?? tutorialsApi.cover(tutorial)} />
          <div className="mt-10">
            {read === null ? <p className="text-[var(--text-faint)]">…</p> : read === 'failed' ? <p role="alert" className="text-[var(--warn)]">{t('tutorial.readFailed')}</p>
              : doc ? <ArticleBody blocks={doc.blocks} picture={(path) => pictures.get(path.toLowerCase()) ?? null} /> : null}
          </div>
          <div className="mt-14 max-w-[760px]"><CommentsSection entry={entry} /></div>
        </ArticleLayout>
      </div>
    </div>
  );
}

/** The Creators place: everyone with work here, the most first. */
export function CreatorsPage({ makers, onMaker }: { makers: ReadonlyArray<{ name: string; count: number }>; onMaker: (name: string) => void }) {
  const t = useT();
  return (
    <div className={styles.page} data-community-scroll="" data-community-creators="">
      <div className={styles.column}>
        <CommunityPageHead title={t('communityHome.creators')} note={t('communityHome.creatorsNote')} />
        <div className={styles.gridCreators}>{makers.map(m => <CreatorCard key={m.name} name={m.name} count={m.count} onOpen={() => onMaker(m.name)} />)}</div>
      </div>
    </div>
  );
}

/** One thing a maker shared, as their page shows it: its picture, its name, what it is, how many added it, and what opens it. */
export interface CreatorResource {
  key: string;
  /** what sort of work: their packs, films, tutorials, plugins, skills, or a thing shared on its own */
  kind: CreatorKind;
  title: string;
  /** what it is in a few words under its name (a pack: its kinds and how many things) */
  meta?: string;
  /** its picture; `hover`: the pointer is over it (a film plays) */
  cover: (hover: boolean) => React.ReactNode;
  /** how many people added it, when the Community counts it */
  users?: number | null;
  /** it as the Community names it (its likes are counted under it); none: not the Community's */
  entry?: string | null;
  onOpen: () => void;
}
/* the sorts of work a page has, in the order its tabs and its sections list them */
const CREATOR_KINDS = ['packs', 'films', 'tutorials', 'plugins', 'skills', 'things'] as const;
export type CreatorKind = (typeof CREATOR_KINDS)[number];

/** What a maker's page says, and what of it its owner writes. */
type MakerProfile = CommunityProfile;
type MakerWords = CommunityProfileWords;

/** A platform's mark: its colour, its sign in white, in a rounded square. */
export function SocialMark({ platform, size = 18 }: { platform: SocialPlatform; size?: number }) {
  const Mark = platform.mark;
  return (
    <span className={styles.socialMark} style={{ width: size, height: size, background: platform.color, fontSize: size * (typeof Mark === 'string' && Mark.length > 1 ? 0.48 : 0.62) }} aria-hidden>
      {typeof Mark === 'string' ? Mark : <Mark size={size * 0.62} strokeWidth={2.2} />}
    </span>
  );
}

/** One of a maker's things: its picture large, its name, what it is, and how many like and added it. */
function ResourceCard({ resource }: { resource: CreatorResource }) {
  const t = useT();
  const language = useLanguage();
  const social = useSocial();
  const [hover, setHover] = React.useState(false);
  const likes = resource.entry ? social.counts[resource.entry]?.likes ?? 0 : 0;
  const liked = resource.entry ? social.liked.has(resource.entry) : false;
  return (
    <button type="button" className={styles.resource} onClick={resource.onOpen} onPointerEnter={() => setHover(true)} onPointerLeave={() => setHover(false)} data-creator-resource={resource.key}>
      <span className={styles.resourceFrame}>{resource.cover(hover)}</span>
      <span className={`${styles.resourceTitle} ${styles.ellipsis}`}>{resource.title}</span>
      <span className={styles.resourceLine}>
        <span className={`${styles.resourceMeta} ${styles.ellipsis}`}>{resource.meta ?? t(`communityHome.creatorKind_${resource.kind}`)}</span>
        <span className={styles.resourceStats}>
          {likes ? <span className={styles.resourceStat} title={t('social.likes')} data-liked={liked ? '' : undefined}><Heart size={12.5} fill={liked ? 'currentColor' : 'none'} aria-hidden />{compact(likes, language)}</span> : null}
          {resource.users ? <span className={styles.resourceStat} title={t('communityHome.creatorInstalls')}><UserRound size={13} aria-hidden />{compact(resource.users, language)}</span> : null}
        </span>
      </span>
    </button>
  );
}
/* 1.2K, 38.4K: counts as people read them at a glance */
const compact = (n: number, language: string) => new Intl.NumberFormat(language, { notation: 'compact', maximumFractionDigits: 1 }).format(n);

/* how many of a sort the page shows under All before "See all" */
const SECTION_MAX = 8;
/* how many of their accounts elsewhere show under their words; the rest in About */
const LINKS_SHOWN = 4;

/**
 * A maker's page, as a creator's page is on the platforms people know (YouTube's channel, Bilibili's 空间, TikTok's
 * profile): a strip of their background at the top (one OpenFilm draws; Bilibili's presets), then who they are in one
 * block under it, their picture at its left: their name and tick, `@name` with how many follow them, they follow, their
 * works and the likes these have; their signature; their words (two lines, "more" for About); their accounts elsewhere
 * as chips (the first few, the rest in About); one thing to do (another's: Follow; one's own: Edit profile and Manage
 * works, as YouTube's Customize channel and Manage videos). Sharing the page and reporting it sit in the bar at the top
 * (`useCommunityBarSlot`); when they joined, where they are, every link and the page's address in About. Then their
 * work: tabs of each sort (packs, films, tutorials, plugins, skills, things shared alone), Latest or Popular; All shows
 * each sort as its own section, the first few and the way to the rest. A pack is one work. One who has none: one's
 * own page says what to publish first, another's that there is nothing yet.
 */
export function CreatorPage({ name, resources: given, profile, own, signedIn, following, onEdit, onFollow, onPictured, onFollowsChanged }: {
  name: string; resources: CreatorResource[];
  profile: MakerProfile | null;
  own: boolean;
  /** whether the person is signed in to OpenFilm (following needs it) */
  signedIn: boolean;
  /** whether the person follows them (null: not known) */
  following: boolean | null;
  onEdit: (words: MakerWords) => Promise<void>;
  onFollow: (on: boolean) => Promise<void>;
  /** one's own page: its picture was changed (saved already): read the page again */
  onPictured?: () => void;
  /** someone was followed or not from their followers' list: the counts are read again */
  onFollowsChanged?: () => void;
}) {
  const t = useT();
  const language = useLanguage();
  const social = useSocial();
  const slot = useCommunityBarSlot();
  /* their tutorials, read from the Community's; one opened here, over the page */
  const [tutorials, setTutorials] = React.useState<CommunityTutorial[]>([]);
  const [reading, setReading] = React.useState<CommunityTutorial | null>(null);
  React.useEffect(() => {
    let live = true;
    void tutorialsApi.list().then((list) => { if (live) setTutorials(list.filter((x) => x.owner.toLowerCase() === name.toLowerCase())); }, () => {});
    return () => { live = false; };
  }, [name]);
  const resources = React.useMemo(() => [...given, ...tutorials.map((x): CreatorResource => ({
    key: `tutorial:${x.owner}/${x.name}`, kind: 'tutorials', title: wordIn(x.words, 'title', language, x.title), meta: t('tutorial.chars').replace('{n}', x.length.toLocaleString(language)),
    entry: `tutorial:${x.owner}/${x.name}`.toLowerCase(), cover: () => <img src={tutorialsApi.cover(x)} alt="" loading="lazy" />, onOpen: () => setReading(x),
  }))], [given, tutorials, t, language]);
  const kinds = CREATOR_KINDS.filter((k) => resources.some((r) => r.kind === k));
  const [tab, setTab] = React.useState<CreatorKind | 'all'>('all');
  const [sort, setSort] = React.useState<'latest' | 'popular'>('latest');
  const [editing, setEditing] = React.useState<'profile' | 'background' | null>(null);
  const [about, setAbout] = React.useState(false);
  const [said, setSaid] = React.useState<string | null>(null);
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  const [busy, setBusy] = React.useState(false);
  /* the list of their followers, or of those they follow, open over the page */
  const [peopleOpen, setPeopleOpen] = React.useState<'followers' | 'following' | null>(null);
  const official = byOpenFilm(name);
  /* the name its owner gave the page, OpenFilm's own too (it is an account its owner edits); else its @name */
  const shownName = profile?.displayName || makerName(name);
  const link = `https://openfilm.dev/@${name}`;
  const say = (text: string) => { setSaid(text); window.setTimeout(() => setSaid(null), 2400); };
  const copy = async (text: string, done: string) => { try { await navigator.clipboard.writeText(text); say(done); } catch { /* not copied */ } };
  const label = (k: CreatorKind) => t(`communityHome.creatorKind_${k}`);
  const likesOf = (r: CreatorResource) => (r.entry ? social.counts[r.entry]?.likes ?? 0 : 0);
  const ordered = (list: CreatorResource[]) => (sort === 'popular' ? [...list].sort((a, b) => likesOf(b) + (b.users ?? 0) - (likesOf(a) + (a.users ?? 0))) : list);
  const ofKind = (k: CreatorKind) => ordered(resources.filter((r) => r.kind === k));
  const likes = resources.reduce((sum, r) => sum + likesOf(r), 0);
  const follow = () => {
    if (!signedIn) { say(t('communityHome.followSignIn')); return; }
    setBusy(true);
    void onFollow(!following).catch((e) => say(e instanceof Error ? e.message : String(e))).finally(() => setBusy(false));
  };
  const links = (profile?.links ?? []).map((href) => ({ href, platform: platformOf(href) }));
  const bio = profile?.bio || (official ? t('communityHome.officialBio') : '');
  const background = backgroundOf(name, profile?.banner);
  const grid = (list: CreatorResource[]) => <div className={styles.resources}>{list.map((r) => <ResourceCard key={r.key} resource={r} />)}</div>;
  const count = (n: number, one: string, many: string) => (n === 1 ? t(one) : t(many).replace('{n}', compact(n, language)));
  if (reading) return <TutorialReader tutorial={reading} onBack={() => setReading(null)} />;
  return (
    <div className={styles.page} data-community-scroll="" data-creator-page={name}>
      <div className={styles.profile}>
        {/* their background: one OpenFilm draws; one's own changes it from here */}
        <BackgroundView background={background} className={styles.profileBand} data-creator-background={background}>
          {own && profile ? (
            <button type="button" className={styles.profileBandEdit} onClick={() => setEditing('background')} data-creator-change-background>
              <Paintbrush size={14} aria-hidden />{t('communityHome.backgroundChange')}
            </button>
          ) : null}
        </BackgroundView>
        <header className={styles.profileHead} aria-label={shownName}>
          <span className={styles.profilePicture}>
            {profile?.avatar ? <img src={profile.avatar} alt="" referrerPolicy="no-referrer" /> : <MakerMark name={name} size={128} />}
          </span>
          <div className={styles.profileInfo}>
            <h1 className={styles.makerName}>{shownName}{official ? <BadgeCheck size={22} strokeWidth={2} className={styles.makerTick} aria-label={t('communityHome.official')} /> : null}</h1>
            <p className={styles.profileMeta}>
              {profile || official ? <span data-creator-handle>@{name}</span> : <a href={`https://github.com/${name}`} target="_blank" rel="noreferrer">GitHub · {name}</a>}
              {profile?.pronouns ? <span>{profile.pronouns}</span> : null}
              {profile ? <button type="button" onClick={() => setPeopleOpen('followers')} data-creator-stat="followers">{count(profile.followers ?? 0, 'communityHome.followersOne', 'communityHome.followersMany')}</button> : null}
              {profile ? <button type="button" onClick={() => setPeopleOpen('following')} data-creator-stat="following">{count(profile.following ?? 0, 'communityHome.followingOne', 'communityHome.followingMany')}</button> : null}
              <span data-creator-stat="works">{count(resources.length, 'communityHome.worksOne', 'communityHome.worksMany')}</span>
              {likes ? <span data-creator-stat="likes">{count(likes, 'communityHome.likesOne', 'communityHome.likesMany')}</span> : null}
            </p>
            {profile?.headline ? <p className={styles.profileSignature} data-creator-signature>{profile.headline}</p> : null}
            {bio ? (
              <button type="button" className={styles.profileBio} onClick={() => setAbout(true)} title={t('communityHome.aboutOpen')}>
                <span>{bio}</span><b>{t('communityHome.aboutMore')}</b>
              </button>
            ) : own && profile && !profile.headline ? (
              <button type="button" className={styles.profileFill} onClick={() => setEditing('profile')}><Plus size={14} aria-hidden />{t('communityHome.profileFill')}</button>
            ) : null}
            {links.length ? (
              <ul className={styles.socialChips} aria-label={t('communityHome.sectionLinks')}>
                {links.slice(0, LINKS_SHOWN).map(({ href, platform }) => (
                  <li key={href}>
                    <a href={href} target="_blank" rel="noreferrer nofollow" title={href} className={styles.socialChip} data-social={platform.id}>
                      <SocialMark platform={platform} size={20} />
                      <span>{platform === WEBSITE ? linkWords(href) : platformName(platform, language)}</span>
                    </a>
                  </li>
                ))}
                {links.length > LINKS_SHOWN ? <li><button type="button" className={styles.socialChip} onClick={() => setAbout(true)}>{t('communityHome.linksMore').replace('{n}', String(links.length - LINKS_SHOWN))}</button></li> : null}
              </ul>
            ) : null}
            <div className={styles.makerActions}>
              {own && profile ? (
                <>
                  <button type="button" className={styles.makerEdit} disabled={editing !== null} onClick={() => setEditing('profile')} data-creator-edit>{t('communityHome.editProfile')}</button>
                  <button type="button" className={styles.makerEdit} onClick={() => showPluginsLine('publish')} data-creator-works>{t('communityHome.manageWorks')}</button>
                </>
              ) : profile ? (
                <button type="button" className={following ? styles.makerFollowing : styles.makerFollow} disabled={busy} onClick={follow} data-creator-follow={following ? 'on' : 'off'}>
                  {following ? <><Check size={14} aria-hidden />{t('communityHome.following')}</> : <><Plus size={15} strokeWidth={2.4} aria-hidden />{t('communityHome.follow')}</>}
                </button>
              ) : null}
            </div>
            {said ? <p role="status" className={styles.makerSaid}>{said}</p> : null}
          </div>
        </header>
        {resources.length ? (
          <div className={styles.profileTabs} role="tablist" aria-label={shownName}>
            <button type="button" role="tab" aria-selected={tab === 'all'} onClick={() => setTab('all')} data-creator-tab="all">
              {t('communityHome.profileAll')}<span>{compact(resources.length, language)}</span>
            </button>
            {kinds.length > 1 ? kinds.map((k) => (
              <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} data-creator-tab={k}>
                {label(k)}<span>{compact(ofKind(k).length, language)}</span>
              </button>
            )) : null}
            <span className={styles.profileTabsFill} />
            <div className={styles.profileSort} role="radiogroup" aria-label={t('communityHome.sort')}>
              {(['latest', 'popular'] as const).map((s) => <button key={s} type="button" role="radio" aria-checked={sort === s} onClick={() => setSort(s)} data-creator-sort={s}>{t(`communityHome.sort_${s}`)}</button>)}
            </div>
          </div>
        ) : null}
        <div className={styles.profileBody}>
          {!resources.length ? (
            own ? (
              <div className={styles.profileEmpty} data-creator-empty="own">
                <h2>{t('works.firstTitle')}</h2>
                <p>{t('works.firstNote')}</p>
                <div className={styles.profileEmptyKinds}>
                  {([['pack', Boxes], ['film', Clapperboard], ['tutorial', BookOpen], ['code', Puzzle]] as const).map(([k, Icon]) => (
                    <button key={k} type="button" onClick={() => askPublishKind(k)} data-publish-choice={k}><Icon size={18} aria-hidden /><b>{t(`works.choose_${k}`)}</b><span>{t(`works.choose_${k}Note`)}</span></button>
                  ))}
                </div>
              </div>
            ) : (
              <div className={styles.profileEmpty} data-creator-empty="other">
                <span className={styles.profileEmptyMark} aria-hidden><Clapperboard size={22} strokeWidth={1.6} /></span>
                <p>{t('communityHome.profileEmptyOther').replace('{name}', name)}</p>
              </div>
            )
          ) : tab !== 'all' || kinds.length === 1 ? grid(tab === 'all' ? ofKind(kinds[0]!) : ofKind(tab)) : kinds.map((k) => {
            const list = ofKind(k);
            return (
              <section key={k} className={styles.profileSection} data-creator-section={k}>
                <header>
                  <h2>{label(k)}<span>{compact(list.length, language)}</span></h2>
                  {list.length > SECTION_MAX ? <button type="button" onClick={() => setTab(k)}>{t('communityHome.seeAll')}<ChevronRight size={15} aria-hidden /></button> : null}
                </header>
                {grid(list.slice(0, SECTION_MAX))}
              </section>
            );
          })}
        </div>
      </div>
      {/* what one does with the page itself, in the bar at the top: share it, and more (About, a report) */}
      {slot && (profile || official) ? createPortal(
        <>
          <button type="button" className={styles.barButton} onClick={() => void copy(link, t('communityHome.profileLinkCopied'))} title={t('communityHome.shareProfile')} aria-label={t('communityHome.shareProfile')} data-creator-share>
            <Share2 size={15} strokeWidth={1.8} aria-hidden />
          </button>
          <button type="button" className={styles.barButton} aria-label={t('communityHome.more')} aria-haspopup="menu" data-creator-more
            onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.right, y: r.bottom + 6 }); }}>
            <Ellipsis size={16} aria-hidden />
          </button>
        </>, slot) : null}
      {editing && profile ? (
        <ProfileSettings profile={profile} choosing={editing === 'background'} onClose={() => setEditing(null)} onSave={(words) => onEdit(words)} onPicture={() => onPictured?.()} />
      ) : null}
      {about ? <AboutDialog name={name} shownName={shownName} profile={profile} bio={bio} links={links} works={resources.length} likes={likes} official={official} own={own}
        onClose={() => setAbout(false)} onCopy={() => void copy(link, t('communityHome.profileLinkCopied'))} /> : null}
      {peopleOpen && profile ? (
        <PeopleDialog name={name} shownName={shownName} counts={{ followers: profile.followers ?? 0, following: profile.following ?? 0 }} first={peopleOpen}
          onClose={(changed) => { setPeopleOpen(null); if (changed) onFollowsChanged?.(); }} />
      ) : null}
      {menu ? (
        <ContextMenu x={menu.x} y={menu.y} align="end" onClose={() => setMenu(null)} items={[
          { id: 'about', label: t('communityHome.aboutTitle').replace('{name}', shownName), icon: <Info size={15} />, onSelect: () => setAbout(true) },
          { id: 'link', label: t('communityHome.copyProfileLink'), icon: <Link2 size={15} />, onSelect: () => void copy(link, t('communityHome.profileLinkCopied')) },
          ...(!own && profile ? [{ id: 'rule', separator: true } as const, { id: 'report', label: t('communityHome.reportMaker'), icon: <Flag size={15} />, onSelect: () => { window.open(`mailto:support@openfilm.dev?subject=${encodeURIComponent(`Report @${name}`)}&body=${encodeURIComponent(link)}`); } }] : []),
        ]} />
      ) : null}
    </div>
  );
}

/**
 * About a maker, as YouTube's About is: all their words, every account elsewhere, then the page's facts (its address
 * to copy, followers, works, likes, where they are, when they joined), and sharing or reporting it.
 */
function AboutDialog({ name, shownName, profile, bio, links, works, likes, official, own, onClose, onCopy }: {
  name: string; shownName: string; profile: MakerProfile | null; bio: string; links: Array<{ href: string; platform: SocialPlatform }>;
  works: number; likes: number; official: boolean; own: boolean; onClose: () => void; onCopy: () => void;
}) {
  const t = useT();
  const language = useLanguage();
  React.useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose]);
  const joined = profile ? new Date(profile.since) : null;
  const facts = [
    { key: 'link', icon: Globe, text: `openfilm.dev/@${name}` },
    ...(profile ? [{ key: 'followers', icon: UserRound, text: t('communityHome.followersMany').replace('{n}', compact(profile.followers ?? 0, language)) }] : []),
    { key: 'works', icon: Clapperboard, text: t('communityHome.worksMany').replace('{n}', compact(works, language)) },
    { key: 'likes', icon: Heart, text: t('communityHome.likesMany').replace('{n}', compact(likes, language)) },
    ...(profile?.location ? [{ key: 'where', icon: MapPin, text: profile.location }] : []),
    ...(joined && Number.isFinite(joined.getTime()) ? [{ key: 'since', icon: CalendarDays, text: t('communityHome.joined').replace('{date}', joined.toLocaleDateString(language, { year: 'numeric', month: 'long' })) }] : []),
  ];
  return createPortal(
    <div className={styles.peopleBack} onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={t('communityHome.aboutTitle').replace('{name}', shownName)} className={styles.about} data-creator-about={name}>
        <header className={styles.aboutHead}>
          <h2>{t('communityHome.aboutTitle').replace('{name}', shownName)}</h2>
          <button type="button" onClick={onClose} aria-label={t('works.close')}><X size={18} aria-hidden /></button>
        </header>
        <div className={styles.aboutBody}>
          {bio ? <><h3>{t('communityHome.bio')}</h3><p className={styles.aboutBio}>{bio}</p></> : null}
          {links.length ? (
            <>
              <h3>{t('communityHome.sectionLinks')}</h3>
              <ul className={styles.aboutLinks}>
                {links.map(({ href, platform }) => (
                  <li key={href}><a href={href} target="_blank" rel="noreferrer nofollow"><SocialMark platform={platform} size={28} />
                    <span><b>{platformName(platform, language)}</b><span>{href.replace(/^https:\/\/(www\.)?/, '')}</span></span></a></li>
                ))}
              </ul>
            </>
          ) : null}
          <h3>{t('communityHome.aboutDetails')}</h3>
          <ul className={styles.aboutFacts}>
            {facts.map(({ key, icon: Icon, text }) => <li key={key}><Icon size={17} strokeWidth={1.7} aria-hidden /><span>{text}</span></li>)}
          </ul>
        </div>
        <footer className={styles.aboutFoot}>
          <button type="button" className={styles.makerEdit} onClick={onCopy}><Share2 size={14} aria-hidden />{t('communityHome.shareProfile')}</button>
          {!own && !official && profile ? <a className={styles.aboutReport} href={`mailto:support@openfilm.dev?subject=${encodeURIComponent(`Report @${name}`)}&body=${encodeURIComponent(`https://openfilm.dev/@${name}`)}`}><Flag size={14} aria-hidden />{t('communityHome.reportMaker')}</a> : null}
        </footer>
      </div>
    </div>,
    document.body,
  );
}

/**
 * Who follows a maker, and whom they follow, over their page: two tabs, the latest first, 50 at a time with the way to
 * more. Each person in a line (their picture, name, `@name`, what they do), opening their page; signed in, Follow or
 * Following at the right (none for the person themselves). `onClose(changed)`: whether someone was followed or not.
 */
function PeopleDialog({ name, shownName, counts, first, onClose }: {
  name: string; shownName: string; counts: { followers: number; following: number }; first: 'followers' | 'following';
  onClose: (changed: boolean) => void;
}) {
  const t = useT();
  const language = useLanguage();
  const [tab, setTab] = React.useState(first);
  const [lists, setLists] = React.useState<Partial<Record<'followers' | 'following', { people: CommunityPerson[]; next: string | null; signedIn: boolean } | 'failed'>>>({});
  const [busy, setBusy] = React.useState<string | null>(null);
  const [said, setSaid] = React.useState<string | null>(null);
  const changed = React.useRef(false);
  const read = React.useCallback((which: 'followers' | 'following', before: string | null = null) => {
    void shareApi.people(name, which, before).then((page) => setLists((now) => {
      const had = now[which];
      const people = before && had && had !== 'failed' ? [...had.people, ...page.people] : page.people;
      return { ...now, [which]: { ...page, people } };
    }), () => setLists((now) => ({ ...now, [which]: now[which] ?? 'failed' })));
  }, [name]);
  React.useEffect(() => { if (!lists[tab]) read(tab); }, [tab, lists, read]);
  const close = React.useCallback(() => onClose(changed.current), [onClose]);
  React.useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [close]);
  const list = lists[tab];
  const follow = (person: CommunityPerson) => {
    setBusy(person.name); setSaid(null);
    void shareApi.follow(person.name, !person.following).then((r) => {
      changed.current = true;
      setLists((now) => {
        const had = now[tab];
        if (!had || had === 'failed') return now;
        return { ...now, [tab]: { ...had, people: had.people.map((p) => (p.name === person.name ? { ...p, following: r.following ?? !person.following } : p)) } };
      });
    }, (e) => setSaid(e instanceof Error ? e.message : String(e))).finally(() => setBusy(null));
  };
  const open = (person: CommunityPerson) => { close(); showPluginsLine(`author:${person.name}`); };
  return createPortal(
    <div className={styles.peopleBack} onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div role="dialog" aria-modal="true" aria-label={shownName} className={styles.people} data-people-dialog={tab}>
        <header className={styles.peopleHead}>
          <h2>{shownName}</h2>
          <div className={styles.peopleTabs} role="tablist">
            {(['followers', 'following'] as const).map((which) => (
              <button key={which} type="button" role="tab" aria-selected={tab === which} onClick={() => setTab(which)} data-people-tab={which}>
                {t(which === 'followers' ? 'communityHome.peopleFollowers' : 'communityHome.peopleFollowing')}<span>{compact(counts[which], language)}</span>
              </button>
            ))}
          </div>
        </header>
        <div className={styles.peopleList}>
          {!list ? <p className={styles.peopleNote}>…</p>
            : list === 'failed' ? <p className={styles.peopleNote}>{t('communityHome.peopleFailed')}</p>
              : !list.people.length ? <p className={styles.peopleNote}>{t(tab === 'followers' ? 'communityHome.peopleNone' : 'communityHome.peopleNoneFollowing')}</p>
                : (
                  <ol>
                    {list.people.map((person) => (
                      <li key={person.name} className={styles.person}>
                        <button type="button" className={styles.personWho} onClick={() => open(person)} data-person={person.name}>
                          <span className={styles.personFace}>{person.avatar ? <img src={person.avatar} alt="" referrerPolicy="no-referrer" /> : <MakerMark name={person.name} size={40} />}</span>
                          <span className={styles.personWords}>
                            <b>{person.displayName || person.name}{person.self ? <small>{t('communityHome.peopleYou')}</small> : null}</b>
                            <span>@{person.name}{person.headline ? ` · ${person.headline}` : ''}</span>
                          </span>
                        </button>
                        {list.signedIn && !person.self ? (
                          <button type="button" className={person.following ? styles.makerFollowing : styles.makerFollow} disabled={busy === person.name} onClick={() => follow(person)} data-person-follow={person.following ? 'on' : 'off'}>
                            {person.following ? t('communityHome.following') : t('communityHome.follow')}
                          </button>
                        ) : null}
                      </li>
                    ))}
                  </ol>
                )}
          {list && list !== 'failed' && list.next ? <button type="button" className={styles.peopleMore} onClick={() => read(tab, list.next)}>{t('communityHome.peopleMore')}</button> : null}
          {said ? <p role="status" className={styles.peopleNote}>{said}</p> : null}
        </div>
      </div>
    </div>, document.body);
}

/**
 * One's own profile before there is one: signed out, the way to sign in; signed in, the page made here, with the name
 * people find them by (the one suggested, theirs to change) and the name shown. Where the Community cannot be asked
 * (`failed`): who they are, and why: `unavailable`, this OpenFilm's service has no Community (nothing to try again);
 * `offline`, OpenFilm was not reached (Try again).
 */
export function ProfileStart({ signedIn, failed = null, avatar, shownName, suggested, onSignIn, onMake, onRetry }: {
  signedIn: boolean; failed?: 'unavailable' | 'offline' | null; avatar?: string | null; shownName: string; suggested: string;
  onSignIn: () => void;
  onMake: (words: { name: string; displayName: string }) => Promise<void>;
  onRetry?: () => void;
}) {
  const t = useT();
  const [name, setName] = React.useState(suggested);
  const [displayName, setDisplayName] = React.useState(shownName);
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  React.useEffect(() => { setName((now) => now || suggested); }, [suggested]);
  const make = () => {
    setBusy(true); setProblem(null);
    void onMake({ name: name.trim(), displayName: displayName.trim() || name.trim() }).catch((e) => setProblem(e instanceof Error ? e.message : String(e))).finally(() => setBusy(false));
  };
  return (
    <div className={styles.page} data-community-scroll="" data-creator-page="">
      <div className={styles.profile}>
        <BackgroundView background={backgroundOf(name || shownName || 'openfilm')} className={styles.profileBand} aria-hidden />
        <header className={styles.profileHead}>
          <span className={styles.profilePicture}>
            {avatar ? <img src={avatar} alt="" referrerPolicy="no-referrer" /> : <span className={styles.profileBlank}><UserRound size={44} aria-hidden /></span>}
          </span>
          <div className={styles.profileInfo}>
            <h1 className={styles.makerName}>{failed ? shownName || t('communityHome.profile') : signedIn ? t('communityHome.makeProfileTitle') : t('communityHome.profile')}</h1>
            <p className={styles.makerBio}>{failed === 'unavailable' ? t('communityHome.profileUnavailable') : failed ? t('communityHome.profileOffline') : signedIn ? t('communityHome.makeProfileNote') : t('communityHome.profileSignedOut')}</p>
            {failed === 'unavailable' ? null : failed ? (
              <div className={styles.makerActions}><button type="button" className={styles.makerEdit} onClick={onRetry}>{t('communityHome.profileRetry')}</button></div>
            ) : signedIn ? (
              <div className={styles.makerEditor} data-profile-start>
                <label className={styles.makerField}><span>{t('assetDrawer.shareDisplayName')}</span><input value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={60} /></label>
                <label className={styles.makerField}><span>{t('communityHome.handle')}</span><span className={styles.makerAt}>@<input value={name} onChange={(e) => setName(nameTyped(e.target.value))} maxLength={30} spellCheck={false} /></span></label>
                {problem ? <p role="alert" className={styles.makerSaid}>{problem}</p> : null}
                <div className={styles.makerEditorActions}>
                  <button type="button" className={styles.makerFollow} disabled={busy || !name.trim()} onClick={make}>{t('communityHome.makeProfile')}</button>
                </div>
              </div>
            ) : (
              <div className={styles.makerActions}><button type="button" className={styles.makerFollow} onClick={onSignIn}>{t('appMenu.signIn')}</button></div>
            )}
          </div>
        </header>
      </div>
    </div>
  );
}

/** One's own page, written: the shown name, the @name, pronouns, what they do, where, a line, other pages. */
