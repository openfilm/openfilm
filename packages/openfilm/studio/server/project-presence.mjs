// @ts-check
import { statSync } from 'node:fs';

/**
 * A project needs its folder. What is in it is the plugins' to check (a film missing its film.html is the film
 * library's, plugins/film/watch.mjs): a folder whose files are unfinished is still one the person or agent can fix.
 * Nothing is created while checking presence.
 * @param {string} root @returns {'folder' | undefined}
 */
export function projectMissing(root) {
  if (!statSync(root, { throwIfNoEntry: false })?.isDirectory()) return 'folder';
  return undefined;
}
