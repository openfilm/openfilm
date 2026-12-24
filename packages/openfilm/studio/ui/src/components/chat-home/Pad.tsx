/**
 * The icons of Chat's home (lib/home-page `things`), as a phone's stand on its screen: pressed, one goes into what is
 * being written, and has a tick while it is there; pressed again it is out of it. Dragged, it stands where it is let go,
 * the others making room (holding.ts); a right press, or the dots at its corner, have what else can be done with it. The
 * arrows go from one to the next, and with Alt they move it. A full row is as wide as the place to write, and the last
 * fills from its left, so that one more moves none of the others; a single row stands in the middle.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight, Brush, Check, Compass, Ellipsis, Minus, Plus } from 'lucide-react';
import { useT } from '@/i18n';
import { placed, type HomeLook, type Layout, type ThingId } from '@/lib/home-page';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';
import { Tooltip } from '../Tooltip';
import type { Holding } from './holding';
import { ThingIcon, type Thing } from './things';
import styles from './Home.module.css';

const EASE = 'cubic-bezier(.2, 0, 0, 1)';
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/* how many stand side by side at most, and the room each needs beside its icon */
const MOST: Readonly<Record<Layout, number>> = { icons: 7, close: 10, cards: 3 };
const ROOM: Readonly<Record<Layout, number>> = { icons: 28, close: 24, cards: 190 };

export function Pad({ ids, using, of, look: { layout, icon, names }, column, waiting, holding: { held, hold, landed, dragged }, onUse, viewOf, onRemove, onMove, onAdd, onEdit, onUp }: {
  ids: readonly ThingId[];
  /** those in what is being written */
  using: ReadonlySet<ThingId>;
  of: (id: ThingId) => Thing | undefined; look: HomeLook;
  /** the place to write: a full row is as wide */
  column: React.RefObject<HTMLElement | null>;
  /** what the Community has is still being read: one not known keeps its place */
  waiting: boolean;
  holding: Holding;
  onUse: (thing: Thing) => void;
  /** what shows what it is, where something does */
  viewOf: (thing: Thing) => (() => void) | undefined;
  onRemove: (thing: Thing) => void; onMove: (order: readonly ThingId[]) => void; onAdd: () => void; onEdit: () => void;
  /** up from the first row */
  onUp: () => void;
}) {
  const t = useT();
  const pad = React.useRef<HTMLDivElement>(null);
  const [menu, setMenu] = React.useState<{ x: number; y: number; thing: Thing | null } | null>(null);
  const known = (id: ThingId) => waiting || Boolean(of(id));
  const order = (held?.order ?? ids).filter(known);
  const tiles = () => [...(pad.current?.querySelectorAll<HTMLElement>('[data-thing]') ?? [])];
  const side = layout === 'cards' ? 44 : layout === 'close' ? Math.round(icon * 0.8) : icon;

  /* ── how many there are to a row ── */
  const [room, setRoom] = React.useState(0);
  React.useLayoutEffect(() => {
    const words = column.current;
    if (!words) return undefined;
    const measure = () => setRoom(words.clientWidth);
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(words);
    return () => seen.disconnect();
  }, [column]);
  const most = Math.max(1, Math.min(MOST[layout], Math.floor((room + ROOM[layout]) / (side + ROOM[layout])) || MOST[layout]));
  const count = order.length + 1, across = layout === 'cards' ? most : Math.min(count, most);

  /* ── in another order, each goes to its new place; the one let go comes from where it was let go ── */
  const places = React.useRef(new Map<string, { x: number; y: number }>());
  React.useLayoutEffect(() => {
    const before = places.current, now = new Map(tiles().map((tile) => [tile.dataset.thing!, { x: tile.offsetLeft, y: tile.offsetTop }]));
    places.current = now;
    const last = held ? null : landed.current;
    if (!held) landed.current = null;
    if (still()) return;
    for (const tile of tiles()) {
      const id = tile.dataset.thing!, to = now.get(id)!;
      if (last?.id === id) {
        const face = tile.querySelector('[data-face]')!.getBoundingClientRect();
        tile.animate([{ transform: `translate(${last.x - face.left}px, ${last.y - face.top}px)`, zIndex: 6 }, { transform: 'none', zIndex: 6 }], { duration: 240, easing: EASE });
        continue;
      }
      const from = before.get(id);
      if (from && (from.x !== to.x || from.y !== to.y)) tile.animate([{ transform: `translate(${from.x - to.x}px, ${from.y - to.y}px)` }, { transform: 'none' }], { duration: 260, easing: EASE });
    }
  }, [order.join(' '), held === null]); // eslint-disable-line react-hooks/exhaustive-deps
  /* the pad laid out anew (another size, a window made wider) is not a move */
  React.useEffect(() => {
    const el = pad.current;
    if (!el) return undefined;
    const seen = new ResizeObserver(() => { places.current = new Map(tiles().map((tile) => [tile.dataset.thing!, { x: tile.offsetLeft, y: tile.offsetTop }])); });
    seen.observe(el);
    return () => seen.disconnect();
  }, []);

  /* by the keys: an arrow goes to the next one that way, and Alt with it moves the one with the focus */
  const onKey = (event: React.KeyboardEvent, id: ThingId | null) => {
    const by = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: across, ArrowUp: -across }[event.key];
    if (!by || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    if (event.altKey) {
      const at = id ? order.indexOf(id) + by : -1;
      if (id && at >= 0 && at < order.length) onMove(placed(order, id, at));
      return;
    }
    const all = [...(pad.current?.querySelectorAll<HTMLElement>('[data-open]') ?? [])], next = all.indexOf(event.currentTarget as HTMLElement) + by;
    if (next < 0 && event.key === 'ArrowUp') onUp();
    /* from over the gap of a last row that is not full, down is its last */
    else (all[next] ?? (event.key === 'ArrowDown' && next - across < Math.floor((all.length - 1) / across) * across ? all.at(-1) : undefined))?.focus();
  };

  const items = (thing: Thing | null): ContextMenuEntry[] => {
    const page = thing ? viewOf(thing) : undefined;
    return [
      ...(thing && page ? [{ id: 'page', label: t('homePage.about'), icon: <Compass size={15} />, onSelect: page }] : []),
      ...(thing ? [{ id: 'off', label: t('homePage.takeOff'), icon: <Minus size={15} />, onSelect: () => onRemove(thing) }, { id: 'line', separator: true as const }] : []),
      { id: 'add', label: t('homePage.add'), icon: <Plus size={15} />, onSelect: onAdd },
      { id: 'edit', label: t('homePage.edit'), icon: <Brush size={15} />, onSelect: onEdit },
    ];
  };
  const openMenu = (event: React.MouseEvent, thing: Thing | null) => { event.preventDefault(); event.stopPropagation(); setMenu({ x: event.clientX, y: event.clientY, thing }); };
  /* one that leaves the page says so: an address opens in the browser */
  const leaves = (thing: Thing) => thing.kind === 'link';

  return (
    <div ref={pad} className={styles.pad} data-layout={layout} data-names={names || undefined} data-dragging={held ? '' : undefined} data-side={side}
      style={{ '--size': `${side}px`, '--most': most, '--across': across } as React.CSSProperties} data-home-pad="">
      {order.map((id, i) => {
        const thing = of(id), on = using.has(id);
        return (
          <div key={id} className={styles.tile} data-thing={id} data-on={on || undefined} data-held={held?.thing.id === id ? '' : undefined} style={{ '--i': i } as React.CSSProperties}
            {...(thing ? { onPointerDown: (event: React.PointerEvent<HTMLElement>) => hold(event, thing), onContextMenu: (event: React.MouseEvent) => openMenu(event, thing) } : {})}>
            <Tooltip label={!thing || layout === 'cards' || names || held ? undefined : thing.name} side="bottom">
              <button type="button" className={styles.open} aria-label={thing?.name ?? ''} aria-pressed={on || undefined} disabled={!thing} draggable={false} data-open="" onKeyDown={(event) => onKey(event, id)}
                onClick={() => { if (thing && !dragged.current) onUse(thing); }}>
                <span className={styles.face} data-face="">{thing ? <ThingIcon thing={thing} size={side} /> : <span className={styles.waiting} style={{ width: side, height: side }} />}</span>
                {on ? <i className={styles.tick} aria-hidden><Check size={12} strokeWidth={3.4} /></i> : null}
                <b>{thing?.name}{thing && leaves(thing) ? <ArrowUpRight size={12} strokeWidth={2} aria-hidden /> : null}</b>
                {layout === 'cards' ? <small>{thing?.gist}</small> : null}
              </button>
            </Tooltip>
            {thing && !held ? <button type="button" className={styles.dots} tabIndex={-1} aria-label={t('homePage.more').replace('{name}', thing.name)} aria-haspopup="menu" onClick={(event) => { event.stopPropagation(); const box = event.currentTarget.getBoundingClientRect(); setMenu({ x: box.left, y: box.bottom + 5, thing }); }} data-more=""><Ellipsis size={14} strokeWidth={2.4} aria-hidden /></button> : null}
          </div>
        );
      })}
      <div className={styles.tile} data-plus="" style={{ '--i': order.length } as React.CSSProperties}>
        <button type="button" className={styles.open} aria-label={t('homePage.add')} data-open="" onKeyDown={(event) => onKey(event, null)} onClick={onAdd} data-home-add="">
          <span className={styles.face} data-face=""><span className={styles.plus} style={{ width: side, height: side }}><Plus size={Math.round(side * 0.36)} strokeWidth={1.7} aria-hidden /></span></span>
          <b>{t('homePage.add')}</b>
          {layout === 'cards' ? <small>{t('homePage.addNote')}</small> : null}
        </button>
      </div>
      {menu ? <ContextMenu x={menu.x} y={menu.y} items={items(menu.thing)} onClose={() => setMenu(null)} /> : null}
      {held ? createPortal(<div className={styles.ghost} style={{ transform: `translate(${held.x}px, ${held.y}px)` }} aria-hidden data-home-held={held.over ?? ''}><ThingIcon thing={held.thing} size={side} /></div>, document.body) : null}
    </div>
  );
}
