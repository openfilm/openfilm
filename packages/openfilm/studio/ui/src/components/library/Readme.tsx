/**
 * A work's long description on its page, its README.md: read in the language shown when it
 * was written in it too (README.zh-CN.md), with a button for each language it was written in and one for its own; its
 * pictures and recordings are its own files. A first heading that only says its name is left out (the page says it).
 * A skill's page is told by it whole, as its repository's is; a plugin's shows it after what it does (SkillPage). It is
 * drawn by library/GithubMarkdown (everything GitHub's Markdown and HTML can hold).
 */
import React from 'react';
import { useLanguage, useT } from '@/i18n';
import { spokenName } from '@/lib/film-pages';
import { DocSection } from './DocSections';
import styles from './Readme.module.css';

const GithubMarkdown = React.lazy(() => import('./GithubMarkdown').then((m) => ({ default: m.GithubMarkdown })));

export type ReadmeRead = { readme: { path: string; text: string; language?: string } | null; languages?: string[] };


/**
 * Its README under `heading` (none: it is the page's whole story), nothing while it is read or when it has none.
 * `id`: whose it is (another is read afresh); `read`: it in a language (null: its own); `file`: where a path in its
 * folder is fetched from here; `onShown`: whether it has one, said once it is read for `id`.
 */
export function ReadmeSection({ id, title, heading, read, file, onShown }: {
  id: string;
  title: string;
  heading?: string;
  read: (language: string | null) => Promise<ReadmeRead>;
  file: (path: string) => string;
  onShown?: (shown: boolean, id: string) => void;
}) {
  const t = useT();
  const shown = useLanguage();
  const [language, setLanguage] = React.useState<string | null>(shown);
  React.useEffect(() => { setLanguage(shown); }, [id, shown]);
  /* the one read last, kept while another language is read (the page does not jump), and never shown for another work */
  const [said, setSaid] = React.useState<{ id: string; body: string | null; language?: string | undefined; languages: string[] } | null>(null);
  const reader = React.useRef(read);
  reader.current = read;
  const where = React.useRef(file);
  where.current = file;
  React.useEffect(() => {
    let live = true;
    const none = { id, body: null, languages: [] };
    void reader.current(language).then(({ readme, languages }) => {
      if (live) setSaid(readme?.text.trim() ? { id, body: readme.text, language: readme.language, languages: languages ?? [] } : none);
    }, () => { if (live) setSaid(none); });
    return () => { live = false; };
  }, [id, language]);
  const readme = React.useMemo(() => {
    if (!said?.body || said.id !== id) return null;
    return { text: said.body, language: said.language ?? null, languages: said.languages };
  }, [said, id]);
  const picture = React.useCallback((path: string) => (/^[a-z][\w+.-]*:/i.test(path) ? null : where.current(path)), []);
  /* whether it has one, once read for this work (another of its languages read after: said again only when that changes it) */
  const has = said?.id === id ? readme !== null : null;
  const tell = React.useRef(onShown);
  tell.current = onShown;
  React.useEffect(() => { if (has !== null) tell.current?.(has, id); }, [has, id]);
  if (!readme) return null;
  const body = (
    <>
      {readme.languages.length ? (
        <p className={styles.languages} data-readme-languages="">
          {[...readme.languages.map((l) => ({ code: l as string | null, name: spokenName(l, shown) ?? l })), { code: null, name: t('film.readmeOriginal') }].map((v) => (
            <button key={v.code ?? 'own'} type="button" aria-pressed={readme.language === v.code} onClick={() => setLanguage(v.code)}>{v.name}</button>
          ))}
        </p>
      ) : null}
      <div className={styles.readme} data-readme="">
        <React.Suspense fallback={null}><GithubMarkdown text={readme.text} file={picture} title={title} /></React.Suspense>
      </div>
    </>
  );
  return heading ? <DocSection title={heading}>{body}</DocSection> : body;
}
