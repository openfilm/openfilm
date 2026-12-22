// @ts-check
/** Compatibility copies for Studio's frame browser share a single lane across all
 * projects. Let a requested frame go ahead of waiting project cards between files.
 * Exports have their own workers and cancellation. */
export class PreviewCopies {
  #life = new AbortController();
  /** @type {Array<() => void>} */
  #frames = [];
  /** @type {Array<() => void>} */
  #cards = [];
  /** @type {Promise<void> | null} */
  #active = null;

  get signal() { return this.#life.signal; }

  /** @param {boolean} card @param {(signal: AbortSignal) => Promise<void>} copy @returns {Promise<void>} */
  run(card, copy) {
    const signal = this.signal;
    return new Promise((resolve, reject) => {
      signal.throwIfAborted();
      const start = () => {
        if (signal.aborted) { reject(signal.reason); return; }
        this.#active = Promise.resolve().then(async () => {
          signal.throwIfAborted();
          await copy(signal);
          signal.throwIfAborted();
        }).then(resolve, reject).finally(() => {
          this.#active = null;
          (this.#frames.shift() ?? this.#cards.shift())?.();
        });
      };
      if (this.#active) (card ? this.#cards : this.#frames).push(start);
      else start();
    });
  }

  async close() {
    this.#life.abort();
    // Reject queued requests without opening pages or starting subprocesses.
    for (const start of [...this.#frames.splice(0), ...this.#cards.splice(0)]) start();
    await this.#active;
  }
}
