// @ts-check
/**
 * Files of the library copied out into a folder of this computer the person chose, each as it is: where the disk can, it
 * takes no room. What is in that folder already is never written over: a copy of a name that is there is numbered.
 */
import { constants } from 'node:fs';
import { cp, lstat, stat } from 'node:fs/promises';
import { basename, extname, isAbsolute, join } from 'node:path';

/** A name that is free in `dir`: the one it has, else with the first number that is. @param {string} dir @param {string} name */
async function freeIn(dir, name) {
  const ext = extname(name);
  const stem = name.slice(0, name.length - ext.length);
  for (let n = 1; ; n += 1) {
    const at = join(dir, n === 1 ? name : `${stem} ${n}${ext}`);
    // eslint-disable-next-line no-await-in-loop
    if (!await lstat(at).catch(() => null)) return at;
  }
}

/** @param {readonly string[]} files their paths on the disk @param {string} to a folder @returns {Promise<{ done: string[], failed: string[] }>} where each is now, and those that could not be copied */
export async function copyOut(files, to) {
  if (!isAbsolute(to) || !(await stat(to).catch(() => null))?.isDirectory()) throw Object.assign(new Error('That folder is not there.'), { status: 400 });
  /** @type {string[]} */
  const done = [];
  /** @type {string[]} */
  const failed = [];
  for (const file of files) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const at = await freeIn(to, basename(file));
      // eslint-disable-next-line no-await-in-loop
      await cp(file, at, { recursive: true, dereference: true, errorOnExist: true, force: false, mode: constants.COPYFILE_FICLONE, preserveTimestamps: true });
      done.push(at);
    } catch { failed.push(basename(file)); }
  }
  return { done, failed };
}
