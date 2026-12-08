/**
 * A README as GitHub shows one (River, 2026-12-07: a plugin's page supports all a GitHub README does): GitHub
 * Flavored Markdown (tables, task lists, strikethrough, autolinks, footnotes), alerts (`> [!NOTE]` and the other four),
 * emoji shortcodes, headings one can link to, math (`$…$`, `$$…$$`, a `math` code block), Mermaid diagrams, code
 * coloured in GitHub's own light and dark themes, and the HTML GitHub lets a README hold (`<details>`, `<p align>`,
 * `<img width>`, `<picture>`, `<kbd>`, `<sub>`, `<video>`…). What GitHub strips is stripped (scripts, styles, frames,
 * forms, classes; ids and names prefixed `user-content-`), with DOMPurify. Pictures and recordings named by a path are
 * the work's own files (`file`).
 *
 * Mature parts do the work: marked with its GFM extensions, DOMPurify, KaTeX, Mermaid and Shiki (the last three read
 * only when a README has what they draw).
 */
import * as React from 'react';
import DOMPurify from 'dompurify';
import { Marked, type Tokens } from 'marked';
import markedAlert from 'marked-alert';
import markedFootnote from 'marked-footnote';
import { gfmHeadingId } from 'marked-gfm-heading-id';
import { markedEmoji } from 'marked-emoji';
import markedKatex from 'marked-katex-extension';
import { gemoji } from 'gemoji';
import { useT } from '@/i18n';
import styles from './GithubMarkdown.module.css';

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/* every emoji GitHub knows by name (:rocket:, :+1:), drawn as the character */
const EMOJIS: Record<string, string> = Object.fromEntries(gemoji.flatMap((g) => g.names.map((name) => [name, g.emoji])));

/*
 * The Markdown, as GitHub reads it. Math, diagrams and code are put down as places to draw them once the page is clean
 * (KaTeX's and Shiki's output carries the styles GitHub's cleaning would strip): math's place holds its TeX, a
 * diagram's its source, code its text, each as text.
 */
const markdown = new Marked({ gfm: true })
  .use(gfmHeadingId())
  .use(markedFootnote())
  .use(markedAlert())
  .use(markedEmoji<string>({ emojis: EMOJIS, renderer: (token) => token.emoji }))
  .use(markedKatex({ throwOnError: false }))
  .use({
    extensions: [
      { name: 'inlineKatex', renderer: (token) => `<span class="gh-math${token.displayMode ? ' gh-math-display' : ''}">${escape(String(token.text))}</span>` },
      { name: 'blockKatex', renderer: (token) => `<div class="gh-math gh-math-display">${escape(String(token.text))}</div>\n` },
    ],
    renderer: {
      code({ text, lang }: Tokens.Code) {
        const name = (lang ?? '').trim().split(/\s+/, 1)[0]?.toLowerCase() ?? '';
        if (name === 'math') return `<div class="gh-math gh-math-display">${escape(text)}</div>\n`;
        if (name === 'mermaid') return `<div class="gh-mermaid">${escape(text)}</div>\n`;
        return `<pre class="gh-code${/^[\w+#.-]{1,40}$/.test(name) ? ` language-${name}` : ''}"><code>${escape(text)}</code></pre>\n`;
      },
    },
  });

/* the classes kept: the ones the extensions above write; any other a README writes is dropped, as GitHub drops them */
const KEPT_CLASS = /^(markdown-alert(-\w+)?|octicon(-\w+)?|footnotes|sr-only|task-list-item(-checkbox)?|contains-task-list|gh-(math|math-display|mermaid|code)|language-[\w+#.-]{1,40})$/;
const purify = DOMPurify(window);
purify.addHook('uponSanitizeAttribute', (_node, data) => {
  if (data.attrName === 'class') data.attrValue = data.attrValue.split(/\s+/).filter((c) => KEPT_CLASS.test(c)).join(' ');
});
purify.addHook('uponSanitizeElement', (node, data) => {
  /* a form's fields are not kept, but for a task list's boxes (ticked or not, never changed here) */
  if (data.tagName === 'input' && node instanceof HTMLInputElement && node.type !== 'checkbox') node.remove();
});
const clean = (html: string) => purify.sanitize(html, {
  USE_PROFILES: { html: true, svg: true },
  FORBID_TAGS: ['style', 'form', 'iframe', 'frame', 'object', 'embed', 'button', 'textarea', 'select', 'option', 'link', 'meta', 'base', 'dialog', 'template', 'slot'],
  FORBID_ATTR: ['style', 'tabindex', 'autofocus', 'contenteditable', 'accesskey'],
  ADD_ATTR: ['align', 'open', 'controls', 'media', 'srcset', 'sizes', 'data-footnote-ref', 'data-footnote-backref', 'data-footnotes'],
  ALLOW_DATA_ATTR: false,
  SANITIZE_NAMED_PROPS: true,
});

const VIDEO = /\.(mp4|m4v|webm|mov|ogv)(?:[?#]|$)/i;
const REMOTE = /^(https?:)?\/\//i;
/* what a work's folder serves of itself (studio/server README_MEDIA) */
const MEDIA = /\.(jpe?g|png|webp|gif|avif|svg|mp4|m4v|webm|mov|ogv|mp3|m4a|aac|wav|ogg|oga|opus|flac)$/i;
/* a path in the work's folder, as its README names it: `<>`, `./` and %-escapes undone */
const inFolder = (path: string) => { let p = path.replace(/^<|>$/g, '').replace(/^\.\//, ''); try { p = decodeURI(p); } catch { /* written plain */ } return p; };
const isDark = () => document.documentElement.dataset.theme === 'dark'
  || (document.documentElement.dataset.theme !== 'light' && window.matchMedia?.('(prefers-color-scheme: dark)').matches);

const LINK_ICON = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="m7.775 3.275 1.25-1.25a3.5 3.5 0 1 1 4.95 4.95l-2.5 2.5a3.5 3.5 0 0 1-4.95 0 .751.751 0 0 1 .018-1.042.751.751 0 0 1 1.042-.018 1.998 1.998 0 0 0 2.83 0l2.5-2.5a2.002 2.002 0 0 0-2.83-2.83l-1.25 1.25a.751.751 0 0 1-1.042-.018.751.751 0 0 1-.018-1.042Zm-4.69 9.64a1.998 1.998 0 0 0 2.83 0l1.25-1.25a.751.751 0 0 1 1.042.018.751.751 0 0 1 .018 1.042l-1.25 1.25a3.5 3.5 0 1 1-4.95-4.95l2.5-2.5a3.5 3.5 0 0 1 4.95 0 .751.751 0 0 1-.018 1.042.751.751 0 0 1-1.042.018 1.998 1.998 0 0 0-2.83 0l-2.5 2.5a1.998 1.998 0 0 0 0 2.83Z"/></svg>';
const COPY_ICON = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-1.5a.75.75 0 0 1 1.5 0v1.5A1.75 1.75 0 0 1 9.25 16h-7.5A1.75 1.75 0 0 1 0 14.25Z"/><path fill="currentColor" d="M5 1.75C5 .784 5.784 0 6.75 0h7.5C15.216 0 16 .784 16 1.75v7.5A1.75 1.75 0 0 1 14.25 11h-7.5A1.75 1.75 0 0 1 5 9.25Zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25Z"/></svg>';
const CHECK_ICON = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M13.78 4.22a.75.75 0 0 1 0 1.06l-7.25 7.25a.75.75 0 0 1-1.06 0L2.22 9.28a.751.751 0 0 1 .018-1.042.751.751 0 0 1 1.042-.018L6 10.94l6.72-6.72a.75.75 0 0 1 1.06 0Z"/></svg>';

let mermaidRuns = 0;

/**
 * `text`: the README's Markdown. `file`: where a path in its folder is read from here (null: not shown). `title`: the
 * work's name: a first heading that only says it is left out, as the page says it.
 */
export function GithubMarkdown({ text, file, title }: { text: string; file: (path: string) => string | null; title?: string | undefined }) {
  const t = useT();
  const box = React.useRef<HTMLDivElement>(null);
  const where = React.useRef(file);
  where.current = file;
  const html = React.useMemo(() => {
    const plain = (s: string) => s.replace(/[`*_~]/g, '').trim().toLowerCase();
    const first = /^\s*#[ \t]+(.+?)[ \t#]*(?:\r?\n|$)/.exec(text);
    const body = first && title && plain(first[1]!) === plain(title) ? text.slice(first[0].length) : text;
    return clean(String(markdown.parse(body, { async: false })));
  }, [text, title]);

  /* what is drawn once the clean page is in place: the work's own files, links, math, diagrams, coloured code */
  React.useEffect(() => {
    const root = box.current;
    if (!root) return undefined;
    let live = true;
    const own = (raw: string | null) => (!raw || REMOTE.test(raw) || /^[a-z][\w+.-]*:/i.test(raw) ? raw : where.current(inFolder(raw)));
    for (const img of root.querySelectorAll('img')) {
      const src = own(img.getAttribute('src'));
      if (src && VIDEO.test(img.getAttribute('src') ?? '')) {
        const video = Object.assign(document.createElement('video'), { src, controls: true, playsInline: true, preload: 'metadata' });
        img.replaceWith(video);
        continue;
      }
      if (src) img.setAttribute('src', src); else img.removeAttribute('src');
      img.loading = 'lazy';
      img.decoding = 'async';
    }
    for (const el of root.querySelectorAll<HTMLSourceElement | HTMLImageElement>('source[srcset], img[srcset]')) {
      el.setAttribute('srcset', (el.getAttribute('srcset') ?? '').split(',').map((part) => {
        const [url = '', ...rest] = part.trim().split(/\s+/);
        return [own(url) ?? '', ...rest].join(' ');
      }).join(', '));
    }
    /* a picture for a dark or a light page follows the app's theme, not the system's */
    for (const source of root.querySelectorAll<HTMLSourceElement>('picture source[media*="prefers-color-scheme"]')) {
      const wantsDark = /dark/.test(source.media);
      source.media = wantsDark === isDark() ? 'all' : 'not all';
    }
    for (const video of root.querySelectorAll('video')) {
      const src = own(video.getAttribute('src'));
      if (src) video.setAttribute('src', src);
      video.controls = true;
      video.playsInline = true;
      video.preload = 'metadata';
    }
    /* a recording's address alone on its line is played there, as GitHub plays an uploaded one */
    for (const a of root.querySelectorAll<HTMLAnchorElement>('p > a:only-child')) {
      const href = a.getAttribute('href') ?? '';
      if (a.parentElement?.textContent?.trim() !== a.textContent?.trim() || a.textContent?.trim() !== href || !VIDEO.test(href) || !REMOTE.test(href)) continue;
      a.parentElement!.replaceWith(Object.assign(document.createElement('video'), { src: href, controls: true, playsInline: true, preload: 'metadata' }));
    }
    for (const a of root.querySelectorAll<HTMLAnchorElement>('a[href]')) {
      const href = a.getAttribute('href') ?? '';
      if (href.startsWith('#')) continue;
      if (/^(https?:|mailto:)/i.test(href)) { a.target = '_blank'; a.rel = 'noreferrer'; continue; }
      /* a picture or recording of the work's own: opened from its folder; another of its files (its licence, another
         page of it) is not served here, so it is not a link */
      const src = MEDIA.test(href.split(/[?#]/, 1)[0] ?? '') ? own(href) : null;
      if (src && src !== href) { a.href = src; a.target = '_blank'; a.rel = 'noreferrer'; } else a.removeAttribute('href');
    }
    /* each heading a link to itself, shown as it is pointed at */
    for (const h of root.querySelectorAll<HTMLElement>('h1[id], h2[id], h3[id], h4[id], h5[id], h6[id]')) {
      if (h.querySelector(':scope > a.gh-anchor')) continue;
      const a = document.createElement('a');
      a.className = 'gh-anchor';
      a.href = `#${h.id.replace(/^user-content-/, '')}`;
      a.setAttribute('aria-label', t('article.permalink'));
      a.innerHTML = LINK_ICON;
      h.prepend(a);
    }
    /* math, as KaTeX draws it */
    const maths = [...root.querySelectorAll<HTMLElement>('.gh-math')];
    if (maths.length) void Promise.all([import('katex'), import('katex/dist/katex.min.css')]).then(([{ default: katex }]) => {
      if (!live) return;
      for (const el of maths) {
        if (el.dataset.drawn) continue;
        const tex = el.textContent ?? '';
        try { katex.render(tex, el, { displayMode: el.classList.contains('gh-math-display'), throwOnError: false }); el.dataset.drawn = '1'; } catch { /* left as its TeX */ }
      }
    });
    /* diagrams, as Mermaid draws them (strict: no scripts, no links that run anything) */
    const diagrams = [...root.querySelectorAll<HTMLElement>('.gh-mermaid')];
    if (diagrams.length) void import('mermaid').then(async ({ default: mermaid }) => {
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: isDark() ? 'dark' : 'default', fontFamily: 'inherit' });
      for (const el of diagrams) {
        if (!live || el.dataset.drawn) continue;
        const source = el.textContent ?? '';
        try {
          const { svg } = await mermaid.render(`gh-mermaid-${(mermaidRuns += 1)}`, source);
          if (!live) return;
          el.innerHTML = svg;
          el.dataset.drawn = '1';
        } catch {
          /* not a diagram Mermaid reads: shown as the code it is */
          const pre = document.createElement('pre');
          pre.textContent = source;
          el.replaceChildren(pre);
          el.dataset.drawn = '1';
        }
      }
    });
    /* code, coloured in GitHub's own themes, with a copy button in its corner */
    const blocks = [...root.querySelectorAll<HTMLPreElement>('pre.gh-code')];
    for (const pre of blocks) {
      if (pre.parentElement?.classList.contains(styles.pre!)) continue;
      const frame = document.createElement('div');
      frame.className = styles.pre!;
      pre.replaceWith(frame);
      frame.append(pre);
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.className = styles.copy!;
      copy.dataset.ghCopy = '';
      copy.title = t('article.copy');
      copy.setAttribute('aria-label', t('article.copy'));
      copy.innerHTML = COPY_ICON;
      frame.append(copy);
    }
    if (blocks.length) void import('shiki').then(async ({ codeToHtml, bundledLanguages }) => {
      for (const pre of blocks) {
        if (!live) return;
        const lang = [...pre.classList].find((c) => c.startsWith('language-'))?.slice('language-'.length) ?? '';
        if (!lang || !(lang in bundledLanguages)) continue;
        try {
          const coloured = await codeToHtml(pre.textContent ?? '', { lang, themes: { light: 'github-light', dark: 'github-dark' }, defaultColor: false });
          if (!live || !pre.isConnected) return;
          const holder = document.createElement('div');
          holder.innerHTML = coloured;
          const made = holder.firstElementChild;
          if (made) pre.replaceWith(made);
        } catch { /* left plain */ }
      }
    });
    return () => { live = false; };
  }, [html, t]);

  /* a link to a part of it (a heading, a footnote) goes there here; the copy buttons copy their code */
  const onClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    const copy = target.closest<HTMLButtonElement>('[data-gh-copy]');
    if (copy) {
      const code = copy.parentElement?.querySelector('pre')?.textContent ?? '';
      void navigator.clipboard?.writeText(code).then(() => {
        copy.innerHTML = CHECK_ICON;
        copy.dataset.done = '';
        window.setTimeout(() => { copy.innerHTML = COPY_ICON; delete copy.dataset.done; }, 1600);
      }, () => {});
      return;
    }
    const a = target.closest<HTMLAnchorElement>('a[href^="#"]');
    if (!a || !box.current) return;
    event.preventDefault();
    let name = a.getAttribute('href')!.slice(1);
    try { name = decodeURIComponent(name); } catch { /* written plain */ }
    const to = box.current.querySelector(`[id="user-content-${CSS.escape(name)}"]`) ?? box.current.querySelector(`[id="${CSS.escape(name)}"]`)
      ?? box.current.querySelector(`[name="user-content-${CSS.escape(name)}"]`);
    to?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return <div ref={box} className={styles.body} data-github-markdown="" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />;
}
