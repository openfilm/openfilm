/**
 * A document of the Community as it is read: a tutorial, the notes on how a film was made, a tip or an essay, on its
 * own page or under the film it goes with (library/CommunityHome TutorialReader, ExamplePage). Its Markdown is made
 * into elements, never HTML, so nothing in it runs: headings (the contents beside it are made of them), paragraphs,
 * lists, quotes (a note to the reader), code (its language coloured, a copy button), tables, pictures (their words
 * under them), links (https only), emphasis and code in a line.
 */
import * as React from 'react';
import { BadgeCheck, Check, Copy, Info } from 'lucide-react';
import { useT } from '@/i18n';
import styles from './Article.module.css';

/* ------------------------------------------------------------------------------------------- what a document is */

/** A document's kind, said in its tags: what it is for, so a reader knows what they are opening. */
export type DocKind = 'tutorial' | 'notes' | 'tips' | 'essay';
export const DOC_KINDS: readonly DocKind[] = ['tutorial', 'notes', 'tips', 'essay'];
/* the tags each kind is known by, in the Community's languages as authors write them */
const KIND_TAGS: Record<DocKind, readonly string[]> = {
  tutorial: ['tutorial', '教程', 'チュートリアル', '튜토리얼', 'tutorial-es'],
  notes: ['notes', 'making-of', '制作心得', '幕后', 'メイキング', '제작기', 'notas'],
  tips: ['tips', 'tip', '技巧', 'ヒント', '팁', 'consejos'],
  essay: ['essay', 'blog', '随笔', '想法', 'エッセイ', '에세이', 'ensayo'],
};
/** A document's kind from its tags (the first that names one); a tutorial when none does. */
export function docKindOf(tags: readonly string[]): DocKind {
  for (const tag of tags) {
    const t = tag.trim().toLowerCase();
    for (const kind of DOC_KINDS) if (KIND_TAGS[kind].includes(t)) return kind;
  }
  return 'tutorial';
}
/** The tags of a document of this kind: its kind's own first, the rest as they were, none twice. */
export function tagsWithKind(kind: DocKind, tags: readonly string[]): string[] {
  const others = tags.filter((tag) => !DOC_KINDS.some((k) => KIND_TAGS[k].includes(tag.trim().toLowerCase())));
  return [kind, ...others].slice(0, 8);
}

/** Minutes to read it: Chinese, Japanese and Korean at about 450 characters a minute, other words at about 230. */
export function readingMinutes(text: string): number {
  const cjk = (text.match(/[぀-ヿ㐀-鿿가-힯]/g) ?? []).length;
  const words = text.replace(/[぀-ヿ㐀-鿿가-힯]/g, ' ').split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  return Math.max(1, Math.round(cjk / 450 + words / 230));
}

/* ------------------------------------------------------------------------------------------- Markdown as blocks */

export interface Heading { id: string; text: string; level: 2 | 3 }
type Align = 'left' | 'center' | 'right';
export type Block =
  | { t: 'h'; level: 1 | 2 | 3 | 4; text: string; id: string }
  | { t: 'p'; text: string }
  | { t: 'ul' | 'ol'; items: string[]; start: number }
  | { t: 'note'; text: string }
  | { t: 'code'; lang: string; code: string }
  | { t: 'figure'; alt: string; src: string }
  | { t: 'table'; head: string[]; rows: string[][]; align: Align[] }
  | { t: 'hr' };

/* a heading's anchor: its words made safe, unique in the document */
function anchorOf(text: string, used: Set<string>): string {
  const base = text.toLowerCase().replace(/[`*_~[\]()#]/g, '').trim().replace(/[\s/\\:;,.!?'"“”‘’，。：；！？、]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'section';
  let id = base, n = 2;
  while (used.has(id)) id = `${base}-${n++}`;
  used.add(id);
  return id;
}
const cells = (line: string) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());

/** A document's Markdown as its blocks, and the headings its contents list (levels 2 and 3). */
export function parseDoc(text: string): { blocks: Block[]; headings: Heading[] } {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  const headings: Heading[] = [];
  const used = new Set<string>();
  let i = 0;
  const blockStart = /^(```|#{1,4}\s|>\s?|\s*([-*+]|\d+[.)])\s+|!\[[^\]]*\]\([^)]+\)\s*$|\|.*\|\s*$|(-{3,}|\*{3,}|_{3,})\s*$)/;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) { i += 1; continue; }
    const fence = /^```\s*([\w+-]*)/.exec(line);
    if (fence) {
      const code: string[] = [];
      for (i += 1; i < lines.length && !/^```/.test(lines[i]!); i += 1) code.push(lines[i]!);
      i += 1;
      blocks.push({ t: 'code', lang: (fence[1] ?? '').toLowerCase(), code: code.join('\n') });
      continue;
    }
    const heading = /^(#{1,4})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      const level = heading[1]!.length as 1 | 2 | 3 | 4;
      const words = heading[2]!;
      const id = anchorOf(words, used);
      blocks.push({ t: 'h', level, text: words, id });
      if (level === 2 || level === 3) headings.push({ id, text: words.replace(/[`*_]/g, ''), level });
      i += 1;
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { blocks.push({ t: 'hr' }); i += 1; continue; }
    const picture = /^!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?\s*\)\s*$/.exec(line.trim());
    if (picture) { blocks.push({ t: 'figure', alt: picture[1] ?? '', src: picture[2]! }); i += 1; continue; }
    if (/^>\s?/.test(line)) {
      const quote: string[] = [];
      for (; i < lines.length && /^>\s?/.test(lines[i]!); i += 1) quote.push(lines[i]!.replace(/^>\s?/, ''));
      blocks.push({ t: 'note', text: quote.join(' ').trim() });
      continue;
    }
    if (/^\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1]!)) {
      const head = cells(line);
      const align = cells(lines[i + 1]!).map((c): Align => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : 'left'));
      const rows: string[][] = [];
      for (i += 2; i < lines.length && /^\|.*\|\s*$/.test(lines[i]!); i += 1) rows.push(cells(lines[i]!));
      blocks.push({ t: 'table', head, rows, align });
      continue;
    }
    const bullet = /^\s*([-*+]|(\d+)[.)])\s+/;
    const first = bullet.exec(line);
    if (first) {
      const ordered = Boolean(first[2]);
      const items: string[] = [];
      for (; i < lines.length; i += 1) {
        const l = lines[i]!;
        const m = bullet.exec(l);
        if (m && Boolean(m[2]) === ordered) items.push(l.replace(bullet, ''));
        else if (!m && l.trim() && /^\s{2,}/.test(l) && items.length) items[items.length - 1] += ` ${l.trim()}`;   // a wrapped item
        else break;
      }
      blocks.push({ t: ordered ? 'ol' : 'ul', items, start: ordered ? Number(first[2]) : 1 });
      continue;
    }
    const para: string[] = [];
    for (; i < lines.length && lines[i]!.trim() && (para.length === 0 || !blockStart.test(lines[i]!)); i += 1) para.push(lines[i]!.trim());
    blocks.push({ t: 'p', text: para.join(' ') });
  }
  return { blocks, headings };
}

/* ------------------------------------------------------------------------------------------- words in a line */

type Picture = (path: string) => string | null;

function inline(text: string, picture: Picture, key: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const pattern = /(!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?\s*\))|(\[([^\]]+)\]\(\s*<?([^)\s>]+)>?\s*\))|(`([^`]+)`)|(\*\*([^*]+)\*\*)|(\*([^*\s][^*]*)\*)|(_([^_\s][^_]*)_)/g;
  let at = 0, n = 0;
  for (const m of text.matchAll(pattern)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    const k = `${key}-${n++}`;
    if (m[1]) {
      const src = picture(m[3]!);
      out.push(src ? <img key={k} src={src} alt={m[2] ?? ''} loading="lazy" style={{ display: 'inline', maxHeight: '1.6em', verticalAlign: 'middle' }} /> : <span key={k}>[{m[2] || m[3]}]</span>);
    } else if (m[4]) {
      const href = m[6]!;
      out.push(/^https:\/\//.test(href) ? <a key={k} href={href} target="_blank" rel="noreferrer noopener">{inline(m[5]!, picture, k)}</a> : <span key={k}>{m[5]}</span>);
    } else if (m[7]) out.push(<code key={k}>{m[8]}</code>);
    else if (m[9]) out.push(<strong key={k}>{inline(m[10]!, picture, k)}</strong>);
    else out.push(<em key={k}>{m[12] ?? m[14]}</em>);
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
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
      <div className={styles.codeHead}>
        <span>{lang ? lang.toUpperCase() : t('article.code')}</span>
        <button type="button" className={styles.copy} onClick={copy}>{copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}{copied ? t('article.copied') : t('article.copy')}</button>
      </div>
      <pre><code>{colour(code, lang)}</code></pre>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------- the article */

/** A document's blocks, set as an article. `picture`: the address of a picture it names, or null (its words show). */
export function ArticleBody({ blocks, picture = () => null }: { blocks: readonly Block[]; picture?: Picture }) {
  return (
    <div className={styles.body} data-article-body="">
      {blocks.map((b, i) => {
        const k = `b${i}`;
        switch (b.t) {
          case 'h': return React.createElement(b.level === 1 ? 'h2' : `h${b.level}`, { key: k, id: b.id }, inline(b.text, picture, k));
          case 'p': return <p key={k}>{inline(b.text, picture, k)}</p>;
          case 'ul': return <ul key={k}>{b.items.map((it, j) => <li key={j}>{inline(it, picture, `${k}-${j}`)}</li>)}</ul>;
          case 'ol': return <ol key={k} start={b.start}>{b.items.map((it, j) => <li key={j}>{inline(it, picture, `${k}-${j}`)}</li>)}</ol>;
          case 'note': return <div key={k} className={styles.note} role="note"><Info size={16} aria-hidden /><div>{inline(b.text, picture, k)}</div></div>;
          case 'code': return <CodeBlock key={k} code={b.code} lang={b.lang} />;
          case 'hr': return <hr key={k} />;
          case 'figure': {
            const src = picture(b.src);
            return src ? (
              <figure key={k} className={styles.figure}><img src={src} alt={b.alt} loading="lazy" />{b.alt ? <figcaption>{b.alt}</figcaption> : null}</figure>
            ) : null;
          }
          case 'table': return (
            <div key={k} className={styles.tableWrap}>
              <table className={styles.table}>
                <thead><tr>{b.head.map((h, j) => <th key={j} style={{ textAlign: b.align[j] ?? 'left' }}>{inline(h, picture, `${k}-h${j}`)}</th>)}</tr></thead>
                <tbody>{b.rows.map((row, r) => <tr key={r}>{row.map((c, j) => <td key={j} style={{ textAlign: b.align[j] ?? 'left' }}>{inline(c, picture, `${k}-${r}-${j}`)}</td>)}</tr>)}</tbody>
              </table>
            </div>
          );
          default: return null;
        }
      })}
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
    const seen = new Map<string, boolean>();
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) seen.set(e.target.id, e.isIntersecting);
      /* the first heading in view, else the last one above the view */
      const first = els.find((el) => seen.get(el.id));
      if (first) { setOn(first.id); return; }
      const above = els.filter((el) => el.getBoundingClientRect().top < 0).at(-1);
      if (above) setOn(above.id);
    }, { rootMargin: '0px 0px -65% 0px' });
    for (const el of els) io.observe(el);
    return () => io.disconnect();
  }, [headings]);
  if (headings.length < 2) return null;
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

/** A document's head: its kind (and the series it is in), title, what it is, whose, when, how long, its licence. */
export function ArticleHead({ kind, series, title, lede, owner, official, date, minutes, license, onOwner }: {
  kind: DocKind; series?: string | null | undefined; title: React.ReactNode; lede?: React.ReactNode; owner: string; official?: boolean;
  date?: string | null | undefined; minutes: number; license: string; onOwner?: (() => void) | undefined;
}) {
  const t = useT();
  const when = date ? new Date(date) : null;
  return (
    <header data-article-head="">
      <p className={styles.kicker}>
        <span className={styles.kind}>{t(`article.kind_${kind}`)}</span>
        {series ? <span className={styles.series}>{series}</span> : null}
      </p>
      <h1 className={styles.title}>{title}</h1>
      {lede ? <p className={styles.lede}>{lede}</p> : null}
      <p className={styles.byline}>
        <button type="button" className={styles.who} onClick={onOwner} disabled={!onOwner}>@{owner}{official ? <BadgeCheck size={13} strokeWidth={2} aria-label="OpenFilm" /> : null}</button>
        {when && !Number.isNaN(when.getTime()) ? <><span className={styles.dot} aria-hidden>·</span><span>{when.toLocaleDateString()}</span></> : null}
        <span className={styles.dot} aria-hidden>·</span><span>{t('article.minutes').replace('{n}', String(minutes))}</span>
        <span className={styles.dot} aria-hidden>·</span><span>{license === 'CC-BY-4.0' ? 'CC BY 4.0' : 'CC0'}</span>
      </p>
    </header>
  );
}

/** A document laid out: its main column (head, picture, article) and, on a wide window, what goes beside it. */
export function ArticleLayout({ children, aside }: { children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className={styles.layout}>
      <div className={styles.main}>{children}</div>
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
