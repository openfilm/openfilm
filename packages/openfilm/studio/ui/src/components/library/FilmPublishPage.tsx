/**
 * Publishing a film (Publish ▾ Film, after its project is picked): a page in two columns, as video sites lay out their
 * upload's details (River, 2026-12-06, picking design A of two: "用A"). At the left, what is written of it, in cards:
 *   - its details: its title and its 简介 (each with how much is written; the 简介 no longer than a card holds, the
 *     rest said in the 说明), as a video site's title and description;
 *   - its cover: the project's, which its card shows, or a picture put in its place (library/FilmCoverPicker);
 *   - More, folded until opened, holding all that need not be filled (River, 2026-12-06: to make publishing simpler,
 *     what is optional goes in More, folded at first): first its description (its README.md: library/FilmReadmeEditor; first in More),
 *     its chapters (library/FilmChapters, set with or without its render), the article it goes with, its tags, its
 *     collection, its languages (its kind is the reviewers' to give, so River dropped the field), what goes
 *     with it for those who remix it, with its licence (opened by itself when that is more than may go), and,
 *     published again, what changed.
 * At the right, staying in view: the film as it will be seen, whose it is, where its render stands (made in the
 * background as it is published when it has none or the film changed since; one made before, or a video picked, put
 * in instead; one being made here stopped by Cancel, as River asked), its captions; then the checks, each
 * as it is now and a press from where it is put right, the person's word that it is theirs, and Publish, which goes on
 * in the background. Preview shows its page as it will
 * read; published, the page is its own page, under review.
 *
 * The draft (its words, tags, languages, chapters) is kept on this computer, by project, until it is published.
 */
import * as React from 'react';
import { BookOpen, Check, ChevronDown, ChevronRight, Circle, CircleAlert, Eye, Loader2, Maximize2, PenLine, RotateCcw, Upload, X } from 'lucide-react';
import { api, projectEvents } from '@/api';
import { useLanguage, useT } from '@/i18n';
import { usePart } from '@/studio/parts';
import { keepFilmName, sharedFilmName, type FilmPart, type FilmShareable } from '@/lib/community-share';
import { namesFor } from '@/lib/community-share-names';
import { askSignIn } from '@/lib/sign-in-gate';
import { usePublicMaker } from '@/lib/community-profiles';
import { inLanguage } from '../SkillPage';
import { usePlugins } from '@/lib/plugins';
import { showPluginsLine } from '@/lib/plugins-window';
import { makerName } from '@/lib/library';
import { sizeOf, useFilms, type FilmChapter, type FilmExample } from '@/lib/film-pages';
import { FILM_PROBLEM, useSaid, useSharing, useWho } from './CommunityShare';
import { PublishGo, PublishSteps, lockedWhile } from './PublishProgress';
import { MakerMark } from './CommunityHome';
import { FilmPage } from './FilmPage';
import { AddToCollection, putInCollection } from './FilmCollections';
import { FilmPlayer, type FilmPlayerHandle } from './FilmPlayer';
import { FilmCoverPicker } from './FilmCoverPicker';
import { ChaptersDialog, ChaptersLine } from './FilmChapters';
import { ArticleLink, ReadmeText, ReadmeWindow, useFilmReadme } from './FilmReadmeEditor';
import { MenuSelect } from '../MenuSelect';
import { MakerPicture } from './WorkPage';
import { Toast, useToast } from '../Toast';
import page from './ArticleWritePage.module.css';
import styles from './FilmPublishPage.module.css';

/** The languages a film's words are written in (the Community's five). */
const WORDS_LANGUAGES = ['en', 'zh-CN', 'ja', 'ko', 'es'] as const;

/** A film being published, as this computer keeps it until it is. */
interface FilmDraft {
  title: string; about: string; tags: string;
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

/**
 * Autosizing words, as the article page's head: a title or a line. With no `max` it takes all that is written or pasted
 * (and with `lines`, a pasted text's lines too), so that nothing is cut without the person seeing it.
 */
function Words({ value, onChange, placeholder, className, max, lines }: { value: string; onChange: (v: string) => void; placeholder: string; className: string; max?: number; lines?: boolean }) {
  const ref = React.useRef<HTMLTextAreaElement>(null);
  React.useLayoutEffect(() => { const el = ref.current; if (el) { el.style.height = '0px'; el.style.height = `${el.scrollHeight}px`; } }, [value]);
  return (
    <textarea ref={ref} rows={1} className={className} value={value} placeholder={placeholder} maxLength={max} spellCheck
      onChange={(e) => onChange(lines ? e.target.value : e.target.value.replace(/\n/g, ' '))} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} />
  );
}

/** The most a film's 简介 holds (its card and search line; the Community takes 10 to 300), and what it is as sent: one line. */
const ABOUT_MAX = 300;
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/** A project's file by its path, as Studio serves its pictures (`what: poster`) and frames. */
const projectMedia = (projectId: string, path: string, more = '') => `/api/projects/${encodeURIComponent(projectId)}/media?path=${encodeURIComponent(path)}${more}`;

/** The most tags a film has, and the most one runs to. */
const TAGS_MOST = 8;
/**
 * Its tags, each a word as a hashtag is (a space, a comma or Enter ends one), each taken out by its ×, the last by
 * Backspace; nothing is split while an input method is still composing.
 */
function TagField({ tags, onChange, placeholder, hint }: { tags: string[]; onChange: (tags: string[]) => void; placeholder: string; hint: string }) {
  const t = useT();
  const [text, setText] = React.useState('');
  const composing = React.useRef(false);
  const input = React.useRef<HTMLInputElement>(null);
  const add = (raw: string) => {
    const more = raw.split(/[,，、#\s]+/).map((x) => x.trim()).filter(Boolean);
    setText('');
    if (!more.length) return;
    const next = [...tags];
    for (const m of more) if (next.length < TAGS_MOST && !next.some((x) => x.toLowerCase() === m.toLowerCase())) next.push(m.slice(0, 30));
    onChange(next);
  };
  const typed = (value: string) => { if (!composing.current && /[,，、\s]/.test(value)) add(value); else setText(value); };
  return (
    <div className={styles.tags} onMouseDown={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); input.current?.focus(); } }} data-film-tags="">
      {tags.map((tag) => (
        <span key={tag} className={styles.tag}>{tag}
          <button type="button" onClick={() => onChange(tags.filter((x) => x !== tag))} aria-label={t('filmPublish.tagRemove').replace('{tag}', tag)}><X size={12} aria-hidden /></button>
        </span>
      ))}
      {tags.length < TAGS_MOST ? (
        <input ref={input} value={text} placeholder={tags.length ? hint : placeholder} aria-label={t('articleEditor.tags')}
          onChange={(e) => typed(e.target.value)}
          onCompositionStart={() => { composing.current = true; }} onCompositionEnd={(e) => { composing.current = false; typed(e.currentTarget.value); }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); add(text); }
            else if (e.key === 'Backspace' && !text && tags.length) onChange(tags.slice(0, -1));
          }}
          onBlur={() => { if (text.trim()) add(text); }} />
      ) : null}
    </div>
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
  const sharing = useSharing(said, { line: `film-publish:${projectId}` });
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
  /* read again as its project changes, wherever it is changed (its edit, an agent, its files), and as the page comes
     back in sight, so what is checked is the project as it is now (River, 2026-12-06: the checks before publishing should update live too);
     not while its render is made, which writes as it goes (it is read once that ends) */
  const quiet = React.useRef(false);
  React.useEffect(() => {
    let soon: number | undefined;
    const again = () => { window.clearTimeout(soon); soon = window.setTimeout(() => { if (!quiet.current) setRead((n) => n + 1); }, 700); };
    const stop = projectEvents(projectId, (event) => { if (event.type === 'files' || event.type === 'followed' || event.type === 'restored') again(); });
    const seen = () => { if (document.visibilityState === 'visible') again(); };
    document.addEventListener('visibilitychange', seen);
    window.addEventListener('focus', seen);
    return () => { stop(); window.clearTimeout(soon); document.removeEventListener('visibilitychange', seen); window.removeEventListener('focus', seen); };
  }, [projectId]);

  /* the draft: what was kept of it, else its project's name and the person's language (OpenFilm's own: English) */
  const [d, setD] = React.useState<FilmDraft>(() => {
    const kept = readDraft(projectId);
    const { kind: _kind, ...rest } = (kept ?? {}) as Partial<FilmDraft> & { kind?: string };
    return { title: '', about: '', tags: '', words: '', spoken: 'same', chapters: null, notes: '', chosen: {}, ...rest };
  });
  const set = (patch: Partial<FilmDraft>) => setD((now) => ({ ...now, ...patch }));
  React.useEffect(() => { if (film && !d.title) set({ title: film.title.slice(0, 80) }); }, [film]); // eslint-disable-line react-hooks/exhaustive-deps
  const words = d.words || (me === 'openfilm' ? 'en' : WORDS_LANGUAGES.find((l) => l === language) ?? 'en');
  const [savedAt, setSavedAt] = React.useState<number | null>(null);
  React.useEffect(() => { const id = window.setTimeout(() => { if (!sharing.done) { keepDraft(projectId, d); setSavedAt(Date.now()); } }, 400); return () => window.clearTimeout(id); }, [d, projectId, sharing.done]);

  /* its chapters being changed, in their window (library/FilmChapters) */
  const [chaptersOpen, setChaptersOpen] = React.useState(false);
  /* 更多, folded until opened */
  const [moreOpen, setMoreOpen] = React.useState(false);
  const [preview, setPreview] = React.useState(false);
  const [agreed, setAgreed] = React.useState(false);
  /* the collection of theirs it goes in once published (library/FilmCollections AddToCollection): '' none */
  const [collection, setCollection] = React.useState('');
  const [readme, setReadme] = React.useState('');
  /* its 简介 as it is sent: one line */
  const about = oneLine(d.about);
  const readmeId = React.useId();
  const player = React.useRef<FilmPlayerHandle>(null);

  /* its render, made here when it has none or the film changed since. 取消 stops it at once here; until its export has
     ended (the render it had put back by then: film library) nothing else is made, and then it is read again */
  const [rendering, setRendering] = React.useState<number | null>(null);
  const [renderError, setRenderError] = React.useState<string | null>(null);
  const [ending, setEnding] = React.useState(false);
  const renderStop = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => renderStop.current?.abort(), []);
  const makeRender = async () => {
    if (!filmShare) return;
    const stop = new AbortController();
    renderStop.current = stop;
    const mine = () => renderStop.current === stop;
    setRenderError(null); setRendering(0);
    try {
      await filmShare.render(projectId, (progress) => { if (mine()) setRendering(Math.max(0, Math.min(1, progress))); }, stop.signal);
      if (mine()) setRendering(null);
    } catch (e) {
      if (mine()) {
        setRendering(null);
        setRenderError((e as { code?: string }).code === 'stopped' ? t('publish.renderStopped') : e instanceof Error ? e.message : String(e));
      }
    } finally {
      if (mine()) renderStop.current = null;
      if (stop.signal.aborted) setEnding(false);
      setRead((n) => n + 1);
    }
  };
  const stopRender = () => {
    const stop = renderStop.current;
    if (!stop) return;
    renderStop.current = null;
    setEnding(true); setRendering(null);
    stop.abort();
  };
  /* or a video made before put in as its render: an export of it this run of Studio made, or a file the person picks
     (River, 2026-12-04, forwarding a person who had exported their film, found no way to upload it, and exported it again) */
  const [putting, setPutting] = React.useState<number | null>(null);
  const [useError, setUseError] = React.useState<string | null>(null);
  const useVideo = async (from: { export: string } | { file: File }) => {
    if (!filmShare?.use) return;
    setRenderError(null); setUseError(null); setPutting(0);
    try {
      await filmShare.use(projectId, from, (progress) => setPutting(Math.max(0, Math.min(1, progress))));
      setPutting(null); setRead((n) => n + 1);
    } catch (e) {
      setPutting(null);
      const code = (e as { code?: string }).code;
      setUseError(code === 'not-video' ? t('publish.renderNotVideo') : code === 'too-big' ? t('publish.renderTooBig') : e instanceof Error ? e.message : String(e));
    }
  };
  const pickVideo = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'video/mp4,video/quicktime,video/webm,video/x-m4v,.mp4,.mov,.webm,.m4v';
    input.onchange = () => { const file = input.files?.[0]; if (file) void useVideo({ file }); };
    input.click();
  };
  const making = rendering !== null || putting !== null;
  quiet.current = making || ending;
  /* the project's folder as Studio serves it: its render is played from there, as it is */
  const [folder, setFolder] = React.useState<string | null>(null);
  const [projectName, setProjectName] = React.useState('');
  React.useEffect(() => { let live = true; void api.read(projectId).then((r) => { if (live) { setFolder(r.folder); setProjectName(r.project.name); } }, () => {}); return () => { live = false; }; }, [projectId]);
  const render = film?.render ?? null;
  /* its render there to play: not while one is made, nor while one stopped is ending (the render it had is put back
     meanwhile: asked for then, it would not be there) */
  const playable = Boolean(render) && !making && !ending;
  const renderAt = render ? Date.parse(render.at) || 0 : 0;
  /* the newest video exported of the film as it is now, when its render is not (none, or the film changed since) */
  const exported = (!render || render.stale) && filmShare?.use ? (film?.exported ?? []).find((x) => !x.stale) ?? null : null;
  const renderUrl = render && folder ? `${folder}${render.name.split('/').map(encodeURIComponent).join('/')}?of-original=1&v=${renderAt}` : null;
  /* its caption tracks, when it was made without them: drawn over it as its Community page will */
  const renderCaptions = React.useMemo(() => (render?.captions && folder
    ? render.captions.map((c) => ({ src: `${folder}${c.src.split('/').map(encodeURIComponent).join('/')}?v=${renderAt}`, lang: c.srclang, label: c.label }))
    : undefined), [render?.captions, folder, renderAt]);
  /* what the Community plays cut from its render as soon as that is made and current, while the rest is written (as a
     video site begins its upload while the details are filled in): Publish then has nothing to cut */
  const prepared = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!render || render.stale || making || !filmShare?.prepare) return;
    const made = `${render.name}@${render.at}`;
    if (prepared.current === made) return;
    prepared.current = made;
    void filmShare.prepare(projectId).catch(() => {});
  }, [render, making, filmShare, projectId]);
  const duration = film?.duration ?? null;

  /* its cover: the project's, or a picture put in its place (the project's cover with it) */
  const [coverAt, setCoverAt] = React.useState(0);
  const [covering, setCovering] = React.useState(false);
  const poster = `/api/projects/${encodeURIComponent(projectId)}/poster?v=${coverAt}`;
  const setCover = async (file: Blob) => {
    setCovering(true);
    try {
      await api.setCover(projectId, { file });
      setCoverAt(Date.now());
    } catch { toast.showError(t('filmPublish.coverFailed')); } finally { setCovering(false); }
  };
  const pickPicture = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = () => { const file = input.files?.[0]; if (file) void setCover(file); };
    input.click();
  };
  /* a frame of its render, so wide: each chapter's in their window */
  const renderName = render?.name ?? null;
  const frameUrl = React.useCallback((seconds: number, w: number) => (renderName ? projectMedia(projectId, renderName, `&what=frame&ms=${Math.round(seconds * 1000)}&w=${w}&v=${renderAt}`) : ''), [projectId, renderName, renderAt]);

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
  /* more going than may go: 更多, where what goes is chosen, opened to say so */
  React.useEffect(() => { if (over) setMoreOpen(true); }, [over]);
  const labelOf = (id: FilmPart) => {
    const own = filmShare?.label?.(id);
    if (own) return own;
    const plugin = plugins.find((p) => p.id === id);
    const name = (plugin && inLanguage(plugin.title, language)) ?? id;
    return { title: name, note: t('assetDrawer.shareFilmPartNote_plugin').split('{plugin}').join(name) };
  };

  const signedIn = Boolean(you.who?.signedIn);
  /* where a check is put right: its field, the caret in it; 更多 opened first for what is in it */
  const form = React.useRef<HTMLDivElement>(null);
  const goTo = (field: string, more = false) => () => {
    if (more) setMoreOpen(true);
    window.setTimeout(() => {
      const el = form.current?.querySelector<HTMLElement>(`[data-film-field="${field}"]`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      window.setTimeout(() => el?.querySelector<HTMLElement>('textarea:not(:disabled), input:not(:disabled), [data-film-readme-shown]')?.focus({ preventScroll: true }), 320);
    }, more ? 60 : 0);
  };
  /*
   * What stands between it and Publish, each as it is now (read again as the project changes, above, and as it is
   * written here), each saying what is missing rather than what is wanted, and pressed, taking the person to where it
   * is put right: who publishes it; its title; its 简介; the project (what cannot go, more than may go); its render
   * (made as it is published when there is none, so not in the way, unless one is being made now)
   */
  type FilmCheck = { id: string; state: 'ok' | 'todo' | 'problem' | 'wait'; text: string; go?: (() => void) | undefined };
  const shownMe = profile?.displayName || (me ? makerName(me) : '');
  const checks: FilmCheck[] = [
    !you.who ? { id: 'account', state: 'wait', text: t('filmPublish.checkAccountReading') }
      : !signedIn ? { id: 'account', state: 'todo', text: t('articleEditor.checkSignIn') }
        : !me ? { id: 'account', state: 'todo', text: t('articleEditor.checkName') }
          : { id: 'account', state: 'ok', text: t('filmPublish.checkAs').replace('{name}', shownMe) },
    d.title.trim() ? { id: 'title', state: 'ok', text: t('filmPublish.checkTitleOk') } : { id: 'title', state: 'todo', text: t('filmPublish.checkTitleNeed'), go: goTo('title') },
    about.length > ABOUT_MAX ? { id: 'about', state: 'problem', text: t('filmPublish.checkAboutOver').replace('{n}', String(about.length - ABOUT_MAX)), go: goTo('about') }
      : about.length >= 10 ? { id: 'about', state: 'ok', text: t('filmPublish.checkAboutOk') }
        : { id: 'about', state: 'todo', text: about.length ? t('filmPublish.checkAboutShort').replace('{n}', String(10 - about.length)) : t('filmPublish.checkAboutNeed'), go: goTo('about') },
    !film ? (filmError ? { id: 'film', state: 'problem', text: filmError } : { id: 'film', state: 'wait', text: t('filmPublish.checkFilmReading') })
      : film.problem ? { id: 'film', state: 'problem', text: said(film.problem, film.file ?? ''), go: () => form.current?.querySelector('[data-film-problem]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }) }
        : over ? { id: 'film', state: 'problem', text: t('filmPublish.checkOver').replace('{size}', sizeOf(total.bytes, language)).replace('{max}', sizeOf(limits?.bytes ?? 0, language)), go: goTo('parts', true) }
          : { id: 'film', state: 'ok', text: t('filmPublish.checkFilmOk') },
    rendering !== null ? { id: 'render', state: 'wait', text: t('publish.renderRunning').replace('{n}', String(Math.round(rendering * 100))) }
      : putting !== null ? { id: 'render', state: 'wait', text: t('publish.renderPutting').replace('{n}', String(Math.round(putting * 100))) }
        : ending ? { id: 'render', state: 'wait', text: t('filmPublish.checkRenderEnding') }
          : { id: 'render', state: 'ok', text: t(render && !render.stale ? 'publish.checkRender' : 'publish.checkRenderLater') },
  ];
  const left = checks.filter((c) => c.state !== 'ok').length;
  const ready = left === 0;
  const name = (film?.shared?.name ?? sharedFilmName(projectId)) || (namesFor([{ title: d.title || 'film', media: 'film' }])[0] ?? 'film');
  const signIn = () => askSignIn('publish', { then: () => { you.read(); } });
  const publish = () => {
    /* on its way: the button says how far */
    if (sharing.busy) return;
    if (you.who && !signedIn) { signIn(); return; }
    if (!ready || !agreed || !filmShare || !film) return;
    sharing.start(filmShare.share(projectId, {
      language: words, agreed: true, name, title: d.title.trim(), about, parts,
      ...(d.notes.trim() && film.shared ? { notes: d.notes.trim() } : {}), chapters, ...(tags.length ? { tags } : {}), spoken,
      ...(!render || render.stale ? { makeRender: true } : {}),
    }), () => {
      keepFilmName(projectId, name); clearDraft(projectId);
      const into = collection;
      if (me && into) void putInCollection(into, `example:${me}/${name}`.toLowerCase()).catch(() => {});
    }, () => showPluginsLine('publish'));
  };

  /* the page as the Community will show it: the preview, and once published, its own page under review */
  const shownFilm = React.useMemo<FilmExample>(() => ({
    id: `${me ?? 'you'}.${name}`, title: d.title.trim() || t('publish.untitled'), description: about, poster, video: renderUrl, duration,
    url: '', category: null, segments: chapters, owner: me ?? undefined, shared: true, tags, language: words, spoken,
    contents: { parts, files: chosenTotal.files, bytes: chosenTotal.bytes },
  }), [me, name, d.title, about, poster, renderUrl, duration, chapters, tags, words, spoken, parts, chosenTotal.files, chosenTotal.bytes, t]); // eslint-disable-line react-hooks/exhaustive-deps
  const shownReadme = React.useMemo(() => (readme.trim() ? { body: readme, picture: (path: string) => (/^[a-z][\w+.-]*:/i.test(path) ? null : projectMedia(projectId, path.replace(/^\.\//, ''), '&what=poster')) } : null), [readme, projectId]);
  /* the 说明 read or saved: the film is checked again once README.md comes or goes, as it goes with the film (an empty
     one held it up) */
  const readmeWas = React.useRef<string | null>(null);
  const onReadme = React.useCallback((text: string) => {
    const was = readmeWas.current;
    readmeWas.current = text;
    setReadme(text);
    if (was !== null && Boolean(was.trim()) !== Boolean(text.trim())) setRead((n) => n + 1);
  }, []);
  const readmeFile = useFilmReadme(projectId, onReadme);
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

  const sending = sharing.busy;
  const shownName = profile?.displayName || (me ? makerName(me) : t('articleEditor.you'));
  /* its render, as the column beside the film says it: being made here, none, made before the film changed, ready */
  const renderState = making ? 'making' : !render ? 'none' : render.stale ? 'stale' : 'ok';
  const renderWord = { making: '', none: t('filmPublish.renderNotYet'), stale: t('filmPublish.renderChanged'), ok: t('filmPublish.renderOk') }[renderState];
  /* the 简介 at the most a card holds (or past it, from a draft kept before it was held there) */
  const aboutFull = d.about.length >= ABOUT_MAX;
  const tooLong = about.length > ABOUT_MAX;
  /* the 简介's hint sends what a card cannot hold to the 说明, first in 更多 */
  const toReadme = goTo('readme', true);
  /* a language by its name alone (中文, not 中文（中国）: the Community's Chinese is one) */
  const languageName = (l: string) => new Intl.DisplayNames([language], { type: 'language' }).of(l === 'zh-CN' ? 'zh' : l) ?? l;
  return (
    <div className={page.page} data-community-scroll="" data-film-publish={projectId}>
      <div className={page.bar}>
        <span className={page.state}>{!sending && savedAt ? <><Check size={13} aria-hidden />{t('articleEditor.saved')}</> : null}</span>
        <button type="button" className={`${page.tool} ${page.line}`} onClick={() => setPreview(true)} disabled={!film} data-film-publish-preview=""><Eye size={15} aria-hidden />{t('articleEditor.preview')}</button>
      </div>

      <div className={styles.layout}>
        {/* what is written of it, in cards: its title and line, its cover, its 说明, its kind and the rest, what goes with it */}
        <div ref={form} className={styles.form} {...lockedWhile(sending)}>
          <header className={styles.pageHead}>
            <h1>{t('publishGuide.publish_film')}</h1>
            <p>{t('filmPublish.pageNote').replace('{name}', projectName || film?.title || '')}</p>
          </header>
          {filmError ? <p role="alert" className={styles.warn}>{filmError}</p> : null}
          {film?.problem ? <p role="alert" className={styles.warn} data-film-problem="">{said(film.problem, film.file ?? '')}</p> : null}

          {/* its details: its title and its 简介, what every card of it shows */}
          <section className={styles.card} data-film-publish-basics="">
            <h2>{t('filmPublish.basics')}</h2>
            <label className={styles.field} data-film-field="title">
              <span className={styles.label}>{t('filmPublish.titleLabel')}<em>{t('filmPublish.required')}</em></span>
              <Words className={styles.titleInput} value={d.title} onChange={(title) => set({ title })} placeholder={t('publish.untitled')} max={80} />
              <small className={styles.count}>{d.title.trim().length} / 80</small>
            </label>
            <label className={styles.field} data-over={tooLong || undefined} data-film-field="about">
              <span className={styles.label}>{t('filmPublish.aboutLabel')}<em>{t('filmPublish.required')}</em></span>
              <Words className={styles.aboutInput} value={d.about} onChange={(next) => set({ about: next })} placeholder={t('filmPublish.aboutPlaceholder')} max={tooLong ? undefined : ABOUT_MAX} />
              <small className={styles.count} data-short={about.length < 10 || aboutFull || undefined}>{about.length} / {ABOUT_MAX}</small>
            </label>
            {/* at the most a card holds: the rest goes in the description (River, 2026-12-06: the summary has a limit; past it, say more goes in the description) */}
            <p className={styles.fieldFoot} data-film-about={tooLong ? 'over' : aboutFull ? 'full' : ''}>
              {tooLong || aboutFull ? (
                <span className={styles.aboutFull}>
                  {tooLong ? t('filmPublish.aboutOver').replace('{n}', String(about.length - ABOUT_MAX)) : t('filmPublish.aboutFull').replace('{max}', String(ABOUT_MAX))}
                  <button type="button" onClick={toReadme} data-film-about-readme="">{t('filmPublish.aboutToReadme')}</button>
                </span>
              ) : t('publish.filmAboutHint')}
            </p>
          </section>

          {/* its cover: what its card shows */}
          <section className={styles.card} data-film-publish-cover="">
            <h2>{t('filmPublish.cover')}<small>{t('filmPublish.coverHint')}</small></h2>
            <FilmCoverPicker poster={poster} busy={covering} onPicture={pickPicture} />
          </section>

          {/* 更多: all that need not be filled, folded until opened */}
          <section className={styles.card} data-film-publish-more={moreOpen ? 'open' : ''}>
            <button type="button" className={styles.moreHead} onClick={() => setMoreOpen(!moreOpen)} aria-expanded={moreOpen} data-film-more="">
              <b>{t('filmPublish.more')}</b>
              <small>{t('filmPublish.moreHint')}</small>
              <ChevronDown size={18} aria-hidden />
            </button>
            {moreOpen ? (
              <div className={styles.moreBody}>
                {/* its description, first (River, 2026-12-06: the description first in More): a few lines written here; pictures,
                    headings, lists in the large window its corner opens */}
                <div className={styles.row} data-film-field="readme" data-film-readme="">
                  <label className={styles.rowName} htmlFor={readmeId}>{t('publish.readmeTitle')}<em>{t('filmPublish.readmeRowHint')}</em></label>
                  <div>
                    <div className={`${styles.field} ${styles.readmeField}`}>
                      <ReadmeText readme={readmeFile} id={readmeId} className={styles.readmeInput} />
                      <button type="button" className={styles.expand} onClick={readmeFile.open} disabled={!readmeFile.ready} title={t('filmPublish.readmeBig')} aria-label={t('filmPublish.readmeBig')} data-film-readme-big="">
                        <Maximize2 size={14} aria-hidden />
                      </button>
                    </div>
                    <p className={styles.fieldFoot} role={readmeFile.problem ? 'status' : undefined} data-problem={readmeFile.problem ? '' : undefined}>{readmeFile.problem ?? t('filmPublish.readmeFoot')}</p>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.rowName}>{t('filmPublish.chapters')}</span>
                  <ChaptersLine chapters={chapters} duration={duration} edited={Boolean(d.chapters)} canEdit={Boolean(duration) || chapters.length > 0} onEdit={() => setChaptersOpen(true)} />
                </div>
                <div className={styles.row}>
                  <span className={styles.rowName}>{t('filmPublish.article')}<em>{t('filmPublish.articleHint')}</em></span>
                  <ArticleLink readme={readmeFile} />
                </div>
                <div className={styles.row}>
                  <span className={styles.rowName}>{t('articleEditor.tags')}<em>{t('filmPublish.tagsHint')}</em></span>
                  <TagField tags={tags} onChange={(next) => set({ tags: next.join(' ') })} placeholder={t('articleEditor.tagsPlaceholder')} hint={t('filmPublish.tagsMore')} />
                </div>
                {me ? (
                  <div className={styles.row}>
                    <span className={styles.rowName}>{t('collection.addTo')}<em>{t('filmPublish.collectionHint')}</em></span>
                    <AddToCollection value={collection} onChange={setCollection} />
                  </div>
                ) : null}
                <div className={styles.row}>
                  <span className={styles.rowName}>{t('filmPublish.languages')}<em>{t('filmPublish.languagesHint')}</em></span>
                  <div className={styles.two}>
                    <div className={styles.select}><em>{t('filmPublish.wordsLanguage')}</em>
                      <MenuSelect label={t('filmPublish.wordsLanguage')} size="md" value={words} onPick={(v) => set({ words: v })} data-film-words-language=""
                        groups={[{ choices: WORDS_LANGUAGES.map((l) => ({ value: l, label: languageName(l) })) }]} /></div>
                    <div className={styles.select}><em>{t('filmPublish.spoken')}</em>
                      <MenuSelect label={t('filmPublish.spoken')} size="md" value={d.spoken} onPick={(v) => set({ spoken: v })} data-film-spoken=""
                        groups={[
                          { choices: [{ value: 'same', label: t('filmPublish.spokenSame').replace('{language}', languageName(words)) }, { value: 'none', label: t('film.noDialogue') }] },
                          { choices: WORDS_LANGUAGES.filter((l) => l !== words).map((l) => ({ value: l, label: languageName(l) })) },
                        ]} /></div>
                  </div>
                </div>
                {/* what goes with it, for those who remix it; how much in all; its licence */}
                {film ? (
                  <div className={styles.row} data-film-publish-parts="" data-film-field="parts">
                    <span className={styles.rowName}>{t('filmPublish.parts')}<em>{t('filmPublish.partsHint')}</em></span>
                    <div>
                      <div className={styles.parts}>
                        {film.parts.map((p) => {
                          const label = labelOf(p.id);
                          const on = p.always || Boolean(d.chosen[p.id]);
                          return (
                            <label key={p.id} className={styles.part} data-on={on || undefined} data-film-part={p.id}>
                              <input type="checkbox" checked={on} disabled={p.always} onChange={(e) => { if (!p.always) set({ chosen: { ...d.chosen, [p.id]: e.target.checked } }); }} />
                              <span><b>{label.title}</b><em>{label.note}</em></span>
                              <small>{t('assetDrawer.shareFilmCount').replace('{n}', p.files.toLocaleString(language)).replace('{size}', sizeOf(p.bytes, language))}</small>
                            </label>
                          );
                        })}
                      </div>
                      <p className={styles.license}>
                        <span>{t('articleEditor.license')} · {t('filmPublish.license')}</span>
                        <em className={styles.total} data-over={over || undefined}>{t('filmPublish.partsTotal').replace('{size}', sizeOf(total.bytes, language)).replace('{max}', sizeOf(limits?.bytes ?? 0, language))}</em>
                      </p>
                    </div>
                  </div>
                ) : null}
                {film?.shared ? (
                  <div className={styles.row}>
                    <span className={styles.rowName}>{t('publish.notes')}</span>
                    <input className={styles.plainInput} value={d.notes} onChange={(e) => set({ notes: e.target.value })} placeholder={t('publish.notesHint')} maxLength={500} />
                  </div>
                ) : null}
              </div>
            ) : null}
          </section>
        </div>

        {/* beside it, staying in view: the film as it will be seen and where it stands, the checks, Publish */}
        <aside className={styles.side} aria-label={t('articleEditor.settings')}>
          <div className={styles.preview}>
            <div className={styles.video}>
              <FilmPlayer ref={player} src={playable ? renderUrl : null} poster={poster} duration={duration} chapters={chapters} label={d.title} still captions={renderCaptions} />
            </div>
            <div className={styles.meta}>
              <b className={styles.metaTitle}>{d.title.trim() || t('publish.untitled')}</b>
              <span className={styles.metaBy}>
                {me ? <MakerPicture name={me} size={22} avatar={profile?.avatar ?? null} fallback={<MakerMark name={me} size={22} />} /> : <span className={styles.nobody} />}
                {shownName} · {t('filmPublish.draftLine')}
              </span>
              <div className={styles.status} {...lockedWhile(sending)}>
                <div className={styles.statusRow} data-film-render={renderState}>
                  <span>{t('publish.renderTitle')}</span>
                  {renderWord ? <b data-tone={renderState === 'ok' ? 'ok' : 'wait'}>{renderWord}</b> : null}
                </div>
                {making ? (
                  <>
                    <p className={styles.statusText}>{rendering !== null ? t('publish.renderRunning').replace('{n}', String(Math.round(rendering * 100))) : t('publish.renderPutting').replace('{n}', String(Math.round((putting ?? 0) * 100)))}</p>
                    <span className={styles.progressLine}>
                      <span className={styles.progress}><i style={{ width: `${Math.round((rendering ?? putting ?? 0) * 100)}%` }} /></span>
                      {rendering !== null ? <button type="button" onClick={stopRender} data-film-render-stop="">{t('confirm.cancel')}</button> : null}
                    </span>
                  </>
                ) : (
                  <>
                    <p className={styles.statusText}>
                      {renderState === 'ok' && render ? t('filmPublish.renderReadyShort').replace('{size}', sizeOf(render.bytes, language)).replace('{date}', new Date(renderAt).toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' }))
                        : exported ? t('publish.renderFound').replace('{date}', new Date(exported.at).toLocaleString(language)).replace('{size}', sizeOf(exported.bytes, language))
                          : t('filmPublish.renderLater')}
                    </p>
                    <span className={styles.statusTools}>
                      {exported ? <button type="button" onClick={() => void useVideo({ export: exported.id })} disabled={ending} data-film-render-use=""><Check size={13} aria-hidden />{t('publish.renderUseExport')}</button> : null}
                      {renderState === 'ok' && filmShare?.use ? <button type="button" onClick={pickVideo} disabled={ending} data-film-render-pick=""><Upload size={13} aria-hidden />{t('publish.renderChange')}</button> : null}
                      <button type="button" onClick={() => void makeRender()} disabled={ending} data-film-render-make="">{render ? <RotateCcw size={13} aria-hidden /> : null}{t(render ? 'publish.renderAgain' : 'filmPublish.renderNow')}</button>
                      {renderState !== 'ok' && filmShare?.use ? <button type="button" onClick={pickVideo} disabled={ending} data-film-render-pick=""><Upload size={13} aria-hidden />{t('publish.renderPick')}</button> : null}
                    </span>
                  </>
                )}
                {renderError ? <p role="alert" className={styles.warn}>{t('publish.renderFailed').replace('{why}', renderError)}</p> : null}
                {useError ? <p role="alert" className={styles.warn}>{t('publish.renderUseFailed').replace('{why}', useError)}</p> : null}
                {render?.captions?.length && !render.stale ? (
                  <>
                    <i className={styles.rule} />
                    <div className={styles.statusRow}><span>{t('filmPublish.captionsRow')}</span><b>{t('filmPublish.captionsBeside')}</b></div>
                  </>
                ) : null}
              </div>
            </div>
          </div>

          <div className={styles.checkCard}>
            <PublishSteps sharing={sharing} film onAgain={publish} />
            <h3 className={styles.checksHead}>{t('articleEditor.checks')}<small data-ready={ready || undefined}>{ready ? t('filmPublish.checksReady') : t('filmPublish.checksLeft').replace('{n}', String(left))}</small></h3>
            <ul className={styles.checks} data-film-checks="">
              {checks.map((c) => {
                const mark = c.state === 'ok' ? <Check size={14} aria-hidden /> : c.state === 'wait' ? <Loader2 size={14} className={styles.spin} aria-hidden />
                  : c.state === 'problem' ? <CircleAlert size={14} aria-hidden /> : <Circle size={14} aria-hidden />;
                return (
                  <li key={c.id} data-state={c.state} data-film-check={c.id}>
                    {c.go ? <button type="button" onClick={c.go}>{mark}<span>{c.text}</span><ChevronRight size={14} className={styles.checkGo} aria-hidden /></button> : <>{mark}<span>{c.text}</span></>}
                  </li>
                );
              })}
            </ul>
            {you.who && !signedIn ? <button type="button" className={page.signIn} onClick={signIn}>{t('articleEditor.signIn')}</button> : null}
            <label className={styles.agree} {...lockedWhile(sending)}><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} /><span>{t('publish.rightsFilm')} CC BY 4.0</span></label>
            {sharing.error && !sharing.failed ? <p role="alert" className={page.error}>{sharing.error}</p> : null}
            <PublishGo sharing={sharing} className={styles.big} onClick={publish} disabled={signedIn && (!ready || !agreed)} data={{ 'data-film-publish-go': '' }} />
            <p className={styles.note}>{t('filmPublish.backgroundNote')}</p>
          </div>
        </aside>
      </div>
      {readmeFile.big ? <ReadmeWindow projectId={projectId} body={readmeFile.body} saving={readmeFile.saving} onBody={readmeFile.changeBody} onClose={readmeFile.close} /> : null}
      {chaptersOpen ? (
        <ChaptersDialog chapters={chapters} timeline={film?.chapters ?? []} duration={duration} src={playable ? renderUrl : null} poster={poster} captions={renderCaptions}
          frame={playable && !render?.stale ? frameUrl : null} onChange={(next) => set({ chapters: next })} onClose={() => setChaptersOpen(false)} />
      ) : null}
      <Toast toast={toast.current} />
    </div>
  );
}
