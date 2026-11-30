/**
 * Publishing a film (Publish ▾ Film, or a project's 分享到社区): a page laid out as the film's page in the Community will
 * read (library/FilmPage), as an article is written on its own page (library/ArticleWritePage, whose bar and settings
 * panel it shares). Its render plays at the top: made here when it has none or the film changed since, how far it is said
 * in the player. Under it its cover, chosen from the render's frames, the frame playing, or a picture of one's own (the
 * project's cover, which its card shows); its title and the line about it, written in place; its chapters as its
 * timeline gives them, each renamed or taken out, one added where it plays; its 说明, the project's README.md, read as the
 * Community shows it and written in the article editor, saved back into the project (where the agent reads it too).
 *
 * At the right, its settings: its kind, the parts that go with it, its tags, the language of its words and what is
 * spoken in it, its licence, what changed (shared again), the checks before it goes, the person's word that it is
 * theirs, Publish. Preview shows its page as it will read. Published, the page is its own page, under review.
 *
 * The draft (its words, kind, tags, languages, chapters) is kept on this computer, by project, until it is published.
 */
import * as React from 'react';
import { BookOpen, Check, Eye, FileText, ImagePlus, Loader2, PenLine, Plus, RotateCcw, Settings2, Upload, X } from 'lucide-react';
import { api } from '@/api';
import { useLanguage, useT } from '@/i18n';
import { usePart } from '@/studio/parts';
import { keepFilmName, sharedFilmName, type FilmPart, type FilmShareable } from '@/lib/community-share';
import { namesFor } from '@/lib/community-share-names';
import { askSignIn } from '@/lib/sign-in-gate';
import { usePublicMaker } from '@/lib/community-profiles';
import { inLanguage } from '../SkillPage';
import { usePlugins } from '@/lib/plugins';
import { showPluginsLine } from '@/lib/plugins-window';
import { docToMarkdown, type DocBlock } from '@/lib/article-doc';
import { makerName } from '@/lib/library';
import { sizeOf, timeOf, useFilms, type FilmChapter, type FilmExample } from '@/lib/film-pages';
import { ArticleBody, parseDoc } from './Article';
import { FILM_KINDS, FILM_PROBLEM, useSaid, useSharing, useWho } from './CommunityShare';
import { MakerMark } from './CommunityHome';
import { FilmPage } from './FilmPage';
import { FilmPlayer, type FilmPlayerHandle } from './FilmPlayer';
import { MakerPicture } from './WorkPage';
import type { ArticleEditor } from './article-blocks';
import { Toast, useToast } from '../Toast';
import page from './ArticleWritePage.module.css';
import styles from './FilmPublishPage.module.css';

const ArticleBlockEditor = React.lazy(() => import('./ArticleBlockEditor'));

/** The languages a film's words are written in (the Community's five). */
const WORDS_LANGUAGES = ['en', 'zh-CN', 'ja', 'ko', 'es'] as const;

/** A film being published, as this computer keeps it until it is. */
interface FilmDraft {
  title: string; about: string; kind: string; tags: string;
  /** the language its words are in; what is spoken in it: `same` (that language), `none`, or another */
  words: string; spoken: string;
  /** its chapters as the person left them; null: as its timeline gives them */
  chapters: FilmChapter[] | null;
  notes: string;
  /** the parts chosen beside its edit, which always goes */
  chosen: Record<string, boolean>;
}
const draftAt = (projectId: string) => `openfilm.film-draft:${projectId}`;
function readDraft(projectId: string): Partial<FilmDraft> | null {
  try { const raw = JSON.parse(localStorage.getItem(draftAt(projectId)) ?? 'null') as unknown; return raw && typeof raw === 'object' ? raw as Partial<FilmDraft> : null; } catch { return null; }
}
function keepDraft(projectId: string, draft: FilmDraft) { try { localStorage.setItem(draftAt(projectId), JSON.stringify(draft)); } catch { /* storage full or off: not kept */ } }
function clearDraft(projectId: string) { try { localStorage.removeItem(draftAt(projectId)); } catch { /* off */ } }

/** Autosizing words, as the article page's head: a title or a line. */
function Words({ value, onChange, placeholder, className, max }: { value: string; onChange: (v: string) => void; placeholder: string; className: string; max: number }) {
  const ref = React.useRef<HTMLTextAreaElement>(null);
  React.useLayoutEffect(() => { const el = ref.current; if (el) { el.style.height = '0px'; el.style.height = `${el.scrollHeight}px`; } }, [value]);
  return (
    <textarea ref={ref} rows={1} className={className} value={value} placeholder={placeholder} maxLength={max} spellCheck
      onChange={(e) => onChange(e.target.value.replace(/\n/g, ' '))} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} />
  );
}

/** A project's file by its path, as Studio serves its pictures (`what: poster`) and frames. */
const projectMedia = (projectId: string, path: string, more = '') => `/api/projects/${encodeURIComponent(projectId)}/media?path=${encodeURIComponent(path)}${more}`;

/**
 * A film's 说明, the project's README.md: read as its page will show it, written in the article editor (its pictures
 * put in the project's pictures/ folder) or as Markdown, and saved back into the project after each change, the last one
 * saved told apart (written meanwhile by the agent or by hand: read again, nothing overwritten). A README the editor
 * cannot keep as it is (with HTML in it) is written as Markdown.
 */
function FilmReadme({ projectId, onText }: { projectId: string; onText: (text: string) => void }) {
  const t = useT();
  const base = `/api/projects/${encodeURIComponent(projectId)}`;
  const [kept, setKept] = React.useState<{ path: string; text: string; rev: string | null } | null>(null);
  const [mode, setMode] = React.useState<'read' | 'edit' | 'markdown'>('read');
  const [text, setText] = React.useState('');
  const [problem, setProblem] = React.useState<string | null>(null);
  const read = React.useCallback(() => fetch(`${base}/readme`).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((r: { path: string; text: string; rev: string | null }) => { setKept(r); setText(r.text); onText(r.text); setProblem(null); }, () => setProblem(t('publish.readmeUnread'))), [base, t, onText]);
  React.useEffect(() => { void read(); }, [read]);
  const now = React.useRef({ kept, text });
  now.current = { kept, text };
  /* one save at a time, each from what the one before left */
  const saving = React.useRef<Promise<void>>(Promise.resolve());
  const save = React.useCallback(() => {
    const run = async () => {
      const { kept: was, text: next } = now.current;
      if (!was || next === was.text || (!was.rev && !next.trim())) return;
      const res = await fetch(`${base}/page`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: was.path, text: next, expect: was.rev }) }).catch(() => null);
      if (res?.ok) {
        const { rev } = await res.json() as { rev: string | null };
        const saved = { ...was, text: next, rev };
        now.current = { kept: saved, text: now.current.text };
        setKept(saved); setProblem(null); onText(next);
        return;
      }
      if (res?.status === 409) { setProblem(t('publish.readmeChanged')); setMode('read'); void read(); return; }
      setProblem(t('publish.readmeUnsaved'));
    };
    saving.current = saving.current.then(run, run);
    return saving.current;
  }, [base, read, t, onText]);
  React.useEffect(() => () => { void save(); }, [save]);
  /* saved a moment after the last change, and as the page goes */
  const later = React.useRef<number | undefined>(undefined);
  const change = (next: string) => { setText(next); now.current = { kept: now.current.kept, text: next }; window.clearTimeout(later.current); later.current = window.setTimeout(() => void save(), 800); };

  /* the article editor's blocks from the Markdown, read by the editor itself; what it gives back, written as Markdown */
  const loaded = React.useRef<string | null>(null);
  const onEditor = React.useCallback((ed: ArticleEditor) => {
    const blocks = ed.tryParseMarkdownToBlocks(now.current.text) as unknown as DocBlock[];
    loaded.current = docToMarkdown(blocks);
    ed.replaceBlocks(ed.document, blocks as never);
  }, []);
  const onBlocks = (blocks: DocBlock[]) => {
    const md = docToMarkdown(blocks);
    /* nothing changed by the person: the editor's own reading of it is not written back */
    if (loaded.current === null || md === loaded.current) return;
    loaded.current = md;
    change(md);
  };
  const upload = React.useCallback(async (file: File) => {
    const ending = (/\.([a-z0-9]{1,5})$/i.exec(file.name)?.[1] ?? 'jpg').toLowerCase();
    const stem = file.name.replace(/\.[^.]+$/, '').normalize('NFKD').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 40) || 'picture';
    const res = await fetch(`${base}/files?path=${encodeURIComponent(`pictures/${stem}.${ending}`)}`, { method: 'PUT', body: file });
    if (!res.ok) { setProblem(t('publish.readmeUnsaved')); throw new Error('not kept'); }
    return (await res.json() as { path: string }).path;
  }, [base, t]);
  const resolve = React.useCallback(async (url: string) => (/^[a-z][\w+.-]*:/i.test(url) || url.startsWith('/') ? url : projectMedia(projectId, url.replace(/^\.\//, ''), '&what=poster')), [projectId]);
  const picture = (path: string) => (/^[a-z][\w+.-]*:/i.test(path) ? null : projectMedia(projectId, path.replace(/^\.\//, ''), '&what=poster'));
  /* HTML in it (outside code): the editor would not keep it, so it is written as Markdown */
  const html = /(^|\n)[^`\n]*<\/?[a-zA-Z][^>]*>/.test(text.replace(/```[\s\S]*?```/g, ''));
  const blocks = React.useMemo(() => (mode === 'read' ? parseDoc(text).blocks : []), [mode, text]);

  return (
    <section className={styles.readme} data-film-readme={kept?.path ?? ''}>
      <header className={styles.sectionHead}>
        <h2>{t('publish.readmeTitle')}<small>{t('publish.readmeOptional')}</small></h2>
        <span className={styles.sectionTools}>
          {mode === 'read' ? (
            <>
              {!html ? <button type="button" className={page.tool} onClick={() => setMode('edit')} disabled={!kept} data-film-readme-edit=""><PenLine size={14} aria-hidden />{t('filmPublish.readmeEdit')}</button> : null}
              <button type="button" className={page.tool} onClick={() => setMode('markdown')} disabled={!kept}><FileText size={14} aria-hidden />{t('filmPublish.readmeMarkdown')}</button>
            </>
          ) : (
            <button type="button" className={`${page.tool} ${page.line}`} onClick={() => { void save(); setMode('read'); }} data-film-readme-done=""><Check size={14} aria-hidden />{t('filmPublish.readmeDone')}</button>
          )}
        </span>
      </header>
      <p className={styles.sectionHint}>{t('publish.readmeHint')}</p>
      {mode === 'edit' ? (
        <div className={styles.editor}>
          <React.Suspense fallback={<p className={styles.muted}>…</p>}>
            <ArticleBlockEditor initial={[]} editable onChange={onBlocks} uploadFile={upload} resolveFileUrl={resolve} onEditor={onEditor} />
          </React.Suspense>
        </div>
      ) : mode === 'markdown' ? (
        <textarea className={styles.markdown} value={text} onChange={(e) => change(e.target.value)} onBlur={() => void save()} maxLength={50_000} rows={14}
          placeholder={t('publish.readmePlaceholder')} aria-label={t('publish.readmeTitle')} />
      ) : text.trim() ? (
        <div className={styles.readmeRead}><ArticleBody blocks={blocks} picture={picture} /></div>
      ) : (
        <button type="button" className={styles.readmeEmpty} onClick={() => setMode(html ? 'markdown' : 'edit')} disabled={!kept}><PenLine size={15} aria-hidden />{t('publish.readmeEmpty')}</button>
      )}
      {problem ? <p role="status" className={styles.warn}>{problem}</p> : null}
    </section>
  );
}

/** Its chapters, each renamed or taken out (its stretch goes to the one before), one added where it plays. */
function Chapters({ chapters, duration, at, onChange, onSeek }: {
  chapters: FilmChapter[]; duration: number | null; at: () => number; onChange: (next: FilmChapter[]) => void; onSeek: (t: number) => void;
}) {
  const t = useT();
  const [now, setNow] = React.useState(0);
  React.useEffect(() => { const id = window.setInterval(() => setNow(at()), 500); return () => window.clearInterval(id); }, [at]);
  const remove = (i: number) => {
    const next = chapters.map((c) => ({ ...c }));
    if (i === 0 && next[1]) next[1].from = 0;
    else if (next[i - 1]) next[i - 1]!.to = next[i]!.to;
    next.splice(i, 1);
    onChange(next.length > 1 ? next : []);
  };
  const add = () => {
    const end = duration ?? 0;
    const when = Math.round(now * 10) / 10;
    if (!(when > 1 && when < end - 1)) return;
    if (!chapters.length) { onChange([{ title: t('filmPublish.chapterFirst'), from: 0, to: when }, { title: t('filmPublish.chapterNew'), from: when, to: end }]); return; }
    const i = chapters.findIndex((c) => when >= c.from && when < c.to);
    const c = chapters[i];
    if (!c || when - c.from < 1 || c.to - when < 1) return;
    onChange([...chapters.slice(0, i), { ...c, to: when }, { title: t('filmPublish.chapterNew'), from: when, to: c.to }, ...chapters.slice(i + 1)]);
  };
  const near = chapters.some((c) => Math.abs(c.from - now) < 1) || !(now > 1 && now < (duration ?? 0) - 1);
  return (
    <section className={styles.chapters} data-film-publish-chapters="">
      <header className={styles.sectionHead}>
        <h2>{t('filmPublish.chapters')}</h2>
        <button type="button" className={page.tool} onClick={add} disabled={near} data-film-chapter-add=""><Plus size={14} aria-hidden />{t('filmPublish.chapterAdd').replace('{time}', timeOf(now))}</button>
      </header>
      <p className={styles.sectionHint}>{chapters.length ? t('filmPublish.chaptersHint') : t('filmPublish.chaptersNone')}</p>
      {chapters.length ? (
        <ol className={styles.chapterList}>
          {chapters.map((c, i) => (
            <li key={`${c.from}-${i}`}>
              <button type="button" className={styles.chapterTime} onClick={() => onSeek(c.from)}>{timeOf(c.from)}</button>
              <input value={c.title} maxLength={80} aria-label={t('filmPublish.chapters')} onChange={(e) => onChange(chapters.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))} />
              <button type="button" className={styles.chapterRemove} onClick={() => remove(i)} aria-label={t('filmPublish.chapterRemove')} title={t('filmPublish.chapterRemove')}><X size={14} aria-hidden /></button>
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}

export function FilmPublishPage({ projectId }: { projectId: string }) {
  const t = useT();
  const language = useLanguage();
  const toast = useToast();
  const filmShare = usePart('community.film');
  const plain = useSaid();
  const said = (code: string | null | undefined, message: string) => (code && FILM_PROBLEM[code] ? t(`assetDrawer.${FILM_PROBLEM[code]}`).replace('{file}', () => message.split(' ')[0] ?? '') : plain(code, message));
  const you = useWho();
  const sharing = useSharing(said);
  const me = you.who?.profile?.name ?? null;
  const profile = usePublicMaker(me ?? '');
  const films = useFilms();
  const plugins = usePlugins();

  /* what of the project would go (the film library's: its parts, render, chapters), read again once a render is made */
  const [film, setFilm] = React.useState<(FilmShareable & { chapters?: FilmChapter[] }) | null>(null);
  const [filmError, setFilmError] = React.useState<string | null>(null);
  const [read, setRead] = React.useState(0);
  React.useEffect(() => {
    let live = true;
    setFilmError(null);
    if (!filmShare) { setFilmError(t('publish.renderStopped')); return () => {}; }
    void filmShare.read(projectId).then((r) => { if (live) setFilm(r); }, (e) => { if (live) setFilmError(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, [projectId, read, filmShare, t]);

  /* the draft: what was kept of it, else its project's name and the person's language (OpenFilm's own: English) */
  const [d, setD] = React.useState<FilmDraft>(() => {
    const kept = readDraft(projectId);
    return { title: '', about: '', kind: '', tags: '', words: '', spoken: 'same', chapters: null, notes: '', chosen: {}, ...kept };
  });
  const set = (patch: Partial<FilmDraft>) => setD((now) => ({ ...now, ...patch }));
  React.useEffect(() => { if (film && !d.title) set({ title: film.title.slice(0, 80) }); }, [film]); // eslint-disable-line react-hooks/exhaustive-deps
  const words = d.words || (me === 'openfilm' ? 'en' : WORDS_LANGUAGES.find((l) => l === language) ?? 'en');
  const [savedAt, setSavedAt] = React.useState<number | null>(null);
  React.useEffect(() => { const id = window.setTimeout(() => { if (!sharing.done) { keepDraft(projectId, d); setSavedAt(Date.now()); } }, 400); return () => window.clearTimeout(id); }, [d, projectId, sharing.done]);

  const [panel, setPanel] = React.useState(false);
  const [preview, setPreview] = React.useState(false);
  const [agreed, setAgreed] = React.useState(false);
  const [readme, setReadme] = React.useState('');
  const player = React.useRef<FilmPlayerHandle>(null);
  const at = React.useCallback(() => player.current?.time() ?? 0, []);

  /* its render, made here when it has none or the film changed since */
  const [rendering, setRendering] = React.useState<number | null>(null);
  const [renderError, setRenderError] = React.useState<string | null>(null);
  const makeRender = async () => {
    if (!filmShare) return;
    setRenderError(null); setRendering(0);
    try {
      await filmShare.render(projectId, (progress) => setRendering(Math.max(0, Math.min(1, progress))));
      setRendering(null); setRead((n) => n + 1);
    } catch (e) { setRendering(null); setRenderError((e as { code?: string }).code === 'stopped' ? t('publish.renderStopped') : e instanceof Error ? e.message : String(e)); }
  };
  /* the project's folder as Studio serves it: its render is played from there, as it is */
  const [folder, setFolder] = React.useState<string | null>(null);
  React.useEffect(() => { let live = true; void api.read(projectId).then((r) => { if (live) setFolder(r.folder); }, () => {}); return () => { live = false; }; }, [projectId]);
  const render = film?.render ?? null;
  const renderAt = render ? Date.parse(render.at) || 0 : 0;
  const renderUrl = render && folder ? `${folder}${render.name.split('/').map(encodeURIComponent).join('/')}?of-original=1&v=${renderAt}` : null;
  const duration = film?.duration ?? null;

  /* its cover: the project's, set from a frame of the render, the frame playing, or a picture */
  const [coverAt, setCoverAt] = React.useState(0);
  const [covering, setCovering] = React.useState(false);
  const poster = `/api/projects/${encodeURIComponent(projectId)}/poster?v=${coverAt}`;
  const frameUrl = (seconds: number, w: number) => (render ? projectMedia(projectId, render.name, `&what=frame&ms=${Math.round(seconds * 1000)}&w=${w}&v=${renderAt}`) : '');
  const frames = React.useMemo(() => (render && duration ? Array.from({ length: 6 }, (_, i) => Math.round(duration * ((i + 0.5) / 6) * 10) / 10) : []), [render, duration]);
  const setCover = async (from: { file: Blob } | { seconds: number }) => {
    setCovering(true);
    try {
      const file = 'file' in from ? from.file : await fetch(frameUrl(from.seconds, 1280)).then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))));
      await api.setCover(projectId, { file });
      setCoverAt(Date.now());
    } catch { toast.showError(t('filmPublish.coverFailed')); } finally { setCovering(false); }
  };
  const pickPicture = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = () => { const file = input.files?.[0]; if (file) void setCover({ file }); };
    input.click();
  };

  /* its chapters: as the person left them, else as its timeline gives them */
  const chapters = d.chapters ?? film?.chapters ?? [];
  const tags = d.tags.split(/[,，、#\s]+/).map((x) => x.trim()).filter(Boolean).slice(0, 8);
  const spoken = d.spoken === 'same' ? words : d.spoken;

  /* the parts chosen, and how much goes besides its render (which has a gigabyte of its own) */
  const parts: FilmPart[] = film ? film.parts.filter((p) => p.always || d.chosen[p.id]).map((p) => p.id) : [];
  const chosenTotal = film ? film.parts.filter((p) => parts.includes(p.id)).reduce((n, p) => ({ files: n.files + p.files, bytes: n.bytes + p.bytes }), { files: 0, bytes: 0 }) : { files: 0, bytes: 0 };
  const renderBytes = render?.bytes ?? 0;
  const total = { files: chosenTotal.files, bytes: Math.max(0, chosenTotal.bytes - renderBytes) };
  const limits = film?.limits as (FilmShareable['limits'] & { renderBytes?: number }) | undefined;
  const over = Boolean(film) && (total.bytes > (limits?.bytes ?? Infinity) || total.files > (limits?.files ?? Infinity) || renderBytes > (limits?.renderBytes ?? Infinity));
  const labelOf = (id: FilmPart) => {
    const own = filmShare?.label?.(id);
    if (own) return own;
    const plugin = plugins.find((p) => p.id === id);
    const name = (plugin && inLanguage(plugin.title, language)) ?? id;
    return { title: name, note: t('assetDrawer.shareFilmPartNote_plugin').split('{plugin}').join(name) };
  };

  const signedIn = Boolean(you.who?.signedIn);
  const checks: Array<{ ok: boolean; text: string }> = [
    { ok: Boolean(signedIn && me), text: t(signedIn ? (me ? 'articleEditor.checkYou' : 'articleEditor.checkName') : 'articleEditor.checkSignIn') },
    { ok: Boolean(film) && !film?.problem && !over, text: t('publish.checkFilm') },
    { ok: Boolean(render) && !render?.stale && rendering === null, text: t('publish.checkRender') },
    { ok: d.title.trim().length > 0, text: t('publish.checkTitle') },
    { ok: d.about.trim().length >= 10 && d.about.trim().length <= 300, text: t('publish.checkAbout') },
  ];
  const ready = checks.every((c) => c.ok);
  const name = (film?.shared?.name ?? sharedFilmName(projectId)) || (namesFor([{ title: d.title || 'film', media: 'film' }])[0] ?? 'film');
  const signIn = () => askSignIn('publish', { then: () => { you.read(); setPanel(true); } });
  const publish = () => {
    if (you.who && !signedIn) { signIn(); return; }
    if (!ready || !agreed || !filmShare || !film) { setPanel(true); return; }
    sharing.start(filmShare.share(projectId, {
      language: words, agreed: true, name, title: d.title.trim(), about: d.about.trim(), ...(d.kind ? { category: d.kind } : {}), parts,
      ...(d.notes.trim() && film.shared ? { notes: d.notes.trim() } : {}), chapters, ...(tags.length ? { tags } : {}), spoken,
    }), () => { keepFilmName(projectId, name); clearDraft(projectId); });
  };

  /* the page as the Community will show it: the preview, and once published, its own page under review */
  const shownFilm = React.useMemo<FilmExample>(() => ({
    id: `${me ?? 'you'}.${name}`, title: d.title.trim() || t('publish.untitled'), description: d.about.trim(), poster, video: renderUrl, duration,
    url: '', category: d.kind || null, segments: chapters, owner: me ?? undefined, shared: true, tags, language: words, spoken,
    contents: { parts, files: chosenTotal.files, bytes: chosenTotal.bytes },
  }), [me, name, d.title, d.about, d.kind, poster, renderUrl, duration, chapters, tags, words, spoken, parts, chosenTotal.files, chosenTotal.bytes, t]); // eslint-disable-line react-hooks/exhaustive-deps
  const shownReadme = React.useMemo(() => (readme.trim() ? { body: readme, picture: (path: string) => (/^[a-z][\w+.-]*:/i.test(path) ? null : projectMedia(projectId, path.replace(/^\.\//, ''), '&what=poster')) } : null), [readme, projectId]);
  const onReadme = React.useCallback((text: string) => setReadme(text), []);
  /* its title, until the person writes one: its 说明's first heading, else its project's name */
  React.useEffect(() => {
    const heading = /^#[ \t]+(.+?)[ \t#]*$/m.exec(readme)?.[1]?.replace(/[`*_~]/g, '').trim();
    if (heading && (!d.title || d.title === film?.title.slice(0, 80))) set({ title: heading.slice(0, 80) });
  }, [readme, film]); // eslint-disable-line react-hooks/exhaustive-deps

  if (sharing.done || preview) {
    const banner = sharing.done ? (
      <div className={styles.banner} data-film-review="">
        <b>{t('filmPublish.review')}</b><span>{t('filmPublish.reviewText')}</span>
        <button type="button" onClick={() => showPluginsLine('studio', 'guide:film')}><BookOpen size={14} aria-hidden />{t('filmPublish.guide')}</button>
      </div>
    ) : (
      <div className={styles.banner} data-film-preview="">
        <b>{t('articleEditor.preview')}</b><span>{t('filmPublish.previewing')}</span>
        <button type="button" onClick={() => setPreview(false)}><PenLine size={14} aria-hidden />{t('filmPublish.backToEdit')}</button>
      </div>
    );
    return <FilmPage film={shownFilm} films={films ?? []} onRemix={() => {}} pending={{ banner, readme: shownReadme }} />;
  }

  const job = sharing.job as (typeof sharing.job & { encoding?: number }) | null;
  const sending = sharing.busy;
  const shownName = profile?.displayName || (me ? makerName(me) : t('articleEditor.you'));
  return (
    <div className={page.page} data-community-scroll="" data-film-publish={projectId}>
      <div className={page.bar}>
        <span className={page.state}>
          {sending ? <><Loader2 size={13} className={page.spin} aria-hidden />{
            job?.state === 'preparing' && job.encoding !== undefined ? t('film.encoding').replace('{n}', String(Math.round(job.encoding * 100)))
              : job?.state === 'uploading' && job.total ? t('articleEditor.sending').replace('{n}', String(Math.round((job.sent / job.total) * 100))) : t('articleEditor.publishing')}</>
            : savedAt ? <><Check size={13} aria-hidden />{t('articleEditor.saved')}</> : null}
        </span>
        <button type="button" className={page.tool} onClick={() => setPreview(true)} disabled={!film} data-film-publish-preview=""><Eye size={15} aria-hidden />{t('articleEditor.preview')}</button>
        <button type="button" className={`${page.tool} ${page.line}`} aria-pressed={panel} onClick={() => setPanel((p) => !p)}><Settings2 size={15} aria-hidden />{t('articleEditor.settings')}</button>
        <button type="button" className={page.go} onClick={publish} disabled={sending} data-film-publish-go="">{sending ? <Loader2 size={15} className={page.spin} aria-hidden /> : <Upload size={15} aria-hidden />}{t('articleEditor.publish')}</button>
      </div>

      <div className={`${page.sheet} ${panel ? page.withPanel : ''}`}>
        <div className={styles.column}>
          {/* its render, playing; made here when it has none or the film changed since */}
          <div className={styles.stage}>
            <FilmPlayer ref={player} src={render && rendering === null ? renderUrl : null} poster={poster} duration={duration} chapters={chapters} label={d.title} still
              empty={rendering !== null || !render || render.stale ? (
                <div className={styles.renderNote}>
                  <p>{rendering !== null ? t('publish.renderRunning').replace('{n}', String(Math.round(rendering * 100)))
                    : renderError ? t('publish.renderFailed').replace('{why}', renderError)
                      : render ? t('publish.renderStale').replace('{date}', new Date(renderAt).toLocaleString(language)) : t('publish.renderNone')}</p>
                  {rendering !== null ? <span className={styles.progress}><i style={{ width: `${Math.round(rendering * 100)}%` }} /></span>
                    : <button type="button" onClick={() => void makeRender()} data-film-render-make="">{render ? <RotateCcw size={14} aria-hidden /> : null}{t(render ? 'publish.renderAgain' : 'publish.renderMake')}</button>}
                </div>
              ) : undefined} />
          </div>
          {render && !render.stale && rendering === null ? (
            <p className={styles.renderLine}>
              <span>{t('publish.renderReady').replace('{size}', sizeOf(render.bytes, language)).replace('{date}', new Date(renderAt).toLocaleString(language))}</span>
              <button type="button" onClick={() => void makeRender()}><RotateCcw size={13} aria-hidden />{t('publish.renderAgain')}</button>
            </p>
          ) : null}
          {filmError ? <p role="alert" className={styles.warn}>{filmError}</p> : null}
          {film?.problem ? <p role="alert" className={styles.warn}>{said(film.problem, film.file ?? '')}</p> : null}

          {/* its cover: what its card shows */}
          <section className={styles.cover} data-film-publish-cover="">
            <header className={styles.sectionHead}><h2>{t('filmPublish.cover')}</h2>{covering ? <Loader2 size={14} className={page.spin} aria-hidden /> : null}</header>
            <p className={styles.sectionHint}>{t('filmPublish.coverHint')}</p>
            <div className={styles.covers}>
              <figure className={styles.coverNow} aria-current="true"><img src={poster} alt="" /><figcaption>{t('filmPublish.coverCurrent')}</figcaption></figure>
              {frames.map((s) => (
                <button key={s} type="button" className={styles.coverPick} onClick={() => void setCover({ seconds: s })} disabled={covering} title={timeOf(s)}>
                  <img src={frameUrl(s, 320)} alt="" loading="lazy" /><span>{timeOf(s)}</span>
                </button>
              ))}
              <button type="button" className={styles.coverTool} onClick={() => void setCover({ seconds: at() })} disabled={covering || !render}><ImagePlus size={16} aria-hidden />{t('filmPublish.coverNow')}</button>
              <button type="button" className={styles.coverTool} onClick={pickPicture} disabled={covering}><Upload size={16} aria-hidden />{t('filmPublish.coverUpload')}</button>
            </div>
          </section>

          {/* its title, the line about it, whose it is */}
          <header className={styles.head}>
            <Words className={page.title} value={d.title} onChange={(title) => set({ title })} placeholder={t('publish.untitled')} max={80} />
            <span className={styles.count}>{d.title.trim().length} / 80</span>
            <Words className={page.about} value={d.about} onChange={(about) => set({ about })} placeholder={t('filmPublish.aboutPlaceholder')} max={300} />
            <span className={styles.count} data-short={d.about.trim().length < 10 || undefined}>{d.about.trim().length} / 300</span>
            <div className={page.byline}>
              {me ? <MakerPicture name={me} size={36} avatar={profile?.avatar ?? null} fallback={<MakerMark name={me} size={36} />} /> : <span className={page.nobody} />}
              <span className={page.who}><b>{shownName}</b><small>{t('filmPublish.draftLine')}</small></span>
            </div>
          </header>

          <Chapters chapters={chapters} duration={duration} at={at} onChange={(next) => set({ chapters: next })} onSeek={(s) => player.current?.seek(s, true)} />
          <FilmReadme projectId={projectId} onText={onReadme} />
        </div>

        {panel ? (
          <aside className={page.panel} aria-label={t('articleEditor.settings')}>
            <div className={page.panelHead}><h2>{t('articleEditor.settings')}</h2><button type="button" onClick={() => setPanel(false)} aria-label={t('articleEditor.close')}><X size={16} aria-hidden /></button></div>
            <div className={page.field}><span>{t('filmPublish.kind')}</span>
              <div className={page.seg}>{FILM_KINDS.map((k) => <button key={k} type="button" aria-pressed={d.kind === k} onClick={() => set({ kind: d.kind === k ? '' : k })}>{t(`gallery.cat.${k}`)}</button>)}</div></div>
            {film ? (
              <div className={page.field}><span>{t('filmPublish.parts')}<em className={styles.total} data-over={over || undefined}>{t('filmPublish.partsTotal').replace('{size}', sizeOf(total.bytes, language)).replace('{max}', sizeOf(limits?.bytes ?? 0, language))}</em></span>
                <div className={styles.parts}>
                  {film.parts.map((p) => {
                    const label = labelOf(p.id);
                    const on = p.always || Boolean(d.chosen[p.id]);
                    return (
                      <label key={p.id} className={styles.part} data-on={on || undefined} data-film-part={p.id}>
                        <input type="checkbox" checked={on} disabled={p.always} onChange={(e) => { if (!p.always) set({ chosen: { ...d.chosen, [p.id]: e.target.checked } }); }} />
                        <span><b>{label.title}<small>{t('assetDrawer.shareFilmCount').replace('{n}', p.files.toLocaleString(language)).replace('{size}', sizeOf(p.bytes, language))}</small></b><em>{label.note}</em></span>
                      </label>
                    );
                  })}
                </div></div>
            ) : null}
            <label className={page.field}><span>{t('articleEditor.tags')}</span>
              <input value={d.tags} onChange={(e) => set({ tags: e.target.value })} placeholder={t('articleEditor.tagsPlaceholder')} /></label>
            <div className={page.field}><span>{t('filmPublish.languages')}</span>
              <label className={styles.pick}><em>{t('filmPublish.wordsLanguage')}</em>
                <select value={words} onChange={(e) => set({ words: e.target.value })}>{WORDS_LANGUAGES.map((l) => <option key={l} value={l}>{new Intl.DisplayNames([language], { type: 'language' }).of(l) ?? l}</option>)}</select></label>
              <label className={styles.pick}><em>{t('filmPublish.spoken')}</em>
                <select value={d.spoken} onChange={(e) => set({ spoken: e.target.value })}>
                  <option value="same">{t('filmPublish.spokenSame')}</option>
                  <option value="none">{t('film.noDialogue')}</option>
                  {WORDS_LANGUAGES.filter((l) => l !== words).map((l) => <option key={l} value={l}>{new Intl.DisplayNames([language], { type: 'language' }).of(l) ?? l}</option>)}
                </select></label></div>
            <div className={page.field}><span>{t('articleEditor.license')}</span><p className={styles.license}>{t('filmPublish.license')}</p></div>
            {film?.shared ? (
              <label className={page.field}><span>{t('publish.notes')}</span>
                <input value={d.notes} onChange={(e) => set({ notes: e.target.value })} placeholder={t('publish.notesHint')} maxLength={500} /></label>
            ) : null}
            <div className={page.field}><span>{t('articleEditor.checks')}</span>
              <ul className={page.checks}>{checks.map((c) => <li key={c.text} data-ok={c.ok || undefined}>{c.ok ? <Check size={14} aria-hidden /> : <X size={14} aria-hidden />}{c.text}</li>)}</ul></div>
            {you.who && !signedIn ? <button type="button" className={page.signIn} onClick={signIn}>{t('articleEditor.signIn')}</button> : null}
            <label className={page.agree}><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} /><span>{t('publish.rightsFilm')} CC BY 4.0</span></label>
            {sharing.error ? <p role="alert" className={page.error}>{sharing.error}</p> : null}
            <button type="button" className={page.go} onClick={publish} disabled={!ready || !agreed || sending}>{sending ? <Loader2 size={15} className={page.spin} aria-hidden /> : <Upload size={15} aria-hidden />}{t('articleEditor.publish')}</button>
          </aside>
        ) : null}
      </div>
      <Toast toast={toast.current} />
    </div>
  );
}
