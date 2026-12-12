// @ts-check
import { constants } from 'node:fs';
import { access, mkdir } from 'node:fs/promises';

export class OutputFolderError extends Error {
  /** @param {NodeJS.ErrnoException} cause @param {'denied' | 'readOnly' | 'notDirectory'} reason */
  constructor(cause, reason) {
    super(cause.message, { cause });
    this.code = cause.code;
    this.reason = reason;
  }
}

/** Classify only errors from operations on the chosen output folder.
 * @param {NodeJS.ErrnoException} error */
export function outputFolderError(error) {
  if (process.platform === 'darwin') {
    if (error.code === 'ENOTDIR' || error.code === 'EEXIST') return new OutputFolderError(error, 'notDirectory');
    if (error.code === 'EROFS') return new OutputFolderError(error, 'readOnly');
    if (error.code === 'EACCES' || error.code === 'EPERM') return new OutputFolderError(error, 'denied');
  }
  return error;
}

/** @param {string} folder */
export async function prepareOutputFolder(folder) {
  try {
    await mkdir(folder, { recursive: true });
    if (process.platform === 'darwin') await access(folder, constants.W_OK | constants.X_OK);
  } catch (error) {
    throw outputFolderError(/** @type {NodeJS.ErrnoException} */ (error));
  }
}
