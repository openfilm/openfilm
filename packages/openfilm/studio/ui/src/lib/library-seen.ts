/**
 * What one's own pictures and clips show, as this computer has seen it by itself (studio/server library-seen.mjs): the
 * few things there are to look for, before one has typed anything, and the ones that look like one.
 */
import * as React from 'react';
import { useLanguage } from '@/i18n';
import { MAC } from './keymap-store';
import { useSavedRevision } from './saved';

/** Whether this computer can look at pictures by itself: a Mac can. Elsewhere nothing of it is offered. */
export const seesHere = (): boolean => MAC;

/** When in a clip it is seen (ms): the best of the moments, and every one. */
export interface Moment { at: number; until: number; all: readonly (readonly [number, number])[] }
/** A file that shows it; a clip, with its moments. */
export interface Shown { path: string; at?: number; until?: number; all?: readonly (readonly [number, number])[] }
export interface SeenWord { word: string; /** how many show it */ n: number; path: string; at?: number }
export interface SeenWords { /** whether this computer can look by itself */ can: boolean; words: readonly SeenWord[]; /** not looked at yet, of how many */ left: number; of: number }

/** The clips among them, each with its moments, by its place. */
export const momentsOf = (shown: readonly Shown[]): ReadonlyMap<string, Moment> => new Map(shown.flatMap(({ path, at, until, all }) => (at === undefined || until === undefined ? [] : [[path, { at, until, all: all ?? [[at, until]] } satisfies Moment] as const])));

/** How soon it is asked again while there is more to be looked at. */
export const AGAIN_MS = 1200;
let had: SeenWords | null = null;
/** A few things there are in one's footage; asked for while `on`. */
export function useSeenWords(on: boolean): SeenWords | null {
  const lang = useLanguage();
  const revision = useSavedRevision();
  const [now, setNow] = React.useState(had);
  React.useEffect(() => {
    if (!on) return undefined;
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = () => {
      fetch(`/api/saved/seen?lang=${lang}`, { cache: 'no-store', signal: stop.signal }).then((response) => (response.ok ? response.json() as Promise<SeenWords> : null)).then((told) => {
        if (stop.signal.aborted || !told) return;
        had = told;
        setNow(told);
        if (told.left) timer = setTimeout(ask, AGAIN_MS);
      }, () => {});
    };
    ask();
    return () => { stop.abort(); clearTimeout(timer); };
  }, [on, lang, revision]);
  return now;
}

/** What one's pictures and clips show, file by file, for what narrows a page by it and what is said of one of them. */
export interface SeenThings {
  things: readonly { id: string; word: string; dear?: boolean; also?: readonly string[] }[];
  /** what each shows, by what this computer calls it (and by all it goes by here), the surest first */
  sees: (path: string) => ReadonlySet<string> | undefined;
  /** the word of a thing, in the app's language */
  word: (id: string) => string | undefined;
}
/** How soon it is asked again while there is more to be looked at: all of it is a good deal to read. */
const AGAIN_ALL_MS = 5000;
let things: { of: string; now: SeenThings } | null = null;
function readThings({ things: all, files }: { things: SeenThings['things']; files: Record<string, readonly number[]> }): SeenThings {
  const shows = new Map(Object.entries(files).map(([path, its]) => [path, new Set(its.flatMap((i) => [all[i]!.id, ...all[i]!.also ?? []]))]));
  const words = new Map(all.flatMap(({ id, also, word }) => [id, ...also ?? []].map((one) => [one, word] as const)));
  return { things: all, sees: (path) => shows.get(path), word: (id) => words.get(id) };
}
/** Asked for while `on`; null: not known yet, or this computer cannot look. */
export function useSeenThings(on: boolean): SeenThings | null {
  const lang = useLanguage();
  const revision = useSavedRevision();
  const of = `${lang}:${revision}`;
  const [, rerender] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => {
    if (!on || !seesHere() || things?.of === of) return undefined;
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = () => {
      fetch(`/api/saved/seen?files=1&lang=${lang}`, { cache: 'no-store', signal: stop.signal }).then((response) => (response.ok ? response.json() as Promise<{ things: SeenThings['things']; files: Record<string, readonly number[]>; left: number }> : null)).then((told) => {
        if (stop.signal.aborted || !told) return;
        /* while there is more to come it is not done with: another asked for meanwhile asks again too */
        things = { of: told.left ? '' : of, now: readThings(told) };
        rerender();
        if (told.left) timer = setTimeout(ask, AGAIN_ALL_MS);
      }, () => {});
    };
    ask();
    return () => { stop.abort(); clearTimeout(timer); };
  }, [on, lang, of]);
  return on && seesHere() ? things?.now ?? null : null;
}

/** The files that look like this one, or like that moment of it (ms), the likest first; null: not known yet. */
export function useSeenLike(path: string, at?: number): readonly Shown[] | null {
  const [now, setNow] = React.useState<{ of: string; shown: readonly Shown[] } | null>(null);
  React.useEffect(() => {
    const stop = new AbortController();
    fetch(`/api/saved/like?path=${encodeURIComponent(path)}${at === undefined ? '' : `&ms=${Math.round(at)}`}`, { cache: 'no-store', signal: stop.signal }).then((response) => (response.ok ? response.json() as Promise<{ shown: Shown[] }> : { shown: [] }), () => ({ shown: [] }))
      .then(({ shown }) => { if (!stop.signal.aborted) setNow({ of: `${path}#${at}`, shown }); });
    return () => stop.abort();
  }, [path, at]);
  return now && now.of === `${path}#${at}` ? now.shown : null;
}
