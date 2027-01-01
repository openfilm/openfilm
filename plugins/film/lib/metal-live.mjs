// @ts-check
// Pages taken by the compositor while a browser draws them. A window of the app's own browser puts each picture in memory
// that both of them see (openfilm/kernel/macos-pages), and a line on the compositor's input says where it is: no picture
// is ever a file, or passes through here.
import { encoderWait } from './encoder-wait.mjs';
import { pageRead } from './page-read.mjs';

/** The most pixels a side the compositor takes. */
const MOST = 4096;

/**
 * What draws a part's pages: `tab` is set to one frame after another, and each is told `to`. `error`: what the tab
 * failed at, which no other encoder would mend.
 * @typedef {{ tab: import('./host.mjs').FilmPage, draw: (to: Frames) => Promise<void>, error?: unknown }} Live
 * Each frame in turn: the tab's picture as it is now, the one before it again, or none. `warm`: one no frame shows.
 * @typedef {{ warm: () => Promise<void>, picture: () => Promise<void>, same: () => void, none: () => void }} Frames
 */

/** Whether a tab's pictures can be taken so. @param {import('./host.mjs').FilmPage} tab */
export function handsOver(tab) {
  const size = tab.context.unseen?.size();
  return !!size && Math.max(size.width, size.height) <= MOST;
}

/**
 * One go at a part's pages, for one compositor: `memory` is what its job says of them, `run` draws them and says each on
 * its input, `through` is told of every frame it is done with, `stop` that it has ended.
 * @param {Live} live @param {{ signal?: AbortSignal, timeoutMs?: number, alive: { at: number } }} how
 */
export async function pageStream(live, { signal, timeoutMs, alive }) {
  const { tab } = live;
  const unseen = /** @type {import('openfilm/kernel/macos-pages').Unseen} */ (tab.context.unseen);
  const { width, height } = unseen.size();
  /* the compositor holds three frames at once, and the next is drawn beside them */
  const slots = width * height > 3e6 ? 4 : 5;
  const room = await unseen.room(slots);
  /** How many frames still to come out show each picture. @type {number[]} */
  const uses = Array(slots).fill(0);
  /** The picture of each of those frames, in their order; -1, none. @type {number[]} */
  const shown = [];
  let last = -1;
  /** @type {Error | null} */
  let over = null;
  let wake = () => {};
  const free = async () => {
    for (;;) {
      if (over) throw over;
      const slot = uses.findIndex((n, i) => !n && i !== last);
      if (slot >= 0) return slot;
      try { await encoderWait(new Promise((r) => { wake = () => r(undefined); }), { signal, timeoutMs, alive }); }
      catch (error) { throw over ??= /** @type {Error} */ (error); }
    }
  };
  return {
    memory: room.memory,
    through() {
      const slot = shown.shift() ?? -1;
      if (slot >= 0) uses[slot]--;
      wake();
    },
    stop(/** @type {Error} */ error) { over ??= error; wake(); },
    async run(/** @type {import('node:stream').Writable} */ input) {
      const say = (/** @type {string} */ word, /** @type {number} */ slot) => {
        if (over) throw over;
        shown.push(slot);
        if (slot >= 0) uses[slot]++;
        last = slot;
        input.write(`${word}\n`);
      };
      const take = async () => {
        const slot = await free();
        await pageRead(tab.picture(() => room.take(slot)), signal);
        return slot;
      };
      try {
        await live.draw({
          async warm() { await take(); },
          async picture() { const slot = await take(); say(String(slot), slot); },
          same() { if (last < 0) say('-', -1); else say('=', last); },
          none() { say('-', -1); },
        });
      } catch (error) {
        // The overlay wraps errors from its frame sink. Preserve the original
        // encoder exit so it cannot be mistaken for an unsupported HTML page.
        if (over && error instanceof Error && error.cause === over) throw over;
        if (error !== over) live.error = error;
        throw error;
      }
      input.end();
    },
    /** Its name, should no compositor have come for it. */
    close: () => room.forget(),
  };
}
