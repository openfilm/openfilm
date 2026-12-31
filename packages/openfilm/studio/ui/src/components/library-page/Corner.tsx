/**
 * What stands at the right end of the line over the things, on every kind the same: the search, for all of the Library at
 * once. Drawn once, over the page's own head, so it neither moves nor loses what is being typed as the page under it
 * changes. Files are added in the current folder, boards have their own button. Other kinds use ColumnFoot when
 * there is room for the column. What it offers is offered where there is nothing on the page too, at the
 * pointer, with what can be done to all that is there. Beside a film the two stand in a line of their own over the
 * things, and what adds is only its mark.
 */
import * as React from 'react';
import { ChevronDown, Plus, Search, SquareDashedMousePointer, Upload, X } from 'lucide-react';
import { useT } from '@/i18n';
import { studioHost } from '@/lib/host';
import { boardOf, canPublishTool, communityPack, folderOf, TOOL_PUBLISH, FREE, isToolKind, looksHere, OWN_SKILLS, SITES, TAGS, useLibrarySpot } from '@/lib/library-kinds';
import { seesHere } from '@/lib/library-seen';
import { shortcutHint } from '@/lib/shortcut-hint';
import { setPicked, together } from '@/lib/library-picked';
import { useLibraryPlace } from '@/lib/library-place';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';
import { KeepsakeSlot } from '../KeepsakeNotice';
import { useAdds } from './adds';
import { COMMUNITY, CommunityMark } from './ColumnFoot';
import { useColumnText } from '@/i18n/library-columns';
import { cell } from './cell';
import { useColumn } from './column-here';
import { useInfo } from './info-open';
import { ColumnMark } from './asset-marks';
import { useSubjectText } from '@/i18n/subject-pages';
import { queryCell, useDesk } from './desk';
import css from './page.module.css';
import { SeenPanel } from './Seen';
import { useSpaceText } from '@/i18n/library-files';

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
  const words = useSpaceText();
  const said = useSubjectText();
  const small = useLibraryPlace() === 'film';
  const info = useInfo();
  const toggleLabel = words(info.open ? 'hideDetails' : 'showDetails');
  const columnWords = useColumnText();
  const room = roomMenuCell.use();
  const query = queryCell.use();
  const spot = useLibrarySpot();
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const holder = React.useRef<HTMLDivElement>(null);
  const { items, dialog } = useAdds(spot);
  const { open: listed, belongs } = useColumn();
  const files = !small && spot.kind === 'files';
  const inFolder = files && belongs && (!spot.at || folderOf(spot.at) !== null);
  const publishing = !small && canPublishTool(spot.kind) && spot.at === TOOL_PUBLISH;
  const contribute = !small && canPublishTool(spot.kind) && spot.at === COMMUNITY;
  const showAdd = !publishing && (small || spot.kind !== 'voice') && !bare && (files ? inFolder : !listed);
  const adds: ContextMenuEntry[] = inFolder && !listed ? [
    ...items, { id: 'line-community', separator: true },
    { id: 'sites', icon: <ColumnMark name="sites" size={14} />, label: words('sites'), onSelect: () => desk.go({ kind: 'files', at: SITES }) },
    { id: 'community', icon: <CommunityMark size={14} />, label: columnWords('community'), onSelect: () => desk.go({ kind: 'files', at: COMMUNITY }) },
  ] : items;
  const subjects = spot.kind === 'role' || spot.kind === 'brand';
  const seen = seesHere() && !looksHere(spot);
  const looksIn = spot.at === FREE ? 'searchFree' : spot.at === OWN_SKILLS ? 'ownSkillSearch' : spot.kind === 'plugin' ? 'plugSearch' : spot.kind === 'connector' ? 'conSearch' : spot.kind === 'files' && seen ? 'searchSeen' : 'search';
  const packs = spot.kind === 'files' && communityPack(spot.at) !== null;
  const localSearch = !small && (packs || isToolKind(spot.kind));
  const sift = spot.kind === 'files' && (spot.at === SITES || spot.at === TAGS || boardOf(spot.at) !== null);
  /* the websites have an address line of their own, and on a mood board that is open there is nothing to look for */
  const inSite = !small && spot.kind === 'files' && ((Boolean(studioHost?.sites) && spot.at === SITES) || Boolean(boardOf(spot.at)));
  /* all it finds by, said with the pointer on it: there is room for one word */
  const hint = placeholder ?? (packs ? words(spot.at === COMMUNITY ? 'findPacks' : 'findInPack')
    : subjects ? said('search') : sift ? words('sift')
    : spot.kind === 'skill' && spot.at !== OWN_SKILLS ? t('stores.searchSkills')
    : spot.kind === 'voice' ? columnWords('search_voice') : t(`libraryPage.${looksIn}`));
  const hideSearch = publishing || inSite;
  /* in hand and empty: what there is to look for */
  const [inHand, setInHand] = React.useState(false);
  const here = (): ContextMenuEntry[] => {
    const all = desk.tools ? desk.order.current : [];
    return [...adds, ...(all.length ? [...(adds.length ? [{ id: 'all-line', separator: true as const }] : []), { id: 'all', icon: <SquareDashedMousePointer size={14} />, label: t('libraryPage.pickAll'), shortcut: shortcutHint('A', { mod: true }), onSelect: () => setPicked({ list: together(all), anchor: all[0]!.key }) }] : [])];
  };
  /* Measure before paint when switching views, then track resizes within the same view. */
  const finder = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const watched = ([[holder.current, '--corner-w'], [finder.current, '--finder-w']] as const).flatMap(([el, name]) => (el ? [{ el, name }] : []));
    const tell = () => { for (const { el, name } of watched) el.parentElement?.style.setProperty(name, `${el.offsetWidth}px`); };
    tell();
    const watch = new ResizeObserver(tell);
    for (const { el } of watched) watch.observe(el);
    return () => watch.disconnect();
  }, [hideSearch, showAdd, contribute, info.available]);
  return (
    <>
      <div ref={finder} className={css.finder} data-library-finder="" hidden={hideSearch}>
        <label className={css.find} data-filled={query ? '' : undefined}>
          <Search size={15} strokeWidth={1.8} aria-hidden />
          <input ref={field} type="search" value={query} placeholder={localSearch ? hint : words('find')} title={hint} aria-label={localSearch ? hint : t('libraryPage.search')} spellCheck={false} data-library-search=""
            onFocus={() => setInHand(true)} onBlur={() => setInHand(false)}
            onChange={(event) => queryCell.set(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (query) queryCell.set(''); else { const room = event.currentTarget.closest<HTMLElement>('[data-film-library]'); if (room) room.focus({ preventScroll: true }); else event.currentTarget.blur(); } }
              /* on from what was typed into what was found */
              if (event.key === 'ArrowDown' || event.key === 'Enter') { event.preventDefault(); const here = event.currentTarget.closest('[data-library-page], [data-film-library]'); event.currentTarget.blur(); here?.querySelector<HTMLElement>('[data-library-body] [data-thing]')?.focus(); }
            }} />
          {query ? <button type="button" aria-label={t('communityHome.searchClear')} title={t('communityHome.searchClear')} onClick={() => { queryCell.set(''); field.current?.focus(); }}><X size={12} strokeWidth={2} /></button> : null}
        </label>
        {inHand && !query && seen ? <SeenPanel onPick={(word) => { queryCell.set(word); field.current?.blur(); }} /> : null}
      </div>
      <div ref={holder} className={css.corner} data-library-corner="">
        {!small && <KeepsakeSlot />}
        {adds.length && showAdd ? (
          <button ref={trigger} type="button" className={small ? css.icon : inFolder ? css.folderAdd : `${css.button} ${css.soft} ${css.small}`} aria-label={t('libraryPage.add')} title={small || inFolder ? t('libraryPage.add') : undefined} aria-haspopup="menu" aria-expanded={Boolean(menu)} data-library-add=""
            onClick={() => { const box = trigger.current!.getBoundingClientRect(); setMenu(menu ? null : { x: box.right, y: box.bottom + 6 }); }}>
            <Plus size={small ? 16 : 14} strokeWidth={small ? 1.7 : 1.8} aria-hidden />
            {inFolder ? <><span>{t('libraryPage.add')}</span><ChevronDown size={12} strokeWidth={1.8} aria-hidden /></> : !small && t('libraryPage.add')}
          </button>
        ) : null}
        {contribute && (
          <button type="button" className={css.publishTool} data-library-publish={spot.kind}
            title={t(spot.kind === 'skill' ? 'homeTools.publishSkill' : spot.kind === 'connector' ? 'homeTools.publishConnector' : 'codePublish.pickTitle_plugin')}
            onClick={() => desk.go({ kind: spot.kind, at: TOOL_PUBLISH })}>
            <Upload size={14} strokeWidth={1.9} aria-hidden />{t('homeTools.publish')}
          </button>
        )}
        {menu && showAdd ? <ContextMenu x={menu.x} y={menu.y} align="end" trigger={trigger} items={adds} onClose={(escape) => { setMenu(null); if (escape) trigger.current?.focus(); }} /> : null}
        {room && here().length ? <ContextMenu x={room.x} y={room.y} items={here()} onClose={() => roomMenuCell.set(null)} /> : null}
        {dialog}
      </div>
      {!small && info.available && (
        <button type="button" className={css.icon} data-library-info-toggle="" data-keep-picked="" title={toggleLabel} aria-label={toggleLabel} aria-expanded={info.open} onClick={info.toggle}>
          <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" aria-hidden="true">
            <rect x="1.75" y="2.25" width="14.5" height="13.5" rx="3" />
            <path d="M5.25 6.25h7.5M5.25 9h7.5M5.25 11.75h4.25" />
          </svg>
        </button>
      )}
    </>
  );
}
