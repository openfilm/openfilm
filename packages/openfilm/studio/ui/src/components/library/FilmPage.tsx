/**
 * A film's page in the Community, laid out as the big video sites lay out a watch page (YouTube's, Bilibili's): the
 * film first, as wide as the page's left column (library/FilmPlayer), a board it was made on a switch away at its top
 * left; its name; whose it is (their picture, name, followers, Follow) with what one does with it at the row's right:
 * 做同款 (the whole film copied into a new project of one's own, the one white button), 让 AI 参考 (it, or the chapter
 * playing, put in the chat; or how it was made asked; only with a chat), like, save, share, ⋯ (one's own: Manage). Its
 * maker does there what anyone does, liking and saving their own too, as X's (River, 2026-12-05). Under it, a box of
 * what it is: a line of its counts and facts, its words, its 说明 (its project's README.md) folded to a few lines; how it
 * was made, which is what 做同款 gives; what people said. At the right, its chapters once the player's chapter is
 * pressed and the collection it is in, as YouTube has them beside its player, never in its words (River, 2026-12-06:
 * "章节合集是和youtube那样放在右侧啊，而不是放在详情里面的"), then what to watch next: all, the same maker's, the same sort. Once its row of buttons is scrolled away, a bar comes down with its name, 做同款
 * and like.
 *
 * What it does with the film (getting it, putting it in the chat) is its holder's (library/ExamplePage).
 */
import * as React from 'react';
import { ArrowLeft, Bookmark, ChevronDown, ChevronUp, Clapperboard, CopyPlus, Ellipsis, Flag, Heart, LayoutGrid, Loader2, MessageCircleQuestion, MessageSquareText, Scissors, Workflow, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { publicationDay } from '@/lib/community-date';
import { byOpenFilm, makerName } from '@/lib/library';
import { setLiked, setSaved, useSocial } from '@/lib/community-social';
import { useFilmPlays } from '@/lib/community-views';
import { useFollow, useMyName, usePublicMaker } from '@/lib/community-profiles';
import { askedToSignIn, requireAccount } from '@/lib/sign-in-gate';
import { tutorialsApi } from '@/lib/community-tutorials';
import { showPluginsLine } from '@/lib/plugins-window';
import { askFilmsMadeWith } from '@/lib/film-models';
import { ModelMark } from './FilmModelField';
import { usePlugins } from '@/lib/plugins';
import { sourcesApi, type ExampleKept } from '@/lib/project-sources';
import { workUrl } from '@/lib/work-links';
import { filmEntry, filmReadmeNow, filmSort, lengthOf, readFilmReadme, spokenName, timeOf, useFilmKind, type FilmChapter, type FilmExample, type FilmFrames, type FilmReadmeRead } from '@/lib/film-pages';
import { librariesSaid } from '@/lib/web-libraries';
import { collectionFor, entryOfFilm, nextIn, playCollection, useCollections, usePlaying } from '@/lib/film-collections';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';
import { FilePreview, previewTag, previewerOf } from '../surfaces';
import { Toast, useToast } from '../Toast';
import { ArticleBody, parseDoc } from './Article';
import { SaidIn, useSocialSaid } from './CommunitySocial';
import { CommentsSection } from './WorkComments';
import { MakerMark } from './CommunityHome';
import { FilmRow } from './FilmCard';
import { CollectionPanel, UpNextCountdown } from './FilmCollections';
import { FilmPlayer, frameStyle, type FilmPlayerHandle } from './FilmPlayer';
import { ReportDialog } from './ReportDialog';
import { MakerPicture, compactCount } from './WorkPage';
import { PostLinkCard } from './PostLinkCard';
import { readmeFromIndex, splitReadme, type ReadmePreview } from '@/lib/film-readme';
import { ShareButton } from '../ShareButton';
import styles from './FilmPage.module.css';

/* how tall its 说明 is folded (FilmPage.module.css `.readme[data-folded]`) */
const README_FOLDED = 240;

/** A part of a film pointed at in the chat: none for the whole film. */
export type FilmPart = { from: number; to: number; segment?: string } | null;

/* a picture its README names, as a path in its folder: `./` and %-escapes undone (none from elsewhere) */
const inFolder = (path: string) => { let p = path.replace(/^<|>$/g, '').replace(/^\.\//, ''); try { p = decodeURI(p); } catch { /* written plain */ } return p; };

/**
 * A film's 说明, the long part of its description: the README.md it was shared with, its pictures its own files; one
 * shared before that has its notes instead (the Community's document naming it as its film). `said` null while neither
 * is read (`reading`), or when it has none. A first heading that only says its name is left out (the page says it).
 * Read as lib/film-pages keeps it: a film opened again, or whose card was pointed at first, has it at once; else its
 * beginning as the Community's index carries it (`index`), at once too, the rest read meanwhile (`more` while it is);
 * read in another language, the one shown stays until that one is read, so the page does not jump.
 */
function useFilmReadme(id: string, title: string, given?: { body: string; picture: (path: string) => string | null } | null, language: string | null = null, index?: ReadmePreview) {
  type Said = { film: string; body: string; picture: (path: string) => string | null; language?: string | undefined; languages?: string[] };
  /* `language`: the one it is read in when it was written in it too (README.zh-CN.md); null, its own */
  const fromRead = React.useCallback((read: FilmReadmeRead | undefined): Said | null => (read?.readme?.text.trim() ? {
    film: id, body: read.readme.text, language: read.readme.language, languages: read.languages ?? [],
    picture: (path) => (/^[a-z][\w+.-]*:/i.test(path) ? null : sourcesApi.exampleFileUrl(id, inFolder(path))),
  } : null), [id]);
  const seedText = index?.text, seedWhole = index?.whole, seedLanguages = index?.languages?.join('\n');
  const fromIndex = React.useCallback((lang: string | null): (FilmReadmeRead & { whole: boolean }) | undefined => {
    const seed = readmeFromIndex(seedText === undefined ? undefined : { text: seedText, whole: Boolean(seedWhole), ...(seedLanguages ? { languages: seedLanguages.split('\n') } : {}) }, lang);
    return seed ? { readme: { path: 'README.md', text: seed.text }, languages: seed.languages ?? [], whole: seed.whole } : undefined;
  }, [seedText, seedWhole, seedLanguages]);
  const [said, setSaid] = React.useState<Said | null>(() => (given !== undefined ? (given ? { film: id, ...given } : null) : fromRead(filmReadmeNow(id, language) ?? fromIndex(language))));
  const [reading, setReading] = React.useState(() => given === undefined && filmReadmeNow(id, language) === undefined);
  /* what is shown is the index's beginning of it, the rest being read */
  const [part, setPart] = React.useState(() => given === undefined && filmReadmeNow(id, language) === undefined && fromIndex(language)?.whole === false);
  React.useEffect(() => {
    let live = true;
    /* one not listed yet says its own (Publish's) */
    if (given !== undefined) { setSaid(given ? { film: id, ...given } : null); setReading(false); setPart(false); return () => { live = false; }; }
    const notes = async () => {
      /* from before README.md: the Community's document whose film is this one (`<owner>.<name>` here, `example:<owner>/<name>` there), its maker's only */
      const dot = id.indexOf('.');
      if (dot < 1) return;
      const film = `example:${id.slice(0, dot)}/${id.slice(dot + 1)}`;
      const meta = (await tutorialsApi.list()).find((d) => d.film === film && d.owner.toLowerCase() === id.slice(0, dot).toLowerCase());
      if (!meta || !live) return;
      const read = await tutorialsApi.read(meta.owner, meta.name);
      const pictures = new Map(read.pictures.map((p) => [p.path.toLowerCase(), p.url]));
      if (live) setSaid({ film: id, body: read.body, picture: (path) => pictures.get(path.toLowerCase()) ?? null });
    };
    const now = filmReadmeNow(id, language);
    const seed = now === undefined ? fromIndex(language) : undefined;
    if (now !== undefined) { setSaid(fromRead(now)); setReading(false); }
    /* the index's beginning of it, at once; else another film: nothing of the last one's; the same one in another
       language: its words until these are read */
    else { setSaid((was) => (seed ? fromRead(seed) : was?.film === id ? was : null)); setReading(true); }
    setPart(seed?.whole === false);
    const settle = () => { if (live) { setReading(false); setPart(false); } };
    void readFilmReadme(id, language).then((read) => {
      if (!live) return undefined;
      const shown = fromRead(read);
      if (shown) { setSaid(shown); return undefined; }
      setSaid(null);
      return notes();
    }).catch(() => notes()).catch(() => {}).finally(settle);
    return () => { live = false; };
  }, [id, given, language, fromRead, fromIndex]);
  const shown = React.useMemo(() => {
    if (!said) return null;
    /* the article it goes with (lib/film-readme), shown as its card over the rest */
    const { body, post } = splitReadme(said.body);
    const { blocks } = parseDoc(body);
    const plain = (text: string) => text.replace(/[`*_~]/g, '').trim().toLowerCase();
    const first = blocks[0];
    const kept = first?.t === 'h' && first.level === 1 && plain(first.text) === plain(title) ? blocks.slice(1) : blocks;
    return kept.length || post ? { blocks: kept, post, picture: said.picture, language: said.language, languages: said.languages ?? [] } : null;
  }, [said, title]);
  return { readme: shown, reading: reading && !shown, more: reading && part && Boolean(shown) };
}

/**
 * Follow its maker: whether the person does, read as it opens (again once they sign in); nothing on one's own. Signed
 * out, the Community's sign-in window asks (lib/sign-in-gate), and they follow once they are in.
 */
function FollowButton({ name, say }: { name: string; say: (text: string) => void }) {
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
    <button type="button" className={following ? styles.following : styles.follow} onClick={toggle} data-film-follow={following ? 'on' : 'off'}>
      {following ? t('communityHome.following') : t('communityHome.follow')}
    </button>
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
      {choices.length > 1 ? (
        <div className={styles.nextChoices} role="tablist" aria-label={t('film.upNext')}>
          {choices.map((c) => <button key={c.id} type="button" role="tab" aria-selected={pick === c.id} className={styles.nextChoice} onClick={() => setPick(c.id)}>{c.label}</button>)}
        </div>
      ) : null}
      <div className={styles.nextList}>{list.slice(0, 20).map((f) => <FilmRow key={f.id} film={f} />)}</div>
    </section>
  );
}

const PANEL_W = 88, PANEL_H = 49.5;
/* the page's width from which the column beside the film is beside it, not under it (FilmPage.module.css .layout) */
const BESIDE_MIN = 1000;
/* how tall the chapters are under the film, when the page has no column beside it */
const CHAPTERS_UNDER_H = 420;
const chapterAt = (c: FilmChapter) => c.from + Math.min(1, Math.max(0, (c.to - c.from) / 2));
const still = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Its chapters in the column beside it, as YouTube's "In this video" opens beside its player (the chapter by the time
 * pressed, or 查看全部): as tall as the film, each its frame, its name and when it starts; the one playing marked and
 * kept in sight in the list; one pressed plays from there. Closed by its ×.
 */
function ChaptersPanel({ chapters, frames, pictured = true, playing, onPick, onClose, height, under = false }: {
  chapters: readonly FilmChapter[]; frames?: FilmFrames | undefined;
  /** its pictures drawn (else their places, blank, until the film has started: FilmPage `begun`) */
  pictured?: boolean; playing: FilmChapter | null; onPick: (at: number) => void; onClose: () => void; height: number | null;
  /** under the film (no column beside it) rather than beside it */
  under?: boolean;
}) {
  const t = useT();
  const list = React.useRef<HTMLOListElement>(null);
  const at = playing?.from;
  React.useEffect(() => {
    const el = list.current;
    const row = at === undefined ? null : el?.querySelector<HTMLElement>(`[data-film-panel-chapter="${at}"]`);
    if (!el || !row) return;
    if (row.offsetTop < el.scrollTop || row.offsetTop + row.offsetHeight > el.scrollTop + el.clientHeight) el.scrollTo({ top: Math.max(0, row.offsetTop - 8), behavior: still() ? 'auto' : 'smooth' });
  }, [at]);
  const scale = frames ? Math.min(PANEL_W / frames.width, PANEL_H / frames.height) : 1;
  return (
    <section className={styles.panel} style={height ? { height } : undefined} aria-label={t('film.chapters')} data-film-chapters-panel="" data-under={under || undefined}>
      <header className={styles.panelHead}>
        <h2>{t('film.chapters')}<small>{chapters.length}</small></h2>
        <button type="button" className={styles.panelClose} onClick={onClose} aria-label={t('works.close')} title={t('works.close')}><X size={20} aria-hidden /></button>
      </header>
      <ol ref={list} className={styles.panelList}>
        {chapters.map((c, i) => (
          <li key={`${c.from}-${c.title}`} data-film-panel-chapter={c.from}>
            <button type="button" className={styles.panelRow} aria-current={playing && playing.from === c.from ? 'true' : undefined} onClick={() => onPick(c.from)}>
              <span className={styles.panelPicture}>{frames ? <i style={pictured ? frameStyle(frames, chapterAt(c), scale) : { ...frameStyle(frames, chapterAt(c), scale), backgroundImage: 'none' }} /> : <em>{String(i + 1).padStart(2, '0')}</em>}</span>
              <span className={styles.panelWords}><b>{c.title}</b><time>{timeOf(c.from)}</time></span>
            </button>
          </li>
        ))}
      </ol>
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
  /** `readme` undefined: the 说明 the Community has (a film edited with no project, whose README.md stays as listed) */
  pending?: { banner: React.ReactNode; readme?: { body: string; picture: (path: string) => string | null } | null | undefined } | undefined;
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
  /* its plays counted as YouTube counts a view (lib/community-views) */
  const plays = useFilmPlays(entry);
  /* the chapters' pictures (its frames, one picture of them all) asked for once the film has started, or after two
     seconds: before, they would share the connection with the film's first piece (lib/film-stream) */
  const [begun, setBegun] = React.useState(false);
  React.useEffect(() => {
    setBegun(false);
    const late = window.setTimeout(() => setBegun(true), 2000);
    return () => window.clearTimeout(late);
  }, [film.id]);

  const own = Boolean(me && owner && me.toLowerCase() === owner.toLowerCase());
  const official = byOpenFilm(owner);
  const shownName = profile?.displayName || (official ? 'OpenFilm' : makerName(owner));
  const title = film.title;
  const poster = film.picture ?? film.poster;
  const kind = kindOf(film.category);
  const length = lengthOf(film.duration);
  /* its 说明 in the person's language when it was written in it too, else its own; the person may read either */
  const [readmeIn, setReadmeIn] = React.useState<string | null>(language);
  const { readme, reading, more: readmeMore } = useFilmReadme(film.id, film.title, film.videoOnly ? null : pending?.readme, readmeIn, film.readme);

  /* what plugins kept of it beside its pages (a board it was made on), each drawn by the plugin whose workbench opens that file */
  const plugins = usePlugins();
  const [kept, setKept] = React.useState<readonly ExampleKept[] | undefined>(undefined);
  React.useEffect(() => {
    let live = true;
    setKept(undefined);
    if (film.videoOnly) return undefined;
    sourcesApi.exampleKept(film.id).then((list) => { if (live) setKept(list); }, () => { if (live) setKept([]); });
    return () => { live = false; };
  }, [film.id, film.videoOnly]);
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

  /* its description folded to its first lines, faded, Show more under it while there is more (River, 2026-12-06: the new
     Show more was worse than the old one, which held the text too): the box as it was before 6a095260f. Folded only when what is cut is
     more than a couple of lines (one that nearly fits is shown whole), measured on its words as they are, not on the
     cut box, so pictures that come in later fold it too (River, 2026-12-06: "还没展开说明等按钮"); while folded the
     whole of it opens it, as YouTube's box does. */
  const [folded, setFolded] = React.useState(true);
  const [foldable, setFoldable] = React.useState(false);
  const aboutBox = React.useRef<HTMLElement>(null);
  const readmeWords = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => { setFolded(true); }, [film.id]);
  React.useLayoutEffect(() => {
    const words = readmeWords.current;
    if (!words) { setFoldable(false); return undefined; }
    const measure = () => setFoldable(words.offsetHeight > README_FOLDED + 48);
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(words);
    return () => seen.disconnect();
  }, [readme]);
  const shut = folded && foldable;
  const fold = (next: boolean) => {
    setFolded(next);
    /* folded again from far down: back to where the box starts, not left below it */
    const box = aboutBox.current, root = scroller.current;
    if (next && box && root && box.getBoundingClientRect().top < root.getBoundingClientRect().top + 64) {
      root.scrollTo({ top: root.scrollTop + box.getBoundingClientRect().top - root.getBoundingClientRect().top - 72 });
    }
  };
  /* its chapters in the column beside it (ChaptersPanel), as tall as the film, while there is a column beside it */
  const [panel, setPanel] = React.useState(false);
  /* the collection beside it (one it is in: the one the person plays, else the one changed last), and the next film of
     it over this one when it ends while the person plays that collection (library/FilmCollections) */
  const collections = useCollections();
  const playingNow = usePlaying();
  const held = collectionFor(collections, film, playingNow);
  const [ending, setEnding] = React.useState<FilmExample | null>(null);
  React.useEffect(() => { setEnding(null); }, [film.id]);
  const nextFilm = React.useMemo(() => {
    if (!held || playingNow?.id !== held.collection.id || !playingNow.autoplay) return null;
    const known = new Map(films.map((f) => [entryOfFilm(f), f]));
    const next = nextIn(held.order.filter((e) => known.has(e)), entryOfFilm(film), playingNow.loop);
    return next && next !== entryOfFilm(film) ? known.get(next) ?? null : null;
  }, [held, playingNow, films, film]);
  React.useEffect(() => { setPanel(false); }, [film.id]);
  const stage = React.useRef<HTMLDivElement>(null);
  const [stageHeight, setStageHeight] = React.useState<number | null>(null);
  const [beside, setBeside] = React.useState(true);
  React.useLayoutEffect(() => {
    const el = stage.current, page = scroller.current;
    if (!el || !page) return undefined;
    const measure = () => { setStageHeight(Math.round(el.getBoundingClientRect().height)); setBeside(page.clientWidth >= BESIDE_MIN); };
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    seen.observe(page);
    return () => seen.disconnect();
  }, []);
  /* opened from the player's chapter: beside it, or under it when the page has no column beside */
  const chaptersOpen = chapters.length > 1 ? () => setPanel(true) : undefined;

  const [menu, setMenu] = React.useState<{ kind: 'ask' | 'share' | 'more'; x: number; y: number; top: number } | null>(null);
  const [reporting, setReporting] = React.useState(false);
  const liked = entry ? social.liked.has(entry) : false;
  const saved = entry ? social.saved.includes(entry) : false;
  const counts = entry ? social.counts[entry] : undefined;
  const act = (run: () => Promise<void>) => { void run().catch((e: unknown) => toast.showError(said(e))); };
  const link = entry ? workUrl(entry) : film.url;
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

  const menuItems: ContextMenuEntry[] = menu?.kind === 'ask' ? [
    ...(onReference ? [
      { id: 'refer', label: t('film.referWhole'), note: t('film.referWholeNote'), icon: <Clapperboard size={16} aria-hidden />, onSelect: () => onReference(film, null) },
      ...(chapter?.title ? [{ id: 'refer-part', label: t('film.referPart').replace('{name}', chapter.title), note: t('film.referPartNote').replace('{from}', timeOf(chapter.from)).replace('{to}', timeOf(chapter.to)), icon: <Scissors size={16} aria-hidden />,
        onSelect: () => onReference(film, { from: chapter.from, to: chapter.to, segment: chapter.title }) }] : []),
    ] : []),
    ...(onExplain ? [{ id: 'rule-ask', separator: true as const }, { id: 'explain', label: t('film.explain'), icon: <MessageCircleQuestion size={16} aria-hidden />, disabled: kept === undefined, onSelect: () => onExplain(film, kept ?? []) }] : []),
  ] : menu?.kind === 'more' ? [
    ...(own && entry ? [{ id: 'manage', label: t('ownWork.manage'), icon: <LayoutGrid size={16} aria-hidden />, onSelect: () => showPluginsLine('publish', entry) }] : []),
    ...(onUseKept ? views.map((v) => ({ id: `kept-${v.plugin}`, label: t('gallery.useKept').replace('{name}', v.title), icon: <Workflow size={16} aria-hidden />, onSelect: () => onUseKept(film, v) })) : []),
    ...(reportable ? [{ id: 'rule-more', separator: true as const }, { id: 'report', label: t('report.title'), icon: <Flag size={16} aria-hidden />, onSelect: () => setReporting(true) }] : []),
  ] : [];
  const hasMore = Boolean((own && entry) || (onUseKept && views.length) || reportable);
  const canAsk = !film.videoOnly && Boolean(onReference || onExplain);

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
      {!film.videoOnly ? <button type="button" onClick={remix}><CopyPlus size={14} aria-hidden />{t('film.remix')}</button> : null}
    </>
  );
  const avatar = (size: number) => <MakerPicture name={owner} size={size} avatar={profile?.avatar ?? null} fallback={<MakerMark name={owner} size={size} />} />;
  const likeButton = (small = false) => (
    <button type="button" className={`${styles.pill} ${liked ? styles.liked : ''}`} aria-pressed={liked} onClick={() => entry && act(() => setLiked(entry, !liked))}
      title={t(liked ? 'social.liked' : 'social.like')} aria-label={t(liked ? 'social.liked' : 'social.like')} data-film-like={liked ? 'on' : 'off'} data-small={small || undefined}>
      <Heart size={17} strokeWidth={2} fill={liked ? 'currentColor' : 'none'} aria-hidden />{counts?.likes ? compactCount(counts.likes, language) : null}
    </button>
  );
  /* its first line: how many times it was played, when it was published, how many made it their own; then what it
     is, how long, what is spoken, its licence */
  const played = counts?.views;
  const headline = [
    played != null ? t('film.viewCount').replace('{n}', compactCount(played, language)) : null,
    publicationDay(film.at, language),
    !film.videoOnly && counts?.remixes ? t('film.remixes').replace('{n}', counts.remixes.toLocaleString(language)) : null,
  ].filter(Boolean);
  const spoken = film.spoken === 'none' ? t('film.noDialogue') : spokenName(film.spoken, language);
  const facts = [film.videoOnly ? t('film.videoOnly') : null, kind, length, spoken ? (film.spoken === 'none' ? spoken : t('film.spoken').replace('{language}', spoken)) : null, 'CC BY 4.0'].filter(Boolean);

  return (
    <div ref={scroller} className={styles.page} data-community-scroll="" data-film-page={film.id} data-community-example-page={film.id}>
      <div className={styles.bar} data-shown={barShown || undefined} aria-hidden={!barShown}>
        <div className={styles.barInner}>
          {poster ? <img className={styles.barPicture} src={poster} alt="" /> : null}
          <span className={styles.barWords}><b>{title}</b><span>{shownName}</span></span>
          <span className={styles.barActs}>
            {!film.videoOnly ? <button type="button" className={`${styles.pill} ${styles.primary}`} onClick={remix} tabIndex={barShown ? 0 : -1}><CopyPlus size={16} aria-hidden />{t('film.remix')}</button> : null}
            {entry ? likeButton(true) : null}
          </span>
        </div>
      </div>

      <div className={styles.layout}>
        <main className={styles.main}>
          {pending ? pending.banner : null}
          {onBack ? <button type="button" className={styles.back} onClick={onBack}><ArrowLeft size={15} aria-hidden />{t('gallery.back')}</button> : null}
          <div ref={stage} className={styles.stage}>
            <FilmPlayer ref={player} src={playable} poster={poster} duration={film.duration} chapters={chapters} label={title}
              top={switcher} empty={empty} onChapter={setChapter} frames={film.playback?.frames} onStart={() => { setBegun(true); plays.start(); }} onStop={plays.stop} onChapters={chaptersOpen}
              onEnded={nextFilm ? () => setEnding(nextFilm) : undefined} />
            {ending && held ? <UpNextCountdown key={ending.id} film={ending} onCancel={() => setEnding(null)} onPlay={() => { setEnding(null); playCollection(held.collection, entryOfFilm(ending)); }} /> : null}
            {shownKept ? (
              <div className={styles.board} data-film-board={shownKept.plugin}>
                <FilePreview path={shownKept.path} content={shownKept.content} fileUrl={fileUrl} />
                <div className={styles.boardTop}>{switcher}</div>
              </div>
            ) : null}
          </div>

          {panel && chaptersOpen && !beside ? <ChaptersPanel chapters={chapters} frames={film.playback?.frames} pictured={begun} playing={chapter} onPick={seekTo} onClose={() => setPanel(false)} height={CHAPTERS_UNDER_H} under /> : null}
          <h1 className={styles.title}><SaidIn words={film.words} field="title" text={film.title} /></h1>
          <div className={styles.byline}>
            {owner ? (
              <button type="button" className={styles.who} onClick={() => showPluginsLine(`author:${owner.toLowerCase()}`)} data-film-author={owner}>
                {avatar(40)}
                <span className={styles.whoWords}>
                  <span className={styles.whoName}>{shownName}</span>
                  <span className={styles.whoMeta}>{profile?.followers != null ? t(profile.followers === 1 ? 'communityHome.followersOne' : 'communityHome.followersMany').replace('{n}', compactCount(profile.followers, language)) : `@${owner}`}</span>
                </span>
              </button>
            ) : null}
            {owner ? <FollowButton name={owner} say={toast.show} /> : null}
            <div ref={actions} className={styles.acts} data-film-actions="">
              {!film.videoOnly ? <button type="button" className={`${styles.pill} ${styles.primary}`} onClick={remix} title={t('film.remixHow')} data-film-start=""><CopyPlus size={16} aria-hidden />{t('film.remix')}</button> : null}
              {canAsk ? (
                <button type="button" className={styles.pill} onClick={(e) => openMenu('ask', e)} aria-haspopup="menu" aria-expanded={menu?.kind === 'ask'} data-film-ask="">
                  <MessageSquareText size={16} aria-hidden />{t('film.askAi')}<ChevronDown size={14} aria-hidden />
                </button>
              ) : null}
              {entry ? (
                <>
                  {likeButton()}
                  <button type="button" className={`${styles.pill} ${styles.square} ${saved ? styles.saved : ''}`} aria-pressed={saved} onClick={() => act(() => setSaved(entry, !saved))}
                    title={t(saved ? 'social.saved' : 'social.save')} aria-label={t(saved ? 'social.saved' : 'social.save')} data-film-save={saved ? 'on' : 'off'}>
                    <Bookmark size={17} strokeWidth={2} fill={saved ? 'currentColor' : 'none'} aria-hidden />
                  </button>
                </>
              ) : null}
              <ShareButton url={link} title={title} size="lg" data="film" />
              {hasMore ? (
                <button type="button" className={`${styles.pill} ${styles.square}`} onClick={(e) => openMenu('more', e)} aria-label={t('communityHome.more')} title={t('communityHome.more')} aria-haspopup="menu" aria-expanded={menu?.kind === 'more'} data-film-more="">
                  <Ellipsis size={17} aria-hidden />
                </button>
              ) : null}
            </div>
          </div>

          <section ref={aboutBox} className={styles.about} data-film-about="" data-shut={shut || undefined}
            onClick={shut ? (e) => { if (!(e.target as Element).closest('button, a, input, [role="button"]')) setFolded(false); } : undefined}>
            {headline.length || facts.length ? (
              <p className={styles.stats}>
                {headline.map((w) => <b key={w}>{w}</b>)}
                {facts.map((f) => <span key={f}>{f}</span>)}
              </p>
            ) : null}
            {film.description ? <p className={styles.description}><SaidIn words={film.words} field="description" text={film.description} /></p> : null}
            {film.tags?.length ? <p className={styles.tags} data-film-tags="">{film.tags.map((tag) => <span key={tag} data-film-tag="">#{tag}</span>)}</p> : null}
            {/* the models it was made with, each the way to the films made with it (not yet listed: only named) */}
            {film.models?.length ? (
              <p className={styles.models} data-film-models="">
                <span className={styles.modelsName}>{t('film.madeWith')}</span>
                {film.models.map((m) => (pending
                  ? <span key={m} className={styles.model} data-film-model={m}><ModelMark name={m} size={14} />{m}</span>
                  : <button key={m} type="button" className={styles.model} title={t('film.madeWithFind').replace('{model}', m)} data-film-model={m}
                    onClick={() => { askFilmsMadeWith(m); showPluginsLine('examples'); }}><ModelMark name={m} size={14} />{m}</button>))}
              </p>
            ) : null}
            {/* what it loads from other sites as it plays, so whoever makes it their own knows what the network is for */}
            {film.network?.length ? (
              <p className={styles.network} data-film-network="">
                {t('film.remixNetwork').replace('{libs}', () => librariesSaid(film.network ?? [], { lib: t('filmPublish.networkLib'), site: t('filmPublish.networkSite') }, language))}
              </p>
            ) : null}
            {/* the article it was written up in: in sight folded or not, the one way on from the box (lib/film-readme) */}
            {readme?.post ? <div className={styles.readmeArticle}><PostLinkCard post={readme.post} /></div> : null}
            {readme?.blocks.length ? (
              <>
                {readme.languages.length ? (
                  <p className={styles.readmeLanguages} data-film-readme-languages="">
                    {[...readme.languages.map((l) => ({ code: l as string | null, name: spokenName(l, language) ?? l })), { code: null, name: t('film.readmeOriginal') }].map((v) => (
                      <button key={v.code ?? 'own'} type="button" aria-pressed={(readme.language ?? null) === v.code} onClick={() => setReadmeIn(v.code)}>{v.name}</button>
                    ))}
                  </p>
                ) : null}
                <div className={styles.readme} data-folded={shut || undefined} data-film-readme="">
                  <div ref={readmeWords}><ArticleBody blocks={readme.blocks} picture={readme.picture} /></div>
                </div>
                {/* opened out before the rest of it is read: the lines it will be in */}
                {readmeMore && !shut ? <div className={styles.readmeReading} aria-hidden data-film-readme-reading=""><i /><i /><i /></div> : null}
                {foldable ? (
                  <button type="button" className={styles.toggle} onClick={() => fold(!folded)} aria-expanded={!folded} data-film-readme-toggle="">
                    {folded ? t('film.showMore') : t('film.showLess')}{folded ? <ChevronDown size={15} aria-hidden /> : <ChevronUp size={15} aria-hidden />}
                  </button>
                ) : null}
              </>
            ) : reading ? (
              /* its 说明 being read (the first time it is opened): the lines it will be in, still */
              <div className={styles.readmeReading} aria-hidden data-film-readme-reading=""><i /><i /><i /></div>
            ) : null}
          </section>

          {entry && !pending ? <div className={styles.comments}><CommentsSection entry={entry} op={owner} /></div> : null}
        </main>

        <aside className={styles.rail}>
          {panel && chaptersOpen && beside ? <ChaptersPanel chapters={chapters} frames={film.playback?.frames} pictured={begun} playing={chapter} onPick={seekTo} onClose={() => setPanel(false)} height={stageHeight} /> : null}
          {held ? <CollectionPanel collection={held.collection} order={held.order} film={film} films={films} now={playingNow} /> : null}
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
