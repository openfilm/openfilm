/**
 * Many things of a kind on one page, so that none is out of reach and no page is a wall to climb: as many as one looks
 * over at a glance are simply there; more are shown by their parts, a row of each with 全部 beside its name; a part on
 * its own is all of it, drawn further as one goes down.
 */
import * as React from 'react';
import { useLanguage } from '@/i18n';
import { nameOf, useLibraryIndex } from '@/lib/library';
import { firstOfEach, type Shelf } from '@/lib/library-parts';
import { cell } from './cell';
import { BodyContext } from './body';
import { Section, type Chip } from './Frame';
import { useLibraryPlace, type Place } from '@/lib/library-place';
import { useListAway } from './items';
import { columnsOf, roomCell, rowOf, type Grid } from './room';
import type { Thing, ThingOf } from './things';
import { ListAway } from './Waiting';

/** As many as are looked over at a glance. */
const AT_A_GLANCE = 24;
/** How many are drawn at first, and how many more as one nears the last. */
const STEP = 120;

/* how far each list was drawn, for as long as the window is open: come back to, it is as long as it was, where it was */
const drawn = new Map<string, number>();
/** The thing one was sent to from elsewhere, by its key: its list is drawn as far as it. */
export const sentCell = cell('');
/** A list as far down as one has gone, or as far as `reach`; `end` stands after the last of it and draws more as it comes near. */
export function useGrown<T>(things: readonly T[], of: string, reach = 0): { shown: readonly T[]; end: React.ReactNode } {
  const body = React.useContext(BodyContext);
  const [, again] = React.useReducer((n: number) => n + 1, 0);
  const most = Math.max(drawn.get(of) ?? STEP, reach);
  const mark = React.useRef<HTMLDivElement>(null);
  const more = things.length > most;
  React.useEffect(() => {
    const el = mark.current;
    if (!el || !more) return undefined;
    const watch = new IntersectionObserver(([seen]) => { if (seen?.isIntersecting) { drawn.set(of, most + STEP); again(); } }, { root: body.current, rootMargin: '0px 0px 1400px' });
    watch.observe(el);
    return () => watch.disconnect();
  }, [of, more, most, body]);
  return { shown: more ? things.slice(0, most) : things, end: more ? <div ref={mark} aria-hidden style={{ height: 1 }} /> : null };
}
/** All of a list, drawn as one goes down. */
export function Grown<T>({ things, of, reach, draw }: { things: readonly T[]; of: string; reach?: number; draw: (things: readonly T[]) => React.ReactNode }) {
  const { shown, end } = useGrown(things, of, reach);
  return <>{draw(shown)}{end}</>;
}

/** The part of each kind one is looking at, for as long as the window is open. */
export const partCell = cell<Readonly<Record<string, string>>>({});
export const showPart = (kind: string, part: string, place?: Place): void => partCell.set({ ...partCell.get(place), [kind]: part }, place);

/** A pack of the Library as a part of its kind: asked for from the Community, it is among the buttons for as long as it is shown. */
export const packPart = (group: string): string => `pack:${group}`;
export function useWithPack<T extends ThingOf<'item'>>(part: string, all: readonly T[], shelves: readonly Shelf<T>[]): readonly Shelf<T>[] {
  const lang = useLanguage();
  const groups = useLibraryIndex()?.groups;
  return React.useMemo(() => {
    const things = part.startsWith('pack:') ? all.filter((thing) => packPart(thing.item.group) === part) : [];
    const pack = things.length ? Object.values(groups ?? {}).flat().find((one) => one && packPart(one.id) === part) : undefined;
    return pack ? [{ id: part, name: nameOf(pack.name, lang), things }, ...shelves] : shelves;
  }, [part, all, shelves, groups, lang]);
}

export interface Parted<T extends Thing> { order: readonly T[]; body: React.ReactNode; /** drawn as one list, with no name over it */ flat: boolean }
/**
 * `shelves`: the kind's parts, each whole; `all`: everything of it, once. `part`: the one chosen ('' none).
 * What it answers is drawn by the page, and `order` is what is on it, one after the other.
 */
export function useParted<T extends Thing>({ of, all, shelves, part, grid, draw, onPart, flat = false }: {
  /** The side column already lists the shelves. Show each item only once in the main list. */
  flat?: boolean;
  of: string; all: readonly T[]; shelves: readonly Shelf<T>[]; part: string; grid: Grid;
  draw: (things: readonly T[]) => React.ReactNode; onPart: (id: string) => void;
}): Parted<T> {
  const room = roomCell.use();
  const away = useListAway();
  const place = useLibraryPlace();
  const row = rowOf(columnsOf(grid, room, place), place);
  const chosen = part ? shelves.find((shelf) => shelf.id === part) : undefined;
  const rows = React.useMemo(() => (flat || chosen || all.length <= AT_A_GLANCE ? null : firstOfEach(shelves, row)), [flat, chosen, all, shelves, row]);
  const order = React.useMemo(() => (chosen ? chosen.things : rows ? rows.flatMap((one) => one.shown) : all), [chosen, rows, all]);
  const sent = sentCell.use();
  const reach = React.useMemo(() => (sent ? order.findIndex(({ key }) => key === sent) + AT_A_GLANCE : 0), [sent, order]);
  if (away && !all.length) return { order, flat: false, body: <ListAway /> };
  if (!rows) return { order, flat: true, body: <Grown key={part} things={order} of={`${of}:${part}`} reach={reach} draw={draw} /> };
  return {
    order,
    flat: false,
    body: rows.map(({ shelf, shown }) => (
      <React.Fragment key={shelf.id}>
        <Section name={shelf.name} {...(shelf.things.length > shown.length ? { more: shelf.things.length, onMore: () => onPart(shelf.id) } : {})} />
        {draw(shown)}
      </React.Fragment>
    )),
  };
}
/** The parts of a kind as its page's buttons: all of it, one's own, then each part. */
export const partChips = (all: string, mine: string | null, shelves: readonly Shelf<unknown>[]): Chip[] => [{ id: '', label: all }, ...(mine === null ? [] : [{ id: 'mine', label: mine }]), ...shelves.map(({ id, name }) => ({ id, label: name }))];
