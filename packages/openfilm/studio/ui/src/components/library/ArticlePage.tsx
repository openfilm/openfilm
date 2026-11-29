/**
 * An article as it is read, OpenFilm's own and everyone's on one page, set as the best blogs set theirs (Linear's and
 * Vercel's, measured, a little wider: one column 740 wide, pictures wider than the words, nothing over the words but them). Its
 * head: its sort and how long it takes, its title and what it is about, whose it is with what people do with it at the
 * row's right (like, comments, save, share, ⋯; Manage on one's own). Its cover, or the film it goes with, wider than
 * the words, the way to its example project under it. Then the words, with the contents in the right margin on wide
 * windows. At its end: the like again, its tags, its author, the same author's next article, what people said.
 *
 * Read from the Community in the app's language when its author wrote that one too. Its Markdown is the shared
 * Article's (nothing in it runs), with blocks of an article's own: a ```prompt fence is 对 AI 说 (copied, or put in the
 * chat's message being written), a quote opening `[!TIP]`, `[!WARNING]` or `[!NOTE]` a note of that kind. When every
 * second-level heading starts with its number ("1. 添加 Skill"), it is in steps: each step's heading has 第 n 步 over it.
 * A link to another article opens it here.
 */
import * as React from 'react';
import { ArrowRight, Bookmark, Check, Copy, Ellipsis, Film, Flag, FolderOpen, Heart, Info, Lightbulb, Link2, MessageCircle, MessageSquareText, Share, TriangleAlert } from 'lucide-react';
import type { Token } from 'marked';
import { useLanguage, useT } from '@/i18n';
import { studioHost } from '@/lib/host';
import { byOpenFilm, makerName } from '@/lib/library';
import { shareApi } from '@/lib/community-share';
import { setLiked, setSaved, useSocial } from '@/lib/community-social';
import { useCurrentAccount, useMyName, usePublicMaker } from '@/lib/community-profiles';
import { askedToSignIn, requireAccount } from '@/lib/sign-in-gate';
import { closePlugins, openExample, showPluginsLine } from '@/lib/plugins-window';
import { openProject } from '@/lib/navigate';
import { sourcesApi, type Example } from '@/lib/project-sources';
import { articleAbout, articleEntry, articleFromLink, articleMinutes, articleSub, articleTitle, tutorialsApi, useArticles, type ArticleType, type CommunityTutorial, type CommunityTutorialRead } from '@/lib/community-tutorials';
import { workUrl } from '@/lib/work-links';
import { ArticleBody, parseDoc, readingMinutes } from './Article';
import { CommentsSection, OwnWorkActions, useSocialSaid } from './CommunitySocial';
import { MakerMark } from './CommunityHome';
import { MakerPicture } from './WorkPage';
import { ReportDialog } from './ReportDialog';
import { CardPicture } from './CardPicture';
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
  const typeName = useTypeName();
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
  const minutes = got ? readingMinutes(got.body) : listed ? articleMinutes(listed.length, listed.language) : null;
  const when = got?.at ?? listed?.at ?? null;
  const writtenIn = got && got.language !== language ? new Intl.DisplayNames([language], { type: 'language' }).of(got.language) ?? got.language : null;
  const tags = got?.tags ?? listed?.tags ?? [];
  const license = got?.license ?? listed?.license ?? null;

  /* the same author's next article, in the order they came */
  const theirs = (articles ?? []).filter((a) => a.owner.toLowerCase() === owner.toLowerCase()).sort((a, b) => (a.at ?? '').localeCompare(b.at ?? ''));
  const next: CommunityTutorial | null = theirs[theirs.findIndex((a) => a.name === name) + 1] ?? null;
  const theirCount = theirs.length;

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
      {/* its cover: the top of the page behind its head, as a Notion page's cover is, not the start of its words */}
      <div className={styles.backdrop} aria-hidden data-article-backdrop=""><CardPicture src={tutorialsApi.cover({ owner, name, version: listed?.version })} look={listed?.look} lazy={false} /></div>
      <div className={styles.column}>
        <header className={styles.head}>
          <p className={styles.kicker}>
            <span className={styles.type}>{typeName(type)}</span>
            {minutes ? <><span aria-hidden>·</span><span>{t('articles.minutes').replace('{n}', String(minutes))}</span></> : null}
          </p>
          <h1 className={styles.title}>{title || ' '}</h1>
          {about ? <p className={styles.lede}>{about}</p> : null}
          <div className={styles.byline}>
            <button type="button" className={styles.who} onClick={toAuthor} data-article-author={owner}>
              {avatar(40)}
              <span className={styles.whoWords}>
                <span className={styles.whoName}>{shownName}</span>
                <span className={styles.whoMeta}>
                  {when ? new Date(when).toLocaleDateString(language, { year: 'numeric', month: 'long', day: 'numeric' }) : `@${owner}`}
                  {writtenIn ? <> · {t('articles.writtenIn').replace('{lang}', writtenIn)}</> : null}
                </span>
              </span>
            </button>
            <FollowButton name={owner} say={toast.show} />
            <div className={styles.acts}>
              {own ? <OwnWorkActions entry={entry} /> : (
                <>
                  <button type="button" className={`${styles.act} ${liked ? styles.liked : ''}`} aria-pressed={liked} onClick={() => act(() => setLiked(entry, !liked))}
                    title={t(liked ? 'social.liked' : 'social.like')} aria-label={t(liked ? 'social.liked' : 'social.like')} data-article-like={liked ? 'on' : 'off'}>
                    <Heart size={17} strokeWidth={2} fill={liked ? 'currentColor' : 'none'} aria-hidden />{counts?.likes ? counts.likes.toLocaleString(language) : null}
                  </button>
                  <button type="button" className={styles.act} onClick={toComments} title={t('social.comments')} aria-label={t('social.comments')}>
                    <MessageCircle size={17} aria-hidden />{counts?.comments ? counts.comments.toLocaleString(language) : null}
                  </button>
                  <button type="button" className={`${styles.act} ${saved ? styles.saved : ''}`} aria-pressed={saved} onClick={() => act(() => setSaved(entry, !saved))}
                    title={t(saved ? 'social.saved' : 'social.save')} aria-label={t(saved ? 'social.saved' : 'social.save')} data-article-save={saved ? 'on' : 'off'}>
                    <Bookmark size={17} strokeWidth={2} fill={saved ? 'currentColor' : 'none'} aria-hidden />
                  </button>
                </>
              )}
              <button type="button" className={styles.act} onClick={share} title={t('articles.share')} aria-label={t('articles.share')} data-article-share=""><Share size={17} aria-hidden /></button>
              {!own ? (
                <button type="button" className={styles.act} aria-label={t('communityHome.more')} aria-haspopup="menu" aria-expanded={Boolean(menu)} data-article-more=""
                  onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu(menu ? null : { x: r.right - 200, y: r.bottom + 6 }); }}>
                  <Ellipsis size={17} aria-hidden />
                </button>
              ) : null}
            </div>
          </div>
        </header>

        {/* the film it goes with, when it has one: what it is about, before its words */}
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
        ) : null}

        <div className={styles.reading} data-article-steps={doc?.steps || undefined}
          style={{ '--step-before': JSON.stringify(stepWord[0] ?? ''), '--step-after': JSON.stringify(stepWord[1] ?? '') } as React.CSSProperties}>
          <article className={styles.article} lang={got?.language}>
            {read === 'failed' ? <p role="alert" className={styles.status}>{t('tutorial.readFailed')}</p>
              : blocks ? <div className={styles.blocks}><React.Suspense fallback={<BodySkeleton />}><ArticleBlockEditor initial={blocks} editable={false} resolveFileUrl={shownMedia} /></React.Suspense></div>
              : doc ? <Body parts={doc.parts} steps={doc.contents} picture={picture} documentLink={documentLink} />
                : <BodySkeleton />}
          </article>
          <div className={styles.margin}>{doc ? <Contents contents={doc.contents} /> : blockContents ? <Contents contents={blockContents} /> : null}</div>
        </div>

        <footer className={styles.foot}>
          {!own ? (
            <div className={styles.thanks}>
              <button type="button" className={`${styles.bigLike} ${liked ? styles.liked : ''}`} aria-pressed={liked} onClick={() => act(() => setLiked(entry, !liked))}
                aria-label={t(liked ? 'social.liked' : 'social.like')} data-article-like-end={liked ? 'on' : 'off'}>
                <Heart size={24} strokeWidth={2} fill={liked ? 'currentColor' : 'none'} aria-hidden />
              </button>
              <span>{counts?.likes ? t('articles.useful').replace('{n}', counts.likes.toLocaleString(language)) : t('articles.usefulFirst')}</span>
            </div>
          ) : null}
          {tags.length ? <div className={styles.tags}>{tags.map((tag) => <span key={tag}>{tag}</span>)}</div> : null}
          <div className={styles.author}>
            <button type="button" className={styles.authorPicture} onClick={toAuthor} aria-label={shownName}>{avatar(56)}</button>
            <div className={styles.authorWords}>
              <button type="button" onClick={toAuthor} className={styles.authorName}>{shownName}</button>
              <p>{profile?.bio || (official ? t('communityHome.officialBio') : `@${owner}`)}</p>
              <small>
                {t('articles.authorCount').replace('{n}', String(Math.max(1, theirCount)))}
                {profile?.followers != null ? ` · ${t('communityHome.followersMany').replace('{n}', profile.followers.toLocaleString(language))}` : ''}
              </small>
            </div>
            <FollowButton name={owner} say={toast.show} solid />
          </div>
          {next ? (
            <button type="button" className={styles.next} onClick={() => showPluginsLine('tutorials', articleSub(next))} data-article-next={articleSub(next)}>
              <span className={styles.nextPicture}><CardPicture src={tutorialsApi.cover(next)} look={next.look} /></span>
              <span className={styles.nextWords}>
                <small>{t('articles.next')}<ArrowRight size={13} aria-hidden /></small>
                <b>{articleTitle(next, language)}</b>
                <span>{typeName(next.type)} · {t('articles.minutes').replace('{n}', String(articleMinutes(next.length, next.language)))}</span>
              </span>
            </button>
          ) : null}
          {license ? <p className={styles.license}>{t('articles.license').replace('{license}', license === 'CC-BY-4.0' ? 'CC BY 4.0' : license === 'CC0-1.0' ? 'CC0' : license)}</p> : null}
          <div className={styles.comments}><CommentsSection entry={entry} /></div>
        </footer>
      </div>

      {menu ? (
        <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={[
          { id: 'copy', label: t('articles.copyLink'), icon: <Link2 size={16} aria-hidden />, onSelect: share },
          { id: 'report', label: t('communityHome.reportMaker'), icon: <Flag size={16} aria-hidden />, onSelect: () => setReporting(true) },
        ]} />
      ) : null}
      {reporting ? <ReportDialog entry={entry} onClose={() => setReporting(false)} /> : null}
      {getting && film?.url ? <GitHubDialog url={film.url} start title={film.title} onDone={(made) => { setGetting(false); closePlugins(); openProject(made); }} onClose={() => setGetting(false)} /> : null}
      <Toast toast={toast.current} />
    </div>
  );
}
