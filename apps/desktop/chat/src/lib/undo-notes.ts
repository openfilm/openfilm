/**
 * What an agent is told, with its next message in a conversation, of its own turns the person took back there: its
 * last turns undone (out of the chat, what they changed in the files back as it was) and an earlier turn's changes
 * undone (those files back as the turn found them). Told to the agent whose turns they were and to no other, which
 * never had them: once a turn is undone the conversation may go on with another agent (lib/conversation-agent), and the
 * one that had it is told when it is next sent a message there. Kept while the app is open.
 */

interface Waiting {
  /** its last turns undone, one by one */
  undone: number;
  /** its earlier turns whose changes were undone, and the files they changed, each named once */
  reverted: number;
  files: string[];
}

export interface UndoNotes {
  /** `agent`'s turn, the conversation's last, undone */
  undone(conversation: string, agent: string): void;
  /** what an earlier turn of `agent`'s changed in `files` undone, the turn kept */
  reverted(conversation: string, agent: string, files: readonly string[]): void;
  /** what `agent` is told with its next message in `conversation` ('' when nothing), and `told`, to call as that
      message leaves: one that does not leaves it for the next */
  note(conversation: string, agent: string): { text: string; told: () => void };
}

export function undoNotes(): UndoNotes {
  const waiting = new Map<string, Waiting>();
  const keyOf = (conversation: string, agent: string): string => JSON.stringify([conversation, agent]);
  const of = (conversation: string, agent: string): Waiting => {
    const key = keyOf(conversation, agent);
    const found = waiting.get(key) ?? { undone: 0, reverted: 0, files: [] };
    waiting.set(key, found);
    return found;
  };
  return {
    undone(conversation, agent) { of(conversation, agent).undone += 1; },
    reverted(conversation, agent, files) {
      const found = of(conversation, agent);
      found.reverted += 1;
      for (const file of files) if (!found.files.includes(file)) found.files.push(file);
    },
    note(conversation, agent) {
      const key = keyOf(conversation, agent);
      const say = () => {
        const found = waiting.get(key);
        return found ? undoneText(found.undone) + revertedText(found.reverted, found.files) : '';
      };
      const text = say();
      /* another undone since it was read: told with the message after */
      return { text, told: () => { if (say() === text) waiting.delete(key); } };
    },
  };
}

function undoneText(turns: number): string {
  if (!turns) return '';
  return turns === 1
    ? '\n\n<studio_note>The person undid your last turn: what it changed in the project\'s files is back as it was before it (changes made since, by the person or anyone, kept), and its message is out of the chat.</studio_note>'
    : `\n\n<studio_note>The person undid your last ${turns} turns: what they changed in the project's files is back as it was before them (changes made since, by the person or anyone, kept), and their messages are out of the chat.</studio_note>`;
}

function revertedText(turns: number, files: readonly string[]): string {
  if (!turns) return '';
  const named = files.length ? ` (${files.slice(0, 8).join(', ')}${files.length > 8 ? ', …' : ''})` : '';
  return turns === 1
    ? `\n\n<studio_note>The person undid what an earlier turn of yours changed in the project's files${named}: they are back as that turn found them, with what changed since kept. Read them again before you change them.</studio_note>`
    : `\n\n<studio_note>The person undid what ${turns} earlier turns of yours changed in the project's files${named}: they are back as those turns found them, with what changed since kept. Read them again before you change them.</studio_note>`;
}
