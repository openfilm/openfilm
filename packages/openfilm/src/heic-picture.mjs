// @ts-check
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { stat, mkdir, open, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { unpacked } from './node-program.mjs';

const run = promisify(execFile);

/** The script as osascript, a program outside this process, reads it: inside the desktop app that is the copy the app
 * unpacked beside app.asar, since osascript reads no archive.
 * @param {string} [here] this module's URL */
export function heicScript(here = import.meta.url) {
  return unpacked(fileURLToPath(new URL('./heic-picture.jxa', here)));
}
const script = heicScript();

/** @type {Map<string, { result: Promise<string>, controller: AbortController, readers: number }>} */
const pending = new Map();
/* Each ImageIO decode holds a full-size bitmap. Two shared lanes cover preview, thumbnails and export. */
const lanes = [Promise.resolve(), Promise.resolve()];
let turn = 0;

const pngHeader = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const pngEnd = Buffer.from('0000000049454e44ae426082', 'hex');

/** A non-empty cache file can be truncated. Check both ends without loading a full camera image into Node.
 * @param {string} path */
async function cachedPicture(path) {
  const file = await open(path, 'r').catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!file) return false;
  try {
    const { size } = await file.stat();
    if (size < 57) return false;
    const header = Buffer.alloc(24), end = Buffer.alloc(pngEnd.length);
    return (await file.read(header, 0, header.length, 0)).bytesRead === header.length
      && header.subarray(0, pngHeader.length).equals(pngHeader) && header.readUInt32BE(16) > 0 && header.readUInt32BE(20) > 0
      && (await file.read(end, 0, end.length, size - end.length)).bytesRead === end.length && end.equals(pngEnd);
  } finally { await file.close(); }
}

/** The full primary picture shown on the Mac, with original orientation, color and alpha.
 * @param {string} root @param {string} source @param {AbortSignal} [signal] */
export async function heicPicture(root, source, signal) {
  const info = await stat(source, { bigint: true });
  signal?.throwIfAborted();
  const identity = (/** @type {typeof info} */ s) => [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join('/');
  const key = createHash('sha256').update('upright-v2\0' + source + '\0' + identity(info)).digest('hex');
  const folder = join(root, '.openfilm', 'cache', 'heic');
  const picture = join(folder, key + '.png');
  const cached = await cachedPicture(picture);
  signal?.throwIfAborted();
  if (cached) return picture;
  let job = pending.get(picture);
  if (!job) {
    const controller = new AbortController();
    const lane = turn++ % lanes.length;
    const result = lanes[lane].then(async () => {
      controller.signal.throwIfAborted();
      await mkdir(folder, { recursive: true });
      const tmp = join(folder, key + '-' + randomUUID() + '.png');
      try {
        await run('/usr/bin/osascript', ['-l', 'JavaScript', script, source, tmp], { signal: controller.signal });
        controller.signal.throwIfAborted();
        if (identity(await stat(source, { bigint: true })) !== identity(info)) throw Error('The HEIC source changed while its picture was being read.');
        if (!(await cachedPicture(tmp))) throw Error('Incomplete PNG from HEIC conversion.');
        controller.signal.throwIfAborted();
        await rename(tmp, picture);
        return picture;
      } finally { await rm(tmp, { force: true }); }
    });
    job = { result, controller, readers: 0 };
    pending.set(picture, job);
    const finished = () => { if (pending.get(picture) === job) pending.delete(picture); };
    lanes[lane] = result.then(finished, finished);
  }
  const shared = job;
  shared.readers++;
  let active = true;
  const release = () => {
    if (!active) return;
    active = false;
    if (--shared.readers === 0 && pending.get(picture) === shared) {
      pending.delete(picture);
      shared.controller.abort();
    }
  };
  signal?.addEventListener('abort', release, { once: true });
  try {
    const ready = await shared.result;
    signal?.throwIfAborted();
    return ready;
  } finally {
    signal?.removeEventListener('abort', release);
    release();
  }
}
