// @ts-check
/**
 * The room files take on disk, for Settings (studio/server/storage.mjs) and the doctor's report (doctor.mjs) to say the
 * same of a folder. Read without holding the event loop: both run inside Studio, and a library on a network drive or a
 * cold disk would hold the whole app for seconds.
 */
import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';

/** What a file takes on disk: its size, or its blocks when they are a whole block or more fewer (a file with a hole in
    it, which the disk keeps unwritten: a copy of some parts of a long video, src/seekable.mjs asBigAs). Windows gives
    the blocks rounded down: a small file kept in the disk's own index (700 bytes) shows one block of 512, and has no
    hole. A file with none here (kept in iCloud alone) counts its size: it comes back to the disk once it is opened.
    @param {import('node:fs').Stats} info */
export const taken = (info) => (info.blocks > 0 && (info.blocks + 1) * 512 <= info.size ? info.blocks * 512 : info.size);

/** Whether this file was met before under another of its names. Its number is read whole: on Windows it can be past what
    a plain number holds, and two files would read as one. */
async function metBefore(/** @type {string} */ at, /** @type {Set<string>} */ seen) {
  const { dev, ino } = await lstat(at, { bigint: true });
  const file = `${dev}:${ino}`;
  if (seen.has(file)) return true;
  seen.add(file);
  return false;
}

/**
 * The bytes under `dir`, links not followed, given to `count` with each file's folders below it (`below` first) and its
 * name.
 *
 * A file of several names (hard links) takes its room once, where it is met first: a conversation keeps links to all of
 * a project's media for each of its last turns, to undo them (cache/turn-files), and 100 MB of footage read as 800 MB
 * more. `seen`: the files met, shared by walks that are to count a file once between them. `skip`: an entry of `dir`
 * itself left out.
 * @param {string} dir @param {(below: string[], bytes: number, name: string) => void} count
 * @param {{ below?: string[], seen?: Set<string>, skip?: string }} [o]
 */
export async function walkRoom(dir, count, { below = [], seen = new Set(), skip } = {}) {
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    if (entry.name === skip) continue;
    const at = join(dir, entry.name);
    if (entry.isDirectory()) { await walkRoom(at, count, { below: [...below, entry.name], seen }); continue; }
    try {
      const info = await lstat(at);
      if (info.nlink > 1 && await metBefore(at, seen)) continue;
      count(below, taken(info), entry.name);
    } catch { /* gone meanwhile */ }
  }
}
