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
import { ArrowLeft, ArrowUpDown, ArrowRight, BadgeCheck, Bookmark, Bot, Boxes, Building2, CalendarDays, ChevronRight, Clapperboard, Copy, Ellipsis, Film, Flag, Globe, Heart, Info, Link2, MapPin, MessageCircle, Paintbrush, Pause, PenLine, Play, Plus, Puzzle, Rocket, Shapes, Share2, Sparkles, SquareTerminal, Upload, UserRound, X, type LucideIcon } from 'lucide-react';
import { WEBSITE, contactId, linkWords, platformName, platformOf, type SocialPlatform } from '@/lib/social-links';
import { Toast, useToast } from '../Toast';
import { SocialIcons, SocialMark, useLeave } from './SocialLinks';
import { useLanguage, useT } from '@/i18n';
import { TUTORIALS, guideBySub, guideFromLink, guideSub, readGuide, tutorialsApi, type CommunityTutorial, type CommunityTutorialRead, type Tutorial } from '@/lib/community-tutorials';
import { GuidePage } from './GuidePage';
import { workUrl } from '@/lib/work-links';
import { ProfileSettings } from './ProfileSettings';
import { makerName, byOpenFilm } from '@/lib/library';
import { askPublishKind, nameTyped, shareApi, type CommunityPerson, type CommunityProfile, type CommunityProfileWords } from '@/lib/community-share';
import { showPluginsLine, usePluginsWindow } from '@/lib/plugins-window';
import { seenExamples, sourcesApi, type Example } from '@/lib/project-sources';
import { createPortal } from 'react-dom';
import { useSocial } from '@/lib/community-social';
import { cached, readCached, setCached } from '@/lib/community-cache';
import { SaidIn } from './CommunitySocial';
import { ContextMenu } from '../ContextMenu';
import { backgroundCss, backgroundOf } from '@/lib/profile-backgrounds';
import { BackgroundView } from './ProfileBackgrounds';
import { SidePageMenuButton, useSidePageLead } from '../SidePage';
import { CommunityPageHead } from '../CommunityFrame';
import { BenchmarkPanel } from './ModelBenchmark';
import { ReportButton, ReportDialog } from './ReportDialog';
import styles from './CommunityHome.module.css';

export interface HeroTile { key: string; label: string; picture: React.ReactNode; onOpen: () => void }
export interface PanelPlugin { key: string; title: string; mark: React.ReactNode }

/** A shelf's head: its name, the way to all of it in the name itself, a word after it. */
export function Shelf({ title, note, all, children }: { title: string; note?: string | undefined; all?: (() => void) | undefined; children: React.ReactNode }) {
  const t = useT();
  /* as a community's home names its shelves: the name large, what it is beside it, the way to all of it at the right */
  return (
    <section className={styles.shelf} data-community-shelf={title}>
      <header>
        <h2>{title}</h2>
        {note ? <p>{note}</p> : null}
        {all ? <button type="button" className={styles.shelfAll} onClick={all}>{t('communityHome.seeAll')}<ChevronRight size={14} strokeWidth={2} aria-hidden /></button> : null}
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
  const t = useT();
  if (!owner) return null;
  return (
    <span className={styles.byline}>
      <MakerMark name={owner} />
      <span className={styles.ellipsis}>{makerName(owner)}</span>
      {byOpenFilm(owner) ? <span title={t('communityHome.officialTitle')} className="inline-flex"><BadgeCheck size={12} strokeWidth={2} aria-label={t('communityHome.officialTitle')} className={styles.tick} /></span> : null}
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

/* each tutorial's mark on its picture */
const TUTORIAL_ICON: Record<Tutorial['id'], LucideIcon> = { quickstart: Rocket, intro: Clapperboard, studio: Film, manual: Bot, cli: SquareTerminal, sharing: Share2, skills: PenLine };

/** An official guide's picture: its mark on a stage of its colour, its number in the corner (filling where it is put). */
export function TutorialArt({ tutorial }: { tutorial: Tutorial }) {
  const Icon = TUTORIAL_ICON[tutorial.id];
  return (
    <span className={styles.cover} style={{ '--accent': tutorial.accent } as React.CSSProperties} aria-hidden data-guide-art="">
      <span className={styles.coverRings} />
      <span className={styles.coverTile}><Icon size={28} strokeWidth={1.8} /></span>
      <span className={styles.coverNum}>{String(TUTORIALS.indexOf(tutorial) + 1).padStart(2, '0')}</span>
    </span>
  );
}

/** An official guide entry that opens in the Community reader. */
export function TutorialCard({ tutorial }: { tutorial: Tutorial }) {
  const t = useT();
  const body = (
    <>
      <span className={styles.tutorialFrame}><TutorialArt tutorial={tutorial} /></span>
      <span className={styles.caption}>
        <span className={styles.title}>{t(`communityHome.tutorial_${tutorial.id}_title`)}</span>
        <span className={styles.meta}>
          <span className={styles.level}>{t(tutorial.level === 'start' ? 'communityHome.levelStart' : 'communityHome.levelAdvanced')}</span>
          <span>{t('communityHome.tutorialKind')}</span>
        </span>
      </span>
    </>
  );
  return (
    <button type="button" className={styles.tutorial} onClick={() => showPluginsLine('tutorials', guideSub(tutorial.id))}
      data-community-tutorial={tutorial.id}>{body}</button>
  );
}

/** Someone who shares their work: their mark large, their name, how many things of theirs are here, the way to them. */
export function CreatorCard({ name, count, onOpen }: { name: string; count: number; onOpen: () => void }) {
  const t = useT();
  return (
    <div className={styles.creator} data-community-creator={name} style={{ '--hue': hueOf(name) } as React.CSSProperties}>
      <span className={styles.creatorBanner} style={backgroundCss(backgroundOf(name))} aria-hidden />
      <span className={styles.creatorMark}><MakerMark name={name} size={52} /></span>
      <span className={styles.creatorName}>{makerName(name)}{byOpenFilm(name) ? <span title={t('communityHome.officialTitle')} className="inline-flex"><BadgeCheck size={13} strokeWidth={2} aria-label={t('communityHome.officialTitle')} className={styles.tick} /></span> : null}</span>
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
  packs, onPacks, stickers, track, panelPlugins, onAssets, onMusic, makers, onMaker, onMakers, onTutorials, onBenchmark, onPublish, results }: {
  /** words were typed in the search: what matches, without the banner and the panels */
  searching: boolean;
  status?: React.ReactNode;
  heroTiles: readonly HeroTile[];
  films: readonly Example[]; filmKind: (film: Example) => string; onFilm: (film: Example) => void; onFilms: () => void;
  /** the shelves a maintainer picked, each its name, its word and its cards */
  picked: ReadonlyArray<{ id: string; title: string; note?: string | undefined; cards: React.ReactNode[] }>;
  skills: readonly React.ReactNode[]; onSkills: () => void;
  plugins: readonly React.ReactNode[]; onPlugins: () => void;
  /** packs of assets to get (templates first), as cards */
  packs: readonly React.ReactNode[]; onPacks: () => void;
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
        {/* what a maintainer picked first (the Community's featured.json), then the films, as a community's home opens
            on its makers' work */}
        {picked.map(shelf => (
          <Shelf key={shelf.id} title={shelf.title} note={shelf.note}>
            <div className={styles.gridCards} data-featured-shelf={shelf.id}>{shelf.cards}</div>
          </Shelf>
        ))}
        {films.length ? (
          <Shelf title={t('communityHome.films')} all={onFilms}>
            <div className={styles.gridFilms}>{films.map(film => <FilmCard key={film.id} film={film} kind={filmKind(film)} onOpen={() => onFilm(film)} />)}</div>
          </Shelf>
        ) : null}
        {/* plugins of every kind (editors, connectors, service providers, models) and skills: rows, as Figma lists them */}
        {plugins.length ? <Shelf title={t('assetDrawer.tab_plugins')} note={t('communityHome.pluginsNote')} all={onPlugins}><div className={styles.gridRows}>{plugins}</div></Shelf> : null}
        {skills.length ? <Shelf title={t('assetDrawer.tab_skills')} note={t('communityHome.skillsNote')} all={onSkills}><div className={styles.gridRows}>{skills}</div></Shelf> : null}
        {/* OpenFilm's guides: one row of them (the Tutorials place has all) */}
        {!searching ? (
          <Shelf title={t('communityHome.tutorials')} note={t('communityHome.tutorialsShort')} all={onTutorials}>
            <div className={styles.gridTutorialsRow}>{TUTORIALS.slice(0, 4).map(tutorial => <TutorialCard key={tutorial.id} tutorial={tutorial} />)}</div>
          </Shelf>
        ) : null}
        {packs.length ? <Shelf title={t('communityHome.assets')} note={t('communityHome.assetsNote')} all={onPacks}><div className={styles.gridCards}>{packs}</div></Shelf> : null}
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

/** Official guides and existing links to community-authored documents share this route. */
export function TutorialsPage() {
  const t = useT();
  const win = usePluginsWindow();
  const sub = win.line === 'tutorials' ? win.sub : null;
  const guide = guideBySub(sub);
  const asked = guide ? null : sub;
  const [docs, setDocs] = React.useState<CommunityTutorial[] | null>(null);
  React.useEffect(() => {
    let live = true;
    void tutorialsApi.list().then((list) => { if (live) setDocs(list); }, () => { if (live) setDocs([]); });
    return () => { live = false; };
  }, []);
  if (guide) return <GuideReader key={guide.id} guide={guide} />;
  const open = asked && docs ? docs.find((d) => `${d.owner}/${d.name}` === asked) ?? null : null;
  if (open) return <TutorialReader key={asked} tutorial={open} />;
  /* the notes asked for, being found: nothing shown for that moment rather than the guides */
  if (asked && docs === null) return <div className={styles.page} data-community-scroll="" />;
  return (
    <div className={styles.page} data-community-scroll="" data-community-tutorials="">
      <div className={styles.column}>
        <CommunityPageHead title={t('communityHome.tutorials')} note={t('communityHome.tutorialsNote')} />
        <div className={styles.gridTutorialsWide}>
          {TUTORIALS.map(tutorial => <TutorialCard key={tutorial.id} tutorial={tutorial} />)}
          {docs?.filter(tutorial => !tutorial.film).map(tutorial => {
            const id = `${tutorial.owner}/${tutorial.name}`;
            return (
              <button type="button" key={id} className={styles.tutorial} onClick={() => showPluginsLine('tutorials', id)}>
                <span className={styles.tutorialFrame}><img className={styles.guideThumbnail} src={tutorialsApi.cover(tutorial)} alt="" loading="lazy" /></span>
                <span className={styles.caption}>
                  <span className={styles.title}><SaidIn words={tutorial.words} field="title" text={tutorial.title} /></span>
                  <span className={styles.meta}><Byline owner={tutorial.owner} /></span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function introFilm(catalog: readonly Example[] | null) {
  return catalog?.find(item => item.id === 'openfilm-intro' || item.id.endsWith('.openfilm-intro')) ?? null;
}

/* the languages openfilm.dev's guides are written in besides English, by its own folder names */
const GUIDE_SITE: Partial<Record<string, string>> = { 'zh-CN': 'zh', ja: 'ja', ko: 'ko', es: 'es' };

/** One of OpenFilm's own guides, read in the app (library/GuidePage): the film it makes, its steps, the guides around it. */
function GuideReader({ guide }: { guide: Tutorial }) {
  const t = useT();
  const language = useLanguage();
  const [read, setRead] = React.useState<Awaited<ReturnType<typeof readGuide>> | 'failed' | null>(null);
  React.useEffect(() => {
    let live = true;
    setRead(null);
    void readGuide(guide, language).then(
      result => { if (live) setRead(result); },
      () => { if (live) setRead('failed'); },
    );
    return () => { live = false; };
  }, [guide, language]);
  /* the film it makes: OpenFilm's introduction for the first guide */
  const [film, setFilm] = React.useState(() => (guide.id === 'intro' ? introFilm(seenExamples()) : null));
  React.useEffect(() => {
    if (guide.id !== 'intro' || film) return undefined;
    let live = true;
    void sourcesApi.examples().then(list => { if (live) setFilm(introFilm(list)); });
    return () => { live = false; };
  }, [guide.id, film]);
  const at = TUTORIALS.indexOf(guide);
  const neighbour = (other: Tutorial | undefined) => other ? {
    title: t(`communityHome.tutorial_${other.id}_title`), picture: <TutorialArt tutorial={other} />,
    onOpen: () => showPluginsLine('tutorials', guideSub(other.id)),
  } : null;
  const site = GUIDE_SITE[language];
  return (
    <GuidePage key={guide.id} id={guide.id} kind={t('guidePage.kind')} level={t(guide.level === 'start' ? 'communityHome.levelStart' : 'communityHome.levelAdvanced')}
      title={t(`communityHome.tutorial_${guide.id}_title`)} lede={t(`guidePage.lede_${guide.id}`)} owner="openfilm"
      languageNote={read && read !== 'failed' && read.language !== language ? t('communityHome.guideEnglish') : null}
      read={read === 'failed' ? 'failed' : read ? { body: read.body, language: read.language } : null}
      documentLink={href => {
        const next = guideFromLink(href);
        if (next) return { href: `https://openfilm.dev/docs/${next.path}`, onOpen: () => showPluginsLine('tutorials', guideSub(next.id)) };
        return /^\/(?![\/\\])/.test(href) ? { href: `https://openfilm.dev${href}` } : undefined;
      }}
      film={film ? { id: film.id, title: film.title, poster: film.poster, video: film.video, url: film.url, duration: film.duration } : null}
      link={`https://openfilm.dev/${site ? `${site}/` : ''}docs/${guide.path}`}
      prev={neighbour(TUTORIALS[at - 1])} next={neighbour(TUTORIALS[at + 1])} />
  );
}

/**
 * A guide someone shared (or a film's notes, shared before notes became its README): the same page as OpenFilm's own,
 * with its likes, saves and comments, the film it goes with at its top (else its cover), its pictures from the Community.
 */
function TutorialReader({ tutorial }: { tutorial: CommunityTutorial }) {
  const t = useT();
  const [read, setRead] = React.useState<CommunityTutorialRead | null | 'failed'>(null);
  React.useEffect(() => { let live = true; void tutorialsApi.read(tutorial.owner, tutorial.name).then((r) => { if (live) setRead(r); }, () => { if (live) setRead('failed'); }); return () => { live = false; }; }, [tutorial.owner, tutorial.name]);
  const pictures = React.useMemo(() => new Map((read && read !== 'failed' ? read.pictures : []).map((p) => [p.path.toLowerCase(), p.url])), [read]);
  /* the film it goes with, as the examples list it here (`<owner>.<name>`): its picture, its name, the film it renders to */
  const filmId = tutorial.film ? tutorial.film.replace(/^example:/, '').replace('/', '.') : null;
  const [film, setFilm] = React.useState<Example | null>(null);
  React.useEffect(() => {
    let live = true;
    setFilm(null);
    if (!filmId) return () => { live = false; };
    void sourcesApi.examples().then(async (list) => {
      const e = list.find((x) => x.id === filmId);
      if (!e || !live) return;
      setFilm(e);
      const video = e.video ?? await sourcesApi.exampleVideo(e.id).catch(() => null);
      if (live && video) setFilm({ ...e, video });
    });
    return () => { live = false; };
  }, [filmId]);
  const entry = `tutorial:${tutorial.owner}/${tutorial.name}`.toLowerCase();
  return (
    <GuidePage id={`${tutorial.owner}/${tutorial.name}`} kind={t(tutorial.film ? 'article.label' : 'guidePage.kind')}
      title={<SaidIn words={tutorial.words} field="title" text={tutorial.title} />}
      lede={tutorial.description ? <SaidIn words={tutorial.words} field="description" text={tutorial.description} /> : null}
      owner={tutorial.owner} date={read && read !== 'failed' ? read.at : null}
      read={read === 'failed' ? 'failed' : read ? { body: read.body, language: read.language } : null}
      picture={(path) => pictures.get(path.toLowerCase()) ?? null}
      film={film ? { id: film.id, title: film.title, poster: film.poster, video: film.video, url: film.url, duration: film.duration } : null}
      cover={tutorialsApi.cover(tutorial)} entry={entry} link={workUrl(entry)} tags={tutorial.tags} license={tutorial.license} />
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
  /** what sort of work: a film, a plugin, a skill, or assets (a pack, or a thing shared on its own) */
  kind: CreatorKind;
  title: string;
  /** what it is in a few words under its name (a pack: its kinds; a film: its kind; a skill: its category) */
  meta?: string;
  /** a word in its picture's corner: a film's length, how many things a pack holds */
  corner?: string | null;
  /** its picture; `hover`: the pointer is over it (a film plays) */
  cover: (hover: boolean) => React.ReactNode;
  /** how many got it (a pack, a skill, a plugin: what is got; null: not counted yet); none for what is not got */
  users?: number | null;
  /** it as the Community names it (its likes are counted under it); none: not the Community's */
  entry?: string | null;
  /** a plugin's or a skill's mark, its row's (they are rows, as Figma lists plugins), and what it does in a line */
  icon?: React.ReactNode;
  summary?: string;
  onOpen: () => void;
}
/* the sorts of work a page has, in the order its tabs list them (a film's notes are read under their film) */
const CREATOR_KINDS = ['films', 'plugins', 'skills', 'assets'] as const;
export type CreatorKind = (typeof CREATOR_KINDS)[number];

/** What a maker's page says, and what of it its owner writes. */
type MakerProfile = CommunityProfile;
type MakerWords = CommunityProfileWords;

export { SocialMark };

/** An organisation as GitHub shows a company: an @name in it is that maker's page here. */
function companyWords(company: string): React.ReactNode {
  return company.split(/(@[a-z0-9_]{3,30})/g).map((part, i) => (part.startsWith('@')
    ? <button key={i} type="button" className={styles.mention} onClick={() => showPluginsLine(`author:${part.slice(1)}`)}>{part}</button>
    : <React.Fragment key={i}>{part}</React.Fragment>));
}

/**
 * One of a maker's accounts elsewhere, its mark and what people know it by: a page opens in the browser; WeChat's and
 * 视频号's ids (no page to open) are copied, said in `onCopied`.
 */
function SocialLink({ href, platform, onCopied, onVisit, wide = false }: { href: string; platform: SocialPlatform; onCopied: (said: string) => void; onVisit: (href: string) => void; wide?: boolean }) {
  const t = useT();
  const language = useLanguage();
  const id = contactId(href);
  const name = platformName(platform, language);
  const words = platform === WEBSITE || platform.id === 'reel' || id ? linkWords(href) : name;
  const inner = wide
    ? <><SocialMark platform={platform} size={28} /><span><b>{name}</b><span>{id ?? href.replace(/^https:\/\/(www\.)?/, '').replace(/#reel$/, '')}</span></span>{id ? <Copy size={15} aria-hidden className={styles.copyMark} /> : null}</>
    : <><SocialMark platform={platform} size={16} /><span>{id ? `${name} ${words}` : words}</span></>;
  if (id) {
    return (
      <button type="button" title={t('communityHome.copyContact').replace('{name}', name)} data-social={platform.id}
        onClick={() => { void navigator.clipboard.writeText(id).then(() => onCopied(t('communityHome.contactCopied').replace('{name}', name).replace('{id}', id)), () => {}); }}>
        {inner}
      </button>
    );
  }
  return <button type="button" title={href.replace(/#reel$/, '')} data-social={platform.id} onClick={() => onVisit(href)}>{inner}</button>;
}

/**
 * The tick of an account OpenFilm vouches for, as X's is: pointed at, what it means in a word; pressed, a card saying
 * who it is and why it has it (Esc or a press elsewhere puts it away). OpenFilm's own accounts are the only kind yet.
 */
export function VerifiedTick({ size = 16, className }: { size?: number; className?: string }) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const box = React.useRef<HTMLSpanElement>(null);
  React.useEffect(() => {
    if (!open) return undefined;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('pointerdown', away, true); window.removeEventListener('keydown', key, true); };
  }, [open]);
  return (
    <span ref={box} className={styles.verified}>
      <button type="button" className={styles.verifiedButton} aria-label={t('communityHome.officialTitle')} title={open ? undefined : t('communityHome.officialTitle')}
        aria-expanded={open} onClick={(e) => { e.stopPropagation(); setOpen(!open); }} data-verified="official">
        <BadgeCheck size={size} strokeWidth={2} className={className} aria-hidden />
      </button>
      {open ? (
        <span role="dialog" aria-label={t('communityHome.officialTitle')} className={styles.verifiedCard}>
          <b><BadgeCheck size={18} strokeWidth={2} className={styles.makerTick} aria-hidden />{t('communityHome.officialTitle')}</b>
          <span>{t('communityHome.officialNote')}</span>
        </span>
      ) : null}
    </span>
  );
}

/* each sort's mark, at its card's foot (Figma's cards say their kind so) */
const KIND_MARK: Record<CreatorKind, LucideIcon> = { films: Clapperboard, plugins: Puzzle, skills: Sparkles, assets: Shapes };

/** A work's numbers in a line, each its mark and count, its word when pointed at: likes, how many got it, comments. */
function WorkStats({ resource }: { resource: CreatorResource }) {
  const t = useT();
  const language = useLanguage();
  const social = useSocial();
  const counted = resource.entry ? social.counts[resource.entry] : undefined;
  const liked = resource.entry ? social.liked.has(resource.entry) : false;
  const stat = (key: string, Icon: LucideIcon, n: number, word: string, on = false) => (
    <span key={key} className={styles.stat} data-on={on || undefined} title={t(word).replace('{n}', n.toLocaleString(language))} data-stat={key}>
      <Icon size={13} strokeWidth={2} fill={on ? 'currentColor' : 'none'} aria-hidden />{compact(n, language)}
    </span>
  );
  return (
    <span className={styles.stats}>
      {stat('likes', Heart, counted?.likes ?? 0, 'communityHome.statLikesTip', liked)}
      {resource.users !== undefined ? stat('gets', UserRound, resource.users ?? 0, 'communityHome.statGetsTip')
        : stat('comments', MessageCircle, counted?.comments ?? 0, 'communityHome.statCommentsTip')}
    </span>
  );
}

/**
 * A film or assets, as Figma's file cards are: its picture (a film plays while pointed at; its length, or how many
 * things, in its corner), then at its foot its kind's mark, its name, its numbers.
 */
function VisualCard({ resource }: { resource: CreatorResource }) {
  const [hover, setHover] = React.useState(false);
  const Kind = KIND_MARK[resource.kind];
  return (
    <button type="button" className={styles.vcard} onClick={resource.onOpen} onPointerEnter={() => setHover(true)} onPointerLeave={() => setHover(false)} data-creator-resource={resource.key}>
      <span className={styles.vcardFrame}>
        {resource.cover(hover)}
        {resource.corner ? <span className={styles.vcardCorner}>{resource.corner}</span> : null}
      </span>
      <span className={styles.vcardFoot}>
        <span className={styles.vcardMark}><Kind size={14} strokeWidth={2} aria-hidden /></span>
        <span className={styles.vcardWords}>
          <b>{resource.title}</b>
          <WorkStats resource={resource} />
        </span>
      </span>
    </button>
  );
}

/** A plugin or a skill, as Figma lists plugins and skills: its mark in a tile, its name, its numbers, what it does in a line. */
function RowCard({ resource }: { resource: CreatorResource }) {
  return (
    <button type="button" className={styles.rcard} onClick={resource.onOpen} data-creator-resource={resource.key}>
      <span className={styles.rcardIcon}>{resource.icon ?? resource.cover(false)}</span>
      <span className={styles.rcardWords}>
        <b>{resource.title}</b>
        <WorkStats resource={resource} />
        {resource.summary ? <span className={styles.rcardSummary}>{resource.summary}</span> : null}
      </span>
    </button>
  );
}

/* 1.2K, 38.4K: counts as people read them at a glance */
const compact = (n: number, language: string) => new Intl.NumberFormat(language, { notation: 'compact', maximumFractionDigits: 1 }).format(n);


/**
 * A maker's page, laid out as X lays out a profile: their background across the top (one OpenFilm draws; 3:1, as X's
 * header), their picture over its lower edge at the left, and in the row beside it, at the right, what one does there
 * (another's: More and Follow; one's own: More, Edit profile and the creator studio). Under it, who they are: their name
 * and tick, `@name`, their signature, their words (three lines, "more" for About), where they are and their accounts
 * elsewhere in one quiet line, then how many they follow, follow them and the likes their works have, the counts that
 * open the lists. More holds the page's address, About and a report. Then their work: tabs (All, then each sort they
 * have), the order (latest, popular) at the tabs' right. All is one grid of everything, each card saying its sort; a
 * sort's tab, that sort alone. A pack is one work. One who has none: one's own page says what to publish first, another's
 * that there is nothing yet.
 */
export function CreatorPage({ name, resources: given, saved = [], liked = [], profile, own, signedIn, following, onEdit, onFollow, onPictured, onFollowsChanged }: {
  name: string; resources: CreatorResource[];
  /** one's own page: what they bookmarked and what they liked (the newest first), each a view of the page beside their
     works, as X and YouTube keep one's likes and saves on one's own profile; they are the person's alone, so another's
     page has neither */
  saved?: CreatorResource[]; liked?: CreatorResource[];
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
  /* the page's view: their works, or (one's own page) what they bookmarked, or what they liked */
  const [view, setView] = React.useState<'home' | 'saved' | 'liked'>('home');
  const viewing = own ? view : 'home';
  const resources = viewing === 'saved' ? saved : viewing === 'liked' ? liked : given;
  const kinds = CREATOR_KINDS.filter((k) => resources.some((r) => r.kind === k));
  const [tab, setTab] = React.useState<CreatorKind | 'all'>('all');
  const [sort, setSort] = React.useState<'latest' | 'popular'>('latest');
  const [editing, setEditing] = React.useState<'profile' | 'background' | null>(null);
  const [about, setAbout] = React.useState(false);
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  /* reporting them to the Community's reviewers (their name, picture or words) */
  const [reporting, setReporting] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  /* the list of their followers, or of those they follow, open over the page */
  const [peopleOpen, setPeopleOpen] = React.useState<'followers' | 'following' | null>(null);
  const official = byOpenFilm(name);
  /* the name its owner gave the page, OpenFilm's own too (it is an account its owner edits); else its @name */
  const shownName = profile?.displayName || makerName(name);
  const link = `https://openfilm.dev/@${name}`;
  /* what the page says for a moment (a link copied, why following did not happen): the app's toast at the window's
     foot, never a line in the page that moves what is under it */
  const toast = useToast();
  const say = (text: string) => toast.show(text);
  const copy = async (text: string, done: string) => { try { await navigator.clipboard.writeText(text); say(done); } catch { /* not copied */ } };
  const label = (k: CreatorKind) => t(`communityHome.creatorKind_${k}`);
  const likesOf = (r: CreatorResource) => (r.entry ? social.counts[r.entry]?.likes ?? 0 : 0);
  const ordered = (list: CreatorResource[]) => (sort === 'popular' ? [...list].sort((a, b) => likesOf(b) + (b.users ?? 0) - (likesOf(a) + (a.users ?? 0))) : list);
  /* the likes their works got (whatever view is shown) */
  const likes = given.reduce((sum, r) => sum + likesOf(r), 0);
  const follow = () => {
    if (!signedIn) { say(t('communityHome.followSignIn')); return; }
    setBusy(true);
    void onFollow(!following).catch((e) => say(e instanceof Error ? e.message : String(e))).finally(() => setBusy(false));
  };
  const links = (profile?.links ?? []).map((href) => ({ href, platform: platformOf(href) }));
  const bio = profile?.bio || (official ? t('communityHome.officialBio') : '');
  /* their organisation (kept in the profile's headline, ProfileSettings), an @name in it their page, as GitHub's company */
  const company = profile?.headline?.trim() ?? '';
  const background = backgroundOf(name, profile?.banner);
  /* the tab shown: one gone (its last work taken down) is All again */
  const at: CreatorKind | 'all' = tab !== 'all' && kinds.includes(tab) ? tab : 'all';
  const shown = ordered(at === 'all' ? resources : resources.filter((r) => r.kind === at));
  /* a sort's works in its own cards: plugins and skills rows, films and assets pictures */
  const works = (list: CreatorResource[], k: CreatorKind) => (k === 'plugins' || k === 'skills'
    ? <div className={styles.rows} data-creator-grid={k}>{list.map((r) => <RowCard key={r.key} resource={r} />)}</div>
    : <div className={styles.resources} data-creator-grid={k}>{list.map((r) => <VisualCard key={r.key} resource={r} />)}</div>);
  const more = (
    <button type="button" className={styles.makerMore} aria-label={t('communityHome.more')} title={t('communityHome.more')} aria-haspopup="menu" aria-expanded={Boolean(menu)} data-creator-more
      onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu(menu ? null : { x: r.right, y: r.bottom + 6 }); }}>
      <Ellipsis size={18} aria-hidden />
    </button>
  );
  return (
    <div className={styles.page} data-community-scroll="" data-creator-page={name}>
      <div className={styles.profile}>
        <div className={styles.profileTop}>
          {/* their background: one OpenFilm draws; one's own changes it from here */}
          <BackgroundView background={background} className={styles.profileBand} data-creator-background={background}>
            {own && profile ? (
              <button type="button" className={styles.profileBandEdit} onClick={() => setEditing('background')} data-creator-change-background>
                <Paintbrush size={14} aria-hidden />{t('communityHome.backgroundChange')}
              </button>
            ) : null}
          </BackgroundView>
          <div className={styles.profileBar}>
            <span className={styles.profilePicture}>
              {profile?.avatar ? <img src={profile.avatar} alt="" referrerPolicy="no-referrer" /> : <MakerMark name={name} size={128} />}
            </span>
            {profile || official ? (
              <div className={styles.makerActions}>
                {more}
                {own && profile ? (
                  <>
                    <button type="button" className={styles.makerEdit} disabled={editing !== null} onClick={() => setEditing('profile')} data-creator-edit>{t('communityHome.editProfile')}</button>
                    <button type="button" className={styles.makerEdit} onClick={() => showPluginsLine('studio')} data-creator-studio>{t('studio.title')}</button>
                  </>
                ) : profile ? (
                  <button type="button" className={following ? styles.makerFollowing : styles.makerFollow} disabled={busy} onClick={follow} data-creator-follow={following ? 'on' : 'off'}>
                    {following ? <><span className={styles.followOn}>{t('communityHome.following')}</span><span className={styles.followOff}>{t('studio.unfollow')}</span></> : t('communityHome.follow')}
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
        <header className={styles.profileWho} aria-label={shownName}>
          <h1 className={styles.makerName}>{shownName}{official ? <VerifiedTick size={22} className={styles.makerTick} /> : null}</h1>
          <p className={styles.profileHandle}>
            {profile || official ? <span data-creator-handle>@{name}</span> : <a href={`https://github.com/${name}`} target="_blank" rel="noreferrer">GitHub · {name}</a>}
            {profile?.pronouns ? <span>{profile.pronouns}</span> : null}
          </p>
          {bio ? <p className={styles.profileBio} data-creator-bio="">{bio}</p> : own && profile ? (
            <button type="button" className={styles.profileFill} onClick={() => setEditing('profile')}><Plus size={14} aria-hidden />{t('communityHome.profileFill')}</button>
          ) : null}
          {company || profile?.location ? (
            <ul className={styles.profileFacts} aria-label={t('communityHome.aboutDetails')}>
              {company ? <li data-creator-company=""><Building2 size={16} strokeWidth={1.8} aria-hidden />{companyWords(company)}</li> : null}
              {profile?.location ? <li data-creator-location=""><MapPin size={16} strokeWidth={1.8} aria-hidden />{profile.location}</li> : null}
            </ul>
          ) : null}
          <SocialIcons links={links} onSaid={say} />
          {profile ? (
            <p className={styles.profileStats}>
              <button type="button" onClick={() => setPeopleOpen('following')} data-creator-stat="following"><b>{compact(profile.following ?? 0, language)}</b> {t('studio.statFollowing')}</button>
              <button type="button" onClick={() => setPeopleOpen('followers')} data-creator-stat="followers"><b>{compact(profile.followers ?? 0, language)}</b> {t('studio.statFollowers')}</button>
              {likes ? <span data-creator-stat="likes"><b>{compact(likes, language)}</b> {t('studio.statLikes')}</span> : null}
            </p>
          ) : null}
        </header>
        {resources.length || (own && profile) ? (
          <div className={styles.profileTabs}>
            <div role="tablist" aria-label={shownName} className={styles.profileTabList}>
              <button type="button" role="tab" aria-selected={at === 'all'} onClick={() => setTab('all')} data-creator-tab="all"><span data-label={t('communityHome.profileAll')}><b>{t('communityHome.profileAll')}</b></span></button>
              {kinds.length > 1 ? kinds.map((k) => (
                <button key={k} type="button" role="tab" aria-selected={at === k} onClick={() => setTab(k)} data-creator-tab={k}><span data-label={label(k)}><b>{label(k)}</b></span></button>
              )) : null}
            </div>
            {/* how many the tab shown has, beside the order */}
            {shown.length ? <span className={styles.profileCount} data-creator-count={shown.length}>{(shown.length === 1 ? t('communityHome.searchWorksOne') : t('communityHome.searchWorks').replace('{n}', compact(shown.length, language)))}</span> : <span className={styles.profileCount} aria-hidden />}
            {/* the order: the Projects page's sort button (its mark, its menu the choices), left of the views */}
            {resources.length > 1 ? (
              <SidePageMenuButton iconOnly icon={<ArrowUpDown size={16} strokeWidth={1.8} aria-hidden />}
                label={`${t('desktopNavigation.libSortLabel')} · ${t(`communityHome.sort_${sort}`)}`} data={{ 'data-creator-sort': sort }}
                items={(['latest', 'popular'] as const).map((s) => ({ id: s, label: t(`communityHome.sort_${s}`), checked: sort === s, onSelect: () => setSort(s) }))} />
            ) : null}
            {own && profile ? (
              <div className={styles.profileSort} role="radiogroup" aria-label={t('communityHome.profileViews')}>
                {(['home', 'saved', 'liked'] as const).map((v) => (
                  <button key={v} type="button" role="radio" aria-checked={viewing === v} onClick={() => { setView(v); setTab('all'); }} data-creator-view={v}>{t(`communityHome.profileView_${v}`)}</button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
        <div className={styles.profileBody}>
          {!resources.length && viewing !== 'home' ? (
            <div className={styles.profileEmpty} data-creator-empty={viewing}>
              <span className={styles.profileEmptyMark} aria-hidden>{viewing === 'saved' ? <Bookmark size={22} strokeWidth={1.6} /> : <Heart size={22} strokeWidth={1.6} />}</span>
              <p>{t(viewing === 'saved' ? 'communityHome.profileSavedNone' : 'communityHome.profileLikedNone')}</p>
            </div>
          ) : !resources.length ? (
            own ? (
              <div className={styles.profileEmpty} data-creator-empty="own">
                <h2>{t('works.firstTitle')}</h2>
                <p>{t('works.firstNote')}</p>
                <div className={styles.profileEmptyKinds}>
                  {/* a film's notes need a film of theirs the Community lists: not among the first things */}
                  {([['pack', Boxes], ['film', Clapperboard], ['code', Puzzle]] as const).map(([k, Icon]) => (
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
          ) : (
            /* All: each sort its own section, in the tabs' order, its first few in its own cards (Figma's Community home);
               a sort's tab, all of it */
            at === 'all' && kinds.length > 1 ? kinds.map((k) => {
              const list = ordered(resources.filter((r) => r.kind === k));
              const rows = k === 'plugins' || k === 'skills';
              return (
                <section key={k} className={styles.kindSection} data-creator-section={k}>
                  <h2><button type="button" onClick={() => setTab(k)}>{label(k)}<ChevronRight size={16} aria-hidden /></button></h2>
                  {works(list.slice(0, rows ? 6 : 8), k)}
                </section>
              );
            }) : works(shown, at === 'all' ? kinds[0]! : at)
          )}
        </div>
      </div>
      {editing && profile ? (
        <ProfileSettings profile={profile} choosing={editing === 'background'} onClose={() => setEditing(null)} onSave={(words) => onEdit(words)} onPicture={() => onPictured?.()} />
      ) : null}
      {about ? <AboutDialog name={name} shownName={shownName} profile={profile} bio={bio} links={links} works={resources.length} likes={likes} official={official} own={own}
        onClose={() => setAbout(false)} onCopy={() => void copy(link, t('communityHome.profileLinkCopied'))} onSaid={say} /> : null}
      <Toast toast={toast.current} />
      {peopleOpen && profile ? (
        <PeopleDialog name={name} shownName={shownName} counts={{ followers: profile.followers ?? 0, following: profile.following ?? 0 }} first={peopleOpen}
          onClose={(changed) => { setPeopleOpen(null); if (changed) onFollowsChanged?.(); }} />
      ) : null}
      {menu ? (
        <ContextMenu x={menu.x} y={menu.y} align="end" onClose={() => setMenu(null)} items={[
          { id: 'about', label: t('communityHome.aboutTitle').replace('{name}', shownName), icon: <Info size={15} />, onSelect: () => setAbout(true) },
          { id: 'link', label: t('communityHome.copyProfileLink'), icon: <Link2 size={15} />, onSelect: () => void copy(link, t('communityHome.profileLinkCopied')) },
          ...(own && profile ? [{ id: 'background', label: t('communityHome.backgroundChange'), icon: <Paintbrush size={15} />, onSelect: () => setEditing('background') }] : []),
          ...(!own && !official && profile ? [{ id: 'rule', separator: true } as const, { id: 'report', label: t('communityHome.reportMaker'), icon: <Flag size={15} />, onSelect: () => setReporting(true) }] : []),
        ]} />
      ) : null}
      {reporting ? <ReportDialog entry={`user:${name}`} onClose={() => setReporting(false)} /> : null}
    </div>
  );
}

/**
 * About a maker, as YouTube's About is: all their words, every account elsewhere, then the page's facts (its address
 * to copy, followers, works, likes, where they are, when they joined), and sharing or reporting it.
 */
function AboutDialog({ name, shownName, profile, bio, links, works, likes, official, own, onClose, onCopy, onSaid }: {
  name: string; shownName: string; profile: MakerProfile | null; bio: string; links: Array<{ href: string; platform: SocialPlatform }>;
  works: number; likes: number; official: boolean; own: boolean; onClose: () => void; onCopy: () => void;
  /** an id copied (WeChat's, 视频号's): the page's toast says it */
  onSaid: (said: string) => void;
}) {
  const t = useT();
  const language = useLanguage();
  /* a page elsewhere: through the window that says the person is leaving (SocialLinks) */
  const leave = useLeave();
  React.useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('[data-leave-dialog]')) { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose]);
  const joined = profile ? new Date(profile.since) : null;
  const facts = [
    { key: 'link', icon: Globe, text: `openfilm.dev/@${name}` },
    ...(profile ? [{ key: 'followers', icon: UserRound, text: t('communityHome.followersMany').replace('{n}', compact(profile.followers ?? 0, language)) }] : []),
    { key: 'works', icon: Clapperboard, text: t('communityHome.worksMany').replace('{n}', compact(works, language)) },
    { key: 'likes', icon: Heart, text: t('communityHome.likesMany').replace('{n}', compact(likes, language)) },
    ...(profile?.headline?.trim() ? [{ key: 'company', icon: Building2, text: profile.headline.trim() }] : []),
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
                  <li key={href}><SocialLink href={href} platform={platform} wide onCopied={onSaid} onVisit={leave.visit} /></li>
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
          {!own && !official && profile ? <ReportButton entry={`user:${name}`} className={styles.aboutReport}><Flag size={14} aria-hidden />{t('communityHome.reportMaker')}</ReportButton> : null}
        </footer>
      </div>
      {leave.dialog}
    </div>,
    document.body,
  );
}

/**
 * Who follows a maker, and whom they follow, over their page: two tabs, the latest first. `onClose(changed)`: whether
 * someone was followed or not.
 */
function PeopleDialog({ name, shownName, counts, first, onClose }: {
  name: string; shownName: string; counts: { followers: number; following: number }; first: 'followers' | 'following';
  onClose: (changed: boolean) => void;
}) {
  const t = useT();
  const language = useLanguage();
  const [tab, setTab] = React.useState(first);
  const changed = React.useRef(false);
  const close = React.useCallback(() => onClose(changed.current), [onClose]);
  React.useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [close]);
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
          <PeopleList key={tab} name={name} which={tab} onOpen={(person) => { close(); showPluginsLine(`author:${person.name}`); }} onChanged={() => { changed.current = true; }} />
        </div>
      </div>
    </div>, document.body);
}

/**
 * A maker's followers, or whom they follow: the latest first, 50 at a time with the way to more. Each person in a line
 * (their picture, name, `@name`, what they do), opening their page; signed in, Follow or Following at the right (none
 * for the person themselves). Over a profile (PeopleDialog) and in the creator studio's Followers.
 */
export function PeopleList({ name, which, onOpen, onChanged }: {
  name: string; which: 'followers' | 'following'; onOpen: (person: CommunityPerson) => void; onChanged?: () => void;
}) {
  const t = useT();
  type Page = { people: CommunityPerson[]; next: string | null; signedIn: boolean };
  /* the first page as read last, at once (lib/community-cache, kept on this computer), read again under it */
  const key = `people:${name}:${which}`;
  const [list, setList] = React.useState<Page | 'failed' | null>(() => cached<Page>(key) ?? null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [said, setSaid] = React.useState<string | null>(null);
  React.useEffect(() => {
    let live = true;
    setList(cached<Page>(key) ?? null);
    void readCached(key, () => shareApi.people(name, which), true).then((page) => { if (live) setList(page); }, () => { if (live) setList((had) => had ?? 'failed'); });
    return () => { live = false; };
  }, [key, name, which]);
  const more = (before: string) => {
    void shareApi.people(name, which, before).then((page) => setList((had) => ({ ...page, people: had && had !== 'failed' ? [...had.people, ...page.people] : page.people })), () => {});
  };
  /* followed or not at once, as the service then says (back as it was if it says no) */
  const mark = (who: string, following: boolean) => setList((had) => {
    if (!had || had === 'failed') return had;
    const next = { ...had, people: had.people.map((p) => (p.name === who ? { ...p, following } : p)) };
    setCached(key, { ...next, people: next.people.slice(0, cached<Page>(key)?.people.length ?? next.people.length) }, true);
    return next;
  });
  const follow = (person: CommunityPerson) => {
    const on = !person.following;
    setBusy(person.name); setSaid(null);
    mark(person.name, on);
    void shareApi.follow(person.name, on).then((r) => { onChanged?.(); mark(person.name, r.following ?? on); },
      (e) => { mark(person.name, !on); setSaid(e instanceof Error ? e.message : String(e)); }).finally(() => setBusy(null));
  };
  return (
    <>
      {!list ? <p className={styles.peopleNote}>…</p>
        : list === 'failed' ? <p className={styles.peopleNote}>{t('communityHome.peopleFailed')}</p>
          : !list.people.length ? <p className={styles.peopleNote}>{t(which === 'followers' ? 'communityHome.peopleNone' : 'communityHome.peopleNoneFollowing')}</p>
            : (
              <ol className={styles.peopleRows}>
                {list.people.map((person) => (
                  <li key={person.name} className={styles.person}>
                    <button type="button" className={styles.personWho} onClick={() => onOpen(person)} data-person={person.name}>
                      <span className={styles.personFace}>{person.avatar ? <img src={person.avatar} alt="" referrerPolicy="no-referrer" /> : <MakerMark name={person.name} size={40} />}</span>
                      <span className={styles.personWords}>
                        <b>{person.displayName || person.name}{person.self ? <small>{t('communityHome.peopleYou')}</small> : null}</b>
                        <span>@{person.name}{person.headline ? ` · ${person.headline}` : ''}</span>
                      </span>
                    </button>
                    {list.signedIn && !person.self ? (
                      <button type="button" className={person.following ? styles.makerFollowing : styles.makerFollow} disabled={busy === person.name} onClick={() => follow(person)} data-person-follow={person.following ? 'on' : 'off'}>
                        {person.following ? <><span className={styles.followOn}>{t('communityHome.following')}</span><span className={styles.followOff}>{t('studio.unfollow')}</span></> : t('communityHome.follow')}
                      </button>
                    ) : null}
                  </li>
                ))}
              </ol>
            )}
      {list && list !== 'failed' && list.next ? <button type="button" className={styles.peopleMore} onClick={() => more(list.next!)}>{t('communityHome.peopleMore')}</button> : null}
      {said ? <p role="status" className={styles.peopleNote}>{said}</p> : null}
    </>
  );
}

/**
 * One's own profile before there is one, laid out as a profile is (the background, the picture over its edge): signed
 * out, the way to sign in; signed in, the page made here, with the name people find them by (the one suggested, theirs
 * to change) and the name shown. Where the Community cannot be asked (`failed`): who they are, and why: `unavailable`,
 * this OpenFilm's service has no Community (nothing to try again); `offline`, OpenFilm was not reached (Try again).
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
        <div className={styles.profileTop}>
          <BackgroundView background={backgroundOf(name || shownName || 'openfilm')} className={styles.profileBand} aria-hidden />
          <div className={styles.profileBar}>
            <span className={styles.profilePicture}>
              {avatar ? <img src={avatar} alt="" referrerPolicy="no-referrer" /> : <span className={styles.profileBlank}><UserRound size={44} aria-hidden /></span>}
            </span>
          </div>
        </div>
        <header className={styles.profileWho}>
          <h1 className={styles.makerName}>{failed ? shownName || t('communityHome.profile') : signedIn ? t('communityHome.makeProfileTitle') : t('communityHome.profile')}</h1>
          <p className={styles.makerBio}>{failed === 'unavailable' ? t('communityHome.profileUnavailable') : failed ? t('communityHome.profileOffline') : signedIn ? t('communityHome.makeProfileNote') : t('communityHome.profileSignedOut')}</p>
          {failed === 'unavailable' ? null : failed ? (
            <div className={`${styles.makerActions} mt-4`}><button type="button" className={styles.makerEdit} onClick={onRetry}>{t('communityHome.profileRetry')}</button></div>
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
            <div className={`${styles.makerActions} mt-4`}><button type="button" className={styles.makerFollow} onClick={onSignIn}>{t('appMenu.signIn')}</button></div>
          )}
        </header>
      </div>
    </div>
  );
}

/** One's own page, written: the shown name, the @name, pronouns, what they do, where, a line, other pages. */
