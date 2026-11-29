/**
 * A guide as it is read (指南), OpenFilm's own and those people share, one page for both (Medium's and Hugging Face's
 * article, Apple's tutorials). Its head: what it is in a few chips (its kind, level, minutes, steps), its title and what
 * it is about, whose (with Follow) and when, then a bar of what people do with it (like, comments, save, share, ⋯) and
 * the way to its example project. The film it makes comes first, wider than the words. Then the steps, numbered, with
 * the contents beside them saying how far the reader is, and the example project's card on the other side. At its
 * end: the like again, its tags, its author, the guides before and after it, and what people said.
 *
 * Its Markdown is the shared Article's (nothing in it runs), with two blocks of a guide's own: a ```prompt fence is
 * 对 AI 说 (copied, or put in the chat's message being written), and a quote opening `[!TIP]`, `[!WARNING]` or
 * `[!NOTE]` is a note of that kind. When every second-level heading starts with its number ("1. 添加 Skill"), the
 * guide is in steps: the numbers become the steps' marks.
 */
import * as React from 'react';
import { BadgeCheck, Bookmark, Check, Copy, Ellipsis, Flag, FolderOpen, Heart, Info, Lightbulb, Link2, MessageCircle, MessageSquareText, TriangleAlert } from 'lucide-react';
import type { Token } from 'marked';
import { useLanguage, useT } from '@/i18n';
import { studioHost } from '@/lib/host';
import { byOpenFilm, makerName } from '@/lib/library';
import { shareApi } from '@/lib/community-share';
import { setLiked, setSaved, useSocial } from '@/lib/community-social';
import { useMyName, usePublicMaker } from '@/lib/community-profiles';
import { closePlugins, openExample, showPluginsLine } from '@/lib/plugins-window';
import { openProject } from '@/lib/navigate';
import { ArticleBody, parseDoc, readingMinutes } from './Article';
import { CommentsSection, OwnWorkActions, useSocialSaid } from './CommunitySocial';
import { MakerMark } from './CommunityHome';
import { MakerPicture } from './WorkPage';
import { ReportDialog } from './ReportDialog';
import { ContextMenu } from '../ContextMenu';
import { GitHubDialog } from '../ProjectSources';
import { Toast, useToast } from '../Toast';
import styles from './GuidePage.module.css';

type Blocks = ReturnType<typeof parseDoc>['blocks'];
type Block = Blocks[number];

/** The film a guide makes: shown at its top, its project to be opened beside the steps. */
export interface GuideFilm { id: string; title: string; poster: string | null; video: string | null; url?: string | null; duration?: number | null }
/** A guide before or after this one, as its foot shows it. */
export interface GuideNeighbour { title: string; picture: React.ReactNode; onOpen: () => void }

export interface GuidePageProps {
  /** what tests and the window find it by */
  id: string;
  title: React.ReactNode;
  /** what it is about, in a sentence or two */
  lede?: React.ReactNode;
  /** what it is, in a word (a guide, a film's notes) */
  kind: string;
  /** its level, in a word (入门, 进阶) */
  level?: string | null;
  /** its author, as the Community names them (`openfilm`: OpenFilm) */
  owner: string;
  /** when it was published or last changed */
  date?: string | null;
  /** a word on the language it is read in (shown in English: there is none in this one yet) */
  languageNote?: string | null;
  /** its Markdown (null: being read; 'failed': it could not be) and the language it is in */
  read: { body: string; language?: string } | 'failed' | null;
  picture?: (path: string) => string | null;
  documentLink?: (href: string) => { href: string; onOpen?: () => void } | undefined;
  film?: GuideFilm | null;
  /** its picture at the top when it makes no film (a shared guide's cover) */
  cover?: string | null;
  /** as the Community names it (its likes, saves, comments and reports); none: OpenFilm's own guides, in the app */
  entry?: string | null;
  /** its address, to share */
  link?: string | null;
  tags?: readonly string[];
  license?: string | null;
  prev?: GuideNeighbour | null;
  next?: GuideNeighbour | null;
}

/* ------------------------------------------------------------------------------------------- reading its Markdown */

type Part = { t: 'md'; blocks: Block[] } | { t: 'say'; text: string } | { t: 'aside'; tone: 'tip' | 'warning' | 'note'; blocks: Block[] };
const STEP = /^\s*(\d{1,2})\s*[.、)）:：]\s*/;

/* a heading's words with their leading number taken off (the step's mark says it) */
function unnumbered(tokens: readonly Token[]): Token[] {
  const [first, ...rest] = tokens;
  if (!first || first.type !== 'text') return [...tokens];
  const text = (first as { text: string }).text.replace(STEP, '');
  return [{ ...first, raw: text, text } as Token, ...rest];
}

/**
 * Whether a fence holds words for the agent: one named `prompt`, or one with no language that is a single sentence
 * (it ends as a sentence does and is no command), as the guides write what to tell it ("Make a 20-second launch video…").
 */
function saysToAgent(lang: string, text: string): boolean {
  if (lang) return /^(prompt|say|ai)$/i.test(lang);
  const line = text.trim();
  return !line.includes('\n') && /[.!?。！？]$/.test(line) && !/^(npx|npm|pnpm|yarn|openfilm|git|cd|node|curl|brew|bash|sh|python3?)\b|^[$#<{[]/.test(line);
}

/** A guide's blocks as it is shown: runs of the article's own, and the blocks only a guide has; its steps, if it is in steps. */
function readGuide(body: string) {
  const { blocks, headings } = parseDoc(body);
  const tops = headings.filter((h) => h.level === 2);
  const steps = tops.length >= 2 && tops.every((h) => STEP.test(h.text));
  const parts: Part[] = [];
  const push = (block: Block) => {
    const last = parts.at(-1);
    if (last?.t === 'md') last.blocks.push(block); else parts.push({ t: 'md', blocks: [block] });
  };
  for (const block of blocks) {
    if (block.t === 'h') {
      push(steps && block.level === 2 ? { ...block, text: block.text.replace(STEP, ''), tokens: unnumbered(block.tokens) } : block);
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
  const contents = headings.map((h) => ({ ...h, text: steps && h.level === 2 ? h.text.replace(STEP, '') : h.text }));
  return { parts, contents, steps: steps ? tops.length : 0 };
}

/* ------------------------------------------------------------------------------------------- its own blocks */

/** 对 AI 说: words for the agent, copied, or put in the message being written in the app's chat. */
function SayBlock({ text }: { text: string }) {
  const t = useT();
  const [copied, setCopied] = React.useState(false);
  const ask = studioHost?.ask;
  const copy = () => { void navigator.clipboard?.writeText(text).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1600); }, () => {}); };
  return (
    <div className={styles.say} data-guide-say="">
      <div className={styles.sayHead}><MessageSquareText size={14} aria-hidden />{t('guidePage.say')}</div>
      <p className={styles.sayText}>{text}</p>
      <div className={styles.sayFoot}>
        <button type="button" className={styles.ghostButton} onClick={copy}>{copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}{copied ? t('article.copied') : t('article.copy')}</button>
        {ask ? <button type="button" className={styles.sayGo} onClick={() => { ask({ text, refs: [] }); closePlugins(); }} data-guide-say-ask="">{t('guidePage.putInChat')}</button> : null}
      </div>
    </div>
  );
}

const ASIDE_ICON = { tip: Lightbulb, warning: TriangleAlert, note: Info } as const;

function GuideBody({ parts, picture, documentLink }: { parts: readonly Part[]; picture?: GuidePageProps['picture']; documentLink?: GuidePageProps['documentLink'] }) {
  const t = useT();
  const options = { ...(picture ? { picture } : {}), ...(documentLink ? { documentLink } : {}) };
  return (
    <div className={styles.body}>
      {parts.map((part, i) => {
        if (part.t === 'md') return <ArticleBody key={i} blocks={part.blocks} {...options} />;
        if (part.t === 'say') return <SayBlock key={i} text={part.text} />;
        const Icon = ASIDE_ICON[part.tone];
        return (
          <aside key={i} className={styles.aside} data-tone={part.tone} aria-label={t(`guidePage.${part.tone}`)}>
            <Icon size={16} aria-hidden />
            <ArticleBody blocks={part.blocks} {...options} />
          </aside>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------- beside it */

/** The steps or headings beside the guide: the one being read marked, each taking the reader to it, how far they are. */
function GuideContents({ contents, steps }: { contents: ReturnType<typeof readGuide>['contents']; steps: number }) {
  const t = useT();
  const shown = React.useMemo(() => (steps ? contents.filter((h) => h.level === 2) : contents), [contents, steps]);
  const [on, setOn] = React.useState<string | null>(shown[0]?.id ?? null);
  const [read, setRead] = React.useState(0);
  const nav = React.useRef<HTMLElement>(null);
  React.useEffect(() => {
    const root = nav.current?.closest('[data-community-scroll]');
    if (!(root instanceof HTMLElement)) return undefined;
    const els = shown.map((h) => document.getElementById(h.id)).filter((e): e is HTMLElement => Boolean(e));
    const update = () => {
      const top = root.getBoundingClientRect().top + 96;
      const above = els.filter((el) => el.getBoundingClientRect().top <= top).at(-1);
      setOn(above?.id ?? els[0]?.id ?? null);
      const max = root.scrollHeight - root.clientHeight;
      setRead(max > 0 ? Math.min(1, root.scrollTop / max) : 1);
    };
    update();
    root.addEventListener('scroll', update, { passive: true });
    return () => root.removeEventListener('scroll', update);
  }, [shown]);
  if (!shown.length) return null;
  const at = Math.max(0, shown.findIndex((h) => h.id === on));
  return (
    <nav ref={nav} className={styles.contents} aria-label={t(steps ? 'guidePage.steps' : 'article.contents')} data-guide-contents="">
      <p className={styles.sideHead}>{t(steps ? 'guidePage.steps' : 'article.contents')}</p>
      <ol>
        {shown.map((h, i) => (
          <li key={h.id} className={`${h.level === 3 ? styles.sub : ''} ${h.id === on ? styles.on : steps && i < at ? styles.done : ''}`}>
            <button type="button" onClick={() => document.getElementById(h.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
              {steps ? <i>{i + 1}</i> : null}<span>{h.text}</span>
            </button>
          </li>
        ))}
      </ol>
      <p className={styles.progressWords}>{steps ? t('guidePage.stepOf').replace('{n}', String(at + 1)).replace('{total}', String(steps)) : t('guidePage.readShare').replace('{n}', String(Math.round(read * 100)))}</p>
      <span className={styles.progress}><i style={{ width: `${Math.round((steps ? (at + 1) / steps : read) * 100)}%` }} /></span>
    </nav>
  );
}

/** Follow the author, from their guide: whether the person does, read as it opens; nothing on one's own. */
function FollowPill({ name, say }: { name: string; say: (text: string) => void }) {
  const t = useT();
  const me = useMyName();
  const [following, setFollowing] = React.useState<boolean | null>(null);
  const [signedIn, setSignedIn] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    let live = true;
    void shareApi.follow(name).then((r) => { if (!live) return; setSignedIn(r.signedIn); setFollowing(Boolean(r.following)); }, () => {});
    return () => { live = false; };
  }, [name]);
  if (me && me.toLowerCase() === name.toLowerCase()) return null;
  const toggle = () => {
    if (!signedIn) { say(t('communityHome.followSignIn')); return; }
    setBusy(true);
    void shareApi.follow(name, !following).then((r) => setFollowing(r.following ?? !following), (e: unknown) => say(e instanceof Error ? e.message : String(e))).finally(() => setBusy(false));
  };
  return (
    <button type="button" className={following ? styles.following : styles.follow} disabled={busy} onClick={toggle} data-guide-follow={following ? 'on' : 'off'}>
      {following ? t('communityHome.following') : t('communityHome.follow')}
    </button>
  );
}

/* ------------------------------------------------------------------------------------------- the page */

export function GuidePage(props: GuidePageProps) {
  const { id, title, lede, kind, level, owner, date, languageNote, read, picture, documentLink, film, cover, entry, link, tags, license, prev, next } = props;
  const t = useT();
  const language = useLanguage();
  const toast = useToast();
  const said = useSocialSaid();
  const social = useSocial();
  const me = useMyName();
  const profile = usePublicMaker(owner);
  const official = byOpenFilm(owner);
  const own = Boolean(entry && me && me.toLowerCase() === owner.toLowerCase());
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  const [reporting, setReporting] = React.useState(false);
  const [getting, setGetting] = React.useState(false);
  const doc = React.useMemo(() => (read && read !== 'failed' ? readGuide(read.body) : null), [read]);
  const minutes = read && read !== 'failed' ? readingMinutes(read.body) : null;
  const shownName = profile?.displayName || (official ? 'OpenFilm' : makerName(owner));
  const when = date ? new Date(date) : null;
  const liked = entry ? social.liked.has(entry) : false;
  const saved = entry ? social.saved.includes(entry) : false;
  const counts = entry ? social.counts[entry] : undefined;
  const act = (run: () => Promise<void>) => { void run().catch((e: unknown) => toast.showError(said(e))); };
  const share = () => { if (link) void navigator.clipboard?.writeText(link).then(() => toast.show(t('guidePage.linkCopied')), () => {}); };
  const toComments = () => { if (entry) document.getElementById(`comments-${entry}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  const toAuthor = () => showPluginsLine(`author:${owner}`);
  const openFilmProject = film ? () => { if (film.url) setGetting(true); else openExample(film.id); } : null;
  const avatar = (size: number) => <MakerPicture name={owner} size={size} avatar={profile?.avatar ?? null} fallback={<MakerMark name={owner} size={size} />} />;

  const likeButton = entry ? (
    <button type="button" className={`${styles.act} ${liked ? styles.liked : ''}`} aria-pressed={liked} onClick={() => act(() => setLiked(entry, !liked))} data-guide-like={liked ? 'on' : 'off'}
      title={t(liked ? 'social.liked' : 'social.like')}>
      <Heart size={16} strokeWidth={2} fill={liked ? 'currentColor' : 'none'} aria-hidden />{counts?.likes ? counts.likes.toLocaleString(language) : t('social.like')}
    </button>
  ) : null;
  const saveButton = entry ? (
    <button type="button" className={`${styles.act} ${saved ? styles.saved : ''}`} aria-pressed={saved} onClick={() => act(() => setSaved(entry, !saved))} data-guide-save={saved ? 'on' : 'off'}>
      <Bookmark size={16} strokeWidth={2} fill={saved ? 'currentColor' : 'none'} aria-hidden />{t(saved ? 'social.saved' : 'social.save')}
    </button>
  ) : null;
  const shareButton = link ? <button type="button" className={styles.act} onClick={share} data-guide-share=""><Link2 size={16} aria-hidden />{t('guidePage.share')}</button> : null;

  return (
    <div className={styles.page} data-community-scroll="" data-community-guide={id}>
      <div className={styles.column}>
        <header className={styles.head}>
          <div className={styles.chips}>
            <span className={styles.kindChip}>{kind}</span>
            {level ? <span className={styles.chip}>{level}</span> : null}
            {minutes ? <span className={styles.chip}>{t('guidePage.minutes').replace('{n}', String(minutes))}</span> : null}
            {doc?.steps ? <span className={styles.chip}>{t('guidePage.stepCount').replace('{n}', String(doc.steps))}</span> : null}
          </div>
          <h1 className={styles.title}>{title}</h1>
          {lede ? <p className={styles.lede}>{lede}</p> : null}
          <div className={styles.byline}>
            <button type="button" className={styles.who} onClick={toAuthor} data-guide-author={owner}>
              {avatar(32)}
              <span className={styles.whoName}>{shownName}{official ? <BadgeCheck size={15} className={styles.tick} aria-label={t('communityHome.official')} /> : null}</span>
            </button>
            <FollowPill name={owner} say={toast.show} />
            {when && !Number.isNaN(when.getTime()) ? <><span className={styles.dot} aria-hidden>·</span><span>{when.toLocaleDateString(language, { year: 'numeric', month: 'long', day: 'numeric' })}</span></> : null}
            {languageNote ? <><span className={styles.dot} aria-hidden>·</span><span>{languageNote}</span></> : null}
          </div>
          <div className={styles.bar}>
            {own && entry ? <OwnWorkActions entry={entry} /> : (
              <>
                {likeButton}
                {entry ? <button type="button" className={styles.act} onClick={toComments}><MessageCircle size={16} aria-hidden />{(counts?.comments ?? 0).toLocaleString(language)}</button> : null}
                {saveButton}
              </>
            )}
            {shareButton}
            {entry && !own ? (
              <button type="button" className={styles.act} aria-label={t('communityHome.more')} aria-haspopup="menu" aria-expanded={Boolean(menu)} data-guide-more=""
                onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu(menu ? null : { x: r.left, y: r.bottom + 6 }); }}>
                <Ellipsis size={16} aria-hidden />
              </button>
            ) : null}
            <span className={styles.grow} />
            {openFilmProject ? <button type="button" className={styles.primary} onClick={openFilmProject} data-guide-project=""><FolderOpen size={15} aria-hidden />{t('guidePage.openProject')}</button> : null}
          </div>
        </header>

        {film?.video || film?.poster || cover ? (
          <figure className={styles.hero} data-guide-film={film?.id ?? ''}>
            <div className={styles.heroFrame}>
              {film?.video ? <video src={film.video} poster={film.poster ?? undefined} controls playsInline preload="metadata" />
                : <img src={(film?.poster ?? cover)!} alt="" />}
            </div>
            {film ? (
              <figcaption className={styles.heroCaption}>
                <span>{t('guidePage.filmCaption').replace('{title}', film.title)}</span>
                <button type="button" onClick={() => openExample(film.id)}>{t('guidePage.filmPage')}</button>
              </figcaption>
            ) : null}
          </figure>
        ) : null}

        <div className={`${styles.reading} ${film ? styles.withProject : ''}`} data-guide-steps={doc?.steps || undefined}>
          <div className={styles.left}>{doc ? <GuideContents contents={doc.contents} steps={doc.steps} /> : null}</div>
          <article className={styles.article} lang={read && read !== 'failed' ? read.language : undefined}>
            {read === 'failed' ? <p role="alert" className={styles.status}>{t('tutorial.readFailed')}</p>
              : doc ? <GuideBody parts={doc.parts} {...(picture ? { picture } : {})} {...(documentLink ? { documentLink } : {})} />
                : <p role="status" className={styles.status}>…</p>}
          </article>
          <div className={styles.right}>
            {film && openFilmProject ? (
              <div className={styles.project} data-guide-follow-along="">
                <p className={styles.sideHead}>{t('guidePage.followAlong')}</p>
                {film.poster ? <img src={film.poster} alt="" loading="lazy" /> : null}
                <strong>{film.title}</strong>
                <span>{t('guidePage.projectNote')}</span>
                <button type="button" className={styles.primary} onClick={openFilmProject}>{t('guidePage.openProject')}</button>
              </div>
            ) : null}
          </div>
        </div>

        <footer className={styles.foot}>
          {entry && !own ? (
            <div className={styles.thanks}>
              <button type="button" className={`${styles.bigLike} ${liked ? styles.liked : ''}`} aria-pressed={liked} onClick={() => act(() => setLiked(entry, !liked))} aria-label={t(liked ? 'social.liked' : 'social.like')}>
                <Heart size={20} strokeWidth={2} fill={liked ? 'currentColor' : 'none'} aria-hidden />
              </button>
              <span className={styles.thanksWords}>{counts?.likes ? t('guidePage.useful').replace('{n}', counts.likes.toLocaleString(language)) : t('guidePage.usefulFirst')}</span>
              <span className={styles.grow} />
              {saveButton}
              {shareButton}
            </div>
          ) : null}
          {tags?.length ? <div className={styles.tags}>{tags.map((tag) => <span key={tag} className={styles.chip}>#{tag}</span>)}</div> : null}
          <div className={styles.author}>
            <button type="button" className={styles.authorPicture} onClick={toAuthor} aria-label={shownName}>{avatar(52)}</button>
            <div className={styles.authorWords}>
              <button type="button" onClick={toAuthor} className={styles.authorName}>{shownName}{official ? <BadgeCheck size={16} className={styles.tick} aria-hidden /> : null}</button>
              <p>{profile?.bio || (official ? t('communityHome.officialBio') : `@${owner}`)}</p>
              {profile?.followers != null ? <small>{t('communityHome.followersMany').replace('{n}', profile.followers.toLocaleString(language))}</small> : null}
            </div>
            <FollowPill name={owner} say={toast.show} />
          </div>
          {prev || next ? (
            <nav className={styles.neighbours} aria-label={t('guidePage.more')}>
              {prev ? <button type="button" onClick={prev.onOpen} data-guide-prev=""><span className={styles.neighbourPicture}>{prev.picture}</span><span><small>{t('guidePage.prev')}</small><b>{prev.title}</b></span></button> : <span />}
              {next ? <button type="button" className={styles.next} onClick={next.onOpen} data-guide-next=""><span className={styles.neighbourPicture}>{next.picture}</span><span><small>{t('guidePage.next')}</small><b>{next.title}</b></span></button> : null}
            </nav>
          ) : null}
          {license ? <p className={styles.license}>{t('guidePage.license').replace('{license}', license === 'CC-BY-4.0' ? 'CC BY 4.0' : license === 'CC0-1.0' ? 'CC0' : license)}</p> : null}
          {entry ? <div className={styles.comments}><CommentsSection entry={entry} /></div> : null}
        </footer>
      </div>

      {menu && entry ? (
        <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={[
          ...(link ? [{ id: 'copy', label: t('guidePage.copyLink'), icon: <Link2 size={16} aria-hidden />, onSelect: share }] : []),
          { id: 'report', label: t('communityHome.reportMaker'), icon: <Flag size={16} aria-hidden />, onSelect: () => setReporting(true) },
        ]} />
      ) : null}
      {reporting && entry ? <ReportDialog entry={entry} onClose={() => setReporting(false)} /> : null}
      {getting && film?.url ? <GitHubDialog url={film.url} start title={film.title} onDone={(made) => { setGetting(false); closePlugins(); openProject(made); }} onClose={() => setGetting(false)} /> : null}
      <Toast toast={toast.current} />
    </div>
  );
}
