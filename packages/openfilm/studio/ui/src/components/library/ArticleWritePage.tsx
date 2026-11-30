/**
 * Writing an article (Publish ▾ Article), on a page laid out as the article will read (library/ArticlePage): Notion's
 * page, with a cover over it, its sort, a title, a line of what it is about, then its blocks (library/ArticleBlockEditor).
 * A cover is not needed: Add cover puts one of the default covers on (lib/article-covers), Change cover chooses another
 * or one's own picture (library/ArticleCoverPicker), and one published with none gets its own, drawn from its title.
 * A bar over it: whether the draft is kept, Import (Markdown, a web page, Word, Notion's export), Preview (the page
 * as it will read), Settings (its sort, tags, licence, the checks before it goes out, the word that it is the
 * author's) and Publish. Published, the page becomes the article's own.
 *
 * The draft is kept on this computer as it is written; its pictures, clips and sounds are kept by Studio until it
 * is shared (`pictures/<sha256>.<ext>`, as the Community names them).
 *
 * An article is written in one language (its own, chosen in Settings) and may come in others its author writes too,
 * as the Community keeps them (`translations`): a tab each over its head, the original first, Add a language after
 * them. Each has its title and line, and its blocks when written (readers in that language read the original's
 * otherwise); its pictures are all of theirs together.
 */
import * as React from 'react';
import { Check, ChevronDown, Eye, FileUp, ImagePlus, Loader2, PenLine, Plus, Settings2, Trash2, Upload, X } from 'lucide-react';
import { LANGUAGES, useLanguage, useT } from '@/i18n';
import { makerName } from '@/lib/library';
import { usePublicMaker } from '@/lib/community-profiles';
import { showPluginsLine } from '@/lib/plugins-window';
import { ARTICLE_TYPES, refreshArticles, tutorialsApi, type ArticleType } from '@/lib/community-tutorials';
import { AUDIO_EXT, MEDIA_PATH, VIDEO_EXT, articleSlug, docToMarkdown, mediaOf, plainText, type DocBlock } from '@/lib/article-doc';
import { IMPORT_ACCEPT, importFile } from '@/lib/article-import';
import { coverFile, coverThumb, ownCover, randomGradient } from '@/lib/article-covers';
import { CoverPicker } from './ArticleCoverPicker';
import { useSaid, useSharing, useWho } from './CommunityShare';
import { ensureOwnProfile } from '@/lib/community-start';
import { askSignIn } from '@/lib/sign-in-gate';
import { useOpenFilmAccount } from '@/lib/providers';
import { useTypeName } from './ArticlePage';
import { MakerMark } from './CommunityHome';
import { MakerPicture } from './WorkPage';
import { ContextMenu } from '../ContextMenu';
import { Toast, useToast } from '../Toast';
import type { ArticleEditor } from './article-blocks';
import styles from './ArticleWritePage.module.css';

const ArticleBlockEditor = React.lazy(() => import('./ArticleBlockEditor'));

/** An article being written, as this computer keeps it. */
interface ArticleDraft {
  /** its name in the Community once it was shared (its next version keeps it) */
  name: string | null;
  title: string; about: string; type: ArticleType; tags: string; license: 'CC0-1.0' | 'CC-BY-4.0';
  /** its cover, `pictures/<sha256>.jpg`; none: its own is drawn when it is published */
  cover: string | null;
  /** the default cover it is (lib/article-covers), when it is one */
  coverStyle?: string | null;
  blocks: DocBlock[];
  /** the language it is written in (none yet: the person's own) */
  language?: string | null;
  /** the same article in other languages its author writes, by language */
  versions?: Record<string, ArticleVersion>;
}
/** The article in another language: its title, its line, its blocks (none: its readers there read the original's). */
interface ArticleVersion { title: string; about: string; blocks: DocBlock[] }
const EMPTY: ArticleDraft = { name: null, title: '', about: '', type: 'tutorial', tags: '', license: 'CC0-1.0', cover: null, coverStyle: null, blocks: [] };
/* a language by its own name */
const nameOf = (code: string) => LANGUAGES.find((l) => l.code === code)?.name ?? code;

/* the draft, kept on this computer until it is published, with no time limit: writing is only ever here (nothing of
   it reaches OpenFilm's service before Publish); the share drafts' place, kept a week, read once and let go */
const DRAFT_AT = 'openfilm.article-draft';
const OLD_DRAFT_AT = 'openfilm.share-draft:article';
function readDraft(): Partial<ArticleDraft> | null {
  try {
    const raw = JSON.parse(localStorage.getItem(DRAFT_AT) ?? localStorage.getItem(OLD_DRAFT_AT) ?? 'null') as unknown;
    if (!raw || typeof raw !== 'object') return null;
    return ('value' in raw && 'at' in raw ? (raw as { value: Partial<ArticleDraft> }).value : raw) as Partial<ArticleDraft>;
  } catch { return null; }
}
function keepDraft(draft: ArticleDraft) {
  try { localStorage.setItem(DRAFT_AT, JSON.stringify(draft)); localStorage.removeItem(OLD_DRAFT_AT); } catch { /* storage full or off: not kept */ }
}
function clearDraft() {
  try { localStorage.removeItem(DRAFT_AT); localStorage.removeItem(OLD_DRAFT_AT); } catch { /* off */ }
}

/** Where a medium the article names is shown from while it is written: Studio's copy of it. */
export function draftMediaUrl(path: string): string {
  const m = MEDIA_PATH.exec(path);
  if (!m) return path;
  return m[2] === 'jpg' ? tutorialsApi.pictureUrl(m[1]!) : tutorialsApi.mediaUrl(m[1]!, m[2]!);
}

/** A picture, clip or sound put into the article, kept by Studio: → what the article names it by. */
export async function keepArticleMedia(file: File): Promise<string> {
  if (file.type.startsWith('video/') || VIDEO_EXT.test(file.name) || file.type.startsWith('audio/') || AUDIO_EXT.test(file.name)) {
    const kept = await tutorialsApi.keepMedia(file);
    return `pictures/${kept.id}.${kept.ext}`;
  }
  if (!file.type.startsWith('image/') && !/\.(png|jpe?g|gif|webp|heic|avif|bmp)$/i.test(file.name)) throw new Error('kind');
  return `pictures/${(await tutorialsApi.keepPicture(file)).id}.jpg`;
}

/** Autosizing words: a title or a line, as Notion's page heads are. */
function Words({ value, onChange, placeholder, className, max, onEnter }: { value: string; onChange: (v: string) => void; placeholder: string; className: string; max: number; onEnter?: () => void }) {
  const ref = React.useRef<HTMLTextAreaElement>(null);
  React.useLayoutEffect(() => { const el = ref.current; if (el) { el.style.height = '0px'; el.style.height = `${el.scrollHeight}px`; } }, [value]);
  return (
    <textarea ref={ref} rows={1} className={className} value={value} placeholder={placeholder} maxLength={max} spellCheck
      onChange={(e) => onChange(e.target.value.replace(/\n/g, ' '))}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onEnter?.(); } }} />
  );
}

export function ArticleWritePage() {
  const t = useT();
  const language = useLanguage();
  const typeName = useTypeName();
  const toast = useToast();
  const said = useSaid();
  const you = useWho();
  const { own: account } = useOpenFilmAccount();
  const sharing = useSharing(said);
  const [w, setW] = React.useState<ArticleDraft>(() => ({ ...EMPTY, ...(readDraft() ?? {}) }));
  const set = (patch: Partial<ArticleDraft>) => setW((now) => ({ ...now, ...patch }));
  const [savedAt, setSavedAt] = React.useState<number | null>(null);
  React.useEffect(() => { const id = window.setTimeout(() => { keepDraft(w); setSavedAt(Date.now()); }, 400); return () => window.clearTimeout(id); }, [w]);
  const [preview, setPreview] = React.useState(false);
  const [panel, setPanel] = React.useState(false);
  /* the language being written: its own (null), or one of its other versions */
  const [editing, setEditing] = React.useState<string | null>(null);
  const [langMenu, setLangMenu] = React.useState<{ x: number; y: number } | null>(null);
  const writtenIn = w.language ?? language;
  const versions = w.versions ?? {};
  const at = editing && editing !== writtenIn && versions[editing] ? editing : null;
  const cur: ArticleVersion = at ? versions[at]! : { title: w.title, about: w.about, blocks: w.blocks };
  const setCur = (patch: Partial<ArticleVersion>) => (at ? setW((now) => ({ ...now, versions: { ...now.versions, [at]: { ...(now.versions?.[at] ?? cur), ...patch } } })) : set(patch));
  const writeIn = (code: string | null) => { setEditing(code); setRound((n) => n + 1); };
  const addLanguage = (code: string) => { setW((now) => ({ ...now, versions: { ...now.versions, [code]: { title: '', about: '', blocks: [] } } })); writeIn(code); };
  const removeLanguage = (code: string) => { setW((now) => { const next = { ...now.versions }; delete next[code]; return { ...now, versions: next }; }); if (at === code) writeIn(null); };
  const addable = LANGUAGES.map((l) => l.code as string).filter((c) => c !== writtenIn && !versions[c]);
  const [agreed, setAgreed] = React.useState(false);
  const [typeMenu, setTypeMenu] = React.useState<{ x: number; y: number } | null>(null);
  const [importing, setImporting] = React.useState(false);
  const [coverBusy, setCoverBusy] = React.useState(false);
  /* the editor's blocks and itself (for imports); a fresh one after an import or a preview */
  const editor = React.useRef<ArticleEditor | null>(null);
  const [round, setRound] = React.useState(0);
  const me = you.who?.profile?.name ?? null;
  /* signed in with no Community page yet: one made for them (a name of OpenFilm's picking, theirs to change), once */
  const [making, setMaking] = React.useState(false);
  const madeOnce = React.useRef(false);
  React.useEffect(() => {
    if (!you.who?.signedIn || you.who.profile || madeOnce.current) return;
    madeOnce.current = true;
    setMaking(true);
    void ensureOwnProfile(account?.profile).then(() => you.read()).finally(() => setMaking(false));
  }, [you.who]); // eslint-disable-line react-hooks/exhaustive-deps
  /* signed out since it was opened (Publish ▾ asks first): the sign-in window, the settings open once they are */
  const signIn = () => askSignIn('publish', { then: () => { you.read(); setPanel(true); } });
  const profile = usePublicMaker(me ?? '');

  const upload = React.useCallback(async (file: File) => {
    try { return await keepArticleMedia(file); }
    catch (e) { toast.showError(e instanceof Error && e.message === 'kind' ? t('articleEditor.kindRefused') : t('articleEditor.uploadFailed')); throw e; }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const resolve = React.useCallback(async (url: string) => draftMediaUrl(url), []);

  /* the cover: one of the defaults (kept as any picture is), a picture of one's own, or one from a link */
  const [coverAt, setCoverAt] = React.useState<DOMRect | null>(null);
  const keepCover = async (file: File, style: string | null) => {
    setCoverBusy(true);
    try { set({ cover: `pictures/${(await tutorialsApi.keepPicture(file)).id}.jpg`, coverStyle: style }); } finally { setCoverBusy(false); }
  };
  const putDefault = (id: string) => { void coverFile(id).then((file) => keepCover(file, id)).catch(() => toast.showError(t('articleEditor.uploadFailed'))); };
  const coverFromLink = async (url: string) => {
    setCoverBusy(true);
    try { set({ cover: `pictures/${(await tutorialsApi.keepPictureFrom(url)).id}.jpg`, coverStyle: null }); } finally { setCoverBusy(false); }
  };
  const openCovers = (e: React.MouseEvent<HTMLElement>) => { const box = e.currentTarget.getBoundingClientRect(); setCoverAt((at) => (at ? null : box)); };
  /* with none chosen, the one it will be published with: its own, from its title */
  const ownKey = React.useDeferredValue(w.name ?? w.title.trim());
  const own = React.useMemo(() => ownCover(ownKey), [ownKey]);
  const ownPicture = React.useMemo(() => (w.cover ? null : coverThumb(own.id, own.seed, preview ? 1600 : 320)), [w.cover, own, preview]);

  const runImport = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = IMPORT_ACCEPT;
    input.onchange = () => {
      const file = input.files?.[0];
      const ed = editor.current;
      if (!file || !ed) return;
      setImporting(true);
      void importFile(file, ed, (f) => keepArticleMedia(f), (url) => tutorialsApi.keepPictureFrom(url).then((r) => `pictures/${r.id}.jpg`)).then((got) => {
        /* into an empty page it is the page; else it goes after what is written */
        const empty = !plainText(w.blocks).trim() && !mediaOf(w.blocks).length;
        /* the editor, opened anew on them, makes their code blocks' languages its own (article-blocks withKnownLanguages) */
        setW((now) => ({ ...now, ...(got.title && !now.title.trim() ? { title: got.title.slice(0, 80) } : {}), blocks: empty ? got.blocks : [...now.blocks, ...got.blocks] }));
        setRound((n) => n + 1);
        toast.show(got.missed ? t('articleEditor.importedMissed').replace('{n}', String(got.missed)) : t('articleEditor.imported'));
      }, () => toast.showError(t('articleEditor.importFailed'))).finally(() => setImporting(false));
    };
    input.click();
  };

  /* what stops it from going out, each in a line */
  const body = React.useMemo(() => docToMarkdown(w.blocks), [w.blocks]);
  /* its pictures, clips and sounds: every language's together */
  const media = React.useMemo(() => [...new Set([w.blocks, ...Object.values(versions).map((v) => v.blocks)].flatMap((blocks) => mediaOf(blocks)))], [w.blocks, versions]);
  const foreign = media.filter((m) => !MEDIA_PATH.test(m));
  const checks: Array<{ ok: boolean; text: string }> = [
    { ok: Boolean(you.who?.signedIn && me), text: t(you.who?.signedIn ? (me ? 'articleEditor.checkYou' : making ? 'articleEditor.checkMaking' : 'articleEditor.checkName') : 'articleEditor.checkSignIn') },
    { ok: w.title.trim().length > 0, text: t('articleEditor.checkTitle') },
    { ok: w.about.trim().length >= 10, text: t('articleEditor.checkAbout') },
    { ok: body.length >= 50, text: t('articleEditor.checkBody') },
    { ok: !foreign.length, text: foreign.length ? t('articleEditor.checkForeign').replace('{n}', String(foreign.length)) : t('articleEditor.checkMedia').replace('{n}', String(media.length)) },
    /* each other language: its title and line, its words (when written) long enough to be read */
    ...Object.entries(versions).map(([code, v]) => {
      const words = docToMarkdown(v.blocks);
      return { ok: v.title.trim().length > 0 && v.about.trim().length >= 10 && (!words.trim() || words.length >= 50), text: t('articleEditor.checkVersion').replace('{lang}', nameOf(code)) };
    }),
  ];
  const ready = checks.every((c) => c.ok);

  const publish = () => {
    if (you.who && !you.who.signedIn) { signIn(); return; }
    if (!ready || !agreed) { setPanel(true); return; }
    const name = w.name ?? articleSlug(w.title);
    /* no cover chosen: its own, drawn now and kept as any picture is */
    const send = async () => {
      const cover = w.cover ?? `pictures/${(await tutorialsApi.keepPicture(await coverFile(own.id, own.seed))).id}.jpg`;
      const all = [...new Set([cover, ...media])];
      /* the other languages: each its title and line, its words and blocks when written */
      const translations = Object.fromEntries(Object.entries(versions).map(([code, v]) => {
        const words = docToMarkdown(v.blocks);
        return [code, { title: v.title.trim(), about: v.about.trim(), ...(words.trim() ? { body: words, doc: { v: 1, blocks: v.blocks } } : {}) }];
      }));
      return tutorialsApi.share({
        language: writtenIn, agreed: true, name, title: w.title.trim(), about: w.about.trim(), body, type: w.type,
        tags: w.tags.split(/[,，、#\s]+/).map((x) => x.trim()).filter(Boolean).slice(0, 8), license: w.license,
        cover: MEDIA_PATH.exec(cover)![1]!, pictures: all.filter((p) => p !== cover).map((p) => ({ id: MEDIA_PATH.exec(p)![1]!, as: p })),
        doc: { v: 1, blocks: w.blocks },
        ...(Object.keys(translations).length ? { translations } : {}),
      });
    };
    sharing.start(send(), () => {
      clearDraft();
      /* published: listed at once wherever articles show (not after the list's two minutes), the page the article's own now */
      refreshArticles();
      showPluginsLine('tutorials', `${me}/${name}`);
    });
    set({ name });
  };

  const shownName = profile?.displayName || (me ? makerName(me) : t('articleEditor.you'));
  const job = sharing.job;
  const sending = sharing.busy;
  return (
    <div className={styles.page} data-community-scroll="" data-article-write="" data-marquee-area="">
      <div className={styles.bar} data-no-marquee="">
        <span className={styles.state}>
          {sending ? <><Loader2 size={13} className={styles.spin} aria-hidden />{job?.state === 'uploading' && job.total ? t('articleEditor.sending').replace('{n}', String(Math.round((job.sent / job.total) * 100))) : t('articleEditor.publishing')}</>
            : savedAt ? <><Check size={13} aria-hidden />{t('articleEditor.saved')}</> : null}
        </span>
        <button type="button" className={styles.tool} onClick={runImport} disabled={importing || preview} data-article-import="">{importing ? <Loader2 size={15} className={styles.spin} aria-hidden /> : <FileUp size={15} aria-hidden />}{t('articleEditor.import')}</button>
        <button type="button" className={styles.tool} aria-pressed={preview} onClick={() => { setPreview((p) => !p); setRound((n) => n + 1); }}>{preview ? <PenLine size={15} aria-hidden /> : <Eye size={15} aria-hidden />}{t(preview ? 'articleEditor.edit' : 'articleEditor.preview')}</button>
        <button type="button" className={`${styles.tool} ${styles.line}`} aria-pressed={panel} onClick={() => setPanel((p) => !p)}><Settings2 size={15} aria-hidden />{t('articleEditor.settings')}</button>
        <button type="button" className={styles.go} onClick={publish} disabled={sending} data-article-publish="">{sending ? <Loader2 size={15} className={styles.spin} aria-hidden /> : <Upload size={15} aria-hidden />}{t('articleEditor.publish')}</button>
      </div>

      <div className={`${styles.sheet} ${panel ? styles.withPanel : ''}`}>
        <div className={styles.main}>
        {/* its cover: across the top of the page behind its head, as it will be read (ArticlePage) and as Notion's is */}
        {w.cover ? (
          <figure className={styles.cover} data-no-marquee="">
            <img src={draftMediaUrl(w.cover)} alt="" />
            {!preview ? (
              <span className={styles.coverTools} data-open={coverAt ? '' : undefined}>
                <button type="button" onClick={openCovers} disabled={coverBusy} data-cover-change="">{coverBusy ? <Loader2 size={14} className={styles.spin} aria-hidden /> : <ImagePlus size={14} aria-hidden />}{t('articleEditor.changeCover')}</button>
                <button type="button" onClick={() => set({ cover: null, coverStyle: null })} aria-label={t('articleEditor.removeCover')} title={t('articleEditor.removeCover')}><Trash2 size={14} aria-hidden /></button>
              </span>
            ) : null}
          </figure>
        ) : preview && ownPicture ? (
          <figure className={styles.cover} data-own-cover="" data-no-marquee=""><img src={ownPicture} alt="" /></figure>
        ) : null}
        <div className={styles.column}>
          {!w.cover && !preview ? (
            <button type="button" className={styles.addCover} onClick={() => putDefault(randomGradient())} disabled={coverBusy} data-cover-add="">{coverBusy ? <Loader2 size={14} className={styles.spin} aria-hidden /> : <ImagePlus size={14} aria-hidden />}{t('articleEditor.addCover')}</button>
          ) : null}
          {/* its languages: the original first, then the others its author writes, then the way to add one */}
          {Object.keys(versions).length || !preview ? (
            <div className={styles.langs} role="tablist" aria-label={t('articleEditor.languages')} data-article-languages="">
              {[writtenIn, ...Object.keys(versions)].map((code) => (
                <button key={code} type="button" role="tab" aria-selected={(at ?? writtenIn) === code} onClick={() => writeIn(code === writtenIn ? null : code)} data-article-language={code}>
                  {nameOf(code)}{code === writtenIn ? <i>{t('articleEditor.original')}</i> : null}
                </button>
              ))}
              {!preview && addable.length ? (
                <button type="button" className={styles.langAdd} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setLangMenu({ x: r.left, y: r.bottom + 6 }); }} data-article-add-language="">
                  <Plus size={13} aria-hidden />{t('articleEditor.addLanguage')}
                </button>
              ) : null}
            </div>
          ) : null}
          <header className={styles.head} lang={at ?? writtenIn}>
            <button type="button" className={styles.type} disabled={preview} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setTypeMenu({ x: r.left, y: r.bottom + 6 }); }}>
              {typeName(w.type)}{preview ? null : <ChevronDown size={13} aria-hidden />}
            </button>
            {preview ? <h1 className={styles.titleRead}>{cur.title || t('articleEditor.untitled')}</h1>
              : <Words className={styles.title} value={cur.title} onChange={(title) => setCur({ title })} placeholder={t('articleEditor.untitled')} max={80} />}
            {preview ? (cur.about ? <p className={styles.aboutRead}>{cur.about}</p> : null)
              : <Words className={styles.about} value={cur.about} onChange={(about) => setCur({ about })} placeholder={t('articleEditor.aboutPlaceholder')} max={300} />}
            <div className={styles.byline}>
              {me ? <MakerPicture name={me} size={36} avatar={profile?.avatar ?? null} fallback={<MakerMark name={me} size={36} />} /> : <span className={styles.nobody} />}
              <span className={styles.who}><b>{shownName}</b>
                <small>{t('articleEditor.draftLine').replace('{n}', String(Math.max(1, Math.round(plainText(cur.blocks).length / (/^(zh|ja|ko)/.test(at ?? writtenIn) ? 450 : 1000)))))}</small></span>
            </div>
          </header>
          {at && !cur.blocks.length && !preview ? <p className={styles.langNote}>{t('articleEditor.versionNoBody')}</p> : null}
          <div className={styles.blocks} lang={at ?? writtenIn}>
            <React.Suspense fallback={<p className={styles.loading}>…</p>}>
              <ArticleBlockEditor key={`${round}:${at ?? ''}:${preview ? 'read' : 'edit'}`} initial={cur.blocks} editable={!preview}
                onChange={(blocks) => setCur({ blocks })} uploadFile={upload} resolveFileUrl={resolve} onEditor={(ed) => { editor.current = ed; }} />
            </React.Suspense>
          </div>
        </div>
        </div>

        {panel ? (
          <aside className={styles.panel} aria-label={t('articleEditor.settings')} data-no-marquee="">
            <div className={styles.panelHead}><h2>{t('articleEditor.settings')}</h2><button type="button" onClick={() => setPanel(false)} aria-label={t('articleEditor.close')}><X size={16} aria-hidden /></button></div>
            <div className={styles.field}><span>{t('articleEditor.type')}</span>
              <div className={styles.seg}>{ARTICLE_TYPES.map((k) => <button key={k} type="button" aria-pressed={w.type === k} onClick={() => set({ type: k })}>{typeName(k)}</button>)}</div></div>
            <div className={styles.field}><span>{t('articleEditor.coverField')}</span>
              <div className={styles.coverField}>
                <img src={w.cover ? draftMediaUrl(w.cover) : ownPicture ?? ''} alt="" />
                <div>
                  <p>{t(w.cover ? 'articleEditor.coverChosen' : 'articleEditor.coverOwn')}</p>
                  <button type="button" onClick={openCovers} data-cover-choose="">{t(w.cover ? 'articleEditor.changeCover' : 'articleEditor.coverChoose')}</button>
                </div>
              </div></div>
            <div className={styles.field}><span>{t('articleEditor.writtenIn')}</span>
              <div className={styles.seg}>{LANGUAGES.filter((l) => l.code === writtenIn || !versions[l.code]).map((l) => (
                <button key={l.code} type="button" aria-pressed={writtenIn === l.code} onClick={() => set({ language: l.code })} data-article-written-in={l.code}>{l.name}</button>
              ))}</div></div>
            <div className={styles.field}><span>{t('articleEditor.languages')}</span>
              <ul className={styles.langList}>
                {Object.entries(versions).map(([code, v]) => (
                  <li key={code}>
                    <button type="button" onClick={() => writeIn(code)}><b>{nameOf(code)}</b><small>{t(v.blocks.length ? 'articleEditor.versionBody' : 'articleEditor.versionWords')}</small></button>
                    <button type="button" onClick={() => removeLanguage(code)} aria-label={t('articleEditor.removeLanguage')} title={t('articleEditor.removeLanguage')}><Trash2 size={14} aria-hidden /></button>
                  </li>
                ))}
              </ul>
              {addable.length ? <button type="button" className={styles.langMore} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setLangMenu({ x: r.left, y: r.bottom + 6 }); }}><Plus size={13} aria-hidden />{t('articleEditor.addLanguage')}</button> : null}
              <p className={styles.hint}>{t('articleEditor.languagesNote')}</p></div>
            <label className={styles.field}><span>{t('articleEditor.tags')}</span>
              <input value={w.tags} onChange={(e) => set({ tags: e.target.value })} placeholder={t('articleEditor.tagsPlaceholder')} /></label>
            <div className={styles.field}><span>{t('articleEditor.license')}</span>
              <div className={styles.seg}>{(['CC0-1.0', 'CC-BY-4.0'] as const).map((l) => <button key={l} type="button" aria-pressed={w.license === l} onClick={() => set({ license: l })}>{l === 'CC0-1.0' ? 'CC0' : 'CC BY 4.0'}</button>)}</div></div>
            <div className={styles.field}><span>{t('articleEditor.checks')}</span>
              <ul className={styles.checks}>{checks.map((c) => <li key={c.text} data-ok={c.ok || undefined}>{c.ok ? <Check size={14} aria-hidden /> : <X size={14} aria-hidden />}{c.text}</li>)}</ul></div>
            {you.who && !you.who.signedIn ? (
              <button type="button" className={styles.signIn} onClick={signIn}>{t('articleEditor.signIn')}</button>
            ) : null}
            <label className={styles.agree}><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} /><span>{t('articleEditor.agree')}</span></label>
            {sharing.error ? <p role="alert" className={styles.error}>{sharing.error}</p> : null}
            <button type="button" className={styles.go} onClick={publish} disabled={!ready || !agreed || sending}>{sending ? <Loader2 size={15} className={styles.spin} aria-hidden /> : <Upload size={15} aria-hidden />}{t('articleEditor.publish')}</button>
          </aside>
        ) : null}
      </div>
      {coverAt ? (
        <CoverPicker anchor={coverAt} current={w.cover ? w.coverStyle ?? null : null} covered={Boolean(w.cover)} onClose={() => setCoverAt(null)}
          onPick={putDefault} onFile={(file) => keepCover(file, null)} onLink={coverFromLink} onRemove={() => set({ cover: null, coverStyle: null })} />
      ) : null}
      {langMenu ? (
        <ContextMenu x={langMenu.x} y={langMenu.y} onClose={() => setLangMenu(null)}
          items={addable.map((code) => ({ id: code, label: nameOf(code), onSelect: () => addLanguage(code) }))} />
      ) : null}
      {typeMenu ? (
        <ContextMenu x={typeMenu.x} y={typeMenu.y} onClose={() => setTypeMenu(null)}
          items={ARTICLE_TYPES.map((k) => ({ id: k, label: typeName(k), checked: w.type === k, onSelect: () => set({ type: k }) }))} />
      ) : null}
      <Toast toast={toast.current} />
    </div>
  );
}
