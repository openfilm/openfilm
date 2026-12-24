/**
 * A row of chips at the left and a page's tools at the right, always on one line: the Community's first page (its places,
 * components/CommunityFrame) and every store's bar (its kinds, library/StoreBar). It stays at the top of its page as the page
 * is scrolled (River, 2026-12-22: the first page's too, as the films').
 *
 * The tools keep their place and the chips scroll sideways in what is left, by a trackpad's swipe or shift and the wheel,
 * or by an arrow at an end that has more past it (River, 2026-12-19: so many kinds pushed the tools under them). Narrower
 * still, the search is its mark alone, opened into the field when pressed and kept open while it has words; then Publish
 * is its mark too. What the chips are and how they look is the caller's.
 */
import * as React from 'react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { useT } from '@/i18n';
import { Tooltip } from './Tooltip';
import styles from './OneLineBar.module.css';

/* what the bar's width holds, by what it has to hold (a row of few chips keeps the field where one of many folds it):
   the chips their own width, up to `room`, beside the tools with the search a field FIELD wide and Publish in words; else
   the search its mark (MARK wide), opened when pressed; else Publish its mark (PUBLISH_MARK wide) too */
type Fit = 'full' | 'seek' | 'tight';
const FIELD = 320;
const MARK = 34;
const PUBLISH_MARK = 36;
/* between the chips and the tools, between the tools, before Publish (OneLineBar.module.css) */
const BAR_GAP = 16;
const TOOL_GAP = 8;
const PUBLISH_GAP = 4;

type Data = { [name: `data-${string}`]: string | undefined };

export function OneLineBar({ children, row: rowProps, room = Infinity, kept, menus, search, searchLabel, publish, className, ...data }: {
  /** the chips */
  children: React.ReactNode;
  /** what the row of chips is, for whoever cannot see it, and its marks */
  row?: Pick<React.HTMLAttributes<HTMLDivElement>, 'role' | 'aria-label'> & Data;
  /** the most width the chips ask for before the tools fold: past it they scroll beside the whole tools; none given, the
      tools fold before a chip is out of sight */
  room?: number;
  /** the chip chosen (`aria-selected`): another one, it is brought into sight */
  kept?: string;
  /** the menus before the search */
  menus?: React.ReactNode;
  /** the search, its field in StoreTools (components/CommunityFrame) */
  search?: React.ReactNode;
  /** the search's name, its mark's tip while the bar is too narrow for the field */
  searchLabel?: string | undefined;
  /** Publish, in words or (`compact`) its mark alone */
  publish?: ((compact: boolean) => React.ReactNode) | null;
  className?: string;
} & Data) {
  const t = useT();
  const bar = React.useRef<HTMLDivElement>(null);
  const row = React.useRef<HTMLDivElement>(null);
  const finder = React.useRef<HTMLDivElement>(null);
  const tools = React.useRef<HTMLDivElement>(null);
  const pub = React.useRef<HTMLDivElement>(null);
  /* Publish's width in words, as last seen with them */
  const publishWords = React.useRef(0);
  /* whether there are chips past either end of the row */
  const [ends, setEnds] = React.useState({ start: true, end: true });
  /* how much the bar's width holds: everything; the search as its mark; Publish as its mark too */
  const [fit, setFit] = React.useState<Fit>('full');
  const fitNow = React.useRef<Fit>('full');
  fitNow.current = fit;
  /* the search opened from its mark (the bar narrow) */
  const [seeking, setSeeking] = React.useState(false);
  const measure = React.useCallback(() => {
    const el = row.current;
    if (el) {
      const past = el.scrollWidth - el.clientWidth;
      const start = el.scrollLeft <= 1;
      const end = el.scrollLeft >= past - 1;
      setEnds((was) => (was.start === start && was.end === end ? was : { start, end }));
    }
    const box = bar.current;
    const kit = tools.current;
    if (!box || !el || !kit) return;
    /* from what each part needs, never from how it is drawn now, so the bar settles at once */
    const pad = getComputedStyle(box);
    const inner = box.clientWidth - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight);
    if (pub.current && fitNow.current !== 'tight') publishWords.current = pub.current.offsetWidth;
    let others = 0;
    let parts = 0;
    for (const part of kit.children) {
      if (part === finder.current || part === pub.current) continue;
      others += part.getBoundingClientRect().width;
      parts += 1;
    }
    const seeks = Boolean(finder.current);
    const publishes = Boolean(pub.current);
    const gaps = Math.max(0, parts + (seeks ? 1 : 0) + (publishes ? 1 : 0) - 1) * TOOL_GAP + (publishes ? PUBLISH_GAP : 0);
    /* the chips' own width, from the first's left to the last's right (not the row's, which is as wide as it is given) */
    const first = el.firstElementChild?.getBoundingClientRect();
    const last = el.lastElementChild?.getBoundingClientRect();
    const own = first && last ? last.right - first.left : 0;
    const least = Math.min(own, room) + BAR_GAP + others + gaps;
    const words = publishes ? Math.max(publishWords.current, PUBLISH_MARK) : 0;
    const next: Fit = !seeks
      ? (inner >= least + words ? 'full' : 'tight')
      : inner >= least + FIELD + words ? 'full' : inner >= least + MARK + words ? 'seek' : 'tight';
    setFit(next);
  }, [room]);
  React.useLayoutEffect(() => {
    if (typeof ResizeObserver === 'undefined') return undefined;
    const sized = new ResizeObserver(measure);
    for (const el of [bar.current, row.current]) if (el) sized.observe(el);
    return () => sized.disconnect();
  }, [measure]);
  /* after every drawing too: the chips' words (another language, a count come in) change what they need without
     changing the bar's size */
  React.useLayoutEffect(measure);
  /* the chip chosen kept in sight, clear of the fade at either end, with a little of the next one past it so the row is
     seen to go on */
  React.useLayoutEffect(() => {
    const el = row.current;
    const chip = el?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!el || !chip) return;
    const margin = 80;
    const box = chip.getBoundingClientRect();
    const left = box.left - el.getBoundingClientRect().left + el.scrollLeft;
    const right = left + box.width;
    if (left - margin < el.scrollLeft) el.scrollLeft = Math.max(0, left - margin);
    else if (right + margin > el.scrollLeft + el.clientWidth) el.scrollLeft = right + margin - el.clientWidth;
    measure();
  }, [kept, measure]);
  const by = (dir: 1 | -1) => {
    const el = row.current;
    if (!el) return;
    const still = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollBy({ left: dir * Math.max(120, el.clientWidth * 0.7), behavior: still ? 'auto' : 'smooth' });
  };
  /* the field, opened from its mark, takes the typing at once */
  React.useEffect(() => {
    if (seeking) finder.current?.querySelector('input')?.focus();
  }, [seeking]);
  return (
    <div {...data} ref={bar} className={className ? `${styles.bar} ${className}` : styles.bar} data-fit={fit}>
      <div className={styles.chipsBox} data-more-start={ends.start ? undefined : ''} data-more-end={ends.end ? undefined : ''}>
        <div {...rowProps} ref={row} className={styles.chips} onScroll={measure}>{children}</div>
        {ends.start ? null : <button type="button" tabIndex={-1} className={`${styles.arrow} ${styles.arrowStart}`} onClick={() => by(-1)} aria-label={t('communityHome.heroPrev')} data-store-chips-back=""><ChevronLeft size={16} aria-hidden /></button>}
        {ends.end ? null : <button type="button" tabIndex={-1} className={`${styles.arrow} ${styles.arrowEnd}`} onClick={() => by(1)} aria-label={t('communityHome.heroNext')} data-store-chips-on=""><ChevronRight size={16} aria-hidden /></button>}
      </div>
      <div ref={tools} className={styles.menus}>
        {menus}
        {search ? (
          <div ref={finder} className={styles.finder} data-open={seeking || undefined}
            onBlur={(event) => {
              /* the mark itself let go as the field takes its place (pressed, it had the focus): not a leaving */
              if ((event.target as HTMLElement).closest('[data-store-seek]')) return;
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setSeeking(false);
            }}>
            <Tooltip label={fit === 'full' ? '' : searchLabel} side="bottom">
              <button type="button" className={`side-page-menu-button side-page-menu-icon ${styles.seek}`} aria-label={searchLabel} onClick={() => setSeeking(true)} data-store-seek="">
                <Search size={16} strokeWidth={1.8} aria-hidden />
              </button>
            </Tooltip>
            {search}
          </div>
        ) : null}
        {publish ? <div ref={pub} className={styles.pub}>{publish(fit === 'tight')}</div> : null}
      </div>
    </div>
  );
}
