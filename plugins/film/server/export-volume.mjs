// @ts-check
import { execFile } from 'node:child_process';
import { constants, watch } from 'node:fs';
import { lstat, open, readlink, rmdir, stat, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, parse, resolve, sep } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const info = (/** @type {string} */ path) => stat(path, { bigint: true });
/** @typedef {{ dir: string, mount: string, volume: string, dev: string, ino: string, born: string }} Destination */
/** @typedef {{ destination: Destination, file: string, ino: string, born: string, prefix: string }} Stage */
/** @type {Promise<bigint> | undefined} */
let homeDevice;

async function volumeID(/** @type {string} */ mount) {
  // Local Apple filesystems have persistent IDs even when macOS reuses a disk number for another drive.
  try {
    const { stdout } = await run('/usr/sbin/diskutil', ['info', '-plist', mount], { timeout: 2000, maxBuffer: 128 << 10 });
    return /<key>VolumeUUID<\/key>\s*<string>([a-f0-9-]{36})<\/string>/i.exec(stdout)?.[1] ?? '';
  } catch { return ''; }
}

/** @typedef {{ mount: string, source: string, uuid: string, alias?: string, resolved?: string }} QueuedVolume */

/** Look up the closest mounted ancestor. The device or volume name itself can contain spaces and " on ".
 * @param {string} dir @param {string} table */
export function mountedAncestor(dir, table) {
  const entries = table.split('\n').map(line => line.slice(0, line.lastIndexOf(' (')));
  for (let mount = dir; dirname(mount) !== mount; mount = dirname(mount)) {
    if (mount === '/System/Volumes/Data') break;
    const suffix = ' on ' + mount;
    const entry = entries.find(line => line.endsWith(suffix));
    if (entry) return { mount, source: entry.slice(0, -suffix.length) };
  }
  return null;
}

/** Resolve local symlinks up to the first known mount. Opening an external drive itself may
 * require a privacy decision, so look up its identity from the mount table without entering it.
 * @param {string} dir @param {string} table @param {AbortSignal} [signal] */
export async function selectedMount(dir, table, signal) {
  let path = dir;
  for (let hops = 0; hops <= 40; hops++) {
    signal?.throwIfAborted();
    const external = mountedAncestor(path, table);
    if (external) return { ...external, ...(path === dir ? {} : { alias: dir, resolved: path }) };
    let current = parse(path).root;
    const parts = path.slice(current.length).split(sep).filter(Boolean);
    let link = false;
    for (const [i, part] of parts.entries()) {
      current = join(current, part);
      let dest;
      try { dest = await readlink(current); }
      catch (error) {
        const code = /** @type {NodeJS.ErrnoException} */ (error).code;
        if (code === 'EINVAL') continue;
        if (code === 'ENOENT' || code === 'ENOTDIR') return null;
        throw error;
      }
      path = resolve(dirname(current), dest, ...parts.slice(i + 1));
      link = true;
      break;
    }
    if (!link) return null;
  }
  throw Object.assign(new Error(`Too many links in the export destination: ${dir}`), { code: 'ELOOP' });
}

/** The mount table is available without opening the selected directory. Asking before the queue replies
 * preserves the chosen volume even if the folder has disappeared by the time its turn arrives.
 * @param {string} dir @param {AbortSignal} [signal] @returns {Promise<QueuedVolume | null>} */
export async function queuedVolume(dir, signal) {
  if (process.platform !== 'darwin') return null;
  const { stdout } = await run('/sbin/mount', [], { timeout: 2000, maxBuffer: 1 << 20, signal });
  const found = await selectedMount(dir, stdout, signal);
  if (!found) return null;
  return { ...found, uuid: found.source.startsWith('/dev/disk') ? await volumeID(found.source) : '' };
}

/** Read a fresh estimate for the committed destination without waiting on unavailable shares.
 * `df -n` can still show space that the last write already filled. The path-specific probe is
 * bounded and never creates the directory. Only local device results are shown.
 * @param {string} dir @param {AbortSignal} [signal] @returns {Promise<{ freeBytes: number; lowAPFS: boolean } | null>} */
export async function exportVolumeSpace(dir, signal) {
  if (process.platform !== 'darwin' || !isAbsolute(dir)) return null;
  const options = { signal, timeout: 1000, killSignal: /** @type {const} */ ('SIGKILL'), maxBuffer: 1 << 20 };
  try {
    const { stdout: table } = await run('/sbin/mount', [], options);
    const selected = await selectedMount(resolve(dir), table, signal);
    if (selected && !/^\/dev\/disk\d+(?:s\d+)*$/.test(selected.source)) return null;
    // A formerly mounted drive can leave a plain directory beneath /Volumes.
    if (!selected && resolve(dir).startsWith('/Volumes/')) return null;
    const { stdout } = await run('/bin/df', ['-kPl', resolve(dir)], options);
    const value = /^\/dev\/disk\d+(?:s\d+)*\s+\d+\s+\d+\s+(\d+)\s+\d+%\s+/m.exec(stdout)?.[1];
    if (!value) return null;
    const bytes = Number(value) * 1024;
    if (!Number.isSafeInteger(bytes)) return null;
    const device = stdout.split('\n')[1]?.split(/\s+/)[0];
    const apfs = device && table.split('\n').some(line => line.startsWith(device + ' on ') && line.includes(' (apfs,'));
    // On a real 160 MiB APFS volume writes failed with nearly 4 MiB still reported as
    // available. Surface this small reserve separately from an estimated-size overrun.
    return { freeBytes: bytes, lowAPFS: Boolean(apfs) && bytes <= 4 * 1024 * 1024 };
  } catch { return null; }
}

/** Check before creating or sweeping anything on a formerly mounted directory.
 * @param {QueuedVolume | null | undefined} selected @param {AbortSignal} signal */
export async function requireQueuedVolume(selected, signal) {
  if (!selected) return;
  const now = await queuedVolume(selected.alias ?? selected.mount, signal);
  signal.throwIfAborted();
  if (!now || now.mount !== selected.mount || now.resolved !== selected.resolved || (selected.uuid ? now.uuid !== selected.uuid : now.source !== selected.source)) {
    throw Object.assign(new Error(`The export drive disconnected or its destination changed: ${selected.mount}. Reconnect the original drive and export again.`), { code: 'EXPORT_VOLUME_GONE' });
  }
}

/** Capture the chosen Mac destination once. The common startup-volume case needs no mount probe or file watch.
 * @param {string} dir @returns {Promise<Destination | null>} */
export async function externalDestination(dir) {
  if (process.platform !== 'darwin') return null;
  const s = await info(dir);
  homeDevice ??= info('/System/Volumes/Data').catch(() => info(homedir())).then((system) => system.dev);
  if (s.dev === await homeDevice) return null;
  let mount = dir;
  while (dirname(mount) !== mount && (await info(dirname(mount))).dev === s.dev) mount = dirname(mount);
  return { dir, mount, volume: await volumeID(mount), dev: String(s.dev), ino: String(s.ino), born: String(s.birthtimeNs) };
}

/** @param {Destination | null} destination */
export async function requireDestination(destination) {
  if (!destination) return;
  const s = await info(destination.dir).catch(() => null);
  if (!s || String(s.dev) !== destination.dev || String(s.ino) !== destination.ino || String(s.birthtimeNs) !== destination.born) {
    throw Object.assign(new Error(`The export drive disconnected or its destination changed: ${destination.dir}. Reconnect the original drive and export again.`), { code: 'EXPORT_VOLUME_GONE' });
  }
}

/** Capture the original open file, including on exFAT where an empty file acquires an inode when its first cluster is allocated.
 * The directory watcher is removed after the first useful bytes. No polling runs while a movie renders.
 * @param {string} file @param {Destination} destination @param {(s: Stage) => void} observed */
export async function observeStage(file, destination, observed) {
  await requireDestination(destination);
  const original = await open(file, 'wx+');
  try {
    const empty = await original.stat({ bigint: true });
    observed({ destination, file, ino: String(empty.ino), born: String(empty.birthtimeNs), prefix: '' });
  } catch (error) { await original.close(); throw error; }
  let pending = Promise.resolve();
  let recorded = false;
  /** @type {import('node:fs').FSWatcher | undefined} */
  let watcher;
  const sample = (final = false) => {
    if (recorded) return;
    pending = pending.then(async () => {
      if (recorded) return;
      const s = await original.stat({ bigint: true });
      // ENOSPC can leave just the 48-byte MP4 header. Only accept a short file once writing has stopped.
      if (s.ino <= 0n || s.size === 0n || (!final && s.size < 64n)) return;
      const prefix = Buffer.alloc(s.size < 64n ? Number(s.size) : 64);
      if ((await original.read(prefix, 0, prefix.length, 0)).bytesRead !== prefix.length) return;
      observed({ destination, file, ino: String(s.ino), born: String(s.birthtimeNs), prefix: prefix.toString('hex') });
      recorded = true;
      watcher?.close();
    }).catch(() => {});
  };
  try {
    watcher = watch(file, { persistent: false }, () => sample());
    watcher.on('error', () => watcher?.close());
  } catch { /* A filesystem without watches can still export. Unidentified leftovers are kept. */ }
  return {
    sample: () => sample(),
    close: async (diskWasFull = false) => {
      watcher?.close();
      if (diskWasFull) sample(true);
      await pending;
      await original.close().catch(() => {});
    }
  };
}

/** A failed job's old file can only be removed on the original volume, with the recorded directory, inode,
 * creation time and first bytes. Device numbers alone are not stable across a remount.
 * @param {Stage} s @param {Destination | null} here */
export async function discardStage(s, here) {
  const d = s.destination;
  if (!here?.volume || d.dir !== here.dir || d.volume !== here.volume || d.ino !== here.ino || d.born !== here.born) return false;
  const file = await open(s.file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => null);
  if (!file) return false;
  try {
    const born = await file.stat({ bigint: true });
    if (!born.isFile() || String(born.ino) !== s.ino || String(born.birthtimeNs) !== s.born) return false;
    if (s.prefix) {
      // A short signature describes the entire file. A prefix match on a longer file is insufficient.
      const length = s.prefix.length / 2;
      if (length > 64 || (length < 64 && Number(born.size) !== length)) return false;
      const prefix = Buffer.alloc(length);
      if ((await file.read(prefix, 0, length, 0)).bytesRead !== length || prefix.toString('hex') !== s.prefix) return false;
    } else if (born.size !== 0n) return false;
    const now = await lstat(s.file, { bigint: true });
    if (now.ino !== born.ino || now.dev !== born.dev || now.birthtimeNs !== born.birthtimeNs || now.size !== born.size) return false;
    await unlink(s.file);
    return true;
  } finally { await file.close(); }
}

/** @typedef {{ folder: string, ino: string, born: string, destination: Destination }} DraftStage */

/** Keep the identity of a staging directory that this job exclusively created.
 * @param {string} folder @param {Destination | null} destination @returns {Promise<DraftStage | null>} */
export async function observeDraftStage(folder, destination) {
  if (!destination) return null;
  const made = await lstat(folder, { bigint: true });
  await requireDestination(destination);
  if (!made.isDirectory() || String(made.dev) !== destination.dev) return null;
  return { destination, folder, ino: String(made.ino), born: String(made.birthtimeNs) };
}

/** @param {DraftStage} stage */
export async function isOriginalDraftStage(stage) {
  const entry = await lstat(stage.folder, { bigint: true }).catch(() => null);
  return entry?.isDirectory() && String(entry.ino) === stage.ino && String(entry.birthtimeNs) === stage.born;
}

/** On reconnection only remove the original job's empty scaffolding. Any user file or other directory is preserved.
 * @param {DraftStage} stage @param {Destination} here */
export async function discardEmptyDraftStage(stage, here) {
  const original = stage.destination;
  if (!here.volume || here.volume !== original.volume || here.dir !== original.dir || here.ino !== original.ino || here.born !== original.born) return false;
  if (!await isOriginalDraftStage(stage)) return false;
  await rmdir(join(stage.folder, 'media')).catch(() => {});
  return rmdir(stage.folder).then(() => true, () => false);
}
