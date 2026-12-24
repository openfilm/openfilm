// @ts-check
/**
 * Read-only copies of saved versions on the projects' origin. Previews never check out the working project or borrow its
 * current media. Repeated requests share a preparation; failed copies can be retried. The last KEPT are kept, and they
 * are removed when Studio closes.
 *
 * A copy is a folder in the project's own cache, on the project's disk, so its media takes no room: a clone, or a second
 * name of what the history keeps, as it is only ever read. No watch looks in there.
 */
import { randomBytes } from 'node:crypto';
import { readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { folderIn, removeFile } from './atomic.mjs';
import { copyVersion, HistoryError } from './history.mjs';
import { TOOL_DIR } from './projects.mjs';

/** How many versions' copies are kept. */
const KEPT = 3;
/** One left behind by a Studio that did not close is removed after this long (ms). */
const LEFT_MS = 86_400_000;

const folderOf = (/** @type {string} */ root) => join(root, TOOL_DIR, 'cache', 'version-previews');
const gone = (/** @type {string} */ path) => removeFile(path, { recursive: true, force: true }).catch(() => {});

/** Remove what other Studios left in `dir`, by its name and its age. */
async function clearLeft(/** @type {string} */ dir, /** @type {RegExp} */ name) {
  for (const entry of await readdir(dir).catch(() => /** @type {string[]} */ ([]))) {
    const info = name.test(entry) ? await stat(join(dir, entry)).catch(() => null) : null;
    if (info && Date.now() - info.mtimeMs > LEFT_MS) await gone(join(dir, entry));
  }
}

export function createHistoryPreviews() {
  /** @type {Map<string, Promise<{ path: string, missing: string[] }>>} the copies, the one used last at the end */
  const copies = new Map();
  /** @type {Set<string>} the projects whose left-behind copies were looked for */
  const cleared = new Set();
  let closed = false;
  /* the copies used longest ago go, past KEPT: one looked at again is copied again */
  const trim = () => {
    for (const [key, copy] of [...copies].slice(0, Math.max(0, copies.size - KEPT))) {
      copies.delete(key);
      void copy.then((prepared) => gone(prepared.path), () => {});
    }
  };
  return {
    /** @param {string} root @param {string} commit */
    get(root, commit) {
      if (closed) throw new HistoryError('version previews are closed', 503);
      if (!/^[0-9a-f]{7,64}$/.test(commit)) throw new HistoryError('which version?', 400, 'none');
      const key = `${root}\0${commit}`;
      let copy = copies.get(key);
      /* used again: the last used */
      if (copy) { copies.delete(key); copies.set(key, copy); }
      if (!copy) {
        copy = (async () => {
          if (!cleared.size) await clearLeft(tmpdir(), /^openfilm-history-preview-/);
          if (!cleared.has(root)) { cleared.add(root); await clearLeft(folderOf(root), /./); }
          const path = join(folderOf(root), `${commit.slice(0, 12)}-${randomBytes(4).toString('hex')}`);
          await folderIn(root, path);
          try {
            const { missing } = await copyVersion(root, commit, path, { share: true });
            return { path, missing };
          } catch (e) {
            await gone(path);
            copies.delete(key);
            throw e;
          }
        })();
        copies.set(key, copy);
        trim();
      }
      return copy;
    },
    /** Forget deleted versions, including their prepared read-only files.
     * @param {string} root @param {string[]} commits
     */
    async invalidate(root, commits) {
      const pending = [...copies.entries()].filter(([key]) => {
        const [folder, id] = key.split('\0');
        return folder === root && commits.some((commit) => commit.startsWith(id));
      });
      for (const [key] of pending) copies.delete(key);
      await Promise.all(pending.map(async ([, copy]) => {
        const prepared = await copy.catch(() => null);
        if (prepared) await gone(prepared.path);
      }));
    },
    async close() {
      closed = true;
      const prepared = await Promise.allSettled(copies.values());
      await Promise.all(prepared.map((r) => r.status === 'fulfilled' ? gone(r.value.path) : undefined));
      copies.clear();
    },
  };
}
