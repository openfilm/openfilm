/**
 * The app's first module (package.json `main`): it starts the app (main.mjs) and, when files of the installation are
 * missing so that it cannot, says so in the person's language and offers the installer, where Electron showed "A
 * JavaScript error occurred in the main process" (install-incomplete.mjs). Any other error goes on to Electron as
 * before.
 *
 * Electron waits for this module, its top-level await included, before the app is ready: main.mjs runs before then,
 * as it did as the first module (its command-line switches, its paths). This module imports only Electron, Node's own
 * modules and files of src/ that stay in the archive (install-incomplete.test.mjs), so it loads when everything
 * beside the archive is gone.
 *
 * Started as OpenFilm Pages (native/openfilm-pages.m), it is an export's unseen windows (pages.cjs) and nothing else.
 */
import { app, dialog, shell } from 'electron';
import { INSTALL_INCOMPLETE_WORDS } from './i18n/install-incomplete.mjs';
import { appLanguage } from './i18n/language.mjs';
import { installFolder, installerAddress, missingInstalledFile } from './install-incomplete.mjs';
import { readWindowState } from './window-state.mjs';

if (app.commandLine.hasSwitch('openfilm-pages')) await import('./pages.cjs').catch(() => app.exit(3));
else try {
  await import('./main.mjs');
} catch (error) {
  const missing = missingInstalledFile(error);
  if (!missing) throw error;
  console.error(error);
  /* not awaited: the app is ready only once this module is done */
  app.whenReady().then(() => sayIncomplete(missing)).catch(() => app.exit(1));
}

/** The person's message box, then the installer's download when asked; the app quits either way. @param {string} missing */
async function sayIncomplete(missing) {
  /* the app's data folder is still Electron's own (main.mjs sets it from the app's name, the same for an installed one) */
  const language = appLanguage(readWindowState(app.getPath('userData')).language, app.getPreferredSystemLanguages());
  const words = INSTALL_INCOMPLETE_WORDS[/** @type {keyof typeof INSTALL_INCOMPLETE_WORDS} */ (language)] ?? INSTALL_INCOMPLETE_WORDS.en;
  const { response } = await dialog.showMessageBox({
    type: 'error',
    title: app.getName(),
    message: words.message,
    detail: `${words.detail.replace('{folder}', installFolder(process.resourcesPath))}\n\n${words.missing.replace('{missing}', missing)}`,
    buttons: [words.download, words.quit],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  if (response === 0) await shell.openExternal(installerAddress()).catch(() => {});
  app.exit(1);
}
