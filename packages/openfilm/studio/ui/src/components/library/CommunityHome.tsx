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
import { ArrowLeft, ArrowRight, BadgeCheck, Bot, CalendarDays, Camera, Check, ChevronRight, Clapperboard, EllipsisVertical, Film, Flag, Heart, ImageOff, LayoutGrid, Link2, Loader2, MapPin, Pause, PenLine, Play, Plus, Rocket, Share2, SquareTerminal, Upload, UserRound, type LucideIcon } from 'lucide-react';
import { WEBSITE, linkWords, platformName, platformOf, type SocialPlatform } from '@/lib/social-links';
import { useLanguage, useT } from '@/i18n';
import { TUTORIALS, tutorialUrl, tutorialsApi, type CommunityTutorial, type CommunityTutorialRead, type Tutorial } from '@/lib/community-tutorials';
import { Markdown } from './Markdown';
import { ProfileSettings } from './ProfileSettings';
import { makerName, byOpenFilm } from '@/lib/library';
import type { Example } from '@/lib/project-sources';
import { askPublish, nameTyped, shareApi, worksApi, type CommunityPerson, type CommunityProfile, type CommunityProfileWords } from '@/lib/community-share';
import { openExample, showPluginsLine } from '@/lib/plugins-window';
import { createPortal } from 'react-dom';
import { useSocial } from '@/lib/community-social';
import { ContextMenu } from '../ContextMenu';
import { useSidePageLead } from '../SidePage';
import { CommunityPageHead } from '../CommunityFrame';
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
      <span className={styles.creatorBanner} aria-hidden />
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
  return (
    <div className={styles.page} data-community-scroll="" data-community-home="">
      <div className={styles.column}>
        {!searching && heroTiles.length ? <Hero tiles={heroTiles} /> : null}
        {lead}
        {status}
        {!searching ? (
          <Shelf title={t('communityHome.tutorials')} all={onTutorials}>
            <div className={styles.gridTutorials}>{TUTORIALS.map(tutorial => <TutorialCard key={tutorial.id} tutorial={tutorial} />)}</div>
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

/** The Tutorials place: OpenFilm's guides, then those the Community wrote, each opened here. */
export function TutorialsPage() {
  const t = useT();
  const [mine, setMine] = React.useState<CommunityTutorial[] | null>(null);
  const [open, setOpen] = React.useState<CommunityTutorial | null>(null);
  React.useEffect(() => { let live = true; void tutorialsApi.list().then((list) => { if (live) setMine(list); }, () => { if (live) setMine([]); }); return () => { live = false; }; }, []);
  if (open) return <TutorialReader tutorial={open} onBack={() => setOpen(null)} />;
  return (
    <div className={styles.page} data-community-scroll="" data-community-tutorials="">
      <div className={styles.column}>
        <CommunityPageHead title={t('communityHome.tutorials')} note={t('communityHome.tutorialsNote')} />
        <h3 className="mb-3 text-[15px] font-semibold text-[var(--text)]">{t('tutorial.fromOpenFilm')}</h3>
        <div className={styles.gridTutorialsWide}>{TUTORIALS.map(tutorial => <TutorialCard key={tutorial.id} tutorial={tutorial} />)}</div>
        <h3 className="mb-3 mt-10 text-[15px] font-semibold text-[var(--text)]">{t('tutorial.fromCommunity')}</h3>
        {mine === null ? null : mine.length ? (
          <div className={styles.gridTutorialsWide}>{mine.map((tutorial) => <CommunityTutorialCard key={`${tutorial.owner}/${tutorial.name}`} tutorial={tutorial} onOpen={() => setOpen(tutorial)} />)}</div>
        ) : <p className="text-[14px] text-[var(--text-faint)]">{t('tutorial.none')}</p>}
      </div>
    </div>
  );
}

/** A tutorial the Community wrote: its cover, its title, whose it is and how long. */
function CommunityTutorialCard({ tutorial, onOpen }: { tutorial: CommunityTutorial; onOpen: () => void }) {
  const t = useT();
  return (
    <button type="button" className={styles.tutorial} onClick={onOpen} data-community-tutorial={`${tutorial.owner}/${tutorial.name}`}>
      <span className={styles.tutorialFrame}>
        <img src={tutorialsApi.cover(tutorial)} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
      </span>
      <span className={styles.caption}>
        <span className={styles.title}>{tutorial.title}</span>
        <span className={styles.meta}>
          <span>@{tutorial.owner}</span>{byOpenFilm(tutorial.owner) ? <BadgeCheck size={12} strokeWidth={2} aria-label={t('communityHome.official')} /> : null}
          <span aria-hidden>·</span><span>{t('tutorial.chars').replace('{n}', tutorial.length.toLocaleString())}</span>
        </span>
      </span>
    </button>
  );
}

/** A tutorial opened: its cover, title, whose it is, its Markdown with its own pictures, and the film it goes with. */
function TutorialReader({ tutorial, onBack }: { tutorial: CommunityTutorial; onBack: () => void }) {
  const t = useT();
  const [read, setRead] = React.useState<CommunityTutorialRead | null | 'failed'>(null);
  React.useEffect(() => { let live = true; void tutorialsApi.read(tutorial.owner, tutorial.name).then((r) => { if (live) setRead(r); }, () => { if (live) setRead('failed'); }); return () => { live = false; }; }, [tutorial.owner, tutorial.name]);
  const pictures = React.useMemo(() => new Map((read && read !== 'failed' ? read.pictures : []).map((p) => [p.path.toLowerCase(), p.url])), [read]);
  const film = tutorial.film?.replace(/^example:/, '');
  return (
    <div className={styles.page} data-community-scroll="" data-community-tutorial-read={`${tutorial.owner}/${tutorial.name}`}>
      <div className={`${styles.column} max-w-[760px]`}>
        <button type="button" onClick={onBack} className="mb-4 inline-flex items-center gap-1.5 text-[13.5px] text-[var(--text-muted)] hover:text-[var(--text)]"><ArrowLeft size={15} aria-hidden />{t('tutorial.back')}</button>
        <img src={tutorialsApi.cover(tutorial)} alt="" className="mb-5 aspect-video w-full rounded-[12px] object-cover" />
        <h2 className="text-[28px] font-semibold leading-tight text-[var(--text)]">{tutorial.title}</h2>
        <p className="mt-2 text-[14px] text-[var(--text-muted)]">{tutorial.description}</p>
        <p className="mt-2 flex items-center gap-1.5 text-[13px] text-[var(--text-faint)]">
          <button type="button" onClick={() => showPluginsLine(`author:${tutorial.owner}`)} className="hover:text-[var(--text)]">@{tutorial.owner}</button>
          <span aria-hidden>·</span><span>{tutorial.license === 'CC-BY-4.0' ? 'CC BY 4.0' : 'CC0'}</span>
          {film ? <><span aria-hidden>·</span><button type="button" onClick={() => openExample(film)} className="text-[var(--accent)] hover:underline">{t('tutorial.openFilm')}</button></> : null}
        </p>
        <div className="mt-6">
          {read === null ? <p className="text-[var(--text-faint)]">…</p> : read === 'failed' ? <p role="alert" className="text-[var(--warn)]">{t('tutorial.readFailed')}</p>
            : <Markdown text={read.body} picture={(path) => pictures.get(path.toLowerCase()) ?? null} />}
        </div>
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

/* the bands a profile may have at its top, OpenFilm's (the Community's COMMUNITY_BANNERS), when it has no picture
   of its own there: each a light from a corner over two or three deep colours, dim enough for the page round it */
const LIGHT = 'radial-gradient(120% 160% at 88% -10%, rgba(255,255,255,.16), transparent 52%)';
export const BANNERS = {
  dusk: `${LIGHT}, linear-gradient(115deg, #3f2357, #24306a 55%, #121b3a)`,
  ember: `${LIGHT}, linear-gradient(115deg, #7a3418, #4a2014 55%, #1f0e0a)`,
  forest: `${LIGHT}, linear-gradient(115deg, #2b5a3c, #183a28 55%, #0b1d14)`,
  ocean: `${LIGHT}, linear-gradient(115deg, #155a6e, #0f3a52 55%, #081a2a)`,
  sand: `${LIGHT}, linear-gradient(115deg, #7a6236, #4c3d22 55%, #211a10)`,
  rose: `${LIGHT}, linear-gradient(115deg, #7a2c4e, #4a1c34 55%, #200c17)`,
  slate: `${LIGHT}, linear-gradient(115deg, #3c4350, #262b34 55%, #13161b)`,
  aurora: `${LIGHT}, linear-gradient(115deg, #13675e, #1e4a78 50%, #4a2f7a)`,
} as const;
export type Banner = keyof typeof BANNERS;
export const BANNER_NAMES = Object.keys(BANNERS) as Banner[];
/* the band chosen, else the one the name picks */
export function bannerOf(name: string, chosen?: string | null): Banner {
  if (chosen && chosen in BANNERS) return chosen as Banner;
  let hash = 0;
  for (const c of name) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  return BANNER_NAMES[hash % BANNER_NAMES.length]!;
}

/* how many of a sort the page shows under All before "See all" */
const SECTION_MAX = 8;

/**
 * A maker's page, laid out as a creator's page on a social site is, from the top down: their cover (a picture of their
 * own, or a band of OpenFilm's), their picture over its edge with what one does there at the right (one's own: Edit
 * profile and Manage works; another's: Follow; More: their link, a report); who they are (their name, `@name` and
 * pronouns), their line (a signature), their words, their accounts elsewhere as chips (小红书, YouTube…), where they
 * are and since when; how many works, followers, following and likes; then tabs: All, and each sort of work they have
 * (packs, films, tutorials, plugins, skills, things shared alone). All shows each sort as its own section, the first
 * few and the way to the rest. A pack is one work (what it holds is its own page). One's own page edits itself in a
 * window (ProfileSettings); its cover changes from the cover itself. The account's number inside OpenFilm is never
 * shown. OpenFilm's own page has its tick; a GitHub author with no account here, their GitHub.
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
  /** one's own page: its picture or cover was changed (saved already): read the page again */
  onPictured?: () => void;
  /** someone was followed or not from their followers' list: the counts are read again */
  onFollowsChanged?: () => void;
}) {
  const t = useT();
  const language = useLanguage();
  const social = useSocial();
  /* their tutorials, read from the Community's; one opened here, over the page */
  const [tutorials, setTutorials] = React.useState<CommunityTutorial[]>([]);
  const [reading, setReading] = React.useState<CommunityTutorial | null>(null);
  React.useEffect(() => {
    let live = true;
    void tutorialsApi.list().then((list) => { if (live) setTutorials(list.filter((x) => x.owner.toLowerCase() === name.toLowerCase())); }, () => {});
    return () => { live = false; };
  }, [name]);
  const resources = React.useMemo(() => [...given, ...tutorials.map((x): CreatorResource => ({
    key: `tutorial:${x.owner}/${x.name}`, kind: 'tutorials', title: x.title, meta: t('tutorial.chars').replace('{n}', x.length.toLocaleString(language)),
    entry: `tutorial:${x.owner}/${x.name}`.toLowerCase(), cover: () => <img src={tutorialsApi.cover(x)} alt="" loading="lazy" />, onOpen: () => setReading(x),
  }))], [given, tutorials, t, language]);
  const kinds = CREATOR_KINDS.filter((k) => resources.some((r) => r.kind === k));
  const [tab, setTab] = React.useState<CreatorKind | 'all'>('all');
  const [editing, setEditing] = React.useState(false);
  const [said, setSaid] = React.useState<string | null>(null);
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [covering, setCovering] = React.useState(false);
  const coverInput = React.useRef<HTMLInputElement>(null);
  /* the list of their followers, or of those they follow, open over the page */
  const [peopleOpen, setPeopleOpen] = React.useState<'followers' | 'following' | null>(null);
  const official = byOpenFilm(name);
  const shownName = official ? 'OpenFilm' : profile?.displayName || makerName(name);
  const joined = profile ? new Date(profile.since) : null;
  const say = (text: string) => { setSaid(text); window.setTimeout(() => setSaid(null), 2400); };
  const copy = async (text: string, done: string) => { try { await navigator.clipboard.writeText(text); say(done); } catch { /* not copied */ } };
  const label = (k: CreatorKind) => t(`communityHome.creatorKind_${k}`);
  const ofKind = (k: CreatorKind) => resources.filter((r) => r.kind === k);
  const likes = resources.reduce((sum, r) => sum + (r.entry ? social.counts[r.entry]?.likes ?? 0 : 0), 0);
  const follow = () => {
    if (!signedIn) { say(t('communityHome.followSignIn')); return; }
    setBusy(true);
    void onFollow(!following).catch((e) => say(e instanceof Error ? e.message : String(e))).finally(() => setBusy(false));
  };
  const coverPicked = (file: File | undefined) => {
    if (!file) return;
    setCovering(true);
    void worksApi.setCover(file).then(() => onPictured?.(), (e) => say(e instanceof Error ? e.message : String(e))).finally(() => setCovering(false));
  };
  const facts = [
    profile?.location ? { key: 'where', icon: MapPin, text: profile.location } : null,
    joined && Number.isFinite(joined.getTime()) ? { key: 'since', icon: CalendarDays, text: t('communityHome.memberSince').replace('{year}', String(joined.getFullYear())) } : null,
  ].filter((f): f is { key: string; icon: LucideIcon; text: string } => Boolean(f));
  const stats = [
    { key: 'works', n: resources.length, label: t('communityHome.statWorks') },
    ...(profile ? [
      { key: 'followers', n: profile.followers ?? 0, label: t('communityHome.followers') },
      { key: 'following', n: profile.following ?? 0, label: t('communityHome.followingCount') },
    ] : []),
    { key: 'likes', n: likes, label: t('social.likes') },
  ];
  const links = (profile?.links ?? []).map((href) => ({ href, platform: platformOf(href) }));
  const grid = (list: CreatorResource[]) => <div className={styles.resources}>{list.map((r) => <ResourceCard key={r.key} resource={r} />)}</div>;
  const bio = profile?.bio || (official ? t('communityHome.officialBio') : '');
  if (reading) return <TutorialReader tutorial={reading} onBack={() => setReading(null)} />;
  return (
    <div className={styles.page} data-community-scroll="" data-creator-page={name}>
      <div className={styles.profile}>
        {/* the cover: their picture, else a band */}
        <div className={styles.profileBand} style={profile?.cover ? undefined : { background: BANNERS[bannerOf(name, profile?.banner)] }} data-creator-cover={profile?.cover ? 'picture' : 'band'}>
          {profile?.cover ? <img src={profile.cover} alt="" referrerPolicy="no-referrer" /> : null}
          {own && profile ? (
            <button type="button" className={styles.profileBandEdit} disabled={covering} onClick={() => coverInput.current?.click()} data-creator-cover-change>
              {covering ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Camera size={14} aria-hidden />}{covering ? t('communityHome.coverBusy') : t('communityHome.coverChange')}
            </button>
          ) : null}
          <input ref={coverInput} type="file" accept="image/*" hidden onChange={(e) => { coverPicked(e.currentTarget.files?.[0]); e.currentTarget.value = ''; }} />
        </div>
        <header className={styles.profileHead} aria-label={shownName}>
          <div className={styles.profileHeadRow}>
            <span className={styles.profilePicture}>
              {profile?.avatar ? <img src={profile.avatar} alt="" referrerPolicy="no-referrer" /> : <MakerMark name={name} size={112} />}
            </span>
            <div className={styles.makerActions}>
              {own && profile ? (
                <>
                  <button type="button" className={styles.makerEdit} disabled={editing} onClick={() => setEditing(true)} data-creator-edit><PenLine size={14} aria-hidden />{t('communityHome.editProfile')}</button>
                  <button type="button" className={styles.makerEdit} onClick={() => showPluginsLine('publish')} data-creator-works><LayoutGrid size={14} aria-hidden />{t('communityHome.manageWorks')}</button>
                </>
              ) : profile ? (
                <button type="button" className={following ? styles.makerFollowing : styles.makerFollow} disabled={busy} onClick={follow} data-creator-follow={following ? 'on' : 'off'}>
                  {following ? <><Check size={14} aria-hidden />{t('communityHome.following')}</> : <><Plus size={15} strokeWidth={2.4} aria-hidden />{t('communityHome.follow')}</>}
                </button>
              ) : null}
              <button type="button" className={styles.makerMore} aria-label={t('communityHome.more')} aria-haspopup="menu"
                onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.right, y: r.bottom + 4 }); }}>
                <EllipsisVertical size={16} aria-hidden />
              </button>
            </div>
          </div>
          {editing && profile ? (
            <ProfileSettings profile={profile} onClose={() => setEditing(false)} onSave={(words) => onEdit(words)} onPicture={() => onPictured?.()} />
          ) : null}
          <h1 className={styles.makerName}>{shownName}{official ? <BadgeCheck size={22} strokeWidth={2} className={styles.makerTick} aria-label={t('communityHome.official')} /> : null}</h1>
          <p className={styles.makerHandle}>
            {profile || official ? <span data-creator-handle>@{name}</span> : <a href={`https://github.com/${name}`} target="_blank" rel="noreferrer">GitHub · {name}</a>}
            {profile?.pronouns ? <><span aria-hidden>·</span><span>{profile.pronouns}</span></> : null}
          </p>
          {profile?.headline ? <p className={styles.profileSignature} data-creator-signature>{profile.headline}</p> : null}
          {bio ? <p className={styles.makerBio}>{bio}</p> : own && profile && !profile.headline ? (
            <button type="button" className={styles.profileFill} onClick={() => setEditing(true)}><Plus size={14} aria-hidden />{t('communityHome.profileFill')}</button>
          ) : null}
          {links.length ? (
            <ul className={styles.socialChips} aria-label={t('communityHome.sectionLinks')}>
              {links.map(({ href, platform }) => (
                <li key={href}>
                  <a href={href} target="_blank" rel="noreferrer nofollow" title={href} className={styles.socialChip} data-social={platform.id}>
                    <SocialMark platform={platform} size={20} />
                    <span>{platform === WEBSITE ? linkWords(href) : platformName(platform, language)}</span>
                  </a>
                </li>
              ))}
            </ul>
          ) : null}
          {facts.length ? (
            <ul className={styles.profileFacts}>
              {facts.map(({ key, icon: Icon, text }) => <li key={key}><Icon size={15} aria-hidden /><span>{text}</span></li>)}
            </ul>
          ) : null}
          <dl className={styles.profileStats}>
            {stats.map((stat) => (stat.key === 'followers' || stat.key === 'following') && profile ? (
              <div key={stat.key} data-creator-stat={stat.key}>
                <dd><button type="button" className={styles.profileStatLink} onClick={() => setPeopleOpen(stat.key as 'followers' | 'following')}>
                  <b>{compact(stat.n, language)}</b><span>{stat.label}</span>
                </button></dd>
              </div>
            ) : <div key={stat.key} data-creator-stat={stat.key}><dd>{compact(stat.n, language)}</dd><dt>{stat.label}</dt></div>)}
          </dl>
          {said ? <p role="status" className={styles.makerSaid}>{said}</p> : null}
        </header>
        <div className={styles.profileTabs} role="tablist" aria-label={shownName}>
          <button type="button" role="tab" aria-selected={tab === 'all'} onClick={() => setTab('all')} data-creator-tab="all">
            {t('communityHome.profileAll')}<span>{compact(resources.length, language)}</span>
          </button>
          {kinds.map((k) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} data-creator-tab={k}>
              {label(k)}<span>{compact(ofKind(k).length, language)}</span>
            </button>
          ))}
          {/* one's own page: sharing something new, at the end of the tabs */}
          {own ? <button type="button" className={styles.profilePublish} onClick={() => askPublish()} data-creator-publish><Upload size={14} strokeWidth={2} aria-hidden />{t('communityHome.publishShort')}</button> : null}
        </div>
        <div className={styles.profileBody}>
          {!resources.length ? (
            <div className={styles.profileEmpty}>
              <span className={styles.profileEmptyMark} aria-hidden><Clapperboard size={22} strokeWidth={1.6} /></span>
              <p>{own ? t('communityHome.profileEmptyOwn') : t('communityHome.profileEmptyOther').replace('{name}', name)}</p>
              {own ? <button type="button" className={styles.makerFollow} onClick={() => askPublish()}><Upload size={14} strokeWidth={2} aria-hidden />{t('communityHome.publishFirst')}</button> : null}
            </div>
          ) : tab !== 'all' ? grid(ofKind(tab)) : kinds.map((k) => {
            const list = ofKind(k);
            return (
              <section key={k} className={styles.profileSection} data-creator-section={k}>
                <header>
                  <h2>{label(k)}<span>{compact(list.length, language)}</span></h2>
                  {list.length > SECTION_MAX && kinds.length > 1 ? <button type="button" onClick={() => setTab(k)}>{t('communityHome.seeAll')}<ChevronRight size={15} aria-hidden /></button> : null}
                </header>
                {grid(kinds.length > 1 ? list.slice(0, SECTION_MAX) : list)}
              </section>
            );
          })}
        </div>
      </div>
      {peopleOpen && profile ? (
        <PeopleDialog name={name} shownName={shownName} counts={{ followers: profile.followers ?? 0, following: profile.following ?? 0 }} first={peopleOpen}
          onClose={(changed) => { setPeopleOpen(null); if (changed) onFollowsChanged?.(); }} />
      ) : null}
      {menu ? (
        <ContextMenu x={menu.x} y={menu.y} align="end" onClose={() => setMenu(null)} items={[
          ...(profile ? [{ id: 'link', label: t('communityHome.copyProfileLink'), icon: <Link2 size={15} />, onSelect: () => void copy(`https://openfilm.dev/@${name}`, t('communityHome.profileLinkCopied')) }] : []),
          ...(own && profile?.cover ? [{ id: 'uncover', label: t('communityHome.coverRemove'), icon: <ImageOff size={15} />, onSelect: () => { void worksApi.removeCover().then(() => onPictured?.(), (e) => say(e instanceof Error ? e.message : String(e))); } }] : []),
          ...(!own && profile ? [{ id: 'report', label: t('communityHome.reportMaker'), icon: <Flag size={15} />, onSelect: () => { window.open(`mailto:support@openfilm.dev?subject=${encodeURIComponent(`Report @${name}`)}&body=${encodeURIComponent(`https://openfilm.dev/@${name}`)}`); } }] : []),
        ]} />
      ) : null}
    </div>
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
        <div className={styles.profileBand} style={{ background: BANNERS[bannerOf(name || shownName || 'openfilm')] }} aria-hidden />
        <header className={styles.profileHead}>
          <div className={styles.profileHeadRow}>
            <span className={styles.profilePicture}>
              {avatar ? <img src={avatar} alt="" referrerPolicy="no-referrer" /> : <span className={styles.profileBlank}><UserRound size={44} aria-hidden /></span>}
            </span>
          </div>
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
        </header>
      </div>
    </div>
  );
}

/** One's own page, written: the shown name, the @name, pronouns, what they do, where, a line, other pages. */
