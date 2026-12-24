// @ts-check
/**
 * A file on its way to a place, read from its start while the rest still comes. What has come of it stands beside that
 * place (`<name>.part`), with how long it will be and what it is (`<name>.coming`), both gone once it is there. Studio
 * writes it (tried.mjs: a song of the cloud library heard with a film at once); the projects' origin, in a thread of its
 * own (pages.mjs), sends it on as it grows.
 */
import { createWriteStream, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdir, open, rename, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

/** What a file on its way will be: its length in bytes, its type, and how long it plays (s), when that is known. @typedef {{ bytes: number, type: string, seconds?: number }} Coming */

const part = (/** @type {string} */ at) => `${at}.part`;
const told = (/** @type {string} */ at) => `${at}.coming`;
/** How often more of it is looked for, ms. */
const LOOK_MS = 40;

/**
 * A file begins to come to `at`: what is told of each part of it and of its end. `end(false)`: it did not come, and
 * nothing of it stays.
 * @param {string} at @param {Coming} about
 */
export async function landing(at, about) {
  await mkdir(dirname(at), { recursive: true });
  const into = createWriteStream(part(at));
  /* a disk that takes no more of it: it does not come */
  let failed = false;
  into.on('error', () => { failed = true; });
  await /** @type {Promise<void>} */ (new Promise((resolve) => { into.once('open', () => resolve()); into.once('error', () => resolve()); }));
  writeFileSync(told(at), JSON.stringify(about));
  return {
    add: (/** @type {Uint8Array} */ bytes) => { if (!failed) into.write(bytes); },
    end: async (/** @type {boolean} */ whole) => {
      await /** @type {Promise<void>} */ (new Promise((resolve) => {
        if (into.closed) { resolve(); return; }
        into.once('close', () => resolve());
        if (failed) into.destroy(); else into.end();
      }));
      /* the folder can be gone by now (its project thrown away): then there is nowhere to put it */
      if (whole && !failed) await rename(part(at), at).catch(() => {});
      await Promise.all([part(at), told(at)].map((path) => rm(path, { force: true }).catch(() => {})));
    },
  };
}

/** What is on its way to `at`; null: nothing is. @param {string} at @returns {Coming | null} */
export function comingAt(at) {
  try { return JSON.parse(readFileSync(told(at), 'utf8')); } catch { return null; }
}

/** Once what is on its way to `at` is there, or is known not to come, or nobody waits for it any more (`gone`). @param {string} at @param {() => boolean} gone */
export async function landed(at, gone) {
  while (comingAt(at) && !gone()) await wait(LOOK_MS);
}

/** The bytes a request asks for of `size` (`[from, to]`, both in it), all of them when it names none; null: none there are. @param {string | undefined} range @param {number} size @returns {{ from: number, to: number, some: boolean } | null} */
export function askedFor(range, size) {
  const [, a = '', b = ''] = /^bytes=(\d*)-(\d*)$/.exec(range ?? '') ?? [];
  if (!a && !b) return { from: 0, to: size - 1, some: false };
  const from = a ? Number(a) : Math.max(0, size - Number(b));
  const to = a && b ? Math.min(Number(b), size - 1) : size - 1;
  return from <= to && from < size ? { from, to, some: true } : null;
}

/**
 * What is on its way to `at` sent as it comes, all of it or the bytes asked for (a song heard from its middle: waited
 * for until they have come); false, with nothing sent, when nothing of it can be read.
 * @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res
 * @param {string} at @param {Coming} about @param {Record<string, string>} headers
 */
export async function sendComing(req, res, at, about, headers) {
  /* it can have landed since */
  const file = await open(part(at), 'r').catch(() => open(at, 'r')).catch(() => null);
  if (!file) return false;
  try {
    const asked = askedFor(req.headers.range, about.bytes);
    if (!asked) { res.writeHead(416, { ...headers, 'content-range': `bytes */${about.bytes}` }).end(); return true; }
    const { from, to, some } = asked;
    res.writeHead(some ? 206 : 200, { ...headers, 'content-type': about.type, 'content-length': to - from + 1, 'accept-ranges': 'bytes', 'cache-control': 'no-store',
      ...(some ? { 'content-range': `bytes ${from}-${to}/${about.bytes}` } : {}) });
    if (req.method === 'HEAD') { res.end(); return true; }
    /* what it is, told before any of it is here */
    res.flushHeaders();
    const room = Buffer.alloc(64 * 1024);
    for (let next = from; next <= to && !res.destroyed;) {
      const { bytesRead } = await file.read(room, 0, Math.min(room.length, to + 1 - next), next);
      if (!bytesRead) {
        /* no more of it will come */
        if (!comingAt(at) && !existsSync(at)) { res.destroy(); return true; }
        await wait(LOOK_MS);
        continue;
      }
      next += bytesRead;
      if (!res.write(Buffer.from(room.subarray(0, bytesRead)))) await /** @type {Promise<void>} */ (new Promise((resolve) => { res.once('drain', () => resolve()); res.once('close', () => resolve()); }));
    }
    if (!res.destroyed) res.end();
    return true;
  } finally { await file.close(); }
}
