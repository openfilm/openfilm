// The most recent Mac desktop renders can reuse independently encoded media.
// Every hit still requires readable, current inputs and verified output bytes.
import { createHash, randomUUID } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { access, copyFile, mkdir, readdir, rename, rm, stat, statfs, utimes } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { sharedHome } from 'openfilm/kernel/locations';

const MB = 1024 * 1024;
const BUCKET_BYTES = 32 * MB;
const MAX_ENTRY = 24 * MB;
const ENTRY = /^[a-f0-9]{64}\.[a-f0-9]{64}$/;
/** @param {string} file */
async function digest(file) {
  const hash = createHash('sha256');
  for await (const part of createReadStream(file)) hash.update(part);
  return hash.digest('hex');
}

/** @param {string} file */
async function identity(file) {
  const s = await stat(file, { bigint: true });
  if (!s.isFile()) throw new Error('not a regular media file');
  return [s.dev, s.ino, s.size, s.birthtimeNs, s.ctimeNs, s.mtimeNs].join('/');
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

/** Shared only within a desktop queue and project. Ordinary footage stays on its original timebase and never
 * needs to be read in full to look up a chunk. Generated overlay PNGs and LUTs are keyed by their bytes.
 * @param {string} scope @param {string} [folder] @returns {Promise<RepeatMedia | null>} */
export async function repeatMedia(scope, folder = join(sharedHome(), 'cache', 'encoded-media')) {
  try {
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const device = (await stat(folder, { bigint: true })).dev;
    const space = await statfs(folder);
    if (space.bavail * space.bsize < BUCKET_BYTES * 4) return null;
    let ffmpeg = '';
    for (const dir of (process.env.PATH ?? '').split(delimiter)) {
      const executable = join(dir, 'ffmpeg');
      if (await access(executable, constants.X_OK).then(() => true, () => false)) { ffmpeg = await identity(executable); break; }
    }
    if (!ffmpeg) return null;
    /** @type {Map<string, Promise<string>>} */
    const small = new Map();
    return { async entry(settings, media, generated = []) {
      try {
        const files = [...new Set([...media, ...generated])];
        const observe = async () => Promise.all(files.map(async file => {
          await access(file, constants.R_OK);
          const id = await identity(file);
          if (!id.startsWith(device + '/')) throw new Error('source on another filesystem');
          return id;
        }));
        const ids = await observe();
        const byFile = new Map(files.map((file, i) => [file, ids[i]]));
        const pictures = await Promise.all(generated.map(file => {
          const id = byFile.get(file);
          if (!small.has(id)) small.set(id, digest(file));
          return small.get(id);
        }));
        const key = createHash('sha256').update(JSON.stringify([scope, ffmpeg, settings, media.map(f => [f, byFile.get(f)]), pictures])).digest('hex');
        const bucket = join(folder, key[0]);
        const current = async () => (await observe()).every((v, i) => v === ids[i]);
        return {
          async restore(output) {
            try {
              const name = (await readdir(bucket)).find(n => ENTRY.test(n) && n.startsWith(key + '.'));
              if (!name) return false;
              const cached = join(bucket, name);
              await copyFile(cached, output, constants.COPYFILE_FICLONE);
              if (await digest(output) !== name.slice(65)) {
                await rm(cached, { force: true }); return false;
              }
              if (!await current()) return false;
              const now = new Date(); await utimes(cached, now, now).catch(() => {});
              return true;
            } catch { return false; }
          },
          async save(output) {
            let temp;
            try {
              const size = (await stat(output)).size;
              if (!size || size > MAX_ENTRY || !await current()) return;
              await mkdir(bucket, { recursive: true, mode: 0o700 });
              temp = join(bucket, '.writing-' + randomUUID());
              await copyFile(output, temp, constants.COPYFILE_FICLONE);
              const sha = await digest(temp);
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
