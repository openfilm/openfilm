// @ts-check
// A Mac playback copy of ProRes RAW. AVFoundation identifies the sensor format before reading it.
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { promisify } from 'node:util';
import { macExecutable } from './macos-helpers.mjs';

const run = promisify(execFile);

/** @param {string} input @param {string} destination @param {number} width @param {number} height @param {AbortSignal} [signal] @param {boolean} [sound] */
export async function developRaw(input, destination, width, height, signal, sound = false) {
  signal?.throwIfAborted();
  const exe = await macExecutable('openfilm-camera');
  signal?.throwIfAborted();
  if (!sound) {
    await run(exe, [input, destination, String(width), String(height)], { signal });
    return;
  }
  const picture = destination + '.picture-' + randomUUID() + '.mp4';
  try {
    await run(exe, [input, picture, String(width), String(height)], { signal });
    // The media bin plays this file directly, including every audio stream of the camera recording.
    await run('ffmpeg', ['-nostdin', '-v', 'error', '-copyts', '-i', picture, '-i', input,
      '-map', '0:v:0', '-map', '1:a?', '-c:v', 'copy', '-c:a', 'aac', '-ac', '2', '-b:a', '160k',
      '-avoid_negative_ts', 'disabled', '-movflags', '+faststart', destination], { signal });
  } finally { await rm(picture, { force: true }); }
}

/** One finished camera copy per source version and raster. A reader never sees a partial movie.
 * @param {string} file @param {string} out @param {number} w @param {number} h @param {string} version @param {AbortSignal} [signal] */
export async function developedCopy(file, out, w, h, version, signal) {
  signal?.throwIfAborted();
  const ready = await stat(out).catch(() => null);
  if (ready?.isFile() && ready.size > 0) return out;
  await mkdir(dirname(out), { recursive: true });
  const nonce = randomUUID().replaceAll('-', '').slice(0, 8);
  const part = out + '.part-' + process.pid + '-' + nonce + '.mp4';
  try {
    await developRaw(file, part, w, h, signal);
    signal?.throwIfAborted();
    const s = await stat(file, { bigint: true });
    if ([s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs].join('/') !== version) throw new Error('The camera source changed while it was being read.');
    await rename(part, out);
    return out;
  } finally { await rm(part, { force: true }); }
}
