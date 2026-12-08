/**
 * An article put in another language by the person's own agent (Settings › Services › Translate), as the editor's Add
 * language offers it (River, 2026-12-05: a language added can be translated by the agent): its title, its line, and
 * the words of its blocks (headings, paragraphs, lists, quotes, notes, words for the AI, a table's cells, a picture's
 * caption, a comparison's labels), each with its marks and links, as Markdown the agent keeps; its code, pictures,
 * clips, sounds and films as they are. Each string is asked once and kept on this computer (lib/community-translate).
 */
import { inlineMarkdown, type DocBlock } from './article-doc';
import { translateKept } from './community-translate';

/** What a language of an article holds. */
export interface ArticleWords { title: string; about: string; blocks: DocBlock[] }

/** The editor's way of reading Markdown into blocks (library/article-blocks' editor). */
export type ParseMarkdown = (markdown: string) => unknown[];

type Inline = { type: string; text?: string; content?: unknown; [key: string]: unknown };

/* blocks whose words are code, or that hold none: as they are */
const AS_THEY_ARE = new Set(['codeBlock', 'film', 'image', 'video', 'audio', 'file', 'divider']);
/* a picture's, a clip's or a comparison's words of its own, in its props */
const WORD_PROPS = ['caption', 'beforeLabel', 'afterLabel'];

const hasWords = (text: string) => /\p{L}/u.test(text);

/* translated Markdown back into a block's words: the first block the editor reads from it, or its plain words */
function wordsOf(markdown: string, parse: ParseMarkdown): Inline[] {
  const read = (() => { try { return parse(markdown) as Array<{ content?: unknown }>; } catch { return []; } })();
  const lines = read.map((b) => (Array.isArray(b.content) ? b.content as Inline[] : [])).filter((c) => c.length);
  if (!lines.length) return [{ type: 'text', text: markdown, styles: {} }];
  return lines.flatMap((c, i) => (i ? [{ type: 'text', text: ' ', styles: {} } as Inline, ...c] : c));
}

/**
 * Its title, line and blocks in `language`, with how far it has got (`onProgress`). What is not words stays as it is;
 * a string the agent gave nothing for stays in the original.
 */
export async function translateArticle(source: ArticleWords, language: string, parse: ParseMarkdown,
  { onProgress, signal }: { onProgress?: (done: number, all: number) => void; signal?: AbortSignal } = {}): Promise<ArticleWords> {
  const blocks = structuredClone(source.blocks) as DocBlock[];
  const asks: Array<{ text: string; put: (out: string) => void }> = [];
  const ask = (text: string, put: (out: string) => void) => { if (hasWords(text)) asks.push({ text, put }); };
  const walk = (list: DocBlock[]) => {
    for (const b of list) {
      for (const key of WORD_PROPS) {
        const value = b.props?.[key];
        if (typeof value === 'string') ask(value, (out) => { b.props = { ...b.props, [key]: out }; });
      }
      if (!AS_THEY_ARE.has(b.type)) {
        if (Array.isArray(b.content)) ask(inlineMarkdown(b.content), (out) => { b.content = wordsOf(out, parse); });
        /* a table: each cell's words */
        const rows = (b.content as { rows?: Array<{ cells?: unknown[] }> } | undefined)?.rows;
        for (const row of rows ?? []) {
          (row.cells ?? []).forEach((cell, i) => {
            const inCell = cell && typeof cell === 'object' && !Array.isArray(cell) && Array.isArray((cell as { content?: unknown }).content);
            const content = Array.isArray(cell) ? cell : inCell ? (cell as { content: unknown[] }).content : null;
            if (!content) return;
            ask(inlineMarkdown(content), (out) => {
              const words = wordsOf(out, parse);
              row.cells![i] = inCell ? { ...(cell as object), content: words } : words;
            });
          });
        }
      }
      if (b.children?.length) walk(b.children);
    }
  };
  walk(blocks);
  const lines = [source.title, source.about, ...asks.map((a) => a.text)];
  const asked = lines.map((line, i) => ({ line, i })).filter(({ line }) => hasWords(line));
  const all = asked.length;
  onProgress?.(0, all);
  const got = all ? await translateKept(asked.map((a) => a.line), language, {
    onLines: (now) => onProgress?.(now.filter((l) => l !== undefined).length, all),
    ...(signal ? { signal } : {}),
  }) : [];
  const out = [...lines];
  asked.forEach(({ i }, k) => { if (got[k]?.trim()) out[i] = got[k]!.trim(); });
  asks.forEach((a, k) => { if (out[k + 2] !== a.text) a.put(out[k + 2]!); });
  return { title: out[0]!, about: out[1]!, blocks };
}
