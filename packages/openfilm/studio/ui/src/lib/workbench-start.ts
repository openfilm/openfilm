/**
 * Which workbench a project shows, remembered on this computer. Beside the app's chat, each conversation has its own
 * (the workbenches open in its tabs and the one in front, as it was left there: components/DesktopWorkbenchTabs and
 * shell/workbenches); a conversation that has none yet starts on the project's own, the one it was made to start on
 * (a project started on the canvas) or, without the chat, the last chosen in its window. None remembered: the
 * workbench its manifest says a project opens on (lib/work-modes startOf).
 */
import * as React from 'react';
import { studioHost } from './host';

const key = (projectId: string, conversation?: string | null) => `openfilm.workbench:${projectId}${conversation ? `:${conversation}` : ''}`;

/** The workbench last shown with the conversation `conversation` of the project (none: the project's own); null: none remembered. */
export function lastWorkbench(projectId: string, conversation?: string | null): string | null {
  try {
    if (conversation) {
      const saved = localStorage.getItem(key(projectId, conversation));
      if (saved) return saved;
    }
    return localStorage.getItem(key(projectId)) || null;
  } catch { /* this window can still select a workbench without storage */ }
  return null;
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
