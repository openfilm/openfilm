// @ts-check
/**
 * A small state file read synchronously to be changed and written back (prefs, saved presets). A file that is not
 * there yet is empty; one that is there but cannot be read throws, as readStore (studio/server/atomic.mjs) does for
 * the files it waits on. Taking a held or unreadable file for an empty store would write over everything it holds.
 */
import { constants, copyFileSync, readFileSync } from 'node:fs';

/**
 * The text of `path`, or null when there is no file yet. Throws when the file exists but cannot be read.
 * @param {string} path @returns {string | null}
 */
export function readStoreSync(path) {
  try { return readFileSync(path, 'utf8').replace(/^\uFEFF/, ''); }
  catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') return null;
    throw error;
  }
}

/**
 * A copy of a store whose text makes no sense (cut short by a power cut, full of zeros) beside it, before a sound one
 * takes its place: nothing of it is lost, and the person can go on. Throws when it cannot be kept, and then nothing is
 * written over it.
 * @param {string} path
 */
export function setAsideSync(path) {
  for (let at = Date.now(); ; at++) {
    try { return copyFileSync(path, `${path}.damaged-${at}`, constants.COPYFILE_EXCL); }
    catch (error) { if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'EEXIST') throw error; }
  }
}

/** A missing file can be created. A damaged one is kept beside it first: it used to refuse every later change for good.
 * @param {string} path @returns {Record<string, unknown>} */
export function readObjectStoreSync(path) {
  const text = readStoreSync(path);
  if (text === null) return {};
  try {
    const raw = JSON.parse(text);
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
  } catch { /* damaged: set aside below */ }
  setAsideSync(path);
  return {};
}
