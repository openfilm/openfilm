// @ts-check
/**
 * Writing a file whole or not at all: the bytes go to a sibling with a name of its own (random, so two writes at once
 * never share one), which is then renamed over the file. On Windows a rename onto a file someone else has open
 * (Defender, the search indexer, OneDrive, an editor) fails for a moment with EPERM, EBUSY or EACCES: it is tried
 * again a few times, as graceful-fs does.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { basename, dirname } from 'node:path';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { hostname } from 'node:os';
import { mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';

const BUSY = new Set(['EPERM', 'EBUSY', 'EACCES']);

/** A name beside `path` for the bytes on their way to it. */
export const tempPath = (/** @type {string} */ path) => beside(path, `.${randomBytes(6).toString('hex')}.tmp`);
/** `path` with `end` after it; of a very long name its beginning, as a disk takes names of 255 bytes. */
function beside(/** @type {string} */ path, /** @type {string} */ end) {
  const name = basename(path);
  return Buffer.byteLength(name) + end.length <= 255 ? path + end : path.slice(0, path.length - name.length) + [...name].slice(0, 50).join('') + end;
}

/**
 * The folder `path` made, and those over it, down from `within`, which has to be there: work still going on in a project
 * whose folder was moved away does not make it anew where it was. @param {string} within @param {string} path
 */
export async function folderIn(within, path) {
  if (path.length <= within.length) return;
  try { await mkdir(path); return; }
  catch (e) {
    const missing = /** @type {NodeJS.ErrnoException} */ (e).code === 'ENOENT';
    if (!missing && (await stat(path).catch(() => null))?.isDirectory()) return;
    if (!missing || dirname(path).length <= within.length) throw e;
  }
  await folderIn(within, dirname(path));
  await mkdir(path).catch(async (e) => { if (!(await stat(path).catch(() => null))?.isDirectory()) throw e; });
}

/**
 * A file operation retried for about five seconds while a Windows sharing violation is transient.
 * @template T @param {() => Promise<T> | T} operation @returns {Promise<T>}
 */
export async function whenFree(operation) {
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

/** Larger than this, what is written is footage, never a text a turn's changes are told apart in: not read to be told. */
const TOLD_MAX = 32 << 20;
const bytesOf = async (/** @type {string} */ path) => ((await stat(path).catch(() => null))?.size ?? 0) > TOLD_MAX ? null : readFile(path).catch(() => null);

/**
 * Rename `from` over `to`, trying again while Windows says the file is busy. `follows`: this write finishes someone
 * else's (see `writes`). A caller can check cancellation before each attempt, including Windows retries.
 * Set metadataOnly for streamed binary files. The journal only needs their paths.
 * @param {string} from @param {string} to @param {{ follows?: boolean, metadataOnly?: boolean, beforeRename?: () => void }} [o]
 */
export async function replaceFile(from, to, { follows = false, metadataOnly = false, beforeRename } = {}) {
  const told = writes?.wants(to) ? writes : null;
  const session = writer.getStore()?.session;
  if (told) await told.wrote(to, metadataOnly ? null : await bytesOf(from), { follows, ...(session ? { session } : {}) });
  await whenFree(() => { beforeRename?.(); return rename(from, to); });
  for (const each of watchers) each(to);
  await told?.placed?.(to);
}

/** A file of a project Studio is about to take away for the person, told as its writes are (see `writes`). @param {string} path */
export async function tellGone(path) {
  const session = writer.getStore()?.session;
  if (writes?.wants(path)) await writes.wrote(path, null, { follows: false, ...(session ? { session } : {}) });
}

/**
 * The text of a file read to be changed and written back (the library's record, a canvas, markers), or null when
 * there is none yet. One another program holds is waited for as a write is, and one that still cannot be read throws:
 * taken for an empty one, it would be written over with next to nothing.
 * @param {string} path @returns {Promise<string | null>}
 */
export async function readStore(path) {
  try { return await whenFree(() => readFile(path, 'utf8')); }
  catch (e) {
    if (/** @type {NodeJS.ErrnoException} */ (e).code === 'ENOENT') return null;
    throw e;
  }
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

const HERE = `${hostname()} ${process.platform}`;
const WAIT_MS = 30_000;
/* An owner at work touches its lock every TOUCH_MS. One we have watched stand untouched for STILL_MS was left by a crash or
   a power cut, whatever it says of its owner: after a restart another program may have that process number, and a Mac's own
   name changes with the network. Without this every later save of that file failed (found before 1.0). */
const TOUCH_MS = 3000, STILL_MS = 12_000;
/** Locks this process finished but the OS refused to remove. Workers can share a PID, so remember exact owners. */
const finished = new Set();
const identity = () => JSON.stringify({ host: HERE, pid: process.pid, token: randomBytes(16).toString('hex') });

/** An identified writer may be slow or suspended. Only a dead local process is safe to replace.
 * Older versions left empty locks, without any owner information. @param {string} held @param {string} text */
async function abandoned(held, text) {
  if (finished.has(text)) return true;
  if (!text) {
    const info = await stat(held).catch(() => null);
    return !!info && !info.size && Date.now() - info.mtimeMs > 10_000;
  }
  let owner;
  try { owner = JSON.parse(text); } catch { return false; }
  if (owner?.host !== HERE || !Number.isSafeInteger(owner.pid) || owner.pid <= 0 || !owner.token) return false;
  try { process.kill(owner.pid, 0); return false; }
  catch (error) { return /** @type {NodeJS.ErrnoException} */ (error).code === 'ESRCH'; }
}

/** Never remove a replacement. Retry failed cleanup on the next attempt to acquire that exact lock.
 * @param {string} path @param {string} mine */
async function release(path, mine) {
  try {
    if (await readStore(path) === mine) await removeFile(path, { force: true });
    finished.delete(mine);
  } catch { finished.add(mine); }
}

/** Two contenders can find the same abandoned lock. Only one removes it, after checking it again.
 * `still`: it stood untouched longer than any owner at work leaves it.
 * @param {string} held @param {string} guard @param {string} previous @param {string} mine @param {boolean} still */
async function recover(held, guard, previous, mine, still) {
  try { await writeFile(guard, mine, { flag: 'wx' }); }
  catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'EEXIST') throw error;
    const other = await readStore(guard);
    /* held for a moment only: one older was left by a crash, whoever has its process number now */
    const since = (await stat(guard).catch(() => null))?.mtimeMs ?? Date.now();
    if (other !== null && (await abandoned(guard, other) || Date.now() - since > STILL_MS)) await release(guard, other);
    return;
  }
  try {
    if (await readStore(held) === previous && (still || await abandoned(held, previous))) {
      await removeFile(held, { force: true });
      finished.delete(previous);
    }
  } finally { await release(guard, mine); }
}

/**
 * `work`, which reads a file and writes it as it then is to be, while nothing else here changes that file: not Studio,
 * nor an agent's `openfilm` beside it, each a process of its own. Without it, two that read the same text both write,
 * and the first one's change is gone though it was said made. Held by a file beside it, named as one on its way
 * (tempPath) is, so no watch or list takes it for the project's. `work` must not hold the same file again.
 * @template T @param {string} path @param {() => Promise<T>} work @returns {Promise<T>}
 */
export async function holding(path, work) {
  const held = beside(path, `.${'0'.repeat(12)}.tmp`);
  const mine = identity();
  const started = performance.now();
  let seen = '', since = started;
  for (let delay = 5; ; delay = Math.min(100, delay * 2)) {
    let handle;
    try { handle = await open(held, 'wx'); }
    catch (e) {
      const code = /** @type {NodeJS.ErrnoException} */ (e).code ?? '';
      /* on Windows one being let go says it is busy */
      if (code !== 'EEXIST' && !(process.platform === 'win32' && BUSY.has(code) && existsSync(held))) throw e;
      if (performance.now() - started >= WAIT_MS) throw Object.assign(new Error(`File is busy: ${path}`), { code: 'EBUSY' });
      const previous = await readStore(held);
      const stamp = `${previous} ${(await stat(held).catch(() => null))?.mtimeMs}`;
      if (stamp !== seen) { seen = stamp; since = performance.now(); }
      const still = performance.now() - since > STILL_MS;
      if (previous !== null && (still || await abandoned(held, previous))) await recover(held, beside(path, '.000000000001.tmp'), previous, identity(), still);
      await new Promise((done) => setTimeout(done, delay));
      continue;
    }
    try { await handle.writeFile(mine); }
    catch (error) {
      // A stalled, empty file could have been replaced before our write failed.
      const ours = await handle.stat().catch(() => null);
      await handle.close().catch(() => {});
      const current = await stat(held).catch(() => null);
      if (ours && current && current.dev === ours.dev && current.ino === ours.ino) await removeFile(held, { force: true }).catch(() => {});
      throw error;
    }
    // Keep the old ten-second protocol alive for older OpenFilm processes. Touch our handle, never a replacement.
    const touch = setInterval(() => { const now = new Date(); void handle.utimes(now, now).catch(() => {}); }, TOUCH_MS);
    touch.unref();
    try {
      if (await readStore(held) === mine) return await work();
    } finally {
      clearInterval(touch);
      await handle.close().catch(() => {});
      await release(held, mine);
    }
  }
}
