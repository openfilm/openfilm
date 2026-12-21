// @ts-check
/** The last submitted export of a film on this computer. Only the receipt survives a restart.
 * It stays out of the project, the public catalog and the Community payload. */
import { mkdir, readFile, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { studioHomeDir } from 'openfilm/kernel/locations';
import { writeAtomic } from 'openfilm/kernel/server/atomic';
import { accountKey, sha256Of, sha256OfFile } from 'openfilm/kernel/server/community-share';
import { inside } from 'openfilm/kernel/server/files';

/** @typedef {import('openfilm/kernel/server/community-share').Submission} Submission */
/** @typedef {{ project: string, name: string, sha256: string } | 'listed'} Preview */
const folder = () => join(studioHomeDir(), 'film-previews');
/** @param {string} key @param {string} film */
const receipt = (key, film) => join(folder(), sha256Of(Buffer.from(JSON.stringify([key, film]))) + '.json');

/** @param {string} key @param {Submission | undefined} submission @param {Preview} source */
export async function rememberPreview(key, submission, source) {
  if (submission?.state !== 'reviewing' || !submission.film?.id || !submission.id) return;
  await mkdir(folder(), { recursive: true, mode: 0o700 });
  await writeAtomic(receipt(key, submission.film.id), JSON.stringify({ id: submission.id, source }), { mode: 0o600 });
}

/**
 * Only a words-only edit can use the public video. For a replacement, check the export
 * itself, even when the current project has since changed or been opened elsewhere.
 * @param {string} film @param {string} id
 * @param {(project: string) => Promise<{ path: string }>} resolve
 * @returns {Promise<Preview | null>}
 */
export async function reviewPreview(film, id, resolve) {
  const key = await accountKey();
  if (!key || !film || !id) return null;
  try {
    const record = JSON.parse(await readFile(receipt(key, film), 'utf8'));
    if (record.id !== id) return null;
    if (record.source === 'listed') return 'listed';
    const { project, name, sha256 } = record.source;
    if (typeof project !== 'string' || !project || typeof name !== 'string' || !/^[^./\\][^/\\]*\.(mp4|m4v|webm|mov)$/i.test(name)) return null;
    const root = (await resolve(project)).path;
    const file = inside(root, name);
    if (!(await lstat(file)).isFile() || await sha256OfFile(file) !== sha256) return null;
    return { project, name, sha256 };
  } catch { return null; }
}
