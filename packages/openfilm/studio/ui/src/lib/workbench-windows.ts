/**
 * Editors in windows of their own (the app's `windows`, lib/host): a project's workbench taken out of the main window
 * into a window that shows it alone. While it is there it has no tab in the main window (its tab there shows that
 * window instead), and in its own window it is all the page shows: no chat (the main window's is told what it points
 * at), no other workbench.
 */
import * as React from 'react';
import { studioHost, type HostWorkbenchWindow } from './host';

const NONE: readonly HostWorkbenchWindow[] = [];
const noChanges = () => () => {};

/** This page's own window: the project and the workbench it shows alone (null: the main window's page, or no app). */
export const ownWindow = (): { projectId: string; workbench: string } | null => studioHost?.windows?.self ?? null;

/** The workbenches of the project `projectId` (the main window's tab's) in windows of their own, as of now. */
export function awayNow(projectId: string): ReadonlySet<string> {
  return new Set((studioHost?.windows?.list() ?? NONE).filter((w) => w.projectId === projectId).map((w) => w.workbench));
}

/** The same, to draw with: the same set until one of them comes or goes. */
export function useAway(projectId: string): ReadonlySet<string> {
  const host = studioHost?.windows;
  const kept = React.useRef<{ key: string; set: ReadonlySet<string> }>({ key: '', set: new Set() });
  return React.useSyncExternalStore(host ? host.subscribe : noChanges, () => {
    const now = awayNow(projectId);
    const key = [...now].sort().join('\n');
    if (kept.current.key !== key) kept.current = { key, set: now };
    return kept.current.set;
  });
}

/**
 * Whether the page is one of the app's windows (a tab of its main window, or an editor's own): the app's top bar, with
 * its own line, is over the panes, so they keep no gap under it. In a browser they do.
 */
export const inAppWindow = (): boolean => Boolean(studioHost?.conversations || studioHost?.windows?.self);

/**
 * Whether an editor can go into a window of its own from this page: the app has them, and this is its main window's
 * page. Any editor can, whatever plugin brings it: the window is the same page, showing that one alone.
 */
export const canOwnWindow = (): boolean => Boolean(studioHost?.windows && !studioHost.windows.self);

/**
 * Whether a workbench is shown in this page: in an editor's own window, its workbench alone; in the main window, any
 * not in a window of its own (`projectId`: the main window's tab's project).
 */
export function shownHere(projectId: string, workbench: string): boolean {
  const own = ownWindow();
  return own ? own.workbench === workbench : !awayNow(projectId).has(workbench);
}
