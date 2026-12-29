/**
 * A row of films under another's page (library/FilmPage), sliding sideways: their covers alone, as many across as the
 * page has room for, the film being watched ringed and in sight as the page opens. The films the Community puts forward,
 * and a collection being played, are both such a row.
 */
import * as React from 'react';
import type { FilmExample } from '@/lib/film-pages';
import { ShelfRow } from './CommunityShelf';
import { FilmTile } from './FilmCard';
import styles from './FilmStrip.module.css';

export function FilmStrip({ title, tools, films, current, onOpen, ...data }: {
  title: React.ReactNode;
  /** at the right of its name */
  tools?: React.ReactNode;
  films: readonly FilmExample[];
  /** the film the page is of */
  current: string;
  onOpen?: (film: FilmExample) => void;
} & { [data: `data-${string}`]: string }) {
  const box = React.useRef<HTMLElement>(null);
  /* the one being watched in the middle of the row, the row slid and not the page */
  React.useLayoutEffect(() => {
    const row = box.current?.querySelector<HTMLElement>('[data-shelf-row]'), tile = row?.querySelector<HTMLElement>('[aria-current="true"]');
    if (row && tile) row.scrollLeft = tile.offsetLeft - (row.clientWidth - tile.offsetWidth) / 2;
  }, [current, films.length]);
  return (
    <section ref={box} className={styles.strip} {...data}>
      <header className={styles.head}><h2>{title}</h2>{tools}</header>
      <ShelfRow grid={styles.covers!} count={films.length}>
        {films.map((film) => <FilmTile key={film.id} film={film} current={film.id === current} {...(onOpen ? { onOpen: () => onOpen(film) } : {})} />)}
      </ShelfRow>
    </section>
  );
}
