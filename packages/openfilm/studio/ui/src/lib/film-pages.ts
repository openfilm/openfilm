/**
 * A film of the Community as its pages show it (library/FilmPage, FilmCard, FilmsPage): the films the Community lists,
 * read once and shown at once the next time (`useFilms`); what one holds for 做同款, as the index says it (`contents`:
 * the parts it was shared with, how many files, how large); its length as a clock; its sort in the app's words; it as
 * the Community names it for likes and comments (`filmEntry`).
 */
import * as React from 'react';
import { useT } from '@/i18n';
import { exampleEntry } from './community-social';
import { seenExamples, sourcesApi, type Example } from './project-sources';

/** What a film shared from OpenFilm holds (studio/server/examples.mjs): its parts (`edit` always), files and bytes. */
export interface FilmContents { parts: string[]; files: number | null; bytes: number | null }
/** Its frames in one picture (every `step` seconds a `width`×`height` frame, `columns` across), for the bar's pointer. */
export interface FilmFrames { url: string; step: number; width: number; height: number; columns: number; count: number }
/** Where the Community plays it: its HLS (the sizes it comes in), a few seconds for its card, its frames. */
export interface FilmPlayback { master: string; preview?: string; frames?: FilmFrames }
/**
 * A film as the Community lists it: what 做同款 gives, where it is played from, when it was first listed (ISO), its
 * tags, the language of its words and what is spoken in it (`none`: no words).
 */
export type FilmExample = Example & {
  contents?: FilmContents; playback?: FilmPlayback; at?: string; tags?: string[]; language?: string; spoken?: string;
  /** where Studio keeps its poster (studio/server community-pictures.mjs), and its look once kept: shown at once while it comes */
  picture?: string; look?: PictureLook;
};
/** A picture's look as Studio keeps it: its colour, and itself 16 wide (a JPEG's data address), shown blurred. */
export interface PictureLook { color: string; lqip: string }

/** When it was first listed, as a day in the person's language (the year only when it is not this one); null when not known. */
export function dayOf(at: string | undefined, language: string): string | null {
  const when = at ? new Date(at) : null;
  if (!when || Number.isNaN(when.getTime())) return null;
  return when.toLocaleDateString(language, { month: 'long', day: 'numeric', ...(when.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
}

/**
 * The mark a film's card wears when what is spoken in it is not the person's language (EN, 中, JA…): null when it is
 * theirs, when it has no words, or when it is not said.
 */
export function spokenMark(spoken: string | undefined, language: string): string | null {
  if (!spoken || spoken === 'none') return null;
  const base = (code: string) => code.split('-')[0]!.toLowerCase();
  if (base(spoken) === base(language)) return null;
  return base(spoken) === 'zh' ? '中' : base(spoken).toUpperCase();
}

/** What is spoken in it, in the person's language: a language's name (English, 英语…), or null for `none` and when not said. */
export function spokenName(spoken: string | undefined, language: string): string | null {
  if (!spoken || spoken === 'none') return null;
  try { return new Intl.DisplayNames([language], { type: 'language' }).of(spoken) ?? spoken; } catch { return spoken; }
}

/** Its chapters, as the index names its segments. */
export type FilmChapter = { title: string; from: number; to: number };

/** m:ss (h:mm:ss past an hour); 0 is 0:00. */
export function timeOf(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

/** How long a film is, as m:ss; null when it is not known. */
export const lengthOf = (seconds: number | null | undefined): string | null => (seconds ? timeOf(seconds) : null);

/** It as the Community names it (likes, comments, saves); null for one it does not list (no owner). */
export function filmEntry(film: Pick<Example, 'id' | 'owner' | 'shared'>): string | null {
  return film.owner ? exampleEntry({ id: film.id, owner: film.owner, ...(film.shared ? { shared: true as const } : {}) }) : null;
}

/** A film's sort in the app's words (`music-video` is 音乐's); null when it has none. */
export function useFilmKind(): (category: string | null | undefined) => string | null {
  const t = useT();
  return React.useCallback((category) => {
    if (!category) return null;
    const key = `gallery.cat.${category === 'music-video' ? 'music' : category}`;
    const label = t(key);
    return label === key ? category : label;
  }, [t]);
}

/** The sort a film is listed under, one key for 音乐 whichever name it came with. */
export const filmSort = (category: string | null | undefined): string => (category === 'music-video' ? 'music' : category ?? '');

/**
 * The films the Community lists: `given` when the caller has them, else read here, shown at once from the last read
 * (null: never read yet).
 */
export function useFilms(given?: readonly Example[] | null): readonly FilmExample[] | null {
  const [read, setRead] = React.useState<readonly Example[] | null>(() => seenExamples());
  React.useEffect(() => {
    if (given !== undefined) return undefined;
    let live = true;
    void sourcesApi.examples().then((list) => { if (live) setRead(list); });
    return () => { live = false; };
  }, [given]);
  return (given !== undefined ? given : read) as readonly FilmExample[] | null;
}

/** A size in bytes as people read it: 186 MB, 4.2 MB, 940 KB. */
export function sizeOf(bytes: number, language: string): string {
  const units = [['GB', 1e9], ['MB', 1e6], ['KB', 1e3]] as const;
  for (const [unit, n] of units) {
    if (bytes >= n) return `${new Intl.NumberFormat(language, { maximumFractionDigits: bytes >= n * 10 ? 0 : 1 }).format(bytes / n)} ${unit}`;
  }
  return `${bytes} B`;
}
