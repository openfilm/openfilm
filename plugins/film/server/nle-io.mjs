// @ts-check
import { eachLimited } from 'openfilm/kernel/server/clone';
import { draftCache, draftEngineVersion } from './draft-media.mjs';

/** @typedef {import('./nle.mjs').NleFile} NleFile */

/**
 * Media facts for the motion and layout passes need no browser. Open the timeline while checking
 * its validated still paths. Both operations must finish before the scratch folder can be removed.
 * @template {{ close: () => Promise<void> }} T
 * @param {Promise<T>} opening @param {Set<string>} stills
 * @param {(path: string) => Promise<unknown>} factsOf @param {AbortSignal} signal
 */
export async function openWithStills(opening, stills, factsOf, signal) {
  if (!stills.size) return opening;
  const [opened, checked] = await Promise.allSettled([opening, eachLimited([...stills], 4, async path => {
    signal.throwIfAborted();
    await factsOf(path);
  })]);
  if (opened.status === 'rejected') throw opened.reason;
  if (checked.status === 'rejected' || signal.aborted) {
    await opened.value.close();
    if (checked.status === 'rejected') throw checked.reason;
    signal.throwIfAborted();
  }
  return opened.value;
}

/**
 * Only rendered pages use the draft cache. On Windows defer scanning the renderer and installed fonts until
 * the first timeline that draws one. Share the version within this export, never across exports.
 * @param {() => Promise<string>} [version] @param {NodeJS.Platform} [platform]
 */
export async function draftCaches(version = draftEngineVersion, platform = process.platform) {
  const lazy = platform === 'win32';
  let engine = lazy ? undefined : await version();
  return async (/** @type {string} */ root, /** @type {string} */ browserVersion, /** @type {NleFile[]} */ files) => {
    if (lazy && !files.some((file) => file.job.kind === 'render')) return null;
    engine ??= await version();
    return draftCache(root, `${engine}:${browserVersion}`);
  };
}

/**
 * The plan gives each staged file a distinct name. Overlap consecutive copies on Windows, leaving room for
 * other I/O even with large footage. Finish all in-flight writes before another kind of job or stage cleanup.
 * Serial conversions can report a fraction of the current file. Only a successful write earns the whole file.
 * @param {NleFile[]} files @param {AbortSignal} signal @param {(file: NleFile, partial: (fraction: number) => void) => Promise<void>} write
 * @param {(completed: number) => void} progress @param {NodeJS.Platform} [platform]
 */
export async function writeNleMedia(files, signal, write, progress, platform = process.platform) {
  let completed = 0;
  const run = async (/** @type {NleFile} */ file) => {
    if (signal.aborted) throw new Error('cancelled');
    const start = completed;
    let high = 0;
    await write(file, (fraction) => {
      if (signal.aborted || completed !== start || !Number.isFinite(fraction)) return;
      // A hardware encode can be retried from zero. FFmpeg also reports its final timestamp before closing.
      const next = Math.min(0.999, fraction);
      if (next > high) { high = next; progress(start + high); }
    });
    if (signal.aborted) throw new Error('cancelled');
    progress(++completed);
  };
  for (let i = 0; i < files.length;) {
    let end = i;
    if (platform === 'win32') {
      while (end < files.length && (files[end].job.kind === 'copy' || files[end].job.kind === 'stem')) end++;
    }
    if (end <= i + 1) await run(files[i++]);
    else {
      await eachLimited(files.slice(i, end), 2, run);
      i = end;
    }
  }
}
