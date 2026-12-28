// @ts-check
/**
 * A model's file, brought whole or not at all: from OpenFilm's own host, and from its publisher where ours does not
 * have it or does not answer. A model is up to hundreds of megabytes and a home line breaks: a try that broke off goes
 * on from where it stopped, on the other address too (the same bytes), and what came stays for the next time the file
 * is asked for, after a restart as well. Nothing is given up while bytes keep coming, however slowly.
 *
 *   <file>.part-<pid>   what a process is bringing now (local-models.mjs reads how far it is off its size)
 *   <file>.part         what an earlier download left: the next one takes it over
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, readdir, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

/** Where the library's published parts and the models are: openfilm.dev's, which sends each person to the copy nearest them. */
export const libraryHost = () => (process.env.OPENFILM_LIBRARY_URL || 'https://openfilm.dev/library').replace(/\/+$/, '');

/**
 * `stallMs`: an address that brings nothing for this long has stalled. `waitsMs`: how long to wait before each further
 * try of an address that broke off, as many tries more as there are waits. (Tests set their own.)
 */
export const patience = { stallMs: 30_000, waitsMs: [1000, 3000] };
/** A try that brought this much was worth it: the tries are counted from the start again. */
const WORTH_BYTES = 256 * 1024;

/** The address has no such file, or another one: asking it again changes nothing. */
class Unusable extends Error {}
/** What was kept from before does not go on here: the file is begun anew. */
class Restart extends Error {}
/** This computer cannot keep the file (a full disk): no address helps. */
class Unwritable extends Error {}

const sizeOf = async (/** @type {string} */ file) => (await stat(file).catch(() => null))?.size ?? 0;
const alive = (/** @type {number} */ pid) => { try { return pid > 0 && process.kill(pid, 0); } catch (e) { return /** @type {NodeJS.ErrnoException} */ (e).code === 'EPERM'; } };

/** What an earlier download left becomes this one's: renamed, so two processes never go on with the same one. */
async function takeOver(/** @type {string} */ to, /** @type {string} */ part) {
  const name = basename(to), left = [];
  for (const other of await readdir(dirname(to))) {
    const pid = other.startsWith(`${name}.part-`) ? other.slice(name.length + 6) : null;
    if (other === `${name}.part` || (pid && /^\d+$/.test(pid) && !alive(Number(pid)))) {
      const at = join(dirname(to), other);
      left.push({ at, size: await sizeOf(at) });
    }
  }
  left.sort((a, b) => b.size - a.size);
  let taken = false;
  for (const { at } of left) {
    if (taken) await rm(at, { force: true });
    else taken = await rename(at, part).then(() => true, () => false);
  }
}

/**
 * One try of one address, its bytes put after the `have` there are. Returns how many there are at its end.
 * @param {string} url @param {{ part: string, have: number, bytes?: number, signal?: AbortSignal, stallMs: number, progress?: (received: number) => void }} o
 */
async function receive(url, { part, have, bytes, signal, stallMs, progress }) {
  const stalled = new AbortController();
  /** @type {NodeJS.Timeout | undefined} */
  let timer;
  const heard = () => { clearTimeout(timer); timer = setTimeout(() => stalled.abort(new Error(`nothing came for ${stallMs / 1000} s`)), stallMs); };
  heard();
  /** @type {import('node:fs/promises').FileHandle | undefined} */
  let handle;
  try {
    const res = await fetch(url, { signal: signal ? AbortSignal.any([signal, stalled.signal]) : stalled.signal,
      ...(have ? { headers: { range: `bytes=${have}-` } } : {}) });
    const refuse = async (/** @type {Error} */ error) => { await res.body?.cancel().catch(() => {}); throw error; };
    if (res.status === 416 && have) await refuse(new Restart('nothing after what there is'));
    if (!res.ok) await refuse([408, 425, 429].includes(res.status) || res.status >= 500 ? new Error(`answered ${res.status}`) : new Unusable(`answered ${res.status}`));
    if (res.status === 206) {
      const [, from, whole] = /^bytes (\d+)-\d+\/(\d+)$/.exec(res.headers.get('content-range') ?? '') ?? [];
      if (Number(from) !== have || Number(whole) !== bytes) await refuse(new (have ? Restart : Unusable)('another part of the file'));
    } else {
      have = 0;
      /* a sign-in page of a hotel's network, or another file under this name: known before it is all here */
      const length = res.headers.get('content-length');
      if (bytes !== undefined && length && !res.headers.get('content-encoding') && Number(length) !== bytes) await refuse(new Unusable('a file of another size'));
    }
    const write = async (/** @type {() => Promise<unknown>} */ work) => { try { return await work(); } catch (e) { throw new Unwritable(/** @type {Error} */ (e).message, { cause: e }); } };
    await write(async () => { handle = await open(part, have ? 'a' : 'w'); });
    progress?.(have);
    if (res.body) for await (const chunk of /** @type {any} */ (res.body)) {
      heard();
      have += chunk.length;
      if (bytes !== undefined && have > bytes) throw new Unusable('a file of another size');
      await write(async () => handle?.writeFile(chunk));
      progress?.(have);
    }
    if (bytes !== undefined && have !== bytes) throw new Unusable('a file of another size');
    return have;
  } catch (error) {
    /* a stall ends as an AbortError of fetch's: say what it was */
    throw stalled.signal.aborted && !signal?.aborted ? stalled.signal.reason : error;
  } finally {
    clearTimeout(timer);
    await /** @type {any} */ (handle)?.close();
  }
}

const reason = (/** @type {any} */ error) => error?.cause?.code && !String(error.message).includes(error.cause.code) ? `${error.message} (${error.cause.code})` : String(error?.message ?? error);

/**
 * The file at the first of `urls` that has it, in place as `to`. With its size and sha256 it is checked before it is
 * put there and can go on where it stopped; without its size, each try begins anew. Fails with what each address said.
 * @param {{ urls: string[], to: string, bytes?: number, sha256?: string, signal?: AbortSignal,
 *   progress?: (received: number) => void }} o
 */
export async function downloadModel({ urls, to, bytes, sha256, signal, progress }) {
  const { stallMs, waitsMs } = patience;
  await mkdir(dirname(to), { recursive: true });
  const part = `${to}.part-${process.pid}`;
  if (bytes !== undefined) await takeOver(to, part);
  let keep = bytes !== undefined;
  const checked = async () => {
    if (!sha256) return true;
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(part)) hash.update(chunk);
    return hash.digest('hex') === sha256;
  };
  /** @type {string[]} */
  const said = [];
  try {
    for (const url of urls) {
      let last;
      for (let tries = 0; ;) {
        signal?.throwIfAborted();
        const before = bytes === undefined ? 0 : await sizeOf(part);
        try {
          if (bytes === undefined || before !== bytes) await receive(url, { part, have: before > (bytes ?? 0) ? 0 : before, bytes, signal, stallMs, progress });
          if (!(await checked())) throw before ? new Restart('SHA-256 checksum mismatch') : new Unusable('SHA-256 checksum mismatch');
          await rename(part, to);
          return to;
        } catch (error) {
          last = error;
          if (signal?.aborted) throw error;
          if (error instanceof Unwritable) { keep = false; throw error; }
          if (error instanceof Restart) { await rm(part, { force: true }); continue; }
          if (error instanceof Unusable) { await rm(part, { force: true }); break; }
          if (await sizeOf(part) - before >= WORTH_BYTES) tries = 0;
          if (tries >= waitsMs.length) break;
          await sleep(waitsMs[tries++], undefined, { signal });
        }
      }
      said.push(`${new URL(url).host}: ${reason(last)}`);
    }
    throw new Error(said.join('; '));
  } catch (error) {
    if (keep && await sizeOf(part)) await rename(part, `${to}.part`).catch(() => {});
    else await rm(part, { force: true });
    throw error;
  }
}

/** What an earlier download of the file left, thrown away. */
export const forgetDownload = (/** @type {string} */ to) => rm(`${to}.part`, { force: true });
