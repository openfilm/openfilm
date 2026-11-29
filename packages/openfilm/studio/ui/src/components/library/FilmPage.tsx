/**
 * A film's page in the Community, laid out as the big video sites lay out a watch page (YouTube's, Bilibili's): the
 * film first, as wide as the page's left column (library/FilmPlayer), a board it was made on a switch away at its top
 * left; its name; whose it is (their picture, name, followers, Follow) with what one does with it at the row's right:
 * 做同款 (the whole film copied into a new project of one's own, the one white button), 让 AI 参考 (it, or the chapter
 * playing, put in the chat; or how it was made asked; only with a chat), like, save, share, ⋯ (one's own: Manage and
 * its counts). Under it, a box of what it is: a line of its counts and facts, its words, its chapters (one pressed
 * plays from there), its 说明 (its project's README.md) folded to a few lines; what 做同款 gives; what people said. At
 * the right, what to watch next: all, the same maker's, the same sort. Once its row of buttons is scrolled away, a bar
 * comes down with its name, 做同款 and like.
 *
 * What it does with the film (getting it, putting it in the chat) is its holder's (library/ExamplePage).
 */
import * as React from 'react';
import { ArrowLeft, Bookmark, ChevronDown, ChevronUp, Clapperboard, CopyPlus, Ellipsis, Flag, FolderOpen, Heart, Link2, Loader2, MessageCircleQuestion, MessageSquareText, Scissors, Share, Workflow } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { byOpenFilm, makerName } from '@/lib/library';
import { shareApi } from '@/lib/community-share';
import { setLiked, setSaved, useSocial } from '@/lib/community-social';
import { useCurrentAccount, useMyName, usePublicMaker } from '@/lib/community-profiles';
import { askedToSignIn, requireAccount } from '@/lib/sign-in-gate';
import { tutorialsApi } from '@/lib/community-tutorials';
import { showPluginsLine } from '@/lib/plugins-window';
import { usePlugins } from '@/lib/plugins';
import { sourcesApi, type ExampleKept } from '@/lib/project-sources';
import { workUrl } from '@/lib/work-links';
import { dayOf, filmEntry, filmSort, lengthOf, sizeOf, spokenName, timeOf, useFilmKind, type FilmChapter, type FilmExample } from '@/lib/film-pages';
import { usePart } from '@/studio/parts';
import { inLanguage } from '../SkillPage';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';
import { FilePreview, previewTag, previewerOf } from '../surfaces';
import { Toast, useToast } from '../Toast';
import { WorkbenchMark } from '../WorkbenchMark';
import { ArticleBody, parseDoc } from './Article';
import { CommentsSection, OwnWorkActions, SaidIn, useSocialSaid } from './CommunitySocial';
import { MakerMark } from './CommunityHome';
import { FilmRow } from './FilmCard';
import { FilmPlayer, type FilmPlayerHandle } from './FilmPlayer';
import { ReportDialog } from './ReportDialog';
import { MakerPicture, compactCount } from './WorkPage';
import styles from './FilmPage.module.css';

/** A part of a film pointed at in the chat: none for the whole film. */
export type FilmPart = { from: number; to: number; segment?: string } | null;

/* a picture its README names, as a path in its folder: `./` and %-escapes undone (none from elsewhere) */
const inFolder = (path: string) => { let p = path.replace(/^<|>$/g, '').replace(/^\.\//, ''); try { p = decodeURI(p); } catch { /* written plain */ } return p; };

/**
 * A film's 说明, the long part of its description: the README.md it was shared with, its pictures its own files; one
 * shared before that has its notes instead (the Community's document naming it as its film). Null while neither is
 * read, or when it has none. A first heading that only says its name is left out (the page says it).
 */
function useFilmReadme(id: string, title: string, given?: { body: string; picture: (path: string) => string | null } | null, language: string | null = null) {
  /* `language`: the one it is read in when it was written in it too (README.zh-CN.md); null, its own */
  const [said, setSaid] = React.useState<{ body: string; picture: (path: string) => string | null; language?: string | undefined; languages?: string[] } | null>(given ?? null);
  React.useEffect(() => {
    let live = true;
    /* one not listed yet says its own (Publish's) */
    if (given !== undefined) { setSaid(given); return () => { live = false; }; }
    setSaid(null);
    const notes = async () => {
      /* from before README.md: the Community's document whose film is this one (`<owner>.<name>` here, `example:<owner>/<name>` there), its maker's only */
      const dot = id.indexOf('.');
      if (dot < 1) return;
      const film = `example:${id.slice(0, dot)}/${id.slice(dot + 1)}`;
      const meta = (await tutorialsApi.list()).find((d) => d.film === film && d.owner.toLowerCase() === id.slice(0, dot).toLowerCase());
      if (!meta || !live) return;
      const read = await tutorialsApi.read(meta.owner, meta.name);
      const pictures = new Map(read.pictures.map((p) => [p.path.toLowerCase(), p.url]));
      if (live) setSaid({ body: read.body, picture: (path) => pictures.get(path.toLowerCase()) ?? null });
    };
    void sourcesApi.exampleReadmeIn(id, language).then(({ readme, languages }) => {
      if (!live) return undefined;
      if (readme?.text.trim()) {
        setSaid({ body: readme.text, picture: (path) => (/^[a-z][\w+.-]*:/i.test(path) ? null : sourcesApi.exampleFileUrl(id, inFolder(path))), language: readme.language, languages: languages ?? [] });
        return undefined;
      }
      return notes();
    }).catch(() => notes().catch(() => {}));
    return () => { live = false; };
  }, [id, given, language]);
  return React.useMemo(() => {
    if (!said) return null;
    const { blocks } = parseDoc(said.body);
    const plain = (text: string) => text.replace(/[`*_~]/g, '').trim().toLowerCase();
    const first = blocks[0];
    const shown = first?.t === 'h' && first.level === 1 && plain(first.text) === plain(title) ? blocks.slice(1) : blocks;
    return shown.length ? { blocks: shown, picture: said.picture, language: said.language, languages: said.languages ?? [] } : null;
  }, [said, title]);
}

/**
 * Follow its maker: whether the person does, read as it opens (again once they sign in); nothing on one's own. Signed
 * out, the Community's sign-in window asks (lib/sign-in-gate), and they follow once they are in.
 */
function FollowButton({ name, say }: { name: string; say: (text: string) => void }) {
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
    <button type="button" className={following ? styles.following : styles.follow} disabled={busy} onClick={toggle} data-film-follow={following ? 'on' : 'off'}>
      {following ? t('communityHome.following') : t('communityHome.follow')}
    </button>
  );
}

/** What 做同款 gives: the parts it was shared with (the edit always), how many files and how large. */
function FilmGets({ film, onRemix }: { film: FilmExample; onRemix: () => void }) {
  const t = useT();
  const language = useLanguage();
  const plugins = usePlugins();
  const filmShare = usePart('community.film');
  const contents = film.contents;
  const mark = (id: string) => {
    const plugin = plugins.find((p) => p.id === id || p.formerly?.includes(id));
    if (plugin?.appIcon) return <WorkbenchMark plugin={plugin} size={34} />;
    const Icon = id === 'edit' ? Scissors : id === 'media' ? FolderOpen : Workflow;
    return <span className={styles.partIcon}><Icon size={17} aria-hidden /></span>;
  };
  const words = (id: string) => {
    const own = filmShare?.label?.(id);
    if (own) return own;
    const plugin = plugins.find((p) => p.id === id);
    const name = (plugin && inLanguage(plugin.title, language)) ?? id;
    return { title: name, note: t('film.partPlugin').replace('{plugin}', name) };
  };
  const total = contents?.files != null && contents.bytes != null ? t('film.total').replace('{n}', contents.files.toLocaleString(language)).replace('{size}', sizeOf(contents.bytes, language))
    : contents?.bytes != null ? sizeOf(contents.bytes, language) : null;
  return (
    <section className={styles.gets} data-film-gets="">
      <header className={styles.getsHead}>
        <h2>{t('film.gets')}</h2>
        <span>{t('film.getsNote')}</span>
        <button type="button" className={`${styles.pill} ${styles.primary}`} onClick={onRemix} title={t('film.remixHow')}><CopyPlus size={16} aria-hidden />{t('film.remix')}</button>
      </header>
      {contents?.parts.length ? (
        <ul className={styles.parts}>
          {contents.parts.map((id) => {
            const said = words(id);
            return <li key={id} data-film-part={id}>{mark(id)}<span><b>{said.title}</b><small>{said.note}</small></span></li>;
          })}
        </ul>
      ) : (
        <ul className={styles.parts}>
          <li data-film-part="all">
            <span className={styles.partIcon}><FolderOpen size={17} aria-hidden /></span>
            <span><b>{t('film.whole')}</b><small>{t('film.wholeShared')}</small></span>
          </li>
        </ul>
      )}
      {total ? <p className={styles.total}>{total}</p> : null}
    </section>
  );
}

/** What to watch next, at the right: all the others (the same maker's first), the same maker's, the same sort. */
function UpNext({ film, films }: { film: FilmExample; films: readonly FilmExample[] }) {
  const t = useT();
  const social = useSocial();
  const kind = useFilmKind();
  const maker = usePublicMaker(film.owner ?? '');
  const [pick, setPick] = React.useState<'all' | 'maker' | 'sort'>('all');
  React.useEffect(() => { setPick('all'); }, [film.id]);
  const likes = (f: FilmExample) => { const e = filmEntry(f); return e ? social.counts[e]?.likes ?? 0 : 0; };
  const others = films.filter((f) => f.id !== film.id).sort((a, b) => likes(b) - likes(a));
  const mine = (f: FilmExample) => Boolean(film.owner && f.owner?.toLowerCase() === film.owner.toLowerCase());
  const sameMaker = others.filter(mine);
  const sameSort = film.category ? others.filter((f) => filmSort(f.category) === filmSort(film.category)) : [];
  if (!others.length) return null;
  const choices = [
    { id: 'all' as const, label: t('communityHome.profileAll') },
    ...(sameMaker.length && sameMaker.length < others.length ? [{ id: 'maker' as const, label: maker?.displayName || (byOpenFilm(film.owner) ? 'OpenFilm' : makerName(film.owner ?? '')) }] : []),
    ...(sameSort.length && sameSort.length < others.length ? [{ id: 'sort' as const, label: kind(film.category) ?? '' }] : []),
  ];
  const list = pick === 'maker' ? sameMaker : pick === 'sort' ? sameSort : [...sameMaker, ...others.filter((f) => !mine(f))];
  return (
    <section className={styles.next} aria-label={t('film.upNext')} data-film-next="">
      <h2 className={styles.nextHead}>{t('film.upNext')}</h2>
      {choices.length > 1 ? (
        <div className={styles.nextChoices} role="tablist" aria-label={t('film.upNext')}>
          {choices.map((c) => <button key={c.id} type="button" role="tab" aria-selected={pick === c.id} className={styles.nextChoice} onClick={() => setPick(c.id)}>{c.label}</button>)}
        </div>
      ) : null}
      <div className={styles.nextList}>{list.slice(0, 20).map((f) => <FilmRow key={f.id} film={f} />)}</div>
    </section>
  );
}

export function FilmPage({ film, films, onRemix, onReference, onExplain, onUseKept, onBack, pending }: {
  film: FilmExample;
  /** every film the Community lists, for what to watch next */
  films: readonly FilmExample[];
  onRemix: (film: FilmExample) => void;
  onReference?: ((film: FilmExample, part: FilmPart) => void) | undefined;
  onExplain?: ((film: FilmExample, kept: readonly ExampleKept[]) => void) | undefined;
  onUseKept?: ((film: FilmExample, kept: ExampleKept) => void) | undefined;
  /** a way back, outside the desktop's Community page */
  onBack?: (() => void) | undefined;
  /**
   * A film not listed yet, as Publish shows it (library/FilmPublishPage): its preview, or once published its page under
   * review. Said over it (`banner`), its 说明 its own (`readme`); nothing to comment on or make one's own yet.
   */
  pending?: { banner: React.ReactNode; readme: { body: string; picture: (path: string) => string | null } | null } | undefined;
}) {
  const t = useT();
  const language = useLanguage();
  const toast = useToast();
  const said = useSocialSaid();
  const social = useSocial();
  const kindOf = useFilmKind();
  const me = useMyName();
  const owner = film.owner ?? '';
  const profile = usePublicMaker(owner);
  const entry = filmEntry(film);
  const own = Boolean(me && owner && me.toLowerCase() === owner.toLowerCase());
  const official = byOpenFilm(owner);
  const shownName = profile?.displayName || (official ? 'OpenFilm' : makerName(owner));
  const title = film.title;
  const kind = kindOf(film.category);
  const length = lengthOf(film.duration);
  /* its 说明 in the person's language when it was written in it too, else its own; the person may read either */
  const [readmeIn, setReadmeIn] = React.useState<string | null>(language);
  const readme = useFilmReadme(film.id, film.title, pending ? pending.readme : undefined, readmeIn);

  /* what plugins kept of it beside its pages (a board it was made on), each drawn by the plugin whose workbench opens that file */
  const plugins = usePlugins();
  const [kept, setKept] = React.useState<readonly ExampleKept[] | undefined>(undefined);
  React.useEffect(() => {
    let live = true;
    setKept(undefined);
    sourcesApi.exampleKept(film.id).then((list) => { if (live) setKept(list); }, () => { if (live) setKept([]); });
    return () => { live = false; };
  }, [film.id]);
  const views = React.useMemo(() => (kept ?? []).flatMap((k) => {
    const element = previewerOf(plugins, k.path);
    const plugin = plugins.find((p) => p.id === k.plugin);
    return element ? [{ ...k, element, title: plugin?.title?.[language] ?? plugin?.title?.en ?? k.plugin }] : [];
  }), [kept, plugins, language]);
  React.useEffect(() => { for (const v of views) void previewTag(v.element).catch(() => {}); }, [views]);
  const [view, setView] = React.useState('film');
  React.useEffect(() => { setView('film'); }, [film.id]);
  const shownKept = views.find((v) => v.plugin === view) ?? null;
  /* a board shown over the film: the film stops under it */
  React.useEffect(() => { if (shownKept) player.current?.pause(); }, [shownKept]);
  const fileUrl = React.useCallback((path: string) => sourcesApi.exampleFileUrl(film.id, path), [film.id]);

  /* the film it plays: streamed from where the Community put it (its sizes picked as it plays); else the index's video;
     else (one shared from OpenFilm before it was streamed) the render kept in its folder; undefined while asked */
  const streamed = film.playback?.master ?? null;
  const [rendered, setRendered] = React.useState<string | null | undefined>(streamed || film.video ? null : undefined);
  React.useEffect(() => {
    let live = true;
    if (streamed || film.video) { setRendered(null); return undefined; }
    setRendered(undefined);
    sourcesApi.exampleVideo(film.id).then((url) => { if (live) setRendered(url); }, () => { if (live) setRendered(null); });
    return () => { live = false; };
  }, [film.id, film.video, streamed]);
  const playable = streamed ?? film.video ?? rendered ?? null;
  const player = React.useRef<FilmPlayerHandle>(null);
  const [chapter, setChapter] = React.useState<FilmChapter | null>(null);
  const chapters = film.segments;

  /* the bar at the top, once the row of buttons is scrolled away */
  const scroller = React.useRef<HTMLDivElement>(null);
  const actions = React.useRef<HTMLDivElement>(null);
  const [barShown, setBarShown] = React.useState(false);
  React.useLayoutEffect(() => { scroller.current?.scrollTo({ top: 0 }); }, [film.id]);
  React.useEffect(() => {
    const root = scroller.current, watched = actions.current;
    if (!root || !watched) return undefined;
    const seen = new IntersectionObserver(([e]) => { if (e) setBarShown(!e.isIntersecting && e.boundingClientRect.top < (e.rootBounds?.top ?? 0) + 8); }, { root, threshold: 0 });
    seen.observe(watched);
    return () => seen.disconnect();
  }, []);

  const [folded, setFolded] = React.useState(true);
  const [foldable, setFoldable] = React.useState(false);
  const readmeBox = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => { setFolded(true); }, [film.id]);
  React.useLayoutEffect(() => {
    const box = readmeBox.current;
    if (!box) { setFoldable(false); return undefined; }
    const measure = () => setFoldable(box.scrollHeight > box.clientHeight + 24 || !folded);
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(box);
    return () => seen.disconnect();
  }, [readme, folded]);

  const [menu, setMenu] = React.useState<{ kind: 'ask' | 'share' | 'more'; x: number; y: number; top: number } | null>(null);
  const [reporting, setReporting] = React.useState(false);
  const liked = entry ? social.liked.has(entry) : false;
  const saved = entry ? social.saved.includes(entry) : false;
  const counts = entry ? social.counts[entry] : undefined;
  const act = (run: () => Promise<void>) => { void run().catch((e: unknown) => toast.showError(said(e))); };
  const link = entry ? workUrl(entry) : film.url;
  const copyLink = () => { void navigator.clipboard?.writeText(link).then(() => toast.show(t('film.linkCopied')), () => {}); };
  const reportable = Boolean(entry && !own);
  const remix = () => onRemix(film);
  const openMenu = (kind: 'ask' | 'share' | 'more', e: React.MouseEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setMenu(menu?.kind === kind ? null : { kind, x: kind === 'ask' ? r.left : r.right, y: r.bottom + 6, top: r.top - 6 });
  };
  const seekTo = (at: number) => {
    setView('film');
    player.current?.seek(at, true);
    const box = scroller.current?.querySelector('[data-film-player]')?.getBoundingClientRect();
    if (box && box.top < 0) scroller.current?.scrollBy({ top: box.top - 24, behavior: 'smooth' });
  };

  const u = encodeURIComponent(link), words = encodeURIComponent(title);
  const out = (href: string) => () => { window.open(href, '_blank', 'noopener,noreferrer'); };
  const menuItems: ContextMenuEntry[] = menu?.kind === 'ask' ? [
    ...(onReference ? [
      { id: 'refer', label: t('film.referWhole'), note: t('film.referWholeNote'), icon: <Clapperboard size={16} aria-hidden />, onSelect: () => onReference(film, null) },
      ...(chapter?.title ? [{ id: 'refer-part', label: t('film.referPart').replace('{name}', chapter.title), note: t('film.referPartNote').replace('{from}', timeOf(chapter.from)).replace('{to}', timeOf(chapter.to)), icon: <Scissors size={16} aria-hidden />,
        onSelect: () => onReference(film, { from: chapter.from, to: chapter.to, segment: chapter.title }) }] : []),
    ] : []),
    ...(onExplain ? [{ id: 'rule-ask', separator: true as const }, { id: 'explain', label: t('film.explain'), icon: <MessageCircleQuestion size={16} aria-hidden />, disabled: kept === undefined, onSelect: () => onExplain(film, kept ?? []) }] : []),
  ] : menu?.kind === 'share' ? [
    { id: 'copy', label: t('film.copyLink'), icon: <Link2 size={16} aria-hidden />, onSelect: copyLink },
    { id: 'rule-share', separator: true as const },
    { id: 'x', label: 'X', onSelect: out(`https://x.com/intent/post?url=${u}&text=${words}`) },
    { id: 'facebook', label: 'Facebook', onSelect: out(`https://www.facebook.com/sharer/sharer.php?u=${u}`) },
    { id: 'threads', label: 'Threads', onSelect: out(`https://www.threads.net/intent/post?text=${words}%20${u}`) },
    { id: 'linkedin', label: 'LinkedIn', onSelect: out(`https://www.linkedin.com/sharing/share-offsite/?url=${u}`) },
  ] : menu?.kind === 'more' ? [
    ...(onUseKept ? views.map((v) => ({ id: `kept-${v.plugin}`, label: t('gallery.useKept').replace('{name}', v.title), icon: <Workflow size={16} aria-hidden />, onSelect: () => onUseKept(film, v) })) : []),
    ...(reportable ? [{ id: 'rule-more', separator: true as const }, { id: 'report', label: t('report.title'), icon: <Flag size={16} aria-hidden />, onSelect: () => setReporting(true) }] : []),
  ] : [];
  const hasMore = Boolean((onUseKept && views.length) || reportable);
  const canAsk = Boolean(onReference || onExplain);

  const switcher = views.length ? (
    <div className={styles.views} role="tablist" aria-label={t('film.views')}>
      {[{ id: 'film', title: t('film.viewFilm'), Icon: Clapperboard }, ...views.map((v) => ({ id: v.plugin, title: v.title, Icon: Workflow }))].map(({ id, title: name, Icon }) => (
        <button key={id} type="button" role="tab" aria-selected={view === id} onClick={() => setView(id)} data-film-view={id}><Icon size={13} aria-hidden />{name}</button>
      ))}
    </div>
  ) : null;
  const empty = rendered === undefined ? (
    <p className={styles.preparing}><Loader2 size={14} className={styles.spin} aria-hidden />{t('film.preparing')}</p>
  ) : (
    <>
      <p>{t('film.noVideo')}</p>
      <button type="button" onClick={remix}><CopyPlus size={14} aria-hidden />{t('film.remix')}</button>
    </>
  );
  const avatar = (size: number) => <MakerPicture name={owner} size={size} avatar={profile?.avatar ?? null} fallback={<MakerMark name={owner} size={size} />} />;
  const likeButton = (small = false) => (
    <button type="button" className={`${styles.pill} ${liked ? styles.liked : ''}`} aria-pressed={liked} onClick={() => entry && act(() => setLiked(entry, !liked))}
      title={t(liked ? 'social.liked' : 'social.like')} aria-label={t(liked ? 'social.liked' : 'social.like')} data-film-like={liked ? 'on' : 'off'} data-small={small || undefined}>
      <Heart size={17} strokeWidth={2} fill={liked ? 'currentColor' : 'none'} aria-hidden />{counts?.likes ? compactCount(counts.likes, language) : null}
    </button>
  );
  /* how many made it their own, liked it, said something; when it was first listed, what it is, how long, what is spoken */
  const stats = [
    counts?.remixes ? t('film.remixes').replace('{n}', counts.remixes.toLocaleString(language)) : null,
    counts?.likes ? t('film.likes').replace('{n}', counts.likes.toLocaleString(language)) : null,
    counts?.comments ? t('film.comments').replace('{n}', counts.comments.toLocaleString(language)) : null,
  ].filter(Boolean);
  const spoken = film.spoken === 'none' ? t('film.noDialogue') : spokenName(film.spoken, language);
  const facts = [dayOf(film.at, language), kind, length, spoken ? (film.spoken === 'none' ? spoken : t('film.spoken').replace('{language}', spoken)) : null, 'CC BY 4.0'].filter(Boolean);

  return (
    <div ref={scroller} className={styles.page} data-community-scroll="" data-film-page={film.id} data-community-example-page={film.id}>
      <div className={styles.bar} data-shown={barShown || undefined} aria-hidden={!barShown}>
        <div className={styles.barInner}>
          {film.poster ? <img className={styles.barPicture} src={film.poster} alt="" /> : null}
          <span className={styles.barWords}><b>{title}</b><span>{shownName}</span></span>
          <span className={styles.barActs}>
            <button type="button" className={`${styles.pill} ${styles.primary}`} onClick={remix} tabIndex={barShown ? 0 : -1}><CopyPlus size={16} aria-hidden />{t('film.remix')}</button>
            {entry && !own ? likeButton(true) : null}
          </span>
        </div>
      </div>

      <div className={styles.layout}>
        <main className={styles.main}>
          {pending ? pending.banner : null}
          {onBack ? <button type="button" className={styles.back} onClick={onBack}><ArrowLeft size={15} aria-hidden />{t('gallery.back')}</button> : null}
          <div className={styles.stage}>
            <FilmPlayer ref={player} src={playable} poster={film.poster} duration={film.duration} chapters={chapters} label={title}
              top={switcher} empty={empty} onChapter={setChapter} frames={film.playback?.frames} />
            {shownKept ? (
              <div className={styles.board} data-film-board={shownKept.plugin}>
                <FilePreview path={shownKept.path} content={shownKept.content} fileUrl={fileUrl} />
                <div className={styles.boardTop}>{switcher}</div>
              </div>
            ) : null}
          </div>

          <h1 className={styles.title}><SaidIn words={film.words} field="title" text={film.title} /></h1>
          <div className={styles.byline}>
            {owner ? (
              <button type="button" className={styles.who} onClick={() => showPluginsLine(`author:${owner.toLowerCase()}`)} data-film-author={owner}>
                {avatar(40)}
                <span className={styles.whoWords}>
                  <span className={styles.whoName}>{shownName}</span>
                  <span className={styles.whoMeta}>{profile?.followers != null ? t('communityHome.followersMany').replace('{n}', compactCount(profile.followers, language)) : `@${owner}`}</span>
                </span>
              </button>
            ) : null}
            {owner ? <FollowButton name={owner} say={toast.show} /> : null}
            <div ref={actions} className={styles.acts} data-film-actions="">
              {own && entry ? <OwnWorkActions entry={entry} /> : (
                <button type="button" className={`${styles.pill} ${styles.primary}`} onClick={remix} title={t('film.remixHow')} data-film-start=""><CopyPlus size={16} aria-hidden />{t('film.remix')}</button>
              )}
              {canAsk ? (
                <button type="button" className={styles.pill} onClick={(e) => openMenu('ask', e)} aria-haspopup="menu" aria-expanded={menu?.kind === 'ask'} data-film-ask="">
                  <MessageSquareText size={16} aria-hidden />{t('film.askAi')}<ChevronDown size={14} aria-hidden />
                </button>
              ) : null}
              {entry && !own ? (
                <>
                  {likeButton()}
                  <button type="button" className={`${styles.pill} ${styles.square} ${saved ? styles.saved : ''}`} aria-pressed={saved} onClick={() => act(() => setSaved(entry, !saved))}
                    title={t(saved ? 'social.saved' : 'social.save')} aria-label={t(saved ? 'social.saved' : 'social.save')} data-film-save={saved ? 'on' : 'off'}>
                    <Bookmark size={17} strokeWidth={2} fill={saved ? 'currentColor' : 'none'} aria-hidden />
                  </button>
                </>
              ) : null}
              <button type="button" className={styles.pill} onClick={(e) => openMenu('share', e)} aria-haspopup="menu" aria-expanded={menu?.kind === 'share'} data-film-share="">
                <Share size={16} aria-hidden />{t('film.share')}
              </button>
              {hasMore ? (
                <button type="button" className={`${styles.pill} ${styles.square}`} onClick={(e) => openMenu('more', e)} aria-label={t('communityHome.more')} title={t('communityHome.more')} aria-haspopup="menu" aria-expanded={menu?.kind === 'more'} data-film-more="">
                  <Ellipsis size={17} aria-hidden />
                </button>
              ) : null}
            </div>
          </div>

          <section className={styles.about} data-film-about="">
            {stats.length || facts.length ? (
              <p className={styles.stats}>
                {stats.map((s) => <b key={s}>{s}</b>)}
                {facts.map((f) => <span key={f}>{f}</span>)}
              </p>
            ) : null}
            {film.description ? <p className={styles.description}><SaidIn words={film.words} field="description" text={film.description} /></p> : null}
            {film.tags?.length ? <p className={styles.tags} data-film-tags="">{film.tags.map((tag) => <span key={tag}>#{tag}</span>)}</p> : null}
            {chapters.length > 1 ? (
              <div className={styles.chapters}>
                <p className={styles.chaptersHead}>{t('film.chapters')}<small>{t('film.chaptersHint')}</small></p>
                <ol>
                  {chapters.map((c) => (
                    <li key={`${c.from}-${c.title}`}>
                      <button type="button" className={styles.chapter} aria-current={chapter && chapter.from === c.from ? 'true' : undefined} onClick={() => seekTo(c.from)}>
                        <b>{timeOf(c.from)}</b><span>{c.title}</span>
                      </button>
                    </li>
                  ))}
                </ol>
              </div>
            ) : null}
            {readme ? (
              <>
                {readme.languages.length ? (
                  <p className={styles.readmeLanguages} data-film-readme-languages="">
                    {[...readme.languages.map((l) => ({ code: l as string | null, name: spokenName(l, language) ?? l })), { code: null, name: t('film.readmeOriginal') }].map((v) => (
                      <button key={v.code ?? 'own'} type="button" aria-pressed={(readme.language ?? null) === v.code} onClick={() => setReadmeIn(v.code)}>{v.name}</button>
                    ))}
                  </p>
                ) : null}
                <div ref={readmeBox} className={styles.readme} data-folded={folded || undefined} data-film-readme="">
                  <ArticleBody blocks={readme.blocks} picture={readme.picture} />
                </div>
                {foldable ? (
                  <button type="button" className={styles.more} onClick={() => setFolded(!folded)} aria-expanded={!folded} data-film-readme-toggle="">
                    {folded ? t('film.showMore') : t('film.showLess')}{folded ? <ChevronDown size={15} aria-hidden /> : <ChevronUp size={15} aria-hidden />}
                  </button>
                ) : null}
              </>
            ) : null}
          </section>

          {!own && !pending ? <FilmGets film={film} onRemix={remix} /> : null}

          {entry && !pending ? <div id={`comments-${entry}`} className={styles.comments}><CommentsSection entry={entry} /></div> : null}
        </main>

        <aside className={styles.rail}>
          <UpNext film={film} films={films} />
        </aside>
      </div>

      {menu && menuItems.length ? <ContextMenu x={menu.x} y={menu.y} flipTo={menu.top} align={menu.kind === 'ask' ? 'start' : 'end'} items={menuItems} onClose={() => setMenu(null)} /> : null}
      {reporting && entry ? <ReportDialog entry={entry} onClose={() => setReporting(false)} /> : null}
      <Toast toast={toast.current} />
    </div>
  );
}

/** A film's page while the Community's films are read: its shapes, still. */
export function FilmPageSkeleton({ id }: { id: string }) {
  return (
    <div className={styles.page} data-community-scroll="" data-community-example-page={id} aria-busy="true">
      <div className={styles.layout}>
        <main className={styles.main}>
          <div className={styles.skeletonStage} />
          <div className={styles.skeletonLine} style={{ width: '42%', height: 22, marginTop: 18 }} />
          <div className={styles.skeletonLine} style={{ width: '28%', marginTop: 16 }} />
          <div className={styles.skeletonBox} />
        </main>
        <aside className={styles.rail}>
          {Array.from({ length: 5 }, (_, i) => <div key={i} className={styles.skeletonRow} />)}
        </aside>
      </div>
    </div>
  );
}
