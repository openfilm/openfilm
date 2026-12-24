/**
 * A list the service keeps, shown and changed here: what is starred, what was added to the Library. A change is shown
 * at once, and the service is told of the change alone, so what another window changed meanwhile stays. What was asked
 * for before a change says how it was before that: it is not shown, and the list is read once more when all is told.
 */
export interface KeptList {
  /** As it is shown; null until something is known of it. */
  now(): readonly string[] | null;
  /** Reads it anew; while a change is on its way, as soon as that has arrived. */
  read(): Promise<void>;
  /** Reads it unless it was read before, or is being read. */
  first(): void;
  /** Puts these in it (`on`), or takes them out; done once the service knows. */
  change(ids: readonly string[], on: boolean): Promise<void>;
  subscribe(told: () => void): () => void;
}

/** `read` and `tell` answer with the whole list as the service has it, null when it did not say. */
export function keptList(service: {
  read(): Promise<readonly string[] | null>;
  tell(ids: readonly string[], on: boolean): Promise<readonly string[] | null>;
}): KeptList {
  let list: readonly string[] | null = null;
  let known = false, reading = false, again = false;
  /* changes on their way to the service, and how many have arrived there */
  let telling = 0, told = 0;
  const listeners = new Set<() => void>();
  const show = (next: readonly string[]) => {
    if (list && next.length === list.length && next.every((id, i) => id === list![i])) return;
    list = next;
    for (const fn of listeners) fn();
  };

  async function read(): Promise<void> {
    if (reading || telling) { again = true; return; }
    reading = true;
    again = false;
    const before = told;
    const ids = await service.read().catch(() => null);
    reading = false;
    if (telling || told !== before) again = true;
    else if (ids) { known = true; show(ids); }
    if (again && !telling) await read();
  }

  return {
    now: () => list,
    read,
    first: () => { if (!known && !reading) void read(); },
    async change(ids, on) {
      const had = list ?? [];
      show(on ? [...had, ...ids.filter((id) => !had.includes(id))] : had.filter((id) => !ids.includes(id)));
      const alone = !telling, before = told;
      telling += 1;
      let answer: readonly string[] | null = null;
      try { answer = await service.tell(ids, on); } finally {
        telling -= 1;
        told += 1;
        /* of several at once none knows of all the others */
        if (answer && alone && told === before + 1) { known = true; show(answer); if (again && !reading) void read(); }
        else if (!telling && !reading) void read();
      }
    },
    subscribe: (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
  };
}
