import * as React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import styles from './CommunityHome.module.css';

export interface BrowseChoice<K extends string = string> { key: K; label: string; count?: number }

export function BrowseTabs<K extends string>({ label, choices, value, onChange, panel, variant }: {
  label: string; choices: readonly BrowseChoice<K>[]; value: K; onChange: (key: K) => void; panel: string; variant?: 'search' | 'capsule';
}) {
  const language = useLanguage();
  const tabStyle = variant === 'search' ? styles.searchTabs : variant === 'capsule' ? styles.categoryCapsules : styles.browseTags;
  return (
    <div role="tablist" aria-label={label} className={tabStyle}>
      {choices.map(({ key, label: name, count }, i) => (
        <button key={key} type="button" role="tab" aria-selected={value === key} aria-controls={panel}
          tabIndex={value === key ? 0 : -1} onClick={() => onChange(key)}
          onKeyDown={event => {
            const last = choices.length - 1;
            const next = { ArrowLeft: i ? i - 1 : last, ArrowRight: i === last ? 0 : i + 1, Home: 0, End: last }[event.key];
            if (next === undefined) return;
            event.preventDefault();
            onChange(choices[next]!.key);
            event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
          }}><span>{name}</span>{count == null ? null : <span className={styles.searchTabCount}>{count.toLocaleString(language)}</span>}</button>
      ))}
    </div>
  );
}

export function Shelf({ title, note, all, children }: {
  title: string; /** what can be done with what is on it, in a few quiet words after its name */ note?: string; all: () => void; children: React.ReactNode;
}) {
  return (
    <section className={styles.shelf} data-community-shelf={title}>
      <header>
        <h2><button type="button" className={styles.shelfLink} onClick={all}>{title}<ChevronRight size={17} aria-hidden /></button></h2>
        {note ? <p className={styles.shelfNote}>{note}</p> : null}
      </header>
      {children}
    </section>
  );
}

/** How many a shelf of the Community's first page holds: as many across as its grid shows, the rest scrolled to. */
export const SHELF_MOST = 12;

/**
 * A shelf's cards: in its grid, or (`scroll`, the Community's first page) in one row as many across as the grid shows,
 * the rest scrolled to sideways (ShelfRow). `null`: they are still being read, their places are shown.
 */
export function ShelfCards({ cards, grid, scroll = false }: { cards: readonly React.ReactNode[] | null; grid: string; scroll?: boolean }) {
  const t = useT();
  if (!cards) return <div className={`${grid} ${styles.shelfReading}`} aria-busy="true">{[0, 1, 2, 3].map((card) => <span key={card} />)}</div>;
  if (!cards.length) return <p className={styles.shelfEmpty}>{t('communityHome.emptyCategory')}</p>;
  return scroll ? <ShelfRow grid={grid} count={cards.length}>{cards}</ShelfRow> : <div className={grid}>{cards}</div>;
}

/**
 * A row of cards that scrolls sideways, as a store's or a streaming service's shelves do: by a trackpad's swipe or
 * shift and the wheel, or by its arrows, which show at its ends while the pointer is over it (one at an end it has
 * reached is not shown), each a page across, landing on a card's edge. The arrows sit at the middle of the cards'
 * pictures (the first card's), else of the row.
 */
export function ShelfRow({ grid, count, children }: { grid: string; count: number; children: React.ReactNode }) {
  const t = useT();
  const row = React.useRef<HTMLDivElement>(null);
  const [ends, setEnds] = React.useState({ start: true, end: true });
  const [arrowAt, setArrowAt] = React.useState<number | null>(null);
  const measure = React.useCallback(() => {
    const el = row.current;
    if (!el) return;
    /* by the cards' places in the row (their margin boxes), not what is drawn past them: a plugin's card draws its hover
       ground 10 px past its place on each side (River, 2026-12-05: four plugins showed an arrow to nothing) */
    const cards = [...el.children].flatMap((c) => {
      const r = c.getBoundingClientRect();
      const m = getComputedStyle(c);
      return r.width > 0 ? [{ left: r.left - parseFloat(m.marginLeft), right: r.right + parseFloat(m.marginRight) }] : [];
    });
    const box = el.getBoundingClientRect();
    const pad = getComputedStyle(el);
    setEnds(cards.length
      ? { start: Math.min(...cards.map((r) => r.left)) >= box.left + parseFloat(pad.paddingLeft) - 2, end: Math.max(...cards.map((r) => r.right)) <= box.right - parseFloat(pad.paddingRight) + 2 }
      : { start: true, end: true });
    const frame = el.firstElementChild?.querySelector('img')?.parentElement?.getBoundingClientRect();
    const own = el.getBoundingClientRect();
    setArrowAt(frame && frame.height >= 80 ? Math.round(frame.top - own.top + frame.height / 2) : null);
  }, []);
  React.useEffect(() => {
    const el = row.current;
    measure();
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const sized = new ResizeObserver(measure);
    sized.observe(el);
    return () => sized.disconnect();
  }, [measure, count]);
  const by = (dir: 1 | -1) => {
    const el = row.current;
    const still = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    el?.scrollBy({ left: dir * el.clientWidth, behavior: still ? 'auto' : 'smooth' });
  };
  return (
    <div className={styles.shelfRow} style={arrowAt === null ? undefined : { '--arrow-at': `${arrowAt}px` } as React.CSSProperties}>
      <div ref={row} className={`${grid} ${styles.shelfScroll}`} onScroll={measure} data-shelf-row="">{children}</div>
      {ends.start ? null : <button type="button" className={`${styles.shelfArrow} ${styles.shelfArrowLeft}`} onClick={() => by(-1)} aria-label={t('communityHome.heroPrev')}><ChevronLeft size={18} aria-hidden /></button>}
      {ends.end ? null : <button type="button" className={`${styles.shelfArrow} ${styles.shelfArrowRight}`} onClick={() => by(1)} aria-label={t('communityHome.heroNext')}><ChevronRight size={18} aria-hidden /></button>}
    </div>
  );
}

/**
 * The Community's first page while what orders it is still read (the first time ever, a moment at most): its shelves'
 * places, shown only once the wait is long enough to see, so a short one shows nothing and then the page as it is.
 */
export function ShelfSkeleton() {
  return (
    <div className={styles.shelfWaiting} aria-busy="true" role="status" data-community-home-waiting="">
      {[0, 1, 2].map((shelf) => (
        <section key={shelf} className={styles.shelf}>
          <span className={styles.waitingTitle} />
          <div className={styles.waitingCards}>{[0, 1, 2, 3].map((card) => <span key={card} className={styles.waitingCard} />)}</div>
        </section>
      ))}
    </div>
  );
}
