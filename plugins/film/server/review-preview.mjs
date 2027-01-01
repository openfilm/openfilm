// @ts-check
/** The last submitted export of a film on this computer. A background export lives only
 * in the publication snapshot, so keep its movie before the snapshot goes away. */
import { chmod, link, mkdir, readFile, lstat, rm, utimes } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { studioHomeDir } from 'openfilm/kernel/locations';
import { writeAtomic } from 'openfilm/kernel/server/atomic';
import { cloneFile } from 'openfilm/kernel/server/clone';
import { accountKey, sha256Of, sha256OfFile } from 'openfilm/kernel/server/community-share';
import { inside } from 'openfilm/kernel/server/files';

/** @typedef {import('openfilm/kernel/server/community-share').Submission} Submission */
/** @typedef {{ project: string, name: string, sha256: string } | 'listed'} Preview */
const folder = () => join(studioHomeDir(), 'film-previews');
const cache = () => join(studioHomeDir(), 'cache', 'film-previews');
/** @param {string} key @param {string} film */
const receipt = (key, film) => join(folder(), sha256Of(Buffer.from(JSON.stringify([key, film]))) + '.json');
/** @param {unknown} name */
const cachedFile = (name) => typeof name === 'string' && /^[a-f0-9-]{36}\.(mp4|m4v|webm|mov)$/i.test(name) ? join(cache(), name) : null;

/** The snapshot is already a private copy. A link keeps it without another write and
 * leaves the upload journal intact if Studio stops before the job is marked done.
 * @param {{ file: string, sha256: string }} snapshot @param {string} name */
async function keepMovie(snapshot, name) {
  // Compression can produce an MP4 even when the project export is a MOV or WebM.
  const movie = randomUUID() + extname(/\.(mp4|m4v|webm|mov)$/i.test(snapshot.file) ? snapshot.file : name);
  const file = cachedFile(movie);
  if (!file || !(await lstat(snapshot.file)).isFile()) return null;
  await mkdir(cache(), { recursive: true, mode: 0o700 });
  try {
    await link(snapshot.file, file).catch(() => cloneFile(snapshot.file, file));
    await chmod(file, 0o600);
    const now = new Date();
    await utimes(file, now, now);
    return { name: movie, sha256: snapshot.sha256 };
  } catch {
    await rm(file, { force: true }).catch(() => {});
    return null;
  }
}

/** @param {string} key @param {Submission | undefined} submission @param {Preview} source
 * @param {{ file: string, sha256: string }} [snapshot] */
export async function rememberPreview(key, submission, source, snapshot) {
  if (submission?.state !== 'reviewing' || !submission.film?.id || !submission.id) return;
  await mkdir(folder(), { recursive: true, mode: 0o700 });
  const path = receipt(key, submission.film.id);
  const previous = await readFile(path, 'utf8').then((text) => cachedFile(JSON.parse(text).cached?.name)).catch(() => null);
  const cached = snapshot && source !== 'listed' ? await keepMovie(snapshot, source.name).catch(() => null) : null;
  try {
    await writeAtomic(path, JSON.stringify({ id: submission.id, source, cached }), { mode: 0o600 });
  } catch (error) {
    if (cached) await rm(join(cache(), cached.name), { force: true }).catch(() => {});
    throw error;
  }
  if (previous) await rm(previous, { force: true }).catch(() => {});
}

/** @param {string} file @param {string} sha256 */
async function matches(file, sha256) {
  return (await lstat(file).catch(() => null))?.isFile() && await sha256OfFile(file) === sha256;
}

/**
 * Only a words-only edit can use the public video. For a replacement, check the export
 * itself, even when the current project has since changed or been opened elsewhere.
 * @param {string} film @param {string} id
 * @param {(project: string) => Promise<{ path: string }>} resolve
 * @returns {Promise<Preview | { cached: string, sha256: string } | null>}
 */
export async function reviewPreview(film, id, resolve) {
  const key = await accountKey();
  if (!key || !film || !id) return null;
  try {
    const record = JSON.parse(await readFile(receipt(key, film), 'utf8'));
    if (record.id !== id) return null;
    if (record.source === 'listed') return 'listed';
    const cached = cachedFile(record.cached?.name);
    if (cached && await matches(cached, record.cached.sha256)) {
      // The first check can read several GB. The account may have changed meanwhile.
      return await accountKey() === key ? { cached, sha256: record.cached.sha256 } : null;
    }
    const { project, name, sha256 } = record.source;
    if (typeof project !== 'string' || !project || typeof name !== 'string' || !/^[^./\\][^/\\]*\.(mp4|m4v|webm|mov)$/i.test(name)) return null;
    const root = (await resolve(project)).path;
    if (!await matches(inside(root, name), sha256)) return null;
    return { project, name, sha256 };
  } catch { return null; }
}
