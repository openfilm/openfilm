// @ts-check
/**
 * Writing a file whole or not at all: the bytes go to a sibling with a name of its own (random, so two writes at once
 * never share one), which is then renamed over the file. On Windows a rename onto a file someone else has open
 * (Defender, the search indexer, OneDrive, an editor) fails for a moment with EPERM, EBUSY or EACCES: it is tried
 * again a few times, as graceful-fs does.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';

const BUSY = new Set(['EPERM', 'EBUSY', 'EACCES']);

/** A name beside `path` for the bytes on their way to it. */
export const tempPath = (/** @type {string} */ path) => `${path}.${randomBytes(6).toString('hex')}.tmp`;

/** A file operation retried for about five seconds while a Windows sharing violation is transient. */
export async function whenFree(/** @type {() => Promise<void> | void} */ operation) {
  for (let attempt = 0; ; attempt++) {
    try { return await operation(); }
    catch (e) {
      const code = /** @type {NodeJS.ErrnoException} */ (e).code ?? '';
      if (process.platform !== 'win32' || !BUSY.has(code) || attempt >= 8) throw e;
      await new Promise((done) => setTimeout(done, 20 * 2 ** attempt));
    }
  }
}

/**
 * Who is told of Studio's own writes (turn-journal.mjs, while an agent's turns run in a project): each file about to
 * be put in place, with its bytes, so the change the folder's watch then sees is known as Studio's, the person's, and
 * never taken for an agent's. `follows`: the write finishes someone else's (the film library's merge of an agent's
 * write with the person's edits), so it is theirs. `session`: the write is made for an agent's request, the
 * conversation of the app's it is in (`writingFor`), so it is that conversation's turn's. `placed`, once it is in place
 * (a file no watch follows, a plugin's state in Studio's folder, is looked at then). Every write of Studio's to a
 * project's files comes through here, and every write of a plugin's server code made with this module (`writeAtomic`
 * of `openfilm/plugin-server`): in the plugin host (plugin-host-main.mjs) it tells Studio of it before it is put in
 * place (`wrote` there answers once Studio has it), as Studio's own are (toldWrite, toldPlaced).
 * @typedef {{ wants: (path: string) => boolean, wrote: (path: string, bytes: Buffer | null, o: { follows: boolean, session?: string }) => void | Promise<void>, placed?: (path: string) => void | Promise<void> }} WritesTold
 */
/** @type {WritesTold | null} */
let writes = null;
/** @param {WritesTold | null} next */
export function tellWrites(next) { writes = next; }
/**
 * A write a plugin's program is about to put in place, told as Studio's own are (program-studio.mjs `wrote`): whether
 * it was wanted (a turn runs in its project). @param {string} path @param {Buffer | null} bytes
 * @param {{ follows: boolean, session?: string }} o
 */
export async function toldWrite(path, bytes, o) {
  if (!writes?.wants(path)) return false;
  await writes.wrote(path, bytes, o);
  return true;
}
/** A program's write in place (program-studio.mjs `placed`), as Studio's own. @param {string} path */
export async function toldPlaced(path) { if (writes?.wants(path)) await writes.placed?.(path); }

/**
 * Whom the writes made while a request is answered are for: an agent's conversation, when the request says it came
 * from one (server.mjs, `x-openfilm-session`, which `openfilm` sends when an agent of the app's runs it). Carried
 * through everything the request awaits, so a write deep in a plugin's route is known as that conversation's.
 * @type {AsyncLocalStorage<{ session: string }>}
 */
const writer = new AsyncLocalStorage();
/** @template T @param {string | null | undefined} session @param {() => T} run @returns {T} */
export const writingFor = (session, run) => (session ? writer.run({ session }, run) : run());
/** The conversation the request being answered came from (writingFor), if any. */
export const writingSession = () => writer.getStore()?.session;

/** @type {Set<(path: string) => void>} */
const watchers = new Set();
/**
 * Each file written through here from now on, by its path, as it is put in place: how `openfilm` tells Studio which
 * files an action of an agent's wrote (src/actions.mjs), in a process that is not Studio. Returns the stop.
 * @param {(path: string) => void} each
 */
export function noteWrites(each) { watchers.add(each); return () => { watchers.delete(each); }; }

/**
 * Rename `from` over `to`, trying again while Windows says the file is busy. `follows`: this write finishes someone
 * else's (see `writes`).
 * Set metadataOnly for streamed binary files. The journal needs their paths, not a copy of the bytes.
 * @param {string} from @param {string} to @param {{ follows?: boolean, metadataOnly?: boolean }} [o]
 */
export async function replaceFile(from, to, { follows = false, metadataOnly = false } = {}) {
  const told = writes?.wants(to) ? writes : null;
  const session = writer.getStore()?.session;
  if (told) await told.wrote(to, metadataOnly ? null : await readFile(from).catch(() => null), { follows, ...(session ? { session } : {}) });
  await whenFree(() => rename(from, to));
  for (const each of watchers) each(to);
  await told?.placed?.(to);
}

/** Remove a staging file or folder with the same bounded wait as publishing it. */
export const removeFile = (/** @type {string} */ path, /** @type {import('node:fs').RmOptions} */ options) => whenFree(() => rm(path, options));

/**
 * Write `data` to `path` atomically.
 * @param {string} path @param {string | Uint8Array} data @param {import('node:fs').WriteFileOptions} [options]
 */
export async function writeAtomic(path, data, options) {
  const tmp = tempPath(path);
  try {
    await writeFile(tmp, data, options);
    await replaceFile(tmp, path);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
}
