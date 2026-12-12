/** Recent finished exports on this computer. Receipts belong to the Studio profile and are never copied with a project. */
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { studioHomeDir } from 'openfilm/kernel/locations';
import { writeAtomic } from 'openfilm/kernel/server/atomic';

/** @typedef {import('./exports.mjs').ExportJob} ExportJob */
const recordName = /^\d{13}-[a-f0-9]{12}\.json$/;
const recentLimit = 100;
const ended = new Set(['done', 'failed', 'cancelled']);

/** @param {string} home @param {string} project @param {string} root */
function directory(home, project, root) {
  const key = createHash('sha256').update(JSON.stringify([project, root])).digest('hex');
  return join(home, 'export-history', key);
}

/** @param {string} folder */
async function names(folder) {
  return (await readdir(folder)).filter((name) => recordName.test(name)).sort().reverse();
}

/** A unique file per job also preserves concurrent receipts written from a second Studio.
 * @param {string} root @param {ExportJob} job @param {string} [home] */
export async function rememberExport(root, job, home = studioHomeDir()) {
  if (!ended.has(job.status) || job.finishedAt == null) return;
  const filename = job.finishedAt + '-' + job.id + '.json';
  if (!recordName.test(filename)) return;
  const folder = directory(home, job.project, root);
  await mkdir(folder, { recursive: true, mode: 0o700 });
  // Per-frame and per-asset diagnostics are already in the diagnostic log.
  const { mediaStats, draftPictures, ...receipt } = job;
  await writeAtomic(join(folder, filename), JSON.stringify(receipt), { mode: 0o600 });
  const older = (await names(folder)).slice(recentLimit);
  await Promise.all(older.map((name) => rm(join(folder, name), { force: true })));
}

/** @param {string} project @param {string} root @param {string} [home] @returns {Promise<ExportJob[]>} */
export async function recentExports(project, root, home = studioHomeDir()) {
  const folder = directory(home, project, root);
  const files = await names(folder).catch(() => []);
  const jobs = await Promise.all(files.slice(0, recentLimit).map(async (filename) => {
    try {
      const record = JSON.parse(await readFile(join(folder, filename), 'utf8'));
      if (!record || typeof record !== 'object' || typeof record.label !== 'string' ||
          !Number.isSafeInteger(record.at) || !Number.isSafeInteger(record.finishedAt) || filename !== record.finishedAt + '-' + record.id + '.json' || record.project !== project ||
          !ended.has(record.status) || !record.ask || record.kind !== record.ask.kind ||
          !Array.isArray(record.outputs) || !record.outputs.every((/** @type {unknown} */ p) => typeof p === 'string' && isAbsolute(p))) return null;
      return /** @type {ExportJob} */ (record);
    } catch { return null; }
  }));
  return jobs.filter((job) => job !== null);
}
