/**
 * The frame the desktop sidebar's pages are drawn in (the projects, the Community, the library; lib/side-page). A page
 * runs to the window's top, in the editor's panel colour.
 *
 * Two kinds of top:
 *   the person's own things (the projects, the library: `SidePageFrame` + `SidePageHead` + `SidePageToolbar`): the
 *     window's title bar line is left empty (it drags the window; the window's buttons and the sidebar's are there),
 *     and under it, with room, the page's head: where one is as its title (the page, then the folder opened), a line
 *     saying what it is, its main buttons at the right; then a toolbar, the search at its left and the tools at its
 *     right; then what it lists, in the same column;
 *   the Community, browsed as a store is (components/CommunityFrame): a bar on the window's title bar line
 *     (`SidePageBar`, 36 px as the project's own bar, lib/workspaces DESKTOP_TITLEBAR_HEIGHT), with the steps back and
 *     on, where one is, the search and Publish. The bar drags the window; what is pressed in it does not.
 *
 * What a page puts in it may have a title of its own (a window's page): inside a side page it leaves that out, the
 * bar says it (`useInSidePage`).
 */
import * as React from 'react';
import { ArrowLeft, ArrowRight, Search, X } from 'lucide-react';
import { useT } from '@/i18n';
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

/** A page of the person's own things: the title bar line left to drag the window, then what the page draws. */
export function SidePageFrame({ kind, children, data }: { kind: string; children: React.ReactNode; data?: Record<string, string> }) {
  return (
    <div className="side-page" data-side-page-frame={kind} {...data}>
      <div aria-hidden className="side-page-drag" />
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

/** The steps back and on, first in every page's bar: there even with nowhere to go, so the bars start alike. */
export function SidePageSteps({ back, forward }: { back?: (() => void) | undefined; forward?: (() => void) | undefined }) {
  const t = useT();
  return <>
    <button type="button" className="side-page-step" aria-label={t('desktopNavigation.communityBack')} title={t('desktopNavigation.communityBack')} disabled={!back} onClick={back}><ArrowLeft size={15} aria-hidden /></button>
    <button type="button" className="side-page-step" aria-label={t('desktopNavigation.communityForward')} title={t('desktopNavigation.communityForward')} disabled={!forward} onClick={forward}><ArrowRight size={15} aria-hidden /></button>
  </>;
}

/**
 * A page's search: what is typed is searched as it is typed; × (or Esc) clears it, Esc again leaves the field; its key
 * (`shortcut`) is said in it while it is empty and not in use.
 */
export function SidePageSearch({ value, onChange, placeholder, inputRef, onKeyDown, onFocus, shortcut }: {
  value: string; onChange: (value: string) => void; placeholder: string; inputRef?: React.Ref<HTMLInputElement>;
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>; onFocus?: () => void; shortcut?: string;
}) {
  const t = useT();
  return (
    <label className="side-page-search" data-filled={value ? '' : undefined}>
      <Search size={14} strokeWidth={1.8} aria-hidden />
      <input ref={inputRef} type="search" value={value} placeholder={placeholder} aria-label={placeholder}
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
