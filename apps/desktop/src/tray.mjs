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
 * The menu of OpenFilm's mark (Menu.buildFromTemplate): open the window, then quit (as the app menu's Quit: an
 * export or a share running is asked about first).
 * @param {ReturnType<typeof trayWords>} words @param {{ show: () => void, quit: () => void }} actions
 */
export const trayMenuTemplate = (words, { show, quit }) => [
  { label: words.open, click: show },
  { type: 'separator' },
  { label: words.quit, click: quit },
];
