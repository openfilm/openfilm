// @ts-check
/**
 * What Studio read of the Community kept on this computer from one run to the next, in its shared home's cache: how
 * many like, comment on and play each entry (community-share socialCounts), how many use each item (community-stats),
 * and the makers' pages it showed (community-share readPublicProfile). Its index is kept so already (examples.mjs).
 *
 * As a video site's app shows its last feed at once: opened as Studio starts, before the service answers (or with no
 * connection at all), the Community shows what was read last, and each is read again behind and kept anew. Studio's
 * first reads of the service after it starts waited for a connection (behind a proxy 1.1–1.6 s to open, 2026-12-11),
 * and with none a card showed no counts and a maker's byline no name.
 *
 *   keptJson(file)  { read(): what was kept (null: nothing, or not readable), write(value): kept a moment later (the
 *                   last given; written whole, then put in place, so a file is never half written),
 *                   flush(): written now (as Studio closes) }
 */
import { readFileSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/** Writes after a read wait this long, so reads close together write once. */
const WRITE_AFTER_MS = 2000;

/** @param {string} file */
export function keptJson(file) {
  /** @type {NodeJS.Timeout | null} */
  let timer = null;
  /** @type {{ value: unknown } | null} */
  let waiting = null;
  /** @type {Promise<void>} */
  let writing = Promise.resolve();
  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    const next = waiting;
    waiting = null;
    if (next) {
      writing = writing.then(async () => {
        await mkdir(dirname(file), { recursive: true });
        const part = `${file}.${process.pid}.part`;
        await writeFile(part, JSON.stringify(next.value));
        await rename(part, file);
      }).catch(() => { /* not kept this time: read again next run */ });
    }
    return writing;
  };
  return {
    read() {
      try { return /** @type {unknown} */ (JSON.parse(readFileSync(file, 'utf8'))); } catch { return null; }
    },
    /** @param {unknown} value */
    write(value) {
      waiting = { value };
      if (timer) return;
      timer = setTimeout(() => { void flush(); }, WRITE_AFTER_MS);
      timer.unref?.();
    },
    flush,
  };
}
