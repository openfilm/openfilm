// @ts-check
import { constants, lstatSync, readdirSync, realpathSync, renameSync, rmdirSync } from 'node:fs';
import { access, cp, lstat, mkdir, mkdtemp, readFile, readlink, rm, stat, symlink } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { chosenFolder, libraryDefault, libraryRoot, requireOutsideInstallation, savedBeside, savedOwn, savedRoot, savedTarget, setSharedPrefs, usableFolder } from '../../src/locations.mjs';
import { HttpError } from './http.mjs';

/** Only recreate the managed Saved directory itself, never its parents or a missing link target. */
export async function ensureConfiguredSaved(/** @type {string} */ path) {
  let entry;
  try { entry = await lstat(path); }
  catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT') return false;
  }
  if (entry) return entry.isDirectory() || (entry.isSymbolicLink() && (await stat(path).catch(() => null))?.isDirectory() === true);
  if (process.env.OPENFILM_SAVED || path !== chosenFolder('savedFolder') || savedOwn() || path !== savedBeside()) return false;
  try {
    if (!(await stat(libraryRoot())).isDirectory()) return false;
    requireOutsideInstallation(path);
    await mkdir(path);
    return true;
  } catch (error) {
    // Another reader may have created it first. A file or link in its place is still unavailable.
    if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'EEXIST') return false;
    return (await lstat(path).catch(() => null))?.isDirectory() === true;
  }
}

const within = (/** @type {string} */ root, /** @type {string} */ path) => {
  const back = relative(root, path);
  return !isAbsolute(back) && back.split(sep)[0] !== '..';
};

/** Windows directory connections are junctions. Use the catalog for their type even when the disk is offline. */
async function directoryLinks(/** @type {string} */ root) {
  const data = await readFile(join(root, '.openfilm-library.json'), 'utf8').then(JSON.parse).catch(() => null);
  return new Set(Array.isArray(data?.snapshot?.folders) ? data.snapshot.folders : []);
}

/** Copy the whole library, including its catalog, without copying the originals of linked media. */
async function copySaved(/** @type {string} */ from, /** @type {string} */ part, /** @type {string} */ to) {
  const knownDirs = process.platform === 'win32' ? await directoryLinks(from) : null;
  await cp(from, part, {
    recursive: true, force: false, errorOnExist: true, preserveTimestamps: true, mode: constants.COPYFILE_FICLONE,
    async filter(source, destination) {
      // The catalog's writer owns these temporary files only at the old location.
      if (/^\.openfilm-library\.json\.[a-f0-9]{12}\.tmp$/.test(relative(from, source))) return false;
      if (!(await lstat(source)).isSymbolicLink()) return true;
      const target = resolve(dirname(source), await readlink(source));
      const movedTarget = within(from, target) ? join(to, relative(from, target)) : target;
      const name = `saved/${relative(from, source).split(sep).join('/')}`;
      const directory = knownDirs && (knownDirs.has(name) || (await stat(source).catch(() => null))?.isDirectory());
      await symlink(movedTarget, destination, directory ? 'junction' : 'file');
      return false;
    },
  });
}

/**
 * Commit the new projects folder and its Saved folder together, after the complete library is on the new disk.
 * Returns the old library, which the caller can recycle after updating project references.
 * @param {string | null} projects
 */
export async function chooseStorage(projects) {
  const previousProjects = chosenFolder('projectsFolder');
  const saved = resolve(savedRoot());
  const target = resolve(savedTarget(projects));
  const projectsPath = resolve(projects ?? libraryDefault());
  const storeProjects = () => setSharedPrefs({ projectsFolder: projects });
  const source = lstatSync(saved, { throwIfNoEntry: false });
  const realSaved = source ? realpathSync.native(saved) : saved;
  if (within(saved, projectsPath) || within(realSaved, projectsPath)) throw new HttpError(400, 'Choose a projects folder outside the asset library.');
  if (projects !== null) {
    try { usableFolder(projects); } catch (e) { throw new HttpError(400, /** @type {Error} */ (e).message); }
    if (within(realSaved, realpathSync.native(projects))) throw new HttpError(400, 'Choose a projects folder outside the asset library.');
  }
  try {
    requireOutsideInstallation(projectsPath);
    if (relative(saved, target)) requireOutsideInstallation(target);
  } catch (e) { throw new HttpError(400, /** @type {Error} */ (e).message); }

  if (!relative(saved, target)) {
    storeProjects();
    return null;
  }
  return publishSaved(target, { projectsFolder: projects }, previousProjects);
}

/** Not around the projects folder, nor within a project of it. @param {string} target */
function notTheProjects(target) {
  /* as on disk (links, /var and /private/var on macOS), its nearest folder that is there resolved */
  /** @type {(p: string) => string} */
  const real = (p) => { try { return realpathSync.native(p); } catch { return dirname(p) === p ? p : join(real(dirname(p)), basename(p)); } };
  const projects = real(resolve(libraryRoot()));
  const at = real(target);
  if (within(at, projects)) throw new HttpError(400, 'Choose a folder outside the projects folder.');
  /* in the projects folder, only at its top (a project's own folder is the project's) */
  if (within(projects, at) && relative(projects, at).split(sep).length > 1) throw new HttpError(400, 'That folder is inside a project: choose another one.');
}

/**
 * Give the asset library a place of its own (Settings → Storage): `folder` is where the person pointed (a folder named
 * Saved is the library itself; any other keeps it in a Saved folder inside, as the projects folder does). null: back
 * with the projects folder. The library is copied whole before the new place is kept, then the old copy is returned
 * for the caller to recycle once references are updated. null back: nothing had to move.
 * @param {string | null} folder
 */
export async function chooseSaved(folder) {
  if (process.env.OPENFILM_SAVED) throw new HttpError(409, 'OPENFILM_SAVED sets where the asset library is.');
  const saved = resolve(savedRoot());
  let target;
  if (folder === null) target = resolve(savedBeside());
  else {
    if (!isAbsolute(folder)) throw new HttpError(400, 'Choose a folder by its full path.');
    target = resolve(basename(folder).toLowerCase() === 'saved' ? folder : join(folder, 'Saved'));
    notTheProjects(target);
    try { usableFolder(dirname(target)); requireOutsideInstallation(target); } catch (e) { throw new HttpError(400, /** @type {Error} */ (e).message); }
  }
  const patch = { savedOwn: folder !== null };
  if (!relative(saved, target)) {
    setSharedPrefs({ ...patch, savedFolder: folder === null && !chosenFolder('savedFolder') ? null : target });
    return null;
  }
  return publishSaved(target, patch, chosenFolder('projectsFolder'));
}

/**
 * Copy the library whole to `target`, then keep it there (with `patch`, in the same write), unless the storage
 * locations changed meanwhile. Returns the old library, or null when there was none to move.
 * @param {string} target @param {Record<string, unknown>} patch @param {string | null} previousProjects
 */
async function publishSaved(target, patch, previousProjects) {
  const saved = resolve(savedRoot());
  const source = lstatSync(saved, { throwIfNoEntry: false });
  const realSaved = source ? realpathSync.native(saved) : saved;
  if (source && !source.isDirectory()) throw new HttpError(409, `The asset library cannot be moved from ${saved}.`);
  if (!source && chosenFolder('savedFolder')) throw new HttpError(409, `The asset library is unavailable at ${saved}. Reconnect its disk and try again.`);

  let stage;
  try {
    const parent = dirname(target);
    await mkdir(parent, { recursive: true });
    const realTarget = join(realpathSync.native(parent), relative(parent, target));
    if (within(realSaved, realTarget) || within(realTarget, realSaved)) throw new HttpError(400, 'Choose a folder outside the asset library.');
    const existing = lstatSync(target, { throwIfNoEntry: false });
    if (existing && (!existing.isDirectory() || readdirSync(target).length > 0)) {
      throw new HttpError(409, `The asset library cannot move because ${target} is already in use. Choose another folder.`);
    }
    await access(parent, constants.W_OK);
    stage = await mkdtemp(join(parent, '.openfilm-moving-'));
    const part = join(stage, 'Saved');
    if (source) await copySaved(realSaved, part, realTarget);
    else await mkdir(part);

    if (previousProjects !== chosenFolder('projectsFolder') || relative(savedRoot(), saved)) {
      throw new HttpError(409, 'Storage locations changed while the asset library was being copied. Try again.');
    }
    // Publish the complete library. An empty target is safe to remove, including one made while copying.
    if (lstatSync(target, { throwIfNoEntry: false })) rmdirSync(target);
    renameSync(part, target);
    try { setSharedPrefs({ ...patch, savedFolder: target }); }
    catch (e) { renameSync(target, part); throw e; }
    return source ? saved : null;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(409, `Could not move the asset library to ${target}. ${/** @type {Error} */ (e).message}`);
  } finally {
    if (stage) await rm(stage, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * A library that is not where it was can not be moved from there. It is used where it is now (`find`: the person points
 * at it, moved or renamed by hand, or on a disk that goes by another name), or an empty one is begun in the folder
 * chosen (`fresh`). What is on the old disk stays as it is, and nothing is copied. While the library is there it is
 * moved instead (chooseSaved).
 * @param {unknown} folder @param {'find' | 'fresh'} how
 */
export async function replaceSaved(folder, how) {
  if (process.env.OPENFILM_SAVED) throw new HttpError(409, 'OPENFILM_SAVED sets where the asset library is.');
  if (typeof folder !== 'string' || !isAbsolute(folder)) throw new HttpError(400, 'Choose a folder by its full path.');
  const isFolder = (/** @type {string} */ path) => stat(path).then((at) => at.isDirectory(), () => false);
  if (await isFolder(savedRoot())) throw new HttpError(409, 'The asset library is where it was.');
  /* a library has what is in it written down; pointed at from outside, it is the Saved folder in there */
  const isLibrary = (/** @type {string} */ path) => stat(join(path, '.openfilm-library.json')).then((at) => at.isFile(), () => false);
  const inThere = basename(folder).toLowerCase() === 'saved' ? resolve(folder) : join(resolve(folder), 'Saved');
  const found = await isLibrary(folder) ? resolve(folder) : await isLibrary(inThere) ? inThere : null;
  if (!found && how === 'find') throw new HttpError(404, `There is no asset library in ${folder}.`);
  const target = found ?? inThere;
  notTheProjects(target);
  try { usableFolder(target); } catch (e) { throw new HttpError(400, /** @type {Error} */ (e).message); }
  setSharedPrefs({ savedOwn: Boolean(relative(savedBeside(), target)), savedFolder: target });
}
