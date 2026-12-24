/** The Community home, tutorials and creator profiles. */
import * as React from 'react';
import { ArrowLeft, ArrowRight, ArrowUpDown, BadgeCheck, Bookmark, Building2, CalendarDays, ChevronRight, Clapperboard, Copy, Ellipsis, Flag, Globe, Heart, Info, Link2, Loader2, MapPin, MessageCircle, Paintbrush, Pause, Play, Plus, UserRound, X, type LucideIcon } from 'lucide-react';
import { ARTICLE_ICON, AssetsIcon, FILM_ICON, PLUGIN_ICON, SKILL_ICON } from '../feature-kinds';
import { WEBSITE, contactId, linkWords, platformName, platformOf, type SocialPlatform } from '@/lib/social-links';
import { Toast, useToast } from '../Toast';
import { SocialIcons, SocialMark, useLeave } from './SocialLinks';
import { useLanguage, useT } from '@/i18n';
import type { CommunityTutorial } from '@/lib/community-tutorials';
import { homeKinds, type HeroSlide, type HomeMain, type HomeMore } from '@/lib/community-featured';
import { useCoverTones, type CoverTone } from '@/lib/cover-tone';
import { ArticlePage } from './ArticlePage';
import { ShareButton } from '../ShareButton';
import { ArticlesPage, ArticleTile, PostColumn } from './ArticlesPage';
import { ProfileSettings } from './ProfileSettings';
import { makerName, byOpenFilm } from '@/lib/library';
import { askPublishKind, nameTyped, shareApi, type CommunityPerson, type CommunityProfile, type CommunityProfileWords } from '@/lib/community-share';
import { showPluginsLine, usePluginsWindow, type PluginsLine } from '@/lib/plugins-window';
import { createPortal } from 'react-dom';
import { useSocial } from '@/lib/community-social';
import { usePublicMaker } from '@/lib/community-profiles';
import { askedToSignIn, requireAccount } from '@/lib/sign-in-gate';
import { cached, readCached, setCached } from '@/lib/community-cache';
import { CardPicture } from './CardPicture';
import { HERO_SLIDE_MS, slideClock } from '@/lib/slide-clock';
import { ContextMenu } from '../ContextMenu';
import { backgroundOf } from '@/lib/profile-backgrounds';
import { BackgroundView } from './ProfileBackgrounds';
import { SidePageMenuButton, useSidePageLead } from '../SidePage';
import { CommunityPageHead } from '../CommunityFrame';
import { Shelf, ShelfCards, ShelfSkeleton } from './CommunityShelf';
import { MakerPicture, WorkCount } from './WorkPage';
import { ReportButton, ReportDialog } from './ReportDialog';
import { FilmCard as CommunityFilmCard } from './FilmCard';
import { CollectionGrid } from './FilmCollections';
import { useCollections } from '@/lib/film-collections';
import type { FilmExample, PictureLook } from '@/lib/film-pages';
import styles from './CommunityHome.module.css';

export interface HeroTile {
  key: string; kind: 'film' | 'skill'; title: string; description: string; owner?: string; length?: string | null;
  src?: string | null; direct?: string; look?: PictureLook; mark?: (size: number) => React.ReactNode;
  /** what to do with it at once, the banner's first button: 做同款, a skill's next step (Install, Try now); none: its page alone */
  act?: HeroAct;
  onOpen: () => void;
}
export interface HeroAct { text: string; title?: string; icon: LucideIcon; run: () => void; busy?: boolean; disabled?: boolean }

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

/** A card's author, shown by their avatar and public display name. */
export function Byline({ owner }: { owner?: string | undefined }) {
  const profile = usePublicMaker(owner ?? '');
  if (!owner) return null;
  return (
    <span className={styles.byline}>
      <MakerPicture name={owner} size={16} avatar={profile?.avatar ?? null} fallback={<MakerMark name={owner} />} />
      <span className={styles.ellipsis}>{profile?.displayName || makerName(owner)}</span>
    </span>
  );
}

const lessMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

const HERO_KINDS = {
  film: { icon: FILM_ICON, label: 'communityHome.heroFilm', open: 'film.watch' },
  skill: { icon: SKILL_ICON, label: 'communityHome.heroSkill', open: 'communityHome.heroDetails' },
} as const;

/** Use the cover's colours behind narrow artwork and the icon's own light for tools. */
function HeroArtwork({ tile, lead = false }: { tile: HeroTile; lead?: boolean }) {
  const [failed, setFailed] = React.useState<string | null>(null);
  const Icon = HERO_KINDS[tile.kind].icon;
  const src = failed === tile.src ? null : tile.src;
  const contain = tile.kind !== 'film' || (tile.look?.shape ?? 1) < 1;
  return (
    <span className={styles.heroArtwork} data-contain={contain || undefined} aria-hidden>
      {src ? (
        <>
          <img className={styles.heroBlur} src={tile.look?.lqip ?? tile.direct ?? src} loading={lead ? 'eager' : 'lazy'} alt="" draggable={false} />
          <CardPicture src={src} direct={tile.direct} look={tile.look} lazy={!lead} onFailed={() => setFailed(src)} />
        </>
      ) : (
        <span className={styles.heroMark}>
          {tile.mark && <span className={styles.heroGlow}>{tile.mark(112)}</span>}
          {tile.mark ? tile.mark(lead ? 86 : 68) : <Icon size={lead ? 50 : 32} />}
        </span>
      )}
    </span>
  );
}

function HeroByline({ tile }: { tile: HeroTile }) {
  return (
    <span className={styles.heroByline}>
      <Byline owner={tile.owner} />
      {tile.length && <span>{tile.length}</span>}
    </span>
  );
}

function HeroPicture({ tile, lead = false }: { tile: HeroTile; lead?: boolean }) {
  return (
    <button type="button" className={styles.heroFrame} aria-label={tile.title}
      data-hero-picture={tile.key} data-hero-kind={tile.kind} onClick={tile.onOpen}>
      <HeroArtwork tile={tile} lead={lead} />
      {!lead && <span className={styles.heroCaption}>
        <span className={styles.ellipsis}>{tile.title}</span>
        <HeroByline tile={tile} />
      </span>}
    </button>
  );
}

/** One turn of the banner: the lead's words on its cover's own ground (lib/cover-tone), what to do with it, then the covers. */
function HeroFace({ slide, tone, steps, heading, live = 'off' }: {
  slide: HeroSlide<HeroTile>; tone: CoverTone | null; /** back, on and stop, after its buttons */ steps?: React.ReactNode;
  heading?: React.Ref<HTMLButtonElement>; live?: 'off' | 'polite';
}) {
  const t = useT();
  const { section, lead: tile, preview } = slide;
  const { icon: Icon, label, open } = HERO_KINDS[tile.kind];
  const { act } = tile;
  const showSummary = tile.kind !== 'film' && !!tile.description;
  const frames = [tile, ...preview];
  const iconsOnly = frames.every(item => item.mark && !item.src);
  const layout = iconsOnly ? 'icons' : section === 'skills' ? 'print' : 'stills';
  return (
    <div className={styles.hero} data-hero-section={section} data-tone={tone ? (tone.light ? 'light' : 'dark') : undefined}
      style={tone ? { '--ground': tone.ground } as React.CSSProperties : undefined}>
      <div className={styles.heroStory} aria-live={live}>
        <div className={styles.heroMeta}>
          <Icon size={15} aria-hidden />{t(label)}
          {showSummary && tile.owner && <span className={styles.ellipsis}>@{tile.owner}</span>}
        </div>
        <h1><button ref={heading} type="button" onClick={tile.onOpen} title={tile.title}>{tile.title}</button></h1>
        {showSummary ? <p>{tile.description}</p> : <HeroByline tile={tile} />}
      </div>
      <div className={styles.heroActions}>
        {act ? (
          <button type="button" onClick={act.run} title={act.title} disabled={act.busy || act.disabled} data-hero-act="">
            {act.busy ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <act.icon size={15} aria-hidden />}{act.text}
          </button>
        ) : null}
        <button type="button" onClick={tile.onOpen} data-hero-open="">{tile.kind === 'film' ? <Play size={14} fill="currentColor" aria-hidden /> : null}<span className={styles.ellipsis}>{t(open)}</span></button>
        {steps}
      </div>
      <div className={styles.heroArt} data-layout={layout}>
        {frames.map(item => <HeroPicture key={item.key} tile={item} lead={item === tile} />)}
      </div>
    </div>
  );
}

/* how long the turn before stays over the next while it fades out */
const HERO_FADE_MS = 320;

/**
 * The first page's banner: a film to remix, then a skill to install, each turn 7 seconds. Pointed at or reached by the
 * keyboard it waits. After its buttons are its steps: back, on, and stop, whose thin ring says how far this turn is
 * (River, 2026-12-22: a bar filling under the banner drew the eye). The same clock drives turns at every width, even
 * without animations.
 */
function Hero({ slides, held = false }: { slides: readonly HeroSlide<HeroTile>[]; /** something is open over the page */ held?: boolean }) {
  const t = useT();
  /* Keep the current kind when another shelf finishes loading. */
  const [selected, select] = React.useState<HeroSlide<HeroTile>['section'] | null>(null);
  const total = slides.length;
  const index = Math.max(0, slides.findIndex(slide => slide.section === selected));
  const step = React.useCallback((by: number) => select(slides[(index + by + total) % total]!.section), [slides, index, total]);
  const slide = slides[index]!;
  const tones = useCoverTones(slides.map(({ lead }) => lead));
  const [paused, setPaused] = React.useState(lessMotion);
  const [hidden, setHidden] = React.useState(() => document.hidden);
  const [pointed, setPointed] = React.useState(false);
  const [focused, setFocused] = React.useState(false);
  const [visible, setVisible] = React.useState(true);
  const box = React.useRef<HTMLElement>(null);
  const heading = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    const update = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', update);
    const watch = new IntersectionObserver(([entry]) => setVisible(Boolean(entry?.isIntersecting)));
    if (box.current) watch.observe(box.current);
    return () => { watch.disconnect(); document.removeEventListener('visibilitychange', update); };
  }, []);

  const clock = React.useMemo(() => slideClock(), [slide.lead.key]);
  const running = total > 1 && !paused && !hidden && visible && !held && !pointed && !focused;
  React.useEffect(() => {
    if (!running) return;
    clock.run(performance.now());
    const timer = window.setTimeout(() => step(1), clock.left(performance.now()));
    return () => { window.clearTimeout(timer); clock.stop(performance.now()); };
  }, [running, clock, step]);

  /* the turn before, as it was drawn last, fades out over this one, which is drawn in place, so what has the focus keeps it */
  const face = { slide, tone: tones[index] ?? null };
  const drawn = React.useRef(face);
  const [leaving, setLeaving] = React.useState<typeof face | null>(null);
  React.useLayoutEffect(() => {
    const before = drawn.current;
    drawn.current = face;
    if (before.slide.lead.key !== slide.lead.key) setLeaving(before);
  });
  React.useEffect(() => {
    if (!leaving) return undefined;
    const gone = window.setTimeout(() => setLeaving(null), HERO_FADE_MS);
    return () => window.clearTimeout(gone);
  }, [leaving]);

  const toggle = t(paused ? 'communityHome.heroPlay' : 'communityHome.heroPause');
  const steps = total > 1 ? (
    <div className={styles.heroSteps}>
      <button type="button" aria-label={t('communityHome.heroPrev')} title={t('communityHome.heroPrev')} onClick={() => step(-1)}><ArrowLeft size={15} aria-hidden /></button>
      <button type="button" aria-label={t('communityHome.heroNext')} title={t('communityHome.heroNext')} onClick={() => step(1)}><ArrowRight size={15} aria-hidden /></button>
      <button type="button" aria-label={toggle} title={toggle} onClick={() => {
        if (paused) { setPointed(false); setFocused(false); }
        setPaused(!paused);
      }}>
        <svg viewBox="0 0 32 32" className={styles.heroProgress} aria-hidden>
          <circle key={slide.lead.key} cx="16" cy="16" r="15" pathLength="1"
            style={{ animationDuration: `${HERO_SLIDE_MS}ms`, animationPlayState: running ? 'running' : 'paused' }} />
        </svg>
        {paused ? <Play size={13} fill="currentColor" aria-hidden /> : <Pause size={14} aria-hidden />}
      </button>
    </div>
  ) : null;
  return (
    <section ref={box} className={styles.banner} aria-roledescription="carousel" aria-label={t('communityHome.heroEyebrow')} data-community-hero={slide.lead.key}
      onPointerEnter={e => { if (e.pointerType === 'mouse') setPointed(true); }} onPointerLeave={() => setPointed(false)}
      onFocus={e => setFocused(e.target.matches(':focus-visible'))} onBlur={() => setFocused(false)}
      onKeyDown={e => {
        if (total < 2 || e.altKey || e.metaKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
        e.preventDefault();
        // The pictures are replaced on each turn. Keep keyboard focus in the banner.
        if (e.target instanceof HTMLElement && e.target.hasAttribute('data-hero-picture')) heading.current?.focus({ preventScroll: true });
        step(e.key === 'ArrowLeft' ? -1 : 1);
      }}>
      <HeroFace {...face} steps={steps} heading={heading} live={paused || focused ? 'polite' : 'off'} />
      {leaving ? <div key={leaving.slide.lead.key} className={styles.heroLeaving} aria-hidden inert><HeroFace {...leaving} steps={steps} /></div> : null}
    </section>
  );
}

export function CreatorSearchCaption({ name }: { name: string }) {
  const t = useT();
  const language = useLanguage();
  const followers = usePublicMaker(name)?.followers;
  return <>@{name}{followers == null ? null : ` · ${t(followers === 1 ? 'communityHome.followersOne' : 'communityHome.followersMany').replace('{n}', compact(followers, language))}`}</>;
}

/** A compact result that identifies a creator by name and account. */
export function CreatorCard({ name, identity, onOpen }: { name: string; identity?: { name: string; displayName: string; avatar: string | null }; onOpen: () => void }) {
  const fetched = usePublicMaker(identity ? '' : name);
  const profile = identity ?? fetched;
  const handle = profile?.name ?? name;
  return (
    <button type="button" className={styles.creator} data-community-creator={handle} onClick={onOpen}>
      <MakerPicture name={handle} size={40} avatar={profile?.avatar ?? null} fallback={<MakerMark name={handle} size={40} />} />
      <span className={styles.creatorIdentity}>
        <span className={`${styles.creatorName} ${styles.ellipsis}`}>{profile?.displayName || makerName(handle)}</span>
        <span className={styles.creatorHandle}><CreatorSearchCaption name={handle} /></span>
      </span>
    </button>
  );
}

/* where each kind's name leads, on the first page */
const HOME_LINES: Record<HomeMain | HomeMore, PluginsLine> = {
  films: 'examples', skills: 'skills', assets: 'assets', plugins: 'plugins', posts: 'tutorials', creators: 'creators', benchmark: 'benchmark',
};

/**
 * The Community's first page, laid out by what matters to someone opening it (River, 2026-12-22): a banner with one
 * thing to do at once, the places, then a shelf of each of the four kinds people come for, each with a few words of what
 * can be done with it; the other kinds are named at its foot and shown on their own pages.
 */
export function CommunityHome({ status, waiting = false, held = false, heroSlides, films, skills, assets, plugins, homeOrder }: {
  status: React.ReactNode; heroSlides: readonly HeroSlide<HeroTile>[];
  /** what orders the shelves is still read (the first time ever, a moment at most): their places, not cards that would move */
  waiting?: boolean;
  /** something is open over the page (a film being copied): the banner waits */
  held?: boolean;
  films: readonly React.ReactNode[];
  /** null: the Community's list of them is still being read, the first time ever */
  skills: readonly React.ReactNode[] | null;
  /** packs, as every place lists them (library/CommunityAssets PackCard) */
  assets: readonly React.ReactNode[];
  plugins: readonly React.ReactNode[];
  homeOrder?: readonly string[] | undefined;
}) {
  const t = useT();
  const lead = useSidePageLead();
  if (waiting) {
    return (
      <div className={styles.page} data-community-scroll="" data-community-home="">
        {/* the banner's place kept, so nothing moves down as it comes (River, 2026-12-05: on each start the page jumped) */}
        <div className={styles.column}><div className={styles.banner} aria-busy="true"><div className={styles.hero} /></div>{lead}<div className={styles.notes}>{status}</div><ShelfSkeleton /></div>
      </div>
    );
  }
  const shelves: Record<HomeMain, { title: string; note: string; cards: readonly React.ReactNode[] | null; grid: string }> = {
    films: { title: t('communityHome.films'), note: t('communityHome.filmsNote'), cards: films, grid: styles.gridFilms! },
    skills: { title: t('assetDrawer.tab_skills'), note: t('communityHome.skillsNote'), cards: skills, grid: styles.gridRows! },
    assets: { title: t('communityHome.assets'), note: t('communityHome.assetsNote'), cards: assets, grid: styles.gridFilms! },
    plugins: { title: t('assetDrawer.tab_plugins'), note: t('communityHome.pluginsNote'), cards: plugins, grid: styles.gridRows! },
  };
  const names: Record<HomeMore, string> = { posts: t('communityHome.tutorials'), creators: t('communityHome.creators'), benchmark: t('communityHome.benchmark') };
  const { main, more } = homeKinds(homeOrder);
  return (
    <div className={styles.page} data-community-scroll="" data-community-home="">
      <div className={styles.column}>
        {heroSlides.length ? <Hero slides={heroSlides} held={held} /> : null}
        {lead}
        <div className={styles.notes}>{status}</div>
        {main.map((kind) => {
          const { title, note, cards, grid } = shelves[kind];
          return <Shelf key={kind} title={title} note={note} all={() => showPluginsLine(HOME_LINES[kind])}><ShelfCards grid={grid} cards={cards} scroll /></Shelf>;
        })}
        <nav className={styles.homeMore} aria-label={t('communityHome.moreKinds')} data-community-more="">
          {more.map((kind) => <button key={kind} type="button" onClick={() => showPluginsLine(HOME_LINES[kind])}>{names[kind]}<ChevronRight size={14} aria-hidden /></button>)}
        </nav>
      </div>
    </div>
  );
}

/**
 * The Articles place: every article the Community lists (library/ArticlesPage); one of them by its owner and name
 * (`<owner>/<name>`, its sub-level: a card, a link, 作品管理's "See in the Community") read (library/ArticlePage).
 */
export function TutorialsPage() {
  const win = usePluginsWindow();
  const sub = win.line === 'tutorials' ? win.sub : null;
  const [owner, name] = sub?.split('/') ?? [];
  if (owner && name) return <ArticlePage key={sub} owner={owner} name={name} />;
  return <ArticlesPage />;
}

export function CreatorsPage({ makers, onMaker }: { makers: ReadonlyArray<{ name: string; count: number }>; onMaker: (name: string) => void }) {
  const t = useT();
  return (
    <div className={styles.page} data-community-scroll="" data-community-creators="">
      <div className={styles.column}>
        <CommunityPageHead title={t('communityHome.creators')} note={t('communityHome.creatorsNote')} />
        <div className={styles.gridCreators}>{makers.map(m => <CreatorCard key={m.name} name={m.name} onOpen={() => onMaker(m.name)} />)}</div>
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
  /** a plugin's or a skill's mark, its row's (they are rows), and what it does in a line */
  icon?: React.ReactNode;
  /** a post: drawn as its card in All (library/ArticlesPage ArticleTile), as the timeline shows it in its tab */
  article?: CommunityTutorial;
  /** a film: drawn as every place lists one (library/FilmCard) */
  film?: FilmExample;
  summary?: string;
  onOpen: () => void;
}
/* the sorts of work a page has, in the order its tabs list them (a film's notes are read under their film) */
const CREATOR_KINDS = ['films', 'articles', 'plugins', 'skills', 'assets'] as const;
export type CreatorKind = (typeof CREATOR_KINDS)[number];

/** What a maker's page says, and what of it its owner writes. */
type MakerProfile = CommunityProfile;
type MakerWords = CommunityProfileWords;

export { SocialMark };

/** An organisation: an @name in it is that maker's page here. */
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
 * The tick of an account OpenFilm vouches for: pointed at, what it means in a word; pressed, a card saying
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

/* each sort's mark, at its card's foot */
/* as Publish and the Community's chips mark them (feature-kinds) */
const KIND_MARK: Record<CreatorKind, React.ComponentType<{ size?: number; strokeWidth?: number }>> = { films: FILM_ICON, articles: ARTICLE_ICON, plugins: PLUGIN_ICON, skills: SKILL_ICON, assets: AssetsIcon };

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
      {resource.kind === 'plugins' && !resource.entry ? null
        : stat('likes', Heart, counted?.likes ?? 0, 'communityHome.statLikesTip', liked)}
      {resource.kind === 'plugins' ? (resource.users ? <WorkCount kind="installs" value={resource.users} /> : null)
        : resource.users !== undefined ? stat('gets', UserRound, resource.users ?? 0, 'communityHome.statGetsTip')
        : stat('comments', MessageCircle, counted?.comments ?? 0, 'communityHome.statCommentsTip')}
    </span>
  );
}

/**
 * A film or assets, a card: its picture (a film plays while pointed at; its length, or how many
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

/** A plugin or a skill, a row: its mark in a tile, its name, its numbers, what it does in a line. */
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
 * A maker's page, laid out as a profile: their background across the top (one OpenFilm draws; 3:1),
 * their picture over its lower edge at the left, and in the row beside it, at the right, what one does there
 * (another's: More and Follow; one's own: More, Edit profile and the creator studio). Under it, who they are: their name
 * and tick, `@name`, their signature, their words (three lines, "more" for About), where they are and their accounts
 * elsewhere in one quiet line, then how many they follow, follow them and the likes their works have, the counts that
 * open the lists. More holds the page's address, About and a report. Then their work: tabs (All, then each sort they
 * have), the order (latest, popular) at the tabs' right. All is one grid of everything, each card saying its sort; a
 * sort's tab, that sort alone. A pack is one work. One who has none: one's own page says what to publish first, another's
 * that there is nothing yet.
 */
export function CreatorPage({ name, resources: given, saved = [], liked = [], profile, account = profile ? true : null, own, signedIn, following, onEdit, onFollow, onPictured, onFollowsChanged }: {
  name: string; resources: CreatorResource[];
  /** one's own page: what they bookmarked and what they liked (the newest first), each a view of the page beside their
     works; they are the person's alone, so another's page has neither */
  saved?: CreatorResource[]; liked?: CreatorResource[];
  profile: MakerProfile | null;
  /** whether the name has an account in the Community (null: not known yet, its page being read or not reached, Follow
     shown): one with none is no one, its page saying the account does not exist */
  account?: boolean | null;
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
  /* their collections of their films (library/FilmCollections): a tab after their films, in their works' view */
  const everyones = useCollections();
  const collections = viewing === 'home' ? everyones.filter((c) => c.owner === name) : [];
  const tabs: Array<CreatorKind | 'collections'> = kinds.flatMap((k) => (k === 'films' && collections.length ? [k, 'collections' as const] : [k]));
  const [tab, setTab] = React.useState<CreatorKind | 'collections' | 'all'>('all');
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
  const label = (k: CreatorKind | 'collections') => (k === 'collections' ? t('collection.many') : t(`communityHome.creatorKind_${k}`));
  const likesOf = (r: CreatorResource) => (r.entry ? social.counts[r.entry]?.likes ?? 0 : 0);
  const ordered = (list: CreatorResource[]) => (sort === 'popular' ? [...list].sort((a, b) => likesOf(b) + (b.users ?? 0) - (likesOf(a) + (a.users ?? 0))) : list);
  /* the likes their works got (whatever view is shown) */
  const likes = given.reduce((sum, r) => sum + likesOf(r), 0);
  /* no one signed in: the sign-in window asks, and they follow once they are */
  const change = (on: boolean) => {
    setBusy(true);
    void onFollow(on).catch((e: unknown) => {
      if (!askedToSignIn(e, 'follow', () => change(on), { name: shownName })) say(e instanceof Error ? e.message : String(e));
    }).finally(() => setBusy(false));
  };
  const follow = () => { if (signedIn || requireAccount('follow', () => change(true), { name: shownName })) change(!following); };
  const links = (profile?.links ?? []).map((href) => ({ href, platform: platformOf(href) }));
  const bio = profile?.bio || (official ? t('communityHome.officialBio') : '');
  /* their organisation (kept in the profile's headline, ProfileSettings), an @name in it their page */
  const company = profile?.headline?.trim() ?? '';
  const background = backgroundOf(name, profile?.banner);
  /* the tab shown: one gone (its last work taken down) is All again */
  const at: CreatorKind | 'collections' | 'all' = tab !== 'all' && tabs.includes(tab) ? tab : 'all';
  const shown = ordered(at === 'all' ? resources : resources.filter((r) => r.kind === at));
  /* a sort's works in its own cards: plugins and skills rows, films and assets pictures; posts in All as the home's post
     cards, in their own tab one under another as the timeline shows them (River, 2026-12-05: "个人主页的帖子样式不对") */
  const works = (list: CreatorResource[], k: CreatorKind, all = false) => (k === 'articles'
    ? all
      ? <div className={styles.creatorPosts} data-creator-grid={k}>{list.map((r) => (r.article ? <ArticleTile key={r.key} article={r.article} /> : null))}</div>
      : <div data-creator-grid={k}><PostColumn articles={list.flatMap((r) => (r.article ? [r.article] : []))} say={say} /></div>
    : k === 'plugins' || k === 'skills'
    ? <div className={styles.rows} data-creator-grid={k}>{list.map((r) => <RowCard key={r.key} resource={r} />)}</div>
    : <div className={styles.resources} data-creator-grid={k}>{list.map((r) => (r.film ? <CommunityFilmCard key={r.key} film={r.film} own /> : <VisualCard key={r.key} resource={r} />))}</div>);
  const more = (
    <button type="button" className={styles.makerMore} aria-label={t('communityHome.more')} title={t('communityHome.more')} aria-haspopup="menu" aria-expanded={Boolean(menu)} data-creator-more
      onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu(menu ? null : { x: r.right, y: r.bottom + 6 }); }}>
      <Ellipsis size={18} aria-hidden />
    </button>
  );
  /* a name with no account in the Community is no one: everything there is an account's (River: "现在我们一切都需要账号的"),
     so its page says the account does not exist, with the way back; OpenFilm's own always is */
  if (account === false && !official && !own) {
    return (
      <div className={styles.page} data-community-scroll="" data-creator-page={name} data-creator-missing="">
        <div className={styles.profile}>
          <div className={styles.profileTop}>
            <div className={styles.profileBand} style={{ background: 'var(--bg-field)' }} aria-hidden />
            <div className={styles.profileBar}>
              <span className={styles.profilePicture}><span className={styles.profileBlank}><UserRound size={44} aria-hidden /></span></span>
            </div>
          </div>
          <header className={styles.profileWho}>
            <h1 className={styles.makerName}>@{name}</h1>
            <p className={styles.makerBio}>{t('communityHome.noAccountTitle')}</p>
            <p className={styles.profileHandle}>{t('communityHome.noAccountNote')}</p>
            <div className={`${styles.makerActions} mt-4`}>
              <button type="button" className={styles.makerEdit} onClick={() => showPluginsLine('featured')} data-creator-missing-back="">{t('communityHome.pageFailedBack')}</button>
            </div>
          </header>
        </div>
      </div>
    );
  }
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
              <MakerPicture name={name} size={128} avatar={profile?.avatar ?? null} fallback={<MakerMark name={name} size={128} />} />
            </span>
            {/* at once, not once their page is read: one's own page its Edit and studio; another's Follow */}
            <div className={styles.makerActions}>
              {profile || official ? more : null}
              {own ? (profile ? (
                <>
                  <button type="button" className={styles.makerEdit} disabled={editing !== null} onClick={() => setEditing('profile')} data-creator-edit>{t('communityHome.editProfile')}</button>
                  <button type="button" className={styles.makerEdit} onClick={() => showPluginsLine('studio')} data-creator-studio>{t('studio.title')}</button>
                </>
              ) : null) : (
                <button type="button" className={following ? styles.makerFollowing : styles.makerFollow} disabled={busy} onClick={follow} data-creator-follow={following ? 'on' : 'off'}>
                  {following ? <><span className={styles.followOn}>{t('communityHome.following')}</span><span className={styles.followOff}>{t('studio.unfollow')}</span></> : t('communityHome.follow')}
                </button>
              )}
            </div>
          </div>
        </div>
        <header className={styles.profileWho} aria-label={shownName}>
          <h1 className={styles.makerName}>{shownName}{official ? <VerifiedTick size={22} className={styles.makerTick} /> : null}</h1>
          <p className={styles.profileHandle}>
            <span data-creator-handle>@{profile?.name ?? name}</span>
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
              <button type="button" onClick={() => setPeopleOpen('followers')} data-creator-stat="followers"><b>{compact(profile.followers ?? 0, language)}</b> {t(profile.followers === 1 ? 'studio.statFollowerOne' : 'studio.statFollowers')}</button>
              {likes ? <span data-creator-stat="likes"><b>{compact(likes, language)}</b> {t('studio.statLikes')}</span> : null}
            </p>
          ) : null}
        </header>
        {resources.length || (own && profile) ? (
          <div className={styles.profileTabs}>
            <div role="tablist" aria-label={shownName} className={styles.profileTabList}>
              <button type="button" role="tab" aria-selected={at === 'all'} onClick={() => setTab('all')} data-creator-tab="all"><span data-label={t('communityHome.profileAll')}><b>{t('communityHome.profileAll')}</b></span></button>
              {/* its kinds, each a tab, even one alone (a maker with packs alone has 全部 and 素材) */}
              {tabs.length ? tabs.map((k) => (
                <button key={k} type="button" role="tab" aria-selected={at === k} onClick={() => setTab(k)} data-creator-tab={k}><span data-label={label(k)}><b>{label(k)}</b></span></button>
              )) : null}
            </div>
            {/* how many the tab shown has, beside the order */}
            {shown.length && at !== 'collections' ? <span className={styles.profileCount} data-creator-count={shown.length}>{(shown.length === 1 ? t('communityHome.searchWorksOne') : t('communityHome.searchWorks').replace('{n}', compact(shown.length, language)))}</span> : <span className={styles.profileCount} aria-hidden />}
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
                  {([['film', FILM_ICON], ['code', PLUGIN_ICON], ['pack', AssetsIcon]] as const).map(([k, Icon]) => (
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
            /* All: each sort its own section, in the tabs' order, its first few in its own cards;
               a sort's tab, all of it */
            at === 'all' && tabs.length > 1 ? tabs.map((k) => {
              if (k === 'collections') {
                return (
                  <section key={k} className={styles.kindSection} data-creator-section={k}>
                    <h2><button type="button" onClick={() => setTab(k)}>{label(k)}<ChevronRight size={16} aria-hidden /></button></h2>
                    <CollectionGrid collections={collections.slice(0, 4)} own className={styles.resources} />
                  </section>
                );
              }
              const list = ordered(resources.filter((r) => r.kind === k));
              const rows = k === 'plugins' || k === 'skills';
              return (
                <section key={k} className={styles.kindSection} data-creator-section={k}>
                  <h2><button type="button" onClick={() => setTab(k)}>{label(k)}<ChevronRight size={16} aria-hidden /></button></h2>
                  {works(list.slice(0, k === 'articles' ? 3 : rows ? 6 : 8), k, true)}
                </section>
              );
            }) : at === 'collections' ? <CollectionGrid collections={collections} own className={styles.resources} /> : works(shown, at === 'all' ? kinds[0]! : at)
          )}
        </div>
      </div>
      {editing && profile ? (
        <ProfileSettings profile={profile} choosing={editing === 'background'} onClose={() => setEditing(null)} onSave={(words) => onEdit(words)} onPicture={() => onPictured?.()} />
      ) : null}
      {about ? <AboutDialog name={name} shownName={shownName} profile={profile} bio={bio} links={links} works={resources.length} likes={likes} official={official} own={own}
        onClose={() => setAbout(false)} link={link} onSaid={say} /> : null}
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
 * About a maker: all their words, every account elsewhere, then the page's facts (its address
 * to copy, followers, works, likes, where they are, when they joined), and sharing or reporting it.
 */
function AboutDialog({ name, shownName, profile, bio, links, works, likes, official, own, onClose, link, onSaid }: {
  name: string; shownName: string; profile: MakerProfile | null; bio: string; links: Array<{ href: string; platform: SocialPlatform }>;
  works: number; likes: number; official: boolean; own: boolean; onClose: () => void; link: string;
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
    ...(profile ? [{ key: 'followers', icon: UserRound, text: t(profile.followers === 1 ? 'communityHome.followersOne' : 'communityHome.followersMany').replace('{n}', compact(profile.followers ?? 0, language)) }] : []),
    { key: 'works', icon: Clapperboard, text: t(works === 1 ? 'communityHome.worksOne' : 'communityHome.worksMany').replace('{n}', compact(works, language)) },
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
          <ShareButton url={link} title={profile?.displayName || name} label={t('communityHome.shareProfile')} data="profile" />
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
          <PeopleList key={tab} name={name} which={tab} count={counts[tab]} onOpen={(person) => { close(); showPluginsLine(`author:${person.name}`); }} onChanged={() => { changed.current = true; }} />
        </div>
      </div>
    </div>, document.body);
}

/**
 * A maker's followers, or whom they follow: the latest first, 50 at a time with the way to more. Each person in a line
 * (their picture, name, `@name`, what they do), opening their page; signed in, Follow or Following at the right (none
 * for the person themselves). Over a profile (PeopleDialog) and in the creator studio's Followers.
 */
export function PeopleList({ name, which, count, onOpen, onChanged }: {
  name: string; which: 'followers' | 'following';
  /** how many the page says there are (none: not known): none at all is said at once, and as many rows are drawn
     blank while the list is read */
  count?: number;
  onOpen: (person: CommunityPerson) => void; onChanged?: () => void;
}) {
  const t = useT();
  const language = useLanguage();
  /* `unnamed`: how many more have no page of their own (no name to list them by), said under the list */
  type Page = { people: CommunityPerson[]; next: string | null; signedIn: boolean; unnamed?: number };
  /* the first page as read last, at once (lib/community-cache, kept on this computer; the maker's page reads it as it
     opens); none, when the count says there is no one; read again under it */
  const key = `people:${name}:${which}`;
  const known = React.useCallback((): Page | null => cached<Page>(key) ?? (count === 0 ? { people: [], next: null, signedIn: false } : null), [key, count]);
  const [list, setList] = React.useState<Page | 'failed' | null>(known);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [said, setSaid] = React.useState<string | null>(null);
  /* asked again (Try again, after it was not read) */
  const [again, setAgain] = React.useState(0);
  React.useEffect(() => {
    let live = true;
    setList(known());
    void readCached(key, () => shareApi.people(name, which), true).then((page) => { if (live) setList(page); }, () => { if (live) setList((had) => had ?? 'failed'); });
    return () => { live = false; };
  }, [key, name, which, known, again]);
  const more = (before: string) => {
    void shareApi.people(name, which, before).then((page) => setList((had) => ({ ...page, people: had && had !== 'failed' ? [...had.people, ...page.people] : page.people,
      ...(had && had !== 'failed' && had.unnamed ? { unnamed: had.unnamed } : {}) })), () => {});
  };
  /* followed or not at once, as the service then says (back as it was if it says no) */
  const mark = (who: string, following: boolean) => setList((had) => {
    if (!had || had === 'failed') return had;
    const next = { ...had, people: had.people.map((p) => (p.name === who ? { ...p, following } : p)) };
    setCached(key, { ...next, people: next.people.slice(0, cached<Page>(key)?.people.length ?? next.people.length) }, true);
    return next;
  });
  const follow = (person: CommunityPerson, on = !person.following) => {
    const shown = person.displayName || person.name;
    /* no one signed in: the sign-in window asks, and they follow once they are */
    if (!requireAccount('follow', () => follow(person, true), { name: shown })) return;
    setBusy(person.name); setSaid(null);
    mark(person.name, on);
    void shareApi.follow(person.name, on).then((r) => { onChanged?.(); mark(person.name, r.following ?? on); }, (e: unknown) => {
      mark(person.name, !on);
      if (!askedToSignIn(e, 'follow', () => follow(person, on), { name: shown })) setSaid(e instanceof Error ? e.message : String(e));
    }).finally(() => setBusy(null));
  };
  return (
    <>
      {!list ? (
        /* being read: its rows blank, as many as the count says (up to six) */
        <ol className={styles.peopleRows} aria-busy="true" aria-label={t('gallery.loading')} data-people-reading="">
          {Array.from({ length: Math.min(Math.max(count ?? 3, 1), 6) }, (_, i) => (
            <li key={i} className={styles.person} aria-hidden>
              <span className={styles.personWho}>
                <span className={`${styles.personFace} ${styles.personBlank}`} />
                <span className={styles.personWords}><span className={styles.personBlankLine} /><span className={`${styles.personBlankLine} ${styles.personBlankShort}`} /></span>
              </span>
            </li>
          ))}
        </ol>
      )
        : list === 'failed' ? (
          <div className={styles.peopleNote} role="status">{t('communityHome.peopleFailed')}
            <button type="button" className={styles.peopleRetry} onClick={() => { setList(null); setAgain((n) => n + 1); }} data-people-retry="">{t('communityHome.profileRetry')}</button>
          </div>
        )
          : !list.people.length && !list.unnamed ? <p className={styles.peopleNote}>{t(which === 'followers' ? 'communityHome.peopleNone' : 'communityHome.peopleNoneFollowing')}</p>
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
      {/* those with no page of their own: counted on the page, no name to list them by (the service says how many) */}
      {list && list !== 'failed' && !list.next && list.unnamed ? <p className={styles.peopleNote} data-people-unnamed={list.unnamed}>
        {t(list.people.length ? 'communityHome.peopleUnnamedMore' : 'communityHome.peopleUnnamed').replace('{n}', compact(list.unnamed, language))}</p> : null}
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
