/**
 * The wall: one's own pictures, clips, recordings and papers in their own shapes, by the shoot they are of. Where every
 * one goes is worked out from their shapes before one is drawn (lib/wall-layout), so the page is as long as it is from
 * the first moment, only the rows near the window are drawn, and nothing moves as pictures arrive.
 */
import * as React from 'react';
import { isPicked } from '@/lib/library-picked';
import { useLibraryPlace, type Place } from '@/lib/library-place';
import { inBox, rowHeight, wallRows, type WallLine as Line } from '@/lib/wall-layout';
import { BodyContext } from './body';
import { cell } from './cell';
import { useLaidOut } from './boxed';
import { Section } from './Frame';
import { revealCell } from './reveal';
import css from './wall.module.css';
import type { Thing } from './things';

export interface WallPart<T extends Thing> {
  id: string;
  /** none: its things with no name over them */
  name?: React.ReactNode;
  note?: string | undefined;
  things: readonly T[];
  all?: string | undefined;
  onAll?: (() => void) | undefined;
  /** only so many rows of it, with 全部 at its name's right for the rest */
  rows?: number | undefined;
  more?: number | undefined;
  onMore?: (() => void) | undefined;
  onLess?: (() => void) | undefined;
}

/** `head`: a part's name with the room over and under it, the `first` of the page nearer its top; `apart`: the room over a part without a name, `top` over the first; `gap`: between two pictures (wall.module.css). */
const MEASURES = {
  page: { head: 66, first: 42, apart: 32, top: 8, gap: 8 },
  film: { head: 48, first: 32, apart: 18, top: 0, gap: 6 },
} as const satisfies Record<Place, unknown>;
/** With their names under them: the room between two, and between two rows; how wide one in a row that is not full is at the most, for its height. */
const NAMED = { gap: 8, down: 22, widest: 1.62 };
/** How the pictures in sight would stand if they were so many times as large as now: told apart by it, drawn by nothing. */
export const looksCell = cell<((times: number) => string) | null>(null);
/** How far outside the window rows are drawn already: a turn of the wheel never meets an empty one. */
const AHEAD = 900;

/** How many of these stand in the first so many rows of a wall this wide. */
export function inRows<T extends Thing>(things: readonly T[], shape: (thing: T) => number, rows: number, width: number, place: Place = 'page'): number {
  return wallRows(things.map(shape), width, rowHeight(width, 1, place === 'film'), MEASURES[place].gap)[rows - 1]?.to ?? things.length;
}

/** How wide the wall is, as it changes. */
export function useWidth(): [React.RefCallback<HTMLElement>, number] {
  const [width, setWidth] = React.useState(0);
  const watch = React.useRef<ResizeObserver | null>(null);
  const ref = React.useCallback((node: HTMLElement | null) => {
    watch.current?.disconnect();
    if (!node) return;
    setWidth(node.clientWidth);
    watch.current = new ResizeObserver(() => setWidth(node.clientWidth));
    watch.current.observe(node);
  }, []);
  return [ref, width];
}

export function Wall<T extends Thing>({ parts, shape, size = 1, under = 0, draw, open = false }: {
  parts: readonly WallPart<T>[];
  /** width ÷ height */
  shape: (thing: T) => number;
  /** how much larger than it comes (the person's own) */
  size?: number;
  /** the room under each of them, for its name */
  under?: number;
  /** `height`: its picture's, where that is lower than its row */
  draw: (thing: T, width: number, height?: number) => React.ReactNode;
  /** more of the last part is to come: its last row waits until it is full, so that none seen moves */
  open?: boolean;
}) {
  const body = React.useContext(BodyContext);
  const place = useLibraryPlace();
  const { head: HEAD, first: FIRST, apart, top: clear, gap: close } = MEASURES[place];
  const gap = under ? NAMED.gap : close;
  const down = under ? NAMED.down : gap;
  const holder = React.useRef<HTMLDivElement | null>(null);
  const [measure, width] = useWidth();
  const layOut = React.useCallback((size: number) => {
    const lines: Line[] = [];
    /* with no name over it, clear of the row of chips */
    let top = parts[0]?.name ? 0 : clear;
    if (width) parts.forEach((part, index) => {
      if (part.name) { const head = lines.length ? HEAD : FIRST; lines.push({ top, height: head, part: index, row: null }); top += head; } else if (lines.length) top += apart;
      const all = wallRows(part.things.map(shape), width, rowHeight(width, size, place === 'film', under > 0), gap, under ? NAMED.widest : undefined);
      for (const row of part.rows ? all.slice(0, part.rows) : open && index === parts.length - 1 && all.length > 1 ? all.slice(0, -1) : all) { lines.push({ top, height: row.height + under, part: index, row }); top += row.height + under + down; }
      if (part.things.length) top -= down;
    });
    return { lines, height: top };
  }, [parts, shape, width, under, open, place, HEAD, FIRST, apart, clear, gap, down]);
  const { lines, height } = React.useMemo(() => layOut(size), [layOut, size]);

  /* the lines near the window: the first and the last of them */
  const [seen, setSeen] = React.useState<readonly [number, number]>([0, 0]);
  const look = React.useCallback(() => {
    const scroller = body.current;
    const el = holder.current;
    if (!scroller || !el || !lines.length) return;
    const from = scroller.getBoundingClientRect().top - el.getBoundingClientRect().top - AHEAD;
    const to = from + scroller.clientHeight + 2 * AHEAD;
    let first = 0;
    let high = lines.length - 1;
    while (first < high) { const middle = (first + high) >> 1; if (lines[middle]!.top + lines[middle]!.height < from) first = middle + 1; else high = middle; }
    let last = first;
    while (last < lines.length - 1 && lines[last + 1]!.top < to) last += 1;
    setSeen((was) => (was[0] === first && was[1] === last ? was : [first, last]));
  }, [body, lines]);
  /* laid out anew (larger pictures, names under them, a column come beside it), what one looks at stays where it is: what
     is picked if it is in sight, else the first in sight, for as long as one does not scroll oneself */
  const as = `${size}:${under}:${width}`;
  const last = React.useRef<{ as: string; lines: readonly Line[]; parts: readonly WallPart<T>[]; from: number; hold: { key: string; at: number } | null }>({ as, lines, parts, from: 0, hold: null });
  const from = React.useCallback(() => (body.current && holder.current ? body.current.getBoundingClientRect().top - holder.current.getBoundingClientRect().top : 0), [body]);
  React.useLayoutEffect(() => {
    const was = last.current;
    const scroller = body.current;
    let hold = was.parts === parts ? was.hold : null;
    if (scroller && was.as !== as && was.parts === parts && was.lines.length && lines.length && scroller.scrollTop) {
      const things = (line: Line) => (line.row ? parts[line.part]!.things.slice(line.row.from, line.row.to) : []);
      if (!hold) {
        const sight = was.lines.filter((line) => line.row && line.top + line.height > was.from && line.top < was.from + scroller.clientHeight);
        const one = sight.flatMap((line) => things(line).filter((thing) => isPicked(thing.key)).map((thing) => ({ line, thing })))[0] ?? (sight[0] ? { line: sight[0], thing: things(sight[0])[0]! } : null);
        hold = one && { key: one.thing.key, at: one.line.top - was.from };
      }
      const now = hold && lines.find((line) => things(line).some((thing) => thing.key === hold!.key));
      if (hold && now) scroller.scrollTop += now.top - hold.at - from();
    }
    last.current = { as, lines, parts, from: from(), hold };
    look();
  }, [as, lines, parts, body, from, look]);
  React.useLayoutEffect(() => {
    looksCell.set((times) => {
      const top = from();
      const sight = lines.filter((line) => line.row && line.top + line.height > top && line.top < top + (body.current?.clientHeight ?? Infinity));
      const seen = (line: Line) => sight.some((one) => one.part === line.part && one.row!.from < line.row!.to && line.row!.from < one.row!.to);
      return (times === 1 ? lines : layOut(size * times).lines).filter((line) => line.row && seen(line)).map((line) => `${line.part}:${line.row!.from}:${Math.round(line.height)}`).join();
    }, place);
    return () => looksCell.set(null, place);
  }, [lines, layOut, size, body, from, place]);
  React.useEffect(() => {
    const scroller = body.current;
    if (!scroller) return undefined;
    let asked = 0;
    const soon = () => { if (!asked) asked = requestAnimationFrame(() => { asked = 0; const now = from(); if (Math.abs(now - last.current.from) > 1) { last.current.from = now; last.current.hold = null; } look(); }); };
    scroller.addEventListener('scroll', soon, { passive: true });
    const watch = new ResizeObserver(soon);
    watch.observe(scroller);
    return () => { scroller.removeEventListener('scroll', soon); watch.disconnect(); cancelAnimationFrame(asked); };
  }, [body, from, look]);

  /* something to be brought into sight (what was just brought in, what the arrows went to): wherever it is on the wall */
  const wanted = revealCell.use();
  React.useLayoutEffect(() => {
    const scroller = body.current;
    const el = holder.current;
    if (!wanted || !scroller || !el || !lines.length) return;
    const at = lines.findIndex((line) => line.row && parts[line.part]!.things.slice(line.row.from, line.row.to).some((thing) => thing.key === wanted));
    if (at < 0) return;
    revealCell.set(null);
    /* with its part's name over it */
    const from = at > 0 && !lines[at - 1]!.row ? lines[at - 1]! : lines[at]!;
    scroller.scrollTop += el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + from.top - 16;
    look();
  }, [wanted, lines, parts, body, look]);

  /* what a box drawn over it touches, drawn now or not */
  useLaidOut(React.useCallback((box) => {
    const el = holder.current?.getBoundingClientRect();
    return el ? inBox(lines, { left: box.left - el.left, top: box.top - el.top, right: box.right - el.left, bottom: box.bottom - el.top }, gap).map(({ part, at }) => parts[part]!.things[at]!.key) : [];
  }, [lines, parts, gap]));

  const hold = React.useCallback((node: HTMLDivElement | null) => { holder.current = node; measure(node); }, [measure]);
  const drawn = lines.slice(seen[0], seen[1] + 1);
  return (
    <div ref={hold} className={css.wall} style={{ height }} data-library-wall="" data-laid-out="">
      {drawn.map((line) => {
        const part = parts[line.part]!;
        if (!line.row) return <div key={`${part.id}:name`} style={{ position: 'absolute', left: 0, right: 0, top: line.top + line.height - FIRST, height: FIRST }}><Section name={part.name} note={part.note} all={part.all} onAll={part.onAll} more={part.more} onMore={part.onMore} onLess={part.onLess} /></div>;
        const { from, to, widths, height: high } = line.row;
        return (
          <div key={`${part.id}:${part.things[from]?.key}`} className={css.row} style={{ top: line.top, height: line.height, ...(under ? { gap, '--under': `${under}px` } : {}) } as React.CSSProperties}>
            {part.things.slice(from, to).map((thing, i) => { const own = widths[i]! / shape(thing); return <React.Fragment key={thing.key}>{own < high - 0.5 ? draw(thing, widths[i]!, own) : draw(thing, widths[i]!)}</React.Fragment>; })}
          </div>
        );
      })}
    </div>
  );
}
