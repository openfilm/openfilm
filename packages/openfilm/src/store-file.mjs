// @ts-check
/**
 * A small state file read synchronously to be changed and written back (prefs, saved presets). A file that is not
 * there yet is empty; one that is there but cannot be read throws, as readStore (studio/server/atomic.mjs) does for
 * the files it waits on. Taking a held or unreadable file for an empty store would write over everything it holds.
 */
import { readFileSync } from 'node:fs';

/**
 * The text of `path`, or null when there is no file yet. Throws when the file exists but cannot be read.
 * @param {string} path @returns {string | null}
 */
export function readStoreSync(path) {
  try { return readFileSync(path, 'utf8'); }
  catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') return null;
    throw error;
  }
}

/** A missing file can be created. Never replace malformed preferences with defaults.
 * @param {string} path @returns {Record<string, unknown>} */
export function readObjectStoreSync(path) {
  const text = readStoreSync(path);
  if (text === null) return {};
  const raw = JSON.parse(text);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Expected a preferences object. The file was left unchanged.');
  return raw;
}
