/**
 * From the Library, or a page of the Community, to the agent.
 *
 * What is for a film not begun yet, handed to the page where one is (components/chat-home): the files, held there as if
 * they had been dropped on it, what else was picked (a song, a look) said in its sentence, and the tool it is to be made
 * with, picked there. Taken once, as that page comes up, or at once where it is in front already.
 */
import type { HeldFile } from './held-files';
import type { ThingId } from './home-page';

/** `uses`: the tool, and how it is to look where one of its looks was picked. */
export interface Handed { files: readonly HeldFile[]; words: string; uses?: { id: ThingId; look?: string | undefined } }

let handed: Handed | null = null;
const waits = new Set<() => void>();
export const handToChat = (next: Handed): void => { handed = next; for (const tell of [...waits]) tell(); };
/** Told as something is handed over while the page is in front. */
export const onHanded = (tell: () => void): (() => void) => { waits.add(tell); return () => { waits.delete(tell); }; };
export function takeHanded(): Handed | null {
  const next = handed;
  handed = null;
  return next;
}
