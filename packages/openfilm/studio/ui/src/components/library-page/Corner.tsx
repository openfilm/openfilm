/**
 * What stands on the Library's head on every kind, the same: the search in the middle, for all of it at once, and ＋ at
 * the right, which adds to the kind in front of one. Drawn once, over the page's own head, so neither moves nor loses
 * what is being typed as the page under them changes. What ＋ offers is offered where there is nothing on the page too,
 * at the pointer, with what can be done to all that is there. Beside a film the two stand in a line of their own over
 * the things, and ＋ is only its mark.
 */
import * as React from 'react';
import { Plus, Search, SquareDashedMousePointer, Trash2, X } from 'lucide-react';
import { useT } from '@/i18n';
import { binNow } from '@/lib/library-binned';
import { BIN, FREE, looksHere, OWN_SKILLS, useLibrarySpot } from '@/lib/library-kinds';
import { seesHere } from '@/lib/library-seen';
import { shortcutHint } from '@/lib/shortcut-hint';
import { setPicked, together } from '@/lib/library-picked';
import { useLibraryPlace } from '@/lib/library-place';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';
import { useAdds } from './adds';
import { cell } from './cell';
import { queryCell, useDesk } from './desk';
import { askToDelete } from './own-files';
import css from './page.module.css';
import { SeenPanel } from './Seen';

/** Where the menu of the page itself is open: pressed where none of its things are (Frame). */
export const roomMenuCell = cell<{ x: number; y: number } | null>(null);

export function Corner({ field, placeholder, bare }: {
  field: React.RefObject<HTMLInputElement | null>;
  /** what it says it looks in, where that is not all there is */
  placeholder?: string | undefined;
  /** only the search: what is under it has an adding of its own */
  bare?: boolean;
}) {
  const t = useT();
  const desk = useDesk();
  const small = useLibraryPlace() === 'film';
  const room = roomMenuCell.use();
  const query = queryCell.use();
  const spot = useLibrarySpot();
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const holder = React.useRef<HTMLDivElement>(null);
  const { items, dialog } = useAdds(spot);
  const inBin = spot.kind === 'files' && spot.at === BIN;
  const seen = seesHere() && !looksHere(spot);
  const looksIn = inBin ? 'searchBin' : spot.at === FREE ? 'searchFree' : spot.at === OWN_SKILLS ? 'ownSkillSearch' : spot.kind === 'plugin' ? 'plugSearch' : spot.kind === 'connector' ? 'conSearch' : spot.kind === 'files' && seen ? 'searchSeen' : 'search';
  /* in hand and empty: what there is to look for */
  const [inHand, setInHand] = React.useState(false);
  const here = (): ContextMenuEntry[] => {
    const all = desk.tools ? desk.order.current : [];
    const gone = inBin ? binNow() : [];
    const adds: ContextMenuEntry[] = inBin ? (gone.length ? [{ id: 'empty', icon: <Trash2 size={14} />, label: t('libraryPage.emptyBin'), danger: true, onSelect: () => askToDelete(gone, true) }] : []) : items;
    return [...adds, ...(all.length ? [...(adds.length ? [{ id: 'all-line', separator: true as const }] : []), { id: 'all', icon: <SquareDashedMousePointer size={14} />, label: t('libraryPage.pickAll'), shortcut: shortcutHint('A', { mod: true }), onSelect: () => setPicked({ list: together(all), anchor: all[0]!.key }) }] : [])];
  };
  /* where there is no room in the middle, the search ends before it */
  React.useLayoutEffect(() => {
    const el = holder.current;
    if (!el) return undefined;
    const tell = () => el.parentElement?.style.setProperty('--corner-w', `${el.offsetWidth}px`);
    tell();
    const watch = new ResizeObserver(tell);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return (
    <>
      <div className={css.finder} data-library-finder="">
        <label className={css.find} data-filled={query ? '' : undefined}>
          <Search size={15} strokeWidth={1.8} aria-hidden />
          <input ref={field} type="search" value={query} placeholder={placeholder ?? t(`libraryPage.${looksIn}`)} aria-label={t('libraryPage.search')} spellCheck={false} data-library-search=""
            onFocus={() => setInHand(true)} onBlur={() => setInHand(false)}
            onChange={(event) => queryCell.set(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (query) queryCell.set(''); else { const room = event.currentTarget.closest<HTMLElement>('[data-film-library]'); if (room) room.focus({ preventScroll: true }); else event.currentTarget.blur(); } }
              /* on from what was typed into what was found */
              if (event.key === 'ArrowDown' || event.key === 'Enter') { event.preventDefault(); const here = event.currentTarget.closest('[data-library-page], [data-film-library]'); event.currentTarget.blur(); here?.querySelector<HTMLElement>('[data-library-body] [data-thing]')?.focus(); }
            }} />
          {query ? <button type="button" aria-label={t('communityHome.searchClear')} title={t('communityHome.searchClear')} onClick={() => { queryCell.set(''); field.current?.focus(); }}><X size={12} strokeWidth={2} /></button> : <kbd aria-hidden>{shortcutHint('F', { mod: true })}</kbd>}
        </label>
        {inHand && !query && seen ? <SeenPanel onPick={(word) => { queryCell.set(word); field.current?.blur(); }} /> : null}
      </div>
      <div ref={holder} className={css.corner} data-library-corner="">
        {items.length && !bare ? (
          <button ref={trigger} type="button" className={small ? css.icon : `${css.button} ${css.soft}`} {...(small ? { 'aria-label': t('libraryPage.add'), title: t('libraryPage.add') } : {})} aria-haspopup="menu" aria-expanded={Boolean(menu)} data-library-add=""
            onClick={() => { const box = trigger.current!.getBoundingClientRect(); setMenu(menu ? null : { x: box.right, y: box.bottom + 6 }); }}><Plus size={small ? 16 : 15} strokeWidth={small ? 1.7 : 1.9} />{small ? null : t('libraryPage.add')}</button>
        ) : null}
        {menu ? <ContextMenu x={menu.x} y={menu.y} align="end" trigger={trigger} items={items} onClose={() => setMenu(null)} /> : null}
        {room && here().length ? <ContextMenu x={room.x} y={room.y} items={here()} onClose={() => roomMenuCell.set(null)} /> : null}
        {dialog}
      </div>
    </>
  );
}
