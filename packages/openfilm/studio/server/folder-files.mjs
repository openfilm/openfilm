// @ts-check
/**
 * A project folder's files as the kernel reads them, knowing no plugin: every file but version control's, Studio's own
 * and packages' (projectFiles), and which are media by their extension (isMediaFile), what the version history keeps
 * by its content outside git (history-store.mjs).
 */
import { readdir, stat } from 'node:fs/promises';
import { posix } from 'node:path';
import { TOOL_DIR } from './projects.mjs';

export const VIDEO = new Set(['mp4', 'mov', 'm4v', 'mkv', 'webm', 'avi']);
export const AUDIO = new Set(['mp3', 'm4a', 'qta', 'wav', 'aac', 'ogg', 'oga', 'opus', 'flac', 'aif', 'aiff', 'aifc', 'caf']);
export const IMAGE = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'tif', 'tiff', 'exr', 'heic', 'psd']);

const extOf = (/** @type {string} */ path) => /\.([A-Za-z0-9]+)$/.exec(path)?.[1].toLowerCase() ?? '';

/** A video, a sound or a picture: kept by its content outside git (history-store.mjs), whatever its size. */
export const isMediaFile = (/** @type {string} */ path) => {
  const ext = extOf(path);
  return VIDEO.has(ext) || AUDIO.has(ext) || IMAGE.has(ext);
};

const NOT_THE_PROJECT = new Set(['.git', 'node_modules', TOOL_DIR, '.DS_Store', 'Thumbs.db']);

/**
 * Every file of the project folder (but Studio's own `.openfilm/`, version control and packages): path → size (0 when
 * `sizes` is false: the walk alone, without asking each file's size).
 * @param {string} root @param {{ sizes?: boolean }} [o] @returns {Promise<Map<string, number>>}
 */
export async function projectFiles(root, { sizes = true } = {}) {
  /** @type {Map<string, number>} */
  const out = new Map();
  const walk = async (/** @type {string} */ rel) => {
    const entries = await readdir(rel ? posix.join(root, rel) : root, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (NOT_THE_PROJECT.has(e.name)) continue;
      const path = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) await walk(path);
      else if (e.isFile()) out.set(path, sizes ? (await stat(posix.join(root, path)).catch(() => null))?.size ?? 0 : 0);
    }
  };
  await walk('');
  return out;
}
