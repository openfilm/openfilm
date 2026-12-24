/** What this computer knows of one file beside what the file says (studio/server library-words.mjs `aboutFile`). */
import * as React from 'react';
import { useLanguage } from '@/i18n';
import type { Colour } from '@/lib/library-colours';
import type { OwnFile } from '@/lib/library-wall';

export interface About {
  /** what its picture shows; `left`: that is still being looked at */
  shows: readonly { id: string; word: string }[];
  left: boolean;
  /** the colours it is made of, that there is most of first */
  made: readonly Colour[];
  /** what is said in it, with when (ms) */
  lines: readonly { at: number; until: number; text: string }[];
  /** of one a model made: what it was asked with, of whom */
  how: { words: string; by: string; model?: string } | null;
}
const known = new Map<string, About>();
/** How soon it is asked again while it is being looked at, and how often. */
const AGAIN_MS = 1200;
const TIMES = 8;

/** null: not known yet. */
export function useAbout({ path, size, mtimeMs }: OwnFile): About | null {
  const lang = useLanguage();
  const key = `${path}:${mtimeMs}:${lang}`;
  const [, rerender] = React.useReducer((n: number) => n + 1, 0);
  /* one given another name is still the same: what was known of it stays while it is asked for anew */
  const print = `${size}:${mtimeMs}:${lang}`;
  const last = React.useRef<{ print: string; about: About } | null>(null);
  React.useEffect(() => {
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = (times: number) => {
      fetch(`/api/saved/about?path=${encodeURIComponent(path)}&lang=${lang}`, { cache: 'no-store', signal: stop.signal }).then((response) => (response.ok ? response.json() as Promise<About> : null)).then((told) => {
        if (stop.signal.aborted || !told) return;
        if (known.size > 400) known.clear();
        known.set(key, told);
        rerender();
        if (told.left && times < TIMES) timer = setTimeout(ask, AGAIN_MS, times + 1);
      }, () => {});
    };
    ask(1);
    return () => { stop.abort(); clearTimeout(timer); };
  }, [path, lang, key]);
  const about = known.get(key);
  if (about) last.current = { print, about };
  return about ?? (last.current?.print === print ? last.current.about : null);
}
