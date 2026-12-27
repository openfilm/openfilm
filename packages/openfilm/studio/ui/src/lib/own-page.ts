/** An effect, a transition or a template of one's own that is one page (src/own-page.mjs): its text, and how long it is once it was drawn. */
import type { OwnFile } from './library-wall';
import { packKindOf } from './own-packs';

/** One of the person's own that is a page by itself (told by its path: a page's name is said without its ending): not one kept from a film with all it is made of (its bundle), nor any other page of the library. */
export const isOwnPage = (file: OwnFile): boolean => !file.bundle && /\.html?$/i.test(file.path) && !!packKindOf(file.path);

const keyOf = (file: OwnFile) => `${file.path}|${file.mtimeMs}`;
const texts = new Map<string, Promise<string>>();
export function ownPageText(file: OwnFile): Promise<string> {
  const key = keyOf(file);
  let text = texts.get(key);
  if (!text) {
    text = fetch(`/api/saved/file?path=${encodeURIComponent(file.path)}`).then((got) => { if (!got.ok) throw new Error(String(got.status)); return got.text(); });
    text.catch(() => { texts.delete(key); });
    if (texts.size > 60) texts.delete(texts.keys().next().value!);
    texts.set(key, text);
  }
  return text;
}
const facts = new Map<string, { ms: number; w?: number; h?: number }>();
export const ownPageFacts = (file: OwnFile): { ms: number; w?: number; h?: number } | undefined => facts.get(keyOf(file));
export const tellPageFacts = (file: OwnFile, { seconds, w, h }: { seconds: number; w: number; h: number }): void => { facts.set(keyOf(file), { ms: Math.round(seconds * 1000), ...(w && h ? { w, h } : {}) }); };
