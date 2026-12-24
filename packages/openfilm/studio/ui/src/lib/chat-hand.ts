/**
 * From the Library to the agent.
 *
 * What was picked in the Library for a film not begun yet, handed to Chat's home (components/chat-home): the files,
 * held there as if they had been dropped on it, and what else was picked (a song, a look) said in its sentence. Taken
 * once, as the home comes up.
 */
import type { HeldFile } from './held-files';

export interface Handed { files: readonly HeldFile[]; words: string }

let handed: Handed | null = null;
export const handToChat = (next: Handed): void => { handed = next; };
export function takeHanded(): Handed | null {
  const next = handed;
  handed = null;
  return next;
}

/* Studio has no such home: with no project open it has a chat of its own, which the window's header opens (shell/top-bar) */
let opener: (() => void) | null = null;
export function opensNewChat(open: () => void): () => void {
  opener = open;
  return () => { if (opener === open) opener = null; };
}
export const newChat = (): void => opener?.();
