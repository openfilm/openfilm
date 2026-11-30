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

export function useSidePageHost(): HTMLElement | null {
  return React.useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => host);
}

/* whether a page is shown over the editor now (DesktopHeader says): the editor under it is inert, so a workbench's
   keys (Cut's Space, its speed, its delete) never act on what is hidden under the Community or the library */
let shown = false;
const shownListeners = new Set<() => void>();
export function setSidePageShown(on: boolean): void {
  if (on === shown) return;
  shown = on;
  for (const listener of shownListeners) listener();
}
export function useSidePageShown(): boolean {
  return React.useSyncExternalStore((listener) => { shownListeners.add(listener); return () => { shownListeners.delete(listener); }; }, () => shown);
}
