/**
 * Which workbench a project shows, remembered on this computer. Beside the app's chat, each conversation has its own
 * (the workbenches open in its tabs and the one in front, as it was left there: components/DesktopWorkbenchTabs and
 * shell/workbenches); a conversation that has none yet starts on the project's own, the one it was made to start on
 * (a project started on the canvas) or, without the chat, the last chosen in its window.
 */
import * as React from 'react';
import { studioHost } from './host';

const key = (projectId: string, conversation?: string | null) => `openfilm.workbench:${projectId}${conversation ? `:${conversation}` : ''}`;

/** Older desktops saved a tab selection as well as the workbench behind their resource and start pages. */
function projectWorkbench(projectId: string): string {
  try {
    const saved = localStorage.getItem(key(projectId));
    if (saved) return saved;
    const tabs = localStorage.getItem(`openfilm.workspace.tabs:${projectId}`);
    if (tabs) {
      try {
        const active = JSON.parse(tabs)?.active;
        if (typeof active === 'string' && active.startsWith('bench:') && active.length > 6) return active.slice(6);
      } catch { /* read the workbench settings below */ }
    }
    const surface = localStorage.getItem(`openfilm.surface:${projectId}`);
    if (surface) return surface;
    const canvas = localStorage.getItem(`openfilm.canvas.open:${projectId}`);
    if (canvas === '1') return 'canvas';
    if (canvas === '0' && localStorage.getItem('openfilm.project.color') === '1') return 'color';
  } catch { /* this window can still select a workbench without storage */ }
  return 'edit';
}

/** The workbench last shown with the conversation `conversation` of the project (none: the project's own). */
export function lastWorkbench(projectId: string, conversation?: string | null): string {
  if (conversation) {
    try {
      const saved = localStorage.getItem(key(projectId, conversation));
      if (saved) return saved;
    } catch { /* the project's, below */ }
  }
  return projectWorkbench(projectId);
}

/** Remember `workbench` as shown with the conversation (none: the project's own, its start in a new conversation). */
export function openOn(projectId: string, workbench: string, conversation?: string | null): void {
  try { localStorage.setItem(key(projectId, conversation), workbench); } catch { /* this window only */ }
}

/** Where a conversation's open workbench tabs are kept (none: the project's, Studio without the chat). */
export const workbenchTabsKey = (projectId: string, conversation?: string | null): string =>
  `openfilm.workbench-tabs:${projectId}${conversation ? `:${conversation}` : ''}`;

const noConversations = () => () => {};
/**
 * The conversation the app's chat shows beside the project `projectId` (null: none, Studio without the chat, or the
 * chat not up yet): what the workbenches are remembered with.
 */
export function useShownConversation(projectId: string): string | null {
  const host = studioHost?.conversations;
  return React.useSyncExternalStore(host ? host.subscribe : noConversations, () => {
    const list = host?.get();
    return list?.projectId === projectId && list.current ? list.current : null;
  });
}
