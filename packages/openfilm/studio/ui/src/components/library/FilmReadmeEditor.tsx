/**
 * A film's 说明 as it is published (library/FilmPublishPage): its project's README.md, saved back into the project a
 * moment after each change (where the agent reads it too), the last one saved told apart (written meanwhile by the
 * agent or by hand: read again, nothing overwritten). The page draws it as one of its fields, under the title and the
 * summary, as a video site's description is (River, 2026-12-06: the description's page was poor: the simplest, clearest
 * way, or as YouTube has it):
 *   - a few lines are written where they are (ReadmeText);
 *   - one with pictures, headings, lists (lib/film-readme isRichReadme) is shown there as it will read, and written in
 *     the article editor in a large window (ReadmeWindow, opened from the field's corner for any 说明), or as Markdown.
 * The article it goes with (lib/film-readme), one of the person's posts or any post's link, is kept in the same file
 * and set among the page's 更多 (ArticleLink); 写一篇新文章 opens the article editor.
 */
import * as React from 'react';
import { Check, FileText, Link2, Loader2, PenLine } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { docToMarkdown, type DocBlock } from '@/lib/article-doc';
import { articleFromLink, articleTitle, postKind, tutorialsApi, useArticles } from '@/lib/community-tutorials';
import { useMyName } from '@/lib/community-profiles';
import { isRichReadme, joinReadme, splitReadme, type ReadmePost } from '@/lib/film-readme';
import { showPluginsLine } from '@/lib/plugins-window';
import { workUrl } from '@/lib/work-links';
import { ArticleBody, parseDoc } from './Article';
import { PostLinkCard } from './PostLinkCard';
import { PublishDialog } from './PublishDialog';
import type { ArticleEditor } from './article-blocks';
import styles from './FilmPublishParts.module.css';

const ArticleBlockEditor = React.lazy(() => import('./ArticleBlockEditor'));

/** A project's file by its path, as Studio serves its pictures (`what: poster`). */
const projectMedia = (projectId: string, path: string) => `/api/projects/${encodeURIComponent(projectId)}/media?path=${encodeURIComponent(path)}&what=poster`;

/** A project's README.md as the publish page holds it: read, written, saved; its large window open or not. */
export function useFilmReadme(projectId: string | null, onText: (text: string) => void) {
  const t = useT();
  /* none: a film edited with no project, whose README.md is the Community's (nothing read, nothing saved) */
  const base = projectId ? `/api/projects/${encodeURIComponent(projectId)}` : null;
  const [kept, setKept] = React.useState<{ path: string; text: string; rev: string | null } | null>(null);
  const [text, setText] = React.useState('');
  const [problem, setProblem] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [big, setBig] = React.useState(false);
  const read = React.useCallback(() => (!base ? Promise.resolve() : fetch(`${base}/readme`).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((r: { path: string; text: string; rev: string | null }) => { setKept(r); setText(r.text); onText(r.text); setProblem(null); }, () => setProblem(t('publish.readmeUnread')))), [base, t, onText]);
  React.useEffect(() => { void read(); }, [read]);
  const now = React.useRef({ kept, text });
  now.current = { kept, text };
  /* one save at a time, each from what the one before left */
  const queue = React.useRef<Promise<void>>(Promise.resolve());
  const save = React.useCallback(() => {
    const run = async () => {
      const { kept: was, text: next } = now.current;
      if (!base || !was || next === was.text || (!was.rev && !next.trim())) return;
      setSaving(true);
      /* emptied, it is taken away (into the recycle bin): an empty README.md is a file the film could not go with */
      const res = await fetch(`${base}/page`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: was.path, text: next.trim() ? next : null, expect: was.rev }) }).catch(() => null);
      setSaving(false);
      if (res?.ok) {
        const { rev } = await res.json() as { rev: string | null };
        const saved = { ...was, text: next, rev };
        now.current = { kept: saved, text: now.current.text };
        setKept(saved); setProblem(null); onText(next);
        return;
      }
      if (res?.status === 409) { setProblem(t('publish.readmeChanged')); setBig(false); void read(); return; }
      setProblem(t('publish.readmeUnsaved'));
    };
    queue.current = queue.current.then(run, run);
    return queue.current;
  }, [base, read, t, onText]);
  React.useEffect(() => () => { void save(); }, [save]);
  /* saved a moment after the last change, and as the page goes */
  const later = React.useRef<number | undefined>(undefined);
  const change = (next: string, soon = false) => {
    setText(next); now.current = { kept: now.current.kept, text: next };
    window.clearTimeout(later.current);
    if (soon) void save(); else later.current = window.setTimeout(() => void save(), 800);
  };

  const { body, post } = React.useMemo(() => splitReadme(text), [text]);
  return {
    projectId, ready: Boolean(kept), body, post, problem, saving, big, save,
    /** its words changed (the article it goes with kept) */
    changeBody: (next: string) => change(joinReadme(next, splitReadme(now.current.text).post)),
    /** the article it goes with set, or taken away (null) */
    setPost: (next: Pick<ReadmePost, 'title' | 'href'> | null) => change(joinReadme(splitReadme(now.current.text).body, next), true),
    open: () => setBig(true),
    close: () => { void save(); setBig(false); },
  };
}
export type FilmReadme = ReturnType<typeof useFilmReadme>;

/**
 * Its words where they are written on the page: a plain box as tall as what is written; one with pictures, headings,
 * lists shown as it will read, a click away from its large window.
 */
export function ReadmeText({ readme, id, className }: { readme: FilmReadme; id: string; className: string }) {
  const t = useT();
  const { body, projectId } = readme;
  const rich = isRichReadme(body);
  const blocks = React.useMemo(() => (rich ? parseDoc(body).blocks : []), [rich, body]);
  const picture = (path: string) => (/^[a-z][\w+.-]*:/i.test(path) || !projectId ? null : projectMedia(projectId, path.replace(/^\.\//, '')));
  const box = React.useRef<HTMLTextAreaElement>(null);
  React.useLayoutEffect(() => { const el = box.current; if (el) { el.style.height = '0px'; el.style.height = `${Math.max(96, el.scrollHeight)}px`; } }, [body, rich]);
  return rich ? (
    <button type="button" id={id} className={styles.readmeShown} onClick={readme.open} disabled={!readme.ready} data-film-readme-shown="">
      <span className={styles.readmeShownBody}><ArticleBody blocks={blocks} picture={picture} /></span>
      <span className={styles.readmeShownEdit}><PenLine size={14} aria-hidden />{t('filmPublish.chaptersEdit')}</span>
    </button>
  ) : (
    <textarea ref={box} id={id} className={className} value={body} onChange={(e) => readme.changeBody(e.target.value)} onBlur={() => void readme.save()} maxLength={50_000}
      placeholder={t('filmPublish.readmePlaceholder')} disabled={!readme.ready} data-film-readme-box="" />
  );
}

/** The article it goes with: its card (taken away by its ×), or the way to pick one. */
export function ArticleLink({ readme }: { readme: FilmReadme }) {
  const t = useT();
  const [linking, setLinking] = React.useState(false);
  return (
    <div data-film-readme-article="">
      {readme.post ? <PostLinkCard post={readme.post} onRemove={() => readme.setPost(null)} />
        : (
          <button type="button" className={styles.articleAdd} onClick={() => setLinking(true)} disabled={!readme.ready} data-film-article-add="">
            <Link2 size={15} aria-hidden /><span><b>{t('filmPublish.articleAdd')}</b><small>{t('filmPublish.articleAddHint')}</small></span>
          </button>
        )}
      {linking ? <LinkArticle onPick={(p) => { readme.setPost(p); setLinking(false); }} onClose={() => setLinking(false)} /> : null}
    </div>
  );
}

/** The 说明 in a large window: the article editor (or Markdown), as wide as a page reads, saved as it is written. */
export function ReadmeWindow({ projectId, body, saving, onBody, onClose }: { projectId: string; body: string; saving: boolean; onBody: (next: string) => void; onClose: () => void }) {
  const t = useT();
  const base = `/api/projects/${encodeURIComponent(projectId)}`;
  /* HTML in it (outside code): the editor would not keep it, so it is written as Markdown */
  const html = /(^|\n)[^`\n]*<\/?[a-zA-Z][^>]*>/.test(body.replace(/```[\s\S]*?```/g, ''));
  const [mode, setMode] = React.useState<'editor' | 'markdown'>(html ? 'markdown' : 'editor');
  const latest = React.useRef(body);
  latest.current = body;
  /* the article editor's blocks from the Markdown, read by the editor itself; what it gives back, written as Markdown */
  const loaded = React.useRef<string | null>(null);
  /* opened, it is written in at once: the caret in its first line (River, 2026-12-06: opened, it should be ready to type in) */
  const editor = React.useRef<ArticleEditor | null>(null);
  const onEditor = React.useCallback((ed: ArticleEditor) => {
    const blocks = ed.tryParseMarkdownToBlocks(latest.current) as unknown as DocBlock[];
    loaded.current = docToMarkdown(blocks);
    ed.replaceBlocks(ed.document, blocks as never);
    editor.current = ed;
    requestAnimationFrame(() => {
      const first = ed.document[0];
      if (first) ed.setTextCursorPosition(first, 'start');
      ed.focus();
    });
  }, []);
  /* a press anywhere on the page beside or under its words writes at its end ("不然点了很多位置也无法输入"), as a
     document's empty page does */
  const writeAtEnd = (e: React.MouseEvent) => {
    const ed = editor.current;
    if (mode !== 'editor' || !ed || e.button !== 0) return;
    if ((e.target as Element).closest('[contenteditable="true"], button, a, input, textarea, [role="menu"], [role="dialog"] [role="listbox"], .bn-side-menu')) return;
    e.preventDefault();
    const last = ed.document[ed.document.length - 1];
    if (last) ed.setTextCursorPosition(last, 'end');
    ed.focus();
  };
  const onBlocks = (blocks: DocBlock[]) => {
    const md = docToMarkdown(blocks);
    /* nothing changed by the person: the editor's own reading of it is not written back */
    if (loaded.current === null || md === loaded.current) return;
    loaded.current = md;
    onBody(md);
  };
  const upload = React.useCallback(async (file: File) => {
    const ending = (/\.([a-z0-9]{1,5})$/i.exec(file.name)?.[1] ?? 'jpg').toLowerCase();
    const stem = file.name.replace(/\.[^.]+$/, '').normalize('NFKD').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 40) || 'picture';
    const res = await fetch(`${base}/files?path=${encodeURIComponent(`pictures/${stem}.${ending}`)}`, { method: 'PUT', body: file });
    if (!res.ok) throw new Error('not kept');
    return (await res.json() as { path: string }).path;
  }, [base]);
  const resolve = React.useCallback(async (url: string) => (/^[a-z][\w+.-]*:/i.test(url) || url.startsWith('/') ? url : projectMedia(projectId, url.replace(/^\.\//, ''))), [projectId]);
  return (
    <PublishDialog title={t('filmPublish.readmeWindow')} note={t('filmPublish.readmeWindowNote')} size="xl" onClose={onClose} data={{ 'data-film-readme-window': '' }}
      tools={(
        <span className={styles.modes} role="radiogroup" aria-label={t('filmPublish.readmeWindow')}>
          <button type="button" role="radio" aria-checked={mode === 'editor'} onClick={() => setMode('editor')} disabled={html} title={html ? t('filmPublish.readmeHtml') : undefined}><PenLine size={13} aria-hidden />{t('filmPublish.readmeEditor')}</button>
          <button type="button" role="radio" aria-checked={mode === 'markdown'} onClick={() => setMode('markdown')}><FileText size={13} aria-hidden />Markdown</button>
        </span>
      )}
      foot={(
        <>
          <span className={styles.footNote}>{saving ? <><Loader2 size={13} className={styles.spin} aria-hidden />{t('filmPublish.saving')}</> : <><Check size={13} aria-hidden />{t('filmPublish.savedToProject')}</>}</span>
          <span className={styles.footSpace} />
          <button type="button" className={styles.primary} onClick={onClose} data-film-readme-done="">{t('filmPublish.readmeDone')}</button>
        </>
      )}>
      <div className={styles.write} onMouseDown={writeAtEnd} data-film-readme-page="">
        <div className={styles.page}>
          {mode === 'editor' ? (
            <React.Suspense fallback={<p className={styles.lineNote}>…</p>}>
              <ArticleBlockEditor initial={[]} editable onChange={onBlocks} uploadFile={upload} resolveFileUrl={resolve} onEditor={onEditor} />
            </React.Suspense>
          ) : (
            <textarea className={styles.markdown} value={body} onChange={(e) => onBody(e.target.value)} maxLength={50_000} placeholder={t('filmPublish.readmePlaceholder')} aria-label="Markdown" autoFocus />
          )}
        </div>
      </div>
    </PublishDialog>
  );
}

/** Picking the article it goes with: one of the person's own (articles first, newest first), or any post by its link. */
function LinkArticle({ onPick, onClose }: { onPick: (post: Pick<ReadmePost, 'title' | 'href'>) => void; onClose: () => void }) {
  const t = useT();
  const language = useLanguage();
  const me = useMyName();
  const { articles } = useArticles();
  const mine = React.useMemo(() => (articles ?? [])
    .filter((a) => me && a.owner.toLowerCase() === me.toLowerCase())
    .sort((a, b) => Number(postKind(b) === 'article') - Number(postKind(a) === 'article') || (Date.parse(b.at ?? '') || 0) - (Date.parse(a.at ?? '') || 0)), [articles, me]);
  const [link, setLink] = React.useState('');
  const linked = articleFromLink(link);
  const fromLink = () => {
    if (!linked) return;
    const listed = (articles ?? []).find((a) => a.owner.toLowerCase() === linked.owner && a.name === linked.name);
    onPick({ title: listed ? articleTitle(listed, language) : linked.name, href: workUrl(`tutorial:${linked.owner}/${linked.name}`) });
  };
  return (
    <PublishDialog title={t('filmPublish.articlePick')} note={t('filmPublish.articlePickNote')} onClose={onClose} data={{ 'data-film-article-dialog': '' }}
      foot={(
        <>
          <button type="button" className={styles.quiet} onClick={() => { onClose(); showPluginsLine('write'); }} data-film-article-write=""><PenLine size={14} aria-hidden />{t('filmPublish.articleWrite')}</button>
          <span className={styles.footSpace} />
        </>
      )}>
      {articles === null ? <p className={styles.lineNote}><Loader2 size={14} className={styles.spin} aria-hidden /></p>
        : mine.length ? (
          <ul className={styles.pickList}>
            {mine.map((a) => (
              <li key={a.name}>
                <button type="button" onClick={() => onPick({ title: articleTitle(a, language), href: workUrl(`tutorial:${a.owner}/${a.name}`) })} data-film-article-pick={a.name}>
                  <span className={styles.pickCover}><img src={tutorialsApi.cover(a)} alt="" loading="lazy" /></span>
                  <span className={styles.pickWords}>
                    <b>{articleTitle(a, language)}</b>
                    <small>{[t(postKind(a) === 'article' ? 'filmPublish.articleKind' : 'filmPublish.postKind'), a.at ? new Date(a.at).toLocaleDateString(language, { dateStyle: 'medium' }) : ''].filter(Boolean).join(' · ')}</small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div className={styles.pickEmpty}><FileText size={22} aria-hidden /><b>{t('filmPublish.articleNone')}</b><span>{t('filmPublish.articleNoneText')}</span></div>
        )}
      <form className={styles.pickLink} onSubmit={(e) => { e.preventDefault(); fromLink(); }}>
        <label htmlFor="film-article-link">{t('filmPublish.articleByLink')}</label>
        <span>
          <input id="film-article-link" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://openfilm.dev/tutorials/…" spellCheck={false} data-film-article-link="" />
          <button type="submit" className={styles.secondary} disabled={!linked}>{t('filmPublish.articleLinkIt')}</button>
        </span>
        {link.trim() && !linked ? <small className={styles.warn}>{t('filmPublish.articleBadLink')}</small> : null}
      </form>
    </PublishDialog>
  );
}
