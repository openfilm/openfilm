/**
 * What narrows one's files. A button over them opens what they differ in, one press each, and the files follow as one
 * presses; what all of them are the same in is not asked (lib/library-facets), so a folder of ten clips asks little.
 *
 * What narrows them now stays over them in a line, each to be taken off, with how many that leaves; there it is kept as
 * a folder that fills itself too.
 */
import * as React from 'react';
import { ChevronRight, Filter, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { facetsOf, monthsOf, tellingThings, type FacetId } from '@/lib/library-facets';
import { shownAs } from '@/lib/library-colours';
import { groupOf, narrowed, type Asked, type Condition, type TakenIn } from '@/lib/library-search';
import type { OwnFile } from '@/lib/library-wall';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';
import { Popover } from '../Popover';
import { Tooltip } from '../Tooltip';
import css from './band.module.css';
import { useTarget } from './desk';
import type { FileKind } from './here';
import { bandCell, dropConditions, filmNames, labelOf, pressCondition, type KnownNow } from './narrow';
import page from './page.module.css';
import { useSpaceText } from '@/i18n/library-files';
import { fillIn } from './words';

/** How many months are listed before the years. */
const MONTHS = 12;
/** What people look for first stands first. */
const ORDER: readonly FacetId[] = ['tag', 'color', 'shape', 'length', 'day', 'sees', 'mine', 'by', 'film'];

/** The kinds there are, and the one shown alone. */
export interface KindsNow { all: readonly FileKind[]; on: FileKind | ''; onPress: (kind: FileKind | '') => void }
interface Narrows {
  /** what is narrowed: those of the place, or that answer the words, before any condition */
  files: readonly OwnFile[];
  asked: Asked;
  known: KnownNow;
}

/** What opens it, with how many things narrow the files now. */
export function FilterButton({ files, asked, known, kinds }: Narrows & { kinds?: KindsNow | undefined }) {
  const t = useT();
  const open = bandCell.use();
  const n = asked.conditions.length + (kinds?.on && !asked.conditions.some((id) => groupOf(id) === 'kind') ? 1 : 0);
  return (
    <Popover open={open} onOpenChange={bandCell.set} align="end" clampToViewport trigger={
      <button type="button" className={`${page.icon} ${page.numbered}`} aria-expanded={open} aria-haspopup="dialog" data-on={n > 0 || undefined} data-library-filter="" title={t('libraryPage.filter')} aria-label={t('libraryPage.filter')}><Filter size={16} strokeWidth={1.6} aria-hidden />{n ? <b>{n}</b> : null}</button>
    }><Panel files={files} asked={asked} known={known} kinds={kinds} /></Popover>
  );
}

function Panel({ files, asked, known, kinds }: Narrows & { kinds?: KindsNow | undefined }) {
  const t = useT();
  const words = useSpaceText();
  const lang = useLanguage();
  const { list } = useTarget();
  const { conditions } = asked;
  const { seen } = known;
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const telling = React.useMemo(() => (seen ? tellingThings(files, seen.things, seen.sees).map((id): Condition => `sees:${id}`) : []), [seen, files]);
  const tag = React.useMemo((): Condition[] => { const all = [...new Set(files.flatMap((file) => file.tags ?? []))].sort((a, b) => a.localeCompare(b)); return all.length ? all.map((one): Condition => `tag:${one}`) : []; }, [files]);
  const film = React.useMemo((): Condition[] => { const ids = new Set(files.flatMap((file) => file.used ?? [])); return (list ?? []).filter((one) => ids.has(one.id)).map((one): Condition => { filmNames.set(one.id, one.name); return `film:${one.id}`; }); }, [files, list]);
  const { facets } = React.useMemo(() => facetsOf(files, conditions, known, telling, { tag, film }), [files, conditions, known, telling, tag, film]);
  const months = React.useMemo(() => monthsOf(files, conditions, known), [files, conditions, known]);
  const label = (id: Condition) => labelOf(id, lang, seen);
  const nameOf = (id: FacetId) => (id === 'tag' ? words('tags') : id === 'film' ? words('films') : t(`libraryPage.facet_${id}`));
  const typedKind = conditions.some((id) => groupOf(id) === 'kind');
  const shown = ORDER.flatMap((id) => facets.find((facet) => facet.id === id) ?? []);
  return (
    <div className={css.panel} role="dialog" aria-label={t('libraryPage.filter')} data-library-filter-panel="">
      {kinds && (kinds.all.length > 1 || kinds.on) && !typedKind ? <Facet name={words('kinds')} id="kind">
        {kinds.all.map((one) => <button key={one} type="button" aria-pressed={kinds.on === one} data-kind={one} onClick={() => kinds.onPress(kinds.on === one ? '' : one)}>{t(`libraryPage.kind_${one}`)}</button>)}
      </Facet> : null}
      {shown.map((facet) => <Facet key={facet.id} name={nameOf(facet.id)} id={facet.id}>
        {facet.rows.map((row) => {
          const own = { type: 'button' as const, 'aria-pressed': row.on, 'data-condition': row.id, 'data-n': row.n, 'data-none': !row.n || undefined, onClick: () => pressCondition(row.id, lang) };
          const says = `${label(row.id)} ${row.n.toLocaleString()}`;
          if (facet.id !== 'color') return <button {...own} key={row.id} title={says}><span>{label(row.id)}</span></button>;
          return <Tooltip key={row.id} label={says} side="top"><button {...own} className={css.color} aria-label={says}><i style={{ background: shownAs(row.id) }} /></button></Tooltip>;
        })}
        {facet.id === 'day' && months.length > 1 ? <button ref={trigger} type="button" className={css.other} aria-haspopup="menu" aria-expanded={Boolean(menu)} data-library-months="" onClick={() => { const box = trigger.current!.getBoundingClientRect(); setMenu(menu ? null : { x: box.left, y: box.bottom + 4 }); }}><span>{t('libraryPage.whichMonth')}</span></button> : null}
      </Facet>)}
      {shown.length || (kinds && kinds.all.length > 1) ? null : <p>{t('libraryPage.allAlike')}</p>}
      {menu ? <ContextMenu x={menu.x} y={menu.y} trigger={trigger} items={monthEntries(months, conditions, label, lang)} onClose={() => setMenu(null)} /> : null}
    </div>
  );
}
const Facet = ({ name, id, children }: { name: string; id: string; children: React.ReactNode }) => (
  <div className={css.facet} role="group" aria-label={name} data-facet={id}><h3>{name}</h3><div>{children}</div></div>
);

/** The months there are, for who wants another than this one; the years before them. */
function monthEntries(months: readonly { id: TakenIn; n: number }[], conditions: readonly Condition[], label: (id: Condition) => string, lang: string): ContextMenuEntry[] {
  const entry = ({ id, n }: { id: TakenIn; n: number }) => ({ id, label: label(id), shortcut: n.toLocaleString(), checked: conditions.includes(id), onSelect: () => pressCondition(id, lang) });
  const years = new Map<TakenIn, number>();
  for (const { id, n } of months.slice(MONTHS)) { const year = id.slice(0, 7) as TakenIn; years.set(year, (years.get(year) ?? 0) + n); }
  return [...months.slice(0, MONTHS).map(entry), ...(years.size ? [{ id: 'line', separator: true as const }, ...[...years].map(([id, n]) => entry({ id, n }))] : [])];
}

/** What narrows them now, in a line over them; nothing, while nothing does. */
export function FilterBand({ files, asked, known, kind, kinds, all, onAll }: Narrows & {
  /** the kind of file shown alone, chosen over them */
  kind?: Condition | null;
  kinds?: KindsNow | undefined;
  /** every file there is, where only a part of them is looked through; `onAll` goes to all of them */
  all?: readonly OwnFile[] | undefined;
  onAll?: (() => void) | undefined;
}) {
  const t = useT();
  const words = useSpaceText();
  const lang = useLanguage();
  const { conditions } = asked;
  const { seen } = known;
  const alone = kind && kinds?.on && !conditions.includes(kind) ? kinds.on : null;
  const there = conditions.length > 0 || alone !== null;
  const found = React.useMemo(() => (there ? narrowed(files, conditions, known).length : 0), [there, files, conditions, known]);
  const everywhere = React.useMemo(() => (there && all ? narrowed(all, [...conditions, ...(kind && alone ? [kind] : [])], known).length : 0), [there, all, conditions, kind, alone, known]);
  const label = (id: Condition) => labelOf(id, lang, seen);
  const clear = () => { dropConditions(lang); if (alone) kinds?.onPress(''); };
  return (
    <div className={css.band} data-library-band={there ? 'line' : ''}>
      {there ? (
        <div className={css.line}>
          {alone ? <button type="button" className={css.one} title={t('libraryPage.dropCondition')} data-drop-kind="" onClick={() => kinds!.onPress('')}>{t(`libraryPage.kind_${alone}`)}<X size={12} strokeWidth={2} aria-hidden /></button> : null}
          {conditions.map((id) => <button key={id} type="button" className={css.one} title={t('libraryPage.dropCondition')} data-drop-condition={id} onClick={() => pressCondition(id, lang)}>{groupOf(id) === 'color' ? <i style={{ background: shownAs(id) }} /> : null}{label(id)}<X size={12} strokeWidth={2} aria-hidden /></button>)}
          <span data-library-found="">{fillIn(t(found === 1 ? 'libraryPage.found_one' : 'libraryPage.found_many'), { n: found.toLocaleString() })}</span>
          {onAll && everywhere > found ? <button type="button" className={css.way} data-library-in-all="" onClick={onAll}>{fillIn(words('inAll'), { n: everywhere.toLocaleString() })}<ChevronRight size={12} strokeWidth={2} aria-hidden /></button> : null}
          <i />
          <button type="button" className={css.way} data-library-clear="" onClick={clear}>{t('libraryPage.clear')}</button>
        </div>
      ) : null}
    </div>
  );
}
