// Recent desktop renders can reuse independently encoded media.
// Every hit still requires readable, current inputs and verified output bytes.
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { access, copyFile, mkdir, readdir, realpath, rename, rm, stat, statfs, utimes } from 'node:fs/promises';
import { delimiter, dirname, join, parse } from 'node:path';
import { promisify } from 'node:util';
import { sharedHome } from 'openfilm/kernel/locations';
import { warmWindowsStorage, windowsStorage } from 'openfilm/kernel/media-tools';

const MB = 1024 * 1024;
const BUCKET_BYTES = 32 * MB;
const MAX_ENTRY = 24 * MB;
const WINDOWS = process.platform === 'win32';
const MAX_INPUT = 64 * MB;
const ENTRY = /^[a-f0-9]{64}\.[a-f0-9]{64}$/;
// Audio and several picture encoders can all look up a chunk at once.
/** @type {(() => void)[]} */
const readers = [];
let busy = 0;
/** @param {string} file @param {number} [size] */
async function digest(file, size) {
  if (WINDOWS && busy >= 2) await new Promise(resolve => readers.push(() => resolve(undefined)));
  else busy++;
  try {
    const hash = createHash('sha256');
    let read = 0;
    // One extra byte detects growth without following an unbounded replacement.
    const options = size == null ? {} : { end: size, ...(WINDOWS && size >= MB ? { highWaterMark: 512 << 10 } : {}) };
    for await (const part of createReadStream(file, options)) {
      read += part.length;
      hash.update(part);
    }
    if (size != null && read !== size) throw new Error('media changed during read');
    return hash.digest('hex');
  } finally {
    const next = readers.shift();
    if (next) next(); else busy--;
  }
}

/** @param {import('node:fs').BigIntStats} s */
function identity(s) {
  if (!s.isFile()) throw new Error('not a regular media file');
  return [s.dev, s.ino, s.size, s.birthtimeNs, s.ctimeNs, s.mtimeNs].join('/');
}

/** Refuse UNC and junctions off the expected volume.
 * @param {string} file @param {bigint} device */
async function local(file, device) {
  if (!/^[a-z]:[\\/]/i.test(file) || !/^[a-z]:[\\/]/i.test(await realpath(file))) throw new Error('not local');
  const info = await stat(file, { bigint: true });
  if (info.dev !== device) throw new Error('different volume');
  return info;
}

/** A desktop install can put FFmpeg on another local volume. Only the executable may use that volume.
 * Require a known physical disk for the drive letter and its volume ID, then pin the ID for every recheck.
 * @param {string} file @param {bigint} system */
async function encoderVolume(file, system) {
  const root = parse(file).root;
  if (!/^[a-z]:[\\/]$/i.test(root)) throw new Error('not a drive path');
  if (root.toLowerCase() === parse(process.env.SystemRoot).root.toLowerCase()) return system;
  await warmWindowsStorage();
  const drive = windowsStorage(file);
  if (drive.kind !== 'ssd' && drive.kind !== 'hdd') throw new Error('unverified encoder drive');
  const { dev } = await stat(root, { bigint: true });
  if (windowsStorage(file, Number(dev)).device !== drive.device) throw new Error('unverified encoder volume');
  return dev;
}

/** Sixteen buckets bound disk usage across sessions and projects. Ignore in-flight clones.
 * @param {string} folder */
async function prune(folder) {
  const found = await readdir(folder);
  const files = await Promise.all(found.filter(name => ENTRY.test(name)).map(async name => {
    const file = join(folder, name);
    const info = await stat(file).catch(() => null);
    return { file, size: info?.size ?? 0, time: info?.mtimeMs ?? 0 };
  }));
  let total = files.reduce((sum, f) => sum + f.size, 0);
  for (const f of files.sort((a, b) => a.time - b.time)) {
    if (total <= BUCKET_BYTES) break;
    await rm(f.file, { force: true });
    total -= f.size;
  }
  // A renderer killed during a clone may leave an unpublished file.
  for (const name of found.filter(n => /^\.writing-[a-f0-9-]{36}$/.test(n))) {
    const file = join(folder, name), s = await stat(file).catch(() => null);
    if (s && Date.now() - s.mtimeMs > 86400_000) await rm(file, { force: true });
  }
}

/** @typedef {{ restore(output: string): Promise<boolean>, save(output: string): Promise<void> }} RepeatEntry */
/** @typedef {{ entry(settings: unknown, media: string[], generated?: string[]): Promise<RepeatEntry | null> }} RepeatMedia */

/** Shared only within a desktop queue and project. Windows also verifies the complete contents of small
 * inputs, since a file can be overwritten in place with its original modification time.
 * @param {string} scope @param {string} [folder] @returns {Promise<RepeatMedia | null>} */
export async function repeatMedia(scope, folder = join(sharedHome(), 'cache', 'encoded-media')) {
  try {
    if (WINDOWS && (!scope || !process.env.SystemRoot || !/^[a-z]:[\\/]/i.test(folder))) return null;
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const device = (await stat(folder, { bigint: true })).dev;
    if (WINDOWS) await local(folder, (await stat(process.env.SystemRoot, { bigint: true })).dev);
    const space = await statfs(folder);
    if (space.bavail * space.bsize < BUCKET_BYTES * 4) return null;
    let ffmpeg = '', binary = '', revision = '', binaryDevice = device;
    for (const dir of (process.env.PATH ?? '').split(delimiter)) {
      const executable = join(WINDOWS ? dir.replace(/^"(.*)"$/, '$1') : dir, WINDOWS ? 'ffmpeg.exe' : 'ffmpeg');
      if (!await access(executable, constants.X_OK).then(() => true, () => false)) continue;
      binary = executable;
      if (WINDOWS) binaryDevice = await encoderVolume(binary, device);
      revision = identity(WINDOWS ? await local(binary, binaryDevice) : await stat(binary, { bigint: true }));
      ffmpeg = revision;
      if (WINDOWS) {
        const { stdout } = await promisify(execFile)(binary, ['-version'], { windowsHide: true, timeout: 3000 });
        if (!stdout.startsWith('ffmpeg version ')) return null;
        ffmpeg = JSON.stringify([binary, revision, stdout]);
      }
      break;
    }
    if (!ffmpeg) return null;
    // A long edit can point hundreds of independent chunks at the same file. Bound the
    // whole render's input reads, including the full rechecks at save and restore.
    let remaining = 4 * MAX_INPUT;
    /** @param {{ size: number }[]} ids */
    const reserveReads = (ids) => {
      const bytes = ids.reduce((n, item) => n + item.size, 0);
      if (bytes > remaining) return false;
      remaining -= bytes;
      return true;
    };
    /** @type {Map<string, Promise<string>>} */
    const small = new Map();
    return { async entry(settings, media, generated = []) {
      try {
        const files = [...new Set([...media, ...generated])];
        const observe = async () => {
          if (!WINDOWS) return Promise.all(files.map(async file => {
            await access(file, constants.R_OK);
            const s = await stat(file, { bigint: true });
            if (s.dev !== device) throw new Error('source on another filesystem');
            return { id: identity(s), size: Number(s.size) };
          }));
          let bytes = 0n;
          const ids = [];
          for (const file of files) {
            const s = await local(file, device);
            bytes += s.size;
            if (bytes > BigInt(MAX_INPUT)) throw new Error('outside reuse budget');
            await access(file, constants.R_OK);
            ids.push({ id: identity(s), size: Number(s.size) });
          }
          return ids;
        };
        const ids = await observe();
        const byFile = new Map(files.map((file, i) => [file, ids[i].id]));
        const hashes = new Map();
        if (WINDOWS) {
          // Check the entire budget before reading even the first byte. Never memoize by timestamps.
          if (!reserveReads(ids)) return null;
          for (const [i, file] of files.entries()) hashes.set(file, await digest(file, ids[i].size));
        }
        const pictures = await Promise.all(generated.map(file => {
          if (WINDOWS) return hashes.get(file);
          const id = byFile.get(file);
          if (!small.has(id)) small.set(id, digest(file));
          return small.get(id);
        }));
        const inputs = media.map(f => WINDOWS ? [f, byFile.get(f), hashes.get(f)] : [f, byFile.get(f)]);
        const key = createHash('sha256').update(JSON.stringify([scope, ffmpeg, settings, inputs, pictures])).digest('hex');
        const bucket = join(folder, key[0]);
        const unchanged = async () => (await observe()).every((v, i) => v.id === ids[i].id);
        const current = async () => {
          if (!WINDOWS) return unchanged();
          if (!await unchanged() || identity(await local(binary, binaryDevice)) !== revision || !reserveReads(ids)) return false;
          for (const [i, file] of files.entries()) if (await digest(file, ids[i].size) !== hashes.get(file)) return false;
          return unchanged();
        };
        return {
          async restore(output) {
            let temp;
            try {
              const name = (await readdir(bucket)).find(n => ENTRY.test(n) && n.startsWith(key + '.'));
              if (!name) return false;
              const cached = join(bucket, name);
              let size;
              if (WINDOWS) {
                await local(dirname(output), device);
                const info = await local(cached, device);
                if (!info.isFile() || !info.size || info.size > BigInt(MAX_ENTRY)) return false;
                size = Number(info.size);
                temp = join(dirname(output), '.writing-' + randomUUID());
              }
              await copyFile(cached, temp ?? output, WINDOWS ? constants.COPYFILE_EXCL : constants.COPYFILE_FICLONE);
              if (await digest(temp ?? output, size) !== name.slice(65)) {
                await rm(cached, { force: true }); return false;
              }
              if (!await current()) return false;
              if (temp) await rename(temp, output);
              const now = new Date(); await utimes(cached, now, now).catch(() => {});
              return true;
            } catch { return false; }
            finally { if (temp) await rm(temp, { force: true }).catch(() => {}); }
          },
          async save(output) {
            let temp;
            try {
              const size = WINDOWS ? Number((await local(output, device)).size) : (await stat(output)).size;
              if (!size || size > MAX_ENTRY) return;
              await mkdir(bucket, { recursive: true, mode: 0o700 });
              temp = join(bucket, '.writing-' + randomUUID());
              await copyFile(output, temp, WINDOWS ? constants.COPYFILE_EXCL : constants.COPYFILE_FICLONE);
              const sha = await digest(temp, size);
              if (!await current()) return;
              await rename(temp, join(bucket, key + '.' + sha));
              await prune(bucket);
            } catch { /* optional reuse must never prevent delivery */ }
            finally { if (temp) await rm(temp, { force: true }).catch(() => {}); }
          },
        };
      } catch { return null; }
    } };
  } catch { return null; }
}
