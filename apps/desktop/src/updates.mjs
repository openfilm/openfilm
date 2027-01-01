/**
 * Updates, for the packaged app only. electron-updater reads the feed written into the app when it was built
 * (scripts/release.mjs: the product's `desktop.updates`; a build with none never looks for updates), on the channel
 * chosen here (update-channel.mjs), and downloads a new version in the background (update-controller.mjs says where
 * it is; update-schedule.mjs when to look). Studio's top bar offers Restart once it is ready (shell/bridge.ts `update`), and the menu's "Check for Updates…" answers with a dialog
 * (update-menu.mjs). Quitting installs it too: nothing is lost by not restarting now. On macOS the next launch makes
 * sure of it (update-launch.mjs): it waits for an install under way, and installs one that did not happen.
 *
 * logs/updates.log has what happened, state and versions only: no URLs, no messages from the feed's host.
 */
import { BrowserWindow, app, autoUpdater as nativeUpdater, dialog, nativeTheme, net, powerMonitor, shell } from 'electron';
import { existsSync, readFileSync } from 'node:fs';
import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createUpdateController } from './update-controller.mjs';
import { LINUX_DOWNLOAD_URL, createManualFeedUpdater, linuxUpdateMode, parseAppUpdateUrl } from './update-linux.mjs';
import { failedUpdate, readInstallResult } from './install-log.mjs';
import { clearPendingUpdate, installLanguage, installWords, pendingUpdate, readyToInstall, writePendingUpdate } from './update-launch.mjs';
import { UPDATE_CHANNELS, readUpdateChannel, useUpdateChannel, writeUpdateChannel } from './update-channel.mjs';
import { createManualUpdateCheck } from './update-menu.mjs';
import { createReleaseStatus } from './update-release.mjs';
import { scheduleUpdateChecks } from './update-schedule.mjs';
import { installRequestTimeout } from './updater-timeout.mjs';

/**
 * @param {{ dataDir: string, productName: string, getWindow: () => Electron.BaseWindow | null,
 *           onState: (state: object) => void,
 *           prepareRestart: () => Promise<{ ok: true } | { ok: false, error: string }>,
 *           beforeInstall: () => Promise<void> }} options
 * `prepareRestart` refuses a restart that would lose work; `beforeInstall` stops what quitting would otherwise stop,
 * so the quit Squirrel starts goes straight through.
 */
export function startUpdates({ dataDir, productName, getWindow, onState, prepareRestart, beforeInstall }) {
  const offUpdates = () => {
    /* `off`: this build never updates (Settings → About says so) */
    const off = { status: 'off', version: app.getVersion(), channel: 'stable', isBetaBuild: false, availableVersion: null, progress: 0, checkedAt: null, error: null, manual: false };
    return {
      packaged: false, snapshot: () => off, check: async () => off, restart: async () => ({ ok: false, error: 'not-ready' }), manualCheck: null,
      installAtLaunch: async () => ({ installing: false, dismiss: () => {} }),
      channel: () => 'stable', setChannel: () => {}, close: () => {},
    };
  };

  /* run from source, or built with no update feed (electron-builder writes app-update.yml only with one) */
  const updateConfigPath = join(process.resourcesPath, 'app-update.yml');
  if (!app.isPackaged || !existsSync(updateConfigPath)) return offUpdates();

  const manual = linuxUpdateMode() === 'manual';
  let feedUrl = null;
  try { feedUrl = parseAppUpdateUrl(readFileSync(updateConfigPath, 'utf8')); } catch { /* unavailable */ }
  const fetch = (...args) => net.fetch(...args);
  let autoUpdater;
  if (manual) {
    if (!feedUrl) return offUpdates();
    autoUpdater = createManualFeedUpdater({
      feedUrl,
      currentVersion: app.getVersion(),
      dataDir,
      fetch,
    });
  }

  let channel = readUpdateChannel(dataDir);
  if (autoUpdater) useUpdateChannel(autoUpdater, channel);

  const logFile = join(dataDir, 'logs', 'updates.log');
  let logged = '';
  /* Windows: an update the installer could not install, which left this version in place; why is in the same folder's
     install.log (build/installer.nsh), and this log says install-failed once that update is ready again */
  const failedVersion = process.platform === 'win32' ? failedUpdate(readInstallResult(dataDir), app.getVersion()) : null;
  /** who else is told of each change (a launch that installs waits on it) */
  const listeners = new Set();
  const controller = createUpdateController({
    updater: autoUpdater,
    /* The first check usually runs after launch. A pending Mac install can still check immediately. */
    loadUpdater: async () => {
      const { default: electronUpdater } = await import('electron-updater');
      const updater = process.platform === 'linux' ? new electronUpdater.AppImageUpdater() : electronUpdater.autoUpdater;
      updater.logger = null;
      installRequestTimeout(updater.httpExecutor);
      useUpdateChannel(updater, channel);
      autoUpdater = updater;
      return updater;
    },
    /* Squirrel.Mac's second step: only macOS has one */
    nativeUpdater: process.platform === 'darwin' ? nativeUpdater : null,
    version: app.getVersion(),
    release: createReleaseStatus({ dataDir, version: app.getVersion(), feedUrl, fetch }),
    channel,
    failedVersion,
    manual,
    onChange: (state) => {
      onState(state);
      for (const listener of listeners) listener(state);
      /* the next launch on macOS checks that quitting installed it (update-launch.mjs) */
      if (state.status === 'ready' && state.availableVersion && process.platform === 'darwin') writePendingUpdate(dataDir, state.availableVersion);
      /* a line when something changes, not one per percent downloaded */
      const entry = { status: state.status, version: state.version, target: state.availableVersion, channel: state.channel, error: state.error };
      const line = JSON.stringify(entry);
      if (line === logged || state.status === 'downloading') return;
      logged = line;
      void appendFile(logFile, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`).catch(() => {});
    },
    prepareRestart,
    install: manual
      ? async () => { await shell.openExternal(autoUpdater.downloadUrl ?? LINUX_DOWNLOAD_URL); }
      : async () => {
        await beforeInstall();
        try {
          /* Windows: the installer's window shows its progress and opens the new version when it is done
             (build/installer.nsh customFinishPage), or the version still installed when it could not install it */
          autoUpdater.quitAndInstall();
        } catch {
          /* Studio and the agents are already stopped: a plain quit, which installs the update if it can (autoInstallOnAppQuit) */
          app.quit();
        }
      },
  });

  const schedule = scheduleUpdateChecks({ controller });
  const wake = () => schedule.wake();
  powerMonitor.on('resume', wake);

  const showMessage = (options) => {
    const win = getWindow();
    return win && !win.isDestroyed() ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options);
  };
  const focus = () => {
    const win = getWindow();
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  };

  return {
    packaged: true,
    snapshot: controller.snapshot,
    /** Check now, quietly (Settings → About shows what it finds); the menu's check answers with a dialog */
    check: controller.check,
    restart: controller.restart,
    manualCheck: createManualUpdateCheck({ controller, productName, showMessage, focusWindow: focus }),
    channel: () => channel,
    /**
     * At launch, before the window (macOS): an update quitting should have installed and did not is installed now, in
     * a small window that says so, and the app opens again as the new version (`installing`). Not ready again soon
     * enough, the launch goes on as it is (its update downloads as usual): `dismiss` closes the window once the app's
     * own is up, so the app never has no window and quits.
     * @param {{ language?: string | null }} [options] the language Studio was last shown in
     */
    async installAtLaunch({ language = null } = {}) {
      const nothing = { installing: false, dismiss: () => {} };
      const version = process.platform === 'darwin' ? pendingUpdate(dataDir, app.getVersion()) : null;
      if (!version) return nothing;
      const words = installWords(installLanguage(language, app.getPreferredSystemLanguages()), { name: productName, version });
      const shown = new BrowserWindow({
        width: 380, height: 120, show: false, frame: false, resizable: false, maximizable: false, minimizable: false, fullscreenable: false,
        title: productName, backgroundColor: nativeTheme.shouldUseDarkColors ? '#111114' : '#e9e9eb',
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
      });
      shown.once('ready-to-show', () => shown.show());
      void shown.loadFile(fileURLToPath(new URL('./installing.html', import.meta.url)), { query: words });
      const ready = await readyToInstall({ controller, subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); } });
      if (ready && (await controller.restart()).ok) return { installing: true, dismiss: () => {} };
      /* tried once: from here it is the usual update, and the next ready one is noted again */
      try { clearPendingUpdate(dataDir); } catch { /* tried again next launch */ }
      shown.hide();
      return { installing: false, dismiss: () => { if (!shown.isDestroyed()) shown.destroy(); } };
    },
    /**
     * Move to another channel and look there at once. Moving to stable never downgrades: a beta build stays until
     * stable passes it, and one already downloaded still installs.
     */
    setChannel(next) {
      if (!UPDATE_CHANNELS.includes(next) || next === channel) return;
      channel = next;
      try { writeUpdateChannel(dataDir, channel); } catch { /* chosen for this run only */ }
      if (autoUpdater) useUpdateChannel(autoUpdater, channel);
      controller.setChannel(channel);
      void controller.check();
    },
    close() {
      schedule.stop();
      powerMonitor.removeListener('resume', wake);
    },
  };
}
