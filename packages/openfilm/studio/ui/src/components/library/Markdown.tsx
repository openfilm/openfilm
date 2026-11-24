/**
 * Markdown shown as the Community's tutorials are written: headings, paragraphs, lists, quotes, code, emphasis, links
 * and pictures. Never HTML: everything is made as React elements from the text, so nothing in it runs; a link opens
 * outside only when it is https, a picture shows only when `picture` gives it an address (a tutorial's own).
 */
import React from 'react';

type Picture = (path: string) => string | null;

/* emphasis, code, links and pictures within a line */
function inline(text: string, picture: Picture, key: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const pattern = /(!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?\s*\))|(\[([^\]]+)\]\(\s*<?([^)\s>]+)>?\s*\))|(`([^`]+)`)|(\*\*([^*]+)\*\*)|(\*([^*]+)\*)|(_([^_]+)_)/g;
  let at = 0, n = 0;
  for (const m of text.matchAll(pattern)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    const k = `${key}-${n++}`;
    if (m[1]) {
      const src = picture(m[3]!);
      out.push(src ? <img key={k} src={src} alt={m[2] ?? ''} loading="lazy" className="my-3 block max-w-full rounded-[10px]" /> : <span key={k} className="text-[var(--text-faint)]">[{m[2] || m[3]}]</span>);
    } else if (m[4]) {
      const href = m[6]!;
      out.push(/^https:\/\//.test(href)
        ? <a key={k} href={href} target="_blank" rel="noreferrer noopener" className="text-[var(--accent)] underline-offset-2 hover:underline">{m[5]}</a>
        : <span key={k}>{m[5]}</span>);
    } else if (m[7]) out.push(<code key={k} className="rounded-[4px] bg-[var(--bg-field)] px-1 py-px font-mono text-[0.92em]">{m[8]}</code>);
    else if (m[9]) out.push(<strong key={k}>{m[10]}</strong>);
    else out.push(<em key={k}>{m[12] ?? m[14]}</em>);
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

/** Markdown, as elements. `picture`: the address of a picture it names, or null (then its words show instead). */
export function Markdown({ text, picture = () => null }: { text: string; picture?: Picture }) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0, n = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const key = `b${n++}`;
    if (!line.trim()) { i += 1; continue; }
    const fence = /^```/.exec(line);
    if (fence) {
      const code: string[] = [];
      for (i += 1; i < lines.length && !/^```/.test(lines[i]!); i += 1) code.push(lines[i]!);
      i += 1;
      blocks.push(<pre key={key} className="my-3 overflow-auto rounded-[8px] bg-[var(--bg-field)] p-3 font-mono text-[12.5px] leading-[19px] text-[var(--text)]">{code.join('\n')}</pre>);
      continue;
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1]!.length;
      const cls = level === 1 ? 'mt-6 mb-2 text-[24px] font-semibold' : level === 2 ? 'mt-5 mb-2 text-[19px] font-semibold' : 'mt-4 mb-1.5 text-[16px] font-semibold';
      blocks.push(React.createElement(`h${Math.min(level + 1, 6)}`, { key, className: `${cls} text-[var(--text)]` }, inline(heading[2]!, picture, key)));
      i += 1;
      continue;
    }
    if (/^>\s?/.test(line)) {
      const quote: string[] = [];
      for (; i < lines.length && /^>\s?/.test(lines[i]!); i += 1) quote.push(lines[i]!.replace(/^>\s?/, ''));
      blocks.push(<blockquote key={key} className="my-3 border-l-2 border-[var(--border)] pl-3 text-[var(--text-muted)]">{inline(quote.join(' '), picture, key)}</blockquote>);
      continue;
    }
    const bullet = /^\s*([-*]|\d+[.)])\s+/;
    if (bullet.test(line)) {
      const ordered = /^\s*\d/.test(line);
      const items: string[] = [];
      for (; i < lines.length && bullet.test(lines[i]!); i += 1) items.push(lines[i]!.replace(bullet, ''));
      const list = items.map((item, j) => <li key={`${key}-${j}`} className="my-1">{inline(item, picture, `${key}-${j}`)}</li>);
      blocks.push(ordered ? <ol key={key} className="my-3 list-decimal pl-6">{list}</ol> : <ul key={key} className="my-3 list-disc pl-6">{list}</ul>);
      continue;
    }
    const para: string[] = [];
    for (; i < lines.length && lines[i]!.trim() && !/^(```|#{1,4}\s|>\s?|\s*([-*]|\d+[.)])\s+)/.test(lines[i]!); i += 1) para.push(lines[i]!.trim());
    blocks.push(<p key={key} className="my-3 leading-[1.7]">{inline(para.join(' '), picture, key)}</p>);
  }
  return <div className="text-[15px] text-[var(--text)]" data-markdown="">{blocks}</div>;
}
