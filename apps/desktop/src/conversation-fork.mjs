/**
 * A conversation forked: a new one holding what was said in it so far, its own from then on. Its turns are copies
 * with ids of their own (each remembering the one it was copied from, `forkOf`), and it has none of the first one's
 * agent sessions: its next message tells its agent what was said (chat lib/conversation-so-far). A turn still being
 * worked on is not copied. Used by the chat (its project open) and by the app (on disk, src/chat-store.mjs).
 */

/** a turn the agent is still on */
const ACTIVE = new Set(['generating', 'failing', 'canceling']);
/** what a fork keeps of the first one: its agent and the options it used it with, its workbench */
const KEPT = ['agent', 'agentPrefs', 'workbench'];

/**
 * @template {{ id: string; title?: string }} S
 * @template {{ turn: { id: string; sessionId?: string; status?: unknown; forkOf?: string; unsent?: object }; items: unknown[] }} T
 * @param {S} session the conversation forked
 * @param {readonly T[]} turns its project's turns (those of other conversations are left)
 * @param {{ id: string; title: string; now: string }} fork the new conversation's id and title, and the time
 * @returns {{ session: Partial<S> & { id: string; title: string; createdAt: string; updatedAt: string; turns: number; forkedFrom: string }; turns: T[] }}
 */
export function forkConversation(session, turns, { id, title, now }) {
  const mark = id.slice(-8);
  const copied = turns
    .filter((entry) => entry?.turn?.sessionId === session.id && !ACTIVE.has(String(entry.turn.status)))
    .map((entry) => {
      const identity = { id: `${String(entry.turn.id).slice(0, 100)}-f${mark}`, sessionId: id };
      const { turn } = entry;
      return /** @type {T} */ ({ ...entry, turn: {
        ...turn, ...identity, forkOf: turn.forkOf ?? turn.id,
        ...(turn.unsent ? { unsent: { ...turn.unsent, ...identity } } : {}),
      } });
    });
  /** @type {Record<string, unknown>} */
  const from = /** @type {never} */ (session);
  const item = /** @type {Partial<S> & { id: string; title: string; createdAt: string; updatedAt: string; turns: number; forkedFrom: string }} */ ({
    ...Object.fromEntries(KEPT.filter((key) => from[key] !== undefined).map((key) => [key, from[key]])),
    id, title, createdAt: now, updatedAt: now, turns: copied.length, forkedFrom: session.id,
  });
  return { session: item, turns: copied };
}

/** A fork's title: the first one's, marked (`words`: "{title} (fork)" in the person's language). */
export const forkTitle = (title, words) => words.replace('{title}', String(title || '').trim()).trim();
