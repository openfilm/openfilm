/** Shared reader for guides, film notes, and their publishing previews. */
import * as React from 'react';
import { Check, Copy, Info } from 'lucide-react';
import { Marked, type MarkedToken, type Token, type Tokens } from 'marked';
import { useT } from '@/i18n';
import styles from './Article.module.css';

/* ------------------------------------------------------------------------------------------- how long it is */

/** Minutes to read it: Chinese, Japanese and Korean at about 450 characters a minute, other words at about 230. */
export function readingMinutes(text: string): number {
  const cjk = (text.match(/[぀-ヿ㐀-鿿가-힯]/g) ?? []).length;
  const words = text.replace(/[぀-ヿ㐀-鿿가-힯]/g, ' ').split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  return Math.max(1, Math.round(cjk / 450 + words / 230));
}

/* ------------------------------------------------------------------------------------------- Markdown as blocks */

export interface Heading { id: string; text: string; level: 2 | 3 }
type Block = { t: 'h'; level: number; text: string; id: string; tokens: Token[] } | { t: 'markdown'; token: Token };
const markdown = new Marked({ gfm: true });
/* a comment's Markdown: each line ends where it was typed, as GitHub's and Reddit's comments keep them */
const typedLines = new Marked({ gfm: true, breaks: true });

function plainInline(tokens: Token[]): string {
  return tokens.map(token => {
    if ('tokens' in token && token.tokens) return plainInline(token.tokens);
    return 'text' in token ? token.text : token.raw;
  }).join('');
}

/**
 * Keep the token tree as data so articles can use Markdown without executing embedded HTML. `lines`: a line break
 * typed is kept (a comment's), not joined into the line before as an article's paragraphs are.
 */
export function parseDoc(text: string, { lines = false }: { lines?: boolean } = {}): { blocks: Block[]; headings: Heading[] } {
  const blocks: Block[] = [];
  const headings: Heading[] = [];
  const used = new Set<string>();
  for (const token of (lines ? typedLines : markdown).lexer(text)) {
    if (token.type === 'space' || token.type === 'def') continue;
    if (token.type !== 'heading') {
      blocks.push({ t: 'markdown', token });
      continue;
    }
    const { depth: level, tokens } = token as Tokens.Heading;
    const label = plainInline(tokens);
    const base = label.toLowerCase().trim().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'section';
    let id = base;
    for (let suffix = 2; used.has(id); suffix += 1) id = `${base}-${suffix}`;
    used.add(id);
    blocks.push({ t: 'h', level, text: label, id, tokens });
    if (level === 2 || level === 3) headings.push({ id, text: label, level });
  }
  return { blocks, headings };
}

type Picture = (path: string) => string | null;
type DocumentLink = (href: string) => { href: string; onOpen?: () => void } | undefined;
type Rendering = { picture?: Picture | undefined; documentLink?: DocumentLink | undefined };

function httpsUrl(raw: string): string | null {
  if (!/^https:\/\//i.test(raw)) return null;
  try {
    const url = new URL(raw);
    return url.username || url.password ? null : url.href;
  } catch {
    return null;
  }
}

function mediaKind(href: string) {
  const path = href.split(/[?#]/, 1)[0] ?? '';
  if (/\.(mp4|m4v|webm|mov|ogv)$/i.test(path)) return 'video';
  if (/\.(mp3|m4a|aac|wav|flac|ogg|oga|opus)$/i.test(path)) return 'audio';
  return 'image';
}

function mediaSource(href: string, options: Rendering): string | null {
  const remote = httpsUrl(href);
  if (remote || /^(?:[a-z][\w+.-]*:|\/|\\)/i.test(href)) return remote;
  return options.picture?.(href) ?? null;
}

function ArticleMedia({ token, src }: { token: Tokens.Image; src: string }) {
  const t = useT();
  const [failed, setFailed] = React.useState(false);
  const kind = mediaKind(token.href);
  const caption = token.text;
  const onError = () => setFailed(true);
  return (
    <figure className={styles.figure} data-article-media={kind}>
      {failed ? <p className={styles.mediaUnavailable} role="status">
        {httpsUrl(src) ? <a href={src} target="_blank" rel="noreferrer">{t('communityHome.mediaUnavailable')}</a> : t('communityHome.mediaUnavailable')}
      </p> : kind === 'video' ? (
        <video src={src} aria-label={caption || undefined} controls playsInline preload="metadata" onError={onError} />
      ) : kind === 'audio' ? (
        <audio src={src} aria-label={caption || undefined} controls preload="none" onError={onError} />
      ) : (
        <img src={src} alt={caption} loading="lazy" onError={onError} />
      )}
      {caption ? <figcaption>{caption}</figcaption> : null}
    </figure>
  );
}

function inline(tokens: readonly Token[], options: Rendering): React.ReactNode[] {
  return tokens.map((entry, index) => {
    const token = entry as MarkedToken;
    switch (token.type) {
      case 'br': return <br key={index} />;
      case 'codespan': return <code key={index}>{token.text}</code>;
      case 'strong': return <strong key={index}>{inline(token.tokens, options)}</strong>;
      case 'em': return <em key={index}>{inline(token.tokens, options)}</em>;
      case 'del': return <del key={index}>{inline(token.tokens, options)}</del>;
      case 'image': {
        const src = mediaSource(token.href, options);
        return src && mediaKind(token.href) === 'image' ? <img key={index} className={styles.inlineImage} src={src} alt={token.text} loading="lazy" /> : token.text;
      }
      case 'link': {
        const link = options.documentLink?.(token.href);
        const href = link?.href ?? httpsUrl(token.href) ?? (/^mailto:[^\s<>]+$/i.test(token.href) ? token.href : null);
        const children = inline(token.tokens, options);
        if (!href) return <React.Fragment key={index}>{children}</React.Fragment>;
        return <a key={index} href={href} target="_blank" rel="noreferrer" onClick={link?.onOpen ? (event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          link.onOpen?.();
        } : undefined}>{children}</a>;
      }
      case 'checkbox': return <input key={index} type="checkbox" checked={token.checked} disabled />;
      case 'text': return token.tokens ? <React.Fragment key={index}>{inline(token.tokens, options)}</React.Fragment> : token.text;
      case 'escape': return token.text;
      default: return token.raw;
    }
  });
}

/* ------------------------------------------------------------------------------------------- code, coloured */

type Rule = [RegExp, string | null];
const RULES: Record<string, Rule[]> = {
  html: [
    [/<!--[\s\S]*?-->/y, styles.tCom!],
    [/"[^"\n]*"|'[^'\n]*'/y, styles.tStr!],
    [/<\/?[a-zA-Z][\w-]*/y, styles.tTag!],
    [/\/?>/y, styles.tTag!],
    [/[a-zA-Z_:][\w:.-]*(?==)/y, styles.tAttr!],
    [/[\s\S]/y, null],
  ],
  js: [
    [/\/\/[^\n]*|\/\*[\s\S]*?\*\//y, styles.tCom!],
    [/`(?:[^`\\]|\\.)*`|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/y, styles.tStr!],
    [/\b(?:const|let|var|function|return|if|else|for|while|of|in|await|async|import|from|export|default|new|class|extends|this|null|true|false|undefined|typeof|try|catch|throw)\b/y, styles.tKw!],
    [/\b\d+(?:\.\d+)?\b/y, styles.tNum!],
    [/[A-Za-z_$][\w$]*(?=\s*\()/y, styles.tFn!],
    [/[A-Za-z_$][\w$]*/y, null],
    [/[{}()[\];,.]/y, styles.tPunc!],
    [/[\s\S]/y, null],
  ],
  css: [
    [/\/\*[\s\S]*?\*\//y, styles.tCom!],
    [/"[^"\n]*"|'[^'\n]*'/y, styles.tStr!],
    [/[a-z-]+(?=\s*:)/y, styles.tAttr!],
    [/-?\b\d+(?:\.\d+)?(?:px|em|rem|s|ms|%|vw|vh|deg)?\b/y, styles.tNum!],
    [/[.#]?[a-zA-Z_][\w-]*(?=[^{}]*\{)/y, styles.tTag!],
    [/[\s\S]/y, null],
  ],
  bash: [
    [/#[^\n]*/y, styles.tCom!],
    [/"(?:[^"\\]|\\.)*"|'[^']*'/y, styles.tStr!],
    [/(?:^|(?<=\n))\s*[\w./-]+/y, styles.tFn!],
    [/\s--?[\w-]+(?:=\S*)?/y, styles.tAttr!],
    [/[\s\S]/y, null],
  ],
  json: [
    [/"(?:[^"\\]|\\.)*"(?=\s*:)/y, styles.tAttr!],
    [/"(?:[^"\\]|\\.)*"/y, styles.tStr!],
    [/\b(?:true|false|null)\b/y, styles.tKw!],
    [/-?\b\d+(?:\.\d+)?(?:e[+-]?\d+)?\b/y, styles.tNum!],
    [/[\s\S]/y, null],
  ],
};
const LANG: Record<string, string> = { html: 'html', xml: 'html', svg: 'html', vue: 'html', js: 'js', javascript: 'js', ts: 'js', typescript: 'js', mjs: 'js', jsx: 'js', tsx: 'js',
  css: 'css', scss: 'css', bash: 'bash', sh: 'bash', shell: 'bash', zsh: 'bash', console: 'bash', json: 'json' };

/** Code coloured by its language: a run of plain text, or a span for each kind of word. */
function colour(code: string, lang: string): React.ReactNode[] {
  const rules = RULES[LANG[lang] ?? ''];
  if (!rules) return [code];
  const out: React.ReactNode[] = [];
  let plain = '', at = 0, n = 0;
  while (at < code.length) {
    for (const [re, cls] of rules) {
      re.lastIndex = at;
      const m = re.exec(code);
      if (!m || !m[0]) continue;
      if (cls) { if (plain) { out.push(plain); plain = ''; } out.push(<span key={n++} className={cls}>{m[0]}</span>); }
      else plain += m[0];
      at += m[0].length;
      break;
    }
  }
  if (plain) out.push(plain);
  return out;
}

function CodeBlock({ code, lang }: { code: string; lang: string }) {
  const t = useT();
  const [copied, setCopied] = React.useState(false);
  const copy = () => {
    void navigator.clipboard?.writeText(code).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1600); }, () => {});
  };
  return (
    <div className={styles.code} data-code-lang={lang || 'text'}>
      <pre><code>{colour(code, lang)}</code></pre>
      {/* as the best docs and blogs keep their code: no bar over it, the copy button in its corner */}
      <button type="button" className={styles.copy} onClick={copy} title={copied ? t('article.copied') : t('article.copy')} aria-label={copied ? t('article.copied') : t('article.copy')}>
        {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------- the article */

function markdownBlock(entry: Token, index: number, options: Rendering): React.ReactNode {
  const token = entry as MarkedToken;
  switch (token.type) {
    case 'space':
    case 'def': return null;
    case 'heading': return React.createElement(`h${Math.max(2, token.depth)}`, { key: index }, inline(token.tokens, options));
    case 'text':
    case 'paragraph': {
      const children = token.tokens ?? [token];
      const media = children[0] as Tokens.Image | undefined;
      if (children.length === 1 && media?.type === 'image') {
        const src = mediaSource(media.href, options);
        return src ? <ArticleMedia key={`${index}:${src}`} src={src} token={media} /> : <p key={index}>{media.text}</p>;
      }
      return <p key={index}>{inline(children, options)}</p>;
    }
    case 'list': {
      const Tag = token.ordered ? 'ol' : 'ul';
      return <Tag key={index} start={token.ordered ? Number(token.start) : undefined}>
        {token.items.map((item, i) => <li key={i}>{item.tokens.map((child, j) => markdownBlock(child, j, options))}</li>)}
      </Tag>;
    }
    case 'blockquote': return <blockquote key={index} className={styles.note}>
      <Info size={16} aria-hidden /><div>{token.tokens.map((child, i) => markdownBlock(child, i, options))}</div>
    </blockquote>;
    case 'code': return <CodeBlock key={index} lang={token.lang?.split(/\s+/, 1)[0]?.toLowerCase() ?? ''} code={token.text} />;
    case 'hr': return <hr key={index} />;
    case 'checkbox': return <input type="checkbox" key={index} checked={token.checked} disabled />;
    case 'table': return (
      <div key={index} className={styles.tableWrap}>
        <table className={styles.table}>
          <thead><tr>{token.header.map((cell, j) => <th key={j} style={{ textAlign: cell.align ?? 'left' }}>{inline(cell.tokens, options)}</th>)}</tr></thead>
          <tbody>{token.rows.map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j} style={{ textAlign: cell.align ?? 'left' }}>{inline(cell.tokens, options)}</td>)}</tr>)}</tbody>
        </table>
      </div>
    );
    default: return <p key={index}>{token.raw}</p>;
  }
}

export function ArticleBody({ blocks, ...options }: { blocks: readonly Block[] } & Rendering) {
  return (
    <div className={styles.body} data-article-body="">
      {blocks.map((block, index) => block.t === 'h'
        ? React.createElement(`h${Math.max(2, block.level)}`, { key: index, id: block.id }, inline(block.tokens, options))
        : markdownBlock(block.token, index, options))}
    </div>
  );
}

/** The contents beside a document: its headings, the one being read marked, each taking the reader to it. */
export function ArticleToc({ headings }: { headings: readonly Heading[] }) {
  const t = useT();
  const [on, setOn] = React.useState<string | null>(headings[0]?.id ?? null);
  React.useEffect(() => {
    const els = headings.map((h) => document.getElementById(h.id)).filter((e): e is HTMLElement => Boolean(e));
    if (!els.length) return undefined;
    const root = els[0]?.closest('[data-community-scroll]') ?? null;
    const seen = new Map<string, boolean>();
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) seen.set(e.target.id, e.isIntersecting);
      /* the first heading in view, else the last one above the view */
      const first = els.find((el) => seen.get(el.id));
      if (first) { setOn(first.id); return; }
      const top = root?.getBoundingClientRect().top ?? 0;
      const above = els.filter(el => el.getBoundingClientRect().top <= top + 24).at(-1);
      if (above) setOn(above.id);
    }, { root, rootMargin: '0px 0px -65% 0px' });
    for (const el of els) io.observe(el);
    return () => io.disconnect();
  }, [headings]);
  if (!headings.length) return null;
  return (
    <nav aria-label={t('article.contents')}>
      <p className={styles.tocHead}>{t('article.contents')}</p>
      <ul className={styles.toc}>
        {headings.map((h) => (
          <li key={h.id} className={`${h.level === 3 ? styles.sub : ''} ${on === h.id ? styles.on : ''}`}>
            <button type="button" onClick={() => document.getElementById(h.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>{h.text}</button>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * A document's head: what it is, in words over its title (`label`: a film's notes, never a kind), the series it is
 * in, its title, what it says, whose, when, how long, its licence.
 */
export function ArticleHead({ label, series, title, lede, owner, date, minutes, license, onOwner }: {
  label?: string | undefined; series?: string | null | undefined; title: React.ReactNode; lede?: React.ReactNode; owner: string;
  date?: string | null | undefined; minutes: number; license?: string | undefined; onOwner?: (() => void) | undefined;
}) {
  const t = useT();
  const when = date ? new Date(date) : null;
  return (
    <header data-article-head="">
      {label || series ? (
        <p className={styles.kicker}>
          {label ? <span>{label}</span> : null}
          {series ? <span className={styles.series}>{series}</span> : null}
        </p>
      ) : null}
      <h1 className={styles.title}>{title}</h1>
      {lede ? <p className={styles.lede}>{lede}</p> : null}
      <p className={styles.byline}>
        <button type="button" className={styles.who} onClick={onOwner} disabled={!onOwner}>@{owner}</button>
        {when && !Number.isNaN(when.getTime()) ? <><span className={styles.dot} aria-hidden>·</span><span>{when.toLocaleDateString()}</span></> : null}
        <span className={styles.dot} aria-hidden>·</span><span>{t('article.minutes').replace('{n}', String(minutes))}</span>
        {license ? <><span className={styles.dot} aria-hidden>·</span><span>{license === 'CC-BY-4.0' ? 'CC BY 4.0' : 'CC0'}</span></> : null}
      </p>
    </header>
  );
}

/** A document laid out: its main column (head, picture, article) and, on a wide window, what goes beside it. */
export function ArticleLayout({ children, aside }: { children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className={styles.layout}>
      <div className={styles.main} data-article-main="">{children}</div>
      {aside ? <aside className={styles.aside}>{aside}</aside> : null}
    </div>
  );
}

/** The picture at a document's top: a film playing (its poster until it plays), else its cover. */
export function ArticleHero({ video, poster }: { video?: string | null | undefined; poster?: string | null | undefined }) {
  if (!video && !poster) return null;
  return (
    <div className={styles.hero} data-article-hero="">
      {video ? <video src={video} poster={poster ?? undefined} controls playsInline preload="metadata" /> : <img src={poster!} alt="" />}
    </div>
  );
}

/** The film a document goes with, as a card beside it: its picture, its name, the way to it. */
export function ArticleFilmCard({ poster, title, meta, action, onOpen }: { poster?: string | null; title: string; meta?: string; action: string; onOpen: () => void }) {
  return (
    <div className={styles.filmCard} data-article-film="">
      {poster ? <img src={poster} alt="" loading="lazy" /> : null}
      <strong>{title}</strong>
      {meta ? <span>{meta}</span> : null}
      <button type="button" className={styles.primary} onClick={onOpen}>{action}</button>
    </div>
  );
}

export { styles as articleStyles };
