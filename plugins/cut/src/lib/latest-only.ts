/**
 * What follows a hand (a slider's preview on the picture) done one at a time, the last asked always done: those asked
 * while one is on its way are skipped but for the last. `drop`: the one still waiting is not wanted any more.
 */
export function latestOnly<T>(run: (value: T) => Promise<unknown> | undefined): { ask: (value: T) => void; drop: () => void } {
  let next: { value: T } | null = null;
  let running = false;
  return {
    ask(value) {
      next = { value };
      if (running) return;
      running = true;
      void (async () => {
        while (next) {
          const { value: now } = next;
          next = null;
          try { await run(now); } catch { /* the next one is still done */ }
        }
        running = false;
      })();
    },
    drop() { next = null; },
  };
}
