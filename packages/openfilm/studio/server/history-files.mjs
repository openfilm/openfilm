// @ts-check
/**
 * Which files of a project's folder a version of it holds (history.mjs): what the plugins on keep (plugin-hooks.mjs
 * `kept`: the film library's film.html and every file it uses, media too), every other file of the folder that is not a
 * video, a sound or a picture nor larger than UNUSED_MAX, and what the workbenches show.
 */
import { filesOf, namedIn, projectState } from '../../src/project-folder.mjs';
import { isMediaFile, projectFiles } from './folder-files.mjs';
import { historyHooks } from './plugin-hooks.mjs';

/** Larger than this, a file the film does not use is not kept (a disk image, an archive, a project of another app). */
export const UNUSED_MAX = 50 << 20;

/* what is never the project's own, wherever it is: a tool's dot folder or file, what builds and packages make */
const NOT_KEPT = /(^|\/)(\.[^/]*|node_modules|dist|build)(\/|$)/;

/**
 * The files a version of the folder at `root` holds: path → size. What the plugins on keep; the folder's others but
 * videos, sounds and pictures, files over UNUSED_MAX, and what NOT_KEPT says; and what the workbenches show
 * (workbenchState: their state in .openfilm/, with the files it names). A project with no film yet
 * (src/project-folder.mjs) is kept all the same.
 * @param {string} root @returns {Promise<Map<string, number>>}
 */
export async function versionFiles(root) {
  /** @type {Map<string, number>} */
  const held = new Map();
  for (const hooks of await historyHooks()) {
    if (!hooks.kept) continue;
    for (const [path, size] of await hooks.kept(root)) held.set(path, size);
  }
  for (const [path, size] of await projectFiles(root)) {
    if (!held.has(path) && !isMediaFile(path) && size <= UNUSED_MAX && !NOT_KEPT.test(path)) held.set(path, size);
  }
  for (const [path, size] of await workbenchState(root)) if (!held.has(path)) held.set(path, size);
  return held;
}

/**
 * What the workbenches show of the folder at `root` that a version would otherwise leave out, as it is in Studio's
 * folder (the plugins' `opens` there, project-folder.mjs projectState: a board), and every file of the project such a
 * file names (namedIn: the pictures and videos a board shows), media too. So a version is the boards as they were, with
 * what is on them. path → size.
 * @param {string} root @returns {Promise<Map<string, number>>}
 */
export async function workbenchState(root) {
  const out = new Map(filesOf(root, projectState()).map((f) => [f.name, f.size]));
  for (const [path, size] of await namedIn(root, [...out.keys()])) if (!out.has(path) && !NOT_KEPT.test(path)) out.set(path, size);
  return out;
}
