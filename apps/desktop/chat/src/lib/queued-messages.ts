/**
 * Messages written in a conversation while a turn of it runs: none stops that turn. Each waits for the turn before it to
 * end and is then sent, in order, as a turn of its own (a person, 2026-12-05: they asked OpenFilm to change A, then B,
 * and A stopped when B began). Stopping is Stop's alone (or Esc), and the person may send one at once, stopping the
 * turn, or take one back. A turn that ends stopped or failed holds the conversation's rest: they wait for the person,
 * not sent into what went wrong. Another conversation's turns run beside it all along (Studio's journal tells whose
 * each write is).
 *
 * Kept by project for as long as the app runs (a project's chat is made again as it is opened): one in a project not
 * shown waits there until it is opened again.
 */

export interface Queued<T> {
  /** the message's own id (its turn's, once sent) */
  id: string;
  conversation: string;
  item: T;
}

export interface MessageQueue<T> {
  add(project: string, conversation: string, id: string, item: T): void;
  list(project: string): readonly Queued<T>[];
  /** one taken out (sent at once, or back in the composer): null when it went already */
  remove(project: string, id: string): Queued<T> | null;
  /**
   * A turn of the conversation ended: stopped or failed, its waiting messages are held, unless another turn of it runs
   * already (one sent at once in its place).
   */
  ended(project: string, conversation: string, how: 'done' | 'stopped' | 'failed', othersRunning: boolean): void;
  held(project: string, conversation: string): boolean;
  /** the person sent there again: what waits goes on in order */
  release(project: string, conversation: string): void;
  /** the first of each conversation free to go (no turn of it running, not held), taken out to be sent */
  takeReady(project: string, busy: ReadonlySet<string>): Queued<T>[];
  /** a number that changes with every change (for useSyncExternalStore) */
  version(): number;
  subscribe(listener: () => void): () => void;
}

export function messageQueue<T>(): MessageQueue<T> {
  const lists = new Map<string, Queued<T>[]>();
  const holds = new Map<string, Set<string>>();
  const listeners = new Set<() => void>();
  let changes = 0;
  const changed = () => { changes += 1; for (const l of [...listeners]) l(); };
  const of = (project: string) => lists.get(project) ?? [];
  const heldOf = (project: string) => holds.get(project) ?? new Set<string>();
  return {
    add(project, conversation, id, item) {
      lists.set(project, [...of(project), { id, conversation, item }]);
      changed();
    },
    list: (project) => of(project),
    remove(project, id) {
      const list = of(project);
      const found = list.find((q) => q.id === id) ?? null;
      if (!found) return null;
      lists.set(project, list.filter((q) => q !== found));
      changed();
      return found;
    },
    ended(project, conversation, how, othersRunning) {
      if (how === 'done' || othersRunning || !of(project).some((q) => q.conversation === conversation)) return;
      const set = heldOf(project);
      if (set.has(conversation)) return;
      holds.set(project, new Set(set).add(conversation));
      changed();
    },
    held: (project, conversation) => heldOf(project).has(conversation),
    release(project, conversation) {
      const set = heldOf(project);
      if (!set.has(conversation)) return;
      const next = new Set(set);
      next.delete(conversation);
      holds.set(project, next);
      changed();
    },
    takeReady(project, busy) {
      const list = of(project);
      const held = heldOf(project);
      const taken: Queued<T>[] = [];
      const seen = new Set<string>();
      for (const q of list) {
        if (seen.has(q.conversation)) continue;
        seen.add(q.conversation);
        if (!busy.has(q.conversation) && !held.has(q.conversation)) taken.push(q);
      }
      if (!taken.length) return taken;
      lists.set(project, list.filter((q) => !taken.includes(q)));
      changed();
      return taken;
    },
    version: () => changes,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

/** A message's words as the queue shows them: a reference by its name, its link left out. */
export function queuedWords(instruction: string): string {
  return instruction.replace(/\[\d+: ([^\]]*)\](\([^)]*\))?/g, '$1').replace(/\s+/g, ' ').trim();
}
