/**
 * Writing an article (Write article in the Posts page's box, or Publish ▾ Post), laid out as it will be read (library/
 * ArticlePage; River, 2026-12-05: the cover at the top, in the reading page and here): its
 * cover at the top of the column (none yet, its place to add one: a press, or a picture dropped on it), a title, a line
 * of what it is about if they like, then its blocks (library/ArticleBlockEditor). A cover is a picture of the author's
 * own (picked, dropped or from a link: library/ArticleCoverPicker); one published with none is read as words. With no
 * line about it, its first words are its line. Previewed, who wrote it over its cover, as the post page has it.
 * A bar over it: whether the draft is kept and how many words it has, Drafts, Add a language (while it has only its
 * own), Import (Markdown, a web page, Word, Notion's export), Preview (the page as it will read) and Publish, the one
 * way out: a window over the page (closed by its × or Esc, nothing in it
 * lost) with the post as Posts will show it, its cover, More options (the language it is written in, its other
 * languages, tags, licence, what changed); the kind of post and an optional film, the word that it is the author's (said once, then
 * remembered), what still stops it in one line, and Publish; on its way, how far it is. Published, the page becomes
 * the article's own.
 *
 * The draft is kept on this computer as it is written; its pictures, clips and sounds are kept by Studio until it
 * is shared (`pictures/<sha256>.<ext>`, as the Community names them).
 *
 * An article is written in one language (its own, chosen in More options) and may come in others its author writes
 * too, as the Community keeps them (`translations`): once it has one, a tab each over its head, the original first,
 * Add a language after them. Each has its title and line, and its blocks when written (readers in that language read
 * the original's otherwise); its pictures are all of theirs together. A language is added written by the author or put
 * in it by their own agent from the original (lib/article-translate; then theirs to change), and taken away by its
 * tab's × (asked first when anything is written in it) (River, 2026-12-05: a language added could not be removed, and
 * the agent could translate it).
 *
 * Import opens a window saying what it takes (library/ArticleImportDialog), into the language being written.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Crop, Eye, FileText, FileUp, ImagePlus, Languages, Loader2, PenLine, Plus, Sparkles, Trash2, Upload, X } from 'lucide-react';
import { LANGUAGES, useLanguage, useT } from '@/i18n';
import { makerName } from '@/lib/library';
import { usePublicMaker } from '@/lib/community-profiles';
import { showPluginsLine } from '@/lib/plugins-window';
import { askPublishKind, takeAskedBoard } from '@/lib/community-share';
import { ago } from './CommunitySocial';
import { filmEntry, useFilms } from '@/lib/film-pages';
import { ARTICLE_TYPES, articleAgain, postKind, refreshArticles, tutorialsApi, type ArticleType } from '@/lib/community-tutorials';
import { AUDIO_EXT, MEDIA_PATH, VIDEO_EXT, oversizedArticleVideo, articleSlug, docToMarkdown, mediaOf, plainText, type DocBlock } from '@/lib/article-doc';
import { importFile } from '@/lib/article-import';
import { translateArticle } from '@/lib/article-translate';
import { TranslateError } from '@/lib/community-tutorials';
import { ArticleImportDialog } from './ArticleImportDialog';
import { ConfirmDialog } from '../ConfirmDialog';
import { coverFile } from '@/lib/article-covers';
import { CoverPicker } from './ArticleCoverPicker';
import { ArticleCoverCrop, type CoverCrop } from './ArticleCoverCrop';
import { inCoverRange, shapeOfPicture, useCoverShape } from '@/lib/cover-shape';
import { useSaid, useSharing, useWho } from './CommunityShare';
import { LockedRows, PublishGo, PublishSteps, lockedWhile } from './PublishProgress';
import { ensureOwnProfile } from '@/lib/community-start';
import { askSignIn } from '@/lib/sign-in-gate';
import { useOpenFilmAccount } from '@/lib/providers';
import { ArticleMark, nameIsHandle } from './ArticlesPage';
import { MakerMark } from './CommunityHome';
import { MakerPicture } from './WorkPage';
import { ContextMenu } from '../ContextMenu';
import { Choose } from './social/Choose';
import { Toast, useToast } from '../Toast';
import type { ArticleEditor } from './article-blocks';
import styles from './ArticleWritePage.module.css';

import { ArticleBlockEditor } from './article-block-editor-load';

/** An article being written, as this computer keeps it. */
interface ArticleDraft {
  /** its name in the Community once it was shared (its next version keeps it) */
  name: string | null;
  title: string; about: string; type: ArticleType; film?: string; tags: string; license: 'CC0-1.0' | 'CC-BY-4.0';
  /** its cover, `pictures/<sha256>.jpg`; none: a post of words only */
  cover: string | null;
  /** the default cover it is (lib/article-covers), when it is one */
  coverStyle?: string | null;
  /** the whole picture its cover was framed from (library/ArticleCoverCrop), and the part of it framed, to frame again */
  coverFrom?: string | null;
  coverCrop?: CoverCrop | null;
  blocks: DocBlock[];
  /** the language it is written in (none yet: the person's own) */
  language?: string | null;
  /** the same article in other languages its author writes, by language */
  versions?: Record<string, ArticleVersion>;
  /** what changed, said with a listed one's next version */
  notes?: string;
}
/** The article in another language: its title, its line, its blocks (none: its readers there read the original's). */
interface ArticleVersion { title: string; about: string; blocks: DocBlock[] }
const EMPTY: ArticleDraft = { name: null, title: '', about: '', type: 'discussion', tags: '', license: 'CC0-1.0', cover: null, coverStyle: null, blocks: [] };
/** A post's first words, as its line when it has none (at most 200 characters, cut at a word). */
export function excerptOf(words: string): string {
  const flat = words.replace(/\s+/g, ' ').trim();
  if (flat.length <= 200) return flat;
  const cut = flat.slice(0, 200);
  const at = cut.lastIndexOf(' ');
  return `${(at > 120 ? cut.slice(0, at) : cut).replace(/[\s,，、.。;；:：]+$/, '')}…`;
}
/* that what is published is the author's to share, said once on this computer and remembered */
const AGREED_AT = 'openfilm.post-agreed';
const CJK = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]/g;
/** How many words a text has, as editors count them: each character of a language written without spaces, each word of the others. */
export function wordCount(text: string): number {
  return (text.match(CJK)?.length ?? 0) + (text.replace(CJK, ' ').match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu)?.length ?? 0);
}
/* a language by its own name */
const nameOf = (code: string) => LANGUAGES.find((l) => l.code === code)?.name ?? code;

/* the draft, kept on this computer until it is published, with no time limit: writing is only ever here (nothing of
   it reaches OpenFilm's service before Publish); the share drafts' place, kept a week, read once and let go. A listed
   article's next version has a draft of its own (`:<owner>/<name>`), so writing it never takes a new one's place. */
const DRAFT_AT = 'openfilm.article-draft';
const OLD_DRAFT_AT = 'openfilm.share-draft:article';
const draftAt = (of: string | null) => (of ? `${DRAFT_AT}:${of}` : DRAFT_AT);
function readDraft(of: string | null): Partial<ArticleDraft> | null {
  try {
    const raw = JSON.parse(localStorage.getItem(draftAt(of)) ?? (of ? null : localStorage.getItem(OLD_DRAFT_AT)) ?? 'null') as unknown;
    if (!raw || typeof raw !== 'object') return null;
    return ('value' in raw && 'at' in raw ? (raw as { value: Partial<ArticleDraft> }).value : raw) as Partial<ArticleDraft>;
  } catch { return null; }
}
function keepDraft(of: string | null, draft: ArticleDraft) {
  try { localStorage.setItem(draftAt(of), JSON.stringify(draft)); if (!of) localStorage.removeItem(OLD_DRAFT_AT); } catch { /* storage full or off: not kept */ }
}
function clearDraft(of: string | null) {
  try { localStorage.removeItem(draftAt(of)); if (!of) localStorage.removeItem(OLD_DRAFT_AT); } catch { /* off */ }
}

/* new posts' drafts: each 发帖 starts a new one, and those written before wait in the Drafts
   menu, the latest first (twenty at most). The one draft kept before there were many is the first of them. */
const DRAFTS_AT = 'openfilm.post-drafts';
interface KeptDraft { id: string; at: number; draft: Partial<ArticleDraft> }
/* whether a draft has anything in it worth keeping */
const written = (d: Partial<ArticleDraft>) => Boolean(d.title?.trim() || d.about?.trim() || d.cover || (d.blocks?.length && (plainText(d.blocks).trim() || mediaOf(d.blocks).length)));
export function readDrafts(): KeptDraft[] {
  let list: KeptDraft[] = [];
  try {
    const raw = JSON.parse(localStorage.getItem(DRAFTS_AT) ?? '[]') as unknown;
    if (Array.isArray(raw)) list = raw.filter((d): d is KeptDraft => Boolean(d && typeof d === 'object' && typeof (d as KeptDraft).id === 'string' && (d as KeptDraft).draft));
    /* the one draft of before: the first of the list, its place freed */
    const earlier = readDraft(null);
    if (earlier && written(earlier) && !list.some((d) => d.id === 'd-earlier')) list = [{ id: 'd-earlier', at: Date.now(), draft: earlier }, ...list];
    if (earlier) { localStorage.setItem(DRAFTS_AT, JSON.stringify(list)); clearDraft(null); }
  } catch { /* storage off */ }
  return list.sort((a, b) => b.at - a.at);
}
function keepPostDraft(id: string, draft: ArticleDraft) {
  try { localStorage.setItem(DRAFTS_AT, JSON.stringify([{ id, at: Date.now(), draft }, ...readDrafts().filter((d) => d.id !== id)].slice(0, 20))); } catch { /* full or off */ }
}
export function dropPostDraft(id: string) {
  try { localStorage.setItem(DRAFTS_AT, JSON.stringify(readDrafts().filter((d) => d.id !== id))); } catch { /* off */ }
}

/** Where a medium the article names is shown from while it is written: Studio's copy of it. */
export function draftMediaUrl(path: string): string {
  const m = MEDIA_PATH.exec(path);
  if (!m) return path;
  return m[2] === 'jpg' ? tutorialsApi.pictureUrl(m[1]!) : tutorialsApi.mediaUrl(m[1]!, m[2]!);
}

/** A picture, clip or sound put into the article, kept by Studio: → what the article names it by. */
export async function keepArticleMedia(file: File): Promise<string> {
  if (oversizedArticleVideo(file)) throw new RangeError('article-video');
  if (file.type.startsWith('video/') || VIDEO_EXT.test(file.name) || file.type.startsWith('audio/') || AUDIO_EXT.test(file.name)) {
    const kept = await tutorialsApi.keepMedia(file);
    return `pictures/${kept.id}.${kept.ext}`;
  }
  if (!file.type.startsWith('image/') && !/\.(png|jpe?g|gif|webp|heic|avif|bmp)$/i.test(file.name)) throw new Error('kind');
  return `pictures/${(await tutorialsApi.keepPicture(file)).id}.jpg`;
}

/** Words in a box that grows with them: a title or a line. */
function Words({ value, onChange, placeholder, className, max, onEnter }: { value: string; onChange: (v: string) => void; placeholder: string; className: string; max: number; onEnter?: () => void }) {
  const ref = React.useRef<HTMLTextAreaElement>(null);
  React.useLayoutEffect(() => { const el = ref.current; if (el) { el.style.height = '0px'; el.style.height = `${el.scrollHeight}px`; } }, [value]);
  return (
    <textarea ref={ref} rows={1} className={className} value={value} placeholder={placeholder} maxLength={max} spellCheck
      onChange={(e) => onChange(e.target.value.replace(/\n/g, ' '))}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onEnter?.(); } }} />
  );
}

/**
 * `of`: one of the person's listed articles (`<owner>/<name>`), its next version written: opened as it was published
 * (lib/community-tutorials articleAgain: its blocks, cover, media and other languages kept here again), or as its own
 * draft left it.
 */
export function ArticleWritePage({ of = null, start = null }: { of?: string | null; /** the write line's sub: `draft:<id>` takes that draft up again; anything else, a new post */ start?: string | null } = {}) {
  const t = useT();
  const language = useLanguage();
  const toast = useToast();
  const said = useSaid();
  const you = useWho();
  const { own: account } = useOpenFilmAccount();
  /* which draft this is: a listed one's next version has its own; a new post a new one, or one taken up again */
  const [draftId] = React.useState<string | null>(() => {
    if (of) return null;
    const again = /^draft:(.+)$/.exec(start ?? '')?.[1];
    return again && readDrafts().some((d) => d.id === again) ? again : `d-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  });
  /* its place: a listed post's next version, else this draft (the sidebar's card comes back to it) */
  const sharing = useSharing(said, of ? { line: `write:${of}` } : { line: 'write', sub: `draft:${draftId}` });
  /* a new post asked for in a board (the Posts page with one chosen) is written in it */
  const [w, setW] = React.useState<ArticleDraft>(() => {
    if (of) return { ...EMPTY, ...(readDraft(of) ?? {}) };
    const kept = readDrafts().find((d) => d.id === draftId)?.draft;
    if (kept) { takeAskedBoard(); return { ...EMPTY, ...kept }; }
    const asked = takeAskedBoard();
    return asked && (ARTICLE_TYPES as readonly string[]).includes(asked) ? { ...EMPTY, type: asked as ArticleType } : { ...EMPTY };
  });
  /* the person's other drafts, for the Drafts menu */
  const [drafts, setDrafts] = React.useState<KeptDraft[]>(() => (of ? [] : readDrafts()));
  const [draftsMenu, setDraftsMenu] = React.useState<{ x: number; y: number } | null>(null);
  const set = (patch: Partial<ArticleDraft>) => setW((now) => ({ ...now, ...patch }));
  /* a listed one's next version with no draft of it here yet: read as it was published first (failed: tried again) */
  const [opening, setOpening] = React.useState<'reading' | 'failed' | null>(() => (of && !readDraft(of) ? 'reading' : null));
  const [savedAt, setSavedAt] = React.useState<number | null>(null);
  React.useEffect(() => {
    if (opening) return undefined;
    const id = window.setTimeout(() => {
      if (of) { keepDraft(of, w); setSavedAt(Date.now()); }
      /* a new post is kept once it has something in it, so opening 发帖 and leaving keeps no empty draft */
      else if (draftId && written(w)) { keepPostDraft(draftId, w); setSavedAt(Date.now()); }
    }, 400);
    return () => window.clearTimeout(id);
  }, [w, opening]); // eslint-disable-line react-hooks/exhaustive-deps
  const [preview, setPreview] = React.useState(false);
  /* the publish window, and its More options */
  const [dialog, setDialog] = React.useState(false);
  const [more, setMore] = React.useState(false);
  /* its share on its way or failed (found again as the page opened): the window shows its steps */
  React.useEffect(() => { if (sharing.busy || sharing.failed) setDialog(true); }, [sharing.busy, sharing.failed]);
  /* Esc closes it (nothing in it is lost: all of it is the draft's) and only it, not the page under it, unless a menu,
     the cover picker or the sign-in window over it has it */
  React.useEffect(() => {
    if (!dialog) return undefined;
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('[data-cover-picker], .of-menu, [data-sign-in-ask]')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setDialog(false);
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [dialog]);
  /* the language being written: its own (null), or one of its other versions */
  const [editing, setEditing] = React.useState<string | null>(null);
  const [langMenu, setLangMenu] = React.useState<{ x: number; y: number } | null>(null);
  const writtenIn = w.language ?? language;
  const versions = w.versions ?? {};
  const at = editing && editing !== writtenIn && versions[editing] ? editing : null;
  const cur: ArticleVersion = at ? versions[at]! : { title: w.title, about: w.about, blocks: w.blocks };
  const setCur = (patch: Partial<ArticleVersion>) => (at ? setW((now) => ({ ...now, versions: { ...now.versions, [at]: { ...(now.versions?.[at] ?? cur), ...patch } } })) : set(patch));
  const writeIn = (code: string | null) => { setEditing(code); setRound((n) => n + 1); };
  const removeLanguage = (code: string) => {
    if (translating?.code === code) translating.stop.abort();
    setW((now) => { const next = { ...now.versions }; delete next[code]; return { ...now, versions: next }; });
    if (at === code) writeIn(null);
  };
  const addable = LANGUAGES.map((l) => l.code as string).filter((c) => c !== writtenIn && !versions[c]);
  /* a language put in by the person's own agent from the original: its title and line where none is written yet, its
     blocks (it is offered only while it has none); the page held still meanwhile, how far it is and Stop in the bar */
  const [translating, setTranslating] = React.useState<{ code: string; done: number; all: number; stop: AbortController } | null>(null);
  const originalWritten = Boolean(w.title.trim() || plainText(w.blocks).trim());
  const translateInto = (code: string) => {
    if (translating || !originalWritten) return;
    const stop = new AbortController();
    setTranslating({ code, done: 0, all: 1, stop });
    const parse = (markdown: string) => editor.current?.tryParseMarkdownToBlocks(markdown) ?? [];
    void translateArticle({ title: w.title, about: w.about, blocks: w.blocks }, code, parse, {
      signal: stop.signal,
      onProgress: (done, all) => setTranslating((now) => (now?.stop === stop ? { ...now, done, all } : now)),
    }).then((got) => {
      setW((now) => {
        const was = now.versions?.[code];
        if (!was) return now;
        return { ...now, versions: { ...now.versions, [code]: { title: was.title.trim() ? was.title : got.title.slice(0, 80), about: was.about.trim() ? was.about : got.about.slice(0, 300), blocks: was.blocks.length ? was.blocks : got.blocks } } };
      });
      setEditing(code);
      setRound((n) => n + 1);
      toast.show(t('articleEditor.translatedInto').replace('{lang}', nameOf(code)));
    }, (e: unknown) => {
      if (stop.signal.aborted) return;
      toast.showError(e instanceof TranslateError && e.code === 'no-translator' ? t('articles.translateNoAgent') : t('articles.translateFailed'));
    }).finally(() => setTranslating((now) => (now?.stop === stop ? null : now)));
  };
  const addLanguage = (code: string, byAgent: boolean) => {
    setW((now) => ({ ...now, versions: { ...now.versions, [code]: { title: '', about: '', blocks: [] } } }));
    writeIn(code);
    if (byAgent) translateInto(code);
  };
  /* a language to take away with something written in it: asked first */
  const [dropping, setDropping] = React.useState<string | null>(null);
  const askRemove = (code: string) => {
    const v = versions[code];
    if (!v || (!v.title.trim() && !v.about.trim() && !plainText(v.blocks).trim() && !mediaOf(v.blocks).length)) removeLanguage(code);
    else setDropping(code);
  };
  const [agreed, setAgreedNow] = React.useState(() => { try { return localStorage.getItem(AGREED_AT) === '1'; } catch { return false; } });
  const setAgreed = (on: boolean) => { setAgreedNow(on); try { if (on) localStorage.setItem(AGREED_AT, '1'); else localStorage.removeItem(AGREED_AT); } catch { /* off */ } };
  const [importing, setImporting] = React.useState(false);
  const [coverBusy, setCoverBusy] = React.useState(false);
  /* the editor's blocks and itself (for imports); a fresh one after an import or a preview */
  const editor = React.useRef<ArticleEditor | null>(null);
  const [round, setRound] = React.useState(0);
  React.useEffect(() => {
    if (opening !== 'reading' || !of) return undefined;
    let live = true;
    const [owner = '', name = ''] = of.split('/');
    void articleAgain(owner, name).then((draft) => {
      if (!live) return;
      setW({ ...EMPTY, ...(draft as Partial<ArticleDraft>), name });
      setRound((n) => n + 1);
      setOpening(null);
    }, () => { if (live) setOpening('failed'); });
    return () => { live = false; };
  }, [opening, of]);
  const me = you.who?.profile?.name ?? null;
  const films = useFilms(dialog && (w.type === 'review' || w.type === 'making-of') ? undefined : null);
  const entries = new Map((films ?? []).flatMap(film => {
    const id = filmEntry(film);
    if (!id || (w.type === 'making-of' && film.owner !== me)) return [];
    return [[id, film.title + ' · @' + film.owner] as const];
  }));
  if (w.film && !entries.has(w.film)) entries.set(w.film, w.film.replace(/^example:/, '@'));
  /* signed in with no Community page yet: one made for them (a name of OpenFilm's picking, theirs to change), once */
  const [making, setMaking] = React.useState(false);
  const madeOnce = React.useRef(false);
  React.useEffect(() => {
    if (!you.who?.signedIn || you.who.profile || madeOnce.current) return;
    madeOnce.current = true;
    setMaking(true);
    void ensureOwnProfile(account?.profile).then(() => you.read()).finally(() => setMaking(false));
  }, [you.who]); // eslint-disable-line react-hooks/exhaustive-deps
  /* signed out since it was opened (Publish ▾ asks first): the sign-in window, the publish window again once they are */
  const signIn = () => askSignIn('publish', { then: () => { you.read(); setDialog(true); } });
  const profile = usePublicMaker(me ?? '');

  const showUploadError = toast.showError;
  const upload = React.useCallback(async (file: File) => {
    try { return await keepArticleMedia(file); }
    catch (e) {
      showUploadError(e instanceof RangeError && e.message === 'article-video'
        ? t('articleEditor.videoLarge').replace('{size}', `${Math.ceil(file.size / 1024 ** 2).toLocaleString(language)} MiB`)
        : e instanceof Error && e.message === 'kind' ? t('articleEditor.kindRefused') : t('articleEditor.uploadFailed'));
      throw e;
    }
  }, [language, t, showUploadError]);
  const resolve = React.useCallback(async (url: string) => draftMediaUrl(url), []);

  /* the cover: one of the defaults (kept as any picture is), a picture of one's own, or one from a link, each shown in
     its own shape (lib/cover-shape: River, 2026-12-05, covers not all of one shape); one wider than 5:2 or taller than
     4:5 is framed first (library/ArticleCoverCrop), the whole of it kept to frame it again */
  const [coverAt, setCoverAt] = React.useState<DOMRect | null>(null);
  /* a picture dragged over the cover's place */
  const [coverOver, setCoverOver] = React.useState(false);
  /* a picture being framed: the whole of it, and the part it was framed at before */
  const [framing, setFraming] = React.useState<{ from: string; crop: CoverCrop | null } | null>(null);
  /* a picture of one's own put on: as it is when its shape is in the range, else framed first */
  const putOn = async (kept: string) => {
    const shape = await shapeOfPicture(draftMediaUrl(kept)).catch(() => 16 / 9);
    if (inCoverRange(shape)) set({ cover: kept, coverStyle: null, coverFrom: null, coverCrop: null });
    else setFraming({ from: kept, crop: null });
  };
  const keepCover = async (file: File, style: string | null) => {
    setCoverBusy(true);
    try {
      const kept = `pictures/${(await tutorialsApi.keepPicture(file)).id}.jpg`;
      if (style) set({ cover: kept, coverStyle: style, coverFrom: null, coverCrop: null });
      else await putOn(kept);
    } finally { setCoverBusy(false); }
  };
  const putDefault = (id: string) => { void coverFile(id).then((file) => keepCover(file, id)).catch(() => toast.showError(t('articleEditor.uploadFailed'))); };
  const coverFromLink = async (url: string) => {
    setCoverBusy(true);
    try { await putOn(`pictures/${(await tutorialsApi.keepPictureFrom(url)).id}.jpg`); } finally { setCoverBusy(false); }
  };
  /* framed again: from the whole picture when it was framed here, else from the cover as it is */
  const adjustCover = () => { if (w.cover) setFraming(w.coverFrom ? { from: w.coverFrom, crop: w.coverCrop ?? null } : { from: w.cover, crop: null }); };
  /* the part framed made the cover, or (none made) the whole picture as it is */
  const framed = async (cover: Blob | null, crop: CoverCrop | null) => {
    const from = framing?.from;
    if (!from) return;
    try {
      if (cover && crop) set({ cover: `pictures/${(await tutorialsApi.keepPicture(cover)).id}.jpg`, coverStyle: null, coverFrom: from, coverCrop: crop });
      else set({ cover: from, coverStyle: null, coverFrom: null, coverCrop: null });
      setFraming(null);
    } catch { toast.showError(t('articleEditor.uploadFailed')); }
  };
  const coverShape = useCoverShape(w.cover ? draftMediaUrl(w.cover) : null);
  const noCover = () => set({ cover: null, coverStyle: null, coverFrom: null, coverCrop: null });
  const openCovers = (e: React.MouseEvent<HTMLElement>) => { const box = e.currentTarget.getBoundingClientRect(); setCoverAt((at) => (at ? null : box)); };

  /* a file brought in, into the language being written: an empty page becomes it, else it goes after what is written */
  const [importAsk, setImportAsk] = React.useState(false);
  const importOne = (file: File) => {
    const ed = editor.current;
    if (!ed || importing) return;
    const into = at;
    setImporting(true);
    void importFile(file, ed, (f) => keepArticleMedia(f), (url) => tutorialsApi.keepPictureFrom(url).then((r) => `pictures/${r.id}.jpg`)).then((got) => {
      setW((now) => {
        const was: ArticleVersion = into ? now.versions?.[into] ?? { title: '', about: '', blocks: [] } : { title: now.title, about: now.about, blocks: now.blocks };
        const empty = !plainText(was.blocks).trim() && !mediaOf(was.blocks).length;
        const next = { ...(got.title && !was.title.trim() ? { title: got.title.slice(0, 80) } : {}), blocks: empty ? got.blocks : [...was.blocks, ...got.blocks] };
        return into ? { ...now, versions: { ...now.versions, [into]: { ...was, ...next } } } : { ...now, ...next };
      });
      /* the editor, opened anew on them, makes their code blocks' languages its own (article-blocks withKnownLanguages) */
      setRound((n) => n + 1);
      setImportAsk(false);
      toast.show(got.missed ? t('articleEditor.importedMissed').replace('{n}', String(got.missed)) : t('articleEditor.imported'));
    }, () => toast.showError(t('articleEditor.importFailed'))).finally(() => setImporting(false));
  };

  /* what stops it from going out, the first said where Publish is */
  const body = React.useMemo(() => docToMarkdown(w.blocks), [w.blocks]);
  /* its pictures, clips and sounds: every language's together */
  const media = React.useMemo(() => [...new Set([w.blocks, ...Object.values(versions).map((v) => v.blocks)].flatMap((blocks) => mediaOf(blocks)))], [w.blocks, versions]);
  const foreign = media.filter((m) => !MEDIA_PATH.test(m));
  const stops: string[] = [
    ...(you.who?.signedIn ? (me ? [] : [t(making ? 'articleEditor.checkMaking' : 'articleEditor.checkName')]) : [t('articleEditor.checkSignIn')]),
    ...(w.title.trim() ? [] : [t('articleEditor.readyTitle')]),
    ...(foreign.length ? [t('articleEditor.checkForeign').replace('{n}', String(foreign.length))] : []),
    /* each other language: its title */
    ...Object.entries(versions).filter(([, v]) => !v.title.trim()).map(([code]) => t('articleEditor.checkVersion').replace('{lang}', nameOf(code))),
  ];
  const ready = !stops.length;

  const publish = () => {
    /* on its way: the button shows how far, the window the steps */
    if (sharing.busy) { setDialog(true); return; }
    if (you.who && !you.who.signedIn) { signIn(); return; }
    if (!ready || !agreed) { setDialog(true); return; }
    const name = w.name ?? articleSlug(w.title);
    /* no cover chosen: a post of words only; no line about it: its first words */
    const send = async () => {
      const cover = w.cover;
      const all = [...new Set([...(cover ? [cover] : []), ...media])];
      /* the other languages: each its title and line, its words and blocks when written */
      const translations = Object.fromEntries(Object.entries(versions).map(([code, v]) => {
        const words = docToMarkdown(v.blocks);
        return [code, { title: v.title.trim(), about: v.about.trim() || excerptOf(plainText(v.blocks)), ...(words.trim() ? { body: words, doc: { v: 1, blocks: v.blocks } } : {}) }];
      }));
      return tutorialsApi.share({
        language: writtenIn, agreed: true, name, title: w.title.trim(), about: w.about.trim() || excerptOf(plainText(w.blocks)), body, type: w.type, ...(w.film ? { film: w.film } : {}),
        tags: w.tags.split(/[,，、#\s]+/).map((x) => x.trim()).filter(Boolean).slice(0, 8), license: w.license,
        ...(cover ? { cover: MEDIA_PATH.exec(cover)![1]!, ...(w.coverStyle ? { coverDrawn: true } : {}) } : {}), pictures: all.filter((p) => p !== cover).map((p) => ({ id: MEDIA_PATH.exec(p)![1]!, as: p })),
        doc: { v: 1, blocks: w.blocks },
        ...(of && w.notes?.trim() ? { notes: w.notes.trim().slice(0, 500) } : {}),
        ...(Object.keys(translations).length ? { translations } : {}),
      });
    };
    setDialog(true);
    sharing.start(send(), () => {
      if (of) clearDraft(of); else if (draftId) dropPostDraft(draftId);
      /* published: listed at once wherever articles show (not after the list's two minutes); its notice opens it */
      refreshArticles();
    }, () => showPluginsLine('tutorials'));
    set({ name });
  };

  const shownName = profile?.displayName || (me ? makerName(me) : t('articleEditor.you'));
  if (opening) {
    return (
      <div className={styles.page} data-community-scroll="" data-article-write="" data-article-opening={opening}>
        <div className={styles.opening}>
          {opening === 'reading' ? <><Loader2 size={18} className={styles.spin} aria-hidden /><p>{t('articleEditor.opening')}</p></>
            : <><p role="alert">{t('articleEditor.openFailed')}</p><button type="button" className={`${styles.tool} ${styles.line}`} onClick={() => setOpening('reading')}>{t('articleEditor.openAgain')}</button></>}
        </div>
      </div>
    );
  }
  const sending = sharing.busy;
  const signedOut = Boolean(you.who && !you.who.signedIn);
  /* the post as Posts will show it: an article or a post by its length (lib/community-tutorials postKind), its picture
     only when it is one of the author's own (OpenFilm's drawn covers show nowhere), its line its first words when it has none */
  const kind = postKind({ length: body.length, language: writtenIn });
  const ownCover = w.cover && !w.coverStyle ? w.cover : null;
  const line = w.about.trim() || excerptOf(plainText(w.blocks));
  const shownTitle = w.title.trim();
  const openLanguages = (e: React.MouseEvent<HTMLElement>) => { const r = e.currentTarget.getBoundingClientRect(); setLangMenu({ x: r.left, y: r.bottom + 6 }); };
  return (
    <div className={styles.page} data-community-scroll="" data-article-write="" data-marquee-area="">
      <div className={styles.bar} data-no-marquee="">
        {/* whether the draft is kept, and how long it is so far */}
        <span className={styles.state}>
          {translating ? (
            /* a language being put in by the agent: how far, and Stop */
            <span className={styles.translatingNow} data-article-translating={translating.code}>
              <Loader2 size={13} className={styles.spin} aria-hidden />
              {t('articleEditor.translatingInto').replace('{lang}', nameOf(translating.code)).replace('{n}', String(Math.round((translating.done / Math.max(1, translating.all)) * 100)))}
              <button type="button" onClick={() => translating.stop.abort()} data-article-translate-stop="">{t('articleEditor.translateStop')}</button>
            </span>
          ) : (
            <>
              {sending ? null
                : savedAt ? <><Check size={13} aria-hidden />{t('articleEditor.saved')}<i aria-hidden>·</i></> : null}
              <span data-article-words="">{t('articleEditor.wordCount').replace('{n}', wordCount(plainText(cur.blocks)).toLocaleString(language))}</span>
            </>
          )}
        </span>
        {!of ? (
          <button type="button" className={styles.tool} aria-haspopup="menu" aria-expanded={Boolean(draftsMenu)} data-article-drafts={drafts.length}
            onClick={(e) => { setDrafts(readDrafts()); const r = e.currentTarget.getBoundingClientRect(); setDraftsMenu(draftsMenu ? null : { x: r.left, y: r.bottom + 6 }); }}>
            <FileText size={15} aria-hidden />{t('articleEditor.drafts')}{drafts.filter((d) => d.id !== draftId).length ? <span className={styles.toolCount}>{drafts.filter((d) => d.id !== draftId).length}</span> : null}
          </button>
        ) : null}
        {/* another language, while it has none but its own (then a tab each, over its cover) */}
        {!preview && !Object.keys(versions).length && addable.length ? (
          <button type="button" className={styles.tool} onClick={openLanguages} data-article-add-language=""><Languages size={15} aria-hidden />{t('articleEditor.addLanguage')}</button>
        ) : null}
        <button type="button" className={styles.tool} onClick={() => setImportAsk(true)} disabled={importing || preview || Boolean(translating)} aria-haspopup="dialog" data-article-import="">{importing ? <Loader2 size={15} className={styles.spin} aria-hidden /> : <FileUp size={15} aria-hidden />}{t('articleEditor.import')}</button>
        <button type="button" className={styles.tool} aria-pressed={preview} onClick={() => { setPreview((p) => !p); setRound((n) => n + 1); }} data-article-preview="">{preview ? <PenLine size={15} aria-hidden /> : <Eye size={15} aria-hidden />}{t(preview ? 'articleEditor.edit' : 'articleEditor.preview')}</button>
        <PublishGo sharing={sharing} className={styles.go} onClick={() => setDialog(true)} data={{ 'data-article-publish': '' }} />
      </div>

      <div className={styles.main} {...lockedWhile(sending || Boolean(translating))}>
        <div className={styles.column}>
          {/* its languages, once it has more than one: the original first, then the others, then the way to add one */}
          {Object.keys(versions).length ? (
            <div className={styles.langs} role="tablist" aria-label={t('articleEditor.languages')} data-article-languages="">
              {[writtenIn, ...Object.keys(versions)].map((code) => {
                const on = (at ?? writtenIn) === code;
                return (
                  <span key={code} className={styles.langTab} data-on={on || undefined}>
                    <button type="button" role="tab" aria-selected={on} onClick={() => writeIn(code === writtenIn ? null : code)} data-article-language={code}>
                      {translating?.code === code ? <Loader2 size={12} className={styles.spin} aria-hidden /> : null}
                      {nameOf(code)}{code === writtenIn ? <i>{t('articleEditor.original')}</i> : null}
                    </button>
                    {/* each other language taken away by its × */}
                    {code !== writtenIn && !preview ? (
                      <button type="button" className={styles.langRemove} onClick={() => askRemove(code)} data-article-remove-language={code}
                        aria-label={`${t('articleEditor.removeLanguage')} · ${nameOf(code)}`} title={t('articleEditor.removeLanguage')}>
                        <X size={13} aria-hidden />
                      </button>
                    ) : null}
                  </span>
                );
              })}
              {!preview && addable.length ? (
                <button type="button" className={styles.langAdd} onClick={openLanguages} data-article-add-language="">
                  <Plus size={13} aria-hidden />{t('articleEditor.addLanguage')}
                </button>
              ) : null}
            </div>
          ) : null}
          {/* previewed, who wrote it over it, as the post page has it */}
          {preview ? (
            <div className={styles.byline}>
              {me ? <MakerPicture name={me} size={40} avatar={profile?.avatar ?? null} fallback={<MakerMark name={me} size={40} />} /> : <span className={styles.nobody} />}
              <span className={styles.who}><b>{shownName}</b>{me ? <small>@{me}</small> : null}</span>
            </div>
          ) : null}
          {/* its cover at the top, where the post page shows it (River, 2026-12-05); none yet, its place to add one, by a
              press (the cover picker) or a picture dropped on it */}
          {w.cover ? (
            <figure className={styles.cover} data-no-marquee="" data-article-cover="" style={{ aspectRatio: String(coverShape) }}>
              {/* as the post page shows it: in its own shape, whole over itself blurred where it is taller than the page lets it be */}
              <span className={styles.coverFill} aria-hidden><img src={draftMediaUrl(w.cover)} alt="" /></span>
              <img className={styles.coverWhole} src={draftMediaUrl(w.cover)} alt="" />
              {!preview ? (
                <span className={styles.coverTools} data-open={coverAt ? '' : undefined}>
                  <button type="button" onClick={adjustCover} disabled={coverBusy} data-cover-adjust=""><Crop size={14} aria-hidden />{t('articleEditor.adjustCover')}</button>
                  <button type="button" onClick={openCovers} disabled={coverBusy} data-cover-change="">{coverBusy ? <Loader2 size={14} className={styles.spin} aria-hidden /> : <ImagePlus size={14} aria-hidden />}{t('articleEditor.changeCover')}</button>
                  <button type="button" onClick={noCover} aria-label={t('articleEditor.removeCover')} title={t('articleEditor.removeCover')}><Trash2 size={14} aria-hidden /></button>
                </span>
              ) : null}
            </figure>
          ) : !preview ? (
            <button type="button" className={styles.coverSlot} onClick={openCovers} disabled={coverBusy} data-cover-add="" data-no-marquee="" data-over={coverOver || undefined}
              onDragOver={(e) => { if ([...e.dataTransfer.items].some((i) => i.kind === 'file')) { e.preventDefault(); setCoverOver(true); } }}
              onDragLeave={() => setCoverOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setCoverOver(false);
                const file = [...e.dataTransfer.files].find((f) => f.type.startsWith('image/'));
                if (file) void keepCover(file, null).catch(() => toast.showError(t('articleEditor.uploadFailed')));
              }}>
              {coverBusy ? <Loader2 size={20} className={styles.spin} aria-hidden /> : <ImagePlus size={20} aria-hidden />}
              <b>{t('articleEditor.addCover')}</b>
              <small>{t('articleEditor.coverSlotHint')}</small>
            </button>
          ) : null}
          <header className={styles.head} lang={at ?? writtenIn}>
            {preview ? <h1 className={styles.titleRead}>{cur.title || t('articleEditor.untitled')}</h1>
              : <Words className={styles.title} value={cur.title} onChange={(title) => setCur({ title })} placeholder={t('articleEditor.titlePlaceholder')} max={80} />}
            {preview ? (cur.about ? <p className={styles.aboutRead}>{cur.about}</p> : null)
              : <Words className={styles.about} value={cur.about} onChange={(about) => setCur({ about })} placeholder={t('articleEditor.aboutPlaceholder')} max={300} />}
          </header>
          {at && !cur.blocks.length && !preview ? (
            <div className={styles.langNote} data-article-version-empty={at}>
              <p>{t('articleEditor.versionNoBody')}</p>
              {/* or the agent puts the original in it */}
              {originalWritten && translating?.code !== at ? (
                <button type="button" className={styles.langTranslate} onClick={() => translateInto(at)} disabled={Boolean(translating)} data-article-translate-version={at}>
                  <Sparkles size={14} aria-hidden />{t('articleEditor.translateHere').replace('{lang}', nameOf(at))}
                </button>
              ) : null}
            </div>
          ) : null}
          <div className={styles.blocks} lang={at ?? writtenIn}>
            <React.Suspense fallback={<p className={styles.loading}>…</p>}>
              <ArticleBlockEditor key={`${round}:${at ?? ''}:${preview ? 'read' : 'edit'}`} initial={cur.blocks} editable={!preview}
                onChange={(blocks) => setCur({ blocks })} uploadFile={upload} resolveFileUrl={resolve} onEditor={(ed) => { editor.current = ed; }} />
            </React.Suspense>
          </div>
        </div>
      </div>

      {dialog ? createPortal(
        <div className={styles.back} data-article-publish-window="">
          <div role="dialog" aria-modal="true" aria-labelledby="article-publish-title" className={styles.box}>
            <header className={styles.boxHead}>
              <h2 id="article-publish-title">{t('articleEditor.publishTitle')}</h2>
              <button type="button" className={styles.close} onClick={() => setDialog(false)} aria-label={t('articleEditor.close')} title={t('articleEditor.close')} data-article-publish-close=""><X size={17} aria-hidden /></button>
            </header>
            <PublishSteps sharing={sharing} onAgain={publish} />
            <div className={styles.boxBody}>
              {/* the post as Posts will show it */}
              <section className={styles.preview} aria-label={t('articleEditor.cardPreview')}>
                <h3>{t('articleEditor.cardPreview')}</h3>
                <div className={styles.card} data-article-card={kind}>
                  <div className={styles.cardHead}>
                    {me ? <MakerPicture name={me} size={32} avatar={profile?.avatar ?? null} fallback={<MakerMark name={me} size={32} />} /> : <span className={styles.cardNobody} />}
                    <span className={styles.cardWho}>
                      <b>{shownName}</b>{me && !nameIsHandle(shownName, me) ? <small>@{me}</small> : null}
                    </span>
                  </div>
                  {kind === 'article' ? (
                    <div className={styles.cardArticle}>
                      {ownCover ? <span className={styles.cardCover} style={{ aspectRatio: String(coverShape) }}><span className={styles.coverFill} aria-hidden><img src={draftMediaUrl(ownCover)} alt="" /></span><img className={styles.coverWhole} src={draftMediaUrl(ownCover)} alt="" /><ArticleMark className={styles.cardBadge} /></span> : null}
                      <span className={styles.cardWords}>
                        {ownCover ? null : <ArticleMark className={styles.cardMark} />}
                        <b data-empty={!shownTitle || undefined}>{shownTitle || t('articleEditor.titlePlaceholder')}</b>
                        {line ? <span className={styles.cardLine}>{line}</span> : null}
                      </span>
                    </div>
                  ) : (
                    <div className={styles.cardPost}>
                      <b data-empty={!shownTitle || undefined}>{shownTitle || t('articleEditor.titlePlaceholder')}</b>
                      {line && line !== shownTitle ? <span className={styles.cardLine}>{line}</span> : null}
                      {ownCover ? <span className={styles.cardPicture}><img src={draftMediaUrl(ownCover)} alt="" /></span> : null}
                    </div>
                  )}
                </div>
              </section>
              <LockedRows busy={sending}>
                <div className={styles.field}><span>{t('articleEditor.coverField')}</span>
                  <div className={styles.coverField}>
                    {w.cover ? <img src={draftMediaUrl(w.cover)} alt="" /> : null}
                    <div>
                      <p>{t(w.cover ? 'articleEditor.coverChosen' : 'articleEditor.coverOwn')}</p>
                      <button type="button" onClick={openCovers} disabled={coverBusy} data-cover-choose="">{t(w.cover ? 'articleEditor.changeCover' : 'articleEditor.coverChoose')}</button>
                    </div>
                  </div></div>
                <label className={styles.field}><span>{t('articleEditor.postType')}</span>
                  <Choose label={t('articleEditor.postType')} value={w.type} disabled={sending}
                    choices={ARTICLE_TYPES.map(value => ({ value, label: t(`articleEditor.post_${value}`) }))}
                    onPick={value => set({ type: value as ArticleType, film: undefined })} />
                </label>
                {w.type === 'making-of' || w.type === 'review' || w.film ? (
                  <label className={styles.field}><span>{t('articleEditor.relatedFilm')}</span>
                    <Choose label={t('articleEditor.relatedFilm')} value={w.film ?? ''} disabled={sending}
                      choices={[{ value: '', label: t('articleEditor.noFilm') }, ...[...entries].map(([value, label]) => ({ value, label }))]}
                      onPick={value => set({ film: value || undefined })} />
                  </label>
                ) : null}
                <button type="button" className={styles.more} aria-expanded={more} onClick={() => setMore((m) => !m)} data-article-more="">
                  {t('articleEditor.moreOptions')}<ChevronDown size={14} aria-hidden />
                </button>
                {more ? (
                  <>
                    <div className={styles.field}><span>{t('articleEditor.writtenIn')}</span>
                      <div className={styles.seg}>{LANGUAGES.filter((l) => l.code === writtenIn || !versions[l.code]).map((l) => (
                        <button key={l.code} type="button" aria-pressed={writtenIn === l.code} onClick={() => set({ language: l.code })} data-article-written-in={l.code}>{l.name}</button>
                      ))}</div></div>
                    <div className={styles.field}><span>{t('articleEditor.languages')}</span>
                      {Object.keys(versions).length ? (
                        <ul className={styles.langList}>
                          {Object.entries(versions).map(([code, v]) => (
                            <li key={code}>
                              <button type="button" onClick={() => { writeIn(code); setDialog(false); }}><b>{nameOf(code)}</b><small>{t(v.blocks.length ? 'articleEditor.versionBody' : 'articleEditor.versionWords')}</small></button>
                              <button type="button" onClick={() => removeLanguage(code)} aria-label={t('articleEditor.removeLanguage')} title={t('articleEditor.removeLanguage')}><Trash2 size={14} aria-hidden /></button>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      {addable.length ? <button type="button" className={styles.langMore} onClick={openLanguages}><Plus size={13} aria-hidden />{t('articleEditor.addLanguage')}</button> : null}
                      <p className={styles.hint}>{t('articleEditor.languagesNote')}</p></div>
                    <label className={styles.field}><span>{t('articleEditor.tags')}</span>
                      <input value={w.tags} onChange={(e) => set({ tags: e.target.value })} placeholder={t('articleEditor.tagsPlaceholder')} data-article-tags="" /></label>
                    <div className={styles.field}><span>{t('articleEditor.license')}</span>
                      <div className={styles.seg}>{(['CC0-1.0', 'CC-BY-4.0'] as const).map((l) => <button key={l} type="button" aria-pressed={w.license === l} onClick={() => set({ license: l })}>{l === 'CC0-1.0' ? 'CC0' : 'CC BY 4.0'}</button>)}</div></div>
                    {of ? (
                      <label className={styles.field}><span>{t('articleEditor.notes')}</span>
                        <textarea rows={2} maxLength={500} value={w.notes ?? ''} onChange={(e) => set({ notes: e.target.value })} placeholder={t('articleEditor.notesPlaceholder')} data-article-notes="" /></label>
                    ) : null}
                  </>
                ) : null}
              </LockedRows>
            </div>
            {!sending && !sharing.failed ? (
              <footer className={styles.boxFoot}>
                {sharing.error ? <p role="alert" className={styles.error}>{sharing.error}</p> : null}
                <label className={styles.agree}><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} data-article-agree="" /><span>{t('articleEditor.agree').replace('{license}', w.license === 'CC0-1.0' ? 'CC0' : 'CC BY 4.0')}</span></label>
                <div className={styles.goRow}>
                  <span className={styles.reason} data-article-stops={stops.length || undefined}>{stops[0] ?? ''}</span>
                  {signedOut ? <button type="button" className={styles.go} onClick={signIn} data-article-sign-in="">{t('articleEditor.signIn')}</button>
                    : <button type="button" className={styles.go} onClick={publish} disabled={!ready || !agreed} data-article-publish-go=""><Upload size={15} aria-hidden />{t('articleEditor.publish')}</button>}
                </div>
              </footer>
            ) : null}
          </div>
        </div>,
        document.body,
      ) : null}
      {coverAt ? (
        <CoverPicker anchor={coverAt} drawn={false} current={w.cover ? w.coverStyle ?? null : null} covered={Boolean(w.cover)} onClose={() => setCoverAt(null)}
          onPick={putDefault} onFile={(file) => keepCover(file, null)} onLink={coverFromLink} onRemove={noCover} />
      ) : null}
      {langMenu ? (
        <ContextMenu x={langMenu.x} y={langMenu.y} onClose={() => setLangMenu(null)}
          items={addable.map((code) => ({
            id: code, label: nameOf(code), submenu: [
              { id: 'agent', label: t('articleEditor.translateByAgent'), note: t('articleEditor.translateByAgentNote'), icon: <Sparkles size={16} aria-hidden />,
                disabled: !originalWritten || Boolean(translating), hint: t('articleEditor.translateFirst'), onSelect: () => addLanguage(code, true) },
              { id: 'self', label: t('articleEditor.writeYourself'), note: t('articleEditor.writeYourselfNote'), icon: <PenLine size={16} aria-hidden />, onSelect: () => addLanguage(code, false) },
            ],
          }))} />
      ) : null}
      {framing ? <ArticleCoverCrop src={draftMediaUrl(framing.from)} crop={framing.crop} onApply={framed} onCancel={() => setFraming(null)} /> : null}
      {importAsk ? <ArticleImportDialog busy={importing} into={at ? nameOf(at) : null} onFile={importOne} onClose={() => setImportAsk(false)} /> : null}
      <ConfirmDialog open={Boolean(dropping)} danger title={t('articleEditor.removeLanguageTitle').replace('{lang}', nameOf(dropping ?? ''))}
        description={t('articleEditor.removeLanguageText')} confirmLabel={t('articleEditor.removeLanguageGo')}
        onConfirm={() => { if (dropping) removeLanguage(dropping); setDropping(null); }} onCancel={() => setDropping(null)} />
      {draftsMenu ? (
        <ContextMenu x={draftsMenu.x} y={draftsMenu.y} onClose={() => setDraftsMenu(null)} items={[
          { id: 'new', label: t('articleEditor.draftNew'), icon: <Plus size={16} aria-hidden />, onSelect: () => askPublishKind('tutorial') },
          ...(drafts.length ? [{ id: 'sep', separator: true as const }] : []),
          ...drafts.map((d) => ({
            id: d.id, label: d.draft.title?.trim() || t('articleEditor.draftUntitled'),
            note: `${d.id === draftId ? `${t('articleEditor.draftThis')} · ` : ''}${ago(new Date(d.at).toISOString(), language)}`,
            checked: d.id === draftId,
            submenu: [
              ...(d.id === draftId ? [] : [{ id: `${d.id}:open`, label: t('articleEditor.draftContinue'), onSelect: () => showPluginsLine('write', `draft:${d.id}`) }]),
              { id: `${d.id}:delete`, label: t('articleEditor.draftDelete'), danger: true, icon: <Trash2 size={16} aria-hidden />, onSelect: () => {
                dropPostDraft(d.id);
                if (d.id === draftId) askPublishKind('tutorial'); else setDrafts(readDrafts());
              } },
            ],
          })),
        ]} />
      ) : null}
      <Toast toast={toast.current} />
    </div>
  );
}
