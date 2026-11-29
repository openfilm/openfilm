/**
 * Writing an article (Publish ▾ Article), on a page laid out as the article will read (library/ArticlePage): Notion's
 * page, with a cover over it, its sort, a title, a line of what it is about, then its blocks (library/ArticleBlockEditor).
 * A bar over it: whether the draft is kept, Import (Markdown, a web page, Word, Notion's export), Preview (the page
 * as it will read), Settings (its sort, tags, licence, the checks before it goes out, the word that it is the
 * author's) and Publish. Published, the page becomes the article's own.
 *
 * The draft is kept on this computer as it is written; its pictures, clips and sounds are kept by Studio until it
 * is shared (`pictures/<sha256>.<ext>`, as the Community names them).
 */
import * as React from 'react';
import { BadgeCheck, Check, ChevronDown, Eye, FileUp, ImagePlus, Loader2, PenLine, Settings2, Trash2, Upload, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { byOpenFilm, makerName } from '@/lib/library';
import { usePublicMaker } from '@/lib/community-profiles';
import { showPluginsLine } from '@/lib/plugins-window';
import { ARTICLE_TYPES, tutorialsApi, type ArticleType } from '@/lib/community-tutorials';
import { AUDIO_EXT, MEDIA_PATH, VIDEO_EXT, articleSlug, docToMarkdown, mediaOf, plainText, type DocBlock } from '@/lib/article-doc';
import { IMPORT_ACCEPT, importFile } from '@/lib/article-import';
import { useSaid, useSharing, useWho } from './CommunityShare';
import { makeOwnProfile } from '@/lib/community-start';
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
  /** its cover, `pictures/<sha256>.jpg` */
  cover: string | null;
  blocks: DocBlock[];
}
const EMPTY: ArticleDraft = { name: null, title: '', about: '', type: 'tutorial', tags: '', license: 'CC0-1.0', cover: null, blocks: [] };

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
  const sharing = useSharing(said);
  const [w, setW] = React.useState<ArticleDraft>(() => ({ ...EMPTY, ...(readDraft() ?? {}) }));
  const set = (patch: Partial<ArticleDraft>) => setW((now) => ({ ...now, ...patch }));
  const [savedAt, setSavedAt] = React.useState<number | null>(null);
  React.useEffect(() => { const id = window.setTimeout(() => { keepDraft(w); setSavedAt(Date.now()); }, 400); return () => window.clearTimeout(id); }, [w]);
  const [preview, setPreview] = React.useState(false);
  const [panel, setPanel] = React.useState(false);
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
    void makeOwnProfile({ name: you.who.suggested }).then(() => you.read()).finally(() => setMaking(false));
  }, [you.who]); // eslint-disable-line react-hooks/exhaustive-deps
  const profile = usePublicMaker(me ?? '');

  const upload = React.useCallback(async (file: File) => {
    try { return await keepArticleMedia(file); }
    catch (e) { toast.showError(e instanceof Error && e.message === 'kind' ? t('articleEditor.kindRefused') : t('articleEditor.uploadFailed')); throw e; }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const resolve = React.useCallback(async (url: string) => draftMediaUrl(url), []);

  const pickCover = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      setCoverBusy(true);
      void tutorialsApi.keepPicture(file).then((r) => set({ cover: `pictures/${r.id}.jpg` }), () => toast.showError(t('articleEditor.uploadFailed'))).finally(() => setCoverBusy(false));
    };
    input.click();
  };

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
  const media = React.useMemo(() => mediaOf(w.blocks), [w.blocks]);
  const foreign = media.filter((m) => !MEDIA_PATH.test(m));
  const checks: Array<{ ok: boolean; text: string }> = [
    { ok: Boolean(you.who?.signedIn && me), text: t(you.who?.signedIn ? (me ? 'articleEditor.checkYou' : making ? 'articleEditor.checkMaking' : 'articleEditor.checkName') : 'articleEditor.checkSignIn') },
    { ok: w.title.trim().length > 0, text: t('articleEditor.checkTitle') },
    { ok: w.about.trim().length >= 10, text: t('articleEditor.checkAbout') },
    { ok: Boolean(w.cover), text: t('articleEditor.checkCover') },
    { ok: body.length >= 50, text: t('articleEditor.checkBody') },
    { ok: !foreign.length, text: foreign.length ? t('articleEditor.checkForeign').replace('{n}', String(foreign.length)) : t('articleEditor.checkMedia').replace('{n}', String(media.length)) },
  ];
  const ready = checks.every((c) => c.ok);

  const publish = () => {
    /* not signed in: Publish signs in first (in the browser), the settings open to carry on from */
    if (you.who && !you.who.signedIn) { if (!you.signing) you.signIn(); setPanel(true); return; }
    if (!ready || !agreed) { setPanel(true); return; }
    const name = w.name ?? articleSlug(w.title);
    const all = [...new Set([...(w.cover ? [w.cover] : []), ...media])];
    sharing.start(tutorialsApi.share({
      language, agreed: true, name, title: w.title.trim(), about: w.about.trim(), body, type: w.type,
      tags: w.tags.split(/[,，、#\s]+/).map((x) => x.trim()).filter(Boolean).slice(0, 8), license: w.license,
      cover: MEDIA_PATH.exec(w.cover!)![1]!, pictures: all.filter((p) => p !== w.cover).map((p) => ({ id: MEDIA_PATH.exec(p)![1]!, as: p })),
      doc: { v: 1, blocks: w.blocks },
    }), () => {
      clearDraft();
      /* published: the page is the article's own now */
      showPluginsLine('tutorials', `${me}/${name}`);
    });
    set({ name });
  };

  const shownName = profile?.displayName || (me ? makerName(me) : t('articleEditor.you'));
  const job = sharing.job;
  const sending = sharing.busy;
  return (
    <div className={styles.page} data-community-scroll="" data-article-write="">
      <div className={styles.bar}>
        <span className={styles.state}>
          {sending ? <><Loader2 size={13} className={styles.spin} aria-hidden />{job?.state === 'uploading' && job.total ? t('articleEditor.sending').replace('{n}', String(Math.round((job.sent / job.total) * 100))) : t('articleEditor.publishing')}</>
            : savedAt ? <><Check size={13} aria-hidden />{t('articleEditor.saved')}</> : null}
        </span>
        <button type="button" className={styles.tool} onClick={runImport} disabled={importing || preview} data-article-import="">{importing ? <Loader2 size={15} className={styles.spin} aria-hidden /> : <FileUp size={15} aria-hidden />}{t('articleEditor.import')}</button>
        <button type="button" className={styles.tool} aria-pressed={preview} onClick={() => { setPreview((p) => !p); setRound((n) => n + 1); }}>{preview ? <PenLine size={15} aria-hidden /> : <Eye size={15} aria-hidden />}{t(preview ? 'articleEditor.edit' : 'articleEditor.preview')}</button>
        <button type="button" className={`${styles.tool} ${styles.line}`} aria-pressed={panel} onClick={() => setPanel((p) => !p)}><Settings2 size={15} aria-hidden />{t('articleEditor.settings')}</button>
        <button type="button" className={styles.go} onClick={publish} disabled={sending} data-article-publish="">{sending ? <Loader2 size={15} className={styles.spin} aria-hidden /> : <Upload size={15} aria-hidden />}{t('articleEditor.publish')}</button>
      </div>

      {you.who && !you.who.signedIn ? (
        <div className={styles.notice} data-article-signed-out="">
          <span>{t('articleEditor.signedOut')}</span>
          <button type="button" onClick={you.signIn} disabled={you.signing}>{you.signing ? <><Loader2 size={13} className={styles.spin} aria-hidden />{t('publishStart.signing')}</> : t('articleEditor.signIn')}</button>
        </div>
      ) : null}
      <div className={`${styles.sheet} ${panel ? styles.withPanel : ''}`}>
        <div className={styles.column}>
          {w.cover ? (
            <figure className={styles.cover}>
              <img src={draftMediaUrl(w.cover)} alt="" />
              {!preview ? (
                <span className={styles.coverTools}>
                  <button type="button" onClick={pickCover} disabled={coverBusy}><ImagePlus size={14} aria-hidden />{t('articleEditor.changeCover')}</button>
                  <button type="button" onClick={() => set({ cover: null })} aria-label={t('articleEditor.removeCover')}><Trash2 size={14} aria-hidden /></button>
                </span>
              ) : null}
            </figure>
          ) : !preview ? (
            <button type="button" className={styles.addCover} onClick={pickCover} disabled={coverBusy}>{coverBusy ? <Loader2 size={14} className={styles.spin} aria-hidden /> : <ImagePlus size={14} aria-hidden />}{t('articleEditor.addCover')}</button>
          ) : null}
          <header className={styles.head}>
            <button type="button" className={styles.type} disabled={preview} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setTypeMenu({ x: r.left, y: r.bottom + 6 }); }}>
              {typeName(w.type)}{preview ? null : <ChevronDown size={13} aria-hidden />}
            </button>
            {preview ? <h1 className={styles.titleRead}>{w.title || t('articleEditor.untitled')}</h1>
              : <Words className={styles.title} value={w.title} onChange={(title) => set({ title })} placeholder={t('articleEditor.untitled')} max={80} />}
            {preview ? (w.about ? <p className={styles.aboutRead}>{w.about}</p> : null)
              : <Words className={styles.about} value={w.about} onChange={(about) => set({ about })} placeholder={t('articleEditor.aboutPlaceholder')} max={300} />}
            <div className={styles.byline}>
              {me ? <MakerPicture name={me} size={36} avatar={profile?.avatar ?? null} fallback={<MakerMark name={me} size={36} />} /> : <span className={styles.nobody} />}
              <span className={styles.who}><b>{shownName}{me && byOpenFilm(me) ? <BadgeCheck size={15} className={styles.tick} aria-hidden /> : null}</b>
                <small>{t('articleEditor.draftLine').replace('{n}', String(Math.max(1, Math.round(plainText(w.blocks).length / (/^(zh|ja|ko)/.test(language) ? 450 : 1000)))))}</small></span>
            </div>
          </header>
          <div className={styles.blocks}>
            <React.Suspense fallback={<p className={styles.loading}>…</p>}>
              <ArticleBlockEditor key={`${round}:${preview ? 'read' : 'edit'}`} initial={w.blocks} editable={!preview}
                onChange={(blocks) => set({ blocks })} uploadFile={upload} resolveFileUrl={resolve} onEditor={(ed) => { editor.current = ed; }} />
            </React.Suspense>
          </div>
        </div>

        {panel ? (
          <aside className={styles.panel} aria-label={t('articleEditor.settings')}>
            <div className={styles.panelHead}><h2>{t('articleEditor.settings')}</h2><button type="button" onClick={() => setPanel(false)} aria-label={t('articleEditor.close')}><X size={16} aria-hidden /></button></div>
            <div className={styles.field}><span>{t('articleEditor.type')}</span>
              <div className={styles.seg}>{ARTICLE_TYPES.map((k) => <button key={k} type="button" aria-pressed={w.type === k} onClick={() => set({ type: k })}>{typeName(k)}</button>)}</div></div>
            <label className={styles.field}><span>{t('articleEditor.tags')}</span>
              <input value={w.tags} onChange={(e) => set({ tags: e.target.value })} placeholder={t('articleEditor.tagsPlaceholder')} /></label>
            <div className={styles.field}><span>{t('articleEditor.license')}</span>
              <div className={styles.seg}>{(['CC0-1.0', 'CC-BY-4.0'] as const).map((l) => <button key={l} type="button" aria-pressed={w.license === l} onClick={() => set({ license: l })}>{l === 'CC0-1.0' ? 'CC0' : 'CC BY 4.0'}</button>)}</div></div>
            <div className={styles.field}><span>{t('articleEditor.checks')}</span>
              <ul className={styles.checks}>{checks.map((c) => <li key={c.text} data-ok={c.ok || undefined}>{c.ok ? <Check size={14} aria-hidden /> : <X size={14} aria-hidden />}{c.text}</li>)}</ul></div>
            {you.who && !you.who.signedIn ? (
              <button type="button" className={styles.signIn} onClick={you.signIn} disabled={you.signing}>{you.signing ? <><Loader2 size={13} className={styles.spin} aria-hidden />{t('publishStart.signing')}</> : t('articleEditor.signIn')}</button>
            ) : null}
            <label className={styles.agree}><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} /><span>{t('articleEditor.agree')}</span></label>
            {sharing.error ? <p role="alert" className={styles.error}>{sharing.error}</p> : null}
            <button type="button" className={styles.go} onClick={publish} disabled={!ready || !agreed || sending}>{sending ? <Loader2 size={15} className={styles.spin} aria-hidden /> : <Upload size={15} aria-hidden />}{t('articleEditor.publish')}</button>
          </aside>
        ) : null}
      </div>
      {typeMenu ? (
        <ContextMenu x={typeMenu.x} y={typeMenu.y} onClose={() => setTypeMenu(null)}
          items={ARTICLE_TYPES.map((k) => ({ id: k, label: typeName(k), checked: w.type === k, onSelect: () => set({ type: k }) }))} />
      ) : null}
      <Toast toast={toast.current} />
    </div>
  );
}
