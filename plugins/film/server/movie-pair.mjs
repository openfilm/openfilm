// @ts-check
import { constants } from 'node:fs';
import { copyFile, link, lstat } from 'node:fs/promises';
import { extname, join } from 'node:path';

/** Keep an inode shared with the staged caption until the movie has been published.
 * @param {string} part @param {string} destination */
export async function publishCaption(part, destination) {
  try {
    await link(part, destination);
  } catch (error) {
    const code = /** @type {NodeJS.ErrnoException} */ (error).code ?? '';
    if (!['ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EPERM', 'EACCES', 'EMLINK'].includes(code)) throw error;
    await copyFile(part, destination, constants.COPYFILE_EXCL);
  }
}

/** Finish a fully rendered pair interrupted between the two publications. A visible caption that still
 * links to its staging inode identifies the committed stem, including a name changed due to a collision.
 * Never replace a destination or use the text of an unrelated existing caption as proof of ownership.
 * @param {string} dir @param {string[]} names @param {string[]} abandoned */
export async function recoverMoviePairs(dir, names, abandoned) {
  const captionParts = abandoned.filter(name => /\.partial-\d+-[0-9a-f]+\.(srt|vtt)$/i.test(name));
  for (const part of captionParts) {
    const suffix = extname(part);
    const stagedStem = part.slice(0, -suffix.length);
    const originalStem = stagedStem.slice(1, stagedStem.lastIndexOf('.partial-'));
    const family = originalStem.replace(/ [1-9]\d*$/, '');
    const movie = abandoned.find(name => /\.(mp4|mov|webm)$/i.test(name) && name.slice(0, -extname(name).length) === stagedStem);
    if (!movie) continue;
    const caption = await lstat(join(dir, part), { bigint: true }).catch(() => null);
    if (!caption?.isFile() || caption.nlink < 2n) continue;
    const stagedMovie = await lstat(join(dir, movie)).catch(() => null);
    if (!stagedMovie?.isFile() || !stagedMovie.size) continue;

    const matching = [];
    for (const name of names) {
      if (name.startsWith('.') || extname(name).toLowerCase() !== suffix.toLowerCase()) continue;
      const stem = name.slice(0, -suffix.length);
      if (stem !== originalStem && stem.replace(/ [1-9]\d*$/, '') !== family) continue;
      const visible = await lstat(join(dir, name), { bigint: true }).catch(() => null);
      if (visible?.isFile() && visible.dev === caption.dev && visible.ino === caption.ino) matching.push(name);
    }
    if (matching.length !== 1) continue;
    const destination = matching[0].slice(0, -suffix.length) + extname(movie);
    try {
      await link(join(dir, movie), join(dir, destination));
    } catch (error) {
      // Another process may have published first or already swept the staged pair.
      const code = /** @type {NodeJS.ErrnoException} */ (error).code;
      if (code !== 'EEXIST' && code !== 'ENOENT') throw error;
    }
  }
}
