/**
 * An article brought in from elsewhere, as Notion imports a page: Markdown (.md, .markdown, .txt), a web page (.html),
 * a Word document (.docx), or Notion's own export (a .zip of Markdown or HTML pages and their pictures). Its first
 * heading becomes the title when it starts with one; its pictures are kept as the article's own (`keep`), whether in
 * the file, beside it in the export, or on the web; a picture that cannot be had is left out, and said so.
 */
import { strFromU8, unzipSync } from 'fflate';
import type { DocBlock } from './article-doc';

/** What an import gives: maybe a title, the blocks, and how many pictures could not be brought in. */
export interface Imported { title: string | null; blocks: DocBlock[]; missed: number }

/** The editor's ways of reading Markdown and HTML into blocks (library/article-blocks' editor). */
export interface Reader {
  tryParseMarkdownToBlocks: (markdown: string) => unknown[];
  tryParseHTMLToBlocks: (html: string) => unknown[];
}

/** The kinds of file it takes, for the file picker. */
export const IMPORT_ACCEPT = '.md,.markdown,.txt,.html,.htm,.docx,.zip';

const PICTURE = /\.(png|jpe?g|gif|webp|bmp|avif|svg)$/i;
const typeOf = (name: string) => (/\.png$/i.test(name) ? 'image/png' : /\.gif$/i.test(name) ? 'image/gif' : /\.webp$/i.test(name) ? 'image/webp' : /\.svg$/i.test(name) ? 'image/svg+xml' : 'image/jpeg');

/**
 * Reads a file into blocks. `keep`: a picture given → what the article names it by; `fetchKeep`: a picture on the web
 * → the same (the web page's own pictures are fetched by Studio, which a page cannot do).
 */
export async function importFile(file: File, reader: Reader, keep: (file: File) => Promise<string>, fetchKeep: (url: string) => Promise<string>): Promise<Imported> {
  const name = file.name.toLowerCase();
  /* the pictures an export holds beside its page, by their path in it */
  let beside = new Map<string, Uint8Array>();
  let blocks: DocBlock[];
  if (name.endsWith('.zip')) {
    const files = unzipSync(new Uint8Array(await file.arrayBuffer()));
    const paths = Object.keys(files).filter((p) => !p.startsWith('__MACOSX/') && !p.endsWith('/'));
    /* Notion's export: the page at the top (the shallowest Markdown or HTML file), its pictures in a folder beside it */
    const page = paths.filter((p) => /\.(md|markdown|html?)$/i.test(p)).sort((a, b) => a.split('/').length - b.split('/').length || files[b]!.length - files[a]!.length)[0];
    if (!page) throw new Error('no-page');
    beside = new Map(paths.filter((p) => PICTURE.test(p)).map((p) => [p, files[p]!]));
    const dir = page.includes('/') ? page.slice(0, page.lastIndexOf('/') + 1) : '';
    const text = strFromU8(files[page]!);
    blocks = (/\.html?$/i.test(page) ? reader.tryParseHTMLToBlocks(text) : reader.tryParseMarkdownToBlocks(text)) as DocBlock[];
    beside = new Map([...beside].map(([p, bytes]) => [p.startsWith(dir) ? p.slice(dir.length) : p, bytes]));
  } else if (name.endsWith('.docx')) {
    const mammoth = await import('mammoth');
    const { value } = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() }, {
      convertImage: mammoth.images.imgElement((image) => image.read('base64').then((data) => ({ src: `data:${image.contentType};base64,${data}` }))),
    });
    blocks = reader.tryParseHTMLToBlocks(value) as DocBlock[];
  } else if (/\.html?$/.test(name)) {
    blocks = reader.tryParseHTMLToBlocks(await file.text()) as DocBlock[];
  } else {
    blocks = reader.tryParseMarkdownToBlocks(await file.text()) as DocBlock[];
  }

  /* its title: a first heading, taken out of the words */
  let title: string | null = null;
  const first = blocks[0];
  if (first?.type === 'heading' && Number(first.props?.level ?? 1) === 1) {
    title = (Array.isArray(first.content) ? first.content : []).map((c: { text?: string }) => c.text ?? '').join('').trim() || null;
    if (title) blocks = blocks.slice(1);
  }

  /* its pictures made the article's own */
  let missed = 0;
  const own = async (url: string): Promise<string | null> => {
    try {
      if (url.startsWith('data:')) {
        const blob = await (await fetch(url)).blob();
        return await keep(new File([blob], 'picture', { type: blob.type }));
      }
      if (/^https?:\/\//i.test(url)) return await fetchKeep(url);
      const path = decodeURIComponent(url.split(/[?#]/)[0]!).replace(/^\.\//, '');
      const bytes = beside.get(path) ?? [...beside].find(([p]) => p.endsWith(`/${path}`) || path.endsWith(`/${p}`))?.[1];
      if (!bytes) return null;
      return await keep(new File([bytes.slice()], path.split('/').pop() ?? 'picture', { type: typeOf(path) }));
    } catch { return null; }
  };
  const walk = async (list: DocBlock[]): Promise<DocBlock[]> => {
    const out: DocBlock[] = [];
    for (const b of list) {
      const url = typeof b.props?.url === 'string' ? b.props.url : '';
      if (b.type === 'image' && url) {
        const kept = await own(url);
        if (!kept) { missed += 1; continue; }
        out.push({ ...b, props: { ...b.props, url: kept } });
        continue;
      }
      /* a clip, a sound or a file named on the web or beside the page: not brought in (say so) */
      if ((b.type === 'video' || b.type === 'audio' || b.type === 'file') && url) { missed += 1; continue; }
      out.push(b.children?.length ? { ...b, children: await walk(b.children) } : b);
    }
    return out;
  };
  return { title, blocks: await walk(blocks), missed };
}
