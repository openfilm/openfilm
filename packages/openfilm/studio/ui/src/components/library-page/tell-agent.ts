import { handToChat } from '@/lib/chat-hand';
import type { HeldFile } from '@/lib/held-files';
import { studioHost } from '@/lib/host';
import { sideHistory } from '@/lib/side-history';
import type { Desk } from './desk';
import { hush } from './listen';

/**
 * Words for the agent, written where one talks to it, for the person to finish and send: in the chat of the project
 * open; with none, or for something new of its own (`anew`), where a film is begun (components/chat-home). `files`: what
 * the words are about, held there as if dropped on it; in a chat where they are is said.
 */
export function tellAgent(desk: Pick<Desk, 'projectId'>, words: string, anew = false, files: readonly HeldFile[] = []): void {
  hush();
  if (anew || !desk.projectId) { handToChat({ files, words }); sideHistory.open({ page: 'home' }); return; }
  sideHistory.leave();
  studioHost?.ask?.({ text: [words.trim(), ...files.map((file) => file.path)].filter(Boolean).join('\n'), refs: [] });
}
