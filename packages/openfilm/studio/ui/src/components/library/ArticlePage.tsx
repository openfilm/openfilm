/**
 * A post as it is read, OpenFilm's own and everyone's on one page, set as a Reddit post is: back to the Posts, then who,
 * when and its board, its title and its line, what it shows first under them (the film it goes with, else its cover,
 * none for a post of words only), its words, its tags, what people do with it as pills (like, comments, save, share,
 * ⋯; Manage on one's own), and what people said. Beside it, as Reddit's community box: its board with Create post in
 * it, its author, and its sections on wide windows.
 *
 * Read from the Community in the app's language when its author wrote that one too. Its Markdown is the shared
 * Article's (nothing in it runs), with blocks of an article's own: a ```prompt fence is 对 AI 说 (copied, or put in the
 * chat's message being written), a quote opening `[!TIP]`, `[!WARNING]` or `[!NOTE]` a note of that kind. When every
 * second-level heading starts with its number ("1. 添加 Skill"), it is in steps: each step's heading has 第 n 步 over it.
 * A link to another article opens it here.
 */
import * as React from 'react';
import { ArrowLeft, Bookmark, Check, Copy, Ellipsis, Film, Flag, FolderOpen, Heart, Info, Languages, LayoutGrid, Lightbulb, Link2, Loader2, MessageCircle, MessageSquareText, TriangleAlert } from 'lucide-react';
import { openSettings } from '@/studio';
import type { Token } from 'marked';
import { useLanguage, useT } from '@/i18n';
import { languageName, sameLanguage, useTranslateTo } from '@/lib/translate-to';
import { studioHost } from '@/lib/host';
import { byOpenFilm, makerName } from '@/lib/library';
import { shareApi } from '@/lib/community-share';
import { setLiked, setSaved, useSocial } from '@/lib/community-social';
import { useCurrentAccount, useMyName, usePublicMaker } from '@/lib/community-profiles';
import { askedToSignIn, requireAccount } from '@/lib/sign-in-gate';
import { closePlugins, openExample, showPluginsLine } from '@/lib/plugins-window';
import { openProject } from '@/lib/navigate';
import { sourcesApi, type Example } from '@/lib/project-sources';
import { articleAbout, articleEntry, articleFromLink, articleMinutes, articleSub, articleTitle, hasPicture, postForm, postsInOrder, translateLines, translatablePieces, TranslateError, tutorialsApi, useArticles, type ArticleType, type CommunityTutorialRead } from '@/lib/community-tutorials';
import { workUrl } from '@/lib/work-links';
import { ArticleBody, parseDoc, readingMinutes } from './Article';
import { ago, OwnWorkActions, useSocialSaid } from './CommunitySocial';
import { PostComments } from './PostComments';
import { BoardFlair, PostsAboutCard } from './ArticlesPage';
import { MakerMark } from './CommunityHome';
import { MakerPicture } from './WorkPage';
import { ReportDialog } from './ReportDialog';
import { CardPicture } from './CardPicture';
import { ShareButton } from '../ShareButton';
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

/** The article's sections in the right margin, the one being read marked, each taking the reader to it. */
function Contents({ contents }: { contents: ReturnType<typeof readArticle>['contents'] }) {
  const t = useT();
  const [on, setOn] = React.useState<string | null>(contents[0]?.id ?? null);
  const nav = React.useRef<HTMLElement>(null);
  React.useEffect(() => {
    const root = nav.current?.closest('[data-community-scroll]');
    if (!(root instanceof HTMLElement)) return undefined;
    const els = contents.map((h) => headingOf(h.id)).filter((e): e is HTMLElement => Boolean(e));
    const update = () => {
      const top = root.getBoundingClientRect().top + 120;
      setOn((els.filter((el) => el.getBoundingClientRect().top <= top).at(-1) ?? els[0])?.id ?? null);
    };
    update();
    root.addEventListener('scroll', update, { passive: true });
    return () => root.removeEventListener('scroll', update);
  }, [contents]);
  if (contents.length < 2) return null;
  return (
    <nav ref={nav} className={styles.contents} aria-label={t('articles.onThisPage')} data-article-contents="">
      <p>{t('articles.onThisPage')}</p>
      <ol>
        {contents.map((h) => (
          <li key={h.id} className={h.id === on ? styles.on : undefined}>
            <button type="button" onClick={() => headingOf(h.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
              <i>{h.step ?? ''}</i><span>{h.text}</span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}

/**
 * Follow the author, from their article: whether the person does, read as it opens (and again under another account);
 * nothing on one's own. No one signed in: the sign-in window asks, and they follow once they are.
 */
function FollowButton({ name, say, solid = false }: { name: string; say: (text: string) => void; solid?: boolean }) {
  const t = useT();
  const me = useMyName();
  const account = useCurrentAccount();
  const shown = usePublicMaker(name)?.displayName || makerName(name);
  const [following, setFollowing] = React.useState<boolean | null>(null);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    let live = true;
    void shareApi.follow(name).then((r) => { if (live) setFollowing(Boolean(r.following)); }, () => {});
    return () => { live = false; };
  }, [name, account]);
  if (me && me.toLowerCase() === name.toLowerCase()) return null;
  const change = (on: boolean) => {
    setBusy(true);
    void shareApi.follow(name, on).then((r) => setFollowing(r.following ?? on), (e: unknown) => {
      if (!askedToSignIn(e, 'follow', () => change(on), { name: shown })) say(e instanceof Error ? e.message : String(e));
    }).finally(() => setBusy(false));
  };
  const toggle = () => { if (requireAccount('follow', () => change(true), { name: shown })) change(!following); };
  return (
    <button type="button" className={following ? styles.following : solid ? styles.followSolid : styles.follow} disabled={busy} onClick={toggle} data-article-follow={following ? 'on' : 'off'}>
      {following ? t('communityHome.following') : t('communityHome.follow')}
    </button>
  );
}

const lengthOf = (seconds: number | null | undefined) => (seconds ? `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}` : null);

/* ------------------------------------------------------------------------------------------- the page */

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
  React.useEffect(() => {
    let live = true;
    setRead(null);
    void tutorialsApi.read(owner, name, language).then((r) => { if (live) setRead(r); }, () => { if (live) setRead('failed'); });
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
      const video = e.video ?? await sourcesApi.exampleVideo(e.id).catch(() => null);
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
  const minutes = got ? readingMinutes(got.body) : listed ? articleMinutes(listed.length, listed.language) : null;
  const when = got?.at ?? listed?.at ?? null;
  const writtenIn = got && got.language !== language ? new Intl.DisplayNames([language], { type: 'language' }).of(got.language) ?? got.language : null;
  /* put in the person's own language on asking (Settings › Services › Translate to: the system's unless they chose one),
     by their own agent (Settings › Services › Translate): its title, its line, its words piece by piece (code and
     pictures as they are), each from its author's own words; shown until they ask for the original again */
  const { target } = useTranslateTo();
  const foreign = Boolean(got && !sameLanguage(got.language, target));
  const [translated, setTranslated] = React.useState<{ title: string; about: string; body: string } | null>(null);
  const [showOriginal, setShowOriginal] = React.useState(false);
  const [translating, setTranslating] = React.useState<{ done: number; all: number } | null>(null);
  const [translateError, setTranslateError] = React.useState<{ text: string; settings: boolean } | null>(null);
  React.useEffect(() => { setTranslated(null); setShowOriginal(false); setTranslateError(null); }, [owner, name, language, target]);
  const translate = () => {
    if (!got) return;
    if (translated) { setShowOriginal(false); return; }
    const pieces = translatablePieces(got.body);
    /* its title and line as its author wrote them, not the Community's translation of them */
    const head = [got.title || title, got.about || about];
    const asked = [...head, ...pieces.filter((p) => p.translate).map((p) => p.text)];
    setTranslating({ done: 0, all: asked.length });
    setTranslateError(null);
    void translateLines(asked, target, (done, all) => setTranslating({ done, all })).then((lines) => {
      let i = 2;
      const body = pieces.map((p) => (p.translate ? lines[i++] ?? p.text : p.text)).join('\n');
      setTranslated({ title: lines[0] ?? title, about: lines[1] ?? about, body });
      setShowOriginal(false);
    }, (e: unknown) => setTranslateError({ text: e instanceof TranslateError && e.code === 'no-translator' ? t('articles.translateNoAgent') : t('articles.translateFailed'), settings: e instanceof TranslateError && e.code === 'no-translator' })).finally(() => setTranslating(null));
  };
  const showTranslated = Boolean(translated && !showOriginal);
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
  /* what sort of post it is (lib/community-tutorials postForm): a text post is its words alone */
  const form = listed ? postForm(listed) : (got?.body.length ?? 0) >= 600 ? 'article' : 'text';
  /* its picture under its title, as a Reddit post's: a film's, a picture's or an article's own (lib/community-tutorials
     postForm); never for a text post, nor one of OpenFilm's drawn covers */
  const withCover = listed ? hasPicture(listed) && postForm(listed) !== 'text' : Boolean(got?.cover) && (got?.body.length ?? 0) >= 600;

  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  const [reporting, setReporting] = React.useState(false);
  const [getting, setGetting] = React.useState(false);
  const liked = social.liked.has(entry);
  const saved = social.saved.includes(entry);
  const counts = social.counts[entry];
  const act = (run: () => Promise<void>) => { void run().catch((e: unknown) => toast.showError(said(e))); };
  const share = () => { void navigator.clipboard?.writeText(link).then(() => toast.show(t('articles.linkCopied')), () => {}); };
  const toComments = () => document.getElementById(`comments-${entry}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const toAuthor = () => showPluginsLine(`author:${owner}`);
  const openFilmProject = film ? () => { if (film.url) setGetting(true); else openExample(film.id); } : null;
  const avatar = (size: number) => <MakerPicture name={owner} size={size} avatar={profile?.avatar ?? null} fallback={<MakerMark name={owner} size={size} />} />;
  const picture = React.useCallback((path: string) => pictures.get(path.toLowerCase()) ?? null, [pictures]);
  const documentLink = React.useCallback((href: string) => {
    const other = articleFromLink(href);
    return other ? { href, onOpen: () => showPluginsLine('tutorials', articleSub(other)) } : undefined;
  }, []);
  const stepWord = t('articles.step').split('{n}');

  if (read === 'failed' && !listed) {
    return (
      <div className={styles.page} data-community-scroll="">
        <div className={styles.missing}><p role="alert">{t('tutorial.readFailed')}</p><button type="button" onClick={() => showPluginsLine('tutorials')}>{t('articles.all')}</button></div>
      </div>
    );
  }

  return (
    <div className={styles.page} data-community-scroll="" data-community-article={`${owner}/${name}`}>
      <div className={styles.frame}>
        <main className={styles.main}>
          <header className={styles.head}>
            {/* who and when, as a Reddit post's credit row: back to the Posts first, ⋯ at the right */}
            <div className={styles.byline}>
              <button type="button" className={styles.back} onClick={() => showPluginsLine('tutorials')} aria-label={t('articles.back')} title={t('articles.back')} data-article-back=""><ArrowLeft size={18} aria-hidden /></button>
              <button type="button" className={styles.who} onClick={toAuthor} data-article-author={owner}>
                {avatar(32)}
                <span className={styles.whoWords}>
                  <span className={styles.whoLine}>
                    <span className={styles.whoName}>{shownName}</span>
                    {when ? <><span aria-hidden className={styles.dot}>•</span><time dateTime={when} title={new Date(when).toLocaleString(language)}>{ago(when, language)}</time></> : null}
                  </span>
                  <span className={styles.whoMeta}>
                    @{owner}
                    {minutes && minutes > 1 ? <> · {t('articles.minutes').replace('{n}', String(minutes))}</> : null}
                    {writtenIn ? <> · {t('articles.writtenIn').replace('{lang}', writtenIn)}</> : null}
                  </span>
                </span>
              </button>
              <button type="button" className={styles.topMore} aria-label={t('communityHome.more')} aria-haspopup="menu" aria-expanded={Boolean(menu)} data-article-more=""
                onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu(menu ? null : { x: r.right - 200, y: r.bottom + 6 }); }}>
                <Ellipsis size={18} aria-hidden />
              </button>
            </div>
            <h1 className={styles.title}>{(showTranslated ? translated?.title : title) || ' '}</h1>
            <p className={styles.kicker}>
              <BoardFlair type={type} />
              {/* in another language than the person's own: translate it, by their own agent; translated, back to the original */}
              {foreign || translated ? (
                translating ? <span className={styles.translate} data-article-translating=""><Loader2 size={13} className={styles.spin} aria-hidden />{t('articles.translating').replace('{n}', String(Math.round((translating.done / Math.max(1, translating.all)) * 100)))}</span>
                  : showTranslated ? <span className={styles.translated}><Languages size={13} aria-hidden />{t('articles.translatedBy')}<button type="button" onClick={() => setShowOriginal(true)} data-article-original="">{t('articles.showOriginal')}</button></span>
                    : <button type="button" className={styles.translate} onClick={translate} data-article-translate=""><Languages size={13} aria-hidden />{t('articles.translateTo').replace('{lang}', targetName)}</button>
              ) : null}
            </p>
            {translateError ? (
              <p className={styles.translateError} role="status">{translateError.text}{translateError.settings ? <> <button type="button" onClick={() => openSettings('models')}>{t('articles.translateSettings')}</button></> : null}</p>
            ) : null}
            {lede && form === 'article' ? <p className={styles.lede}>{showTranslated ? translated?.about : lede}</p> : null}
          </header>

          {/* what it shows first, under its title as a Reddit post's picture is: the film it goes with, else its cover */}
          {film ? (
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
          ) : withCover ? (
            <figure className={styles.cover} data-article-cover="">
              <div className={styles.coverFrame}><CardPicture src={tutorialsApi.cover({ owner, name, version: listed?.version })} look={listed?.look} lazy={false} /></div>
            </figure>
          ) : null}

          <article className={styles.article} lang={got?.language} data-article-steps={doc?.steps || undefined}
            style={{ '--step-before': JSON.stringify(stepWord[0] ?? ''), '--step-after': JSON.stringify(stepWord[1] ?? '') } as React.CSSProperties}>
            {read === 'failed' ? <p role="alert" className={styles.status}>{t('tutorial.readFailed')}</p>
              : showTranslated && translatedDoc ? <Body parts={translatedDoc.parts} steps={translatedDoc.contents} picture={picture} documentLink={documentLink} />
              : blocks ? (blocks.length ? <div className={styles.blocks}><React.Suspense fallback={<BodySkeleton />}><ArticleBlockEditor initial={blocks} editable={false} resolveFileUrl={shownMedia} /></React.Suspense></div> : null)
              : doc ? (doc.parts.length ? <Body parts={doc.parts} steps={doc.contents} picture={picture} documentLink={documentLink} /> : null)
                : <BodySkeleton />}
          </article>

          {tags.length ? <div className={styles.tags}>{tags.map((tag) => <span key={tag}>{tag}</span>)}</div> : null}
          {/* what people do with it, as Reddit's pills under a post */}
          <div className={styles.acts}>
            {own ? <OwnWorkActions entry={entry} /> : (
              <>
                <button type="button" className={`${styles.act} ${liked ? styles.liked : ''}`} aria-pressed={liked} onClick={() => act(() => setLiked(entry, !liked))}
                  title={t(liked ? 'social.liked' : 'social.like')} aria-label={t(liked ? 'social.liked' : 'social.like')} data-article-like={liked ? 'on' : 'off'}>
                  <Heart size={16} strokeWidth={2} fill={liked ? 'currentColor' : 'none'} aria-hidden />{(counts?.likes ?? 0).toLocaleString(language)}
                </button>
                <button type="button" className={styles.act} onClick={toComments} title={t('social.comments')} aria-label={t('social.comments')}>
                  <MessageCircle size={16} aria-hidden />{(counts?.comments ?? 0).toLocaleString(language)}
                </button>
                <button type="button" className={`${styles.act} ${saved ? styles.saved : ''}`} aria-pressed={saved} onClick={() => act(() => setSaved(entry, !saved))}
                  title={t(saved ? 'social.saved' : 'social.save')} aria-label={t(saved ? 'social.saved' : 'social.save')} data-article-save={saved ? 'on' : 'off'}>
                  <Bookmark size={16} strokeWidth={2} fill={saved ? 'currentColor' : 'none'} aria-hidden />{t(saved ? 'social.saved' : 'social.save')}
                </button>
              </>
            )}
            <ShareButton url={link} title={title} data="article" />
          </div>
          {license && form === 'article' ? <p className={styles.license}>{t('articles.license').replace('{license}', license === 'CC-BY-4.0' ? 'CC BY 4.0' : license === 'CC0-1.0' ? 'CC0' : license)}</p> : null}
          <div className={styles.comments}><PostComments key={entry} entry={entry} op={owner} /></div>
        </main>

        {/* beside it, as a Reddit post's page keeps its community's: what the Posts are (Create post in its board), its author, more posts, its sections */}
        <aside className={styles.side}>
          <PostsAboutCard write={type} />
          <section className={styles.sideCard} data-article-about-author="">
            <h2>{t('articles.authorTitle')}</h2>
            <div className={styles.author}>
              <button type="button" className={styles.authorPicture} onClick={toAuthor} aria-label={shownName}>{avatar(44)}</button>
              <div className={styles.authorWords}>
                <button type="button" onClick={toAuthor} className={styles.authorName}>{shownName}</button>
                <small>
                  {t(theirCount > 1 ? 'articles.authorCount' : 'articles.authorCountOne').replace('{n}', String(Math.max(1, theirCount)))}
                  {profile?.followers != null ? ` · ${t(profile.followers === 1 ? 'communityHome.followersOne' : 'communityHome.followersMany').replace('{n}', profile.followers.toLocaleString(language))}` : ''}
                </small>
              </div>
            </div>
            <p>{profile?.bio || (official ? t('communityHome.officialBio') : `@${owner}`)}</p>
            <FollowButton name={owner} say={toast.show} solid />
          </section>
          {more.length ? (
            <section className={styles.sideCard} data-article-more-posts="">
              <h2>{t('articles.morePosts')}</h2>
              <ul className={styles.morePosts}>
                {more.map((a) => (
                  <li key={articleSub(a)}>
                    <button type="button" onClick={() => showPluginsLine('tutorials', articleSub(a))} data-article-more-post={articleSub(a)}>
                      <span className={styles.morePostWords}>
                        <b>{articleTitle(a, language)}</b>
                        <span><BoardFlair type={a.type} /><span className={styles.moreCounts}>
                          <Heart size={12} aria-hidden />{(social.counts[articleEntry(a)]?.likes ?? 0).toLocaleString(language)}
                          <MessageCircle size={12} aria-hidden />{(social.counts[articleEntry(a)]?.comments ?? 0).toLocaleString(language)}
                        </span></span>
                      </span>
                      {hasPicture(a) && postForm(a) !== 'text' ? <span className={styles.morePicture}><CardPicture src={tutorialsApi.cover(a)} look={a.look} /></span> : null}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {/* its sections last, held in view as the page scrolls */}
          {doc ? <Contents contents={doc.contents} /> : blockContents ? <Contents contents={blockContents} /> : null}
        </aside>
      </div>

      {menu ? (
        <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={[
          { id: 'copy', label: t('articles.copyLink'), icon: <Link2 size={16} aria-hidden />, onSelect: share },
          own ? { id: 'manage', label: t('ownWork.manage'), icon: <LayoutGrid size={16} aria-hidden />, onSelect: () => showPluginsLine('publish', entry) }
            : { id: 'report', label: t('communityHome.reportMaker'), icon: <Flag size={16} aria-hidden />, onSelect: () => setReporting(true) },
        ]} />
      ) : null}
      {reporting ? <ReportDialog entry={entry} onClose={() => setReporting(false)} /> : null}
      {getting && film?.url ? <GitHubDialog url={film.url} start title={film.title} onDone={(made) => { setGetting(false); closePlugins(); openProject(made); }} onClose={() => setGetting(false)} /> : null}
      <Toast toast={toast.current} />
    </div>
  );
}
