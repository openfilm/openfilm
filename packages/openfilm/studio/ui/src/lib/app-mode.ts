/**
 * The app's two modes, switched at the top of the sidebar at any time. Chat: say what film is wanted, watch it, say what
 * to change. Its home starts a film (components/chat-home), and a project shows the film beside the conversation and
 * nothing to edit it with: the workbench of the plugin whose manifest says `chat`. Studio: the editors. The projects,
 * their films and their conversations are the same in both: switching changes what is shown of them, never them.
 *
 * One for the whole app, kept in browser storage: every tab goes with the one it was switched in. Never switched,
 * someone new starts in Chat, and someone who used the app before stays where they were, in Studio. Only the app has
 * the two: Studio in a browser has no conversations to say it in, and an editor's own window shows that editor alone.
 */
import * as React from 'react';
import { studioHost } from './host.ts';
import { dockFirst } from './hover-open.ts';
import { useChatWorkbench, usePluginsKnown, type Plugin } from './plugins.ts';
import { kept } from './sidebar-state.ts';
import { ownWindow } from './workbench-windows.ts';

export type AppMode = 'chat' | 'studio';

const MODE_KEY = 'openfilm.mode';
/* what the page keeps of the plugins at every launch (lib/plugins): there, the app was used before */
const USED_KEY = 'openfilm.plugins';

export const parseMode = (raw: string | null): AppMode | null => (raw === 'chat' || raw === 'studio' ? raw : null);
/** The mode of one who never switched: Chat for someone new, Studio for someone who used the app before. */
export const firstMode = (usedBefore: boolean): AppMode => (usedBefore ? 'studio' : 'chat');

const store = kept<AppMode | null>(MODE_KEY, parseMode, (mode) => mode ?? '');
/* settled as the page starts, before anything else it keeps says the app was used */
function settled(): AppMode {
  const now = store.get();
  if (now) return now;
  let used = true;
  try { used = localStorage.getItem(USED_KEY) !== null; } catch { /* no storage: as it was before there were two */ }
  const first = firstMode(used);
  if (first === 'chat') dockFirst();
  store.set(first);
  return first;
}

/** Whether this window has the two modes at all. */
const hasModes = (): boolean => Boolean(studioHost?.conversations) && !ownWindow();
const oneMode = (): AppMode => 'studio';

export const setAppMode = (mode: AppMode): void => {
  if (settled() === mode) return;
  if (mode === 'chat') dockFirst();
  store.set(mode);
};

/** Whether the window is in Chat just now, for what is said outside a component. */
export const inChat = (): boolean => hasModes() && settled() === 'chat';

/** The workbench Chat shows of a project in this window, whichever mode it is in; null: there is no Chat here. */
export function useChatHere(): Plugin | null {
  const plugin = useChatWorkbench();
  return hasModes() ? plugin : null;
}

/** The mode, and whether there are two to switch between. Chat needs its workbench on: while it is off, this is Studio. */
export function useAppMode(): { mode: AppMode; both: boolean } {
  /* where there is one mode nothing is settled or kept: no sidebar to dock */
  const chosen = React.useSyncExternalStore(store.subscribe, hasModes() ? settled : oneMode);
  const chat = useChatWorkbench();
  /* nothing known of the plugins yet (the app's first launch): as chosen, so its first page is the one it stays on */
  const known = usePluginsKnown();
  const both = hasModes() && (chat != null || !known);
  return { mode: both ? chosen : 'studio', both };
}
