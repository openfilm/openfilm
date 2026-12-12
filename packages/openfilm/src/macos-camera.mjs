// @ts-check
// A Mac playback copy of ProRes RAW. AVFoundation identifies the sensor format before reading it.
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
/** @type {Promise<string> | undefined} */
let compiling;

/** Developer checkouts build the same helper the app packages. Installed apps use their signed copy. */
async function developer() {
  const source = fileURLToPath(new URL('./macos-camera.swift', import.meta.url));
  const code = await readFile(source);
  const id = createHash('sha256').update(code).update(process.arch).digest('hex').slice(0, 20);
  const folder = join(homedir(), 'Library', 'Caches', 'openfilm', 'camera-helper');
  await mkdir(folder, { recursive: true });
  const exe = join(folder, id);
  if (existsSync(exe)) return exe;
  const part = exe + '.' + randomUUID();
  try {
    await run('/usr/bin/xcrun', ['swiftc', '-O', '-parse-as-library', source, '-o', part], { timeout: 120000 });
    await rename(part, exe);
  } finally { await rm(part, { force: true }); }
  return exe;
}

/** @param {string} input @param {string} destination @param {number} width @param {number} height @param {AbortSignal} [signal] @param {boolean} [sound] */
export async function developRaw(input, destination, width, height, signal, sound = false) {
  signal?.throwIfAborted();
  const install = process.env.OPENFILM_INSTALL_DIR;
  const exe = install ? join(install, 'Contents', 'Resources', 'runtime', 'openfilm-camera') :
    await (compiling ??= developer().catch(e => { compiling = undefined; throw e; }));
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
