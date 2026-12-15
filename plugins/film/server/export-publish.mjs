// @ts-check
import { execFile } from 'node:child_process';
import { lstatSync, rmdirSync, unlinkSync } from 'node:fs';
import { setImmediate as immediate } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { link, lstat, mkdir, open, readdir, readlink, rename, rmdir, symlink, unlink } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { getSystemErrorName, promisify } from 'node:util';

const execute = promisify(execFile);
// macOS ships this bridge and renamex_np. No compiler, Apple events or target application is involved.
const exclusiveMove = `
ObjC.import('stdlib');
ObjC.bindFunction('renamex_np', ['int', ['char *', 'char *', 'unsigned int']]);
ObjC.bindFunction('__error', ['int *', []]);
function run(argv) {
  return $.renamex_np(argv[0], argv[1], 4) === 0 ? 0 : $.__error()[0]; // RENAME_EXCL
}`;

/** @param {unknown} error */
const codeOf = (error) => /** @type {NodeJS.ErrnoException} */ (error)?.code ?? '';
/** @param {string} path */
const identity = (path) => lstat(path, { bigint: true });
/** A Mac numbers a file on exFAT or FAT by its first cluster, and by a negative placeholder until it has one. macOS 26
 * settles the number as the file is written; on macOS 27.2 a written file was seen to keep the placeholder until it was
 * closed. So a placeholder read before is the same file's as the number there now when its creation time and size are.
 * @param {import('node:fs').BigIntStats} now @param {import('node:fs').BigIntStats} was */
const sameEntry = (now, was) => now.dev === was.dev && now.birthtimeNs === was.birthtimeNs
  && (now.ino === was.ino || was.ino < 0n && now.ino > 0n && now.isFile() && now.size === was.size);
/** @param {string} path @param {import('node:fs').BigIntStats} was */
async function stillOwned(path, was) {
  const now = await identity(path).catch(() => null);
  return now && sameEntry(now, was);
}
/* EISDIR: what Node calls Windows' ERROR_INVALID_FUNCTION, its answer on a drive with no hard links (exFAT, FAT) */
const cannotLink = new Set(['ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EACCES', 'EPERM', 'EMLINK', 'EXDEV', 'EISDIR']);
const cannotFlush = new Set(['ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EINVAL']);
const entryDocument = /^(film\.html|draft_(content|info|meta_info)\.json)$|\.(fcpxml|xml|otio)$/i;
class ChangedFolder extends Error {}

/** A Mac's own `._name` beside `name`: where it keeps a file's extended attributes on a volume with no place for them
 * (exFAT, FAT, some shares). It writes one beside each copy as well, over any that was copied there: never the export's.
 * @param {string} name @param {Set<string>} beside the names in its folder */
export const isCompanion = (name, beside) => process.platform === 'darwin' && name.startsWith('._') && beside.has(name.slice(2));

/** What was written under the export's own name is not there any more: something else took the name, or moved it, meanwhile.
 * Not EEXIST (a name in use before anything was written): here a whole copy of the export may be left on the drive. */
class ReplacedExport extends Error {
  code = 'EXPORT_REPLACED';
  /** @param {string} path */
  constructor(path) { super(`The export changed while it was being saved: ${path}. Check that folder, then export again.`); }
}

/** Whether to try the next name after an export could not be placed. A name in use costs nothing to pass over. A lost
 * copy is as big as the export, so there is one more and no third: a drive on which it happens every time would fill up. */
export function nameRetries() {
  let lost = 0;
  return (/** @type {unknown} */ error) => codeOf(error) === 'EEXIST' || codeOf(error) === 'EXPORT_REPLACED' && ++lost < 2;
}

/** Record the identity from the still-open descriptor after the write (see `sameEntry` for a file whose number is not
 * settled by then). Another process can replace the pathname at any time.
 * @param {string} dest @param {number | undefined} mode
 * @param {(proof: import('node:fs').BigIntStats) => void} claimed
 * @param {(fd: import('node:fs/promises').FileHandle) => Promise<void>} fill */
async function writeClaimed(dest, mode, claimed, fill) {
  const writer = await open(dest, 'wx', mode);
  try {
    await fill(writer);
  } finally {
    try { claimed(await writer.stat({ bigint: true })); }
    finally { await writer.close(); }
  }
}

/** Copy into a new file descriptor. Never reopen or rename over the destination while filling it.
 * @param {string} src @param {string} dest @param {AbortSignal} signal
 * @param {(proof: import('node:fs').BigIntStats) => void} claimed
 * @param {() => Promise<void>} [start] for a file delivered by itself: run once its name is claimed */
async function copyExclusive(src, dest, signal, claimed, start) {
  const reader = await open(src, 'r');
  try {
    const mode = (await reader.stat()).mode;
    await writeClaimed(dest, mode & 0o777, claimed, async (writer) => {
      if (start) await start();
      const buffer = Buffer.allocUnsafe(1024 * 1024);
      let count;
      while ((count = (await reader.read(buffer)).bytesRead)) {
        signal.throwIfAborted();
        for (let pos = 0; pos < count;) {
          const { bytesWritten } = await writer.write(buffer, pos, count - pos);
          if (!bytesWritten) throw new Error('The export folder stopped accepting data.');
          pos += bytesWritten;
        }
      }
      /* still a placeholder: none of it is on the drive yet. Flushed, the number is the file's own, and what the drive
         refuses is an error now, before the staged file goes. (A folder's files, thousands at times, are not: too slow.) */
      if (start && (await writer.stat({ bigint: true })).ino < 0n) {
        await writer.sync().catch((error) => { if (!cannotFlush.has(codeOf(error))) throw error; });
      }
    });
  } finally { await reader.close(); }
}

/** @param {string} path @param {import('node:fs').BigIntStats} proof */
export async function removePublishedFile(path, proof) {
  if (await stillOwned(path, proof)) await unlink(path);
}

/** Keep the complete staged source for a retry even if a destination is replaced during a copy.
 * @param {string} src @param {string} dest @param {AbortSignal} signal */
export async function publishFile(src, dest, signal) {
  signal.throwIfAborted();
  const original = await identity(src);
  try {
    await link(src, dest);
    return original;
  } catch (error) {
    if (!cannotLink.has(codeOf(error))) throw error;
  }
  const marker = join(dirname(dest), `OpenFilm - incomplete export - ${randomUUID()}.txt`);
  /** @type {import('node:fs').BigIntStats | undefined} */
  let proof, markerProof;
  try {
    await copyExclusive(src, dest, signal, (opened) => { proof = opened; }, async () => {
      await writeClaimed(marker, undefined, (opened) => { markerProof = opened; },
        (notice) => notice.writeFile(`The export of ${basename(dest)} has not finished. If the app was interrupted, export again before using this file.\n`));
    });
    signal.throwIfAborted();
    if (!proof || !await stillOwned(dest, proof)) throw new ReplacedExport(dest);
    return proof;
  } catch (error) {
    if (proof) await removePublishedFile(dest, proof);
    throw error;
  } finally {
    if (markerProof) await removePublishedFile(marker, markerProof);
  }
}

/** @typedef {Map<string, import('node:fs').BigIntStats>} FolderEntries */
/** @typedef {(undo: () => Promise<void>, moved: boolean) => void} RememberFolder */

/** On the Mac's local volume an exclusive rename preserves the identities in the hidden tree.
 * Record them before publication. Never infer ownership from a later listing of the visible folder.
 * @param {string} from @param {string} to @param {AbortSignal} signal */
async function stagedEntries(from, to, signal) {
  /** @type {FolderEntries} */
  const owned = new Map([[to, await identity(from)]]);
  /** @param {string} src @param {string} dest */
  async function visit(src, dest) {
    const names = await readdir(src);
    for (let i = 0; i < names.length; i += 16) {
      signal.throwIfAborted();
      const batch = names.slice(i, i + 16);
      const proofs = await Promise.all(batch.map((name) => identity(join(src, name))));
      for (const [index, name] of batch.entries()) {
        const child = join(dest, name);
        owned.set(child, proofs[index]);
        if (proofs[index].isDirectory()) await visit(join(src, name), child);
      }
    }
  }
  await visit(from, to);
  return owned;
}

/** Local volumes only. Recheck every parent and the leaf without yielding between checking and
 * removing that entry. A replaced path, a changed file or any unrecorded child must survive.
 * @param {string} root @param {FolderEntries} owned */
async function undoLocalFolder(root, owned) {
  let count = 0;
  for (const [path, proof] of [...owned].reverse()) {
    if (++count % 32 === 0) await immediate();
    try {
      let current = true;
      for (let dir = path; dir !== root;) {
        dir = dirname(dir);
        const parent = owned.get(dir);
        if (!parent?.isDirectory() || !sameEntry(lstatSync(dir, { bigint: true }), parent)) { current = false; break; }
      }
      if (!current) continue;
      const now = lstatSync(path, { bigint: true });
      if (!sameEntry(now, proof)) continue;
      if (now.isDirectory()) rmdirSync(path);
      else if (now.mtimeNs === proof.mtimeNs && now.size === proof.size && now.mode === proof.mode) unlinkSync(path);
    } catch { /* missing, nonempty, or no longer accessible */ }
  }
}

/**
 * Filesystems that lack an exclusive directory rename receive the complete staged tree under
 * an exclusively created directory. A visible notice survives a process/power loss. Editor
 * documents arrive after media. Cleanup only removes this operation's identified entries.
 * False when the name is in use; a folder that changed while it was being filled is an error (ReplacedExport).
 * @param {string} from @param {string} to @param {AbortSignal} signal @param {RememberFolder} [remember]
 */
export async function publishOnMount(from, to, signal, remember) {
  try { await mkdir(to); } catch (e) { if (codeOf(e) === 'EEXIST') return false; throw e; }
  const root = await identity(to);
  /** @type {Map<string, import('node:fs').BigIntStats>} */
  const owned = new Map([[to, root]]);
  const marker = join(to, `OpenFilm - incomplete export - ${randomUUID()}.txt`);
  /** @param {string} path */
  async function parentsOwned(path) {
    for (let dir = dirname(path); ; dir = dirname(dir)) {
      const proof = owned.get(dir);
      if (!proof || !await stillOwned(dir, proof)) return false;
      if (dir === to) return true;
    }
  }
  /** @param {string} path */
  async function check(path) {
    signal.throwIfAborted();
    const notice = owned.get(marker);
    if (!notice || !await stillOwned(marker, notice) || !await parentsOwned(path)) throw new ChangedFolder();
  }
  /** @param {string} src @param {string} dest */
  async function transfer(src, dest) {
    await check(dest);
    try {
      await link(src, dest);
      owned.set(dest, await identity(src));
    } catch (e) {
      if (!cannotLink.has(codeOf(e))) throw e;
      await copyExclusive(src, dest, signal, (proof) => owned.set(dest, proof));
    }
    if (!await stillOwned(dest, /** @type {import('node:fs').BigIntStats} */ (owned.get(dest)))) throw new ChangedFolder();
  }
  /** @type {Array<[string, string]>} */
  const documents = [];
  /** @param {string} src @param {string} dest */
  async function copyTree(src, dest) {
    const entries = await readdir(src, { withFileTypes: true });
    const names = new Set(entries.map((e) => e.name));
    for (const e of entries) {
      if (isCompanion(e.name, names)) continue;
      const child = join(src, e.name), out = join(dest, e.name);
      await check(out);
      if (e.isDirectory()) {
        await mkdir(out);
        owned.set(out, await identity(out));
        await copyTree(child, out);
      } else if (e.isSymbolicLink()) {
        await symlink(await readlink(child), out);
        owned.set(out, await identity(out));
      } else if (!e.isFile()) throw new Error(`The export folder contains an unsupported entry: ${child}`);
      else if (entryDocument.test(e.name)) documents.push([child, out]);
      else await transfer(child, out);
    }
  }
  try {
    await writeClaimed(marker, undefined, (proof) => { owned.set(marker, proof); },
      (notice) => notice.writeFile('This OpenFilm export has not finished. If the app was interrupted, export again before using this folder.\n'));
    await copyTree(from, to);
    for (const [src, dest] of documents) await transfer(src, dest);
    for (const [path, proof] of owned) {
      signal.throwIfAborted();
      if (!await stillOwned(path, proof)) throw new ChangedFolder();
    }
    await unlink(marker);
    owned.delete(marker);
    remember?.(() => undoLocalFolder(to, owned), false);
    return true;
  } catch (error) {
    for (const [path, proof] of [...owned].reverse()) {
      if (path !== to && !await parentsOwned(path) || !await stillOwned(path, proof)) continue;
      if (proof.isDirectory()) await rmdir(path).catch(() => {});
      else await unlink(path).catch(() => {});
    }
    if (error instanceof ChangedFolder || codeOf(error) === 'EEXIST') throw new ReplacedExport(to);
    throw error;
  }
}

/** @param {string} from @param {string} to @param {AbortSignal} signal @param {RememberFolder} [remember] */
export async function publishFolder(from, to, signal, remember) {
  signal.throwIfAborted();
  if (process.platform === 'darwin') {
    const staged = remember ? await stagedEntries(from, to, signal) : null;
    signal.throwIfAborted();
    // If the bridge is unavailable (for example, a managed Mac), retain the non-overwriting copy route.
    const result = await execute('/usr/bin/osascript', ['-l', 'JavaScript', '-e', exclusiveMove, '--', from, to])
      .then(({ stdout }) => /^\d+$/.test(stdout.trim()) ? Number(stdout.trim()) : null, () => null);
    if (result === 0) {
      if (staged) remember?.(() => undoLocalFolder(to, staged), true);
      return true;
    }
    if (result !== null) {
      const code = getSystemErrorName(-result);
      if (code === 'EEXIST' || code === 'ENOTEMPTY') return false;
      if (!['ENOTSUP', 'EOPNOTSUPP', 'ENOSYS'].includes(code)) {
        throw Object.assign(new Error(`Could not publish the export folder: ${code} (${to})`), { code });
      }
    }
  } else if (process.platform === 'win32') {
    // Windows cannot replace another directory with a directory rename.
    try { await renameSafely(from, to); return true; }
    catch (e) {
      if (['EEXIST', 'ENOTEMPTY', 'EACCES', 'EPERM'].includes(codeOf(e)) && await identity(to).catch(() => null)) return false;
      throw e;
    }
  }
  return publishOnMount(from, to, signal, remember);
}

/**
 * A rename that rides out Windows: a file that a virus scanner, the search indexer or an editor watching its folder holds
 * for a moment refuses to move (EPERM, EACCES, EBUSY), and is let go a moment later. Tried again for a few seconds, as
 * tools on Windows do; any other error, or a hold that lasts, is the error.
 * @param {string} from @param {string} to
 */
export async function renameSafely(from, to) {
  for (let i = 1; ; i++) {
    try {
      await rename(from, to);
      return;
    } catch (e) {
      if (i >= 12 || !['EPERM', 'EACCES', 'EBUSY'].includes(/** @type {NodeJS.ErrnoException} */ (e).code ?? '')) throw e;
      await new Promise((r) => setTimeout(r, i * 100));
    }
  }
}
