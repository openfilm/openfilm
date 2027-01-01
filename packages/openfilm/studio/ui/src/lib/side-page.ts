/**
 * Where the desktop sidebar's pages (the projects, the Community) are drawn: the element right of the sidebar that
 * takes the place of the chat and the editor while one is shown (shell/top-bar `DesktopHeader` keeps it there, hidden
 * while none is). With none (Studio in a browser, a project that could not be read), those open in their own windows.
 */
import * as React from 'react';

let host: HTMLElement | null = null;
const listeners = new Set<() => void>();

export function setSidePageHost(node: HTMLElement | null): void {
  if (node === host) return;
  host = node;
  for (const listener of listeners) listener();
}

/**
 * A ref for the element that is the host while it is there: it takes the host as it comes, and gives it back as it
 * goes only while it still holds it. A project's timelines are pages kept in the window together (lib/page-front),
 * the one in front's header holding the host: the header of the one gone behind (or let go) often went after the new
 * one had taken it, and took the host away from it, so the projects and the Community opened in windows of their own
 * on the desktop (River, 2026-12-04).
 */
export function sidePageHostRef(): (node: HTMLElement | null) => void {
  let mine: HTMLElement | null = null;
  return (node) => {
    if (node) {
      mine = node;
      setSidePageHost(node);
      return;
    }
    const was = mine;
    mine = null;
    if (was && host === was) setSidePageHost(null);
  };
}

export function useSidePageHost(): HTMLElement | null {
  return React.useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => host);
}

/* whether a page is shown over the editor now (DesktopHeader says): the editor under it is inert, so a workbench's
   keys (Cut's Space, its speed, its delete) never act on what is hidden under the Community or the library */
let shown = false;
const shownListeners = new Set<() => void>();
/* who shows one (a header, by a token of its own): one going away says nothing of another's */
const showing = new Set<object>();
export function setSidePageShown(on: boolean, by: object = showing): void {
  if (on) showing.add(by);
  else showing.delete(by);
  const next = showing.size > 0;
  if (next === shown) return;
  shown = next;
  for (const listener of shownListeners) listener();
}
export function useSidePageShown(): boolean {
  return React.useSyncExternalStore((listener) => { shownListeners.add(listener); return () => { shownListeners.delete(listener); }; }, () => shown);
}

/** Window capture runs before the file browser and its preview, even when the editor is inert.
 * A project can also stay mounted behind another project or workbench. */
export function projectTakesKey(event: KeyboardEvent, surface?: HTMLElement | null): boolean {
  if (shown || event.defaultPrevented || event.isComposing) return false;
  if (surface !== undefined && (!surface || surface.closest('[inert]') || !surface.getClientRects().length)) return false;
  // Both the file library beside a project and the docked browser own Space while focused.
  if (event.key === ' ' && (event.target as Element | null)?.closest?.('[data-browsing-files], [data-files-browser]')) return false;
  return !document.querySelector('[data-asset-viewer][aria-modal="true"]');
}

/* The sidebar's New chat uses the project's own composer across the workspace. The editor and
   chat have separate React roots in this window. Only the explicit request is full width, never
   a blank conversation restored with a project. It does not change the saved panel layout. */
let chatStart: string | null = null;
const startListeners = new Set<() => void>();
export function setChatStart(projectId: string | null): void {
  if (projectId === chatStart) return;
  chatStart = projectId;
  for (const listener of startListeners) listener();
}
export function useChatStart(projectId: string): boolean {
  return React.useSyncExternalStore((listener) => {
    startListeners.add(listener);
    return () => { startListeners.delete(listener); };
  }, () => chatStart === projectId);
}
