/**
 * Pages of several projects kept in the window at once (lib/navigate keepPages: a project's timelines, so going from
 * one to another is instant). The one in front is shown and is the page's: it tells the app what it
 * shows, takes the app's commands, keys and the shell's registrations. The others are drawn behind it, inert, still up
 * to date with their files, and tell nothing until they come to the front again.
 *
 * Which one is in front: for the shell's own components (FrontContext, from ProjectFrame) and for the workbenches'
 * React roots of their own (usePageInFront: Cut's editor, a plugin's element), whose state lives on behind.
 */
import * as React from 'react';

let front: string | null = null;
const told = new Set<() => void>();

/** The project whose page is in front (null: no page has said, a page alone is in front). */
export const pageFront = {
  get: (): string | null => front,
  set(id: string | null): void {
    if (id === front) return;
    front = id;
    for (const listener of [...told]) listener();
  },
  subscribe(listener: () => void): () => void {
    told.add(listener);
    return () => { told.delete(listener); };
  },
};

/** Whether the page of `projectId` is the one in front (true while no page says otherwise). */
export function pageInFront(projectId: string): boolean {
  return front === null || front === projectId;
}

/**
 * The conversation of the app's chat in front, in the page in front (undefined: none has said).
 *
 * The elements laid out among the panels (Cut's) are one for each conversation, and those of the last few shown are
 * kept behind the one in front as a browser keeps its tabs (shell/workbenches AmongPanes): going back to one shows it
 * as it was, at once, not made again. One kept behind is no more in front than a page behind is.
 */
let conversationFront: string | null | undefined;

export const conversationInFront = {
  get: (): string | null | undefined => conversationFront,
  set(conversation: string | null | undefined): void {
    if (conversation === conversationFront) return;
    conversationFront = conversation;
    for (const listener of [...told]) listener();
  },
};

/**
 * The conversation an element's own React root is for (its `conversation` attribute), around what it draws: in it,
 * usePageInFront says whether that conversation's element is the one in front too. Outside one (undefined), only the
 * page counts.
 */
export const ConversationScope = React.createContext<string | null | undefined>(undefined);

/** Whether the page of `projectId` is the one in front, drawn again when that changes; in a ConversationScope, and its
 * conversation the one in front. */
export function usePageInFront(projectId: string): boolean {
  const conversation = React.useContext(ConversationScope);
  return React.useSyncExternalStore(pageFront.subscribe, () => pageInFront(projectId)
    && (conversation === undefined || conversationFront === undefined || conversationFront === conversation));
}

/** The shell's, inside a project's frame: whether that frame is the page in front. */
export const FrontContext = React.createContext(true);
