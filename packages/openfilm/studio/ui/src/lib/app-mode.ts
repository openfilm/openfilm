/**
 * The app's two modes, switched at the top of the sidebar at any time. Chat: say what film is wanted, watch it, say what
 * to change. A project is laid out as in Studio, the conversation beside the work, but the work is one workbench alone,
 * that of the plugin whose manifest says `chat`, with no tabs. Studio: the editors. The conversation is the same in both
 * (River, 2026-12-30: nothing told in fewer words in Chat). The rest of the app is the same in both, the sidebar's places, the
 * page a film is begun on and the library too (River, 2026-12-24), and so are the projects, their films and their
 * conversations: switching changes what is shown of them, never them.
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

/** Whether the app was used on this computer before (true where that can not be told); only at the page's start can it be told. */
export function usedBefore(): boolean {
  try { return localStorage.getItem(USED_KEY) !== null; } catch { return true; }
}

const store = kept<AppMode | null>(MODE_KEY, parseMode, (mode) => mode ?? '');
/* settled as the page starts, before anything else it keeps says the app was used */
function settled(): AppMode {
  const now = store.get();
  if (now) return now;
  const first = firstMode(usedBefore());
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
