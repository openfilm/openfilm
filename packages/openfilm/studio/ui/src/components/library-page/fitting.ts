import * as React from 'react';
import { api, type Project } from '@/api';
import { useLanguage } from '@/i18n';
import { factsOf, fitting, type FilmFacts } from '@/lib/library-fit';
import type { ThingOf } from './things';

type Song = ThingOf<'item'>;
const NONE: readonly { song: Song; why: string }[] = [];
/* what is known of each film asked about, for as long as the window is open and it was not opened since */
const known = new Map<string, FilmFacts>();
const keyOf = (film: Project) => `${film.id}:${film.openedAt}:${film.name}`;

/** The songs that go with a film, with why; `film` null: none is asked for. */
export function useFitting(film: Project | null, songs: readonly Song[], most: number): readonly { song: Song; why: string }[] {
  const lang = useLanguage();
  const key = film ? keyOf(film) : '';
  const [, again] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => {
    if (!film || known.has(key)) return undefined;
    const asked = new AbortController();
    void api.read(film.id, asked.signal).then((read) => { known.set(key, factsOf(film.name, read.doc)); again(); }, () => {});
    return () => asked.abort();
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const facts = known.get(key);
  return React.useMemo(() => (facts ? fitting(songs, (song) => song.item, facts, lang, most) : NONE), [facts, songs, lang, most]);
}
