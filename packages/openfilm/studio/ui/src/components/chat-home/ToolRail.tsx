import * as React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { offerSaid, type Offer } from '@/lib/home-cards';
import { hasCover, Stand, ThingCover, usePlaying } from './ThingCover';
import type { Thing } from './things';
import styles from './Starters.module.css';

export interface RailCard {
  thing: Thing; name: string; line: string;
  /** a picture of its own, in place of the thing's cover */
  cover?: string | undefined;
  offer?: Offer | null;
  /** it is good for the files held */
  hint?: boolean;
}

// Native focus scrolling can leave a card hidden once its row has stopped scrolling.
function reveal(rail: HTMLElement, card: HTMLElement) {
  const left = card.getBoundingClientRect().left - rail.getBoundingClientRect().left;
  if (left < -1) rail.scrollLeft = card.offsetLeft;
  else if (left + card.offsetWidth > rail.clientWidth + 1) rail.scrollLeft = card.offsetLeft + card.offsetWidth - rail.clientWidth;
}

const Artwork = React.memo(function Artwork({ thing, cover }: { thing: Thing; cover: string | undefined }) {
  const { on, playing } = usePlaying();
  return <span className={styles.cover} {...on} aria-hidden>
    {cover ? <img src={cover} alt="" loading="lazy" decoding="async" draggable={false} />
      : hasCover(thing) ? <ThingCover thing={thing} playing={playing} /> : <Stand thing={thing} size={46} />}
  </span>;
});

/** Below its maker's price for a time. */
function Tag({ offer }: { offer: Offer }) {
  const t = useT(), language = useLanguage();
  const until = offer.until && new Intl.DateTimeFormat(language, { month: 'long', day: 'numeric' }).format(new Date(Date.parse(offer.until) - 1));
  return <em className={styles.offer} title={until ? t('homeModels.until').replace('{day}', until) : t('homeModels.forNow')} data-offer="">{offerSaid(offer, language)}</em>;
}

export function ToolRail({ rows, using, onPress }: {
  rows: readonly { id: string; cards: readonly RailCard[] }[];
  using: readonly string[];
  onPress: (thing: Thing) => void;
}) {
  const t = useT();
  const rail = React.useRef<HTMLDivElement>(null);
  const [edges, setEdges] = React.useState({ prev: false, next: false });
  /* what the files are good for comes into view as it changes */
  const hints = rows.flatMap(({ cards }) => cards.filter(({ hint }) => hint).map(({ thing }) => thing.id)).join(' ');
  const drawn = rows.map(({ cards }) => cards.length).join(' '), before = React.useRef(hints);
  React.useLayoutEffect(() => {
    const el = rail.current;
    if (!el) return;
    if (before.current !== hints) el.scrollLeft = 0;
    before.current = hints;
    const read = () => {
      const prev = el.scrollLeft > 1, next = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setEdges(old => old.prev === prev && old.next === next ? old : { prev, next });
    };
    // The rows share one native scroll position. Park the shorter row at its last
    // column while the longer one scrolls on, including after a catalog refresh.
    const lines = Array.from(el.children) as HTMLElement[];
    const measure = () => {
      for (const line of lines) line.style.setProperty('--stop', Math.min(0, el.clientWidth - line.offsetWidth) + 'px');
      read();
    };
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    for (const line of lines) observer.observe(line);
    el.addEventListener('scroll', read);
    measure();
    return () => { observer.disconnect(); el.removeEventListener('scroll', read); };
  }, [hints, drawn]);

  const turn = (by: number) => {
    const el = rail.current;
    const stride = el?.querySelector<HTMLElement>('[data-tool-row] > :nth-child(2)')?.offsetLeft;
    if (!el || !stride) return;
    const columns = Math.max(1, Math.floor(el.clientWidth / stride));
    const target = Math.round(el.scrollLeft / stride) + by * columns;
    el.scrollTo({ left: target * stride, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  };
  const navigate = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const card = event.currentTarget;
    const row = card.parentElement!;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      ((event.key === 'ArrowLeft' ? card.previousElementSibling : card.nextElementSibling) as HTMLElement | null)?.focus();
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      const other = event.key === 'ArrowUp' ? row.previousElementSibling : row.nextElementSibling;
      if (!other) return;
      // The two rows may no longer start at the same horizontal position.
      const x = card.getBoundingClientRect().left - other.getBoundingClientRect().left;
      const stride = (row.children[1] as HTMLElement | undefined)?.offsetLeft ?? card.offsetWidth;
      const column = Math.max(0, Math.min(other.childElementCount - 1, Math.round(x / stride)));
      (other.children[column] as HTMLElement | undefined)?.focus();
    }
  };

  return (
    <div className={styles.track} data-prev={edges.prev || undefined} data-next={edges.next || undefined}>
      <div ref={rail} className={styles.rail} data-tool-rail="" role="group" aria-label={t('homePage.starters')}
        onFocus={event => { if (event.target.matches('button:focus-visible')) reveal(event.currentTarget, event.target); }}>
        {rows.map(({ id, cards }) => <div key={id} className={styles.line} data-tool-row={id}>
          {cards.map(({ thing, name, line, cover, offer, hint }) => (
            <button key={thing.id} type="button" data-home-starter={thing.id} className={styles.tool}
              aria-label={name} aria-pressed={using.includes(thing.id)} data-hint={hint ? thing.id : undefined}
              title={line ? name + ' · ' + line : name} draggable={false} onKeyDown={navigate}
              onClick={() => onPress(thing)}>
              <Artwork thing={thing} cover={cover} />
              <span className={styles.copy}>
                <strong>{name}</strong>
                <span>{offer ? <Tag offer={offer} /> : null}{line}</span>
              </span>
            </button>
          ))}
        </div>)}
      </div>
      <button type="button" className={styles.turn} data-tool-turn="prev" aria-label={t('assetDrawer.pagerPrev')}
        disabled={!edges.prev} onClick={() => turn(-1)}><ChevronLeft size={18} aria-hidden /></button>
      <button type="button" className={styles.turn} data-tool-turn="next" aria-label={t('assetDrawer.pagerNext')}
        disabled={!edges.next} onClick={() => turn(1)}><ChevronRight size={18} aria-hidden /></button>
    </div>
  );
}
