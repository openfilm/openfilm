/**
 * A film's 说明 (its project's README.md) and the article it goes with: a paragraph of its own that is only a link to a
 * Community post (`[Its title](https://openfilm.dev/tutorials/<owner>/<name>)`), the last such one. The publish page
 * writes it at the 说明's end as the person picks the article (library/FilmReadmeEditor); a film's page shows it as the
 * article's card under the rest of the 说明 (library/FilmPage). Kept in the README, so the agent reads it too and nothing
 * of the Community's service changes.
 */
export interface ReadmePost { owner: string; name: string; title: string; href: string }

const LONE_LINK = /^\s*\[([^\]\n]*)\]\((https:\/\/openfilm\.dev\/tutorials\/[^)\s]+)\)\s*$/;
/* a post's link, as lib/community-tutorials articleFromLink reads one (kept apart here, so this reads without the app) */
const POST = /^https:\/\/openfilm\.dev\/tutorials\/([a-z0-9][\w-]{0,38})\/([a-z0-9]+(?:-[a-z0-9]+)*)\/?(?:[?#].*)?$/i;
const articleFromLink = (href: string) => { const m = POST.exec(href.trim()); return m ? { owner: m[1]!.toLowerCase(), name: m[2]! } : null; };

/** The 说明 without the article's paragraph, and the article (null: none). */
export function splitReadme(text: string): { body: string; post: ReadmePost | null } {
  const paragraphs = text.replace(/\r\n?/g, '\n').split(/\n[ \t]*\n/);
  for (let i = paragraphs.length - 1; i >= 0; i -= 1) {
    const m = LONE_LINK.exec(paragraphs[i]!);
    const at = m ? articleFromLink(m[2]!) : null;
    if (!m || !at) continue;
    const body = [...paragraphs.slice(0, i), ...paragraphs.slice(i + 1)].join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
    return { body, post: { ...at, title: m[1]!.trim(), href: m[2]! } };
  }
  return { body: text.trim(), post: null };
}

/** What the Community's index carries of a film's 说明 (studio/server/examples.mjs readmeOf): its README.md's beginning, whether that is all of it, the languages it was also written in. */
export interface ReadmePreview { text: string; whole: boolean; languages?: string[] }

/**
 * A film's 说明 as the Community's index carries it, when that is the one shown in `language` (none written in it, as
 * Studio's readmeIn picks one: the same language, else the same language anywhere), so its page shows it the moment it
 * opens, even the first time, the rest read meanwhile (River, 2026-12-06: "点进去没有立刻加载"). undefined: none to show.
 */
export function readmeFromIndex(preview: ReadmePreview | undefined, language: string | null): ReadmePreview | undefined {
  if (!preview?.text.trim()) return undefined;
  const asked = (language ?? '').toLowerCase(), base = (code: string) => code.split('-')[0];
  if (asked && (preview.languages ?? []).some((l) => l.toLowerCase() === asked || base(l.toLowerCase()) === base(asked))) return undefined;
  return preview;
}

/** The 说明 written back: its words, then the article's paragraph at its end; empty when both are. */
export function joinReadme(body: string, post: Pick<ReadmePost, 'title' | 'href'> | null): string {
  const link = post ? `[${post.title.replace(/[[\]\n]/g, ' ').trim() || post.href}](${post.href})` : '';
  const all = [body.trim(), link].filter(Boolean).join('\n\n');
  return all ? `${all}\n` : '';
}

/**
 * Whether a 说明 is more than words a plain box writes well: pictures, headings, lists, tables, code, HTML. Such a one
 * is shown as it reads and written in the large editor; a plain one is written where it is.
 */
export function isRichReadme(body: string): boolean {
  return /!\[|^#{1,6}\s|^\s*(?:[-*+]|\d+[.)])\s|^\s*```|^\s*\|.*\||^\s*>|<\/?[a-zA-Z][^>]*>/m.test(body);
}
