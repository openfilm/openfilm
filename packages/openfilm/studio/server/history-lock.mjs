// @ts-check
/**
 * One thing at a time in a project's version history. Within Studio its actions wait for one another (`queued`), and
 * a project's folder moves only between two of them (`holding`). Two programs, the released app and one run from source,
 * or a project on a share opened from two computers, know of each other by a file beside the project's caches
 * (`.openfilm/cache/history.lock`): it says who is at work, and is touched every few seconds while they are.
 *
 * A program that stopped leaves its file there. It is taken away once it is sure to be left behind: the program it names
 * is gone from this computer (or is this one, which knows it holds none: the folder moved away with it), or it is from
 * before this computer was last started; or it was looked at many times over and
 * never touched meanwhile (a program on another computer, or one that stopped before it had said who it is): looks are
 * counted, not time, so a computer that slept does not take a lock from a program that slept with it.
 */
import { randomBytes } from 'node:crypto';
import { open, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { hostname, uptime } from 'node:os';
import { dirname, join } from 'node:path';
import { folderIn } from './atomic.mjs';

/** @type {Map<string, Promise<void>>} what waits per project */
const queues = new Map();

/**
 * Run `job` once whatever the project is doing in its history is done: two at once would write the same files, and a
 * read in the middle of a restore sees half of it.
 * @template T @param {string} root @param {() => Promise<T>} job @returns {Promise<T>}
 */
export function queued(root, job) {
  const next = (queues.get(root) ?? Promise.resolve()).then(job);
  const settled = next.then(() => {}, () => {});
  queues.set(root, settled);
  settled.then(() => { if (queues.get(root) === settled) queues.delete(root); });
  return next;
}

/**
 * Run `job` with nothing at work in the histories of the projects at `roots`, nor beginning meanwhile: their folders go
 * to another place, or away (projects.mjs), and what was half done would be neither here nor there.
 * @template T @param {string[]} roots @param {() => Promise<T>} job @returns {Promise<T>}
 */
export function holding(roots, job) {
  /* always in the same order, so two of these never wait for each other */
  return [...new Set(roots)].sort().reduceRight((next, root) => () => queued(root, next), job)();
}

const TOUCH_MS = 3_000;
const LOOK_MS = 150;
/** How many looks at a file nobody touches before it counts as left behind (20 s); one that does not say whose it is, sooner (3 s). */
const LOOKS = Math.ceil(20_000 / LOOK_MS);
const LOOKS_UNSAID = Math.ceil(3_000 / LOOK_MS);
/** How far apart two readings of when this computer started may be: its clock is set right now and then (ms). */
const CLOCK_MS = 300_000;

/** This computer, and the system on it: Windows and a Linux inside it share a name, and count their programs apart. */
const HERE = `${hostname()} ${process.platform}`;
const startedAt = () => Date.now() - uptime() * 1000;

export const lockPath = (/** @type {string} */ root) => join(root, '.openfilm', 'cache', 'history.lock');

/** @typedef {{ pid?: number, host?: string, started?: number, token?: string }} Holder */

/** Who a lock names, or null: none there, or one just being written. @param {string} path @returns {Promise<Holder | null>} */
const holderOf = async (path) => { try { return JSON.parse(await readFile(path, 'utf8')); } catch { return null; } };

const alive = (/** @type {number} */ pid) => {
  try { process.kill(pid, 0); return true; }
  catch (e) { return /** @type {NodeJS.ErrnoException} */ (e).code === 'EPERM'; }
};

/** @type {Set<string>} the locks this program holds, by their tokens */
const held = new Set();

/** Whether the program a lock names is surely gone. @param {Holder | null} holder @param {number} touched when its file last was (ms) */
function gone(holder, touched) {
  if (holder?.host !== HERE) return false;
  const started = startedAt();
  if (touched < started - CLOCK_MS) return true;
  /* two computers of one name: started at another time, its programs' numbers mean nothing here */
  if (typeof holder.pid !== 'number' || Math.abs((holder.started ?? 0) - started) >= CLOCK_MS) return false;
  return holder.pid === process.pid ? !held.has(holder.token ?? '') : !alive(holder.pid);
}

/** The lock file made, saying `mine`; an error when there is one, or it cannot be written (then none is left). @param {string} path @param {string} mine */
async function make(path, mine) {
  const handle = await open(path, 'wx');
  try { await handle.writeFile(mine); await handle.close(); }
  catch (e) { await handle.close().catch(() => {}); await rm(path, { force: true }).catch(() => {}); throw e; }
}

/**
 * Take a lock left behind away, unless another has done so and holds it now. Two programs may find it so at one moment:
 * only the one that makes a second file beside it goes on, and looks once more before it does.
 * @param {string} path @param {string | undefined} token
 */
async function passOver(path, token) {
  const over = `${path}.over`;
  try { await writeFile(over, '', { flag: 'wx' }); }
  catch {
    const other = await stat(over).catch(() => null);
    if (other && Date.now() - other.mtimeMs > 10_000) await rm(over, { force: true }).catch(() => {});
    await new Promise((done) => setTimeout(done, 10));
    return;
  }
  try { if ((await holderOf(path))?.token === token) await rm(path, { force: true }).catch(() => {}); }
  finally { await rm(over, { force: true }).catch(() => {}); }
}

/**
 * `work` with the project at `root`'s history to itself. Past `wait` ms of another program at work, `busy()`'s error.
 * @template T @param {string} root @param {() => Promise<T>} work @param {{ wait?: number, busy: () => Error }} o @returns {Promise<T>}
 */
export async function withHistoryLock(root, work, { wait = 60_000, busy }) {
  const path = lockPath(root);
  const token = randomBytes(8).toString('hex');
  const mine = JSON.stringify({ pid: process.pid, host: HERE, started: Math.round(startedAt()), token });
  await folderIn(root, dirname(path));
  held.add(token);
  try {
    await take(path, mine, token, { wait, busy });
    const touch = setInterval(() => { const now = new Date(); void utimes(path, now, now).catch(() => {}); }, TOUCH_MS);
    touch.unref?.();
    try { return await work(); }
    finally {
      clearInterval(touch);
      if ((await holderOf(path))?.token === token) await rm(path, { force: true }).catch(() => {});
    }
  } finally { held.delete(token); }
}

/** The lock at `path` taken, saying `mine`. @param {string} path @param {string} mine @param {string} token @param {{ wait: number, busy: () => Error }} o */
async function take(path, mine, token, { wait, busy }) {
  const from = Date.now();
  let seen = '';
  for (let looks = 0; ; looks++) {
    try {
      await make(path, mine);
      /* ours, unless it was taken for one left behind before it said whose it is */
      if ((await holderOf(path))?.token === token) return;
    } catch (e) {
      const code = /** @type {NodeJS.ErrnoException} */ (e).code ?? '';
      /* Windows refuses the name a moment while a file just taken away is still closing */
      if (code !== 'EEXIST' && !(process.platform === 'win32' && ['EPERM', 'EACCES', 'EBUSY'].includes(code) && Date.now() - from < 3000)) throw e;
    }
    if (Date.now() - from > wait) throw busy();
    const [holder, info] = await Promise.all([holderOf(path), stat(path).catch(() => null)]);
    /* gone meanwhile, or going */
    if (!info) { await new Promise((done) => setTimeout(done, 10)); continue; }
    const now = `${holder?.token}:${info.mtimeMs}`;
    if (now !== seen) { seen = now; looks = 0; }
    if (gone(holder, info.mtimeMs) || looks >= (holder ? LOOKS : LOOKS_UNSAID)) { await passOver(path, holder?.token); continue; }
    await new Promise((done) => setTimeout(done, LOOK_MS));
  }
}
