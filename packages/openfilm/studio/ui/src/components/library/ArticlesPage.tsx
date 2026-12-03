/**
 * The Community's posts, set out as Reddit's community pages are (library/ArticlePage reads one): its head with
 * Create post; the boards as chips and the order at the right (hot, new, top over a while); the posts in one column,
 * the pinned first, each a row of who · when · its board, its title, a few lines of it, its cover small at the right
 * when it has one, and like, comments and share under it; beside them, what the Posts are, the rules, and where to
 * chat live (Discord, and the WeChat group in Chinese). Also the card the Community's first page shows a post by, and
 * the row a maker's page lists them in. Every post is read from the Community, OpenFilm's own as anyone's.
 */
import * as React from 'react';
import { BookOpen, ChevronDown, ChevronLeft, ChevronRight, Ellipsis, Flag, Heart, LayoutGrid, Link2, MessageCircle, Pin, Play, Plus, Rows2, Rows4 } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { byOpenFilm, makerName } from '@/lib/library';
import { commentsApi, setLiked, useSocial } from '@/lib/community-social';
import { useMyName, usePublicMaker } from '@/lib/community-profiles';
import { requireAccount } from '@/lib/sign-in-gate';
import { ReportDialog } from './ReportDialog';
import { askPublishKind } from '@/lib/community-share';
import { showPluginsLine } from '@/lib/plugins-window';
import { studioHost } from '@/lib/host';
import { communityChannels, CREATOR_HANDLE } from '@/lib/product-links';
import { workUrl } from '@/lib/work-links';
import {
  ARTICLE_TYPES, BOARD_COLOR, articleAbout, articleEntry, articleMinutes, articleSub, articleTitle, hasPicture, postForm, postPoints, postsInOrder, tutorialsApi, useArticles, usePins,
  type ArticleType, type CommunityTutorial, type PostSort, type TopWithin,
} from '@/lib/community-tutorials';
import { useTypeName } from './ArticlePage';
import { MakerMark } from './CommunityHome';
import { MakerPicture } from './WorkPage';
import { ago, useSocialSaid } from './CommunitySocial';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';
import { SocialLogo } from '../SocialLogo';
import { Toast, useToast } from '../Toast';
import { CardPicture } from './CardPicture';
import { ShareButton } from '../ShareButton';
import styles from './ArticlesPage.module.css';

const open = (a: CommunityTutorial) => showPluginsLine('tutorials', articleSub(a));
/** Write a post (Publish ▾ Post), in a board when one is chosen. */
const write = (board?: ArticleType | null) => askPublishKind('tutorial', board ?? undefined);

/** Whose a post is, as a card's foot says it: their picture and their name (the verified tick is on profiles only). */
function ArticleBy({ owner, size = 20 }: { owner: string; size?: number }) {
  const profile = usePublicMaker(owner);
  const official = byOpenFilm(owner);
  return (
    <span className={styles.by}>
      <MakerPicture name={owner} size={size} avatar={profile?.avatar ?? null} fallback={<MakerMark name={owner} size={size} />} />
      <span className={styles.byName}>{profile?.displayName || (official ? 'OpenFilm' : makerName(owner))}</span>
    </span>
  );
}

function Likes({ entry }: { entry: string }) {
  const social = useSocial();
  const likes = social.counts[entry]?.likes ?? 0;
  return <span className={styles.likes}><Heart size={13} strokeWidth={2} fill={social.liked.has(entry) ? 'currentColor' : 'none'} aria-hidden />{likes.toLocaleString()}</span>;
}

/** A post's board, as Reddit's flair: its word on its own colour. */
export function BoardFlair({ type }: { type: ArticleType }) {
  const typeName = useTypeName();
  return <span className={styles.flair} style={{ '--board': BOARD_COLOR[type] } as React.CSSProperties} data-board={type}>{typeName(type)}</span>;
}

/* a post the pointer rests on is read ahead, its comments too, and the editor that draws its blocks fetched, so it opens at once */
function readAhead(article: CommunityTutorial, language: string) {
  void tutorialsApi.read(article.owner, article.name, language).catch(() => {});
  commentsApi.readAhead(articleEntry(article));
  void import('./ArticleBlockEditor').catch(() => {});
}

/**
 * A post as a card: its cover (or, a post of words only, its words on its board's tint), its board and how long, its
 * title (two lines at most), whose, its likes. `compact` (the home's banner): its cover no taller than `--cover-max`
 * lets it be, and its title on one line.
 */
export function ArticleCard({ article, compact = false }: { article: CommunityTutorial; compact?: boolean }) {
  const language = useLanguage();
  const t = useT();
  const words = !hasPicture(article);
  return (
    <button type="button" className={styles.card} onClick={() => open(article)} onPointerEnter={() => readAhead(article, language)} onFocus={() => readAhead(article, language)}
      data-community-article-card={articleSub(article)} data-compact={compact || undefined}>
      {words ? (
        <span className={`${styles.cover} ${styles.wordsCover}`} style={{ '--board': BOARD_COLOR[article.type] } as React.CSSProperties} data-words-cover="">
          <span>{articleAbout(article, language) || articleTitle(article, language)}</span>
        </span>
      ) : <span className={styles.cover}><CardPicture src={tutorialsApi.cover(article)} look={article.look} /></span>}
      {compact ? null : (
        <span className={styles.kicker}><BoardFlair type={article.type} />
          {article.length > 600 ? <span>{t('articles.minutes').replace('{n}', String(articleMinutes(article.length, article.language)))}</span> : null}
        </span>
      )}
      <span className={styles.cardTitle}>{articleTitle(article, language)}</span>
      {compact ? null : <span className={styles.meta}><ArticleBy owner={article.owner} /><Likes entry={articleEntry(article)} /></span>}
    </button>
  );
}

/** A post as a maker's page lists it: its board, when and how long, its title and two lines of it, its likes and comments, its cover at the right when it has one. */
export function ArticleRow({ article }: { article: CommunityTutorial }) {
  const language = useLanguage();
  const t = useT();
  const social = useSocial();
  const entry = articleEntry(article);
  const counts = social.counts[entry];
  /* as the Posts list it (PostItem): a post of words alone shows none, the drawn covers of posts written before
     `coverDrawn` neither */
  const cover = hasPicture(article) && postForm(article) !== 'text';
  return (
    <button type="button" className={styles.row} data-words={cover ? undefined : ''} onClick={() => open(article)} onPointerEnter={() => readAhead(article, language)} onFocus={() => readAhead(article, language)} data-community-article-row={articleSub(article)}>
      <span className={styles.rowWords}>
        <span className={styles.kicker}>
          <BoardFlair type={article.type} />
          {article.at ? <span>{new Date(article.at).toLocaleDateString(language, { month: 'long', day: 'numeric' })}</span> : null}
          {article.length > 600 ? <span>{t('articles.minutes').replace('{n}', String(articleMinutes(article.length, article.language)))}</span> : null}
        </span>
        <span className={styles.rowTitle}>{articleTitle(article, language)}</span>
        {articleAbout(article, language) ? <span className={styles.rowAbout}>{articleAbout(article, language)}</span> : null}
        <span className={styles.rowCounts}>
          <Likes entry={entry} />
          <span className={styles.likes}><MessageCircle size={13} aria-hidden />{(counts?.comments ?? 0).toLocaleString()}</span>
        </span>
      </span>
      {cover ? <span className={styles.rowCover}><CardPicture src={tutorialsApi.cover(article)} look={article.look} /></span> : null}
    </button>
  );
}

/**
 * A post in the Posts page's column, as Reddit's feed shows one, in the form its kind takes (lib/community-tutorials
 * postForm). Card (Reddit's default): who and when, its title, its board under it; then a film's or a picture's
 * picture large (a film with its play mark), an article's few lines with its picture small at the right, a text post's
 * words; like, comments and share as pills. Compact: the same in less room, no lines of it, a picture small at the right.
 */
function PostItem({ article, pinned, view, say }: { article: CommunityTutorial; pinned: boolean; view: PostView; say: (text: string, error?: boolean) => void }) {
  const t = useT();
  const language = useLanguage();
  const social = useSocial();
  const said = useSocialSaid();
  const typeName = useTypeName();
  const entry = articleEntry(article);
  const liked = social.liked.has(entry);
  const counts = social.counts[entry];
  const about = articleAbout(article, language);
  const form = postForm(article);
  const big = view === 'card' && (form === 'film' || form === 'image');
  /* a picture small at the right: an article's in either view, a film's or a picture's in Compact; a text post never */
  const side = hasPicture(article) && !big && form !== 'text';
  const like = () => { void setLiked(entry, !liked).catch((e: unknown) => say(said(e), true)); };
  const share = () => { void navigator.clipboard?.writeText(workUrl(entry)).then(() => say(t('articles.linkCopied')), () => {}); };
  const picture = <CardPicture src={tutorialsApi.cover(article)} look={article.look} />;
  const me = useMyName();
  const own = Boolean(me && me.toLowerCase() === article.owner.toLowerCase());
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  const [reporting, setReporting] = React.useState(false);
  return (
    <article className={styles.post} data-view={view} data-form={form} data-side={side || undefined} data-community-post={articleSub(article)} data-pinned={pinned || undefined}>
      <button type="button" className={styles.postHit} onClick={() => open(article)} onPointerEnter={() => readAhead(article, language)} onFocus={() => readAhead(article, language)}
        aria-label={articleTitle(article, language)} />
      <div className={styles.postMain}>
        <div className={styles.postMeta}>
          <ArticleBy owner={article.owner} size={view === 'card' ? 24 : 20} />
          {article.at ? <><span aria-hidden className={styles.dot}>•</span><time dateTime={article.at} title={new Date(article.at).toLocaleString(language)}>{ago(article.at, language)}</time></> : null}
          {pinned ? <span className={styles.pin}><Pin size={12} aria-hidden />{t('articles.pinned')}</span> : null}
        </div>
        <h3 className={styles.postTitle}>{articleTitle(article, language)}</h3>
        <div className={styles.postFlair}>
          <BoardFlair type={article.type} />
          {form === 'article' ? <span className={styles.readTime}><BookOpen size={13} aria-hidden />{t('articles.minutes').replace('{n}', String(articleMinutes(article.length, article.language)))}</span> : null}
        </div>
        {view === 'card' && !big && about ? <p className={styles.postAbout} data-lines={form === 'article' ? 2 : 4}>{about}</p> : null}
        {big ? (
          <span className={styles.postMedia}>
            {picture}
            {form === 'film' ? <span className={styles.play} aria-label={typeName('showcase')}><Play size={22} fill="currentColor" aria-hidden /></span> : null}
          </span>
        ) : null}
        <div className={styles.postActs}>
          <button type="button" className={`${styles.pill} ${liked ? styles.liked : ''}`} aria-pressed={liked} onClick={like}
            aria-label={t(liked ? 'social.liked' : 'social.like')} data-post-like={liked ? 'on' : 'off'}>
            <Heart size={16} strokeWidth={2} fill={liked ? 'currentColor' : 'none'} aria-hidden />{(counts?.likes ?? 0).toLocaleString(language)}
          </button>
          <button type="button" className={styles.pill} onClick={() => open(article)} aria-label={t('articles.comments').replace('{n}', String(counts?.comments ?? 0))}>
            <MessageCircle size={16} aria-hidden />{(counts?.comments ?? 0).toLocaleString(language)}
          </button>
          <ShareButton url={workUrl(entry)} title={articleTitle(article, language)} data="post" />
        </div>
      </div>
      {side ? <span className={styles.postThumb}>{picture}</span> : null}
      {/* ⋯ at its top right, as a Reddit post's: its link, and report it (one's own: manage it) */}
      <button type="button" className={styles.postMore} aria-label={t('communityHome.more')} aria-haspopup="menu" aria-expanded={Boolean(menu)} data-post-more=""
        onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu(menu ? null : { x: r.right - 200, y: r.bottom + 4 }); }}><Ellipsis size={16} aria-hidden /></button>
      {menu ? (
        <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={[
          { id: 'copy', label: t('articles.copyLink'), icon: <Link2 size={16} aria-hidden />, onSelect: share },
          own ? { id: 'manage', label: t('ownWork.manage'), icon: <LayoutGrid size={16} aria-hidden />, onSelect: () => showPluginsLine('publish', entry) }
            : { id: 'report', label: t('communityHome.reportMaker'), icon: <Flag size={16} aria-hidden />, onSelect: () => { if (requireAccount('report', () => setReporting(true))) setReporting(true); } },
        ]} />
      ) : null}
      {reporting ? <ReportDialog entry={entry} onClose={() => setReporting(false)} /> : null}
    </article>
  );
}

/** The place's head: its name and its line, Create post at the right (in the board chosen, when there is one). */
function PostsHead({ board }: { board: ArticleType | null }) {
  const t = useT();
  return (
    <header className={styles.head}>
      <div className={styles.headTitle}>
        <h1>{t('articles.title')}</h1>
        <p>{t('articles.intro')}</p>
      </div>
      <button type="button" className={styles.write} onClick={() => write(board)} data-posts-write=""><Plus size={17} strokeWidth={2.2} aria-hidden />{t('articles.write')}</button>
    </header>
  );
}

/**
 * A post on the strip over the posts, as a tile of Reddit's Community highlights: its title over its picture (or on
 * its board's tint), whose at its foot, the pin when it is pinned.
 */
function HighlightCard({ article, pinned }: { article: CommunityTutorial; pinned: boolean }) {
  const language = useLanguage();
  const picture = hasPicture(article);
  return (
    <button type="button" className={styles.highlight} data-picture={picture || undefined} onClick={() => open(article)} onPointerEnter={() => readAhead(article, language)} onFocus={() => readAhead(article, language)}
      style={{ '--board': BOARD_COLOR[article.type] } as React.CSSProperties} data-posts-highlight={articleSub(article)}>
      {picture ? <span className={styles.highlightPicture} aria-hidden><CardPicture src={tutorialsApi.cover(article)} look={article.look} /></span> : null}
      <span className={styles.highlightTitle}>{articleTitle(article, language)}</span>
      <span className={styles.highlightFoot}>
        <ArticleBy owner={article.owner} size={20} />
        {pinned ? <Pin size={13} className={styles.highlightPin} aria-hidden /> : null}
      </span>
    </button>
  );
}

/**
 * The strip over the posts, as Reddit's Community highlights, under its pin: the posts of the board shown (all of them
 * for 全部) OpenFilm pinned, else those with a picture people took to most; its tiles in a row that scrolls sideways
 * (arrows when it runs over), folded away when the person likes. With none, it stays, the same height, and says so, so
 * the posts under it do not move as boards are switched.
 */
function Highlights({ list, pinned, board }: { list: readonly CommunityTutorial[]; pinned: ReadonlySet<string>; board: ArticleType | null }) {
  const t = useT();
  const row = React.useRef<HTMLDivElement>(null);
  const [shut, setShut] = React.useState(() => { try { return localStorage.getItem(HIGHLIGHTS_AT) === 'shut'; } catch { return false; } });
  const [ends, setEnds] = React.useState({ start: true, end: true });
  const measure = React.useCallback(() => {
    const el = row.current;
    if (el) setEnds({ start: el.scrollLeft <= 2, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 2 });
  }, []);
  React.useEffect(() => { measure(); window.addEventListener('resize', measure); return () => window.removeEventListener('resize', measure); }, [measure, shut, list.length]);
  const fold = () => setShut((now) => { try { localStorage.setItem(HIGHLIGHTS_AT, now ? 'open' : 'shut'); } catch { /* not kept */ } return !now; });
  const by = (dir: 1 | -1) => row.current?.scrollBy({ left: dir * (row.current.clientWidth - 80), behavior: 'smooth' });
  const label = t('articles.highlights');
  return (
    <section className={styles.highlights} aria-label={label} data-posts-highlights={list.length} data-shut={shut || undefined}>
      <button type="button" className={styles.highlightsHead} aria-expanded={!shut} onClick={fold} data-posts-highlights-fold="">
        <Pin size={16} aria-hidden />{label}<ChevronDown size={15} className={styles.highlightsChevron} aria-hidden />
      </button>
      {shut ? null : !list.length ? (
        <div className={styles.highlightsNone} data-posts-highlights-none="">
          <Pin size={18} aria-hidden />
          <b>{t('articles.highlightsNone')}</b>
          <span>{t(board ? 'articles.highlightsNoneBoard' : 'articles.highlightsNoneText')}</span>
        </div>
      ) : (
        <div className={styles.highlightWrap}>
          <div ref={row} className={styles.highlightRow} onScroll={measure}>
            {list.map((a) => <HighlightCard key={articleSub(a)} article={a} pinned={pinned.has(articleSub(a).toLowerCase())} />)}
          </div>
          {ends.start ? null : <button type="button" className={`${styles.highlightArrow} ${styles.left}`} onClick={() => by(-1)} aria-label={t('communityHome.heroPrev')}><ChevronLeft size={16} aria-hidden /></button>}
          {ends.end ? null : <button type="button" className={`${styles.highlightArrow} ${styles.right}`} onClick={() => by(1)} aria-label={t('communityHome.heroNext')}><ChevronRight size={16} aria-hidden /></button>}
        </div>
      )}
    </section>
  );
}

/**
 * What the Posts are, as a subreddit's About card: a word on them (or on the board chosen), how many there are and how
 * many came this week; `write`, the board a Create post under it writes in (a post's page has it; the Posts' own head has
 * its own).
 */
export function PostsAboutCard({ board = null, write }: { board?: ArticleType | null; write?: ArticleType }) {
  const t = useT();
  const typeName = useTypeName();
  const { articles } = useArticles();
  const all = (articles ?? []).filter((a) => !board || a.type === board);
  const week = all.filter((a) => Date.parse(a.at ?? '') >= Date.now() - 7 * 86_400_000).length;
  return (
    <section className={styles.sideCard} data-posts-about="">
      <h2>{board ? typeName(board) : t('articles.aboutTitle')}</h2>
      {board ? <p className={styles.sideLead}>{t(`articles.board_${board.replace('-', '')}`)}</p> : null}
      <p>{t('articles.aboutText')}</p>
      <dl className={styles.stats}>
        <div><dt>{all.length.toLocaleString()}</dt><dd>{t('articles.statPosts')}</dd></div>
        <div><dt>{week.toLocaleString()}</dt><dd>{t('articles.statWeek')}</dd></div>
      </dl>
      {write ? <button type="button" className={styles.sideWrite} onClick={() => askPublishKind('tutorial', write)} data-posts-about-write=""><Plus size={15} aria-hidden />{t('articles.write')}</button> : null}
    </section>
  );
}

/** The rules, each opening on what it means, as a subreddit's do. */
function Rules() {
  const t = useT();
  const [at, setAt] = React.useState<number | null>(null);
  return (
    <ol className={styles.rules}>
      {[1, 2, 3, 4, 5].map((n) => (
        <li key={n} data-open={at === n || undefined}>
          <button type="button" aria-expanded={at === n} onClick={() => setAt(at === n ? null : n)} data-posts-rule={n}>
            <i>{n}</i><span>{t(`articles.rule${n}`)}</span><ChevronDown size={15} aria-hidden />
          </button>
          {at === n ? <p>{t(`articles.rule${n}Detail`)}</p> : null}
        </li>
      ))}
    </ol>
  );
}

/** Where to chat live: Discord in the person's language, OpenFilm's GitHub discussions, and in Chinese the WeChat group. */
function ChatCard({ say }: { say: (text: string, error?: boolean) => void }) {
  const t = useT();
  const language = useLanguage();
  const channels = communityChannels(studioHost ? language : 'en');
  const discord = channels.find((c) => c.id === 'discord');
  const github = channels.find((c) => c.id === 'github');
  const weChat = async () => {
    try { await navigator.clipboard.writeText(CREATOR_HANDLE); say(t('appMenu.weChatGroupCopied').replace('{handle}', CREATOR_HANDLE)); }
    catch { say(t('appMenu.weChatGroupHint').replace('{handle}', CREATOR_HANDLE)); }
  };
  return (
    <section className={styles.sideCard} data-posts-chat="">
      <h2>{t('articles.chatTitle')}</h2>
      <p>{t('articles.chatText')}</p>
      <div className={styles.chatLinks}>
        {discord ? <a className={styles.chatDiscord} href={discord.href} target="_blank" rel="noreferrer"><SocialLogo platform="discord" size={16} />{t('articles.chatDiscord')}</a> : null}
        {language === 'zh-CN' ? <button type="button" className={styles.chatOther} onClick={() => void weChat()} data-posts-wechat="">{t('appMenu.weChatGroup')}</button> : null}
        {github ? <a className={styles.chatOther} href={github.href} target="_blank" rel="noreferrer"><SocialLogo platform="github" size={15} />{t('articles.chatGithub')}</a> : null}
      </div>
    </section>
  );
}

type Shown = 'all' | ArticleType;
/** How the posts are shown, as Reddit's View: Card (its cover large) or Compact; the person's choice, kept here. */
type PostView = 'card' | 'compact';
const VIEW_AT = 'openfilm.posts-view';
/* whether the person folded the strip over the posts */
const HIGHLIGHTS_AT = 'openfilm.posts-highlights';
function readView(): PostView { try { return localStorage.getItem(VIEW_AT) === 'compact' ? 'compact' : 'card'; } catch { return 'card'; } }
const SORT_WORD: Record<PostSort, string> = { hot: 'articles.sortHot', new: 'articles.sortNewest', top: 'articles.sortTop' };
const WITHIN: readonly TopWithin[] = ['week', 'month', 'year', 'all'];

/** The Posts place. */
export function ArticlesPage() {
  const t = useT();
  const typeName = useTypeName();
  const social = useSocial();
  const toast = useToast();
  const pins = usePins();
  const { articles, failed, retry } = useArticles();
  const [shown, setShown] = React.useState<Shown>('all');
  const [sort, setSort] = React.useState<PostSort>('hot');
  const [within, setWithin] = React.useState<TopWithin>('week');
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  const [viewMenu, setViewMenu] = React.useState<{ x: number; y: number } | null>(null);
  const [view, setViewNow] = React.useState<PostView>(readView);
  /* the boards' tabs run past the column when it is narrow (or the words are long): an arrow at the end that hides
     some, as the highlights have, since a mouse's wheel never moves a row sideways */
  const tabsRow = React.useRef<HTMLDivElement>(null);
  const [tabEnds, setTabEnds] = React.useState({ start: true, end: true });
  const measureTabs = React.useCallback(() => {
    const el = tabsRow.current;
    if (el) setTabEnds({ start: el.scrollLeft <= 2, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 2 });
  }, []);
  React.useEffect(() => {
    measureTabs();
    const el = tabsRow.current;
    const seen = el && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measureTabs) : null;
    if (el) seen?.observe(el);
    return () => seen?.disconnect();
  }, [measureTabs]);
  const tabsBy = (dir: 1 | -1) => tabsRow.current?.scrollBy({ left: dir * Math.max(120, tabsRow.current.clientWidth - 120), behavior: 'smooth' });
  const setView = (v: PostView) => { setViewNow(v); try { localStorage.setItem(VIEW_AT, v); } catch { /* not kept */ } };
  const say = (text: string, error = false) => (error ? toast.showError(text) : toast.show(text));
  /* how many there are, and how many came this week (as Reddit's community card counts its members) */
  const pinned = new Set(pins.map((p) => p.toLowerCase()));
  /* the strip over the posts: what OpenFilm pinned, else the posts with a picture people took to most (three at most) */
  const inShown = (a: CommunityTutorial) => shown === 'all' || a.type === shown;
  const pinnedPosts = pins.map((p) => (articles ?? []).find((a) => articleSub(a).toLowerCase() === p.toLowerCase())).filter((a): a is CommunityTutorial => Boolean(a) && inShown(a!));
  const highlights = (pinnedPosts.length ? pinnedPosts
    : [...(articles ?? [])].filter((a) => inShown(a) && hasPicture(a) && postForm(a) !== 'text').sort((a, b) => postPoints(b, social.counts) - postPoints(a, social.counts) || (b.at ?? '').localeCompare(a.at ?? '')).slice(0, 4)).slice(0, 6);
  const list = postsInOrder((articles ?? []).filter(inShown), sort, social.counts, pins, within);
  const board = shown === 'all' ? null : shown;
  const sortItems: ContextMenuEntry[] = [
    ...(['hot', 'new'] as const).map((s) => ({ id: s, label: t(SORT_WORD[s]), checked: sort === s, onSelect: () => setSort(s) })),
    { id: 'top', label: t('articles.sortTop'), checked: sort === 'top', submenu: WITHIN.map((w) => ({ id: `top-${w}`, label: t(`articles.top_${w}`), checked: sort === 'top' && within === w, onSelect: () => { setSort('top'); setWithin(w); } })) },
  ];
  return (
    <div className={styles.page} data-community-scroll="" data-community-articles="">
      <div className={styles.frame}>

        <main className={styles.feed}>
          <PostsHead board={board} />
          <Highlights list={articles === null ? [] : highlights} pinned={pinned} board={board} />
          <div className={styles.filters} role="toolbar" aria-label={t('articles.board')}>
            <div className={styles.tabsWrap}>
              <div ref={tabsRow} className={styles.tabs} onScroll={measureTabs}>
                {(['all', ...ARTICLE_TYPES] as const).map((k) => (
                  <button key={k} type="button" className={styles.tab} aria-pressed={shown === k} onClick={() => setShown(k)} data-articles-type={k}
                    style={k === 'all' ? undefined : { '--board': BOARD_COLOR[k] } as React.CSSProperties}>
                    {k === 'all' ? t('articles.all') : typeName(k)}
                  </button>
                ))}
              </div>
              {tabEnds.start ? null : <button type="button" className={`${styles.tabsArrow} ${styles.left}`} onClick={() => tabsBy(-1)} aria-label={t('communityHome.heroPrev')} data-posts-tabs-arrow="start"><ChevronLeft size={16} aria-hidden /></button>}
              {tabEnds.end ? null : <button type="button" className={`${styles.tabsArrow} ${styles.right}`} onClick={() => tabsBy(1)} aria-label={t('communityHome.heroNext')} data-posts-tabs-arrow="end"><ChevronRight size={16} aria-hidden /></button>}
            </div>
            <button type="button" className={styles.sort} aria-haspopup="menu" aria-expanded={Boolean(menu)} data-posts-sort={sort}
              onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu(menu ? null : { x: r.right - 180, y: r.bottom + 6 }); }}>
              {t(SORT_WORD[sort])}{sort === 'top' ? ` · ${t(`articles.top_${within}`)}` : ''}<ChevronDown size={14} aria-hidden />
            </button>
            <button type="button" className={styles.viewButton} aria-haspopup="menu" aria-expanded={Boolean(viewMenu)} aria-label={t('articles.view')} title={t('articles.view')} data-posts-view={view}
              onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setViewMenu(viewMenu ? null : { x: r.right - 160, y: r.bottom + 6 }); }}>
              {view === 'card' ? <Rows2 size={16} aria-hidden /> : <Rows4 size={16} aria-hidden />}<ChevronDown size={13} aria-hidden />
            </button>
          </div>
          {board ? <p className={styles.boardLine} style={{ '--board': BOARD_COLOR[board] } as React.CSSProperties}>{t(`articles.board_${board.replace('-', '')}`)}</p> : null}

          {articles === null ? (
            failed ? <div className={styles.empty}><p>{t('articles.failed')}</p><button type="button" onClick={retry}>{t('articles.retry')}</button></div>
              : <div className={styles.empty} role="status" aria-busy="true">…</div>
          ) : !list.length ? (
            <div className={styles.empty}>
              <p>{t(board ? 'articles.boardEmpty' : 'articles.empty')}</p>
              <button type="button" onClick={() => write(board)}>{t('articles.write')}</button>
            </div>
          ) : (
            <div className={styles.posts}>
              {list.map((a) => <PostItem key={articleSub(a)} article={a} pinned={pinned.has(articleSub(a).toLowerCase())} view={view} say={say} />)}
            </div>
          )}
        </main>

        <aside className={styles.side} aria-label={t('articles.aboutTitle')}>
          <PostsAboutCard board={board} />
          <section className={styles.sideCard} data-posts-rules="">
            <h2>{t('articles.rulesTitle')}</h2>
            <Rules />
          </section>
          <ChatCard say={say} />
        </aside>
      </div>
      {menu ? <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={sortItems} /> : null}
      {viewMenu ? (
        <ContextMenu x={viewMenu.x} y={viewMenu.y} onClose={() => setViewMenu(null)} items={(['card', 'compact'] as const).map((v) => ({
          id: v, label: t(`articles.view_${v}`), icon: v === 'card' ? <Rows2 size={16} aria-hidden /> : <Rows4 size={16} aria-hidden />, checked: view === v, onSelect: () => setView(v),
        }))} />
      ) : null}
      <Toast toast={toast.current} />
    </div>
  );
}
