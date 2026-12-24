/**
 * The words' page a film has (the library's text component, a copy in the project) brought up to the library's: every
 * line of words of a project shares one, changed only through its variables, so it follows the library's (as the server
 * keeps it when words are put in, studio/server saved.mjs). A film from before the page could draw words on an arc gets
 * it as its words are opened to be edited; the picture is then read again behind the one shown.
 */
import { pageUrl, TEXT_COMPONENT } from 'openfilm/studio';
import { filmApi } from '@openfilm/film/page';

const asked = new Map<string, Promise<boolean>>();

/** Whether the page at `src` of a project draws words on an arc, once it is brought up to date. */
export function textPageDrawsArcs(projectId: string, src: string): Promise<boolean> {
  const path = src.split(/[?#]/)[0]!;
  const key = `${projectId}\0${path}`;
  const known = asked.get(key);
  if (known) return known;
  const answer = (async () => {
    const page = await filmApi.readPage(projectId, path);
    if (/--arc\s*:/.test(page.text)) return true;
    /* only the component's own page: a page of someone's making under its name stays as it is */
    if (!/--in-time\s*:/.test(page.text) || !/--box-radius\s*:/.test(page.text)) return false;
    const res = await fetch(pageUrl({ id: TEXT_COMPONENT, src: 'text.html' }));
    if (!res.ok) throw new Error(`${res.status}`);
    await filmApi.writePage(projectId, path, await res.text(), page.rev);
    return true;
  })().catch(() => { asked.delete(key); return false; });
  asked.set(key, answer);
  return answer;
}
