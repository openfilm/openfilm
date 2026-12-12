// @ts-check
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { stat, mkdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';


const run = promisify(execFile);
const script = fileURLToPath(new URL('./heic-picture.jxa', import.meta.url));
/** @type {Map<string, { result: Promise<string>, controller: AbortController, readers: number }>} */
const pending = new Map();
/* Each ImageIO decode holds a full-size bitmap. Two shared lanes cover preview, thumbnails and export. */
const lanes = [Promise.resolve(), Promise.resolve()];
let turn = 0;

/** The full primary picture shown on the Mac, with original orientation, color and alpha.
 * @param {string} root @param {string} source @param {AbortSignal} [signal] */
export async function heicPicture(root, source, signal) {
  const info = await stat(source, { bigint: true });
  signal?.throwIfAborted();
  const identity = (/** @type {typeof info} */ s) => [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join('/');
  const key = createHash('sha256').update(source + '\0' + identity(info)).digest('hex');
  const folder = join(root, '.openfilm', 'cache', 'heic');
  const picture = join(folder, key + '.png');
  if ((await stat(picture).catch(() => null))?.size) return picture;
  signal?.throwIfAborted();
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
