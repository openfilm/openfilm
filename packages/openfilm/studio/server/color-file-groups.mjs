// @ts-check
import { statSync } from 'node:fs';
import { FileError, inside } from './project-paths.mjs';

/** Compare only files in this project. Only the index of the first matching request
 * leaves the server, never a resolved path or a machine's file IDs.
 * @param {string} root @param {unknown} paths */
export function colorFileGroups(root, paths) {
  if (!Array.isArray(paths)) throw new FileError('Expected color file paths');
  const groups = new Map();
  return paths.map((path, index) => {
    if (typeof path !== 'string' || !/\.(ctf|clf)$/i.test(path)) throw new FileError('Expected a color transform');
    try {
      const stat = statSync(inside(root, path), { bigint: true, throwIfNoEntry: false });
      if (!stat?.isFile()) return index;
      const key = `${stat.dev}:${stat.ino}`;
      if (!groups.has(key)) groups.set(key, index);
      return groups.get(key);
    } catch {
      throw new FileError('Cannot identify a color transform inside the project');
    }
  });
}
