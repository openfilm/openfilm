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
import { ArrowLeft, ArrowRight, BadgeCheck, Bot, Check, ChevronRight, Clapperboard, EllipsisVertical, Film, Flag, Github, Heart, Globe, IdCard, Instagram, Link2, Linkedin, MapPin, Pause, PenLine, Play, Rocket, Share2, SquareTerminal, Twitter, Upload, UserRound, Youtube, type LucideIcon } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { TUTORIALS, tutorialUrl, type Tutorial } from '@/lib/community-tutorials';
import { makerName, byOpenFilm } from '@/lib/library';
import type { Example } from '@/lib/project-sources';
import type { CommunityProfile, CommunityProfileWords } from '@/lib/community-share';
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

/** The Tutorials place: every tutorial, larger. */
export function TutorialsPage() {
  const t = useT();
  return (
    <div className={styles.page} data-community-scroll="" data-community-tutorials="">
      <div className={styles.column}>
        <CommunityPageHead title={t('communityHome.tutorials')} note={t('communityHome.tutorialsNote')} />
        <div className={styles.gridTutorialsWide}>{TUTORIALS.map(tutorial => <TutorialCard key={tutorial.id} tutorial={tutorial} />)}</div>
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

/** One thing a maker shared, as their page shows it: its picture, its name, how many added it, and what opens it. */
export interface CreatorResource {
  key: string;
  kind: 'films' | 'skills' | 'plugins' | 'things';
  title: string;
  /** its picture; `hover`: the pointer is over it (a film plays) */
  cover: (hover: boolean) => React.ReactNode;
  /** how many people added it, when the Community counts it */
  users?: number | null;
  /** it as the Community names it (its likes are counted under it); none: not the Community's */
  entry?: string | null;
  onOpen: () => void;
}

/** What a maker's page says, and what of it its owner writes. */
type MakerProfile = CommunityProfile;
type MakerWords = CommunityProfileWords;

/* a page of theirs elsewhere: its mark, by its address's host */
function linkMark(href: string): LucideIcon {
  let host = '';
  try { host = new URL(href).hostname.replace(/^www\./, ''); } catch { /* not an address */ }
  if (/(^|\.)(x|twitter)\.com$/.test(host)) return Twitter;
  if (/(^|\.)(youtube\.com|youtu\.be)$/.test(host)) return Youtube;
  if (/(^|\.)instagram\.com$/.test(host)) return Instagram;
  if (/(^|\.)linkedin\.com$/.test(host)) return Linkedin;
  if (/(^|\.)github\.com$/.test(host)) return Github;
  return Globe;
}
const hostOf = (href: string) => { try { return new URL(href).hostname.replace(/^www\./, ''); } catch { return href; } };

/** One of a maker's things: its picture large, its name, and how many added it. */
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
      <span className={styles.resourceLine}>
        <span className={`${styles.resourceTitle} ${styles.ellipsis}`}>{resource.title}</span>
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

/**
 * A maker's page: on the left who they are (their picture, their name, their pronouns and
 * `@name`, what they do, where they are, since when they are here, their words, Follow, how many follow them and they
 * follow, their other pages); on the right what they shared, every kind or one. Who someone is here is their @name;
 * the account's number inside OpenFilm is never shown. OpenFilm's own page has its tick; a GitHub author with no
 * account here, their GitHub. One's own page has Edit (everything they write) and the way to their submissions.
 */
export function CreatorPage({ name, resources, profile, own, signedIn, following, onEdit, onFollow, onSubmissions }: {
  name: string; resources: CreatorResource[];
  profile: MakerProfile | null;
  own: boolean;
  /** whether the person is signed in to OpenFilm (following needs it) */
  signedIn: boolean;
  /** whether the person follows them (null: not known) */
  following: boolean | null;
  onEdit: (words: MakerWords) => Promise<void>;
  onFollow: (on: boolean) => Promise<void>;
  onSubmissions: () => void;
}) {
  const t = useT();
  const language = useLanguage();
  const kinds = (['films', 'skills', 'plugins', 'things'] as const).filter((k) => resources.some((r) => r.kind === k));
  const [kind, setKind] = React.useState<(typeof kinds)[number] | 'all'>('all');
  const [editing, setEditing] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [said, setSaid] = React.useState<string | null>(null);
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const official = byOpenFilm(name);
  const shownName = official ? 'OpenFilm' : profile?.displayName || makerName(name);
  const joined = profile ? new Date(profile.since) : null;
  const say = (text: string) => { setSaid(text); window.setTimeout(() => setSaid(null), 2200); };
  const copy = async (text: string, done: string) => { try { await navigator.clipboard.writeText(text); say(done); } catch { /* not copied */ } };
  const shown = resources.filter((r) => kind === 'all' || r.kind === kind);
  const label = (k: (typeof kinds)[number]) => t(`communityHome.creatorKind_${k}`);
  const follow = () => {
    if (!signedIn) { say(t('communityHome.followSignIn')); return; }
    setBusy(true);
    void onFollow(!following).catch((e) => say(e instanceof Error ? e.message : String(e))).finally(() => setBusy(false));
  };
  const facts = [
    profile?.headline ? { icon: IdCard, text: profile.headline } : null,
    profile?.location ? { icon: MapPin, text: profile.location } : null,
    joined && Number.isFinite(joined.getTime()) ? { icon: Clapperboard, text: t('communityHome.memberSince').replace('{year}', String(joined.getFullYear())) } : null,
  ].filter((f): f is { icon: LucideIcon; text: string } => Boolean(f));
  return (
    <div className={styles.page} data-community-scroll="" data-creator-page={name}>
      <div className={styles.makerPage}>
        <aside className={styles.makerSide} aria-label={shownName}>
          {editing && profile ? (
            <ProfileEditor profile={profile} saving={saving} onCancel={() => setEditing(false)} onSave={(words) => {
              setSaving(true);
              void onEdit(words).then(() => setEditing(false), (e) => say(e instanceof Error ? e.message : String(e))).finally(() => setSaving(false));
            }} />
          ) : (
            <>
              <span className={styles.makerPicture}>
                {profile?.avatar ? <img src={profile.avatar} alt="" referrerPolicy="no-referrer" /> : <MakerMark name={name} size={80} />}
              </span>
              <h1 className={styles.makerName}>{shownName}{official ? <BadgeCheck size={18} strokeWidth={2} className={styles.makerTick} aria-label={t('communityHome.official')} /> : null}</h1>
              <p className={styles.makerHandle}>
                {profile?.pronouns ? <><span>{profile.pronouns}</span><span aria-hidden>•</span></> : null}
                {profile || official ? <span data-creator-handle>@{name}</span> : <a href={`https://github.com/${name}`} target="_blank" rel="noreferrer">GitHub · {name}</a>}
              </p>
              {facts.length ? (
                <ul className={styles.makerFacts}>
                  {facts.map(({ icon: Icon, text }) => <li key={text}><Icon size={15} aria-hidden /><span>{text}</span></li>)}
                </ul>
              ) : null}
              {profile?.bio ? <p className={styles.makerBio}>{profile.bio}</p> : official ? <p className={styles.makerBio}>{t('communityHome.officialBio')}</p> : null}
              <div className={styles.makerActions}>
                {own && profile ? <button type="button" className={styles.makerEdit} onClick={() => setEditing(true)} data-creator-edit>{t('communityHome.editProfile')}</button>
                  : profile ? (
                    <button type="button" className={following ? styles.makerFollowing : styles.makerFollow} disabled={busy} onClick={follow} data-creator-follow={following ? 'on' : 'off'}>
                      {following ? <><Check size={14} aria-hidden />{t('communityHome.following')}</> : t('communityHome.follow')}
                    </button>
                  ) : null}
                <button type="button" className={styles.makerMore} aria-label={t('communityHome.more')} aria-haspopup="menu"
                  onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.left, y: r.bottom + 4 }); }}>
                  <EllipsisVertical size={16} aria-hidden />
                </button>
              </div>
              {said ? <p role="status" className={styles.makerSaid}>{said}</p> : null}
              <div className={styles.makerFoot}>
                {profile ? (
                  <dl className={styles.makerCounts}>
                    <div><dd>{compact(profile.followers ?? 0, language)}</dd><dt>{t('communityHome.followers')}</dt></div>
                    <div><dd>{compact(profile.following ?? 0, language)}</dd><dt>{t('communityHome.followingCount')}</dt></div>
                  </dl>
                ) : null}
                {profile?.links?.length ? (
                  <div className={styles.makerLinks}>
                    {profile.links.map((href) => { const Icon = linkMark(href); return <a key={href} href={href} target="_blank" rel="noreferrer nofollow" title={hostOf(href)} aria-label={hostOf(href)}><Icon size={16} aria-hidden /></a>; })}
                  </div>
                ) : null}
              </div>
            </>
          )}
        </aside>
        <main className={styles.makerMain}>
          <header className={styles.makerMainHead}>
            <h2>{t('communityHome.creatorWorksLabel')}</h2>
            {kinds.length > 1 ? (
              <div className={styles.makerKinds} role="tablist" aria-label={t('communityHome.creatorWorksLabel')}>
                {(['all', ...kinds] as const).map((k) => (
                  <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => setKind(k)}>
                    {k === 'all' ? t('communityHome.creatorAll') : label(k)}
                  </button>
                ))}
              </div>
            ) : null}
          </header>
          {shown.length ? <div className={styles.resources}>{shown.map((r) => <ResourceCard key={r.key} resource={r} />)}</div>
            : <p className={styles.profileEmpty}>{own ? t('communityHome.creatorEmptyOwn') : t('communityHome.creatorEmpty')}</p>}
        </main>
      </div>
      {menu ? (
        <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={[
          ...(profile ? [{ id: 'link', label: t('communityHome.copyProfileLink'), icon: <Link2 size={15} />, onSelect: () => void copy(`https://openfilm.dev/@${name}`, t('communityHome.profileLinkCopied')) }] : []),
          ...(own ? [{ id: 'submissions', label: t('appMenu.mySubmissions'), icon: <Upload size={15} />, onSelect: onSubmissions }]
            : profile ? [{ id: 'report', label: t('communityHome.reportMaker'), icon: <Flag size={15} />, onSelect: () => { window.open(`mailto:support@openfilm.dev?subject=${encodeURIComponent(`Report @${name}`)}&body=${encodeURIComponent(`https://openfilm.dev/@${name}`)}`); } }] : []),
        ]} />
      ) : null}
    </div>
  );
}

/** One's own page, written: the shown name, the @name, pronouns, what they do, where, a line, other pages. */
function ProfileEditor({ profile, saving, onSave, onCancel }: { profile: MakerProfile; saving: boolean; onSave: (words: MakerWords) => void; onCancel: () => void }) {
  const t = useT();
  const [w, setW] = React.useState({
    displayName: profile.displayName, name: profile.name, pronouns: profile.pronouns ?? '', headline: profile.headline ?? '',
    location: profile.location ?? '', bio: profile.bio, links: (profile.links ?? []).join('\n'),
  });
  const set = (k: keyof typeof w) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setW({ ...w, [k]: k === 'name' ? e.target.value.toLowerCase() : e.target.value });
  const field = (k: keyof typeof w, label: string, max: number, more: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className={styles.makerField}><span>{label}</span><input value={w[k]} onChange={set(k)} maxLength={max} {...more} /></label>
  );
  const save = () => onSave({
    ...(w.name !== profile.name ? { name: w.name } : {}),
    displayName: w.displayName.trim() || profile.name, pronouns: w.pronouns.trim(), headline: w.headline.trim(), location: w.location.trim(), bio: w.bio.trim(),
    links: w.links.split(/\s+/).map((l) => l.trim()).filter(Boolean).slice(0, 5),
  });
  return (
    <div className={styles.makerEditor} data-creator-editor>
      <h2>{t('communityHome.editProfile')}</h2>
      {field('displayName', t('assetDrawer.shareDisplayName'), 60)}
      <label className={styles.makerField}><span>{t('communityHome.handle')}</span><span className={styles.makerAt}>@<input value={w.name} onChange={set('name')} maxLength={30} spellCheck={false} /></span></label>
      {w.name !== profile.name ? <p className={styles.makerNote}>{t('communityHome.renameNote')}</p> : null}
      {field('pronouns', t('communityHome.pronouns'), 24, { placeholder: t('communityHome.pronounsPlaceholder') })}
      {field('headline', t('communityHome.headline'), 60, { placeholder: t('communityHome.headlinePlaceholder') })}
      {field('location', t('communityHome.location'), 40)}
      <label className={styles.makerField}><span>{t('communityHome.bio')}</span><textarea value={w.bio} onChange={set('bio')} maxLength={160} placeholder={t('communityHome.bioPlaceholder')} /></label>
      <label className={styles.makerField}><span>{t('communityHome.links')}</span><textarea value={w.links} onChange={set('links')} rows={3} placeholder="https://" spellCheck={false} /></label>
      <p className={styles.makerNote}>{t('communityHome.linksNote')}</p>
      <div className={styles.makerEditorActions}>
        <button type="button" className={styles.makerFollow} disabled={saving} onClick={save}>{t('communityHome.saveProfile')}</button>
        <button type="button" className={styles.makerEdit} disabled={saving} onClick={onCancel}>{t('communityHome.cancel')}</button>
      </div>
    </div>
  );
}
