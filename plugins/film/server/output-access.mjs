// @ts-check
import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { access, mkdir, open, rm } from 'node:fs/promises';
import { join } from 'node:path';

export class OutputFolderError extends Error {
  /** @param {NodeJS.ErrnoException} cause @param {'denied' | 'readOnly' | 'notDirectory'} reason */
  constructor(cause, reason) {
    super(cause.message, { cause });
    this.code = cause.code;
    this.reason = reason;
  }
}

/** Classify only errors from operations on the chosen output folder (macOS and Windows).
 * @param {NodeJS.ErrnoException} error @param {string} [platform] */
export function outputFolderError(error, platform = process.platform) {
  if (platform === 'darwin' || platform === 'win32') {
    if (error.code === 'ENOTDIR' || error.code === 'EEXIST') return new OutputFolderError(error, 'notDirectory');
    if (error.code === 'EROFS') return new OutputFolderError(error, 'readOnly');
    if (error.code === 'EACCES' || error.code === 'EPERM') return new OutputFolderError(error, 'denied');
  }
  return error;
}

/**
 * Windows: a file made in the folder and removed. Its `access` sees only the read-only attribute, not who may write
 * there (C:\Users, C:\Program Files, a share): a folder the person may not write in failed only once ffmpeg opened
 * the movie, in its words ("Permission denied", 2026-12-15). Named as a half-made export is (exports.mjs LEFT.output),
 * so one left behind is swept with them; the error names the folder, not this file.
 * @param {string} folder
 */
async function makesFiles(folder) {
  const probe = join(folder, `.openfilm-check.partial-${process.pid}-${randomBytes(6).toString('hex')}`);
  try {
    await (await open(probe, 'wx')).close();
  } catch (error) {
    const code = /** @type {NodeJS.ErrnoException} */ (error).code;
    throw Object.assign(new Error(`${code}: no file can be made in ${folder}`, { cause: error }), { code });
  }
  await rm(probe, { force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
}

/** @param {string} folder @param {string} [platform] */
export async function prepareOutputFolder(folder, platform = process.platform) {
  try {
    await mkdir(folder, { recursive: true });
    if (platform === 'darwin') await access(folder, constants.W_OK | constants.X_OK);
    else if (platform === 'win32') await makesFiles(folder);
  } catch (error) {
    throw outputFolderError(/** @type {NodeJS.ErrnoException} */ (error), platform);
  }
}
