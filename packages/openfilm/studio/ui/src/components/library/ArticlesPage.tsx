/**
 * The Community's posts, set out as X's timeline is (library/ArticlePage reads one): one column with a line each side,
 * For you (hot) and Following (the people one follows, newest first) as its tabs, a box to write in that posts where it
 * is (words and a picture; Write article opens the editor), then the posts, each person first: their picture, name,
 * handle and when, the post (a post its title and words, with its film or picture; an article as an article card, its
 * cover, title and two lines), and reply, like, save and share under it. No boards or topics anywhere (River,
 * 2026-12-05: one more kind of thing to read through; X has none): a post's board is kept with it but never shown nor
 * chosen. Beside the column: a search of the posts, the Community highlights (the first picks, with the way to all of
 * them on their own page, never in time order, so new posts do not wash them away), people to follow, the rules, and
 * where to chat. The feed itself shows no picks of its own: a pick carries its mark where it is. Also the card the Community's first page shows a post by, and the row a maker's page lists them in. Every post is
 * read from the Community, OpenFilm's own as anyone's.
 */
import * as React from 'react';
import { ArrowUpRight, Bookmark, ChartNoAxesColumn, ChevronDown, ChevronLeft, Copy, Ellipsis, Flag, Heart, ImagePlus, LayoutGrid, Link2, Loader2, PenLine, Play, RefreshCw, Smile, Star, UserRound, X } from 'lucide-react';
import { PostAct, PostShare } from './PostActs';
import { ReplyIcon } from '../ReplyIcon';
import { useLanguage, useT } from '@/i18n';
import { byOpenFilm, makerName, useLibraryIndex } from '@/lib/library';
import { commentsApi, exampleEntry, packEntry, setLiked, setSaved, skillEntry, useSocial } from '@/lib/community-social';
import { authorOf, seenExamples, seenSkills } from '@/lib/project-sources';
import { useMyName, useOwnProfileSeen, usePublicMaker } from '@/lib/community-profiles';
import { askedToSignIn, askSignIn, requireAccount } from '@/lib/sign-in-gate';
import { ReportDialog } from './ReportDialog';
import { StoreTools } from '../CommunityFrame';
import { StoreSearch } from './StoreSearch';
import { askPublishKind, shareApi } from '@/lib/community-share';
import { ensureOwnProfile } from '@/lib/community-start';
import { useOpenFilmAccount } from '@/lib/providers';
import { articleSlug, docToMarkdown, type DocBlock } from '@/lib/article-doc';
import { showPluginsLine, usePluginsWindow } from '@/lib/plugins-window';
import { studioHost } from '@/lib/host';
import { communityChannels, CREATOR_HANDLE } from '@/lib/product-links';
import { workUrl } from '@/lib/work-links';
import {
  PICK_POINTS, PICKS_SUB, POST_MOST, articleAbout, articleEntry, articleSub, articleTitle, hasPicture, postKind, postMedia, postPlainWords, postPoints, postsInOrder, postsPicked, postWeight, refreshArticles, tutorialsApi, useArticles, usePins,
  type CommunityTutorial,
} from '@/lib/community-tutorials';
import { drawPeople, pastHead, useNearEnd, usePostPages } from '@/lib/community-feed';
import { useSeen } from '@/lib/community-views';
import { FollowButton } from './ArticlePage';
import { MakerMark } from './CommunityHome';
import { MakerPicture, compactCount } from './WorkPage';
import { ago, useSocialSaid } from './CommunitySocial';
import { ContextMenu } from '../ContextMenu';
import { SocialLogo } from '../SocialLogo';
import { Toast, useToast } from '../Toast';
import { useSaid, useSharing } from './CommunityShare';
import { CardPicture } from './CardPicture';
import { ARTICLE_ICON } from '../feature-kinds';
import { useCoverShape } from '@/lib/cover-shape';
import { useReply } from './ReplyDialog';
import { EmojiPanel } from './CommentBox';
import { rememberEmoji } from '@/lib/emoji';
import styles from './ArticlesPage.module.css';

const open = (a: CommunityTutorial) => showPluginsLine('tutorials', articleSub(a));
/** Write an article (Publish ▾ Post). */
const write = () => askPublishKind('tutorial');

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

/** A post as the posts' search shows it under the field (library/StoreSearch): its writer's picture and name. */
function PostByPicture({ owner }: { owner: string }) {
  const profile = usePublicMaker(owner);
  return <MakerPicture name={owner} size={32} avatar={profile?.avatar ?? null} fallback={<MakerMark name={owner} size={32} />} />;
}
function PostBy({ owner }: { owner: string }) {
  const profile = usePublicMaker(owner);
  return <>{profile?.displayName || (byOpenFilm(owner) ? 'OpenFilm' : makerName(owner))}</>;
}

function Likes({ entry }: { entry: string }) {
  const social = useSocial();
  const likes = social.counts[entry]?.likes ?? 0;
  return <span className={styles.likes}><Heart size={13} strokeWidth={2} fill={social.liked.has(entry) ? 'currentColor' : 'none'} aria-hidden />{likes.toLocaleString()}</span>;
}

/* a post the pointer rests on is read ahead, its comments too, and the editor that draws its blocks fetched, so it opens at once */
function readAhead(article: CommunityTutorial, language: string) {
  void tutorialsApi.read(article.owner, article.name, language).catch(() => {});
  commentsApi.readAhead(articleEntry(article));
  void import('./ArticleBlockEditor').catch(() => {});
}

/**
 * A post as a card: its cover (or, a post of words only, its words on a quiet panel), its title (two lines at most),
 * whose, its likes. `compact` (the home's banner): its cover no taller than `--cover-max`
 * lets it be, and its title on one line.
 */
export function ArticleCard({ article, compact = false }: { article: CommunityTutorial; compact?: boolean }) {
  const language = useLanguage();
  const words = !hasPicture(article);
  const seen = useSeen(articleEntry(article));
  return (
    <button ref={seen} type="button" className={styles.card} onClick={() => open(article)} onPointerEnter={() => readAhead(article, language)} onFocus={() => readAhead(article, language)}
      data-community-article-card={articleSub(article)} data-compact={compact || undefined}>
      {words ? (
        <span className={`${styles.cover} ${styles.wordsCover}`} data-words-cover="">
          <span>{articleAbout(article, language) || articleTitle(article, language)}</span>
        </span>
      ) : <span className={styles.cover}><CardPicture src={tutorialsApi.cover(article)} look={article.look} /></span>}
      <span className={styles.cardTitle}>{articleTitle(article, language)}</span>
      {compact ? null : <span className={styles.meta}><ArticleBy owner={article.owner} /><Likes entry={articleEntry(article)} /></span>}
    </button>
  );
}

/**
 * A post's cover in its own shape (River, 2026-12-05: covers are not all of one shape, as the home's cards are not, so
 * no two posts look alike), held between 4:5 and 5:2 (lib/cover-shape) and known at once from its look when Studio
 * keeps it: the whole of it, over itself blurred where it is past them or taller than the card lets it be, so no words
 * on a cover are cut.
 */
function PostCover({ article, className, children }: { article: CommunityTutorial; className?: string; children?: React.ReactNode }) {
  const src = tutorialsApi.cover(article);
  const shape = useCoverShape(src, article.look?.shape);
  return (
    <span className={`${styles.postCover} ${className ?? ''}`} style={{ aspectRatio: String(shape) }}>
      <span className={styles.postCoverFill} aria-hidden><CardPicture src={src} look={article.look} /></span>
      <span className={styles.postCoverWhole}><CardPicture src={src} look={article.look} /></span>
      {children}
    </span>
  );
}

/** Like or save from a card: asked to sign in first when no one is (and done once they are). */
function cardAct(reason: 'like' | 'save', run: () => Promise<void>) {
  const go = () => { void run().catch((e: unknown) => { askedToSignIn(e, reason, go); }); };
  if (requireAccount(reason, go)) go();
}

/** A card's lines under its picture (.tileLead's line height) and the room between them (.tileBody's gap). */
const LEAD_LINE = 22;
const BAND_GAP = 12;
/** The widest a card shows a picture: one wider is given this shape (at least as tall as 1 to 2.4 of its width). */
const WIDEST = 2.4;
/**
 * How far a picture's shape may be from its frame's and still fill it, cut a little at two edges (a natural log of the
 * two shapes' ratio): a photo a fair way, a long post's cover (words on it, to its edges) hardly at all; past it the
 * picture is shown whole over itself blurred, so none is stretched nor its words cut.
 */
const FILL_PHOTO = 0.25;
const FILL_WORDS = 0.06;
/* each picture's shape (width over height) once seen, so a card drawn again is laid out at once */
const shapes = new Map<string, number>();

/**
 * A post's picture in the frame its card gives it (what is left of the post's band under its lines): filling it when
 * the two shapes are near (FILL_PHOTO, FILL_WORDS), else whole over itself blurred. Says the picture's shape once it is
 * here (`onShape`), from which the card lays out its lines.
 */
function FramePicture({ article, words, shape, onShape, children }: {
  article: CommunityTutorial; words: boolean; shape: number | null; onShape: (shape: number) => void; children?: React.ReactNode;
}) {
  const src = tutorialsApi.cover(article);
  const box = React.useRef<HTMLSpanElement>(null);
  const [frame, setFrame] = React.useState<number | null>(null);
  React.useLayoutEffect(() => {
    const el = box.current;
    const img = el?.querySelector<HTMLImageElement>('[data-frame-whole] img');
    if (!el || !img) return undefined;
    const read = () => { if (img.naturalWidth && img.naturalHeight) { const r = img.naturalWidth / img.naturalHeight; shapes.set(src, r); onShape(r); } };
    read();
    img.addEventListener('load', read);
    const size = () => { if (el.clientWidth && el.clientHeight) setFrame(el.clientWidth / el.clientHeight); };
    size();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(size);
    ro?.observe(el);
    return () => { img.removeEventListener('load', read); ro?.disconnect(); };
  }, [src, onShape]);
  const fill = shape !== null && frame !== null && Math.abs(Math.log(frame / shape)) <= (words ? FILL_WORDS : FILL_PHOTO);
  return (
    <span ref={box} className={styles.tileFrame} data-fit={fill ? 'fill' : 'whole'}>
      {fill ? null : <span className={styles.tileFrameBlur} aria-hidden><CardPicture src={src} look={article.look} /></span>}
      <span className={styles.tileFrameWhole} data-frame-whole=""><CardPicture src={src} look={article.look} /></span>
      {children}
    </span>
  );
}

/** The sizes a post of words alone is tried at on its card, the largest first; each with its line height. */
const SAY_SIZES = [26, 23, 20, 18, 16] as const;
const sayLine = (size: number) => Math.round(size * 1.42);

/**
 * A post of words alone, set as large as fits the panel that takes its picture's place (SAY_SIZES): a few words large,
 * as a status of a few words is, many at the timeline's size, its title whole on its own lines and what it says on the
 * whole lines left under it. Returns the panel's, the words' and what it says' elements to hold, the size, and how many
 * lines what it says has.
 */
function useSayFit(words: string): [React.RefObject<HTMLSpanElement | null>, React.RefObject<HTMLSpanElement | null>, React.RefObject<HTMLSpanElement | null>, { size: number; lines: number }] {
  const panel = React.useRef<HTMLSpanElement | null>(null);
  const say = React.useRef<HTMLSpanElement | null>(null);
  const rest = React.useRef<HTMLSpanElement | null>(null);
  const [fit, setFit] = React.useState<{ size: number; lines: number }>({ size: 16, lines: 6 });
  React.useLayoutEffect(() => {
    const p = panel.current, w = say.current;
    if (!p || !w) return undefined;
    const lay = () => {
      const cs = getComputedStyle(p);
      const room = p.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
      if (room <= 0) return;
      const r = rest.current;
      const was = { size: w.style.fontSize, line: w.style.lineHeight, clamp: r?.style.getPropertyValue('-webkit-line-clamp') ?? '' };
      r?.style.setProperty('-webkit-line-clamp', 'none');
      let chosen = SAY_SIZES[SAY_SIZES.length - 1] as number;
      for (const size of SAY_SIZES) {
        w.style.fontSize = `${size}px`;
        w.style.lineHeight = `${sayLine(size)}px`;
        if (w.scrollHeight <= room + 1) { chosen = size; break; }
      }
      w.style.fontSize = `${chosen}px`;
      w.style.lineHeight = `${sayLine(chosen)}px`;
      /* what is over what it says (the mark, the title) stays whole; what it says gets the whole lines under them */
      const over = r ? w.scrollHeight - r.scrollHeight : 0;
      w.style.fontSize = was.size;
      w.style.lineHeight = was.line;
      r?.style.setProperty('-webkit-line-clamp', was.clamp);
      setFit({ size: chosen, lines: Math.max(0, Math.floor((room + 1 - over) / sayLine(chosen))) });
    };
    lay();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(lay);
    ro?.observe(p);
    return () => ro?.disconnect();
  }, [words]);
  return [panel, say, rest, fit];
}

/**
 * A post's band with a picture, laid out so it is full: its picture first, as tall as its shape says (WIDEST at the
 * least), then its title on its own lines (two at most) and what it says on the whole lines left under it, as many as it
 * has; a post with fewer words gives its lines to its picture, so no line stands empty. Returns the band's, the title's
 * and what it says' elements to hold, and how many lines what it says shows.
 */
function useLeadLines(shape: number | null, words: string): [React.RefObject<HTMLSpanElement | null>, React.RefObject<HTMLElement | null>, React.RefObject<HTMLSpanElement | null>, number] {
  const band = React.useRef<HTMLSpanElement | null>(null);
  const head = React.useRef<HTMLElement | null>(null);
  const rest = React.useRef<HTMLSpanElement | null>(null);
  const [lines, setLines] = React.useState(2);
  React.useLayoutEffect(() => {
    const b = band.current, h = head.current;
    if (!b || !h) return undefined;
    const lay = () => {
      const width = b.clientWidth, height = b.clientHeight;
      if (!width || !height) return;
      const titled = Math.max(1, Math.round(h.offsetHeight / LEAD_LINE));
      const r = rest.current;
      /* how many lines what it says takes, unclamped */
      let has = 0;
      if (r) {
        const was = r.style.getPropertyValue('-webkit-line-clamp'), shown = r.style.display;
        r.style.setProperty('-webkit-line-clamp', 'none');
        r.style.display = '';
        has = Math.max(1, Math.round(r.scrollHeight / LEAD_LINE));
        r.style.setProperty('-webkit-line-clamp', was);
        r.style.display = shown;
      }
      const least = titled + (has ? 1 : 0);
      const picture = Math.min(Math.max(width / (shape ?? 16 / 9), width / WIDEST), height - BAND_GAP - least * LEAD_LINE);
      /* the whole lines nearest its room, fewer or one more, whichever leaves the picture nearer its own shape */
      const exact = (height - BAND_GAP - picture) / LEAD_LINE;
      const off = (n: number) => Math.abs(Math.log((height - BAND_GAP - n * LEAD_LINE) / picture));
      const room = Math.max(least, off(Math.ceil(exact)) < off(Math.floor(exact)) ? Math.ceil(exact) : Math.floor(exact));
      setLines(Math.min(has, room - titled));
    };
    lay();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(lay);
    ro?.observe(b);
    return () => ro?.disconnect();
  }, [shape, words]);
  return [band, head, rest, lines];
}

/** Whether the name a person shows is their handle over again (then only the name is said). */
export const nameIsHandle = (name: string, handle: string) => name.replace(/\s+/g, '').toLowerCase() === handle.toLowerCase();

/** The mark an article carries on its picture's foot, as X's on an article's cover: what it is, no reading time. */
export function ArticleMark({ className }: { className: string }) {
  const t = useT();
  return <span className={className} data-article-mark=""><ARTICLE_ICON size={12} strokeWidth={2.4} aria-hidden />{t('articles.longPost')}</span>;
}

/**
 * A post as one card (the Community's first page, more under a post), the post as X shows it, in one frame for every
 * post, so a row of them lines up however long each is and whatever it shows (River, 2026-12-05: X's posts may differ
 * in height because they stand in a column; a row needs one shape). Every card is as tall as the others, in three bands
 * at the same places: who (their picture, their name, their handle only when it is not their name over again), the
 * post, and reply, like, views and save spread along its foot (a count of none says nothing, as X's). The post's band
 * is always full (River, 2026-12-05: an empty line under the words reads badly): a post with a picture shows its title
 * on its own lines and what it says under it, on the lines its picture leaves (useLeadLines; River, 2026-12-05: the
 * words over the picture, and the title apart from them), then its picture (FramePicture; an article's marked Article at
 * its foot, a film's with its play mark); one of words alone fills it with a quiet panel, its title and words as large
 * as fit (useSayFit), an article marked so over them. No board, no date and no reading time. The whole of it opens it.
 */
export function ArticleTile({ article }: { article: CommunityTutorial }) {
  const language = useLanguage();
  const t = useT();
  const social = useSocial();
  const profile = usePublicMaker(article.owner);
  const entry = articleEntry(article);
  const liked = social.liked.has(entry);
  const saved = social.saved.includes(entry);
  const counts = social.counts[entry];
  const kind = postKind(article);
  const media = postMedia(article);
  const title = articleTitle(article, language);
  const about = articleAbout(article, language);
  const more = about && about !== title ? about : null;
  const name = profile?.displayName || (byOpenFilm(article.owner) ? 'OpenFilm' : makerName(article.owner));
  const [panel, sayRef, sayRest, fit] = useSayFit(`${title} ${more ?? ''}`);
  const cover = tutorialsApi.cover(article);
  const [shape, setShape] = React.useState<number | null>(() => shapes.get(cover) ?? null);
  React.useEffect(() => setShape(shapes.get(cover) ?? null), [cover]);
  const [pictureBand, head, rest, restLines] = useLeadLines(shape, `${title} ${more ?? ''}`);
  const ahead = () => readAhead(article, language);
  const seen = useSeen(entry);
  /* reply answers it where it is, in X's reply window (ReplyDialog), not on its page */
  const reply = useReply(article);
  const shown = (n: number | undefined) => (n ? compactCount(n, language) : null);
  return (
    <article ref={seen} className={styles.tile} data-kind={kind} data-media={media} data-community-article-tile={articleSub(article)}>
      <button type="button" className={styles.tileHit} onClick={() => open(article)} onPointerEnter={ahead} onFocus={ahead} aria-label={title} />
      <span className={styles.tileHead}>
        <MakerPicture name={article.owner} size={36} avatar={profile?.avatar ?? null} fallback={<MakerMark name={article.owner} size={36} />} />
        <span className={styles.tileWho}>
          <span className={styles.tileName}>{name}</span>
          {nameIsHandle(name, article.owner) ? null : <span className={styles.tileHandle}>@{article.owner}</span>}
        </span>
      </span>
      {media !== 'none' ? (
        <span ref={pictureBand} className={styles.tileBody}>
          <span className={styles.tileLead}>
            <b ref={head} className={styles.tileTitle}>{title}</b>
            {more ? <span ref={rest} className={styles.tileMore} style={{ WebkitLineClamp: restLines, display: restLines ? undefined : 'none' }}>{more}</span> : null}
          </span>
          <FramePicture article={article} words={kind === 'article'} shape={shape} onShape={setShape}>
            {kind === 'article' ? <ArticleMark className={styles.coverBadge} /> : null}
            {media === 'film' ? <span className={styles.coverPlay} aria-hidden><Play size={16} fill="currentColor" /></span> : null}
          </FramePicture>
        </span>
      ) : (
        <span className={styles.tileBody}>
          <span ref={panel} className={styles.tileSay}>
            <span ref={sayRef} className={styles.tileWords} style={{ fontSize: fit.size, lineHeight: `${sayLine(fit.size)}px` }}>
              {kind === 'article' ? <ArticleMark className={styles.tileKind} /> : null}
              <b className={styles.tileSayTitle}>{title}</b>
              {more ? <span ref={sayRest} className={styles.tileSayMore} style={{ WebkitLineClamp: fit.lines, display: fit.lines ? undefined : 'none' }}>{more}</span> : null}
            </span>
          </span>
        </span>
      )}
      <span className={styles.tileActs}>
        <PostAct tone="reply" label={t('social.reply')} icon={<ReplyIcon size={17} />} count={shown(counts?.comments)} onClick={reply.start} data={{ 'data-post-reply': '' }} />
        <PostAct tone="like" label={t(liked ? 'social.liked' : 'social.like')} pressed={liked} onClick={() => cardAct('like', () => setLiked(entry, !liked))}
          icon={<Heart size={17} strokeWidth={2} fill={liked ? 'currentColor' : 'none'} />} count={shown(counts?.likes)} data={{ 'data-post-like': liked ? 'on' : 'off' }} />
        <PostAct tone="views" label={t('articles.viewCount').replace('{n}', (counts?.views ?? 0).toLocaleString(language))} icon={<ChartNoAxesColumn size={17} />}
          count={shown(counts?.views)} data={{ 'data-post-views': '' }} />
        <PostAct tone="save" label={t(saved ? 'social.saved' : 'social.save')} pressed={saved} onClick={() => cardAct('save', () => setSaved(entry, !saved))}
          icon={<Bookmark size={17} strokeWidth={2} fill={saved ? 'currentColor' : 'none'} />} data={{ 'data-post-save': saved ? 'on' : 'off' }} />
      </span>
      {reply.held}
    </article>
  );
}

/* ------------------------------------------------------------------------------------------- picks */

/** The picks (精选: lib/community-tutorials postsPicked) over the posts as read now; null until they are. */
export function usePicked(): CommunityTutorial[] | null {
  const { articles } = useArticles();
  const social = useSocial();
  const pins = usePins();
  return React.useMemo(() => (articles ? postsPicked(articles, social.counts, pins) : null), [articles, social.counts, pins]);
}

/** The mark a pick carries wherever it shows: a star and 精选. */
export function PickMark() {
  const t = useT();
  return <span className={styles.pick} data-pick=""><Star size={11} fill="currentColor" strokeWidth={0} aria-hidden />{t('articles.picked')}</span>;
}

/* ------------------------------------------------------------------------------------------- a post in the feed */

/**
 * A post in the column, as X's timeline shows one: its author's picture at the left; their name (their handle too
 * when it is not their name over again), when (and 精选 when it is a pick) on its first line; then the post
 * as what it is (lib/community-tutorials postKind, postMedia): an article as X's article card (its cover wide, 文章 at
 * its foot, no reading time; with no picture of its own, 文章 over its title), a post its title on its own line, what it
 * says under it (six lines; 显示更多 shows the rest where it is), and its picture large under them (a film's with its
 * play mark); reply, like, save and share under it (reply answering it in place, in X's reply window: ReplyDialog),
 * its author's own as anyone's. The whole of it opens it; ⋯ at its top right copies its link or reports it (one's own:
 * manage it).
 */
function FeedPost({ article, picked, say }: { article: CommunityTutorial; picked: boolean; say: (text: string, error?: boolean) => void }) {
  const t = useT();
  const language = useLanguage();
  const social = useSocial();
  const socialSaid = useSocialSaid();
  const profile = usePublicMaker(article.owner);
  const me = useMyName();
  const entry = articleEntry(article);
  const liked = social.liked.has(entry);
  const saved = social.saved.includes(entry);
  const counts = social.counts[entry];
  const kind = postKind(article);
  /* a post of words alone shows no picture, nor one of OpenFilm's drawn covers (lib/community-tutorials postMedia) */
  const media = postMedia(article);
  const picture = media !== 'none';
  const title = articleTitle(article, language);
  const about = articleAbout(article, language);
  /* a post written in the box over the feed whose first line was too long to be its title whole says it in full */
  const said = about && about !== title ? about : null;
  const titleShown = !(said && title.endsWith('…') && said.startsWith(title.slice(0, -1)));
  const name = profile?.displayName || (byOpenFilm(article.owner) ? 'OpenFilm' : makerName(article.owner));
  const own = Boolean(me && me.toLowerCase() === article.owner.toLowerCase());
  const [menu, setMenu] = React.useState<{ x: number; y: number; top: number } | null>(null);
  const [reporting, setReporting] = React.useState(false);
  const act = (run: () => Promise<void>) => { void run().catch((e: unknown) => say(socialSaid(e), true)); };
  const toAuthor = () => showPluginsLine(`author:${article.owner}`);
  const ahead = () => readAhead(article, language);
  /* seen as X counts a view (lib/community-views) */
  const seen = useSeen(entry);
  /* reply answers it where it is, in X's reply window (ReplyDialog), not on its page */
  const reply = useReply(article);
  /* its words cut to six lines, as X's timeline cuts a long post: 显示更多 under them when they go on (past the lines,
     or past what the list carries of them, which ends in …), showing them whole where they are, read from the post */
  const wordsRef = React.useRef<HTMLSpanElement>(null);
  const [goesOn, setGoesOn] = React.useState(false);
  const [whole, setWhole] = React.useState<string[] | null>(null);
  React.useLayoutEffect(() => {
    const el = wordsRef.current;
    if (!el || whole) { setGoesOn(false); return undefined; }
    const look = () => setGoesOn(el.scrollHeight > el.clientHeight + 1 || Boolean(said?.endsWith('…')));
    look();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const seen = new ResizeObserver(look);
    seen.observe(el);
    return () => seen.disconnect();
  }, [said, whole]);
  const showWhole = () => {
    void tutorialsApi.read(article.owner, article.name, language).then((r) => {
      const words = postPlainWords(r.body);
      /* its first line already its title, said once */
      const rest = titleShown && words.startsWith(title) ? words.slice(title.length).trim() : words;
      setWhole(rest.split(/\n{2,}/).filter(Boolean));
    }, () => open(article));
  };
  return (
    <article ref={seen} className={styles.xPost} data-kind={kind} data-media={media} data-community-post={articleSub(article)}>
      <button type="button" className={styles.xHit} onClick={() => open(article)} onPointerEnter={ahead} onFocus={ahead} aria-label={title} />
      <button type="button" className={styles.xAvatar} onClick={toAuthor} aria-label={name} tabIndex={-1}>
        <MakerPicture name={article.owner} size={40} avatar={profile?.avatar ?? null} fallback={<MakerMark name={article.owner} size={40} />} />
      </button>
      <div className={styles.xMain}>
        <div className={styles.xHead}>
          <button type="button" className={styles.xName} onClick={toAuthor} data-post-author={article.owner}>{name}</button>
          {nameIsHandle(name, article.owner) ? null : <span className={styles.xHandle}>@{article.owner}</span>}
          {article.at ? <><span aria-hidden className={styles.xDot}>·</span><time className={styles.xWhen} dateTime={article.at} title={new Date(article.at).toLocaleString(language)}>{ago(article.at, language)}</time></> : null}
          {picked ? <PickMark /> : null}
        </div>
        {kind === 'article' ? (
          <span className={styles.xArticle} data-picture={picture || undefined}>
            {picture ? (
              <PostCover article={article}>
                <ArticleMark className={styles.coverBadge} />
                {media === 'film' ? <span className={styles.coverPlay} aria-hidden><Play size={18} fill="currentColor" /></span> : null}
              </PostCover>
            ) : null}
            <span className={styles.xArticleWords}>
              {picture ? null : <ArticleMark className={styles.xLongLine} />}
              <b>{title}</b>
              {said ? <span className={styles.xArticleAbout}>{said}</span> : null}
            </span>
          </span>
        ) : (
          <>
            <p className={styles.xText}>
              {titleShown ? <b>{title}</b> : null}
              {whole ? <span className={styles.xWhole} data-post-whole="">{whole.map((line, i) => <span key={i}>{line}</span>)}</span>
                : said ? <span ref={wordsRef}>{said}</span> : null}
              {goesOn && !whole ? <button type="button" className={styles.xShowMore} onClick={showWhole} onPointerEnter={ahead} data-post-show-more="">{t('articles.showMore')}</button> : null}
            </p>
            {picture ? (
              <span className={styles.xMedia}>
                <CardPicture src={tutorialsApi.cover(article)} look={article.look} />
                {media === 'film' ? <span className={styles.play} aria-hidden><Play size={22} fill="currentColor" /></span> : null}
              </span>
            ) : null}
          </>
        )}
        {/* as X's row: reply, like and views spread along it, save and share together at its end; a count of none says nothing */}
        <div className={styles.xActs}>
          <PostAct tone="reply" label={t('social.reply')} icon={<ReplyIcon size={18} />} count={counts?.comments ? compactCount(counts.comments, language) : null}
            onClick={reply.start} data={{ 'data-post-reply': '' }} />
          <PostAct tone="like" label={t(liked ? 'social.liked' : 'social.like')} pressed={liked} onClick={() => act(() => setLiked(entry, !liked))}
            icon={<Heart size={18} strokeWidth={2} fill={liked ? 'currentColor' : 'none'} />} count={counts?.likes ? compactCount(counts.likes, language) : null}
            data={{ 'data-post-like': liked ? 'on' : 'off' }} />
          {/* how many times it was seen (lib/community-views), as X shows it after the likes */}
          <PostAct tone="views" label={t('articles.viewCount').replace('{n}', (counts?.views ?? 0).toLocaleString(language))} icon={<ChartNoAxesColumn size={18} />}
            count={counts?.views ? compactCount(counts.views, language) : null} data={{ 'data-post-views': '' }} />
          <span className={styles.xActsEnd}>
            <PostAct tone="save" label={t(saved ? 'social.saved' : 'social.save')} pressed={saved} onClick={() => act(() => setSaved(entry, !saved))}
              icon={<Bookmark size={18} strokeWidth={2} fill={saved ? 'currentColor' : 'none'} />} data={{ 'data-post-save': saved ? 'on' : 'off' }} />
            <PostShare url={workUrl(entry)} title={title} data="post" />
          </span>
        </div>
      </div>
      <button type="button" className={styles.xMore} aria-label={t('communityHome.more')} aria-haspopup="menu" aria-expanded={Boolean(menu)} data-post-more=""
        onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu(menu ? null : { x: r.right, y: r.bottom + 4, top: r.top }); }}><Ellipsis size={17} aria-hidden /></button>
      {menu ? (
        <ContextMenu x={menu.x} y={menu.y} align="end" flipTo={menu.top} onClose={() => setMenu(null)} items={[
          { id: 'copy', label: t('articles.copyLink'), icon: <Link2 size={16} aria-hidden />, onSelect: () => { void navigator.clipboard?.writeText(workUrl(entry)).then(() => say(t('articles.linkCopied')), () => {}); } },
          own ? { id: 'manage', label: t('ownWork.manage'), icon: <LayoutGrid size={16} aria-hidden />, onSelect: () => showPluginsLine('publish', entry) }
            : { id: 'report', label: t('communityHome.reportMaker'), icon: <Flag size={16} aria-hidden />, onSelect: () => { if (requireAccount('report', () => setReporting(true))) setReporting(true); } },
        ]} />
      ) : null}
      {reporting ? <ReportDialog entry={entry} onClose={() => setReporting(false)} /> : null}
      {reply.held}
    </article>
  );
}

/**
 * Posts as the timeline shows them (FeedPost), one under another: a maker's 帖子 on their page, as X lists a person's
 * posts on theirs (River, 2026-12-05: a profile's posts looked wrong).
 */
export function PostColumn({ articles, say }: { articles: readonly CommunityTutorial[]; say: (text: string, error?: boolean) => void }) {
  const picks = usePicked();
  const picked = React.useMemo(() => new Set((picks ?? []).map(articleEntry)), [picks]);
  return (
    <div className={`${styles.posts} ${styles.postColumn}`} data-posts-column="">
      {articles.map((a) => <FeedPost key={articleSub(a)} article={a} picked={picked.has(articleEntry(a))} say={say} />)}
    </div>
  );
}

/**
 * What was written in the box over the feed as a post: its first line its title (the Community's posts each have one,
 * 80 characters at most), the rest what it says; a first line longer than a title, its first sentence when that is short
 * enough, else its first words cut at a word with … (the post then says its words in full, FeedPost shows them once).
 */
export function splitPost(text: string): { title: string; body: string } {
  const lines = text.trim().split('\n');
  const first = (lines[0] ?? '').trim();
  const after = lines.slice(1).join('\n').trim();
  if (first.length <= 80) return { title: first, body: after };
  const ends = [...first.slice(0, 80).matchAll(/[。！？!?.](?=\s|$|[^.\d])/gu)].map((m) => m.index ?? -1).filter((i) => i >= 8);
  const end = ends.length ? ends[ends.length - 1]! : -1;
  if (end >= 0) return { title: first.slice(0, end + 1).trim(), body: [first.slice(end + 1).trim(), after].filter(Boolean).join('\n') };
  const cut = first.slice(0, 79);
  const at = cut.lastIndexOf(' ');
  return { title: `${(at > 40 ? cut.slice(0, at) : cut).trimEnd()}…`, body: [first, after].filter(Boolean).join('\n') };
}

/** A post's words as the article editor's blocks: a paragraph a line, the empty lines between them left out. */
function paragraphsOf(words: string): DocBlock[] {
  return words.split('\n').map((line) => line.trim()).filter(Boolean)
    .map((line) => ({ type: 'paragraph', props: {}, content: [{ type: 'text', text: line, styles: {} }], children: [] }));
}

/**
 * How much of a post's room is taken, as X's ring at the foot of its box: the ring filling as it is written; with 20 or
 * fewer left, larger, the number left in it, amber; at the end and past it, red, how far past; ten past, the number alone.
 * Pointing at it says the limit (POST_MOST, and that longer is an article).
 */
function PostRoom({ used }: { used: number }) {
  const t = useT();
  const left = POST_MOST - used;
  const near = left <= 20;
  const size = near ? 30 : 22, r = near ? 12.5 : 9, around = 2 * Math.PI * r;
  const tone = left < 0 ? 'over' : near ? 'near' : 'room';
  const said = left < 0 ? t('articles.postOver').replace('{n}', String(-left)) : t('articles.postLeft').replace('{n}', String(left));
  return (
    <span className={styles.room} data-tone={tone} title={t('articles.postLimit')} role="status" aria-label={said} data-posts-room={left}>
      {left >= -9 ? (
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
          <circle cx={size / 2} cy={size / 2} r={r} className={styles.roomTrack} />
          <circle cx={size / 2} cy={size / 2} r={r} className={styles.roomFill}
            strokeDasharray={around} strokeDashoffset={around * (1 - Math.min(1, used / POST_MOST))} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
        </svg>
      ) : null}
      {near ? <b aria-hidden>{left}</b> : null}
    </span>
  );
}

/**
 * The box at the top of the feed, as X's: a post is written and posted here, where it is read (River, 2026-12-05: 帖子
 * 直接在发帖框里写); its picture (one) and 发帖, no topic to choose (as X's: it goes out under the board every post
 * had before boards were let go, discussion); emoji; as long as X lets a post be (POST_MOST, its ring filling at the
 * box's foot, PostRoom), past it not posted. An article (文章) is written on its own page: 写文章 opens the editor.
 * Posting says first that the post is the person's to share (the line under the box, CC0, as the Community's posts are
 * by default); the box keeps what was written until it is posted, and says why when it is not.
 */
function Composer({ say }: { say: (text: string, error?: boolean) => void }) {
  const t = useT();
  const language = useLanguage();
  const own = useOwnProfileSeen()?.profile ?? null;
  const { own: account } = useOpenFilmAccount();
  const sharing = useSharing(useSaid());
  const [text, setText] = React.useState('');
  const [picture, setPicture] = React.useState<string | null>(null);
  const [pictureBusy, setPictureBusy] = React.useState(false);
  const [emojiAt, setEmojiAt] = React.useState<DOMRect | null>(null);
  const area = React.useRef<HTMLTextAreaElement>(null);
  const file = React.useRef<HTMLInputElement>(null);
  React.useLayoutEffect(() => { const el = area.current; if (el) { el.style.height = '0px'; el.style.height = `${el.scrollHeight}px`; } }, [text]);
  const posting = sharing.busy;
  /* how much of a post's room it takes (POST_MOST, weighed as X weighs it): past it, it is not posted */
  const used = postWeight(text.trim());
  const over = used > POST_MOST;
  const ready = text.trim().length > 0 && !over && !pictureBusy && !posting;
  /* an emoji put where the caret is, the caret after it */
  const put = (words: string) => {
    const el = area.current;
    const from = el?.selectionStart ?? text.length, to = el?.selectionEnd ?? text.length;
    setText(text.slice(0, from) + words + text.slice(to));
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(from + words.length, from + words.length); });
  };
  const addPicture = (f: File) => {
    setPictureBusy(true);
    void tutorialsApi.keepPicture(f).then((kept) => setPicture(kept.id), () => say(t('articleEditor.uploadFailed'), true)).finally(() => setPictureBusy(false));
  };
  const post = () => {
    if (!ready) return;
    if (!requireAccount('publish', post)) return;
    const { title, body } = splitPost(text);
    const blocks = paragraphsOf(body);
    const send = async () => {
      await ensureOwnProfile(account?.profile);
      return tutorialsApi.share({
        language, agreed: true, name: articleSlug(title), title, about: '', body: docToMarkdown(blocks), type: 'discussion', tags: [], license: 'CC0-1.0',
        ...(picture ? { cover: picture } : {}), pictures: [], ...(blocks.length ? { doc: { v: 1, blocks } } : {}),
      });
    };
    sharing.start(send(), () => {
      setText(''); setPicture(null);
      /* listed at once wherever posts show */
      refreshArticles();
      say(t('articles.posted'));
    });
  };
  const written = text.trim().length > 0 || picture !== null;
  return (
    <section className={styles.composer} aria-label={t('articles.write')} data-posts-composer="" data-written={written || undefined}>
      {own ? <MakerPicture name={own.name} size={40} avatar={own.avatar ?? null} fallback={<MakerMark name={own.name} size={40} />} />
        : <span className={styles.composerNobody} aria-hidden><UserRound size={20} /></span>}
      <div className={styles.composerMain}>
        <textarea ref={area} rows={1} className={styles.composerField} value={text} maxLength={5000} disabled={posting} data-posts-text=""
          placeholder={t('articles.composer')} aria-label={t('articles.write')}
          onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); post(); } }} />
        {picture ? (
          <span className={styles.composerPicture} data-posts-picture-kept="">
            <img src={tutorialsApi.pictureUrl(picture)} alt="" />
            {posting ? null : <button type="button" onClick={() => setPicture(null)} aria-label={t('postComments.removePicture')} title={t('postComments.removePicture')}><X size={16} aria-hidden /></button>}
          </span>
        ) : null}
        <div className={styles.composerTools}>
          <button type="button" className={styles.composerTool} onClick={() => file.current?.click()} disabled={pictureBusy || posting || picture !== null}
            aria-label={t('articles.addPicture')} title={t('articles.addPicture')} data-posts-add-picture="">
            {pictureBusy ? <Loader2 size={18} className={styles.spin} aria-hidden /> : <ImagePlus size={19} aria-hidden />}
          </button>
          <button type="button" className={styles.composerTool} aria-pressed={Boolean(emojiAt)} disabled={posting}
            onClick={(e) => setEmojiAt(emojiAt ? null : e.currentTarget.getBoundingClientRect())} aria-label={t('postComments.emoji')} title={t('postComments.emoji')} data-posts-emoji="">
            <Smile size={19} aria-hidden />
          </button>
          <span className={styles.composerGap} />
          {text.trim() ? <><PostRoom used={used} /><i className={styles.composerRule} aria-hidden /></> : null}
          <button type="button" className={styles.composerArticle} onClick={() => write()} data-posts-write="">
            <PenLine size={15} aria-hidden />{t('articles.writeArticle')}
          </button>
          <button type="button" className={styles.composerPost} onClick={post} disabled={!ready} data-posts-post="">
            {posting ? <><Loader2 size={15} className={styles.spin} aria-hidden />{t('articles.posting')}</> : t('articles.write')}
          </button>
        </div>
        {sharing.error ? <p className={styles.composerError} role="alert">{t('articles.postFailed')} {sharing.error}</p>
          : over ? <p className={styles.composerError} role="status" data-posts-too-long="">{t('articles.postTooLong')}</p>
          : written ? <p className={styles.composerAgree}>{t('articles.postAgree')}</p> : null}
      </div>
      {emojiAt ? <EmojiPanel anchor={emojiAt} onClose={() => setEmojiAt(null)} onPick={(e) => { rememberEmoji(e); put(e); }} /> : null}
      <input ref={file} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) addPicture(f); }} />
    </section>
  );
}

/* ------------------------------------------------------------------------------------------- beside the feed */

/**
 * The Community highlights (社区精选, as the first page calls them): the first three picks, each its title, whose and
 * its likes, its picture small at the right; 全部精选 opens their page.
 */
function Highlights({ picks }: { picks: readonly CommunityTutorial[] }) {
  const t = useT();
  const language = useLanguage();
  const social = useSocial();
  if (!picks.length) return null;
  return (
    <section className={styles.railCard} data-posts-must-read="">
      <div className={styles.railHead}>
        <Star size={16} className={styles.railStar} fill="currentColor" strokeWidth={0} aria-hidden />
        <h2>{t('articles.highlights')}</h2>
        <button type="button" className={styles.railAll} onClick={() => showPluginsLine('tutorials', PICKS_SUB)} data-posts-all-picks="">{t('articles.allPicks')}</button>
      </div>
      <ul className={styles.mustList}>
        {picks.slice(0, 3).map((a) => (
          <li key={articleSub(a)}>
            <button type="button" onClick={() => open(a)} onPointerEnter={() => readAhead(a, language)} data-posts-must={articleSub(a)}>
              <span className={styles.mustWords}>
                <b>{articleTitle(a, language)}</b>
                <span><ArticleBy owner={a.owner} size={16} /><span className={styles.mustLikes}><Heart size={12} aria-hidden />{(social.counts[articleEntry(a)]?.likes ?? 0).toLocaleString(language)}</span></span>
              </span>
              {hasPicture(a) ? <span className={styles.mustPicture}><CardPicture src={tutorialsApi.cover(a)} look={a.look} /></span> : null}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** One to follow: their picture, name, handle and how many works (posts and films), Follow at the right. */
function PersonRow({ name, works, say }: { name: string; works: number; say: (text: string) => void }) {
  const t = useT();
  const profile = usePublicMaker(name);
  const shown = profile?.displayName || (byOpenFilm(name) ? 'OpenFilm' : makerName(name));
  const toAuthor = () => showPluginsLine(`author:${name}`);
  return (
    <li className={styles.person} data-posts-person={name}>
      <button type="button" className={styles.personPicture} onClick={toAuthor} aria-label={shown} tabIndex={-1}>
        <MakerPicture name={name} size={40} avatar={profile?.avatar ?? null} fallback={<MakerMark name={name} size={40} />} />
      </button>
      <button type="button" className={styles.personWords} onClick={toAuthor}>
        <b>{shown}</b>
        <span>{nameIsHandle(shown, name) ? '' : `@${name} · `}{t(works === 1 ? 'communityHome.searchWorksOne' : 'communityHome.searchWorks').replace('{n}', String(works))}</span>
      </button>
      <FollowButton name={name} say={say} solid />
    </li>
  );
}

/* how many 推荐关注 shows at once */
const FOLLOW_SHOWN = 3;

/**
 * 推荐关注: everyone who made something in the Community, its posts, films, skills and material packs, weighed by how
 * much people took to it (likes and comments together, then how many they made), never the person themself nor anyone
 * they follow already. The best liked three come first; 换一批 at the title's right draws three others at random, the
 * better liked the likelier, so each press brings new faces rather than cycling two pages (River, 2026-12-05: "为什么
 * 点击换一批还是就那两排轮换呢"). Films and skills as last read (lib/project-sources), packs from the library's index.
 */
function WhoToFollow({ list, followed, say }: { list: readonly CommunityTutorial[]; followed: ReadonlySet<string> | null; say: (text: string) => void }) {
  const t = useT();
  const social = useSocial();
  const library = useLibraryIndex();
  const me = useMyName()?.toLowerCase() ?? null;
  const [drawn, setDrawn] = React.useState<string[] | null>(null);
  const [turning, setTurning] = React.useState(0);
  const everyone = React.useMemo(() => {
    const by = new Map<string, { key: string; name: string; points: number; works: number }>();
    const add = (owner: string, points: number) => {
      const key = owner.toLowerCase();
      if (!key) return;
      const had = by.get(key) ?? { key, name: owner, points: 0, works: 0 };
      by.set(key, { ...had, points: had.points + points, works: had.works + 1 });
    };
    const taken = (entry: string | null) => { const n = entry ? social.counts[entry] : undefined; return (n?.likes ?? 0) + (n?.comments ?? 0); };
    for (const a of list) add(a.owner, postPoints(a, social.counts));
    for (const film of seenExamples() ?? []) {
      if (!film.owner || !(film.shared || byOpenFilm(film.owner))) continue;
      add(film.owner, taken(exampleEntry({ id: film.id, owner: film.owner, ...(film.shared ? { shared: true as const } : {}) })));
    }
    for (const skill of seenSkills('') ?? []) if (skill.source === 'official') add(authorOf(skill), taken(skillEntry(skill.uid)));
    for (const pack of library?.packs ?? []) if (!pack.lone && !pack.retired) add(pack.by ?? 'openfilm', taken(packEntry(pack)));
    return [...by.values()].filter((p) => p.key !== me && !followed?.has(p.key))
      .sort((a, b) => b.points - a.points || b.works - a.works);
  }, [list, social.counts, library, me, followed]);
  const byKey = new Map(everyone.map((p) => [p.key, p]));
  const picked = drawn?.map((k) => byKey.get(k)).filter((p) => p !== undefined) ?? [];
  const people = picked.length ? picked : everyone.slice(0, FOLLOW_SHOWN);
  if (!people.length) return null;
  const more = () => {
    setDrawn(drawPeople(everyone, new Set(people.map((p) => p.key)), FOLLOW_SHOWN).map((p) => p.key));
    setTurning((n) => n + 1);
  };
  return (
    <section className={styles.railCard} data-posts-who-to-follow="">
      <div className={styles.railHead}>
        <h2 className={styles.railTitle}>{t('articles.whoToFollow')}</h2>
        {everyone.length > FOLLOW_SHOWN ? (
          <button type="button" className={styles.railTurn} onClick={more}
            title={t('articles.whoToFollowMore')} aria-label={t('articles.whoToFollowMore')} data-posts-follow-more="">
            <RefreshCw key={turning} size={15} aria-hidden className={turning ? styles.railTurned : undefined} />
          </button>
        ) : null}
      </div>
      <ul key={turning} className={styles.people} data-turned={turning ? '' : undefined}>
        {people.map((p) => <PersonRow key={p.key} name={p.name} works={p.works} say={say} />)}
      </ul>
    </section>
  );
}

/** The rules, each opening on what it means; the one about posting in the right board left out with the boards. */
function Rules() {
  const t = useT();
  const [at, setAt] = React.useState<number | null>(null);
  return (
    <ol className={styles.rules}>
      {[1, 2, 4, 5].map((n, i) => (
        <li key={n} data-open={at === n || undefined}>
          <button type="button" aria-expanded={at === n} onClick={() => setAt(at === n ? null : n)} data-posts-rule={n}>
            <i>{i + 1}</i><span>{t(`articles.rule${n}`)}</span><ChevronDown size={15} aria-hidden />
          </button>
          {at === n ? <p>{t(`articles.rule${n}Detail`)}</p> : null}
        </li>
      ))}
    </ol>
  );
}

/** The rules as a card of their own beside the posts, each opening on what it means. */
function RulesCard() {
  const t = useT();
  return (
    <section className={styles.railCard} data-posts-rules="">
      <h2 className={styles.railTitle}>{t('articles.rulesTitle')}</h2>
      <Rules />
    </section>
  );
}

/**
 * Where to talk, as a card of its own, each place a row as 推荐关注's people are (River, 2026-12-05: pills wrapping to
 * a second line read badly): its mark on its own colour, its name and what it is for under it, ↗ (copy for WeChat) at
 * the right. Discord (in the person's language), the WeChat group in Chinese (its handle copied), and OpenFilm's
 * GitHub discussions.
 */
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
    <section className={styles.railCard} data-posts-chat="">
      <h2 className={styles.railTitle}>{t('articles.chatTitle')}</h2>
      <ul className={styles.chatRows}>
        {discord ? (
          <li><a className={styles.chatRow} href={discord.href} target="_blank" rel="noreferrer" data-posts-discord="">
            <span className={styles.chatMark} data-tone="discord"><SocialLogo platform="discord" size={22} /></span>
            <span className={styles.chatWords}><b>Discord</b><span>{t('articles.chatDiscordNote')}</span></span>
            <ArrowUpRight size={16} className={styles.chatGo} aria-hidden />
          </a></li>
        ) : null}
        {language === 'zh-CN' ? (
          <li><button type="button" className={styles.chatRow} onClick={() => void weChat()} data-posts-wechat="">
            <span className={styles.chatMark} data-tone="wechat"><SocialLogo platform="wechat" size={22} /></span>
            <span className={styles.chatWords}><b>{t('appMenu.weChatGroup')}</b><span>{t('articles.chatWeChatNote')}</span></span>
            <Copy size={15} className={styles.chatGo} aria-hidden />
          </button></li>
        ) : null}
        {github ? (
          <li><a className={styles.chatRow} href={github.href} target="_blank" rel="noreferrer" data-posts-github="">
            <span className={styles.chatMark} data-tone="github"><SocialLogo platform="github" size={21} /></span>
            <span className={styles.chatWords}><b>{t('articles.chatGithub')}</b><span>{t('articles.chatGithubNote')}</span></span>
            <ArrowUpRight size={16} className={styles.chatGo} aria-hidden />
          </a></li>
        ) : null}
      </ul>
    </section>
  );
}

/* ------------------------------------------------------------------------------------------- the feed */

type Feed = 'forYou' | 'following';
/* the tab last chosen, while the app runs */
let feedNow: Feed = 'forYou';

/**
 * Whom the person follows (their names, small letters), read as the Posts open and again as `again` changes (a tab
 * chosen) or another account is used; null until read, and while signed out (`signedOut`). What was read stays shown
 * while it is read again.
 */
function useFollowing(again: unknown): { names: Set<string> | null; signedOut: boolean; failed: boolean } {
  const me = useMyName();
  const [read, setRead] = React.useState<{ me: string; names: Set<string> } | null>(null);
  const [failed, setFailed] = React.useState(false);
  React.useEffect(() => {
    if (!me) return undefined;
    let live = true;
    setFailed(false);
    void (async () => {
      const names = new Set<string>();
      let before: string | null = null;
      for (let page = 0; page < 20; page += 1) {
        const r = await shareApi.people(me, 'following', before);
        for (const p of r.people) names.add(p.name.toLowerCase());
        before = r.next;
        if (!before) break;
      }
      if (live) setRead({ me, names });
    })().catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [again, me]);
  return { names: read && me && read.me === me ? read.names : null, signedOut: !me, failed };
}

/**
 * The rail beside the column as X's (River, 2026-12-05: it should stay put while the posts scroll): sticky. One no
 * taller than the window stays at its top. One taller moves with the posts only till its foot is in view going down
 * (its head going up), and stays there: as the way turns it is held where it is (a spacer over it, its column's first
 * child: a margin of its own would keep it from rising), then stuck by its foot (top: window − rail) going down, by
 * its head (bottom: window − rail) going up. Set on the elements, not in state, as it changes on scrolling.
 */
function useStickyRail(): React.RefObject<HTMLDivElement | null> {
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const column = ref.current;
    const spacer = column?.firstElementChild as HTMLElement | null | undefined;
    const rail = column?.lastElementChild as HTMLElement | null | undefined;
    const page = column?.closest<HTMLElement>('[data-community-scroll]');
    if (!column || !spacer || !rail || spacer === rail || !page) return undefined;
    let last = page.scrollTop;
    let way: 'down' | 'up' | null = null;
    const place = (next: 'down' | 'up', again = false) => {
      const room = page.clientHeight;
      const tall = rail.offsetHeight;
      if (!tall || tall <= room) {
        way = null;
        spacer.style.height = '';
        rail.style.top = '';
        rail.style.bottom = '';
        return;
      }
      if (next === way && !again) return;
      const at = rail.getBoundingClientRect().top - column.getBoundingClientRect().top;
      way = next;
      spacer.style.height = `${Math.max(0, Math.round(at))}px`;
      /* the other edge let go of (its sheet's top: 0 too, which would hold its head down) */
      if (next === 'down') { rail.style.bottom = ''; rail.style.top = `${room - tall}px`; } else { rail.style.top = 'auto'; rail.style.bottom = `${room - tall}px`; }
    };
    const scrolled = () => {
      const now = page.scrollTop;
      if (now !== last) place(now > last ? 'down' : 'up');
      last = now;
    };
    const resized = () => place(way ?? 'down', true);
    place('down', true);
    page.addEventListener('scroll', scrolled, { passive: true });
    const watch = new ResizeObserver(resized);
    watch.observe(rail);
    watch.observe(page);
    return () => { page.removeEventListener('scroll', scrolled); watch.disconnect(); };
  }, []);
  return ref;
}

/**
 * The Posts as X's timeline (River, 2026-12-05: just as X has it): For you and Following its only head, the box to
 * write in, the posts, no boards or topics; beside them a search over the posts, the Community highlights, people to
 * follow, the rules and where to chat live. Narrow, with no room beside the column, the highlights are over the posts.
 */
function PostsFeed() {
  const t = useT();
  const social = useSocial();
  const toast = useToast();
  const { articles, failed, retry } = useArticles();
  const picks = usePicked();
  const [feed, setFeedNow] = React.useState<Feed>(feedNow);
  const setFeed = (f: Feed) => { feedNow = f; setFeedNow(f); };
  const [query, setQuery] = React.useState('');
  const language = useLanguage();
  /* whom the person follows: the 关注 tab's posts, and none of them in 推荐关注; read again as a tab is chosen */
  const following = useFollowing(feed);
  const rail = useStickyRail();
  const say = (text: string, error = false) => (error ? toast.showError(text) : toast.show(text));
  const picked = React.useMemo(() => new Set((picks ?? []).map(articleEntry)), [picks]);
  /* 推荐: hot, more than the Community's index carries a page at a time as the end comes near (lib/community-feed) */
  const paged = feed === 'forYou' && articles !== null && pastHead('posts');
  const pages = usePostPages(paged, 'hot', 'week', null);
  const forYou = paged ? pages.posts ?? [] : postsInOrder(articles ?? [], 'hot', social.counts);
  /* 关注: the posts of those followed, newest first */
  const followed = following.names ? postsInOrder((articles ?? []).filter((a) => following.names!.has(a.owner.toLowerCase())), 'new', social.counts) : [];
  /* a search over the posts read: their titles, what they say and whose they are */
  const asked = query.trim().toLowerCase();
  const found = (a: CommunityTutorial) => !asked || [articleTitle(a, language), articleAbout(a, language), a.owner].some((w) => w.toLowerCase().includes(asked));
  const list = (feed === 'forYou' ? forYou : followed).filter(found);
  const nearEnd = useNearEnd(pages.more, paged && !pages.done, list.length);
  const waiting = articles === null || (paged && pages.posts === null) || (feed === 'following' && !following.signedOut && !following.names);
  return (
    <div className={styles.page} data-community-scroll="" data-community-articles="" data-posts-feed={feed}>
      <div className={styles.frame}>
        <main className={styles.feed}>
          <div className={styles.feedHead}>
            <div className={styles.feedTabs} role="tablist" aria-label={t('articles.title')}>
              {(['forYou', 'following'] as const).map((f) => (
                <button key={f} type="button" role="tab" aria-selected={feed === f} className={styles.feedTab} onClick={() => setFeed(f)} data-posts-tab={f}>
                  <span>{t(f === 'forYou' ? 'articles.feedForYou' : 'articles.feedFollowing')}</span>
                </button>
              ))}
            </div>
          </div>
          {/* narrow, with no room beside the column: the highlights over the posts */}
          {picks?.length ? <div className={styles.narrowOnly}><Highlights picks={picks} /></div> : null}
          <Composer say={say} />

          {feed === 'following' && following.signedOut ? (
            <div className={styles.empty} data-posts-following="signed-out">
              <p>{t('articles.followingSignIn')}</p>
              <button type="button" onClick={() => askSignIn('follow')}>{t('articles.signIn')}</button>
            </div>
          ) : waiting ? (
            failed ? <div className={styles.empty}><p>{t('articles.failed')}</p><button type="button" onClick={retry}>{t('articles.retry')}</button></div>
              : following.failed && feed === 'following' ? <div className={styles.empty}><p>{t('articles.failed')}</p><button type="button" onClick={() => setFeed('forYou')}>{t('articles.feedForYou')}</button></div>
              : <div className={styles.empty} role="status" aria-busy="true">…</div>
          ) : !list.length ? (
            asked ? <div className={styles.empty} data-posts-search="none"><p>{t('articles.searchNone')}</p></div>
            : feed === 'following' ? (
              <div className={styles.empty} data-posts-following="none">
                <p>{t(following.names?.size ? 'articles.followingEmpty' : 'articles.followingNone')}</p>
                <button type="button" onClick={() => setFeed('forYou')}>{t('articles.feedForYou')}</button>
              </div>
            ) : (
              <div className={styles.empty}>
                <p>{t('articles.empty')}</p>
                <button type="button" onClick={() => write()}>{t('articles.write')}</button>
              </div>
            )
          ) : (
            <div className={styles.posts}>
              {list.map((a) => <FeedPost key={articleSub(a)} article={a} picked={picked.has(articleEntry(a))} say={say} />)}
              {paged && !pages.done ? <div ref={nearEnd} className={styles.more} aria-busy="true" data-posts-more="" /> : null}
            </div>
          )}
        </main>

        <div ref={rail} className={styles.railColumn}>
          <span aria-hidden />
          <aside className={styles.rail} aria-label={t('articles.title')}>
            {/* the posts' search as every search of the Community (library/StoreSearch): the posts it finds under it as it
                is typed, the feed narrowed to them on Enter or 查看全部结果 */}
            <StoreTools field={<StoreSearch asked={query} onAsk={setQuery} placeholder={t('articles.searchPosts')}
              local={{ title: t('articles.title'), rows: (words) => {
                const w = words.toLowerCase();
                return (articles ?? []).filter((a) => [articleTitle(a, language), articleAbout(a, language), a.owner].some((s) => s.toLowerCase().includes(w)))
                  .map((a) => ({ key: articleSub(a), shape: 'round' as const, title: articleTitle(a, language) || articleAbout(a, language),
                    by: <PostBy owner={a.owner} />, picture: <PostByPicture owner={a.owner} />, onOpen: () => open(a) }));
              } }} />} />
            <Highlights picks={picks ?? []} />
            <WhoToFollow list={articles ?? []} followed={following.names} say={say} />
            <RulesCard />
            <ChatCard say={say} />
          </aside>
        </div>
      </div>
      <Toast toast={toast.current} />
    </div>
  );
}

/* ------------------------------------------------------------------------------------------- the picks' page */

/**
 * 精选, from the highlights' 全部精选: every pick (lib/community-tutorials postsPicked) as the timeline shows a post (its
 * own mark left out: all here are), OpenFilm's pins first, never in time order; beside them how a post comes to be
 * picked, people to follow, the rules and where to chat.
 */
function PicksPage() {
  const t = useT();
  const toast = useToast();
  const { articles, failed, retry } = useArticles();
  const picks = usePicked();
  const rail = useStickyRail();
  const say = (text: string, error = false) => (error ? toast.showError(text) : toast.show(text));
  const shown = picks ?? [];
  return (
    <div className={styles.page} data-community-scroll="" data-community-picks="">
      <div className={styles.frame}>
        <main className={styles.feed}>
          <div className={styles.feedHead}>
            <div className={styles.picksHead}>
              <button type="button" className={styles.back} onClick={() => showPluginsLine('tutorials')} aria-label={t('articles.back')} title={t('articles.back')} data-picks-back=""><ChevronLeft size={19} aria-hidden /></button>
              <h1><Star size={16} className={styles.railStar} fill="currentColor" strokeWidth={0} aria-hidden />{t('articles.picked')}</h1>
            </div>
            <p className={styles.picksIntro}>{t('articles.picksIntro')}</p>
          </div>
          {picks === null ? (
            failed ? <div className={styles.empty}><p>{t('articles.failed')}</p><button type="button" onClick={retry}>{t('articles.retry')}</button></div>
              : <div className={styles.empty} role="status" aria-busy="true">…</div>
          ) : !shown.length ? (
            <div className={styles.empty}><p>{t('articles.picksEmpty')}</p></div>
          ) : (
            /* one column, so each post at its own height, as the timeline has them (a row of cards is for the first page) */
            <div className={styles.posts}>{shown.map((a) => <FeedPost key={articleSub(a)} article={a} picked={false} say={say} />)}</div>
          )}
        </main>
        <div ref={rail} className={styles.railColumn}>
          <span aria-hidden />
          <aside className={styles.rail} aria-label={t('articles.picked')}>
            <section className={styles.railCard} data-picks-how="">
              <h2 className={styles.railTitle}>{t('articles.picksHowTitle')}</h2>
              <p>{t('articles.picksHowText').replace('{n}', String(PICK_POINTS))}</p>
              <p>{t('articles.picksHowMark')}</p>
            </section>
            <WhoToFollow list={articles ?? []} followed={null} say={say} />
            <RulesCard />
            <ChatCard say={say} />
          </aside>
        </div>
      </div>
      <Toast toast={toast.current} />
    </div>
  );
}

/** The Posts place: the feed, or the picks' page (its sub-level `picks`). */
export function ArticlesPage() {
  const win = usePluginsWindow();
  return win.line === 'tutorials' && win.sub === PICKS_SUB ? <PicksPage /> : <PostsFeed />;
}
