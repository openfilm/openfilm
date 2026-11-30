// @ts-check
/**
 * A folder's files as the kernel's version history and its plugins read them (a version's are read the same way,
 * history-store.mjs versionView): by folder-relative path with `/`, nothing written.
 */
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { mediaReferences, referenceSource } from '../../src/media-links.mjs';

/**
 * A project's files as history and its plugins read them, by folder-relative path with `/`. `size`: a file's bytes, or null
 * when there is no such file; `list`: the files in a folder (not its folders), or null; `text`: a file's text, or null.
 * @typedef {{ size(path: string): Promise<number | null>, list(dir: string): Promise<string[] | null>, text(path: string): Promise<string | null> }} FolderView
 */


/**
 * The project folder at `root` as a View. A link is followed to what it points at (a file outside the folder is read
 * as the link's content, as a browser loading the page would).
 * @param {string} root @returns {FolderView}
 */
export function folderView(root) {
  const abs = (/** @type {string} */ path) => {
    const file = join(root, path);
    return referenceSource(root, file) ?? file;
  };
  return {
    async size(path) {
      const info = await stat(abs(path)).catch(() => null);
      return info?.isFile() ? info.size : null;
    },
    async list(dir) {
      const entries = await readdir(abs(dir || '.'), { withFileTypes: true }).catch(() => null);
      const out = [];
      for (const e of entries ?? []) {
        if (e.isFile()) out.push(e.name);
        else if (e.isSymbolicLink() && (await stat(abs(dir ? `${dir}/${e.name}` : e.name)).catch(() => null))?.isFile()) out.push(e.name);
      }
      for (const ref of mediaReferences(root)) {
        if (!ref.directory && posix.dirname(ref.name) === (dir || '.') && referenceSource(root, join(root, ref.name))) out.push(posix.basename(ref.name));
      }
      return entries || out.length ? out : null;
    },
    async text(path) {
      return readFile(abs(path), 'utf8').catch(() => null);
    },
  };
}

