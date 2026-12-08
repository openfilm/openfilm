/**
 * OpenFilm in the Windows notification area, at the taskbar's right end, as other programs that
 * keep working are there: its mark, clicked to bring the window back, and a menu to open it or quit. With it, × puts
 * the window there instead of quitting (Settings › General, on by default), so an agent at work or an export is not
 * stopped by a click meant for the window (people, 2026-12-02: "避免不小心叉掉关闭了"). The first time it does, the
 * app says where it went. Reads no Electron module, so `node --test` can use it.
 */
import { TRAY_WORDS } from './i18n/tray.mjs';

/** Whether × puts the window in the notification area: on Windows, unless the person turned it off. */
export const closesToTray = (/** @type {string} */ platform, /** @type {{ tray?: boolean }} */ prefs) => platform === 'win32' && prefs.tray !== false;

/** The words in the app's language, with its name in them. @param {string} language @param {string} name */
export function trayWords(language, name) {
  const words = TRAY_WORDS[/** @type {keyof typeof TRAY_WORDS} */ (language)] ?? TRAY_WORDS.en;
  return /** @type {typeof TRAY_WORDS.en} */ (Object.fromEntries(Object.entries(words).map(([key, text]) => [key, text.replaceAll('{name}', name)])));
}

/**
 * What × asks while the person has not said for good (main.mjs dialog.showMessageBox): keep running in the
 * notification area, quit, or cancel, with "don't ask again" ticked; and what their answer is. The window is never
 * put away without their knowing how to get it back or quit (people, 2026-12-04, found no way to quit but ending the
 * process: on Windows 10 the mark starts hidden under the taskbar's ^).
 * @param {ReturnType<typeof trayWords>} words
 */
export const closeQuestion = (words) => ({
  type: /** @type {const} */ ('question'), message: words.closeAsk, detail: words.closeDetail,
  buttons: [words.closeKeep, words.quit, words.closeCancel], defaultId: 0, cancelId: 2, noLink: true,
  checkboxLabel: words.closeRemember, checkboxChecked: true,
});

/**
 * The answer to `closeQuestion`: what × does now, and what is kept (`tray` and `closeAsked` in the app's preferences;
 * nothing when cancelled or not for good).
 * @param {{ response: number, checkboxChecked: boolean }} answer
 * @returns {{ choice: 'tray' | 'quit' | 'stay', keep: { tray: boolean, closeAsked: true, trayTold: true } | null }}
 */
export function closeAnswer({ response, checkboxChecked }) {
  const choice = response === 0 ? 'tray' : response === 1 ? 'quit' : 'stay';
  return { choice, keep: choice !== 'stay' && checkboxChecked ? { tray: choice === 'tray', closeAsked: true, trayTold: true } : null };
}

/**
 * The menu of OpenFilm's mark (Menu.buildFromTemplate): open the window, then quit (as the app menu's Quit: an
 * export or a share running is asked about first).
 * @param {ReturnType<typeof trayWords>} words @param {{ show: () => void, quit: () => void }} actions
 */
export const trayMenuTemplate = (words, { show, quit }) => [
  { label: words.open, click: show },
  { type: 'separator' },
  { label: words.quit, click: quit },
];
