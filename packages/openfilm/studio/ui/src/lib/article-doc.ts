/**
 * An article's document: its blocks as the article editor keeps them (library/article-blocks: BlockNote's blocks and
 * OpenFilm's own), with a version so a later editor reads what an earlier one wrote. Its media are named by where the
 * Community keeps them with the article, `pictures/<sha256>.<ext>` (a picture, a clip, a sound), and shown from
 * wherever they are now (kept here while it is written, the Community's once it is shared).
 *
 * The Community also keeps every article as Markdown (for search, translation, agents, and OpenFilms that read no
 * document): `docToMarkdown` writes it from the blocks, plain Markdown with no HTML in it, as the Community asks.
 */

export interface ArticleDoc { v: 1; blocks: DocBlock[] }

/** A block as BlockNote keeps it: its type, its props, its words, the blocks under it. */
export interface DocBlock {
  id?: string;
  type: string;
  props?: Record<string, unknown>;
  content?: unknown;
  children?: DocBlock[];
}

type Styled = { type: 'text'; text: string; styles?: Record<string, unknown> };
type Inline = Styled | { type: 'link'; href: string; content: Styled[] | Styled } | { type: string; [key: string]: unknown };

/** A medium of an article, as its document and its Markdown name it. */
export const MEDIA_PATH = /^pictures\/([a-f0-9]{64})\.(jpg|png|webp|gif|mp4|webm|mov|mp3|m4a|wav|ogg)$/;
export const VIDEO_EXT = /\.(mp4|webm|mov)$/i;

/** Article attachments have a separate limit from films (community-share.mjs MEDIA_MAX). */
export const ARTICLE_VIDEO_BYTES = 200 * 1024 ** 2;
export function oversizedArticleVideo(file: Pick<File, 'name' | 'size' | 'type'>): boolean {
  return (file.type.startsWith('video/') || VIDEO_EXT.test(file.name)) && file.size > ARTICLE_VIDEO_BYTES;
}
export const AUDIO_EXT = /\.(mp3|m4a|wav|ogg)$/i;
/* the props a block names a medium by */
const MEDIA_PROPS = ['url', 'before', 'after'] as const;

/** Every medium a document names (its media blocks', its comparisons'), once each. */
export function mediaOf(blocks: readonly DocBlock[]): string[] {
  const found = new Set<string>();
  const walk = (list: readonly DocBlock[]) => {
    for (const b of list) {
      for (const key of MEDIA_PROPS) {
        const v = b.props?.[key];
        if (typeof v === 'string' && v) found.add(v);
      }
      if (b.children?.length) walk(b.children);
    }
  };
  walk(blocks);
  return [...found];
}

/** The blocks with every medium named anew (`rename`: from where it is now to what the document keeps). */
export function withMedia(blocks: readonly DocBlock[], rename: (url: string) => string): DocBlock[] {
  return blocks.map((b) => ({
    ...b,
    ...(b.props ? { props: Object.fromEntries(Object.entries(b.props).map(([k, v]) => [k, (MEDIA_PROPS as readonly string[]).includes(k) && typeof v === 'string' && v ? rename(v) : v])) } : {}),
    ...(b.children?.length ? { children: withMedia(b.children, rename) } : {}),
  }));
}

/** A document's plain words, for how long it reads and whether it is empty. */
export function plainText(blocks: readonly DocBlock[]): string {
  const out: string[] = [];
  const walk = (list: readonly DocBlock[]) => {
    for (const b of list) {
      const words = inlineText(b.content);
      if (words) out.push(words);
      if (b.type === 'table') out.push(tableRows(b).map((row) => row.join(' ')).join('\n'));
      if (b.children?.length) walk(b.children);
    }
  };
  walk(blocks);
  return out.join('\n');
}

/** The sections of a document, by its headings: what the contents beside it list. */
export function headingsOf(blocks: readonly DocBlock[]): Array<{ id: string; text: string; level: number }> {
  return blocks.filter((b) => b.type === 'heading' && b.id).map((b) => ({ id: b.id!, text: inlineText(b.content), level: Number(b.props?.level ?? 1) }))
    .filter((h) => h.text.trim());
}

function inlineList(content: unknown): Inline[] {
  return Array.isArray(content) ? content as Inline[] : [];
}

function inlineText(content: unknown): string {
  return inlineList(content).map((c) => (c.type === 'text' ? String((c as Styled).text ?? '') : c.type === 'link' ? [((c as { content: Styled[] | Styled }).content)].flat().map((s) => s.text).join('') : '')).join('');
}

function tableRows(b: DocBlock): string[][] {
  const rows = (b.content as { rows?: Array<{ cells?: unknown[] }> } | undefined)?.rows ?? [];
  return rows.map((r) => (r.cells ?? []).map((cell) => inlineText(Array.isArray(cell) ? cell : (cell as { content?: unknown })?.content).replace(/\\/g, '\\\\').replace(/\|/g, '\\|')));
}

/* words as Markdown: its marks, its links; `<` written so no HTML is read into it */
const escape = (text: string) => text.replace(/\\/g, '\\\\').replace(/</g, '&lt;').replace(/([*_`~\[\]])/g, '\\$1');
/** A block's words as Markdown, its marks and links with them (an article put in another language, lib/article-translate). */
export function inlineMarkdown(content: unknown): string {
  return inlineList(content).map((c) => {
    if (c.type === 'link') {
      const parts = [(c as { content: Styled[] | Styled }).content].flat();
      return `[${parts.map((p) => styled(p)).join('')}](${String((c as { href: string }).href).replace(/[()\s]/g, encodeURIComponent)})`;
    }
    return c.type === 'text' ? styled(c as Styled) : '';
  }).join('');
}
function styled(s: Styled): string {
  const text = s.text ?? '';
  if (!text) return '';
  if (s.styles?.code) return `\`${text.replace(/`/g, 'ˋ')}\``;
  let out = escape(text);
  const lead = out.match(/^\s*/)?.[0] ?? '', trail = out.match(/\s*$/)?.[0] ?? '';
  out = out.trim();
  if (!out) return lead + trail;
  if (s.styles?.strike) out = `~~${out}~~`;
  if (s.styles?.italic) out = `*${out}*`;
  if (s.styles?.bold) out = `**${out}**`;
  return lead + out + trail;
}

/**
 * The document as Markdown: headings, lists (nested), quotes, code, tables, its media as pictures named by their
 * paths, OpenFilm's blocks as the Markdown articles always wrote them (a note `> [!TIP]`, words for the agent in a
 * ```prompt fence, a film as a link to its page). Nothing in it is HTML.
 */
export function docToMarkdown(blocks: readonly DocBlock[]): string {
  const out: string[] = [];
  const write = (list: readonly DocBlock[], depth: number) => {
    let n = 0;
    for (const b of list) {
      const pad = '  '.repeat(depth);
      const words = inlineMarkdown(b.content);
      const caption = typeof b.props?.caption === 'string' ? escape(b.props.caption as string) : '';
      n = b.type === 'numberedListItem' ? n + 1 : 0;
      switch (b.type) {
        case 'heading': out.push(`${'#'.repeat(Math.min(3, Number(b.props?.level ?? 1)) + 1)} ${words}`); break;
        case 'bulletListItem': case 'toggleListItem': out.push(`${pad}- ${words}`); break;
        case 'numberedListItem': out.push(`${pad}${n}. ${words}`); break;
        case 'checkListItem': out.push(`${pad}- [${b.props?.checked ? 'x' : ' '}] ${words}`); break;
        case 'quote': out.push(words.split('\n').map((l) => `> ${l}`).join('\n')); break;
        case 'codeBlock': out.push(`\`\`\`${String(b.props?.language ?? '').replace(/[^\w+-]/g, '')}\n${inlineText(b.content)}\n\`\`\``); break;
        case 'divider': out.push('---'); break;
        case 'image': case 'video': case 'audio': if (typeof b.props?.url === 'string' && b.props.url) out.push(`![${caption}](${b.props.url})`); break;
        case 'table': {
          const rows = tableRows(b);
          if (rows.length) out.push([`| ${rows[0]!.join(' | ')} |`, `| ${rows[0]!.map(() => '---').join(' | ')} |`, ...rows.slice(1).map((r) => `| ${r.join(' | ')} |`)].join('\n'));
          break;
        }
        case 'callout': out.push(`> [!${String(b.props?.tone ?? 'note').toUpperCase()}]\n> ${words}`); break;
        case 'prompt': out.push(`\`\`\`prompt\n${inlineText(b.content)}\n\`\`\``); break;
        case 'film': {
          /* a film as the examples name it, `<owner>.<name>` (OpenFilm's own by its name alone): its page */
          const film = String(b.props?.film ?? '');
          const dot = film.indexOf('.');
          const [owner, name] = dot > 0 ? [film.slice(0, dot), film.slice(dot + 1)] : ['openfilm', film];
          if (name) out.push(`[${escape(String(b.props?.title || name))}](https://openfilm.dev/films/${owner}/${name})`);
          break;
        }
        case 'compare': for (const key of ['before', 'after'] as const) if (typeof b.props?.[key] === 'string' && b.props[key]) out.push(`![${escape(String(b.props?.[`${key}Label`] ?? ''))}](${b.props[key] as string})`); break;
        default: if (words) out.push(`${pad}${words}`);
      }
      if (b.children?.length) write(b.children, depth + 1);
    }
  };
  write(blocks, 0);
  return out.filter((block) => block.trim()).join('\n\n').trim();
}

/** A short name for an article from its title (letters and digits of it), else one of its own. */
export function articleSlug(title: string): string {
  const ascii = title.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/g, '');
  const tail = Math.random().toString(36).slice(2, 7);
  return ascii.length >= 3 ? `${ascii}-${tail}` : `article-${tail}`;
}
