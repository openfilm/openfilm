/**
 * The frame the desktop sidebar's pages are drawn in (the projects, the Community, the library; lib/side-page). A page
 * runs to the window's top, in the editor's panel colour.
 *
 * Every page has the same bar on the window's title bar line (`SidePageBar`, 36 px and drawn as the chat's bar on a
 * project's page, lib/workspaces DESKTOP_TITLEBAR_HEIGHT): where one is (each step a way back), and what the page puts
 * at its right (the Community's search and Publish). The bar drags the window; what is pressed in it does not. The steps
 * back and on (one history for all the pages, lib/side-history) are not in it: they are in the window's corner, by the
 * sidebar's button (`SideSteps`, shell/top-bar). Chat's home alone has none: it is where one begins, and its picture
 * runs to the window's top (components/chat-home).
 *
 * Under it, the person's own things (the projects, the library: `SidePageFrame` + `SidePageHead` + `SidePageToolbar`)
 * have a head (the place's name large, a line saying what it is, its main buttons at the right), then a toolbar (the
 * search at its left, the tools at its right), then what they list, in one column; the Community its own pages.
 *
 * What a page puts in it may have a title of its own (a window's page): inside a side page it leaves that out, the
 * bar says it (`useInSidePage`).
 */
import * as React from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, LayoutGrid, List, Search, X } from 'lucide-react';
import { ContextMenu, type ContextMenuEntry } from './ContextMenu';
import { Tooltip } from './Tooltip';
import { shortcutHint } from '@/lib/shortcut-hint';
import { useT } from '@/i18n';
import { useSideHistory } from '@/lib/side-history';
import './SidePage.css';

export const InSidePage = React.createContext(false);
/** Whether this is drawn in a side page, whose frame names it already. */
export const useInSidePage = () => React.useContext(InSidePage);

/**
 * What a page's frame puts at the top of the page's own scrolling column, so it goes up with what is read (the
 * Community's banner and its places, components/CommunityFrame): a page that scrolls itself draws it first.
 */
export const SidePageLead = React.createContext<React.ReactNode>(null);
export const useSidePageLead = () => React.useContext(SidePageLead);
/** What the frame adds at the right of a page's own head (the Community's Saved: adding from a folder or a link). */
export const SidePageActions = React.createContext<React.ReactNode>(null);
export const useSidePageActions = () => React.useContext(SidePageActions);

/** A page of the person's own things: its bar (it draws it: it knows where one is), then its head and what it lists. */
export function SidePageFrame({ kind, children, data }: { kind: string; children: React.ReactNode; data?: Record<string, string> }) {
  return (
    <div className="side-page" data-side-page-frame={kind} {...data}>
      <InSidePage.Provider value={true}>{children}</InSidePage.Provider>
    </div>
  );
}

/**
 * A page's head: `title` is where one is (the page's name, then the folders opened, each a way back but the last), a
 * line under it saying what the page is, and its main buttons at the right.
 */
export function SidePageHead({ title, note, actions }: { title: React.ReactNode; note?: string | undefined; actions?: React.ReactNode }) {
  return (
    <header className="side-page-head" data-side-page-head="">
      <div className="side-page-head-text">
        <h1 className="side-page-title">{title}</h1>
        {note ? <p className="side-page-note">{note}</p> : null}
      </div>
      {actions ? <div className="side-page-actions">{actions}</div> : null}
    </header>
  );
}

/** The line under a page's head: the search at its left, the tools at its right. */
export function SidePageToolbar({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <div className={`side-page-toolbar ${className}`} data-side-page-toolbar="">{children}</div>;
}

/** The bar at a page's top (see above). `className`: a page's own look of what is in it. */
export function SidePageBar({ children, className = '', ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return <div {...rest} className={`side-page-bar ${className}`} data-side-page-bar="">{children}</div>;
}

/**
 * The steps back and on (⌘[ and ⌘]): one history for the whole window, its conversations and the sidebar's pages
 * (lib/side-history), so they go across all of it. Drawn once, in the window's corner (shell/top-bar): at the docked
 * sidebar's top right, or right of the sidebar's button while it is put away. Thin chevrons, there even with nowhere to
 * go, the one with none faint; pointed at, each says its name and its key.
 */
export function SideSteps({ disabled = false, className = '', style }: {
  disabled?: boolean; className?: string; style?: React.CSSProperties | undefined;
}) {
  const t = useT();
  const { back, forward } = useSideHistory();
  return (
    <div className={className} style={style} data-side-steps="">
      <Tooltip label={t('desktopNavigation.communityBack')} shortcut={shortcutHint('[', { mod: true })} side="bottom">
        <button type="button" className="side-page-step" aria-label={t('desktopNavigation.communityBack')} aria-keyshortcuts="Meta+BracketLeft" disabled={disabled || !back} onClick={back}><ChevronLeft size={18} strokeWidth={1.65} aria-hidden /></button>
      </Tooltip>
      <Tooltip label={t('desktopNavigation.communityForward')} shortcut={shortcutHint(']', { mod: true })} side="bottom">
        <button type="button" className="side-page-step" aria-label={t('desktopNavigation.communityForward')} aria-keyshortcuts="Meta+BracketRight" disabled={disabled || !forward} onClick={forward}><ChevronRight size={18} strokeWidth={1.65} aria-hidden /></button>
      </Tooltip>
    </div>
  );
}

/**
 * A page's search: what is typed is searched as it is typed; × (or Esc) clears it, Esc again leaves the field; its key
 * (`shortcut`) is said in it while it is empty and not in use.
 */
export function SidePageSearch({ value, onChange, placeholder, inputRef, onKeyDown, onFocus, shortcut, maxLength }: {
  value: string; onChange: (value: string) => void; placeholder: string; inputRef?: React.Ref<HTMLInputElement>;
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>; onFocus?: () => void; shortcut?: string; maxLength?: number;
}) {
  const t = useT();
  return (
    <label className="side-page-search" data-filled={value ? '' : undefined}>
      <Search size={14} strokeWidth={1.8} aria-hidden />
      <input ref={inputRef} type="search" value={value} placeholder={placeholder} aria-label={placeholder} maxLength={maxLength}
        onChange={event => onChange(event.target.value)} onFocus={onFocus}
        onKeyDown={event => {
          onKeyDown?.(event);
          if (event.defaultPrevented || event.key !== 'Escape') return;
          event.preventDefault();
          event.stopPropagation();
          if (value) onChange(''); else event.currentTarget.blur();
        }} />
      {value ? <button type="button" className="side-page-search-clear" aria-label={t('communityHome.searchClear')} title={t('communityHome.searchClear')} onClick={() => onChange('')}><X size={13} strokeWidth={2} aria-hidden /></button>
        : shortcut ? <kbd className="side-page-search-key">{shortcut}</kbd> : null}
    </label>
  );
}

/**
 * A toolbar's choice in words: what it is now (the order, the kind shown) and a chevron; pressed, the others in a menu,
 * the one shown ticked. The same on every page's toolbar.
 */
export function SidePageMenuButton({ icon, label, items, data, iconOnly = false, align = 'end' }: {
  icon: React.ReactNode; label: string; items: readonly ContextMenuEntry[]; data?: Record<string, string>;
  /** its mark only, its words its tip (the toolbar's filter, order and view) */
  iconOnly?: boolean;
  /** where its menu opens from: its right (`end`) or its left */
  align?: 'start' | 'end';
}) {
  const trigger = React.useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  const button = (
    <button ref={trigger} type="button" className={iconOnly ? 'side-page-menu-button side-page-menu-icon' : 'side-page-menu-button'} aria-haspopup="menu" aria-expanded={Boolean(menu)}
      {...(iconOnly ? { 'aria-label': label } : {})} {...data}
      onClick={event => { const box = event.currentTarget.getBoundingClientRect(); setMenu(menu ? null : { x: align === 'end' ? box.right : box.left, y: box.bottom + 6 }); }}>
      {icon}{iconOnly ? null : <><span>{label}</span><ChevronDown size={14} strokeWidth={2} aria-hidden /></>}
    </button>
  );
  return <>
    {/* its mark only: its name in the app's tip after a moment (as the chat's buttons), none while its menu is open */}
    {iconOnly ? <Tooltip label={menu ? '' : label} side="bottom">{button}</Tooltip> : button}
    {menu ? <ContextMenu x={menu.x} y={menu.y} align={align} trigger={trigger} items={items} onClose={() => setMenu(null)} /> : null}
  </>;
}

/** Covers (or tiles) or a list: two buttons in one well, the one shown raised. The same on every page's toolbar. */
export function SidePageViewSwitch({ list, onGrid, onList, gridLabel, listLabel }: {
  list: boolean; onGrid: () => void; onList: () => void; gridLabel: string; listLabel: string;
}) {
  return (
    <div className="side-page-views" role="radiogroup">
      <Tooltip label={gridLabel}><button type="button" role="radio" aria-checked={!list} aria-label={gridLabel} onClick={onGrid}><LayoutGrid size={16} strokeWidth={1.8} /></button></Tooltip>
      <Tooltip label={listLabel}><button type="button" role="radio" aria-checked={list} aria-label={listLabel} onClick={onList}><List size={16} strokeWidth={1.8} /></button></Tooltip>
    </div>
  );
}

/** The sizes a grid's tiles step through, smallest first. */
export const TILE_SIZES = ['small', 'medium', 'large'] as const;
export type TileSize = (typeof TILE_SIZES)[number];
/** The next size from `size`, bigger or smaller (the same at either end). */
export const nextTileSize = (size: TileSize, bigger: boolean): TileSize =>
  TILE_SIZES[Math.max(0, Math.min(TILE_SIZES.length - 1, TILE_SIZES.indexOf(size) + (bigger ? 1 : -1)))]!;
/** The four steps ⌘ and the scroll (a pinch) go through: the list the smallest, then the tiles' sizes. */
export const VIEW_STEPS = ['list', ...TILE_SIZES] as const;
export type ViewStep = (typeof VIEW_STEPS)[number];
export const nextView = (view: ViewStep, bigger: boolean): ViewStep =>
  VIEW_STEPS[Math.max(0, Math.min(VIEW_STEPS.length - 1, VIEW_STEPS.indexOf(view) + (bigger ? 1 : -1)))]!;

/**
 * ⌘ (Ctrl) and the scroll wheel, or a pinch on a trackpad, over `target`: the tiles a size bigger or smaller, a step
 * for each bit of scrolling (not the window zoomed).
 */
export function useWheelZoom(target: React.RefObject<HTMLElement | null>, onStep: (bigger: boolean) => void, on = true) {
  const latest = React.useRef(onStep);
  latest.current = onStep;
  React.useEffect(() => {
    const el = target.current;
    if (!el || !on) return undefined;
    let sum = 0;
    let last = 0;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const now = performance.now();
      if (now - last > 350) sum = 0;
      last = now;
      sum += event.deltaY;
      if (Math.abs(sum) >= 50) { latest.current(sum < 0); sum = 0; }
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [target, on]);
}

/** The key the wheel is zoomed with, as the system writes it. */
export const ZOOM_KEY = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform) ? '⌘' : 'Ctrl';
