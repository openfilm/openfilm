import { handToChat, newChat } from '@/lib/chat-hand';
import type { HeldFile } from '@/lib/held-files';
import { studioHost } from '@/lib/host';
import { sideHistory } from '@/lib/side-history';
import type { Desk } from './desk';
import { hush } from './listen';

/**
 * Words for the agent, written where one talks to it, for the person to finish and send: in the chat of the project
 * open; with none, or for something new of its own (`anew`), on Chat's home, in Studio in the chat it has there.
 * `files`: what the words are about, held on Chat's home as if dropped there; in Studio where they are is said.
 */
export function tellAgent(desk: Pick<Desk, 'chat' | 'projectId'>, words: string, anew = false, files: readonly HeldFile[] = []): void {
  hush();
  if (desk.chat && (anew || !desk.projectId)) { handToChat({ files, words }); sideHistory.open({ page: 'home' }); return; }
  if (desk.projectId) sideHistory.leave(); else newChat();
  studioHost?.ask?.({ text: [words.trim(), ...files.map((file) => file.path)].filter(Boolean).join('\n'), refs: [] });
}
