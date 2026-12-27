// @ts-check
/**
 * A camera's card. What is on one is only there until the card is wiped for the next shoot, so it is always copied and
 * never pointed at, whatever was asked for. A card is known by the folders a camera makes at its top (DCIM and the like):
 * the system says of many card readers that they are ordinary disks, and of many ordinary disks that they come out.
 */
import { copyFile, mkdir, readdir, stat, statfs, utimes } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';

/** What cameras, recorders, drones and phones make at the top of a card. */
const CAMERA = /^(DCIM|PRIVATE|AVCHD|M4ROOT|XDROOT|BPAV|MP_ROOT|CLIPS\d{3}|.+\.RDM)$/i;
/** What else is made there, which says nothing by itself. */
const BESIDE = /^(MISC|AVF_INFO|CONTENTS|DATABASE|LOST\.DIR|ANDROID|EOSMISC|CANONMSC|LOG|THM|SONY|VOICE|SYSTEM VOLUME INFORMATION|\$RECYCLE\.BIN)$/i;
/** A folder a camera named, which tells nobody anything: `DCIM`, `100MSDCF`, `CLIP`. */
const NAMED_BY_CAMERA = /^(\d{3}[A-Z0-9_]{5}|CLIP|STREAM|BDMV)$/i;

/** The top of the disk `path` is on when that is one that comes and goes, '' for the computer's own. @param {string} path */
export function diskTop(path) {
  return /^\/Volumes\/[^/]+/.exec(path)?.[0] ?? /^\/(?:run\/)?media\/[^/]+\/[^/]+/.exec(path)?.[0] ?? /^\/mnt\/[^/]+/.exec(path)?.[0]
    ?? (/^[ABD-Z]:/i.test(path) ? `${path.slice(0, 2)}\\` : '');
}

/**
 * The card `path` is on, or null. On a disk that holds other things as well (a drive a card was emptied onto) only what
 * lies in the camera's own folders is taken to be a card's.
 * @param {string} path @param {{ top?: (path: string) => string }} [o] @returns {Promise<{ name: string, top: string } | null>}
 */
export async function cardOf(path, { top = diskTop } = {}) {
  const disk = top(path);
  if (!disk) return null;
  const folders = (await readdir(disk, { withFileTypes: true }).catch(() => [])).filter((one) => one.isDirectory() && !one.name.startsWith('.')).map((one) => one.name);
  if (!folders.some((name) => CAMERA.test(name))) return null;
  const first = relative(disk, resolve(path)).split(sep)[0] ?? '';
  const only = folders.every((name) => CAMERA.test(name) || BESIDE.test(name));
  return only || CAMERA.test(first) ? { name: basename(disk) || disk.slice(0, 1).toUpperCase(), top: disk } : null;
}

/** What something from a card is called in the library: a folder only the camera named goes by the card's name. @param {string} path @param {{ name: string, top: string }} card */
export function nameFromCard(path, card) {
  const own = basename(path);
  return resolve(path) === resolve(card.top) || CAMERA.test(own) || NAMED_BY_CAMERA.test(own) ? card.name : own;
}

/** @typedef {{ from: string, to: string, size: number, taken: Date }} One */
/** Every file at `from`, however deep, and where it goes. @param {string} from @param {string} to @returns {Promise<One[]>} */
async function filesOf(from, to) {
  const info = await stat(from);
  if (!info.isDirectory()) return [{ from, to, size: info.size, taken: info.mtime }];
  /** @type {One[]} */ const all = [];
  for (const entry of await readdir(from, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || (!entry.isDirectory() && !entry.isFile())) continue;
    all.push(...await filesOf(join(from, entry.name), join(to, entry.name)));
  }
  return all;
}

/**
 * A file or folder of a card copied to `to`, each file dated as it was shot. Nothing is written when there is no room for
 * all of it, and it fails when a file did not arrive whole: what is said to be here must be, before the card is wiped.
 * @param {string} from @param {string} to
 * @param {{ onCopied?: ((done: number, all: number) => void) | undefined, free?: (dir: string) => Promise<number> }} [o]
 */
export async function copyFromCard(from, to, { onCopied, free = async (dir) => { const disk = await statfs(dir); return disk.bavail * disk.bsize; } } = {}) {
  const files = await filesOf(from, to);
  if (files.reduce((sum, one) => sum + one.size, 0) > await free(dirname(to))) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
  if ((await stat(from)).isDirectory()) await mkdir(to, { recursive: true });
  onCopied?.(0, files.length);
  for (const [i, one] of files.entries()) {
    await mkdir(dirname(one.to), { recursive: true });
    await copyFile(one.from, one.to);
    if ((await stat(one.to)).size !== one.size) throw Object.assign(new Error(`EIO: ${basename(one.from)} did not arrive whole`), { code: 'EIO' });
    await utimes(one.to, one.taken, one.taken);
    onCopied?.(i + 1, files.length);
  }
}
