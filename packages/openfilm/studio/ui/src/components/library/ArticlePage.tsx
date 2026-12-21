/**
 * A post as it is read, OpenFilm's own and everyone's on one page, in one of two forms as X shows a post and an article.
 * A long one (an article's length) is read as X's article: one column with a line each side under a top bar (back,
 * 文章, read it alone), who wrote it (Follow, translate, ⋯), its film or cover, its title (精选 when it is a pick), its
 * line, reply, like, views, save and share, its words and tags, when and how many saw it, the bar again, what people
 * said; beside it, held in view as it is read, its author and its sections. A short one is X's post: one column with a line each side, who, its
 * title and words, its picture, when and where, reply, like, save and share, and the replies under it; beside it its
 * author and their other posts. Its author does there what anyone does (likes, saves and shares their own, as X's),
 * managing it from ⋯.
 *
 * Read from the Community in the app's language when its author wrote that one too. Its Markdown is the shared
 * Article's (nothing in it runs), with blocks of an article's own: a ```prompt fence is 对 AI 说 (copied, or put in the
 * chat's message being written), a quote opening `[!TIP]`, `[!WARNING]` or `[!NOTE]` a note of that kind. When every
 * second-level heading starts with its number ("1. 添加 Skill"), it is in steps: each step's heading has 第 n 步 over it.
 * A link to another article opens it here.
 */
import * as React from 'react';
import { ArrowLeft, Bookmark, ChartNoAxesColumn, Check, Copy, Ellipsis, Film, Flag, FolderOpen, Heart, Info, Languages, LayoutGrid, Lightbulb, Link2, Loader2, Maximize2, MessageSquareText, Minimize2, TriangleAlert } from 'lucide-react';
import { PostAct, PostShare } from './PostActs';
import { ReplyIcon } from '../ReplyIcon';
import { openSettings } from '@/studio';
import type { Token } from 'marked';
import { useLanguage, useT } from '@/i18n';
import { publicationDay } from '@/lib/community-date';
import { languageName, sameLanguage, useTranslateTo } from '@/lib/translate-to';
import { useAlwaysTranslate, usePageTranslated, usePostTranslation } from '@/lib/community-translate';
import { studioHost } from '@/lib/host';
import { byOpenFilm, makerName } from '@/lib/library';
import { setLiked, setSaved, useSocial } from '@/lib/community-social';
import { useSeen } from '@/lib/community-views';
import { useFollow, useMyName, usePublicMaker } from '@/lib/community-profiles';
import { askedToSignIn, requireAccount } from '@/lib/sign-in-gate';
import { closePlugins, openExample, showPluginsLine } from '@/lib/plugins-window';
import { openProject } from '@/lib/navigate';
import { sourcesApi, type Example } from '@/lib/project-sources';
import { keepRemix } from '@/lib/remix-downloads';
import { ArticleReadError, articleAbout, articleEntry, articleFromLink, articleSub, articleTitle, hasPicture, isArticleLength, postKind, postsInOrder, TranslateError, tutorialsApi, useArticles, type ArticleType, type CommunityTutorialRead } from '@/lib/community-tutorials';
import { workUrl } from '@/lib/work-links';
import { ArticleBody, parseDoc } from './Article';
import { useSocialSaid } from './CommunitySocial';
import { PostComments } from './PostComments';
import { PickMark, usePicked } from './ArticlesPage';
import { MakerMark } from './CommunityHome';
import { compactCount, MakerPicture } from './WorkPage';
import { ReportDialog } from './ReportDialog';
import { CardPicture } from './CardPicture';
import { useCoverShape } from '@/lib/cover-shape';
import type { PictureLook } from '@/lib/film-pages';
import { ContextMenu } from '../ContextMenu';
import { GitHubDialog } from '../ProjectSources';
import { Toast, useToast } from '../Toast';
import { headingsOf, type DocBlock } from '@/lib/article-doc';
import styles from './ArticlePage.module.css';

/* the article editor's blocks, read-only: loaded only for an article written in it (it is large) */
const ArticleBlockEditor = React.lazy(() => import('./ArticleBlockEditor'));

type Blocks = ReturnType<typeof parseDoc>['blocks'];
type Block = Blocks[number];

/** An article's words while they come: lines as long as a paragraph's, quiet, in the column they will fill (as Medium's and Notion's pages wait). */
function BodySkeleton() {
  return (
    <div className={styles.skeleton} role="status" aria-busy="true" aria-label="…" data-article-loading="">
      {[92, 100, 86, 0, 97, 100, 74, 0, 100, 88].map((w, i) => (w ? <span key={i} style={{ width: `${w}%` }} /> : <i key={i} />))}
    </div>
  );
}

/** An article's sort in the app's words. */
export function useTypeName() {
  const t = useT();
  return (type: ArticleType) => t(`articles.type_${type.replace('-', '')}`);
}

/* ------------------------------------------------------------------------------------------- reading its Markdown */

type Part = { t: 'md'; blocks: Block[] } | { t: 'say'; text: string } | { t: 'aside'; tone: 'tip' | 'warning' | 'note'; blocks: Block[] };
const STEP = /^\s*(\d{1,2})\s*[.、)）:：]\s*/;

/* a heading's words with their leading number taken off (第 n 步 over it says it) */
function unnumbered(tokens: readonly Token[]): Token[] {
  const [first, ...rest] = tokens;
  if (!first || first.type !== 'text') return [...tokens];
  const text = (first as { text: string }).text.replace(STEP, '');
  return [{ ...first, raw: text, text } as Token, ...rest];
}

/**
 * Whether a fence holds words for the agent: one named `prompt`, or one with no language that is a single sentence
 * (it ends as a sentence does and is no command), as articles write what to tell it ("Make a 20-second launch video…").
 */
function saysToAgent(lang: string, text: string): boolean {
  if (lang) return /^(prompt|say|ai)$/i.test(lang);
  const line = text.trim();
  return !line.includes('\n') && /[.!?。！？]$/.test(line) && !/^(npx|npm|pnpm|yarn|openfilm|git|cd|node|curl|brew|bash|sh|python3?)\b|^[$#<{[]/.test(line);
}

/** An article's blocks as it is shown: runs of the shared article's, and the blocks only an article has; its steps, if it is in steps. */
function readArticle(body: string) {
  const { blocks, headings } = parseDoc(body);
  const tops = headings.filter((h) => h.level === 2);
  const numbered = tops.filter((h) => STEP.test(h.text)).length;
  /* in steps: its second-level headings numbered, all but perhaps a last one that is not a step ("Next") */
  const steps = numbered >= 2 && numbered >= tops.length - 1 && tops.slice(0, numbered).every((h) => STEP.test(h.text));
  const parts: Part[] = [];
  const push = (block: Block) => {
    const last = parts.at(-1);
    if (last?.t === 'md') last.blocks.push(block); else parts.push({ t: 'md', blocks: [block] });
  };
  for (const block of blocks) {
    if (block.t === 'h') {
      const step = steps && block.level === 2 && STEP.test(block.text);
      push(step ? { ...block, text: block.text.replace(STEP, ''), tokens: unnumbered(block.tokens) } : block);
      continue;
    }
    const token = block.token as Token & { lang?: string; text?: string };
    if (token.type === 'code' && saysToAgent(token.lang ?? '', token.text ?? '')) { parts.push({ t: 'say', text: (token.text ?? '').trim() }); continue; }
    const alert = token.type === 'blockquote' ? /^\s*\[!(TIP|WARNING|CAUTION|IMPORTANT|NOTE)\]\s*\n?/i.exec(token.text ?? '') : null;
    if (alert) {
      const kind = alert[1]!.toUpperCase();
      parts.push({ t: 'aside', tone: kind === 'TIP' ? 'tip' : kind === 'NOTE' ? 'note' : 'warning', blocks: parseDoc((token.text ?? '').slice(alert[0].length)).blocks });
      continue;
    }
    push(block);
  }
  const contents = tops.map((h, i) => ({ id: h.id, text: steps && STEP.test(h.text) ? h.text.replace(STEP, '') : h.text, step: steps && i < numbered ? i + 1 : null }));
  return { parts, contents, steps: steps ? numbered : 0 };
}

/* ------------------------------------------------------------------------------------------- its own blocks */

/** 对 AI 说: words for the agent, copied, or put in the message being written in the app's chat. */
function SayBlock({ text }: { text: string }) {
  const t = useT();
  const [copied, setCopied] = React.useState(false);
  const ask = studioHost?.ask;
  const copy = () => { void navigator.clipboard?.writeText(text).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1600); }, () => {}); };
  return (
    <div className={styles.say} data-article-say="">
      <div className={styles.sayHead}><MessageSquareText size={14} aria-hidden />{t('articles.say')}</div>
      <p className={styles.sayText}>{text}</p>
      <div className={styles.sayFoot}>
        <button type="button" className={styles.sayCopy} onClick={copy}>{copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}{copied ? t('article.copied') : t('article.copy')}</button>
        {ask ? <button type="button" className={styles.sayGo} onClick={() => { ask({ text, refs: [] }); closePlugins(); }} data-article-say-ask="">{t('articles.putInChat')}</button> : null}
      </div>
    </div>
  );
}

const ASIDE_ICON = { tip: Lightbulb, warning: TriangleAlert, note: Info } as const;

function Body({ parts, steps, picture, documentLink }: {
  parts: readonly Part[]; steps: ReturnType<typeof readArticle>['contents'];
  picture: (path: string) => string | null; documentLink: (href: string) => { href: string; onOpen?: () => void } | undefined;
}) {
  const t = useT();
  const root = React.useRef<HTMLDivElement>(null);
  /* each step's heading told its number, for 第 n 步 over it (the stylesheet says it) */
  React.useLayoutEffect(() => {
    for (const h of steps) if (h.step) root.current?.querySelector(`[id="${CSS.escape(h.id)}"]`)?.setAttribute('data-step', String(h.step));
  }, [steps, parts]);
  return (
    <div ref={root} className={styles.body}>
      {parts.map((part, i) => {
        if (part.t === 'md') return <ArticleBody key={i} blocks={part.blocks} picture={picture} documentLink={documentLink} />;
        if (part.t === 'say') return <SayBlock key={i} text={part.text} />;
        const Icon = ASIDE_ICON[part.tone];
        return (
          <aside key={i} className={styles.aside} data-tone={part.tone} aria-label={t(`articles.${part.tone}`)}>
            <Icon size={16} aria-hidden />
            <ArticleBody blocks={part.blocks} picture={picture} documentLink={documentLink} />
          </aside>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------- beside it */

/* a section's heading: the Markdown's by its id, the editor's block by its own */
const headingOf = (id: string): HTMLElement | null => document.getElementById(id) ?? document.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`);

/**
 * 目录: the article's sections beside it, the one being read marked as it scrolls (a bar on the list's line sliding to
 * it), each taking the reader to it. Its headings are looked up as each scroll is read, not once: an article written in
 * the editor draws them a moment after the page opens (River, 2026-12-05: the contents looked poor and never marked
 * the section being read).
 * At the page's end the last one is marked, however short it is.
 *
 * A section chosen here is marked at once and stays marked while the page glides to it, as documentation sites' and
 * Notion's contents do: the marking by scroll waits until the glide has ended (and until the reader scrolls after it),
 * so the bar does not run through the sections passed on the way (River, 2026-12-05: a chosen entry shook in place until
 * the page reached it).
 */
function Contents({ contents }: { contents: ReturnType<typeof readArticle>['contents'] }) {
  const t = useT();
  const [on, setOn] = React.useState<string | null>(contents[0]?.id ?? null);
  const nav = React.useRef<HTMLElement>(null);
  const list = React.useRef<HTMLOListElement>(null);
  const [bar, setBar] = React.useState<{ top: number; height: number } | null>(null);
  /* the section chosen here while the page glides to it (settled: the glide is over, so the next scroll is the
     reader's; quiet: the wait for the glide's scrolling to stop, when no scrollend comes) */
  const pinned = React.useRef<{ id: string; settled: boolean; quiet: number } | null>(null);
  React.useEffect(() => {
    const root = nav.current?.closest('[data-community-scroll]');
    if (!(root instanceof HTMLElement)) return undefined;
    let frame = 0;
    const update = () => {
      frame = 0;
      if (pinned.current) return;
      /* by the section's own id: an editor block's heading is found by its block's, and has none itself */
      const els = contents.flatMap((h) => { const el = headingOf(h.id); return el ? [{ id: h.id, el }] : []; });
      if (!els.length) return;
      const end = root.scrollTop + root.clientHeight >= root.scrollHeight - 4;
      const line = root.getBoundingClientRect().top + 96;
      setOn((end ? els.at(-1) : els.filter(({ el }) => el.getBoundingClientRect().top <= line).at(-1) ?? els[0])?.id ?? null);
    };
    const soon = () => { if (!frame) frame = requestAnimationFrame(update); };
    update();
    /* the editor's headings come a moment later, and pictures above them move them: read again as the page grows */
    const grown = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(soon);
    const article = root.querySelector('article');
    if (grown && article) grown.observe(article);
    /* a scroll after the glide, or the reader's wheel or finger during it, lets the marking follow the page again */
    const scrolled = () => {
      const pin = pinned.current;
      if (pin && !pin.settled) {
        window.clearTimeout(pin.quiet);
        pin.quiet = window.setTimeout(() => { pin.settled = true; }, 250);
        return;
      }
      pinned.current = null;
      soon();
    };
    const settled = () => { if (pinned.current) pinned.current.settled = true; };
    const taken = () => { if (pinned.current) { pinned.current = null; soon(); } };
    root.addEventListener('scroll', scrolled, { passive: true });
    root.addEventListener('scrollend', settled);
    root.addEventListener('wheel', taken, { passive: true });
    root.addEventListener('touchmove', taken, { passive: true });
    return () => {
      root.removeEventListener('scroll', scrolled);
      root.removeEventListener('scrollend', settled);
      root.removeEventListener('wheel', taken);
      root.removeEventListener('touchmove', taken);
      grown?.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [contents]);
  const go = (id: string) => {
    const el = headingOf(id);
    if (!el) return;
    if (pinned.current) window.clearTimeout(pinned.current.quiet);
    /* no glide at all (already there): settled once nothing has moved for a moment */
    const pin = { id, settled: false, quiet: window.setTimeout(() => { pin.settled = true; }, 250) };
    pinned.current = pin;
    setOn(id);
    el.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  };
  /* the bar beside the one marked, and that one kept in sight when the list is longer than its card */
  React.useLayoutEffect(() => {
    const at = on ? list.current?.querySelector<HTMLElement>(`[data-contents-item="${CSS.escape(on)}"]`) : null;
    setBar(at ? { top: at.offsetTop, height: at.offsetHeight } : null);
    const box = list.current?.parentElement;
    if (at && box && box.scrollHeight > box.clientHeight) {
      const top = at.offsetTop - box.clientHeight / 3;
      box.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    }
  }, [on, contents]);
  if (contents.length < 2) return null;
  const at = contents.findIndex((h) => h.id === on);
  return (
    <nav ref={nav} className={styles.contents} aria-label={t('articles.onThisPage')} data-article-contents="">
      <div className={styles.contentsHead}>
        <h2>{t('articles.onThisPage')}</h2>
        <span aria-hidden>{at + 1}/{contents.length}</span>
      </div>
      <div className={styles.contentsBox}>
        <ol ref={list}>
          {bar ? <span className={styles.contentsBar} style={{ transform: `translateY(${bar.top}px)`, height: bar.height }} aria-hidden /> : null}
          {contents.map((h) => (
            <li key={h.id} data-contents-item={h.id} data-on={h.id === on || undefined}>
              <button type="button" aria-current={h.id === on ? 'location' : undefined} onClick={() => go(h.id)}>
                {h.step ? <i>{h.step}</i> : null}<span>{h.text}</span>
              </button>
            </li>
          ))}
        </ol>
      </div>
    </nav>
  );
}

/**
 * Who wrote it, the first card beside it as X's article page has it (River, 2026-12-05: the author's card first):
 * their picture, name and handle with Follow, their words, how many posts and followers.
 */
function AuthorCard({ owner, shownName, avatar, bio, posts, followers, say }: {
  owner: string; shownName: string; avatar: (size: number) => React.ReactNode; bio: string; posts: number; followers: number | null | undefined; say: (text: string) => void;
}) {
  const t = useT();
  const language = useLanguage();
  const toAuthor = () => showPluginsLine(`author:${owner}`);
  return (
    <section className={styles.authorCard} data-article-about-author="">
      <div className={styles.author}>
        <button type="button" className={styles.authorPicture} onClick={toAuthor} aria-label={shownName} tabIndex={-1}>{avatar(48)}</button>
        <button type="button" className={styles.authorWords} onClick={toAuthor}>
          <b>{shownName}</b>
          <small>@{owner}</small>
        </button>
        <FollowButton name={owner} say={say} solid />
      </div>
      {bio ? <p className={styles.authorBio}>{bio}</p> : null}
      <p className={styles.authorCounts}>
        <span><b>{posts.toLocaleString(language)}</b> {t(posts === 1 ? 'articles.authorPostsOne' : 'articles.authorPosts')}</span>
        {followers != null ? <span><b>{compactCount(followers, language)}</b> {t(followers === 1 ? 'articles.authorFollowersOne' : 'articles.authorFollowers')}</span> : null}
      </p>
    </section>
  );
}

/**
 * Follow the author, from their article: whether the person does, read as it opens (and again under another account);
 * nothing on one's own. No one signed in: the sign-in window asks, and they follow once they are.
 */
export function FollowButton({ name, say, solid = false }: { name: string; say: (text: string) => void; solid?: boolean }) {
  const t = useT();
  const me = useMyName();
  const shown = usePublicMaker(name)?.displayName || makerName(name);
  /* as last seen on any page at once, read again under it; a change shows at once (lib/community-profiles useFollow) */
  const { following, change: follow } = useFollow(name);
  const busy = React.useRef(false);
  if (me && me.toLowerCase() === name.toLowerCase()) return null;
  const change = (on: boolean) => {
    if (busy.current) return;
    busy.current = true;
    void follow(on).catch((e: unknown) => {
      if (!askedToSignIn(e, 'follow', () => change(on), { name: shown })) say(e instanceof Error ? e.message : String(e));
    }).finally(() => { busy.current = false; });
  };
  const toggle = () => { if (requireAccount('follow', () => change(true), { name: shown })) change(!following); };
  return (
    <button type="button" className={following ? styles.following : solid ? styles.followSolid : styles.follow} onClick={toggle} data-article-follow={following ? 'on' : 'off'}>
      {following ? t('communityHome.following') : t('communityHome.follow')}
    </button>
  );
}

const lengthOf = (seconds: number | null | undefined) => (seconds ? `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}` : null);

/* ------------------------------------------------------------------------------------------- the page */

/* an article read alone, wider, nothing beside it (its top bar's expand, as X's): kept from one article to the next */
let focusRead = false;

/**
 * A post's cover at the top of its page, in its own shape as the feed's card shows it (lib/cover-shape: 4:5 to 5:2,
 * River, 2026-12-05), the whole of it over itself blurred where it is past them or taller than the page lets it be, so
 * no words on a cover are cut.
 */
function PostPageCover({ src, look }: { src: string; look?: PictureLook }) {
  const shape = useCoverShape(src, look?.shape);
  return (
    <figure className={styles.cover} data-article-cover="">
      <div className={styles.coverFrame} data-whole="" style={{ aspectRatio: String(shape) }}>
        <span className={styles.coverFill} aria-hidden><CardPicture src={src} look={look} lazy={false} /></span>
        <span className={styles.coverWhole}><CardPicture src={src} look={look} lazy={false} /></span>
      </div>
    </figure>
  );
}

/** An article of the Community, by its owner and name. */
export function ArticlePage({ owner, name }: { owner: string; name: string }) {
  const t = useT();
  const language = useLanguage();
  const toast = useToast();
  const said = useSocialSaid();
  const social = useSocial();
  const me = useMyName();
  const profile = usePublicMaker(owner);
  const { articles } = useArticles();
  const listed = articles?.find((a) => a.owner.toLowerCase() === owner.toLowerCase() && a.name === name) ?? null;
  const [read, setRead] = React.useState<CommunityTutorialRead | 'failed' | null>(null);
  /* as last read here at once (opened before, or read ahead), then as it is now; one no longer listed says so */
  React.useEffect(() => {
    let live = true;
    const had = tutorialsApi.kept(owner, name, language);
    setRead(had);
    void tutorialsApi.read(owner, name, language).then((r) => { if (live) setRead(r); }, (e: unknown) => {
      if (live && (!had || (e instanceof ArticleReadError && e.status === 404))) setRead('failed');
    });
    return () => { live = false; };
  }, [owner, name, language]);
  const got = read && read !== 'failed' ? read : null;
  const pictures = React.useMemo(() => new Map((got?.pictures ?? []).map((p) => [p.path.toLowerCase(), p.url])), [got]);
  /* written in the article editor: its blocks, read as they were written; else its Markdown */
  const blocks = (got?.doc?.blocks ?? null) as DocBlock[] | null;
  const doc = React.useMemo(() => (got && !blocks ? readArticle(got.body) : null), [got, blocks]);
  const blockContents = React.useMemo(() => (blocks ? headingsOf(blocks).filter((h) => h.level <= 2).map((h) => ({ id: h.id, text: h.text, step: null })) : null), [blocks]);
  const shownMedia = React.useCallback(async (url: string) => pictures.get(url.toLowerCase()) ?? url, [pictures]);

  /* the film it goes with, as the examples list it here (`<owner>.<name>`), its video when there is one */
  const filmId = (got?.film ?? listed?.film)?.replace(/^example:/, '').replace('/', '.') ?? null;
  const [film, setFilm] = React.useState<Example | null>(null);
  React.useEffect(() => {
    let live = true;
    setFilm(null);
    if (!filmId) return undefined;
    void sourcesApi.examples().then(async (list) => {
      const e = list.find((x) => x.id === filmId);
      if (!e || !live) return;
      setFilm(e);
      const video = e.video ?? (e.videoOnly ? null : await sourcesApi.exampleVideo(e.id).catch(() => null));
      if (live && video) setFilm({ ...e, video });
    });
    return () => { live = false; };
  }, [filmId]);

  const entry = articleEntry({ owner, name });
  const link = workUrl(entry);
  const official = byOpenFilm(owner);
  const own = Boolean(me && me.toLowerCase() === owner.toLowerCase());
  const shownName = profile?.displayName || (official ? 'OpenFilm' : makerName(owner));
  /* its words in the app's language: its author's when they wrote it in that one, else the Community's translation */
  const title = got && got.language === language ? got.title : listed ? articleTitle(listed, language) : got?.title ?? '';
  const about = got && got.language === language ? got.about : listed ? articleAbout(listed, language) : got?.about ?? '';
  const type = got?.type ?? listed?.type ?? 'tutorial';
  /* its line, unless it is only its first words (a post with no line of its own is listed by them): not said twice */
  const letters = (x: string) => x.replace(/[^\p{L}\p{N}]+/gu, '');
  const lede = about && got && !letters(got.body).slice(0, 600).includes(letters(about.replace(/…$/, '')).slice(0, 40)) ? about : '';
  const when = [got?.at, listed?.at].find(at => at && !Number.isNaN(Date.parse(at)));
  const day = publicationDay(when, language);
  const writtenIn = got && got.language !== language ? new Intl.DisplayNames([language], { type: 'language' }).of(got.language) ?? got.language : null;
  /* put in the person's own language (Settings › Services › Translate to: the system's unless they chose one) by their
     own agent (Settings › Services › Translate): its title, its line, its words piece by piece (code and pictures as
     they are), each from its author's own words, the top first. The page stays translated (its comments too, as they
     come on screen) as the reader last chose for it, or is by itself in a language they always translate; kept on
     this computer, it opens translated again at once (lib/community-translate) */
  const { target } = useTranslateTo();
  const foreign = Boolean(got && !sameLanguage(got.language, target));
  const page = usePageTranslated(entry, got?.language);
  const always = useAlwaysTranslate();
  const alwaysOn = always.has(got?.language);
  const post = React.useMemo(() => (got ? { title: got.title || title, about: got.about || about, body: got.body } : null), [got, title, about]);
  const { translated, progress: translating, failed: translateFailed, retry: translateAgain } = usePostTranslation(post, target, page.on && foreign);
  const noTranslator = translateFailed instanceof TranslateError && translateFailed.code === 'no-translator';
  const translateError = translateFailed ? { text: t(noTranslator ? 'articles.translateNoAgent' : 'articles.translateFailed'), settings: noTranslator } : null;
  const translate = () => { translateAgain(); page.set(true); };
  const translatedOn = foreign && page.on && !translateFailed;
  const showTranslated = Boolean(translated);
  const translatedDoc = React.useMemo(() => (translated ? readArticle(translated.body) : null), [translated]);
  const targetName = React.useMemo(() => languageName(target, language), [target, language]);
  const tags = got?.tags ?? listed?.tags ?? [];
  const license = got?.license ?? listed?.license ?? null;

  /* more posts beside it: its board's first, then the rest, hot first (five at most) */
  const more = React.useMemo(() => {
    const others = (articles ?? []).filter((a) => !(a.owner.toLowerCase() === owner.toLowerCase() && a.name === name));
    const hot = postsInOrder(others, 'hot', social.counts);
    return [...hot.filter((a) => a.type === type), ...hot.filter((a) => a.type !== type)].slice(0, 5);
  }, [articles, owner, name, type, social.counts]);
  /* how many the author has posted */
  const theirCount = (articles ?? []).filter((a) => a.owner.toLowerCase() === owner.toLowerCase()).length;
  /* its picture under its title, as a Reddit post's: a film's, a picture's or an article's own, whatever its board
     (lib/community-tutorials postMedia); never one of OpenFilm's drawn covers */
  const withCover = listed ? hasPicture(listed) : Boolean(got?.cover) && isArticleLength(got?.body.length ?? 0, got?.language ?? language);

  const [menu, setMenu] = React.useState<{ x: number; y: number; top: number } | null>(null);
  const [focus, setFocusNow] = React.useState(focusRead);
  const setFocus = (on: boolean) => { focusRead = on; setFocusNow(on); };
  const [reporting, setReporting] = React.useState(false);
  const [getting, setGetting] = React.useState(false);
  const liked = social.liked.has(entry);
  const saved = social.saved.includes(entry);
  const counts = social.counts[entry];
  const act = (run: () => Promise<void>) => { void run().catch((e: unknown) => toast.showError(said(e))); };
  const share = () => { void navigator.clipboard?.writeText(link).then(() => toast.show(t('articles.linkCopied')), () => {}); };
  const toComments = () => document.getElementById(`comments-${entry}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const toAuthor = () => showPluginsLine(`author:${owner}`);
  const openFilmProject = film && !film.videoOnly ? () => { if (film.url) setGetting(true); else openExample(film.id); } : null;
  const avatar = (size: number) => <MakerPicture name={owner} size={size} avatar={profile?.avatar ?? null} fallback={<MakerMark name={owner} size={size} />} />;
  const picture = React.useCallback((path: string) => pictures.get(path.toLowerCase()) ?? null, [pictures]);
  const documentLink = React.useCallback((href: string) => {
    const other = articleFromLink(href);
    return other ? { href, onOpen: () => showPluginsLine('tutorials', articleSub(other)) } : undefined;
  }, []);
  const stepWord = t('articles.step').split('{n}');
  /* an article (lib/community-tutorials postKind) is read as one, what is done with it and what people said beside it;
     a post as X's, its replies under it */
  const long = listed ? postKind(listed) === 'article' : got ? isArticleLength(got.body.length, got.language) : true;
  const picks = usePicked();
  const picked = Boolean(picks?.some((a) => articleEntry(a) === entry));
  /* the author's other posts, newest first (beside a short one) */
  const theirs = React.useMemo(() => postsInOrder((articles ?? []).filter((a) => a.owner.toLowerCase() === owner.toLowerCase() && a.name !== name), 'new', social.counts).slice(0, 5),
    [articles, owner, name, social.counts]);
  /* the page's height, so what is held beside a long one as it scrolls is never taller than it (--page-h) */
  const pageRef = React.useRef<HTMLDivElement | null>(null);
  /* seen as X counts a view (lib/community-views): its page open, a second, again each time it is opened */
  const seen = useSeen(read === 'failed' && !listed ? null : entry);
  const pageEl = React.useCallback((el: HTMLDivElement | null) => { pageRef.current = el; seen(el); }, [seen]);
  React.useLayoutEffect(() => {
    const el = pageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const seen = new ResizeObserver(() => el.style.setProperty('--page-h', `${el.clientHeight}px`));
    seen.observe(el);
    return () => seen.disconnect();
  }, [read === 'failed' && !listed]);

  if (read === 'failed' && !listed) {
    return (
      <div className={styles.page} data-community-scroll="">
        <div className={styles.missing}><p role="alert">{t('tutorial.readFailed')}</p><button type="button" onClick={() => showPluginsLine('tutorials')}>{t('articles.all')}</button></div>
      </div>
    );
  }

  /* what is said the same in either form */
  const translateControls = foreign ? (
    page.on && !translateFailed ? (
      <span className={styles.translated} data-article-translated={translating ? 'partly' : ''}>
        {translating ? <Loader2 size={13} className={styles.spin} aria-hidden /> : <Languages size={13} aria-hidden />}
        {translating ? t('articles.translating').replace('{n}', String(Math.round((translating.done / Math.max(1, translating.all)) * 100))) : t('articles.translatedBy')}
        <button type="button" onClick={() => page.set(false)} data-article-original="">{t('articles.showOriginal')}</button>
        {got ? (
          <button type="button" onClick={() => always.set(got.language, !alwaysOn)} data-article-always={alwaysOn ? 'on' : 'off'}>
            {t(alwaysOn ? 'articles.stopAlways' : 'articles.alwaysTranslate').replace('{lang}', languageName(got.language, language))}
          </button>
        ) : null}
      </span>
    ) : <button type="button" className={styles.translate} onClick={translate} data-article-translate=""><Languages size={13} aria-hidden />{t('articles.translateTo').replace('{lang}', targetName)}</button>
  ) : null;
  const translateErrorLine = translateError ? (
    <p className={styles.translateError} role="status">{translateError.text}{translateError.settings ? <> <button type="button" onClick={() => openSettings('models')}>{t('articles.translateSettings')}</button></> : null}</p>
  ) : null;
  const shownTitle = (showTranslated ? translated?.title : title) || ' ';
  const moreButton = (
    <button type="button" className={styles.topMore} aria-label={t('communityHome.more')} aria-haspopup="menu" aria-expanded={Boolean(menu)} data-article-more=""
      onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu(menu ? null : { x: r.right, y: r.bottom + 6, top: r.top }); }}>
      <Ellipsis size={18} aria-hidden />
    </button>
  );
  const back = <button type="button" className={styles.back} onClick={() => showPluginsLine('tutorials')} aria-label={t('articles.back')} title={t('articles.back')} data-article-back=""><ArrowLeft size={18} aria-hidden /></button>;
  /* what it shows first: the film it goes with, else its cover */
  const figure = film ? (
    <figure className={styles.cover} data-article-film={film.id}>
      <div className={styles.coverFrame}>
        {film.video ? <video src={film.video} poster={film.poster ?? undefined} controls playsInline preload="metadata" />
          : <img src={film.poster ?? tutorialsApi.cover({ owner, name })} alt="" />}
      </div>
      <figcaption className={styles.caption}>
        <button type="button" className={styles.filmLink} onClick={() => openExample(film.id)}>
          <Film size={14} aria-hidden />{t('articles.filmCaption').replace('{title}', film.title)}{lengthOf(film.duration) ? ` · ${lengthOf(film.duration)}` : ''}
        </button>
        {openFilmProject ? <button type="button" className={styles.project} onClick={openFilmProject} data-article-project=""><FolderOpen size={14} aria-hidden />{t('articles.openProject')}</button> : null}
      </figcaption>
    </figure>
  ) : withCover ? <PostPageCover src={tutorialsApi.cover({ owner, name, version: listed?.version })} look={listed?.look} /> : null;
  const words = (
    <article className={styles.article} lang={got?.language} data-article-steps={doc?.steps || undefined}
      style={{ '--step-before': JSON.stringify(stepWord[0] ?? ''), '--step-after': JSON.stringify(stepWord[1] ?? '') } as React.CSSProperties}>
      {read === 'failed' ? <p role="alert" className={styles.status}>{t('tutorial.readFailed')}</p>
        : showTranslated && translatedDoc ? <Body parts={translatedDoc.parts} steps={translatedDoc.contents} picture={picture} documentLink={documentLink} />
        : blocks ? (blocks.length ? <div className={styles.blocks}><React.Suspense fallback={<BodySkeleton />}><ArticleBlockEditor initial={blocks} editable={false} resolveFileUrl={shownMedia} /></React.Suspense></div> : null)
        : doc ? (doc.parts.length ? <Body parts={doc.parts} steps={doc.contents} picture={picture} documentLink={documentLink} /> : null)
          : <BodySkeleton />}
    </article>
  );
  const tagsLine = tags.length ? <div className={styles.tags}>{tags.map((tag) => <span key={tag}>{tag}</span>)}</div> : null;
  /* reply, like, how many saw it, save and share, each a mark of a post's (PostActs) as X draws them */
  const reply = <PostAct tone="reply" size="lg" label={t('social.reply')} icon={<ReplyIcon size={19} />} count={counts?.comments ? compactCount(counts.comments, language) : null} onClick={toComments} />;
  const like = (
    <PostAct tone="like" size="lg" label={t(liked ? 'social.liked' : 'social.like')} pressed={liked} onClick={() => act(() => setLiked(entry, !liked))}
      icon={<Heart size={19} strokeWidth={2} fill={liked ? 'currentColor' : 'none'} />} count={counts?.likes ? compactCount(counts.likes, language) : null}
      data={{ 'data-article-like': liked ? 'on' : 'off' }} />
  );
  const save = (
    <PostAct tone="save" size="lg" label={t(saved ? 'social.saved' : 'social.save')} pressed={saved} onClick={() => act(() => setSaved(entry, !saved))}
      icon={<Bookmark size={19} strokeWidth={2} fill={saved ? 'currentColor' : 'none'} />} data={{ 'data-article-save': saved ? 'on' : 'off' }} />
  );
  const shareMark = <PostShare size="lg" url={link} title={title} data="article" />;
  const comments = <PostComments key={entry} entry={entry} op={owner} language={got?.language} />;
  const sections = doc?.contents ?? blockContents ?? [];
  /* a short one's, under its when (where how many saw it is said), spread along the row as X's */
  const acts = (at: 'post') => (
    <div className={styles.xActs} data-article-acts={at}>{reply}{like}{save}{shareMark}</div>
  );
  /* an article's, under its title and at its end, as X's: reply, like and how many saw it, then save and share at the
     right */
  const articleActs = (at: 'top' | 'end') => (
    <div className={`${styles.xActs} ${styles.articleActs}`} data-article-acts={at}>
      {reply}{like}
      <PostAct tone="views" size="lg" label={t('articles.viewCount').replace('{n}', (counts?.views ?? 0).toLocaleString(language))} icon={<ChartNoAxesColumn size={19} />}
        count={counts?.views ? compactCount(counts.views, language) : null} />
      <span className={styles.actsEnd}>{save}{shareMark}</span>
    </div>
  );
  const authorCard = (
    <AuthorCard owner={owner} shownName={shownName} avatar={avatar} bio={profile?.bio || (official ? t('communityHome.officialBio') : '')}
      posts={Math.max(1, theirCount)} followers={profile?.followers} say={toast.show} />
  );
  /* the author's other posts, newest first (else more posts, hot first): each its title and counts, its picture small */
  const listed5 = theirs.length ? theirs : more;
  const morePosts = (mine: boolean) => ((mine ? theirs : listed5).length ? (
    <section className={styles.sideCard} data-article-more-posts="">
      <h2>{theirs.length ? t('articles.moreBy').replace('{name}', shownName) : t('articles.morePosts')}</h2>
      <ul className={styles.morePosts}>
        {(mine ? theirs : listed5).map((a) => (
          <li key={articleSub(a)}>
            <button type="button" onClick={() => showPluginsLine('tutorials', articleSub(a))} data-article-more-post={articleSub(a)}>
              <span className={styles.morePostWords}>
                <b>{articleTitle(a, language)}</b>
                <span className={styles.moreCounts}>
                  <Heart size={12} aria-hidden />{(social.counts[articleEntry(a)]?.likes ?? 0).toLocaleString(language)}
                  <ReplyIcon size={12} aria-hidden />{(social.counts[articleEntry(a)]?.comments ?? 0).toLocaleString(language)}
                </span>
              </span>
              {hasPicture(a) ? <span className={styles.morePicture}><CardPicture src={tutorialsApi.cover(a)} look={a.look} /></span> : null}
            </button>
          </li>
        ))}
      </ul>
    </section>
  ) : null);

  return (
    <div ref={pageEl} className={styles.page} data-community-scroll="" data-community-article={`${owner}/${name}`} data-layout={long ? 'long' : 'short'}>
      {long ? (
        /* a long one, read as X's article (River, 2026-12-05, with X's article page: "版式样式完全和X article对标一致"):
           one column with a line each side, its top bar held over it (back, 文章, read it alone); who wrote it, its
           cover, its title, reply, like, views, save and share, its words; at its end when and how many saw it, the same
           bar again, then what people said, written and read there. Beside it, held in view as it is read, who wrote it,
           then its sections (or their other posts) */
        <div className={`${styles.frame} ${styles.xFrame}`} data-focus={focus || undefined}>
          <main className={styles.xColumn}>
            <div className={styles.xTop}>
              {back}<span>{t('articles.longPost')}</span>
              <button type="button" className={styles.xTopTool} aria-pressed={focus} onClick={() => setFocus(!focus)} data-article-focus=""
                title={t(focus ? 'articles.focusLeave' : 'articles.focusRead')} aria-label={t(focus ? 'articles.focusLeave' : 'articles.focusRead')}>
                {focus ? <Minimize2 size={18} aria-hidden /> : <Maximize2 size={18} aria-hidden />}
              </button>
            </div>
            <article className={`${styles.xPost} ${styles.xArticle}`}>
              <div className={styles.xAuthor}>
                <button type="button" className={styles.who} onClick={toAuthor} data-article-author={owner}>
                  {avatar(40)}
                  <span className={styles.whoWords}>
                    <span className={styles.whoName}>{shownName}</span>
                    <span className={styles.authorMeta}>
                      <span className={styles.whoMeta}>@{owner}</span>
                      {when && day ? <><span aria-hidden>·</span><time dateTime={when} title={new Date(when).toLocaleString(language)}>{day}</time></> : null}
                    </span>
                  </span>
                </button>
                <span className={styles.bylineFollow}><FollowButton name={owner} say={toast.show} solid /></span>
                {/* put in the reader's language by their own agent, where X has its own AI's mark */}
                {foreign ? (
                  <button type="button" className={styles.topMore} aria-pressed={translatedOn} data-article-translate=""
                    onClick={() => (translatedOn ? page.set(false) : translate())}
                    title={translatedOn ? t('articles.showOriginal') : t('articles.translateTo').replace('{lang}', targetName)}
                    aria-label={translatedOn ? t('articles.showOriginal') : t('articles.translateTo').replace('{lang}', targetName)}>
                    {translating ? <Loader2 size={18} className={styles.spin} aria-hidden /> : <Languages size={18} aria-hidden />}
                  </button>
                ) : null}
                {moreButton}
              </div>
              {/* its cover (or film) at the top, under who wrote it and over its title, as X's articles */}
              {figure}
              <h1 className={styles.title}>{shownTitle}</h1>
              {picked || translatedOn ? <p className={styles.kicker}>{picked ? <PickMark /> : null}{translatedOn ? translateControls : null}</p> : null}
              {translateErrorLine}
              {lede ? <p className={styles.lede}>{showTranslated ? translated?.about : lede}</p> : null}
              {articleActs('top')}
              {words}
              {tagsLine}
              {license ? <p className={styles.license}>{t('articles.license').replace('{license}', license === 'CC-BY-4.0' ? 'CC BY 4.0' : license === 'CC0-1.0' ? 'CC0' : license)}</p> : null}
              {/* when, and how many saw it, at its end, as X says it */}
              <p className={`${styles.xWhen} ${styles.articleWhen}`} data-article-when="">
                {when ? <time dateTime={when}>{new Date(when).toLocaleTimeString(language, { hour: 'numeric', minute: '2-digit' })} · {day}</time> : null}
                {counts?.views ? <span className={styles.xViews} data-post-views="">{when ? '· ' : ''}{t('articles.viewCount').replace('{n}', compactCount(counts.views, language))}</span> : null}
                {writtenIn ? <span>· {t('articles.writtenIn').replace('{lang}', writtenIn)}</span> : null}
              </p>
              {articleActs('end')}
            </article>
            <div className={styles.xComments} data-article-comments="">{comments}</div>
          </main>

          <aside className={styles.rail} aria-label={shownName}>
            {authorCard}
            {sections.length >= 2 ? <Contents contents={sections} /> : morePosts(true)}
          </aside>
        </div>
      ) : (
        /* a short one, as X's post: one column with a line each side, who, its words and picture, when and where, reply,
           like, save and share, then the replies under it; beside it its author and their other posts */
        <div className={`${styles.frame} ${styles.xFrame}`}>
          <main className={styles.xColumn}>
            <div className={styles.xTop}>{back}<span>{t('articles.post')}</span></div>
            <article className={styles.xPost}>
              <div className={styles.xAuthor}>
                <button type="button" className={styles.who} onClick={toAuthor} data-article-author={owner}>
                  {avatar(44)}
                  <span className={styles.whoWords}><span className={styles.whoName}>{shownName}</span><span className={styles.whoMeta}>@{owner}</span></span>
                </button>
                <span className={styles.bylineFollow}><FollowButton name={owner} say={toast.show} solid /></span>
                {moreButton}
              </div>
              <h1 className={styles.xTitle}>{shownTitle}</h1>
              <div className={styles.xWords}>{words}</div>
              {figure}
              {tagsLine}
              <p className={styles.xWhen}>
                {when ? <time dateTime={when}>{new Date(when).toLocaleString(language, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</time> : null}
                {/* how many times it was seen, after when, as X says it under a post */}
                {counts?.views ? <span className={styles.xViews} data-post-views="">{t('articles.viewCount').replace('{n}', counts.views.toLocaleString(language))}</span> : null}
                {picked ? <PickMark /> : null}
                {writtenIn ? <span>{t('articles.writtenIn').replace('{lang}', writtenIn)}</span> : null}
                {translateControls}
              </p>
              {translateErrorLine}
              {acts('post')}
            </article>
            <div className={styles.xComments}>{comments}</div>
          </main>

          <aside className={styles.side}>
            {authorCard}
            {morePosts(false)}
          </aside>
        </div>
      )}

      {menu ? (
        <ContextMenu x={menu.x} y={menu.y} align="end" flipTo={menu.top} onClose={() => setMenu(null)} items={[
          { id: 'copy', label: t('articles.copyLink'), icon: <Link2 size={16} aria-hidden />, onSelect: share },
          own ? { id: 'manage', label: t('ownWork.manage'), icon: <LayoutGrid size={16} aria-hidden />, onSelect: () => showPluginsLine('publish', entry) }
            : { id: 'report', label: t('communityHome.reportMaker'), icon: <Flag size={16} aria-hidden />, onSelect: () => setReporting(true) },
        ]} />
      ) : null}
      {reporting ? <ReportDialog entry={entry} onClose={() => setReporting(false)} /> : null}
      {getting && film?.url ? <GitHubDialog url={film.url} start title={film.title} onDone={(made) => { setGetting(false); closePlugins(); openProject(made); }}
        onMinimize={(job) => { keepRemix({ id: job.id, title: film.title, url: job.url }); setGetting(false); }} onClose={() => setGetting(false)} /> : null}
      <Toast toast={toast.current} />
    </div>
  );
}
