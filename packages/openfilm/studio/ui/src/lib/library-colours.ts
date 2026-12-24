/**
 * The colours one's pictures and clips are made of, as this computer told them from what the wall shows (studio/server
 * library-colours.mjs): for what narrows a page by a colour, and for the strip beside a picture.
 */
import * as React from 'react';
import type { Condition, Tone } from './library-search';
import { useSavedRevision } from './saved';

/** A colour as it is in the picture, how much of it that is (of 100), and what it is called. */
export type Colour = readonly [hex: string, share: number, tone: Tone];
export interface Colours {
  /** what a picture is of, by its place among the files */
  is: (path: string) => ReadonlySet<string> | undefined;
  /** the few colours it is made of, that there is most of first */
  made: (path: string) => readonly Colour[] | undefined;
}
/** What each is shown as where it stands for all that go by its name. */
const SHOWN: Readonly<Record<Tone, string>> = { red: '#d9483f', orange: '#ea8a3a', yellow: '#e8c64a', green: '#5fa35a', teal: '#3fa9a5', blue: '#4b8bdc', purple: '#8d62cc', pink: '#ea96b4', brown: '#8d6646', black: '#17171a', grey: '#8f8f94', white: '#f4f4f2' };
export const toneShown = (tone: Tone): string => SHOWN[tone];
export const shownAs = (id: Condition): string => SHOWN[id.slice(6) as Tone];

const AGAIN_MS = 2500;
let had: { of: number; now: Colours } | null = null;
function read(files: Record<string, { made: readonly Colour[]; is: readonly Tone[] }>): Colours {
  const is = new Map(Object.entries(files).map(([path, one]) => [path, new Set<string>(one.is)]));
  return { is: (path) => is.get(path), made: (path) => files[path]?.made };
}
/** Asked for while `on`; null: not known yet. */
export function useColours(on: boolean): Colours | null {
  const revision = useSavedRevision();
  const [, rerender] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => {
    if (!on || had?.of === revision) return undefined;
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = () => {
      fetch('/api/saved/colours', { cache: 'no-store', signal: stop.signal }).then((response) => (response.ok ? response.json() as Promise<{ files: Parameters<typeof read>[0]; left: number }> : null)).then((told) => {
        if (stop.signal.aborted || !told) return;
        /* while there is more to come it is not done with: another asked for meanwhile asks again too */
        had = { of: told.left ? -1 : revision, now: read(told.files) };
        rerender();
        if (told.left) timer = setTimeout(ask, AGAIN_MS);
      }, () => {});
    };
    ask();
    return () => { stop.abort(); clearTimeout(timer); };
  }, [on, revision]);
  return on ? had?.now ?? null : null;
}
