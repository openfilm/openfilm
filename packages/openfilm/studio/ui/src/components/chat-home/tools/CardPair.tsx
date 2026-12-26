/**
 * What is picked from beside the place to write, on two cards: a small one with its tabs and a line for each thing, and
 * close to its right a second that shows the one the pointer or the arrows are on, before it is used. The tools (ToolMenu)
 * and the assets (AssetMenu) are both of this; the assets are pictures side by side (`wall`), seen as they are, and need no
 * second card. It hangs over the page, under every dialog, so what is asked for from it
 * (a key, a name, a sign-in) comes up over it and it is there again after.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { Check, ListFilter, Search, X } from 'lucide-react';
import { useT } from '@/i18n';
import { besideTop, headingFor } from '@/lib/home-tools';
import type { HostAskKey } from '@/lib/host';
import { ContextMenu } from '../../ContextMenu';
import css from './CardPair.module.css';
import bits from './bits.module.css';

export interface CardRow {
  key: string;
  name: string;
  icon: React.ReactNode;
  /** at its end: a word on it; and what can be pressed there while the pointer is on it */
  word?: React.ReactNode;
  acts?: React.ReactNode;
  /** what Enter and a press do; none: nothing just now */
  use: (() => void) | undefined;
  onMenu?: (event: React.MouseEvent) => void;
  /** on a wall: whether it is among several taken at once, and the ring at its corner that takes it in and out */
  mark?: { on: boolean; label: string; press: () => void };
  /** on a wall: how high its picture is */
  shape?: 'tall' | 'square' | undefined;
}
export interface CardGroup { title?: string; aside?: React.ReactNode; rows: readonly CardRow[]; /** in place of rows */ none?: string }
export interface CardTab { id: string; name: string; /** it has a filter of its own (`sift`) */ sifts?: boolean }
export interface CardSift { value: string; options: readonly { id: string; name: string }[]; onChange: (id: string) => void }
export interface CardKeys { key: (key: HostAskKey) => boolean }

/* what may be open over it, and has the keys */
const OVER = '[aria-modal="true"], [role="menu"], [data-pick-list]';
const GAP = 4, WIDTH = 328, EDGE = 12, SIFT = 32;

interface Props {
  label: string;
  /** the button it hangs from; the card it stands under is the composer's */
  from: React.RefObject<HTMLElement | null>;
  /** it stands over that button, at the foot of a page, and not under it */
  over?: boolean | undefined;
  tabs: readonly CardTab[]; tab: string; onTab: (id: string) => void;
  /** what is looked for, and it written here; `own`: the card was opened by its button, so this is where one types */
  asked: string;
  onAsked: (words: string) => void;
  own: boolean;
  /** what the search is called, and what stands in it empty */
  find: string;
  sift?: CardSift | undefined;
  groups: readonly CardGroup[];
  waiting?: boolean;
  none: { title: string; text: string };
  left?: React.ReactNode;
  right: React.ReactNode;
  /** pictures side by side in place of lines */
  wall?: boolean;
  /** what a tab is parted into, down the left of a wall */
  parts?: { list: readonly CardTab[]; at: string; onPart: (id: string) => void } | undefined;
  /** scrolled near the end of what is listed */
  onEnd?: () => void;
  /** what is shown of the one that is pointed at */
  side?: (key: string) => React.ReactNode;
  /** the second card stays although the pointer has left: something of it is being heard, or asked about */
  stays?: boolean;
  onShown?: (key: string | null) => void;
  onClose: (why: 'escape' | 'away') => void;
  keys: React.Ref<CardKeys>;
  data: Readonly<Record<`data-${string}`, string>>;
}

export function CardPair({ label, from, over: upward = false, tabs, tab, onTab, asked, onAsked, own, find, sift, groups, waiting, none, left, right, wall, parts, onEnd, side, stays = false, onShown, onClose, keys, data }: Props) {
  const t = useT(), id = React.useId();
  const rows = React.useMemo(() => groups.flatMap(({ rows: some }) => some), [groups]);
  const [at, setAt] = React.useState<string | null>(null);
  const [shows, setShows] = React.useState(false);
  const [sifting, setSifting] = React.useState<{ x: number; y: number } | null>(null);
  /* the search is a button until it is wanted. Its field has the caret all the same, so what is typed, in whatever way of
     writing, is looked for at once and brings it out */
  const [finding, setFinding] = React.useState(false);
  const found = rows.findIndex(({ key }) => key === at),
    /* on a wall nothing is lit until something is pointed at, or looked for */
    here = rows[found < 0 && wall && own && !asked ? -1 : Math.max(found, 0)], shown = side && shows && here ? here.key : null;
  const root = React.useRef<HTMLDivElement>(null), list = React.useRef<HTMLDivElement>(null), second = React.useRef<HTMLDivElement>(null), card = React.useRef<HTMLDivElement>(null), input = React.useRef<HTMLInputElement>(null);

  const tabLine = React.useRef<HTMLDivElement>(null), sifts = tabs.some((one) => one.sifts);

  /* ── where it stands: right under its button, its left edge the button's; higher up, and lower itself, in a low window.
     Over it, its right edge the button's ── */
  const [flip, setFlip] = React.useState(false);
  const stand = React.useCallback(() => {
    const button = from.current, box = root.current;
    if (!button || !box) return;
    const b = button.getBoundingClientRect(), under = b.bottom + 6;
    const high = Math.max(260, Math.min(480, upward ? b.top - 6 - EDGE : innerHeight - under - EDGE));
    /* as wide as its tabs' names ask in the language one reads, the filter some tab has counted in: the same on every tab.
       What they ask is their own length, never the line's: the line is as wide as the card, and would ask for more each time */
    const line = tabLine.current, first = line?.firstElementChild?.getBoundingClientRect(), last = line?.lastElementChild?.getBoundingClientRect();
    const need = line && first && last ? last.right - first.left - line.clientWidth + (sifts && !line.parentElement?.querySelector('[data-card-sift]') ? SIFT : 0) : 0;
    if (need > .5) box.style.setProperty('--wide', `${Math.min(Math.ceil(box.offsetWidth + need), innerWidth - EDGE * 2)}px`);
    const wide = box.offsetWidth, x = Math.max(EDGE, Math.min(upward ? b.right - wide : b.left, innerWidth - wide - EDGE));
    box.style.setProperty('--high', `${high}px`);
    box.style.left = `${x}px`;
    /* as low as what is listed lets it be: its foot stays by the button */
    if (upward) box.style.bottom = `${Math.max(EDGE, Math.min(innerHeight - b.top + 6, innerHeight - high - EDGE))}px`;
    else box.style.top = `${Math.max(EDGE, Math.min(under, innerHeight - high - EDGE))}px`;
    setFlip(x + wide + GAP + WIDTH > innerWidth - EDGE && x > WIDTH + GAP + EDGE);
  }, [from, sifts, upward]);
  React.useLayoutEffect(() => {
    stand();
    const composer = from.current?.closest('[data-home-composer]'), sees = new ResizeObserver(stand);
    if (composer) sees.observe(composer);
    window.addEventListener('resize', stand);
    /* its own lists scroll without moving it */
    const scrolled = (event: Event) => { if (!(event.target instanceof Node && root.current?.contains(event.target))) stand(); };
    window.addEventListener('scroll', scrolled, true);
    return () => { sees.disconnect(); window.removeEventListener('resize', stand); window.removeEventListener('scroll', scrolled, true); };
  }, [stand, from]);
  /* the second no lower than it must be to stand beside its line, and in the window */
  const beside = React.useCallback(() => {
    const box = card.current, next = second.current, row = list.current?.querySelector('[data-here]');
    if (!box || !next) return;
    const top = box.getBoundingClientRect().top, low = row ? row.getBoundingClientRect().bottom - top : 0;
    const y = besideTop(low, box.offsetHeight, next.offsetHeight);
    next.style.top = `${Math.max(EDGE - top, Math.min(y, innerHeight - EDGE - top - next.offsetHeight))}px`;
  }, []);
  React.useLayoutEffect(beside);
  React.useEffect(() => {
    const next = second.current;
    if (!next) return undefined;
    const sees = new ResizeObserver(beside);
    sees.observe(next);
    return () => sees.disconnect();
  }, [shown === null, beside]); // eslint-disable-line react-hooks/exhaustive-deps

  React.useEffect(() => { onShown?.(shown); }, [shown]); // eslint-disable-line react-hooks/exhaustive-deps
  /* another list: its first line */
  React.useEffect(() => { setAt(null); list.current?.scrollTo({ top: 0 }); }, [tab, asked, sift?.value, parts?.at]);
  React.useEffect(() => { if (own) input.current?.focus({ preventScroll: true }); }, [own]);

  /* ── the pointer: it rests a moment before the second card comes, then the card goes with it; on its way there, the
     lines it crosses are left alone ── */
  const seen = React.useRef<{ at: number; x: number; y: number }[]>([]), wait = React.useRef(0), away = React.useRef(0), over = React.useRef<string | null>(null);
  const latest = React.useRef({ stays, shows, flip });
  latest.current = { stays, shows, flip };
  React.useEffect(() => {
    const move = (event: PointerEvent) => {
      const path = seen.current, now = performance.now();
      path.push({ at: now, x: event.clientX, y: event.clientY });
      while (path.length > 2 && now - path[0]!.at > 90) path.shift();
      const inside = event.target instanceof Element && (root.current?.contains(event.target) || event.target.closest('.of-menu, [aria-modal="true"]'));
      if (inside || !latest.current.shows) { window.clearTimeout(away.current); away.current = 0; } else away.current ||= window.setTimeout(() => { away.current = 0; if (!latest.current.stays) setShows(false); }, 280);
    };
    window.addEventListener('pointermove', move, true);
    return () => { window.removeEventListener('pointermove', move, true); window.clearTimeout(wait.current); window.clearTimeout(away.current); };
  }, []);
  const enter = (key: string) => {
    if (over.current === key) return;
    over.current = key;
    window.clearTimeout(wait.current);
    const path = seen.current, box = second.current?.getBoundingClientRect(), first = path[0], last = path.at(-1);
    const heading = box && first && last && headingFor(first, last, { edge: flip ? box.right : box.left, top: box.top, bottom: box.bottom, left: flip });
    const go = () => { if (over.current === key) { setAt(key); setShows(true); } };
    if (!shows) setAt(key);
    const ms = !shows ? 80 : heading ? 170 : 0;
    if (ms) wait.current = window.setTimeout(go, ms); else go();
  };

  /* ── the keys, from the place to write or from its own ── */
  const bring = () => requestAnimationFrame(() => list.current?.querySelector('[data-here]')?.scrollIntoView({ block: 'nearest' }));
  /* on a wall, the one that stands there; below the last of a column is the top of the next, so that up and down reach all */
  const go = (way: 'up' | 'down' | 'left' | 'right') => {
    const cells = [...(list.current?.querySelectorAll<HTMLElement>('[data-pick-tool]') ?? [])].map((el) => ({ key: el.dataset.pickTool!, box: el.getBoundingClientRect() }));
    const n = here ? cells.findIndex(({ key }) => key === here.key) : -1, now = cells[n];
    let next = cells[0];
    if (now && (way === 'left' || way === 'right')) next = cells[(n + (way === 'right' ? 1 : -1) + cells.length) % cells.length];
    else if (now) {
      const down = way === 'down', x = now.box.left;
      const past = cells.filter(({ box }) => (down ? box.top >= now.box.bottom - 1 : box.bottom <= now.box.top + 1));
      const line = past.length ? (down ? Math.min(...past.map(({ box }) => box.top)) : Math.max(...past.map(({ box }) => box.top))) : 0;
      const near = (some: typeof cells, to: number) => [...some].sort((a, b) => Math.abs(a.box.left - to) - Math.abs(b.box.left - to))[0];
      next = past.length ? near(past.filter(({ box }) => Math.abs(box.top - line) < 2), x)
        : down ? cells.find(({ box }) => box.left > x + 1 && Math.abs(box.top - cells[0]!.box.top) < 2) ?? cells[0] : cells[(n - 1 + cells.length) % cells.length];
    }
    if (!next) return;
    setAt(next.key);
    bring();
  };
  const step = (by: number) => {
    if (!rows.length) return;
    window.clearTimeout(wait.current);
    if (wall) { go(by > 0 ? 'down' : 'up'); return; }
    const next = rows[shows || at ? (Math.max(found, 0) + by + rows.length) % rows.length : 0]!;
    setAt(next.key);
    setShows(true);
    bring();
  };
  const turn = (by: number) => { onTab(tabs[(tabs.findIndex((one) => one.id === tab) + by + tabs.length) % tabs.length]!.id); };
  /* put away with what was looked for; what is typed after a slash stays in the words */
  const shutFind = () => { setFinding(false); if (own && asked) onAsked(''); };
  const key = (pressed: HostAskKey): boolean => {
    if (document.querySelector(OVER)) return false;
    if (pressed === 'up' || pressed === 'down') step(pressed === 'down' ? 1 : -1);
    else if (pressed === 'next' || pressed === 'previous') turn(pressed === 'next' ? 1 : -1);
    else if (pressed === 'close') { if (finding) shutFind(); else onClose('escape'); }
    /* with nothing found, what is written is what is meant */
    else if (!here) return false;
    else here.use?.();
    return true;
  };
  React.useImperativeHandle(keys, () => ({ key }));
  const KEYS: Readonly<Record<string, HostAskKey>> = { ArrowDown: 'down', ArrowUp: 'up', Enter: 'use', Escape: 'close' };
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
    /* sideways among the pictures, unless the caret has words to go through */
    if (wall && (event.key === 'ArrowLeft' || event.key === 'ArrowRight') && event.target === input.current && (!asked || found >= 0)) { event.preventDefault(); go(event.key === 'ArrowLeft' ? 'left' : 'right'); return; }
    const pressed = event.key === 'Tab' && event.target === input.current ? (event.shiftKey ? 'previous' : 'next') : KEYS[event.key];
    /* a button of it that has the focus is pressed by Enter itself */
    if (!pressed || (pressed === 'use' && event.target !== input.current)) return;
    if (key(pressed)) { event.preventDefault(); event.stopPropagation(); }
  };
  const close = React.useRef(onClose);
  close.current = onClose;
  React.useEffect(() => {
    const press = (event: PointerEvent) => {
      const { target } = event;
      if (target instanceof Element && !root.current?.contains(target) && !from.current?.contains(target) && !target.closest('.of-menu, [aria-modal="true"], [data-home-toast]')) close.current('away');
    };
    /* the focus on neither the place to write nor the card: Escape still closes it */
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing && !document.querySelector(OVER)) { event.preventDefault(); close.current('escape'); } };
    window.addEventListener('pointerdown', press, true);
    window.addEventListener('keydown', escape);
    return () => { window.removeEventListener('pointerdown', press, true); window.removeEventListener('keydown', escape); };
  }, [from]);

  return createPortal(
    <div ref={root} className={css.pair} data-flip={flip || undefined} data-wall={wall || undefined} {...data} onKeyDown={onKeyDown}
      /* the caret stays where one writes */
      onMouseDown={(event) => { event.stopPropagation(); if (!(event.target as Element).closest('input, textarea')) event.preventDefault(); }} onClick={(event) => event.stopPropagation()}>
      <div ref={card} className={`of-menu ${css.card}`} role="dialog" aria-label={label}>
        <header>
          <div className={css.top}>
            <div ref={tabLine} role="tablist" className={css.tabs} aria-label={label}>{tabs.map((one) => <button key={one.id} type="button" role="tab" aria-selected={one.id === tab} data-tool-kind={one.id} onClick={() => onTab(one.id)}>{one.name}</button>)}</div>
            {sift && !asked ? (
              <button type="button" className={bits.icon} data-card-sift="" data-on={sift.value ? '' : undefined} data-sifted={sift.value || undefined} aria-label={t('homeTools.sift')} title={sift.value ? sift.options.find((one) => one.id === sift.value)?.name : t('homeTools.sift')}
                onClick={({ currentTarget }) => { const box = currentTarget.getBoundingClientRect(); setSifting({ x: box.left, y: box.bottom + 4 }); }}><ListFilter strokeWidth={1.7} aria-hidden /></button>
            ) : null}
            <button type="button" className={bits.icon} data-card-find="" data-on={finding ? '' : undefined} aria-pressed={finding} aria-label={find} title={find}
              onClick={() => { if (finding) shutFind(); else setFinding(true); input.current?.focus({ preventScroll: true }); }}><Search strokeWidth={1.8} aria-hidden /></button>
          </div>
          <label className={css.find} data-shut={finding ? undefined : ''}><Search strokeWidth={1.8} aria-hidden /><input ref={input} value={asked} placeholder={find} aria-label={find} spellCheck={false} onCompositionStart={() => setFinding(true)} onChange={({ target }) => { setFinding(true); onAsked(target.value); }} role="combobox" aria-expanded aria-controls={id} aria-activedescendant={here ? `${id}-${here.key}` : undefined} />
            {asked ? <button type="button" aria-label={t('homePage.clear')} onClick={() => { onAsked(''); input.current?.focus(); }}><X strokeWidth={2.4} aria-hidden /></button> : null}</label>
        </header>
        {parts && !asked ? (
          <nav className={css.parts} aria-label={tabs.find((one) => one.id === tab)?.name}>
            {parts.list.map((one) => <button key={one.id} type="button" data-card-part={one.id} aria-pressed={one.id === parts.at} onClick={() => parts.onPart(one.id)}>{one.name}</button>)}
          </nav>
        ) : null}
        <div ref={list} id={id} className={css.list} role="listbox" aria-label={label} aria-busy={waiting || undefined} onPointerLeave={() => { over.current = null; window.clearTimeout(wait.current); if (wall) setAt(null); }}
          onScroll={onEnd ? ({ currentTarget: el }) => { if (el.scrollHeight - el.scrollTop - el.clientHeight < 600) onEnd(); } : undefined}>
          {groups.map(({ title, aside, rows: some, none: empty }, n) => (
            <section key={title ?? n} role="group" aria-label={title}>
              {title ? <h4><span>{title}</span>{aside}</h4> : null}
              {some.map((row) => wall ? (
                <div key={row.key} id={`${id}-${row.key}`} role="option" className={css.cell} data-pick-tool={row.key} data-here={row === here ? '' : undefined} data-marked={row.mark?.on || undefined} aria-selected={row.mark?.on ?? row === here} title={row.name}
                  onPointerEnter={() => setAt(row.key)} onContextMenu={row.onMenu} onClick={() => row.use?.()}>
                  <div className={css.picture} data-shape={row.shape}>
                    {row.icon}
                    {row.word ? <span className={css.over}>{row.word}</span> : null}
                    {row.acts}
                    {row.mark ? <button type="button" className={css.mark} data-card-mark="" aria-pressed={row.mark.on} aria-label={row.mark.label} title={row.mark.label} onClick={(event) => { event.stopPropagation(); row.mark!.press(); }}><Check strokeWidth={2.6} aria-hidden /></button> : null}
                  </div>
                  <b>{row.name}</b>
                </div>
              ) : (
                <div key={row.key} id={`${id}-${row.key}`} role="option" className={css.row} data-pick-tool={row.key} data-here={row === here ? '' : undefined} aria-selected={row === here}
                  onPointerEnter={() => enter(row.key)} onPointerMove={() => enter(row.key)} onContextMenu={row.onMenu} onClick={() => { setAt(row.key); setShows(true); row.use?.(); }}>
                  {row.icon}<b>{row.name}</b>
                  {row.word ? <span className={css.word} data-alone={row.acts ? undefined : ''}>{row.word}</span> : null}
                  {row.acts ? <span className={css.acts}>{row.acts}</span> : null}
                </div>
              ))}
              {!some.length && empty ? <p>{empty}</p> : null}
            </section>
          ))}
          {wall && waiting ? <section aria-hidden="true">{Array.from({ length: 10 }, (_, n) => <div key={n} className={css.cell} data-coming=""><div className={css.picture} /><b /></div>)}</section> : null}
          {!groups.length && !waiting ? <div className={css.none}><b>{none.title}</b>{none.text}</div> : null}
        </div>
        <footer>{left ?? <span />}{right}</footer>
      </div>
      {side && shown ? <div ref={second} className={`of-menu ${css.side}`} data-tool-side={shown}>{side(shown)}</div> : null}
      {sifting && sift ? <ContextMenu dense x={sifting.x} y={sifting.y} onClose={() => setSifting(null)} items={sift.options.map((one) => ({ id: one.id || 'all', label: one.name, checked: one.id === sift.value, onSelect: () => sift.onChange(one.id) }))} /> : null}
    </div>,
    document.body,
  );
}
