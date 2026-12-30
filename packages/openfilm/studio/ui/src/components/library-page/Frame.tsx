/**
 * A page of the Library as every kind has it: its name with what it is for under it; a line with its parts and what the
 * page itself can do; then the things, which are the page. The search at the line's end is the Library's
 * own (LibraryPage `Corner`), the same on every kind, so it never moves or blinks; what adds stands at the foot of the
 * column beside the things (ColumnFoot).
 *
 * The category and folder navigation live in the desktop sidebar. Beside a film the compact header is used (SmallHead).
 *
 * What is pressed, dragged or held under the pointer is told apart here, once, by the `data-thing` it is in: a tile is
 * only a picture with a key, and a wall of thousands has one listener.
 */
import * as React from 'react';
import { ChevronLeft, X } from 'lucide-react';
import { useT } from '@/i18n';
import { clearPicked, isPicked, pickedNow } from '@/lib/library-picked';
import { useLibraryPlace, type Place } from '@/lib/library-place';
import { takeWhole } from '@/lib/name-in-place';
import { clearResourceDrag } from '@/lib/resource-drag';
import { Tooltip } from '../Tooltip';
import { BodyContext } from './body';
import { useColumn } from './column-here';
import { Boxed } from './boxed';
import { roomMenuCell } from './Corner';
import { useDesk } from './desk';
import { dragThings } from './drag';
import { menuCell } from './menu';
import css from './page.module.css';
import { useArrivals } from './reveal';
import { roomCell } from './room';
import { ToolColumn } from './ToolColumn';
import { SmallHead } from './SmallHead';
import type { Thing } from './things';

export interface Chip { id: string; label: string; count?: number | undefined; /** what is said with the pointer on it */ note?: string | undefined; /** what it is, for what is let go of over it (use-drops) */ data?: Readonly<Record<string, string>> | undefined }
export interface Condition { id: string; label: string; onDrop: () => void }

export interface FrameProps {
  title: string;
  /** its name can be changed where it stands */
  onTitle?: ((name: string) => void) | undefined;
  say?: string | undefined;
  /** how many it holds, beside its name */
  count?: number | undefined;
  mark?: React.ReactNode;
  /** what more can be done with what the page is of, right after its name */
  more?: React.ReactNode;
  /** `listed`: the folders beside it say where one is, and are the way back; `words`: what it goes back to, said before its own name */
  back?: { label: string; onBack: () => void; listed?: boolean; words?: string } | undefined;
  conditions?: readonly Condition[] | undefined;
  chips?: readonly Chip[] | undefined;
  chip?: string | undefined;
  onChip?: ((id: string) => void) | undefined;
  /** its parts stand in the column beside it, where there is one: they are no buttons then, and the one shown is the page's name */
  listed?: boolean | undefined;
  /** one alone is shown too: it says which it is, where they are not parts of a whole */
  lone?: boolean | undefined;
  tools?: React.ReactNode;
  /** what stands over the things and not over what is beside them (FilterBand) */
  band?: React.ReactNode;
  /** what it shows, in order: what the arrows, ⇧ and ⌘A go by */
  order: readonly Thing[];
  /** what its body is of: another one begins at its top */
  at: string;
  children: React.ReactNode;
}

/** The moment of its file a row is of (a line said there), in seconds. */
const momentOf = (target: Element): number | undefined => { const from = target.closest<HTMLElement>('[data-from]')?.dataset.from; return from === undefined ? undefined : Number(from); };

/** The moment of its clip a tile shows (what was looked for, seen there), in seconds. */
const seenAtOf = (target: Element): number | undefined => { const at = target.closest<HTMLElement>('[data-seen-at]')?.dataset.seenAt; return at === undefined ? undefined : Number(at); };

/* how far down each page was, for as long as the window is open: a folder left and come back to is where it was */
const scrolled = new Map<string, number>();
const placed = (place: Place, at: string) => `${place}\0${at}`;

export function Frame({ title: whole, onTitle, say, count, mark, more, back, conditions, chips, chip = '', onChip, listed, lone, tools, band, order, at, children }: FrameProps) {
  const t = useT();
  const desk = useDesk();
  const place = useLibraryPlace();
  const body = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => { desk.order.current = order; }, [desk, order]);
  useArrivals(order, body);
  React.useLayoutEffect(() => {
    const el = body.current;
    if (!el) return undefined;
    el.scrollTop = scrolled.get(placed(place, at)) ?? 0;
    const keep = () => scrolled.set(placed(place, at), el.scrollTop);
    el.addEventListener('scroll', keep, { passive: true });
    return () => el.removeEventListener('scroll', keep);
  }, [at, place]);
  /* how much room the things have: how many stand side by side is worked out from it (room.ts) */
  React.useLayoutEffect(() => {
    const el = body.current;
    if (!el) return undefined;
    const tell = () => { const { paddingLeft, paddingRight } = getComputedStyle(el); roomCell.set(Math.round(el.clientWidth - Number.parseFloat(paddingLeft) - Number.parseFloat(paddingRight))); };
    tell();
    const watch = new ResizeObserver(tell);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  /* the part shown comes into sight when it was chosen elsewhere (a section's 全部) */
  const parts = React.useRef<HTMLElement>(null);
  React.useEffect(() => { parts.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [chip]);

  const thingOf = (target: EventTarget | null): Thing | undefined => {
    const holder = (target as Element | null)?.closest?.<HTMLElement>('[data-thing]');
    return holder ? desk.find(holder.dataset.thing!) : undefined;
  };
  const column = useColumn();
  const toolColumn = column.open && column.tool && chips && onChip
    ? <ToolColumn kind={column.tool} chips={chips} chip={chip} onChip={onChip} /> : null;
  const beside = column.open && (listed || toolColumn);
  const title = beside && (!toolColumn || (chip && !back)) ? chips?.find((one) => one.id === chip)?.label ?? whole : whole;
  const parted = chips && chips.length > (lone ? 0 : 1) && !beside;
  const line = Boolean(parted || tools);
  const name = onTitle ? <Named name={title} onName={onTitle} /> : title;
  return (
    <>
      {toolColumn}
      {place === 'film' ? <SmallHead title={name} back={back} more={more} conditions={conditions} chips={parted ? chips : undefined} chip={chip} onChip={onChip} tools={tools} /> : <header className={css.head}>
        <div className={css.title}>
          {back ? <Tooltip label={back.label} side="bottom"><button type="button" className={css.back} data-library-back="" data-listed={back.listed || undefined} data-words={back.words ? '' : undefined} aria-label={back.label} onClick={back.onBack}><ChevronLeft size={16} strokeWidth={1.8} />{back.words ? <span>{back.words}</span> : null}</button></Tooltip> : null}
          {back?.words ? <i className={css.slash} aria-hidden="true">/</i> : null}
          {mark}
          <div className={css.titleText}>
            <div>
              <h1>{name}</h1>
              {count === undefined ? null : <small className={css.howMany} data-library-count="">{count.toLocaleString()}</small>}
              {more}
              {conditions?.length ? <span className={css.conds}>{conditions.map((one) => (
                <button key={one.id} type="button" className={css.cond} title={t('libraryPage.dropCondition')} onClick={one.onDrop}>{one.label}<X size={12} strokeWidth={2} /></button>
              ))}</span> : null}
            </div>
            {say && !column.tool ? <p className={css.say} title={say}>{say}</p> : null}
          </div>
        </div>
        {line ? (
          <div className={css.line}>
            <nav ref={parts} className={css.chips} aria-label={t('libraryPage.parts')}>
              {parted ? chips.map((one) => (
                <button key={one.id} type="button" aria-current={one.id === chip ? 'true' : undefined} data-chip={one.id} onClick={() => onChip?.(one.id)}>
                  {one.label}{one.count !== undefined ? <small>{one.count.toLocaleString()}</small> : null}
                </button>
              )) : null}
            </nav>
            {tools ? <div className={css.tools}>{tools}</div> : null}
          </div>
        ) : null}
      </header>}
      {band}
      <BodyContext.Provider value={body}>
        <div ref={body} className={css.body} tabIndex={-1} data-library-body=""
          onClick={(event) => {
            const target = event.target as Element;
            const thing = thingOf(target);
            /* a tile's own buttons only: what a drawn sample is of is said with the same word */
            const act = target.closest<HTMLElement>('button[data-act]')?.dataset.act;
            if (thing && act) {
              if (act === 'star') desk.star([thing]);
              else if (act === 'enlarge') desk.enlarge(thing, seenAtOf(target));
              else if (act === 'put') desk.beside?.plus(thing)?.run();
              return;
            }
            /* beside a film the second press of two is no press of its own: the thing is being opened */
            if (thing && place === 'film' && event.detail > 1) return;
            if (thing) { const from = momentOf(target); desk.press(thing, { more: event.metaKey || event.ctrlKey, to: event.shiftKey, ...(from === undefined ? {} : { from }) }); return; }
            /* pressed beside the things: nothing is picked any longer */
            if (!target.closest('button, a, input, textarea, label, [role="button"], [data-keep-picked]')) clearPicked();
          }}
          onDoubleClick={(event) => {
            const thing = thingOf(event.target);
            if (thing && !(event.target as Element).closest('button')) desk.enlarge(thing, momentOf(event.target as Element) ?? seenAtOf(event.target as Element));
          }}
          onContextMenu={(event) => {
            const thing = thingOf(event.target);
            if (!thing) {
              /* where there are none: what can be done here */
              if ((event.target as Element).closest('input, textarea, a, button, [data-keep-picked]')) return;
              event.preventDefault();
              roomMenuCell.set({ x: event.clientX, y: event.clientY });
              return;
            }
            event.preventDefault();
            /* what is picked, when it is one of them; else it alone */
            const picked = pickedNow<Thing>().list;
            menuCell.set({ x: event.clientX, y: event.clientY, things: isPicked(thing.key) && picked.length > 1 ? picked : [thing], of: (event.target as Element).closest('[data-thing]') });
          }}
          onDragStart={(event) => {
            const thing = thingOf(event.target);
            if (!thing) return;
            const picked = pickedNow<Thing>().list;
            dragThings(event, isPicked(thing.key) && picked.length > 1 ? picked : [thing], desk);
          }}
          onDragEnd={() => clearResourceDrag()}>
          {children}
          {desk.tools ? <Boxed /> : null}
        </div>
      </BodyContext.Provider>
    </>
  );
}

/** A name changed where it stands: pressed, it is written in; Enter or going on keeps it, Esc leaves it as it was. */
export function Named({ name, onName }: { name: string; onName: (name: string) => void }) {
  const t = useT();
  const [text, setText] = React.useState(name);
  const leave = React.useRef(false);
  React.useEffect(() => setText(name), [name]);
  return <input className={`of-rename ${css.named}`} value={text} maxLength={60} spellCheck={false} aria-label={t('libraryPage.rename')} data-name-field="" data-library-name="" onMouseDown={takeWhole} onChange={(event) => setText(event.target.value)}
    onKeyDown={(event) => {
      if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
      event.preventDefault();
      event.stopPropagation();
      leave.current = event.key === 'Escape';
      event.currentTarget.blur();
    }}
    onBlur={() => { const next = text.trim(); if (leave.current || !next || next === name) setText(name); else onName(next); leave.current = false; }} />;
}

/** A part's name, a note beside it, and at its right all of it. */
export function Section({ name, note, more, onMore, onLess, all, onAll, tools }: {
  name: React.ReactNode; note?: string | undefined;
  /** how many there are of it, when only some are shown */
  more?: number | undefined; onMore?: (() => void) | undefined;
  /** all of it is shown in its place: back to some */
  onLess?: (() => void) | undefined;
  /** the words of what picks all of it at once */
  all?: string | undefined; onAll?: (() => void) | undefined;
  /** what can be done to all of the part */
  tools?: React.ReactNode;
}) {
  const t = useT();
  return (
    <div className={css.section}>
      <h2>{name}</h2>
      {note ? <span>{note}</span> : null}
      {onMore ? <button type="button" onClick={onMore}>{t('libraryPage.all')}{more !== undefined ? <small>{more.toLocaleString()}</small> : null}</button> : null}
      {onLess ? <button type="button" onClick={onLess}>{t('libraryPage.foldBack')}</button> : null}
      {all ? <button type="button" className={css.all} onClick={onAll}>{all}</button> : null}
      {tools ? <div className={css.sectionTools}>{tools}</div> : null}
    </div>
  );
}

/** Nothing there: said in the middle of the page, with what to do about it. */
export function Blank({ title, children, actions }: { title: string; children?: React.ReactNode; actions?: React.ReactNode }) {
  return <div className={css.blank} data-library-blank=""><b>{title}</b>{children ? <p>{children}</p> : null}{actions ? <div>{actions}</div> : null}</div>;
}
