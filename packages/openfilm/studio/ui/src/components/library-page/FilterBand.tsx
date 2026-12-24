/**
 * What narrows one's files, unfolded over them: every thing they differ in with what there is of it and how many, all in
 * sight, one press each. Nothing opens over anything, and the files under it follow as one presses. What all of them are
 * the same in is not asked (lib/library-facets), so a folder of ten clips asks little.
 *
 * Folded away, what narrows them stays over them in a line, each to be taken off; there it is kept as a folder that
 * fills itself too.
 */
import * as React from 'react';
import { ListFilter, WandSparkles, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { facetsOf, monthsOf, tellingThings } from '@/lib/library-facets';
import { useLibraryPlaces } from '@/lib/library-places';
import { shownAs } from '@/lib/library-colours';
import { groupOf, type Asked, type Condition, type TakenIn } from '@/lib/library-search';
import type { OwnFile } from '@/lib/library-wall';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';
import { Tooltip } from '../Tooltip';
import { Unfold } from '../Unfold';
import css from './band.module.css';
import { bandCell, changingCell, dropConditions, labelOf, pressCondition, type KnownNow } from './narrow';
import page from './page.module.css';
import { changeSmart, keepAsSmart, leaveSmart } from './smart';
import { fillIn } from './words';

/** What unfolds it; lit while it narrows. */
export function FilterButton({ on }: { on: boolean }) {
  const t = useT();
  const open = bandCell.use();
  return <button type="button" className={`${page.button} ${page.quietButton} ${page.small}`} aria-expanded={open} data-on={on || undefined} data-library-filter="" onClick={() => bandCell.set(!open)}><ListFilter size={14} strokeWidth={1.8} aria-hidden />{t('libraryPage.filter')}</button>;
}

/** How many months are listed before the years. */
const MONTHS = 12;
/** The months there are, for who wants another than this one; the years before them. */
function monthEntries(months: readonly { id: TakenIn; n: number }[], conditions: readonly Condition[], label: (id: Condition) => string, lang: string): ContextMenuEntry[] {
  const entry = ({ id, n }: { id: TakenIn; n: number }) => ({ id, label: label(id), shortcut: n.toLocaleString(), checked: conditions.includes(id), onSelect: () => pressCondition(id, lang) });
  const years = new Map<TakenIn, number>();
  for (const { id, n } of months.slice(MONTHS)) { const year = id.slice(0, 7) as TakenIn; years.set(year, (years.get(year) ?? 0) + n); }
  return [...months.slice(0, MONTHS).map(entry), ...(years.size ? [{ id: 'line', separator: true as const }, ...[...years].map(([id, n]) => entry({ id, n }))] : [])];
}

export function FilterBand({ files, asked, known, kind = null, within, keeps = true }: {
  /** what is narrowed: those of the place, or that answer the words, before any condition */
  files: readonly OwnFile[];
  asked: Asked;
  known: KnownNow;
  /** the kind of file shown, chosen over them: kept with the conditions */
  kind?: Condition | null;
  /** the folder one is in: what is kept is of it alone */
  within?: string | undefined;
  /** whether it can be kept as a folder that fills itself */
  keeps?: boolean;
}) {
  const t = useT();
  const lang = useLanguage();
  const open = bandCell.use();
  const { smart } = useLibraryPlaces();
  const changes = changingCell.use();
  const changing = changes ? smart.find(({ id }) => id === changes.id) : undefined;
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const { conditions } = asked;
  const words = asked.words.join(' ');
  const { seen } = known;
  const telling = React.useMemo(() => (open && seen ? tellingThings(files, seen.things, seen.sees).map((id): Condition => `sees:${id}`) : []), [open, seen, files]);
  const there = open || conditions.length > 0 || changing !== undefined;
  const { facets, found } = React.useMemo(() => (there ? facetsOf(files, conditions, known, telling) : { facets: [], found: 0 }), [there, files, conditions, known, telling]);
  const months = React.useMemo(() => (open ? monthsOf(files, conditions, known) : []), [open, files, conditions, known]);
  const label = (id: Condition) => labelOf(id, lang, seen);
  const some = conditions.length > 0 || Boolean(words) || kind !== null;
  const kept = { conditions: [...conditions, ...(kind && !conditions.includes(kind) ? [kind] : [])], words, within };
  return (
    <div className={css.band} data-library-band={open ? 'open' : there ? 'line' : ''}>
      <Unfold open={open}>
        <div className={css.facets} style={{ '--rows': Math.min(4, Math.max(1, ...facets.map((facet) => facet.rows.length + (facet.id === 'day' && months.length > 1 ? 1 : 0)))) } as React.CSSProperties} role="group" aria-label={t('libraryPage.filter')}>
          {facets.map((facet) => (
            <div key={facet.id} className={css.facet} role="group" aria-label={t(`libraryPage.facet_${facet.id}`)} data-facet={facet.id}>
              <h3>{t(`libraryPage.facet_${facet.id}`)}</h3>
              <div>
                {facet.rows.map((row) => {
                  const own = { type: 'button' as const, 'aria-pressed': row.on, 'data-condition': row.id, 'data-none': !row.n || undefined, onClick: () => pressCondition(row.id, lang) };
                  if (facet.id !== 'color') return <button {...own} key={row.id}><span>{label(row.id)}</span><small>{row.n.toLocaleString()}</small></button>;
                  const says = `${label(row.id)} ${row.n.toLocaleString()}`;
                  return <Tooltip key={row.id} label={says} side="top"><button {...own} key={row.id} className={css.color} aria-label={says}><i style={{ background: shownAs(row.id) }} /></button></Tooltip>;
                })}
                {facet.id === 'day' && months.length > 1 ? <button ref={trigger} type="button" className={css.other} aria-haspopup="menu" aria-expanded={Boolean(menu)} data-library-months="" onClick={() => { const box = trigger.current!.getBoundingClientRect(); setMenu(menu ? null : { x: box.left, y: box.bottom + 4 }); }}><span>{t('libraryPage.whichMonth')}</span></button> : null}
              </div>
            </div>
          ))}
          {facets.length ? null : <p>{t('libraryPage.allAlike')}</p>}
        </div>
      </Unfold>
      {there ? (
        <div className={css.line}>
          {open ? null : conditions.map((id) => <button key={id} type="button" className={css.one} title={t('libraryPage.dropCondition')} data-drop-condition={id} onClick={() => pressCondition(id, lang)}>{groupOf(id) === 'color' ? <i style={{ background: shownAs(id) }} /> : null}{label(id)}<X size={12} strokeWidth={2} aria-hidden /></button>)}
          <span data-library-found="">{fillIn(t(conditions.length ? (found === 1 ? 'libraryPage.found_one' : 'libraryPage.found_many') : (found === 1 ? 'libraryPage.inFolder_one' : 'libraryPage.inFolder_many')), { n: found.toLocaleString() })}</span>
          <i />
          {conditions.length && !changing ? <button type="button" className={`${page.button} ${page.quietButton} ${page.small}`} data-library-clear="" onClick={() => dropConditions(lang)}>{t('libraryPage.clear')}</button> : null}
          {changing ? <>
            <button type="button" className={`${page.button} ${page.quietButton} ${page.small}`} onClick={() => leaveSmart(changing.id)}>{t('libraryPage.cancel')}</button>
            <button type="button" className={`${page.button} ${page.soft} ${page.small}`} disabled={!some} data-library-keep-smart="" onClick={() => void changeSmart(smart, changing.id, kept)}><WandSparkles size={14} strokeWidth={1.8} aria-hidden />{fillIn(t('libraryPage.keepInto'), { name: changing.name })}</button>
          </> : keeps && some ? <button type="button" className={`${page.button} ${page.soft} ${page.small}`} data-library-keep-smart="" onClick={() => void keepAsSmart(smart, [...kept.conditions.map(label), ...(words ? [words] : [])].join(' '), kept)}><WandSparkles size={14} strokeWidth={1.8} aria-hidden />{t('libraryPage.keepSmart')}</button> : null}
        </div>
      ) : null}
      {menu ? <ContextMenu x={menu.x} y={menu.y} trigger={trigger} items={monthEntries(months, conditions, label, lang)} onClose={() => setMenu(null)} /> : null}
    </div>
  );
}
