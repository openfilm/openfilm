// @ts-check
import { isAbsolute } from 'node:path';

/**
 * The system's folder dialog, as Studio asks for it: to open a project (no options, the File menu's words), or with
 * Studio's own words and starting folder (the export's "Save to"). What the page sends is checked: short text only,
 * and a starting folder only when it is a full path.
 * @param {unknown} options
 * @returns {import('electron').OpenDialogOptions}
 */
export function folderDialogOptions(options) {
  const o = options && typeof options === 'object' ? /** @type {Record<string, unknown>} */ (options) : {};
  const text = (/** @type {unknown} */ v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 120) : null);
  const title = text(o.title) ?? 'Open Project';
  const at = typeof o.at === 'string' && o.at.length < 4096 && isAbsolute(o.at) ? o.at : null;
  return {
    title,
    /* macOS shows no title on this dialog: the message line says it instead */
    message: title,
    buttonLabel: text(o.button) ?? 'Open',
    ...(at ? { defaultPath: at } : {}),
    properties: ['openDirectory', 'createDirectory'],
  };
}

/**
 * The system's file dialog for media (the media pane's and the library's Import), several at once, with Studio's own
 * words. Opened by the app itself: Studio's own dialog for a page in a browser (folder-picker.mjs) runs a script that
 * brings Finder forward, a pause of a second or more each time.
 * @param {unknown} options
 * @returns {import('electron').OpenDialogOptions}
 */
export function filesDialogOptions(options) {
  const o = options && typeof options === 'object' ? /** @type {Record<string, unknown>} */ (options) : {};
  const text = (/** @type {unknown} */ v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 120) : null);
  const title = text(o.title) ?? 'Choose files';
  return { title, message: title, ...(text(o.button) ? { buttonLabel: text(o.button) } : {}), properties: ['openFile', 'multiSelections'] };
}

/**
 * The system's file dialog for the program of one of the person's agents (Settings → Agents → Locate), with Studio's
 * own words. On Windows only programs and the shims installers leave are offered; on a Mac an app can be chosen too
 * (Codex.app: the Codex inside it is used).
 * @param {unknown} options
 * @param {string} [platform]
 * @returns {import('electron').OpenDialogOptions}
 */
export function programDialogOptions(options, platform = process.platform) {
  const o = options && typeof options === 'object' ? /** @type {Record<string, unknown>} */ (options) : {};
  const text = (/** @type {unknown} */ v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 120) : null);
  const title = text(o.title) ?? 'Choose the program';
  return {
    title,
    message: title,
    buttonLabel: text(o.button) ?? 'Choose',
    ...(platform === 'win32' && o.kind !== 'folder' ? { filters: [{ name: 'Programs', extensions: ['exe', 'cmd', 'bat', 'ps1', 'js'] }, { name: 'All files', extensions: ['*'] }] } : {}),
    properties: [o.kind === 'folder' ? 'openDirectory' : 'openFile', 'showHiddenFiles', ...(o.kind === 'folder' && platform === 'darwin' ? ['treatPackageAsDirectory'] : [])],
  };
}
