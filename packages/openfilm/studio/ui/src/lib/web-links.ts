/**
 * What comes out of a browser without being a file: a link, or a picture of a page, as the system hands it over when it
 * is copied there or dragged out of it. Pure, so `node --test` runs it (web-links.test.ts).
 */
import { pageIn } from './scenes.ts';

/** A picture of a page: `at` is the address it is shown from, `link` where a press on it would have led. */
export interface WebPicture { at: string; set?: string; name?: string; link?: string }
export type FromWeb = { picture: WebPicture } | { link: string };

const http = (address: string): string => { try { const url = new URL(address.trim()); return /^https?:$/.test(url.protocol) ? url.href : ''; } catch { return ''; } };

/** The link that was copied: by itself, or in the line an app shares it with; '' for words that only have one in them. */
export function pastedLink(text: string): string {
  const page = pageIn(text);
  return /\s/.test(page) ? '' : http(page);
}
/** The same of what is being typed: an address needs no https:// before it. */
export function typedLink(text: string): string {
  const typed = text.trim();
  return pastedLink(typed) || (/^[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}(?::\d+)?(?:[/?#]\S*)?$/u.test(typed) ? http(`https://${typed}`) : '');
}

const entities: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' };
const said = (text: string) => text.replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (_, name: string) => entities[name]!);
const attribute = (tag: string, name: string): string => { const found = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag); return found ? said(found[1] ?? found[2] ?? found[3] ?? '').trim() : ''; };

/** Some HTML gone through once: its `<img>` tags, and the words that stand outside its tags, comments and styles. */
function readHtml(html: string): { images: string[]; words: string } {
  const images: string[] = [], lower = html.toLowerCase();
  let words = '', at = 0;
  while (at < html.length) {
    const open = html.indexOf('<', at), note = open >= 0 && html.startsWith('<!--', open);
    const end = open < 0 ? -1 : html.indexOf(note ? '-->' : '>', open);
    if (end < 0) return { images, words: words + html.slice(at) };
    words += html.slice(at, open);
    const tag = html.slice(open, end + 1);
    if (!note && /^<img\s/i.test(tag)) images.push(tag);
    at = note ? end + 3 : end + 1;
    if (/^<style[\s>]/i.test(tag)) at = Math.max(at, lower.indexOf('</style', at));
  }
  return { images, words };
}

/** The one picture some HTML is, when it is nothing else: a piece of an article with pictures in it is no picture. */
export function pictureIn(html: string): WebPicture | null {
  if (html.length > 200_000) return null;
  const { images: tags, words } = readHtml(html);
  if (tags.length !== 1 || words.replace(/&nbsp;/g, ' ').trim()) return null;
  const at = http(attribute(tags[0]!, 'src'));
  if (!at) return null;
  const [set, name] = [attribute(tags[0]!, 'srcset'), attribute(tags[0]!, 'alt') || attribute(tags[0]!, 'title')];
  return { at, ...(set ? { set } : {}), ...(name ? { name } : {}) };
}

/** What was let go of or pasted, by what the system says of it; null when it is neither. `here`: this page's own address, whose pictures are the app's. */
export function fromWeb({ html, uris, text }: { html: string; uris: string; text: string }, here = ''): FromWeb | null {
  const own = (address: string) => Boolean(here) && address.startsWith(here);
  const link = http(uris.split(/\r?\n/).find((line) => line.trim() && !line.startsWith('#')) ?? '');
  const picture = pictureIn(html);
  if (picture) return own(picture.at) ? null : { picture: { ...picture, ...(link && link !== picture.at ? { link } : {}) } };
  const address = link || pastedLink(text);
  return address && !own(address) ? { link: address } : null;
}
