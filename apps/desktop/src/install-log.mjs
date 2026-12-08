/**
 * What the Windows installer last did, from its own log (build/installer.nsh OpenFilmLogLine): logs\install.log in the
 * app's data folder, UTF-16 with a byte order mark, a line each after the time and the installer's version:
 *
 *   2026-12-05 10:00:00  0.5.4  update into E:\Apps\OpenFilm
 *   2026-12-05 10:00:41  0.5.4  result failed busy E:\Apps\OpenFilm\resources\runtime\node
 *
 * 0.5.4's installer wrote an hour before ten with one digit (2026-12-08 9:05:00), which is read as well.
 *
 * An update that did not install leaves the version that was installed in place and opens it again; the app then
 * says the update could not install (update-controller.mjs `failedVersion`) instead of offering it as if nothing had
 * happened. Reads no Electron module, so `node --test` can use it.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isNewer } from './update-controller.mjs';

const RESULT = /^(\d{4}-\d{2}-\d{2} \d{1,2}:\d{2}:\d{2})\s+(\S+)\s+result (ok|failed)(?: (\S+))?/;

/**
 * The last result in a log's text: the installer's version, whether it installed, and why not (space | folder | unpack
 * | busy | stopped), or null when the log has none.
 * @param {string} text @returns {{ at: string, version: string, ok: boolean, reason: string | null } | null}
 */
export function lastInstallResult(text) {
  const lines = String(text).split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const match = RESULT.exec(lines[i]);
    if (match) return { at: match[1], version: match[2], ok: match[3] === 'ok', reason: match[3] === 'ok' ? null : match[4] ?? null };
  }
  return null;
}

/**
 * The log's last result as `lastInstallResult` reads it, or null when there is no log.
 * @param {string} dataDir the app's data folder
 */
export function readInstallResult(dataDir) {
  let bytes;
  try { bytes = readFileSync(join(dataDir, 'logs', 'install.log')); } catch { return null; }
  const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe;
  return lastInstallResult(utf16 ? bytes.subarray(2).toString('utf16le') : bytes.toString('utf8'));
}

/**
 * The version an update to which last failed, when it is newer than the one running (`current`): the installer left
 * `current` in place. Null when the last installation went through, or was of this version or an older one.
 * @param {ReturnType<typeof lastInstallResult>} result @param {string} current
 */
export function failedUpdate(result, current) {
  return result && !result.ok && isNewer(result.version, current) ? result.version : null;
}
