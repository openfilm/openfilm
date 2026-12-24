/**
 * From the Library, or a page of the Community, to the agent.
 *
 * What is for a film not begun yet, handed to the page where one is (components/chat-home): the files, held there as if
 * they had been dropped on it, and what else was picked (a song, a look) said in its sentence. Taken once, as that page
 * comes up.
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
