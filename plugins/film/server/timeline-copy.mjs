// @ts-check
/**
 * A timeline copied from another project. Keep the media tree intact in a fresh folder of the
 * destination library, so pages, their fonts, nested films and sidecar captions keep relative URLs.
 * Only the selected film moves relative to that tree. Its own state goes beside the new film.
 */
import { randomBytes } from 'node:crypto';
import { dirname, isAbsolute, join, posix, relative, sep } from 'node:path';
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { cloneFile } from 'openfilm/kernel/server/clone';
import { FILM_FILE, readFilmUtf8, rewriteFilmResources } from '../lib/film-doc.mjs';
import { STUDIO_STATE, timelineFiles, timelineFilePath } from './closure.mjs';
import { TIMELINES, TIMELINES_MAX, TimelineError, publishTimeline, timelineEntries, timelineName } from './timelines.mjs';

/** @param {string} text @param {string} from @param {string} media */
function importedText(text, from, media) {
  // Move raw references in place. Re-serializing clips can round source times, and overrides'
  // url()s belong to the embedded page rather than the timeline.
  // The sub-timeline's folder comes from disk and may contain a quote or '#'.
  const base = from.split('/').map(part => encodeURIComponent(part).replace(/'/g, '%27')).join('/');
  const move = (/** @type {string} */ url) => {
    if (!url || /^(?:#|\/|[a-z][a-z\d+.-]*:)/i.test(url)) return url;
    const end = url.search(/[?#]/);
    const file = end === -1 ? url : url.slice(0, end);
    return '../../' + posix.join(media, base, file) + url.slice(file.length);
  };
  // Skip comments and quoted CSS strings. Leave spacing, casing and HTML quoting as written.
  return rewriteFilmResources(text, move, css => css.replace(
    /\/\*.*?\*\/|(@import\s+)(["'])(.*?)\2|(\burl\(\s*)(&quot;|&apos;|&#39;|&#34;|["']?)(.*?)\5(\s*\))|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/gis,
    (all, rule, quote, path, open, cssQuote, url, close) => {
      if (rule) return rule + quote + move(path) + quote;
      if (open) return open + cssQuote + move(url) + cssQuote + close;
      return all;
    }));
}

/** A link in the receiving project must never redirect writes into another folder.
 * @param {string} root */
async function checkDestination(root) {
  for (const name of ['.openfilm', '.openfilm/timelines.json', 'assets', TIMELINES]) {
    const entry = await lstat(join(root, name)).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (entry && (name.endsWith('.json') ? !entry.isFile() : !entry.isDirectory()))
      throw new TimelineError(`Cannot copy into this project's ${name}.`);
  }
  if ((await timelineEntries(root)).length >= TIMELINES_MAX)
    throw new TimelineError(`a project has ${TIMELINES_MAX} timelines at most`, 409);
}

/** A sibling or another volume, never the same folder or a project inside the other.
 * @param {string} a @param {string} b */
function separate(a, b) {
  const path = relative(a, b);
  return path.startsWith('..' + sep) || isAbsolute(path);
}

/** @type {Set<string>} */
const copying = new Set();

/**
 * Both roots have already been looked up by registered project id. No client-supplied destination
 * path is accepted. Validate the complete staged copy before it becomes a visible tab.
 * @param {string} target @param {string} source @param {string} from @param {string} name
 */
export async function copyTimeline(target, source, from, name) {
  const named = timelineName(name);
  if (from !== '' && !/^timelines\/[^.\/\\][^\/\\]*$/.test(from)) throw new TimelineError('Choose an existing timeline.');
  const [to, root] = await Promise.all([realpath(target), realpath(source)]);
  if (!separate(to, root) || !separate(root, to)) throw new TimelineError('Choose a different project.');
  if (copying.has(to)) throw new TimelineError('Another timeline is being copied to this project. Please try again shortly.', 409);
  copying.add(to);
  const media = 'assets/timeline-' + randomBytes(8).toString('hex');
  const stagedFolder = TIMELINES + '/copy';
  let stage, placed = false;
  try {
    await checkDestination(to);
    const files = await timelineFiles(root, from);
    const film = posix.join(from, FILM_FILE);
    const sourceRead = readFilmUtf8(await readFile(await timelineFilePath(root, film)));
    if (!sourceRead.doc) throw new TimelineError('The source timeline\'s film.html cannot be read as UTF-8 film text. Fix it or convert it to UTF-8 before copying.', 422);
    const text = sourceRead.text;
    await mkdir(join(to, '.openfilm'), { recursive: true });
    stage = await mkdtemp(join(to, '.openfilm', 'import-'));
    await mkdir(join(stage, stagedFolder), { recursive: true });
    let hasMedia = false;
    for (const file of files) {
      if (file === film) continue;
      const own = STUDIO_STATE.find(state => file === posix.join(from, state));
      const out = own ? join(stage, stagedFolder, own) : join(stage, media, file);
      if (!own) hasMedia = true;
      const input = await timelineFilePath(root, file);
      await mkdir(dirname(out), { recursive: true });
      const before = await stat(input);
      await cloneFile(input, out, { size: before.size });
      const after = await stat(input);
      if (before.mtimeMs !== after.mtimeMs || after.size !== before.size || (await lstat(out)).size !== before.size)
        throw new TimelineError(`File changed during copy: ${file}. Please try again.`, 409);
    }
    const moved = importedText(text, from, media);
    await writeFile(join(stage, stagedFolder, FILM_FILE), moved);
    // Detect unsupported URL forms instead of leaving references back to the source or silently
    // falling through to an identically named file in the receiving project.
    const checked = await timelineFiles(stage, stagedFolder);
    if (checked.size !== files.size) throw new TimelineError('Some timeline references could not be transferred.', 422);
    if (text !== await readFile(await timelineFilePath(root, film), 'utf8'))
      throw new TimelineError('The source timeline changed during copy. Please try again.', 409);
    await checkDestination(to);
    if (hasMedia) {
      await mkdir(join(to, 'assets'), { recursive: true });
      await rename(join(stage, media), join(to, media));
      placed = true;
    }
    return await publishTimeline(to, named, join(stage, stagedFolder), moved);
  } catch (error) {
    if (placed) await rm(join(to, media), { recursive: true, force: true });
    if (error instanceof TimelineError) throw error;
    if (error instanceof Error && !('code' in error)) throw new TimelineError(error.message, 422);
    throw new TimelineError(/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOSPC'
      ? 'Not enough disk space to copy this timeline.' : 'Could not copy the timeline. Check the project files and folder permissions.', 422);
  } finally {
    copying.delete(to);
    if (stage) await rm(stage, { recursive: true, force: true }).catch(() => {});
  }
}
