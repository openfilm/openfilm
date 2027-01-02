/**
 * OpenFilm for desktop: one window of tabs, a project in each, a chat on the left and Studio on the right, one page
 * per tab (tabs.mjs). A project is picked in Studio's projects window (the tabs' `+`), and its tab opens; with no tab
 * open, the window's page is the projects (HOME).
 *
 * Studio is the open-source one (the `openfilm` package), run in a utility process (studio.mjs). It serves the
 * window's page: Studio's editor, built together with the chat beside it (shell/), on Studio's own origin, so the
 * editor works as it does in a browser and the chat is a column of the same page. What happens between them happens
 * in the page (shell/bridge.ts); this process does what only the app can: the window, the agents, files on the disk,
 * ffmpeg, updates (preload.cjs). The window opens straight into the last project.
 */
import { BaseWindow, BrowserWindow, Menu, Notification, Tray, WebContentsView, app, clipboard, dialog, ipcMain, nativeImage, nativeTheme, powerMonitor, powerSaveBlocker, protocol, safeStorage, screen, sharedTexture, shell, webFrameMain } from 'electron';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { problemsFile, recordProblem } from 'openfilm/problems';
import { configureEngine } from './engine.mjs';
import { libraryDefault } from 'openfilm/kernel/locations';
import { FLAVOR, IDENTITY, PRODUCT_NAME } from './flavor.mjs';
import { filesDialogOptions, folderDialogOptions, programDialogOptions } from './folder-dialog.mjs';
import { childEnvironment, currentProxy, lastPathSource, loginShellEnvironment, loginShellVariables, proxyIn, regQuery } from './environment.mjs';
import { gatherAppReport, shortReport } from './app-report.mjs';
import { startWindowStudio } from './studio.mjs';
import { registerHevcBridge, studioFilmFolder } from './hevc-bridge.mjs';
import { createNativePreview } from './hevc-native.mjs';
import { studioSecrets } from './studio-secrets.mjs';
import { createFirstWindow } from './first-window.mjs';
import { CHAT_MIN, STUDIO_MIN, WINDOW_MIN, placeOnDisplays, readWindowState, writeWindowState } from './window-state.mjs';
import { createPagePresentation, createPictureChecks, keepPaintedOnce, paintPage, preparePage, resurface, revealPage, syncPagePointer } from './page-presentation.mjs';
import { closeTabOrWindow, keepWindowOnClose, quitAfterStudio } from './window-lifecycle.mjs';
import { appLanguage } from './i18n/language.mjs';
import { PAGE_FAILURE_WORDS, RECOVERY_WORDS } from './i18n/page-failure.mjs';
import { watchRenderer } from './renderer-recovery.mjs';
import { QUIT_BUSY_WORDS } from './i18n/quit-busy.mjs';
import { applicationMenuTemplate } from './menu.mjs';
import { desktopFestival } from './festival-status.mjs';
import { registerLocalAgentIpc } from './local-agents-ipc.mjs';
import { deleteConversation, loadChat, readSessions, saveSessions, saveTurn } from './chat-store.mjs';
import { logFile } from './log-file.mjs';
import { forkConversation } from './conversation-fork.mjs';
import { firstMessageOf } from './first-message.mjs';
import { navigationSessions } from './session-navigation.mjs';
import { followProxy, putProxy, sameProxy } from './system-network.mjs';
import { createChatDrafts } from './chat-drafts.mjs';
import { readPreferences, registerChatIpc, writePreferences } from './chat-ipc.mjs';
import { closeAnswer, closeQuestion, closesToTray, trayMenuTemplate, trayWords } from './tray.mjs';
import { registerSkillsIpc } from './skills-ipc.mjs';
import { registerBilibili } from './bilibili.mjs';
import { registerSocialIdentityIpc } from './social-identity.mjs';
import { registerSocialMediaIpc } from './social-media.mjs';
import { registerSocialStoreIpc } from './social-store.mjs';
import { createConnectors, registerConnectorsIpc } from './connectors.mjs';
import { createRoster } from './agent-roster.mjs';
import { accountProtocol, accountScheme, createAccountView } from './account-view.mjs';
import { createDoubaoSignIn } from './doubao-sign-in.mjs';
import { createOpenFilmAgent } from './openfilm-agent.mjs';
import { createAgentCatalogs } from './agent-catalogs.mjs';
import { createAgentUpdates } from './agent-updates.mjs';
import { AGENTS, checkAgentProgram, closeEverySession, diagnoseAgent, forgetAgentStatus, listAgents, localAgent, openAgentInstaller, openAgentUpdate, openAgentSignIn, setChosenPaths, signOutAgent, stopTree } from './agents.mjs';
import { agentUsage, forgetAgentUsage } from './agent-usage.mjs';
/* the plan workbench's runner and its IPC (plan-ipc.mjs), with the plan plugin's own file functions injected
   (the only plugin modules the app imports) */
import { installPlanIpc, makePlanSpawn } from './plan-ipc.mjs';
import { makePlanPrefs } from './plan-prefs.mjs';
import { PlanRunner } from './plan-runner.mjs';
import { readFile as readPlanFile, writeFile as writePlanFile } from '../../../plugins/plan/plan-core.mjs';
import { applyOps as applyPlanOps } from '../../../plugins/plan/apply.mjs';
import { readyOf as planReadyOf } from '../../../plugins/plan/ready.mjs';
import { taskPackage as planTaskPackage } from '../../../plugins/plan/package.mjs';
import { resourcesOf as planResourcesOf } from '../../../plugins/plan/graph.mjs';
import { planNotice, planNoticeKey } from './turn-notices.mjs';
import { installOpenfilmCommand, installOutsideCommand } from './openfilm-command.mjs';
import { nodeRuntime } from './node-runtime.mjs';
import { startUpdates } from './updates.mjs';
import { stepAside } from './update-launch.mjs';
import { checkFfmpeg, ensureFfmpeg, ffmpegDir, ffmpegDownloadable, ffmpegIn, probeFfmpeg } from './ffmpeg-runtime.mjs';
import { PATH_SEP } from './environment.mjs';
import { firstWindowsApps } from './windows-apps.mjs';
import { createTabs, projectGone } from './tabs.mjs';
import { BENCH_MIN, WORKBENCH_NAME, createBenchWindows, placeBenchWindow } from './workbench-windows.mjs';
import { turnNotice } from './turn-notices.mjs';
import { EXPORT_COMPLETED } from './i18n/turn-notices.mjs';
import { exportDockProgress, keepAwake } from './keep-awake.mjs';
import { studioRestarts } from './studio-restart.mjs';
import { PROTOCOL, createLinks, linkFromArgv, schemeOf } from './deep-links.mjs';
import { createBrowser } from './browser.mjs';
import { actOnChatFile, previewScheme } from './chat-file.mjs';
import { browserUpdates } from './browser-updates.mjs';
import { createBrowserDoor } from './browser-door.mjs';
import { registerLibrarySites, SITES } from './library-sites.mjs';
import { driverOf } from './browser-drive.mjs';
import { createExtensionDoor } from './extension-door.mjs';
import { EXTENSION_IDS, EXTENSION_PORTS } from './extension-known.mjs';
import { EXTENSION_WORDS } from './i18n/extension.mjs';
import { LOCATE_BLENDER } from './i18n/locate-blender.mjs';
import { MIN_ZOOM_LEVEL, macButtonsAt, overlayButtons, windowsButtonsHeight } from './titlebar.mjs';
import { keepSoundUp } from './windows-sound.mjs';
import { windowRect } from './page-zoom.mjs';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const mac = process.platform === 'darwin';
const windows = process.platform === 'win32';
/* Windows and Linux both draw their three window buttons over Studio's own top bar (titleBarOverlay, titlebar.mjs);
   the window's frame is hidden there, Studio's top bar is the title bar */
const buttonsOverlay = overlayButtons(process.platform);
// Needed for Electron to deliver textures directly to an isolated Film
// preload. All ordinary desktop capabilities remain main-frame only.
const filmTextures = windows && process.arch === 'x64' && !!sharedTexture?.sendSharedTexture;
/** The page's zoom (View → Zoom In / Out, the same for each tab), which the window's buttons follow (titlebar.mjs) */
let titlebarZoom = 1;
/** Let Studio paint the title bar and its bottom edge under the Windows buttons. Match the other icons (--text-muted). */
const overlayColours = (t) => ({ color: '#00000000', symbolColor: t === 'dark' ? '#a3a3a3' : '#525252', height: windowsButtonsHeight(titlebarZoom) });

configureEngine(app.commandLine);
/* The preview is drawn, and its videos decoded, by the graphics chip: on a computer with two (a laptop's own beside a
   stronger one) the stronger one, as an editor asks of it, where Chromium by itself takes the one that saves power. A
   chip Chromium knows to be faulty is still left out (its blocklist stays). */
app.commandLine.appendSwitch('force_high_performance_gpu');
/* Some Windows networks/drivers fail Chromium's HTTP/3 requests in the main process. Use TCP for downloads
   and update checks as well as the window's requests, before any network session is created. */
app.commandLine.appendSwitch('disable-quic');
/* Chromium keeps six connections to one place, for all the windows and tabs of the app together. Everything the app
   shows is asked of its own Studio, and what Studio must ask the outside for first (the Community, the account, what
   the services offer) holds its connection until the outside answers: with a cloud slow to answer, a few of those kept
   the pictures of this computer waiting for seconds. Studio on this computer takes as many as are asked for. */
app.commandLine.appendSwitch('ignore-connections-limit', '127.0.0.1');

/* each flavour its own name, data folder and single-instance lock (flavor.mjs) */
app.setName(PRODUCT_NAME);
/* Windows shows a notification only for the app ID the Start menu shortcut carries: the installer's appId (release.mjs) */
if (windows) app.setAppUserModelId(IDENTITY.bundleId);
app.setPath('userData', IDENTITY.userData ?? join(app.getPath('appData'), PRODUCT_NAME));
const DATA = app.getPath('userData');
const festivalStatus = desktopFestival(join(DATA, 'ny27-free-until'), () =>
  studioApi('/api/festival/status', 'GET', undefined, AbortSignal.timeout(6000)));
const LOGS = join(DATA, 'logs');
const STUDIO_HOME = IDENTITY.studioHome ?? process.env.OPENFILM_HOME ?? join(app.getPath('home'), '.openfilm');
const STUDIO_PROBLEMS = problemsFile(STUDIO_HOME);
mkdirSync(LOGS, { recursive: true });
/* written a moment later, with what is said after it (log-file.mjs, #680); whatever waits goes as the app exits */
const appLog = logFile(join(LOGS, 'studio.log'));
process.on('exit', () => appLog.close());
app.on('will-quit', () => appLog.flush());
const log = (line) => appLog.write(line);
/** A line of the log said when, as a page's are: what went on in it is matched with what the person saw then. */
const timedLog = (line) => log(`${new Date().toISOString()} ${line}`);
/*
 * How far opening had come, and when (ms since the app's process started), one line a step in studio.log, once each:
 * `launch: window shown +1840 ms`. A person's "it takes a minute to open" then says from their log which step held it
 * (2026-12-11: a partner's 0.5.5 took about a minute after a double-click, and no log said where).
 */
const launchSteps = new Set();
const launched = (step) => {
  if (launchSteps.has(step)) return;
  launchSteps.add(step);
  log(`launch: ${step} +${Math.round(performance.now())} ms (${app.getVersion()})\n`);
};
const studioProblem = (step, what, code) => {
  recordProblem({ area: 'studio', step, what, code, version: app.getVersion() }, { file: STUDIO_PROBLEMS });
};

/* `openfilm://` links (deep-links.mjs): a page of openfilm.dev opens the app on what it names. The installed OpenFilm
   registers as the app that opens them; every other app of this repository its own scheme (schemeOf: OpenFilm Dev
   `openfilm-dev://`, in development this Electron with this app's folder), and gives `openfilm://` back when it had
   taken it (before 2026-12-03 OpenFilm Dev took it as it started, and openfilm.dev's Open in OpenFilm opened Dev).
   macOS sends one as `open-url`, even before the app is ready; Windows in the arguments, of this instance or of a
   second one */
const SCHEME = schemeOf(FLAVOR, IDENTITY.bundleId);
const links = createLinks({
  send: (link) => {
    /* before the window and its page are made (the app opening on a link), it waits for the page to take it */
    try {
      const page = activeView();
      if (!page || page.webContents.isLoading()) return false;
      focusWindow();
      page.webContents.send('desktop:open-link', link);
      return true;
    } catch { return false; }
  },
}, SCHEME);
const devArgs = process.defaultApp && process.argv[1] ? [process.execPath, [resolve(process.argv[1])]] : [];
if (SCHEME) app.setAsDefaultProtocolClient(SCHEME, ...devArgs);
if (SCHEME !== PROTOCOL && app.isDefaultProtocolClient(PROTOCOL, ...devArgs)) app.removeAsDefaultProtocolClient(PROTOCOL, ...devArgs);
app.on('open-url', (event, url) => { event.preventDefault(); links.came(url); });
links.came(linkFromArgv(process.argv, SCHEME));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else if (mac && app.isPackaged && stepAside({ dir: DATA, version: app.getVersion(), bundleId: IDENTITY.bundleId, execPath: process.execPath, argv: process.argv })) {
  /* opened while the update quitting started is being installed: running now would stop it, so the new version opens
     when it is done (update-launch.mjs) */
  launched('an update is being installed: the new version opens when it is done');
  appLog.flush();
  app.exit(0);
} else {
  app.on('second-instance', (_event, argv) => { focusWindow(); links.came(linkFromArgv(argv, SCHEME)); });
  app.whenReady().then(start).catch((error) => {
    console.error(error);
    appLog.flush();
    app.exit(1);
  });
}

/* Windows: another program may have left this app turned down where no slider shows it (windows-sound.mjs). Looked at
   while a page of the app is heard */
const ownSound = windows ? keepSoundUp({
  processes: () => app.getAppMetrics().map((p) => p.pid), log: (line) => timedLog(`${line}\n`),
}) : null;
if (ownSound) {
  app.on('web-contents-created', (_event, contents) => {
    contents.on('audio-state-changed', (event) => ownSound.heard(contents, event.audible));
    contents.once('destroyed', () => ownSound.heard(contents, false));
  });
  app.on('will-quit', () => ownSound.stop());
}

/** @type {BaseWindow | null} */
let win = null;
/** @type {ReturnType<typeof createTabs> | null} */
let tabs = null;
/** the page of each tab that has one (a tab left behind long enough has none until it is shown again) */
/** @type {Map<string, WebContentsView>} */
const views = new Map();
const unresponsivePages = new WeakSet();
let pagePresentation = null;
/** the page in front */
const activeView = () => views.get(pagePresentation?.currentId() ?? tabs?.activeId() ?? HOME) ?? null;

/* A page that stops answering is loaded again in a new renderer: one only loaded again stays in the process that hangs,
   and Windows showed a black window until the app was restarted (#676). The agents' turns go on in this process. */
/** When each page's renderer was last restarted. @type {WeakMap<WebContentsView, number>} */
const restartedAt = new WeakMap();
const recoveries = new WeakMap();
// A background tab can outlive its discarded renderer. Closing the tab ends its recovery session.
const pausedPreviews = new WeakSet();
const previewOwner = (contents) => tabs?.get(tabOf(contents)) ?? contents;
const recovering = (v) => recoveries.get(v)?.blocked() ?? false;
/** A page in front not responding is restarted after this, and again only once this has gone by. */
const HUNG_MS = 10_000, RESTART_AGAIN_MS = 5 * 60_000;
/** The page's renderer ended, and its page loaded anew in another (render-process-gone does). `asked`: by the person,
 * whenever; else not twice in RESTART_AGAIN_MS, as a page that hangs again as it comes back would go round. Says
 * whether it was. @param {WebContentsView} v @param {{ why: string, asked?: boolean, say?: (line: string) => void }} options */
function restartPage(v, { why, asked = false, say = timedLog }) {
  const contents = v.webContents;
  if (contents.isDestroyed() || recovering(v)) return false;
  const since = Date.now() - (restartedAt.get(v) ?? -Infinity);
  if (!asked && since < RESTART_AGAIN_MS) {
    say(`page: ${why}; left as it is, its renderer restarted ${Math.round(since / 1000)} s ago\n`);
    return false;
  }
  restartedAt.set(v, Date.now());
  unresponsivePages.delete(v);
  say(`page: ${why}; its renderer restarted\n`);
  recoveries.get(v)?.expectRestart();
  contents.forcefullyCrashRenderer();
  return true;
}
/** The menu's Reload, or its keys: the page loaded again, in a new renderer if it is not responding. @param {WebContentsView | null | undefined} v */
function reloadPage(v) {
  if (!v || v.webContents.isDestroyed()) return;
  if (unresponsivePages.has(v)) { restartPage(v, { why: 'reloaded by hand while not responding', asked: true }); return; }
  timedLog('page: reloaded by hand\n');
  recoveries.get(v)?.retry();
}
/** Ctrl+Shift+R (Cmd on a Mac) is Reload's, taken before the page has it: on Windows a menu has only the keys its page
 * leaves, and one that hangs leaves none. @param {WebContentsView} v */
const takeReloadKeys = (v) => v.webContents.on('before-input-event', (event, input) => {
  if (input.type !== 'keyDown' || input.code !== 'KeyR' || !input.shift || input.alt || input.isAutoRepeat) return;
  if (mac ? !input.meta || input.control : !input.control || input.meta) return;
  event.preventDefault();
  reloadPage(v);
});
/** Hung timers, a page's at a time. @type {WeakMap<WebContentsView, ReturnType<typeof setTimeout>>} */
const hung = new WeakMap();
/** A page not responding (the person's input unanswered a while): restarted once HUNG_MS more go by so, if it is the one `shown()`. @param {WebContentsView} v @param {() => boolean} shown */
function watchHang(v, shown) {
  v.webContents.on('unresponsive', () => {
    unresponsivePages.add(v);
    timedLog('page: not responding\n');
    if (hung.has(v)) return;
    hung.set(v, setTimeout(() => {
      hung.delete(v);
      if (unresponsivePages.has(v) && !v.webContents.isDestroyed() && shown()) restartPage(v, { why: `not responding ${HUNG_MS / 1000} s on` });
    }, HUNG_MS));
  });
  const clear = () => {
    unresponsivePages.delete(v);
    clearTimeout(hung.get(v));
    hung.delete(v);
  };
  v.webContents.on('responsive', clear);
  v.webContents.on('render-process-gone', clear);
  v.webContents.once('destroyed', clear);
}
/** something every page is told (the theme, an update, the agents…), the editors' own windows' too */
const broadcast = (channel, value) => {
  for (const v of [...views.values(), ...[...benchPages.values()].map((b) => b.view)]) if (!v.webContents.isDestroyed() && !v.webContents.isCrashed()) v.webContents.send(channel, value);
};
/** the tab whose page this is, or null */
const tabOf = (contents) => { for (const [id, v] of views) if (v.webContents === contents) return id; return null; };
/** a tab behind for this long lets its page go (it comes back when shown, loaded again), unless an agent works in it,
    it exports, or it is one of the KEEP_PAGES shown most lately behind the one in front: going back to a project is
    the page as it was left, at once */
const IDLE_PAGE_MS = 30 * 60_000;
const KEEP_PAGES = 3;
/** How long the tabs of projects gone are gathered before they close together (several pages told at once). */
const GONE_TOGETHER_MS = 150;
protocol.registerSchemesAsPrivileged([{ scheme: accountScheme, privileges: {
  standard: true, secure: true, supportFetchAPI: true, corsEnabled: true,
} }, previewScheme]);
/** @type {Awaited<ReturnType<typeof startWindowStudio>> | null} */
let studio = null;
let accountPages;
let openfilmAgent;
let screenLocked = false;
let suspended = false;
function warmAccount() {
  if (studio && !quitting && !screenLocked && !suspended) void accountPages?.warm();
}
let state = readWindowState(DATA);
/** Studio's port while its own is in use, until another was needed: this far from it. */
const SPARE_PORT_STEP = 40;
/**
 * The editors in windows of their own (workbench-windows.mjs): a project's workbench shown alone in a window beside the
 * main one, the chat staying in the main window. Each one's window and page while it is open, by benchKey.
 */
const benches = createBenchWindows({ saved: state.windows });
/** @type {Map<string, { window: BaseWindow, view: WebContentsView, projectId: string, workbench: string, browserAt: { x: number, y: number, width: number, height: number } | null }>} */
const benchPages = new Map();
const benchKey = (/** @type {string} */ projectId, /** @type {string} */ workbench) => `${projectId}\u0000${workbench}`;
/** the editor's window whose page this is, or null */
const benchOf = (contents) => { for (const b of benchPages.values()) if (b.view.webContents === contents) return b; return null; };
/** the editor's window in front of every other of the app's, or null (the main window is, or none) */
const focusedBench = () => { const w = BaseWindow.getFocusedWindow(); for (const b of benchPages.values()) if (b.window === w) return b; return null; };
/**
 * A page of the app's own, in whichever window: its project (null: the home page's), the window it is in, its tab of
 * the main window (null: an editor's own window, `bench`). What the app gives a project's page it gives each alike,
 * whatever workbench (whatever plugin's) the page shows.
 */
const pageOf = (contents) => {
  const id = tabOf(contents);
  if (id != null) return { projectId: id === HOME ? null : tabs?.get(id)?.projectId ?? null, window: win, tab: id, bench: null };
  const bench = benchOf(contents);
  return bench ? { projectId: bench.projectId, window: bench.window, tab: null, bench } : null;
};
/** the pages a project is open in: its tab's in the main window, and its editors' own windows' */
const pagesOfProject = (projectId) => [views.get(tabs?.byProject(projectId)?.id ?? ''), ...[...benchPages.values()].filter((b) => b.projectId === projectId).map((b) => b.view)]
  .flatMap((v) => (v && !v.webContents.isDestroyed() ? [v.webContents] : []));
/** @type {'light' | 'dark'} */
let theme;
/** whether Studio has ffmpeg: true, false (the computer has none), { state: 'downloading', progress }, { state: 'failed', message }
    or { state: 'blocked' } (the app's own is there and does not run); null: not known yet */
let ffmpegFound = null;
const tellFfmpeg = (state) => { ffmpegFound = state; broadcast('desktop:ffmpeg', state); };
/** @type {ReturnType<typeof startUpdates> | null} */
let updates = null;
let quitting = false;
let studioRestartsOnExit;
function markQuitting() {
  quitting = true;
  studioRestartsOnExit?.stop();
}
let cancelWindowClose = () => {};
/** @type {ReturnType<typeof registerLocalAgentIpc> | null} */
let localAgents = null;
/** @type {PlanRunner | null} the plan workbench's runner (plan-runner.mjs), built with the IPC */
let planRunner = null;
/** @type {((id: string) => void) | undefined} */
let disableConnector;
/** @type {ReturnType<typeof createRoster> | null} */
let roster = null;
let agentCatalogs = null;
let agentUpdates = null;
/** the web, in tabs of its own beside a project's chat (browser.mjs) */
/** @type {ReturnType<typeof createBrowser> | null} */
let browser = null;
/* A still-mounted workbench can send a final layout after the plugin is turned off. */
let browserDisabled = false;
/** the Library's websites, each a tab of that browser with no project (library-sites.mjs) */
/** @type {ReturnType<typeof registerLibrarySites> | null} */
let librarySites = null;
/** where each tab's page shows its project's browser, as the page last said, in its px (none: nowhere) */
/** @type {Map<string, { x: number, y: number, width: number, height: number }>} */
const browserBounds = new Map();
/** the doors on this computer the app opened for its agents (connectors.mjs, browser-door.mjs): never reached from the browser */
const agentDoors = new Set();
/** the agents' way to their project's tabs of the browser (browser-door.mjs) */
/** @type {ReturnType<typeof createBrowserDoor> | null} */
let browserDoor = null;
/** The browser of the page in front, where that page says; `raise`: above the page just brought to the front. */
function placeBrowser(id = pagePresentation?.currentId() ?? null, raise = false) {
  const site = librarySites?.boundsOf(id);
  if (site) { browser?.place(SITES, windowRect(site, views.get(id ?? '')?.webContents.getZoomFactor() ?? 1), { raise }); return; }
  const projectId = id && id !== HOME ? tabs?.get(id)?.projectId ?? null : null;
  const at = projectId && id ? browserBounds.get(id) ?? null : null;
  /* in the window's px: the page zoomed (View → Zoom In / Out), drawn where the page said it was too small, over
     what is up and left of its place (page-zoom.mjs) */
  browser?.place(projectId, at && windowRect(at, views.get(id)?.webContents.getZoomFactor() ?? 1), { raise });
}
/** The browser of an editor's own window, where its one page says (its Browser workbench is the one it shows). */
function placeBenchBrowser(bench) {
  if (bench.window.isDestroyed() || bench.view.webContents.isDestroyed()) return;
  browser?.place(bench.projectId, bench.browserAt && windowRect(bench.browserAt, bench.view.webContents.getZoomFactor()), { window: bench.window });
}

/** The editor document owns its layout. The web tabs themselves survive a reload. */
function forgetBrowserBounds(id) {
  if (!browserBounds.has(id) && !librarySites?.boundsOf(id)) return;
  browserBounds.delete(id);
  librarySites?.gone(id);
  if (id === pagePresentation?.currentId()) placeBrowser(id);
}

/** Forget the last placement too, so resizing the window cannot reopen a closed browser. */
function closeBrowserTabs(/** @type {string} */ projectId) {
  const tab = tabs?.byProject(projectId);
  if (tab) browserBounds.delete(tab.id);
  const bench = benchPages.get(benchKey(projectId, 'browser'));
  if (bench) bench.browserAt = null;
  browser?.closeTabs(projectId);
}

/** the board Studio's panes sit on (its --bg-app), so the window never flashes another color */
const BACKGROUND = { light: '#ededed', dark: '#141414' };

function focusWindow() {
  if (!win) return;
  cancelWindowClose();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

/** Whether the main window's page `id` is the one shown, in a window in front (one covered or minimized draws nothing, rightly). */
const mainPageInFront = (id) => Boolean(win) && !win.isDestroyed() && win.isVisible() && !win.isMinimized() && win.isFocused() && pagePresentation?.currentId() === id;

/**
 * The windows' pages checked for a picture when what they drew into may be gone (page-presentation createPictureChecks):
 * the page shown in the window in front, drawn again, then loaded anew if it still gives none; each step said in the
 * log with why it was checked.
 */
const checkMainPage = (v, id, say) => {
  // A Windows view can keep its previous surface even when the renderer is answering, its picture checked or not (#676):
  // it is given a new one each time it is raised or changes its conversation, and again when it shows nothing.
  if (recovering(v)) return;
  if (windows) resurface(v);
  return keepPaintedOnce(v.webContents, {
    readySelector: '#root > *',
    visible: () => !recovering(v) && mainPageInFront(id) && views.get(id) === v,
    log: say,
    ...(windows ? { redraw: () => resurface(v) } : {}),
    restart: () => restartPage(v, { why: 'still no frame, and no answer', say }),
  });
};
const pictureChecks = createPictureChecks({
  check(w, why) {
    const said = (line) => log(`${new Date().toISOString()} ${why}: ${line}`);
    if (w === win) {
      const id = pagePresentation?.currentId();
      const v = id == null ? null : views.get(id);
      if (v && !v.webContents.isDestroyed()) void checkMainPage(v, id, said);
      return;
    }
    const bench = [...benchPages.values()].find((b) => b.window === w);
    if (!bench || bench.view.webContents.isDestroyed() || recovering(bench.view)) return;
    void keepPaintedOnce(bench.view.webContents, {
      visible: () => !recovering(bench.view) && !w.isDestroyed() && w.isVisible() && !w.isMinimized() && w.isFocused(),
      log: said,
      ...(windows ? { redraw: () => resurface(bench.view) } : {}),
      restart: () => restartPage(bench.view, { why: 'still no frame, and no answer', say: said }),
    });
  },
});
/** Every window of the app's, to be checked for a picture once in front, for `why`. */
const checkEveryPicture = (why) => pictureChecks.suspect([win, ...[...benchPages.values()].map((b) => b.window)], why);

/** The window's client area size; on Linux fullscreen, guard against stale menu-bar height subtraction. */
function contentDimensions(target = win) {
  const viewBounds = target.contentView?.getBounds?.();
  let { width, height } = viewBounds && viewBounds.width > 0 && viewBounds.height > 0 ? viewBounds : target.getContentBounds();
  if (!mac && !windows && target.isFullScreen()) {
    const full = target.getBounds();
    width = Math.max(width, full.width);
    height = Math.max(height, full.height);
  }
  return { width, height };
}

/** Each page fills the window (only the one in front shows). */
function layout() {
  if (!win || win.isDestroyed()) return;
  const bounds = firstWindow.pageBounds() ?? { x: 0, y: 0, ...contentDimensions() };
  for (const v of views.values()) v.setBounds(bounds);
}

/* small while someone new is shown round; what is kept is how it was before */
const firstWindow = createFirstWindow({ win: () => win, areaOf: (bounds) => screen.getDisplayMatching(bounds).workArea, least: WINDOW_MIN, mac });
/* A tab can finish loading while hidden. Only the one on display may change the window. */
const showingFirst = new WeakMap();
function fitFirstWindow(page, animate = false) {
  if (!page || page.isDestroyed() || !showingFirst.has(page)) return;
  firstWindow.set(showingFirst.get(page), page.getZoomFactor(), animate);
  if (mac && animate) layout(); // Use the actual final bounds if macOS adjusted them.
}

function saveState() {
  if (!win) return;
  const before = firstWindow.before();
  const maximized = before ? before.maximized : win.isMaximized() || win.isFullScreen();
  state = { ...state, maximized, bounds: before?.bounds ?? (maximized ? state.bounds : win.getNormalBounds()), ...(tabs ? { tabs: tabs.saved() } : {}), windows: benches.saved() };
  try { writeWindowState(DATA, state); } catch { /* kept until next time */ }
}

/** A web page opened in the person's browser; anything else handed here (a file, a share, another app's scheme) is not opened. */
const openWeb = (/** @type {unknown} */ url) => (/^https?:\/\//i.test(String(url)) ? shell.openExternal(String(url)) : Promise.resolve());

/** Links out of the page open in the person's browser; the page never navigates away from Studio. */
function guard(contents, allowed) {
  contents.setWindowOpenHandler(({ url }) => {
    if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (event, url) => {
    if (allowed(url)) return;
    event.preventDefault();
    if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url);
  });
  contents.on('will-attach-webview', (event) => event.preventDefault());
}

/** IPC only from a tab's page or an editor's own window's (workbench-windows.mjs), its own main frame. */
const fromPage = (event) => (tabOf(event.sender) != null || benchOf(event.sender) != null) && event.senderFrame === event.sender.mainFrame;

function watchPage(v, detached = false) {
  const contents = v.webContents;
  // Replacing the Studio document can skip the workbench's disconnectedCallback.
  // A same-document navigation or a navigation inside the guest keeps its toolbar.
  const releaseBrowser = () => {
    if (quitting) return;
    const page = pageOf(contents);
    if (page?.tab) forgetBrowserBounds(page.tab);
    if (page?.bench?.browserAt) {
      page.bench.browserAt = null;
      placeBenchBrowser(page.bench);
    }
  };
  contents.on('did-navigate', releaseBrowser);
  contents.on('render-process-gone', releaseBrowser);
  recoveries.set(v, watchRenderer(contents, {
    quitting: () => quitting,
    onExit({ reason, exitCode }) {
      const what = `${detached ? "Editor window's page" : 'Page'} renderer exited (${reason}, ${exitCode})`;
      timedLog(what + '\n');
      studioProblem('page renderer', what, String(exitCode));
    },
    onPause(oom) {
      timedLog('page: automatic reloads paused\n');
      void offerRecovery(v, oom).catch(error => timedLog(`page: recovery failed (${error.message})\n`));
    },
  }));
}

/** The failed page cannot draw a dialog. Keep other tabs usable and leave the agent running. */
async function offerRecovery(v, oom) {
  const contents = v.webContents;
  const page = pageOf(contents);
  if (!page?.window || page.window.isDestroyed()) return;
  if (page.tab && page.tab !== pagePresentation?.currentId()) {
    // A tab opening for the first time goes through reportPageFailure. Drop a hidden one quietly.
    dropView(page.tab);
    return;
  }
  const language = appLanguage(state.language, app.getPreferredSystemLanguages());
  const words = RECOVERY_WORDS[language] ?? RECOVERY_WORDS.en;
  const [, , retry, dismiss] = PAGE_FAILURE_WORDS[language] ?? PAGE_FAILURE_WORDS.en;
  const safe = page.projectId && (!page.bench || page.bench.workbench === 'cut') && !pausedPreviews.has(previewOwner(contents));
  const leave = page.bench ? words.close : page.projectId ? words.projects : dismiss;
  const buttons = safe ? [words.safe, retry, leave] : [retry, leave];
  const { response } = await dialog.showMessageBox(page.window, {
    type: 'warning', title: PRODUCT_NAME, message: oom ? words.oom : words.repeated,
    detail: words.detail, buttons, defaultId: 0, cancelId: buttons.length - 1,
  });
  if (quitting || contents.isDestroyed() || !recovering(v) || page.window.isDestroyed()) return;
  if (response < 0 || response === buttons.length - 1) {
    if (page.bench) page.window.close();
    else if (page.projectId && await showPage(HOME)) dropView(page.tab);
    return;
  }
  if (safe && response === 0) pausedPreviews.add(previewOwner(contents));
  recoveries.get(v).retry();
}

/** A page for a tab: Studio's editor at its project (or its launcher), on Studio's origin. */
function makeView(tabId) {
  const v = new WebContentsView({
    webPreferences: {
      preload: here('./preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: filmTextures && tabId !== HOME,
      spellcheck: true,
      autoplayPolicy: 'no-user-gesture-required',
      devTools: !app.isPackaged,
    },
  });
  v.setBackgroundColor(BACKGROUND[theme]);
  // A newly attached view must not cover the current page with its initial blank frame.
  v.setVisible(false);
  views.set(tabId, v);
  accountPages?.attach(v.webContents, webFrameMain);
  win.contentView.addChildView(v);
  const { width, height } = contentDimensions();
  v.setBounds({ x: 0, y: 0, width, height });
  guard(v.webContents, (url) => Boolean(studio) && url.startsWith(`${studio.origin}/`));
  watchPage(v);
  v.webContents.on('did-fail-load', (_event, code, description, url, mainFrame) => { if (mainFrame && code !== -3 && pagePresentation?.wantedId() === tabId) timedLog(`page: ${description} (${code}) loading ${url.replace(/key=[^&]+/, 'key=…')}\n`); });
  /* not responding while it is the one shown, restarted (restartPage); Reload's keys work all the same */
  watchHang(v, () => views.get(pagePresentation?.currentId() ?? '') === v);
  takeReloadKeys(v);
  return v;
}

/**
 * Every project Studio knows, those the person took off the projects list too (`?all=1`): a tab, the sidebar's
 * conversations and an agent's folder are a project's whether or not it is listed. Taken off the list is not gone.
 */
const ALL_PROJECTS = '/api/projects?all=1';

/** The page shown when no tab is open: Studio's projects (`/` with tabs). */
const HOME = 'home';
/** Where a tab's page opens: its project (no tab: the projects). */
const pageAddress = (tab, path = null) => `${studio.origin}/open?key=${studio.key}&to=${encodeURIComponent(path ?? (tab ? `/projects/${encodeURIComponent(tab.projectId)}` : '/'))}`;

let desktopExportsActive = false;
const dockProgress = new WeakMap();
function showDockProgress(list) {
  if (process.platform !== 'darwin' || !win || win.isDestroyed()) return;
  const value = exportDockProgress(desktopExportsActive, list);
  if ((dockProgress.get(win) ?? -1) === value) return;
  win.setProgressBar(value);
  dockProgress.set(win, value);
}

function exportActivity(active) {
  awake.set(active, 'export');
  desktopExportsActive = active;
  showDockProgress(tabs?.list() ?? []);
}

/** Every page told of the tabs as they are now; kept for next time. */
function tellTabs() {
  if (!tabs) return;
  const list = tabs.list();
  showDockProgress(list);
  broadcast('desktop:tabs', { tabs: list, offSidebar: tabs.offSidebar() });
  saveState();
}

function presentation() {
  if (pagePresentation) return pagePresentation;
  /* a project's page is raised as soon as its top bar is there: what has not come yet holds its place and says it is
     loading (its chat's spinner, its editor's place while the chat reads, shell/workbenches EditorPending; a workbench's
     box while its module loads; the film's picture while it draws). Kept out of sight until all of it was drawn, a
     project opened late, with nothing to show the click was taken (River, 2026-12-12: "why does opening a project take
     so long with nothing happening, shouldn't a double click open it at once", then "click and it goes at once; what
     has not loaded yet holds its place with a loading hint") */
  const frameOptions = id => {
    if (id === HOME) return { readySelector: '[data-titlebar]' };
    // Studio can still be retrying a slow project read when the native frame wait expires.
    const project = tabs?.get(id)?.projectId;
    return { readySelector: `[data-project-navigation-ready="${project}"], [data-project-opening="${project}"], [data-page-ready="error"]` };
  };
  const stage = (id, v, paint) => {
    // Restoring a hidden NSView invalidates its old surface. Refresh it underneath the outgoing page first.
    win.contentView.addChildView(v, 0);
    v.setVisible(true);
    v.webContents.setBackgroundThrottling(false);
    if (win.isFocused()) syncPagePointer(v.webContents, screen.getCursorScreenPoint(), win.getContentBounds());
    const settle = (failed = false) => {
      if (v.webContents.isDestroyed()) return;
      const current = pagePresentation?.currentId() === id;
      if (failed || current || pagePresentation?.wantedId() !== id) v.webContents.setBackgroundThrottling(true);
      if (!current && (failed || pagePresentation?.wantedId() !== id)) v.setVisible(false);
    };
    // Keep the destination painting until present() raises it; throttling it while still occluded can invalidate
    // the refreshed surface again. Obsolete/failed requests go back to sleep without ever being exposed.
    return paint().then(value => { settle(); return value; }, error => { settle(true); throw error; });
  };
  return pagePresentation ??= createPagePresentation({
    fallback: HOME,
    prepare(id) {
      const v = makeView(id);
      const url = pageAddress(id === HOME ? null : tabs?.get(id));
      // A covered Aura view (Windows, Linux) can stop drawing. Load its document and let it paint after it is raised.
      const ready = mac
        ? stage(id, v, () => preparePage(v.webContents, url, frameOptions(id)))
        : preparePage(v.webContents, url, { waitForPaint: false });
      return { view: v, ready };
    },
    resume: mac ? (id, v) => stage(id, v, () => paintPage(v.webContents, frameOptions(id))) : undefined,
    canKeep: v => !unresponsivePages.has(v) && !v.webContents.isDestroyed() && !v.webContents.isCrashed(),
    present(id, v) {
      if (!win) return;
      fitFirstWindow(v.webContents);
      revealPage(win.contentView, v, views.values());
      /* raised, it shows a picture: one that gives none is drawn again, then loaded anew (page-presentation keepPainted) */
      void checkMainPage(v, id, (line) => timedLog(`raised: ${line}`));
      if (mac) v.webContents.setBackgroundThrottling(true);
      tabs?.activate(id === HOME ? null : id);
      tellTabs();
      /* the pages now behind it are told: one waiting to be covered (its projects window opening another tab) is done */
      for (const page of views.values()) if (page !== v && !page.webContents.isDestroyed() && !page.webContents.isCrashed()) page.webContents.send('desktop:tabs:covered');
      // The presentation commits currentId only after present returns. Use
      // the incoming page here or we raise the outgoing browser over it.
      placeBrowser(id, true);
    },
    discard: destroyView,
    onError: reportPageFailure,
  });
}

let pageFailureDialog = null;
function reportPageFailure(error, id, retained) {
  if (quitting || !win) return;
  timedLog(`page: could not prepare replacement (${String(error.message).replace(/key=[^&\s)]+/g, 'key=…')})\n`);
  if (retained) {
    tabs?.activate(retained === HOME ? null : retained);
    tellTabs();
  }
  // A native message is visible even if the editor has stopped processing events.
  // If Projects also fails, expose a way to retry even when there is no usable page.
  if (id === HOME && !retained) {
    if (pageFailureDialog) pageFailureDialog.abort();
  } else if (pageFailureDialog) return;
  const controller = new AbortController();
  pageFailureDialog = controller;
  const retry = id === HOME && !retained;
  const tab = id === HOME ? null : tabs?.get(id);
  const paused = tab && pausedPreviews.has(tab);
  const canSkip = tab && !paused;
  const language = appLanguage(state.language, app.getPreferredSystemLanguages());
  const [message, detail, tryAgain, dismiss] = PAGE_FAILURE_WORDS[language] ?? PAGE_FAILURE_WORDS.en;
  const words = RECOVERY_WORDS[language] ?? RECOVERY_WORDS.en;
  // A window-owned sheet lets the main process continue preparing the fallback.
  void dialog.showMessageBox(win, {
    type: 'warning', title: PRODUCT_NAME, message, detail: paused ? words.failedWithoutPreview : detail, signal: controller.signal,
    buttons: canSkip ? [words.safe, dismiss] : retry ? [tryAgain, dismiss] : [dismiss],
    cancelId: canSkip || retry ? 1 : 0,
  }).then(({ response }) => {
    if (canSkip && response === 0 && !quitting && tabs?.get(id) === tab) newTab(tab.projectId, true);
    if (retry && response === 0 && !quitting && pagePresentation?.wantedId() === HOME && pagePresentation.currentId() !== HOME) void showPage(HOME);
  }).catch(error => timedLog(`page: could not show recovery dialog (${error.message})\n`)).finally(() => {
    if (pageFailureDialog === controller) pageFailureDialog = null;
  });
}

/** Keep only the lightweight projects page ready, without focusing it. */
function warmHome() {
  if (!tabs || !win || quitting) return;
  void presentation().warm(HOME);
}

/** A ready page replaces the old frame; a cold page is prepared before it covers it. */
function showPage(id) {
  if (!win || !studio) return Promise.resolve(false);
  // A crash during a cached page's resume can leave it marked as loaded. Once it is
  // neither current nor pending, discard the dead view before attempting another open.
  const cached = views.get(id);
  if (cached && !cached.webContents.isDestroyed() && cached.webContents.isCrashed()) dropView(id);
  return presentation().show(id).then((shown) => { if (shown && id !== HOME) warmHome(); return shown; });
}

/** Bring a tab to the front. */
function showTab(id) {
  if (!tabs || !tabs.activate(id)) return;
  const shown = showPage(id);
  tellTabs();
  return shown;
}

/** A project's tab (in front if it is open already). */
function newTab(projectId, withoutPreview = false) {
  if (!tabs || typeof projectId !== 'string' || !projectId) return;
  const tab = tabs.open({ projectId });
  if (withoutPreview) {
    // A cold document reads the flag in desktop:hello. Pause a live editor in place to keep edits.
    pausedPreviews.add(tab);
    for (const contents of pagesOfProject(projectId)) {
      const bench = benchOf(contents);
      if (bench && bench.workbench !== 'cut') continue;
      if (bench) pausedPreviews.add(contents);
      if (!contents.isCrashed()) contents.send('desktop:pause-preview');
    }
  }
  showTab(tab.id);
}

/** Let a tab's page go: closed, or behind too long (the tab stays). */
function destroyView(id) {
  const v = views.get(id);
  if (!v) return;
  views.delete(id);
  forgetBrowserBounds(id);
  win?.contentView.removeChildView(v);
  if (!v.webContents.isDestroyed()) v.webContents.close();
}

function dropView(id) { if (pagePresentation) pagePresentation.drop(id); else destroyView(id); }

/** Close a tab; one whose agent is still at work, only once the person says so. */
async function closeTab(id) {
  if (!tabs || !win) return;
  const tab = tabs.get(id);
  if (!tab) return;
  if (tab.working) {
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning', buttons: ['Close Tab', 'Cancel'], defaultId: 1, cancelId: 1,
      message: 'An agent is still working in this project.', detail: 'Closing the tab stops it.',
    });
    if (response !== 0) return;
  }
  const next = tabs.close(id);
  presentation().retire(id);
  browser?.closeProject(tab.projectId);
  browserDoor?.forget(tab.projectId);
  /* its editors in windows of their own go with it */
  closeBenchesOf([tab.projectId]);
  if (next) showTab(next.id);
  else { showPage(HOME); tellTabs(); }
}

/**
 * Projects gone (deleted, here or elsewhere; their folders gone; taken off the list, which the Projects page and the
 * sidebar share, lib/project-listing, one an agent is at work in kept on it): their tabs close without asking, all those
 * told within a moment together, and none can be opened again (tabs.mjs `closeProjects`). Each page of such a project
 * says so, and the page that deleted them says which. The one in front among them, the window shows the projects
 * (HOME, its Projects page), where the person was deleting it, never another project's page brought forward.
 */
const goneProjects = new Set();
let goneTimer = /** @type {NodeJS.Timeout | null} */ (null);
function projectsGone(/** @type {string[]} */ projectIds) {
  for (const id of projectIds) if (typeof id === 'string' && id) goneProjects.add(id);
  if (!goneTimer) goneTimer = setTimeout(closeGoneTabs, GONE_TOGETHER_MS);
}
function closeGoneTabs() {
  goneTimer = null;
  const ids = [...goneProjects];
  goneProjects.clear();
  if (!tabs || !win || !ids.length) return;
  /* every page's Projects list leaves them out at once, the home's among them before it is shown (ProjectsLibrary) */
  broadcast('desktop:projects:gone', ids);
  const before = tabs.activeId();
  const { closed, front } = tabs.closeProjects(ids);
  if (!closed.length) { saveState(); return; }
  for (const id of closed) presentation().retire(id);
  for (const projectId of ids) { browser?.closeProject(projectId); browserDoor?.forget(projectId); }
  closeBenchesOf(ids);
  if (front) showTab(front.id);
  else {
    /* the one in front gone: the home on its Projects page, whatever page of the sidebar it was left on */
    if (before && closed.includes(before)) views.get(HOME)?.webContents.send('desktop:tabs:pick');
    showPage(HOME);
    tellTabs();
  }
}

/* ── editors in windows of their own (workbench-windows.mjs): a project's workbench alone in a window of its own,
   beside the main window or on another screen, so the person cuts with the chat on one side and the editor on the
   other (River, 2026-12-07: a plugin's tab in a window of its own, for split screens). The chat stays in the main window: what the
   editor points at goes to it (toChatOf), and what the chat points at in the editor comes to it (desktop:windows:to-studio). ── */

/** Every page told of the editors in windows of their own; kept for next time. */
function tellBenches() {
  broadcast('desktop:windows', benches.list());
  saveState();
}

/**
 * A project's workbench in a window of its own (brought to the front when it is in one already): a page of Studio's at
 * the project (`page`: one of its timelines shown), told by its preload which workbench it shows alone. `at`: where its
 * tab was dropped, out of the main window (its top bar under the pointer); `quiet`: opened again as the app opens,
 * behind the window in front.
 */
function openBench({ projectId, page = projectId, workbench, at = null, quiet = false }) {
  if (!win || !studio || quitting) return false;
  const there = benchPages.get(benchKey(projectId, workbench));
  if (there) { showBench(there); return true; }
  const kept = benches.get(projectId, workbench)?.bounds ?? null;
  const entry = benches.open({ projectId, page, workbench });
  /* where it is from the first: unmoved, it opens there again */
  const taken = [...benchPages.values()].flatMap((b) => (b.window.isDestroyed() ? [] : [b.window.getBounds()]));
  const bounds = placeBenchWindow({ at, kept, main: win.getBounds(), displays: screen.getAllDisplays(), taken });
  benches.moved(projectId, workbench, bounds);
  const w = new BaseWindow({
    ...bounds,
    minWidth: BENCH_MIN.width,
    minHeight: BENCH_MIN.height,
    show: false,
    title: PRODUCT_NAME,
    backgroundColor: BACKGROUND[theme],
    /* the main window's frame: no title bar, Studio's top bar is it (titlebar.mjs) */
    ...(mac ? { titleBarStyle: 'hiddenInset', trafficLightPosition: macButtonsAt(1) } : {}),
    ...(buttonsOverlay ? { titleBarStyle: 'hidden', titleBarOverlay: { ...overlayColours(theme), height: windowsButtonsHeight(1) }, autoHideMenuBar: true, icon: here('../build/icon.png') } : {}),
    ...(!mac && !buttonsOverlay ? { autoHideMenuBar: true, icon: here('../build/icon.png') } : {}),
  });
  const v = new WebContentsView({
    webPreferences: {
      preload: here('./preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: filmTextures,
      spellcheck: true,
      autoplayPolicy: 'no-user-gesture-required',
      devTools: !app.isPackaged,
      /* which workbench the page shows alone (preload.cjs `window`) */
      additionalArguments: [`--openfilm-window=${encodeURIComponent(JSON.stringify({ projectId, workbench }))}`],
    },
  });
  v.setBackgroundColor(BACKGROUND[theme]);
  w.contentView.addChildView(v);
  const fit = () => {
    if (w.isDestroyed()) return;
    const { width, height } = contentDimensions(w);
    v.setBounds({ x: 0, y: 0, width, height });
  };
  const syncFit = () => {
    fit();
    if (!mac && !windows) {
      setTimeout(fit, 50);
      setTimeout(fit, 200);
    }
  };
  fit();
  w.on('resize', fit);
  w.contentView.on('bounds-changed', fit);
  w.on('maximize', syncFit);
  w.on('unmaximize', syncFit);
  const bench = { window: w, view: v, projectId, workbench, browserAt: null };
  benchPages.set(benchKey(projectId, workbench), bench);
  /* not responding in its window in front, restarted (restartPage) */
  watchHang(v, () => !w.isDestroyed() && w.isVisible() && !w.isMinimized());
  takeReloadKeys(v);
  guard(v.webContents, (url) => Boolean(studio) && url.startsWith(`${studio.origin}/`));
  watchPage(v, true);
  /* back from the Dock, its page is checked for a picture; one to be checked is, as it comes to the front */
  w.on('restore', () => pictureChecks.suspect([w], 'window restored'));
  w.on('focus', () => pictureChecks.focused(w));
  const moved = () => {
    if (w.isDestroyed() || w.isMaximized() || w.isFullScreen() || w.isMinimized()) return;
    benches.moved(projectId, workbench, w.getBounds());
    saveState();
  };
  w.on('moved', moved);
  w.on('resized', moved);
  w.on('enter-full-screen', () => { syncFit(); v.webContents.send('desktop:full-screen', true); });
  w.on('leave-full-screen', () => { syncFit(); v.webContents.send('desktop:full-screen', false); });
  /* the browser's tabs it shows go back to the main window, out of sight, before it goes */
  w.on('close', () => browser?.leave(w));
  w.on('closed', () => {
    browser?.leave(w);
    if (benchPages.get(benchKey(projectId, workbench)) === bench) benchPages.delete(benchKey(projectId, workbench));
    if (!v.webContents.isDestroyed()) v.webContents.close();
    /* the app quitting: left open, to open again as it opens. Else the workbench is the main window's again */
    if (!quitting && benches.close(projectId, workbench)) tellBenches();
  });
  /* shown as its page is drawn (its loading screen at least), not as a blank window; dropped, at once nearly */
  let shown = false;
  const show = () => {
    if (shown || w.isDestroyed()) return;
    shown = true;
    if (quiet) w.showInactive(); else w.show();
  };
  v.webContents.once('did-finish-load', () => setTimeout(show, 150));
  setTimeout(show, 1500);
  void v.webContents.loadURL(pageAddress(null, `/projects/${encodeURIComponent(entry.page)}`)).catch(() => {});
  tellBenches();
  return true;
}

/** An editor's window to the front. */
function showBench(bench) {
  if (bench.window.isDestroyed()) return;
  if (bench.window.isMinimized()) bench.window.restore();
  bench.window.show();
  bench.window.focus();
}

/** The editors of these projects back among their tabs (their tabs closed, or the projects gone): their windows close. */
function closeBenchesOf(/** @type {Iterable<string>} */ projectIds) {
  const closed = benches.closeProjects(projectIds);
  for (const { projectId, workbench } of closed) benchPages.get(benchKey(projectId, workbench))?.window.close();
  if (closed.length) tellBenches();
}

/**
 * An editor put back into the main window (its "Back to main window"): its window closes, its project's tab comes to
 * the front, the workbench shown there. Told the tabs first, so that page has it among its tabs when asked to show it.
 */
async function dockBench(bench) {
  const { projectId, workbench } = bench;
  if (benches.close(projectId, workbench)) tellBenches();
  bench.window.close();
  if (!tabs || !win) return;
  const tab = tabs.byProject(projectId);
  if (!tab) return;
  await showTab(tab.id);
  focusWindow();
  views.get(tab.id)?.webContents.send('desktop:windows:studio', { kind: 'command', value: { type: 'show-workbench', projectId, workbench } });
}

/**
 * What an editor in a window of its own points at, told to its project's chat in the main window: a reference (⌘L,
 * "Reference in chat"), a question, a skill, what a part's tab asks, and what is selected and under the pointer. What
 * is to be said there brings the project's tab to the front of the main window, which the person has beside it.
 */
async function toChatOf(bench, kind, value) {
  if (!tabs || !win) return;
  const tab = tabs.byProject(bench.projectId);
  if (!tab) return;
  const said = kind === 'refer' || kind === 'ask' || kind === 'skill' || kind === 'part-ask';
  if (said && tabs.activeId() !== tab.id) await showTab(tab.id);
  if (said && !win.isVisible()) win.showInactive();
  const page = views.get(tab.id)?.webContents;
  if (page && !page.isDestroyed()) page.send('desktop:windows:from', { kind, value });
}

/** The editors left in windows of their own as the app last quit, in them again: those of a project still in a tab. */
function restoreBenches() {
  const open = new Set(tabs?.list().map((t) => t.projectId) ?? []);
  const kept = benches.toRestore();
  benches.closeProjects(kept.filter((w) => !open.has(w.projectId)).map((w) => w.projectId));
  for (const w of kept) if (open.has(w.projectId)) openBench({ projectId: w.projectId, page: w.page, workbench: w.workbench, quiet: true });
  tellBenches();
}

/**
 * Studio's "open this project" (`openfilm open`, File › Open Project…), heard by every page at once: once only. Its
 * tab comes to the front, opened if it is not.
 */
let lastOpen = { to: '', at: 0 };
function openInTabs(to) {
  if (!tabs || typeof to !== 'string') return;
  if (to === lastOpen.to && Date.now() - lastOpen.at < 2000) return;
  lastOpen = { to, at: Date.now() };
  const projectId = /^\/projects\/([\w-]+)/.exec(to)?.[1] ?? null;
  if (projectId) newTab(projectId);
}

/**
 * The window opens on the projects (HOME, its Projects page), with no project open, whatever was open last time.
 * The tabs from the last session can be opened
 * again (File › Reopen Closed Tab), the one in front last first. Only of projects on the list, which the Projects page
 * and the sidebar share: a tab of one taken off it, as of one gone, is not opened again (River, 2026-12-10: "the
 * projects are all empty, so how can the sidebar still have projects"). Their editors in windows of their own go with
 * them (restoreBenches).
 */
async function openTabs() {
  const listed = (await studioApi('/api/projects').catch(() => null))?.projects;
  launched(listed ? `projects listed (${listed.length})` : 'projects not listed');
  const projects = listed?.filter((p) => !projectGone(listed, p.id)) ?? [];
  tabs = createTabs({ saved: state.tabs ?? null });
  /* A failed project-list request leaves the saved tabs available for another try. */
  if (listed) {
    const known = new Set(projects.map((p) => p.id));
    tabs.closeProjects(tabs.list().map((t) => t.projectId).filter((id) => !known.has(id)));
  }
  /* Keep the previous tabs available to reopen, without treating startup as a sidebar removal. */
  const front = tabs.activeId();
  for (const t of tabs.list()) if (t.id !== front) tabs.close(t.id, { keepOnSidebar: true });
  if (front) tabs.close(front, { keepOnSidebar: true });
  /* the first page drawn: the window is of use, on the projects page */
  void showPage(HOME).then((shown) => launched(shown ? 'first page drawn' : 'first page not drawn'));
  tellTabs();
}

/** The projects the chat's agents work in, and wait for an answer in, by Studio's ids (from their folders), on each tab. */
let projectPaths = new Map();
const agentFolders = { working: /** @type {string[]} */ ([]), asking: /** @type {string[]} */ ([]) };
async function tellTabsWorking({ working = agentFolders.working, asking = agentFolders.asking } = {}) {
  Object.assign(agentFolders, { working, asking });
  if (!tabs) return;
  if ([...working, ...asking].some((f) => !projectPaths.has(f))) {
    projectPaths = new Map((await studioApi(ALL_PROJECTS).catch(() => ({ projects: [] }))).projects.map((p) => [p.path, p.id]));
  }
  const ids = (folders) => folders.map((f) => projectPaths.get(f)).filter(Boolean);
  if (tabs.setAgents(ids(agentFolders.working), ids(agentFolders.asking))) tellTabs();
}

async function studioApi(path, method = 'GET', body = undefined, signal = undefined) {
  const res = await fetch(`${studio.origin}${path}`, {
    method,
    signal,
    headers: { 'x-studio-key': studio.key, ...(body ? { 'content-type': body instanceof Uint8Array ? 'application/octet-stream' : 'application/json' } : {}) },
    ...(body ? { body: body instanceof Uint8Array ? body : JSON.stringify(body) } : {}),
  });
  if (!res.ok) {
    const said = await res.json().catch(() => null);
    /* with what Studio calls it (`code`: 'gone', 'dirty'…), for the caller to tell apart */
    throw Object.assign(new Error(said?.error ?? `Studio answered ${res.status}`), typeof said?.code === 'string' ? { code: said.code } : {});
  }
  return res.json();
}

/** The API path of Studio's project in the folder `dir`. */
async function projectApi(dir) {
  const { projects } = await studioApi(ALL_PROJECTS);
  const found = projects.find((p) => p.path === dir);
  if (!found) throw Object.assign(new Error('not a project of Studio\'s'), { code: 'gone' });
  return `/api/projects/${encodeURIComponent(found.id)}`;
}

/** The folder of a project by its Studio id, for the plan's runner and prefs (plan-ipc.mjs). */
async function planFolderFor(projectId) {
  const { projects } = await studioApi(ALL_PROJECTS);
  const found = projects.find((p) => p.id === projectId);
  if (!found) throw Object.assign(new Error('not a project of Studio\'s'), { code: 'gone' });
  return found.path;
}

/** A report the main process can copy without calling the Studio utility or an agent. */
const offlineStudioReport = () => shortReport({
  version: app.getVersion(), flavor: FLAVOR, electron: process.versions.electron, studio: studio?.child.pid != null, problems: STUDIO_PROBLEMS,
});

/**
 * A folder picked by the person (null: cancelled): with no options, one to open as a project (any folder: one not yet
 * a project becomes one); with Studio's own words and starting folder, any other (see folder-dialog.mjs).
 */
async function pickFolder(options, parent = win) {
  const { canceled, filePaths } = await dialog.showOpenDialog(parent && !parent.isDestroyed() ? parent : win, folderDialogOptions(options));
  return canceled || !filePaths[0] ? null : filePaths[0];
}

/** Files picked by the person (none: cancelled), for the media pane's Import (see folder-dialog.mjs filesDialogOptions). */
async function pickFiles(options, parent = win) {
  const { canceled, filePaths } = await dialog.showOpenDialog(parent && !parent.isDestroyed() ? parent : win, filesDialogOptions(options));
  return canceled ? [] : filePaths;
}

/** File › Open Project…: the folder picked, shown in the window (Studio switches its pages to it). */
async function openProjectFolder() {
  const folder = await pickFolder();
  if (!folder || !studio) return;
  try {
    await studioApi('/api/open', 'POST', { path: folder, fallback: 0 });
    focusWindow();
  } catch (error) {
    void dialog.showMessageBox(win, { type: 'warning', message: 'This folder can’t be opened as a project.', detail: error.message });
  }
}

/* the person's yes to a connector on this computer (connectors.mjs confirmLocal): what its entry says the agent may
   do in the app, else what OpenFilm runs */
const CONNECTOR_LOCAL = {
  en: { message: 'Connect {app}?', detail: 'OpenFilm will run the {app} MCP server on this computer. While connected, agents can use its tools to change or send data without asking each time.', command: 'It runs: {command}', installs: 'First it installs {need}, which it runs on, with {need}’s official installer.', yes: 'Connect', no: 'Cancel' },
  'zh-CN': { message: '连接 {app}？', detail: 'OpenFilm 会在本机运行 {app} 的 MCP 服务。连接后，智能体可以直接调用它的工具修改或发送数据，不再逐次询问。', command: '它会运行：{command}', installs: '会先用 {need} 的官方安装程序装好它依赖的 {need}。', yes: '连接', no: '取消' },
  ja: { message: '{app} に接続しますか？', detail: 'OpenFilm はこの端末で {app} の MCP サーバーを実行します。接続中はエージェントが毎回確認せずにツールでデータを変更または送信できます。', command: '実行するもの：{command}', installs: '先に、動作に必要な {need} を {need} の公式インストーラーで入れます。', yes: '接続', no: 'キャンセル' },
  ko: { message: '{app}에 연결할까요?', detail: 'OpenFilm이 이 컴퓨터에서 {app}의 MCP 서버를 실행합니다. 연결된 동안 에이전트는 매번 묻지 않고 도구로 데이터를 변경하거나 보낼 수 있습니다.', command: '실행하는 것: {command}', installs: '먼저 실행에 필요한 {need}을(를) {need}의 공식 설치 프로그램으로 설치합니다.', yes: '연결', no: '취소' },
  es: { message: '¿Conectar {app}?', detail: 'OpenFilm ejecutará el servidor MCP de {app} en este equipo. Durante la conexión, los agentes pueden usar sus herramientas para modificar o enviar datos sin pedir permiso cada vez.', command: 'Ejecuta: {command}', installs: 'Antes instala {need}, que necesita para funcionar, con el instalador oficial de {need}.', yes: 'Conectar', no: 'Cancelar' },
};

/* the own key, sealed with the system's keychain where there is one (macOS Keychain, Windows DPAPI) */
const seal = (text) => (safeStorage.isEncryptionAvailable() ? Buffer.concat([Buffer.from('enc:'), safeStorage.encryptString(text)]) : Buffer.from(`raw:${text}`));
const unseal = (data) => {
  const kind = data.subarray(0, 4).toString();
  return kind === 'enc:' ? safeStorage.decryptString(data.subarray(4)) : data.subarray(4).toString();
};

/** The page's theme (Studio's), for the window behind it and the system's menus and dialogs. */
function setTheme(next) {
  /* Forcing the resolved colour here would freeze prefers-color-scheme in every page. */
  const source = next === 'light' || next === 'dark' ? next : 'system';
  if (nativeTheme.themeSource !== source) nativeTheme.themeSource = source;
  syncWindowTheme();
}

function syncWindowTheme() {
  const next = nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
  if (theme === next) return;
  theme = next;
  win?.setBackgroundColor(BACKGROUND[theme]);
  for (const v of views.values()) v.setBackgroundColor(BACKGROUND[theme]);
  if (buttonsOverlay) win?.setTitleBarOverlay?.(overlayColours(theme));
  for (const b of benchPages.values()) {
    if (b.window.isDestroyed()) continue;
    b.window.setBackgroundColor(BACKGROUND[theme]);
    b.view.setBackgroundColor(BACKGROUND[theme]);
    if (buttonsOverlay) b.window.setTitleBarOverlay?.({ ...overlayColours(theme), height: windowsButtonsHeight(b.view.webContents.getZoomFactor()) });
  }
}

/** OpenFilm in the Windows notification area (tray.mjs), made with the window; its menu in the app's language. */
/** @type {Tray | null} */
let tray = null;
let trayLanguage = null;
function showTray() {
  if (!windows || !win || quitting) return;
  if (!tray) {
    /* The transparent mark from shell/index.html, in the taskbar's ink. Read the system theme before
       setTheme overrides Electron's nativeTheme for Studio's menus and dialogs. */
    const icon = (dark) => here(dark ? './tray-white.png' : './tray-black.png');
    let dark = nativeTheme.shouldUseDarkColorsForSystemIntegratedUI;
    tray = new Tray(icon(dark));
    tray.setToolTip(PRODUCT_NAME);
    tray.on('click', () => focusWindow());
    /* Windows broadcasts WM_SETTINGCHANGE in bursts. The taskbar can switch independently of the app. */
    let pending;
    win.hookWindowMessage(0x001a, () => {
      clearTimeout(pending);
      pending = setTimeout(async () => {
        const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize';
        const settings = await regQuery(key, 1500, ['REG_DWORD']);
        const light = Number(settings?.values.SystemUsesLightTheme);
        if (quitting || !tray || (light !== 0 && light !== 1) || dark === (light === 0)) return;
        dark = light === 0;
        tray.setImage(icon(dark));
      }, 250);
    });
  }
  const language = appLanguage(state.language, app.getPreferredSystemLanguages());
  if (language === trayLanguage) return;
  trayLanguage = language;
  tray.setContextMenu(Menu.buildFromTemplate(trayMenuTemplate(trayWords(language, PRODUCT_NAME), { show: focusWindow, quit: () => app.quit() })));
}

/**
 * What × does, asked until the person says for good (tray.mjs closeQuestion): kept running in the notification area,
 * quit, or nothing. Null once said, or with no window to ask over.
 * @returns {Promise<'tray' | 'quit' | 'stay'> | null}
 */
function chooseOnClose() {
  if (!win || readPreferences(DATA).closeAsked) return null;
  const words = trayWords(appLanguage(state.language, app.getPreferredSystemLanguages()), PRODUCT_NAME);
  return dialog.showMessageBox(win, { title: PRODUCT_NAME, ...closeQuestion(words) }).then((answer) => {
    const { choice, keep } = closeAnswer(answer);
    if (keep) {
      try { broadcast('desktop:prefs', writePreferences(DATA, keep)); } catch { /* asked again next time */ }
    }
    return choice;
  });
}

/** The first time × puts the window in the notification area, where it went and how to quit (a notification). */
function toldOfTray() {
  if (readPreferences(DATA).trayTold) return;
  try { writePreferences(DATA, { trayTold: true }); } catch { /* told again next time */ }
  if (!Notification.isSupported()) return;
  const words = trayWords(appLanguage(state.language, app.getPreferredSystemLanguages()), PRODUCT_NAME);
  const shown = new Notification({ title: words.keptTitle, body: words.keptBody });
  shown.on('click', () => focusWindow());
  notices.add(shown);
  shown.on('close', () => notices.delete(shown));
  shown.show();
}

/** the notifications shown and not yet clicked or closed: one let go is garbage collected, and its click lost (macOS) */
const notices = new Set();
/** how many of them a long session keeps: an older one is closed, in Notification Center and Action Center too */
const NOTICES_KEPT = 20;

/**
 * A turn of the chat's done, stopped by an error, or waiting for the person's answer: a notification of the system's,
 * while the window is not in front and Settings › Advanced has them on (turn-notices.mjs). Clicking it brings the
 * window back on that project's tab. The taskbar button flashes (Windows), the Dock icon bounces once (macOS).
 * @param {{ kind: 'done' | 'failed' | 'asking', agent: string, cwd: string, meta: any, error?: string }} turn
 */
async function noticeTurn({ kind, agent, cwd, meta, error }) {
  if (!win || quitting || !Notification.isSupported()) return;
  const project = typeof meta?.projectTitle === 'string' && meta.projectTitle ? meta.projectTitle : basename(cwd);
  const notice = turnNotice(kind, {
    project, agent: agent === 'byok' ? null : AGENTS[agent]?.label ?? agent, error, inFront: (win.isFocused() || focusedBench() !== null) && win.isVisible(),
    on: readPreferences(DATA).notify, language: appLanguage(state.language, app.getPreferredSystemLanguages()),
  });
  if (!notice) return;
  showDesktopNotice(notice, () => {
    focusWindow();
    void (async () => {
      if (!projectPaths.has(cwd)) projectPaths = new Map((await studioApi(ALL_PROJECTS).catch(() => ({ projects: [] }))).projects.map((p) => [p.path, p.id]));
      newTab(projectPaths.get(cwd));
    })();
  });
  if (!mac) win.flashFrame(true);
  else app.dock?.bounce('informational');
}

/** Keep a live native notification until the person clicks or closes it. */
function showDesktopNotice(notice, clicked) {
  const shown = new Notification({ title: notice.title, body: notice.body });
  const done = () => notices.delete(shown);
  shown.on('click', () => { done(); clicked(); });
  shown.on('close', done);
  shown.on('failed', done);
  notices.add(shown);
  for (const old of notices) { if (notices.size <= NOTICES_KEPT) break; notices.delete(old); old.close(); }
  shown.show();
}

/* the plan's run, for its notifications and the working-folder guards (plan-runner.mjs) */
/** The folder the plan's run works in now (null when none), counted in with the chat's agents' as "working". */
let planWorkingFolder = null;
/** The chat's agents' working folders as they were last told, so the plan's folder is counted in with them. */
let agentWorkingFolders = [];
const withPlanWorking = (folders) => [...new Set([...(folders ?? []), ...(planWorkingFolder ? [planWorkingFolder] : [])])];

/**
 * The plan's run needs the person (a task stuck, one waiting for review, the run done): a notification of the
 * system's, while the window is not in front and Settings › Advanced has them on (planNotice, turn-notices.mjs).
 * The same state is said once: the key of the last one said is kept.
 */
let lastPlanNoticeKey = null;
function noticePlanState(runState) {
  if (!win || win.isDestroyed() || quitting || !Notification.isSupported() || !planRunner) return;
  const key = planNoticeKey(runState);
  if (!key || key === lastPlanNoticeKey) return;
  lastPlanNoticeKey = key;
  const folder = planRunner.folderOf();
  const notice = planNotice(runState, {
    project: folder ? basename(folder) : PRODUCT_NAME,
    inFront: (win.isFocused() || focusedBench() !== null) && win.isVisible(),
    on: readPreferences(DATA).notify,
    /* the app's saved language (`state`, the window's, not the run state's): what Studio shows is what it says */
    language: appLanguage(state.language, app.getPreferredSystemLanguages()),
  });
  if (!notice) return;
  showDesktopNotice(notice, () => focusWindow());
  if (!mac) win.flashFrame(true);
  else app.dock?.bounce('informational');
}

/** A Mac export finished while the person was away from OpenFilm. */
function noticeExport(project) {
  if (!mac || !win || win.isDestroyed() || quitting || !Notification.isSupported()) return;
  const focused = BaseWindow.getFocusedWindow();
  if (focused && focused.isVisible() && !focused.isMinimized()) return;
  if (!readPreferences(DATA).notifyExports) return;
  const language = appLanguage(state.language, app.getPreferredSystemLanguages());
  const body = /** @type {Record<string, string>} */ (EXPORT_COMPLETED)[language] ?? EXPORT_COMPLETED.en;
  showDesktopNotice({ title: PRODUCT_NAME, body }, () => { focusWindow(); newTab(project); });
}

/** The computer kept awake while an agent works or an export is queued or running. */
const awake = keepAwake(powerSaveBlocker, (on) => log(`${new Date().toISOString()} ${on ? 'keeping the computer awake for active work' : 'no active work: the computer may sleep'}\n`));

/** Tell Studio which folders the chat's agents are working in now. */
function tellWorking(/** @type {string[]} */ folders) {
  awake.set(folders.length > 0);
  if (studio?.child.pid != null) studio.child.postMessage({ type: 'working', folders });
  void tellTabsWorking({ working: folders });
}

/** Studio's questions for the person's agent that are being answered, by id: each stops with its controller. */
const asked = new Map();

/**
 * Studio asks an agent a question of its own. Canvas writing names its model; other requests use the chat's last
 * agent or the first ready local agent before OpenFilm. `light`: quick work (translating), at the lightest thinking unless
 * an effort was chosen. None ready:
 * `code: 'no-agent'`, so Studio says to connect one.
 * @type {import('./studio.mjs').AskHandler}
 */
function answerStudio(message, reply) {
  if (message.type === 'ask-cancel') { asked.get(message.id)?.abort(); return; }
  const ready = (roster?.list() ?? []).filter((a) => a.shown && a.status === 'ready' && !a.problem).map((a) => a.id);
  const last = localAgents?.lastAgent();
  const agent = message.model?.agent ?? (last && ready.includes(last) ? last : ready.find(id => id !== 'openfilm') ?? ready[0]);
  if (!agent || !ready.includes(agent) || !localAgents) { reply({ type: 'answer', id: message.id, error: 'No agent is connected.', code: 'no-agent' }); return; }
  const stop = new AbortController();
  asked.set(message.id, stop);
  /* asked for as it comes (a note being written): each piece of the answer sent on its own */
  const onText = message.stream ? (delta) => reply({ type: 'answer-part', id: message.id, delta }) : undefined;
  localAgents.ask(agent, String(message.text ?? ''), stop.signal, message.model?.options, message.images, onText, { light: message.light === true })
    .then((text) => reply({ type: 'answer', id: message.id, text }))
    .catch((error) => { if (!stop.signal.aborted) reply({ type: 'answer', id: message.id, error: error?.message ?? String(error), ...(error?.code ? { code: String(error.code) } : {}) }); })
    .finally(() => asked.delete(message.id));
}

/** Studio's own key and the vault of the person's service keys, opened from the keychain once (studio-secrets.mjs) */
let secrets;

async function runStudio(env, ffmpegSetup, ownFfmpeg) {
  if (quitting) return;
  if (secrets === undefined) secrets = studioSecrets({ dataDir: DATA, available: safeStorage.isEncryptionAvailable(), seal, unseal, log });
  let startedAt;
  const next = await startWindowStudio({
    secrets, ffmpegSetup,
    onAsk: answerStudio,
    onConnectorDisabled: id => {
      disableConnector?.(id);
      if (id === 'browser') {
        browserDisabled = true;
        for (const tab of tabs?.list() ?? []) closeBrowserTabs(tab.projectId);
      }
    },
    onAccountRemoved: id => openfilmAgent?.dropCredential(id),
    onAccountChanged: () => {
      accountPages?.reset();
      // Allow a newly committed browser sign-in to leave its pending state.
      setTimeout(warmAccount, 150).unref();
    },
    /* a project renamed: the chat's agents between turns in its folder stop (their next turn resumes them) */
    onRelease: (folder) => {
      void localAgents?.release(folder);
      /* the plan's run stops with it: its sessions are cancelled, its claims released (plan-runner.mjs stop) */
      if (planRunner && planRunner.folderOf() === folder) void planRunner.stop().catch(() => {});
    },
    home: env.OPENFILM_HOME,
    port: IDENTITY.studioPort,
    sparePort: state.sparePort ?? IDENTITY.studioPort + SPARE_PORT_STEP,
    /* Studio serves the window's page as its editor (shell/: its editor with the chat beside it) */
    /* its diagnostic file takes the app's own logs too (Studio's diagnostics.mjs) */
    env: { ...env, OPENFILM_EDITOR_DIR: here('../shell/dist/'), OPENFILM_APP_LOGS: LOGS,
      ...(process.platform === 'linux' && !['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6'].includes(safeStorage.getSelectedStorageBackend())
        ? { OPENFILM_DISABLE_ACCOUNT_VIEW: '1' } : {}) },
    log,
    onOpen: (url) => {
      /* Studio would open a browser for an address of its own: the window already shows Studio */
      if (studio && url.startsWith(studio.origin)) focusWindow();
      else if (/^https?:/i.test(url)) void shell.openExternal(url);
    },
    onBrowser: (message) => {
      if (message.type === 'ffmpeg') {
        if (message.found) tellFfmpeg(true);
        else if (!ffmpegSetup) {
          const what = `${ownFfmpeg ? "The app's own" : "The computer's"} ffmpeg does not run (${message.why})`;
          log(`${new Date().toISOString()} ${what}\n`);
          if (ownFfmpeg && ffmpegFound?.state !== 'blocked') studioProblem('ffmpeg', what);
          tellFfmpeg(ownFfmpeg ? { state: 'blocked' } : false);
        }
      }
      else broadcast('desktop:studio-browser', message);
    },
    onExportActivity: exportActivity,
    onExportCompleted: noticeExport,
    onExit: (code) => {
      exportActivity(false);
      if (quitting) return;
      const what = `Studio process exited (${code})`;
      log(`${new Date().toISOString()} ${what}\n`);
      studioProblem('utility process', what, String(code));
      studioRestartsOnExit.afterExit(startedAt ? Date.now() - startedAt : 0);
    },
  });
  if (quitting) { await next.quit(); return; }
  startedAt = Date.now();
  studio = next;
  const port = Number(new URL(studio.origin).port);
  if (port !== IDENTITY.studioPort && port !== state.sparePort) {
    state = { ...state, sparePort: port };
    try { writeWindowState(DATA, state); } catch { /* looked for again next time */ }
  }
  warmAccount();
  launched('Studio started');
  /* a Studio started again hears where the agents are working */
  tellWorking(localAgents?.working() ?? []);
  /* the first time, the tabs (and the editors left in windows of their own); a Studio started again: each page stays where it was */
  if (!tabs) { await openTabs(); restoreBenches(); return; }
  for (const b of benchPages.values()) {
    const page = b.view.webContents;
    if (page.isDestroyed()) continue;
    const at = page.getURL();
    recoveries.get(b.view).studioMoved(pageAddress(null, at.startsWith('http') ? new URL(at).pathname : `/projects/${encodeURIComponent(b.projectId)}`));
  }
  for (const [id, v] of views) {
    const page = v.webContents;
    if (page.isDestroyed()) continue;
    const at = page.getURL();
    /* A tab may close or navigate during recovery. Each remaining tab still gets the new Studio address. */
    recoveries.get(v).studioMoved(pageAddress(tabs.get(id), at.startsWith('http') ? new URL(at).pathname : null));
  }
}

/** The desktop owns Studio. Its quit-when-idle endpoint reports work without shutting it down. */
async function studioBusy() {
  if (!studio) return false;
  const res = await fetch(`${studio.origin}/api/quit`, {
    method: 'POST', headers: { 'x-studio-key': studio.key, 'content-type': 'application/json' },
    body: JSON.stringify({ whenIdle: true }), signal: AbortSignal.timeout(3000),
  });
  // The app-owned service returns 423 when idle and 409 while a job needs it.
  if (!res.ok && res.status !== 409 && res.status !== 423) throw new Error(`Studio busy check returned ${res.status}`);
  return res.status === 409;
}

async function start() {
  launched('app ready');
  /* updates (updates.mjs): Restart waits while an agent's turn runs or Studio exports, either would be lost */
  updates = startUpdates({
    dataDir: DATA,
    productName: PRODUCT_NAME,
    getWindow: () => win,
    onState: (next) => broadcast('desktop:update', next),
    prepareRestart: async () => {
      if (localAgents?.isBusy()) return { ok: false, error: 'agent-busy' };
      return await studioBusy().catch(() => false) ? { ok: false, error: 'exporting' } : { ok: true };
    },
    /* what before-quit would do, done first (`quitting`), so the quit Squirrel starts is not held up or cancelled */
    beforeInstall: async () => {
      markQuitting();
      agentCatalogs?.close();
      localAgents?.closeAll();
      closeEverySession();
      for (const v of [...views.values(), ...[...benchPages.values()].map((b) => b.view)]) v.webContents.on('will-prevent-unload', (event) => event.preventDefault());
      await studio?.quit();
      updates?.close();
    },
  });
  /* an update quitting did not install is installed now, before anything else opens (update-launch.mjs) */
  const launch = await updates.installAtLaunch({ language: state.language });
  if (launch.installing) { launched('installing an update first'); return; }
  launched('update to install looked for');
  /* Windows' registered apps, read from now on: the first look at the agents and a conversation reopened at once wait for them */
  if (windows) void firstWindowsApps();

  const shellEnv = await loginShellEnvironment();
  launched('shell environment read');
  const appNode = nodeRuntime();
  const env = childEnvironment({
    shell: shellEnv,
    extra: {
      OPENFILM_HOME: STUDIO_HOME,
      /* an update replaces the Mac app whole, so nothing of the person's may be kept inside it (locations.mjs). On
         Windows the installer removes the program's own files only (build/installer.nsh): any folder will do */
      ...(app.isPackaged && mac ? { OPENFILM_INSTALL_DIR: dirname(dirname(process.resourcesPath)) } : {}),
      /* the program of an export's unseen windows, where this is run from source (scripts/start.mjs) */
      ...(process.env.OPENFILM_PAGES ? { OPENFILM_PAGES: process.env.OPENFILM_PAGES } : {}),
      /* exports drawn on any graphics chip, for a computer to try until they have been timed (openfilm/kernel/compose) */
      ...(process.env.OPENFILM_COMPOSE ? { OPENFILM_COMPOSE: process.env.OPENFILM_COMPOSE } : {}),
      /* 0: exports and playback copies made without the program for NVIDIA chips (openfilm/kernel/seekable) */
      ...(process.env.OPENFILM_CUDA_COMPOSITE ? { OPENFILM_CUDA_COMPOSITE: process.env.OPENFILM_CUDA_COMPOSITE } : {}),
      ...(FLAVOR !== 'release' ? { OPENFILM_ACCOUNT_DEVICE: PRODUCT_NAME } : {}),
      ...((IDENTITY.library ?? process.env.OPENFILM_LIBRARY) ? { OPENFILM_LIBRARY: IDENTITY.library ?? process.env.OPENFILM_LIBRARY } : {}),
      /* a flavour with a home of its own still shares the person's library (src/locations.mjs) */
      ...(IDENTITY.sharedHome ? { OPENFILM_SHARED_HOME: IDENTITY.sharedHome } : {}),
      /* the app names Studio's home, which would put exports inside it (Studio's rule for a home kept apart): the
         Desktop, where `openfilm` puts them, unless this is a flavour with a home of its own */
      ...(IDENTITY.studioHome || process.env.OPENFILM_EXPORTS ? {} : { OPENFILM_EXPORTS: app.getPath('desktop') }),
      /* another examples index (a file, to try one), passed through when run from source */
      ...(process.env.OPENFILM_EXAMPLES_INDEX ? { OPENFILM_EXAMPLES_INDEX: process.env.OPENFILM_EXAMPLES_INDEX } : {}),
      /* another Community library catalog (a local build or the preview channel, to try one), passed through when run from source */
      ...(process.env.OPENFILM_COMMUNITY_LIBRARY_URL ? { OPENFILM_COMMUNITY_LIBRARY_URL: process.env.OPENFILM_COMMUNITY_LIBRARY_URL } : {}),
      /* another OpenFilm service (a local one, to develop it), passed through when run from source */
      ...(process.env.OPENFILM_API_URL ? { OPENFILM_API_URL: process.env.OPENFILM_API_URL } : {}),
      /* the Node the installed app brings, for the Node programs Studio starts: the app itself never runs as Node
         (node-runtime.mjs). From source none is named, and Electron runs as Node */
      ...(appNode.env.ELECTRON_RUN_AS_NODE ? {} : { OPENFILM_NODE: appNode.command }),
    },
  });


  /* what the installer brings (scripts/release.mjs): ffmpeg and ffprobe, first on the PATH of Studio and of the
     agents' `openfilm` command, and the headless browser Studio and `openfilm` draw pages in. A build without them
     (from source): no ffmpeg on this computer, the app's own goes first on the PATH and is downloaded once the window
     is up (they find it the moment it lands); the browser, Studio downloads the first time (studio-process.mjs) */
  const runtime = app.isPackaged ? join(process.resourcesPath, 'runtime') : null;
  const ownFfmpeg = runtime && ffmpegIn(join(runtime, 'ffmpeg')) ? join(runtime, 'ffmpeg') : null;
  const needFfmpeg = !ownFfmpeg && ffmpegDownloadable() && !(await probeFfmpeg(env.PATH));
  if (quitting) return;
  const ffmpegHere = ownFfmpeg ?? (needFfmpeg ? ffmpegDir(DATA) : null);
  if (ffmpegHere) env.PATH = [ffmpegHere, env.PATH].join(PATH_SEP);
  const browsers = runtime && existsSync(join(runtime, 'ms-playwright')) ? { PLAYWRIGHT_BROWSERS_PATH: join(runtime, 'ms-playwright') } : {};
  Object.assign(env, browsers);
  /* the command an agent outside the app runs, kept in Studio's home; Studio tells the person of it (OPENFILM_COMMAND).
     A home it cannot be written in leaves the app as it is, and Settings names npm's */
  try {
    env.OPENFILM_COMMAND = installOutsideCommand(STUDIO_HOME, { ffmpeg: ffmpegHere, env: {
      ...browsers,
      /* another home than a terminal's own (a flavour's): which, and the port its Studio is on */
      ...(STUDIO_HOME === join(app.getPath('home'), '.openfilm') ? {} : { OPENFILM_HOME: STUDIO_HOME, OPENFILM_STUDIO_PORT: String(IDENTITY.studioPort) }),
      ...Object.fromEntries(['OPENFILM_INSTALL_DIR', 'OPENFILM_PAGES', 'OPENFILM_LIBRARY', 'OPENFILM_SHARED_HOME', 'OPENFILM_API_URL'].filter((name) => env[name]).map((name) => [name, env[name]])),
    } });
  } catch (e) { appLog.write(`the openfilm command for agents outside could not be written: ${e.message}\n`); }

  /* the computer's proxy, for this process's own requests, Studio's and the agents': looked at again as the window comes
     to the front (a proxy app is switched on and one comes back) and once a minute while it is not */
  followProxy(proxyIn(env));
  let lookingAtProxy = false;
  const checkProxy = async () => {
    if (lookingAtProxy || quitting) return;
    lookingAtProxy = true;
    const next = await currentProxy().catch(() => null);
    lookingAtProxy = false;
    if (!next || quitting || sameProxy(next, env)) return;
    putProxy(env, next);
    followProxy(next);
    /* the next agent started is given it too */
    void loginShellVariables({ maxAgeMs: 0 });
    if (studio?.child.pid != null) studio.child.postMessage({ type: 'proxy', value: next });
    log(`${new Date().toISOString()} the computer's proxy changed: ${Object.keys(next).length ? 'on' : 'off'}\n`);
  };
  setInterval(checkProxy, 60_000).unref();
  app.on('browser-window-focus', checkProxy);
  powerMonitor.on('resume', checkProxy);
  const display = screen.getPrimaryDisplay().workArea;
  const width = Math.min(1480, display.width);
  const height = Math.min(920, display.height);
  const fallback = { x: display.x + Math.round((display.width - width) / 2), y: display.y + Math.round((display.height - height) / 2), width, height };
  const bounds = placeOnDisplays(state.bounds, screen.getAllDisplays(), fallback);

  /* Match the system even before the first page reports its saved choice. */
  syncWindowTheme();
  nativeTheme.on('updated', syncWindowTheme);
  win = new BaseWindow({
    ...bounds,
    minWidth: WINDOW_MIN.width,
    minHeight: WINDOW_MIN.height,
    show: false,
    title: PRODUCT_NAME,
    backgroundColor: BACKGROUND[theme],
    /* the 14 px buttons 10 px below the window's 1 px outline and 10 px above the bar's line (Studio's
       DESKTOP_TITLEBAR_HEIGHT, 36), 11 px in from the outline at the left; moved as the page is zoomed (desktop:zoom) */
    ...(mac ? { titleBarStyle: 'hiddenInset', trafficLightPosition: macButtonsAt(titlebarZoom) } : {}),
    /* Windows and Linux: no title bar either; its own buttons drawn over Studio's top bar, at its right, in its colors */
    ...(buttonsOverlay ? { titleBarStyle: 'hidden', titleBarOverlay: overlayColours(theme), autoHideMenuBar: true, icon: here('../build/icon.png') } : {}),
    ...(!mac && !buttonsOverlay ? { autoHideMenuBar: true, icon: here('../build/icon.png') } : {}),
  });
  if (state.maximized) win.maximize();
  launch.dismiss();

  const syncLayout = () => {
    layout();
    if (!mac && !windows) {
      setTimeout(layout, 50);
      setTimeout(layout, 200);
    }
  };
  win.on('resize', layout);
  win.contentView.on('bounds-changed', layout);
  win.on('maximize', syncLayout);
  win.on('unmaximize', syncLayout);
  /* the taskbar button a turn's notification set flashing (noticeTurn) stops once the window is in front */
  if (!mac) win.on('focus', () => win?.flashFrame(false));
  /* what the pages drew into may be gone: each window's page checked for a picture once it is in front
     (page-presentation createPictureChecks), back from the Dock, the computer awake or unlocked, a screen added or
     taken away (a Mac with two graphics chips may change chip) */
  win.on('focus', () => { if (win) pictureChecks.focused(win); warmAccount(); });
  win.on('restore', () => { if (win) pictureChecks.suspect([win], 'window restored'); });
  powerMonitor.on('resume', () => checkEveryPicture('computer awake'));
  powerMonitor.on('unlock-screen', () => checkEveryPicture('screen unlocked'));
  screen.on('display-added', () => checkEveryPicture('screen added'));
  screen.on('display-removed', () => checkEveryPicture('screen taken away'));
  win.on('resized', () => { layout(); saveState(); });
  win.on('moved', saveState);
  /* the main window's pages only: an editor's own window says its own (openBench) */
  const tellFullScreen = (full) => { for (const v of views.values()) if (!v.webContents.isDestroyed()) v.webContents.send('desktop:full-screen', full); };
  win.on('enter-full-screen', () => { syncLayout(); tellFullScreen(true); });
  win.on('leave-full-screen', () => { fitFirstWindow(activeView()?.webContents); syncLayout(); tellFullScreen(false); });
  cancelWindowClose = keepWindowOnClose(win, {
    mac, isQuitting: () => quitting, save: saveState,
    /* Windows: × puts it in the notification area once its mark is there (tray.mjs), else minimizes it while at work */
    ...(windows ? {
      toTray: () => tray !== null && closesToTray(process.platform, readPreferences(DATA)), onTray: toldOfTray,
      /* until the person says for good, × asks: kept running there, or quit (the mark hides under the taskbar's ^) */
      chooseOnClose, quit: () => app.quit(),
      shouldMinimize: async () => Boolean(localAgents?.isBusy()) || await studioBusy(),
    } : {}),
  });
  /* the computer shutting down or signing out: nothing held back */
  if (windows) win.on('session-end', () => markQuitting());
  showTray();
  win.on('closed', () => { win = null; views.clear(); browserBounds.clear(); pagePresentation = null; app.quit(); });

  const browserFeed = browserUpdates((projectId) => browser.state(projectId, true));
  /* something of the web shown over a tab's page: the Library with it in sight, or a film begun like it. The window comes to the front */
  const overStudio = (id, channel, what) => {
    if (win && !win.isDestroyed() && !win.isFocused()) focusWindow();
    const page = views.get(id ?? '')?.webContents;
    if (page && !page.isDestroyed()) page.send(channel, what);
  };
  /* a site of the Library is over the page in front, whichever that is; a project's page of the web, over its own */
  const webPageOf = (projectId) => {
    if (projectId === SITES) return pagePresentation?.currentId();
    newTab(projectId);
    return tabs?.byProject(projectId)?.id;
  };
  browser = createBrowser({
    window: () => win,
    dataDir: DATA,
    productName: PRODUCT_NAME,
    /* Studio and the agents' doors are the app's own: no page of the web reaches them */
    ownOrigins: () => [...(studio ? [studio.origin] : []), ...agentDoors],
    language: () => appLanguage(state.language, app.getPreferredSystemLanguages()),
    tell: (projectId) => (projectId === SITES ? librarySites?.tell() : browserFeed.tell(projectId, pagesOfProject(projectId))),
    focusAddress: (projectId, where) => {
      if (projectId === SITES) { librarySites?.focusAddress(); return; }
      const bench = where && where !== win ? [...benchPages.values()].find((b) => b.window === where && b.projectId === projectId) : null;
      const page = bench ? bench.view.webContents : views.get(tabs?.byProject(projectId)?.id ?? '')?.webContents;
      if (!page || page.isDestroyed()) return;
      page.focus();
      page.send('desktop:browser:focus-address');
    },
    /* what is kept of a page goes into the Library over Studio's service; every page of the app then reads it again */
    library: {
      ask: (path, { method, body, bytes } = {}) => studioApi(path, method ?? (body ? 'POST' : 'GET'), bytes ?? body),
      changed: () => broadcast('desktop:library:changed'),
      /* the Library is a page of the main window: asked for from an editor's own, that one comes to the front */
      open: (projectId, paths) => overStudio(webPageOf(projectId), 'desktop:library:show', paths),
      follow: (projectId, address) => overStudio(webPageOf(projectId), 'desktop:library:follow', address),
    },
    log,
  });

  librarySites = registerLibrarySites({ ipcMain, fromPage, browser: () => browser, tabOf, placeAgain: () => placeBrowser(), openOutside: (address) => { void openWeb(address); }, marks: { read: () => { try { return readFileSync(join(DATA, 'site-marks.json'), 'utf8'); } catch { return '{}'; } }, write: (text) => writeFileSync(join(DATA, 'site-marks.json'), text) } });

  if (filmTextures) {
    const closePreview = registerHevcBridge({
      ipcMain, sharedTexture, createNativePreview,
      authorize: event => studioFilmFolder(studio, pageOf(event.sender), event.sender),
    });
    app.once('will-quit', closePreview);
  }
  let lastAccountHint = -Infinity;
  ipcMain.on('desktop:account-menu', event => {
    if (!fromPage(event) || activeView()?.webContents !== event.sender || !mainPageInFront(tabOf(event.sender))) return;
    if (performance.now() - lastAccountHint < 5000) return;
    lastAccountHint = performance.now();
    warmAccount();
  });
  ipcMain.on('desktop:theme', (event, next) => { if (fromPage(event)) setTheme(next); });
  ipcMain.handle('desktop:first-window', (event, on, animate) => {
    if (!fromPage(event) || benchOf(event.sender) || typeof on !== 'boolean') return;
    showingFirst.set(event.sender, on);
    if (activeView()?.webContents !== event.sender) return;
    fitFirstWindow(event.sender, animate === true);
    const before = firstWindow.before();
    if (on && before && !before.maximized) return firstWindow.pageBounds() ? 'centered' : { x: before.bounds.x, y: before.bounds.y };
  });
  /* the page was zoomed (View → Zoom In / Out): the window's buttons stay in its top bar, which grows or shrinks
     with it, as a code editor's do (titlebar.mjs); Zoom Out stops where the bar still holds them. Its zoom is read
     here, not taken from the page */
  ipcMain.on('desktop:zoom', (event) => {
    if (!fromPage(event) || !win || win.isDestroyed()) return;
    const page = event.sender;
    if (page.getZoomLevel() < MIN_ZOOM_LEVEL - 1e-6) { page.setZoomLevel(MIN_ZOOM_LEVEL); return; }
    const zoom = page.getZoomFactor();
    /* an editor's own window: its own buttons */
    const bench = benchOf(page);
    if (bench) {
      if (!(zoom > 0) || bench.window.isDestroyed()) return;
      if (mac) bench.window.setWindowButtonPosition?.(macButtonsAt(zoom));
      if (buttonsOverlay) bench.window.setTitleBarOverlay?.({ ...overlayColours(theme), height: windowsButtonsHeight(zoom) });
      placeBenchBrowser(bench);
      return;
    }
    if (!(zoom > 0) || zoom === titlebarZoom) return;
    titlebarZoom = zoom;
    if (mac) win.setWindowButtonPosition?.(macButtonsAt(zoom));
    if (buttonsOverlay) win.setTitleBarOverlay?.(overlayColours(theme));
    placeBrowser();
  });
  /* the welcome was gone through, this version of it: never asked again, whatever address the page has next time */
  ipcMain.on('desktop:guide', (event, version) => {
    if (!fromPage(event) || !Number.isInteger(version) || version <= state.guide || version > 1000) return;
    state = { ...state, guide: version };
    try { writeWindowState(DATA, state); } catch { /* kept until next time */ }
  });
  /* the page's language, kept for what the app shows before a page is up (the update installed at launch), and
     the menu bar's (showMenu) */
  let menuLanguage = null;
  ipcMain.on('desktop:language', (event, next) => {
    if (!fromPage(event) || typeof next !== 'string' || next === state.language) return;
    state = { ...state, language: next.slice(0, 20) };
    try { writeWindowState(DATA, state); } catch { /* kept until next time */ }
    showMenu();
    showTray();
  });
  /* the page is up and takes the link that opened the app, if one did (deep-links.mjs) */
  ipcMain.handle('desktop:festival-status', event => fromPage(event) ? festivalStatus().catch(() => null) : null);
  ipcMain.handle('desktop:take-link', (event) => (fromPage(event) ? links.take() : null));
  ipcMain.on('desktop:preview-resumed', (event) => {
    if (fromPage(event)) pausedPreviews.delete(previewOwner(event.sender));
  });
  ipcMain.handle('desktop:hello', (event) => {
    if (!fromPage(event)) throw new Error('not the window\'s page');
    return { previewPaused: pausedPreviews.has(previewOwner(event.sender)), flavor: FLAVOR, version: app.getVersion(), guide: state.guide, ffmpeg: ffmpegFound, chatOpen: state.chatOpen, chatWidth: state.chatWidth, chatMin: CHAT_MIN, studioMin: STUDIO_MIN, fullScreen: Boolean((benchOf(event.sender)?.window ?? win)?.isFullScreen()) };
  });
  /* the chat's column as the person left it (the page sizes it; the window keeps it for next time) */
  ipcMain.on('desktop:layout', (event, next) => {
    if (!fromPage(event) || !next || typeof next !== 'object') return;
    const width = Number(next.chatWidth);
    state = { ...state, chatOpen: next.chatOpen === true, ...(Number.isFinite(width) ? { chatWidth: Math.max(CHAT_MIN, Math.round(width)) } : {}) };
    saveState();
  });
  /* the chat's record of each project (in the project's .openfilm/chat and .openfilm/logs) and the app's own preferences */
  const { projectFiles } = registerChatIpc(ipcMain, {
    trusted: fromPage,
    projects: async () => { const { projects } = await studioApi(ALL_PROJECTS); return projects.filter((p) => !projectGone(projects, p.id)).map((p) => p.path); },
    dataDir: DATA,
    reveal: (path) => shell.showItemInFolder(path),
    trash: (path) => shell.trashItem(path),
    tell: (channel, value) => broadcast(channel, value),
    log,
    /* the project's turns, kept by Studio in its history (history-turns.mjs) */
    turns: {
      keep: async (dir, turnId, body) => studioApi(`${await projectApi(dir)}/history/turns/${encodeURIComponent(turnId)}`, 'POST', body),
      undo: async (dir, turnId) => studioApi(`${await projectApi(dir)}/history/turns/${encodeURIComponent(turnId)}/undo`, 'POST'),
      list: async (dir) => (await studioApi(`${await projectApi(dir)}/history/turns`)).turns,
      /* who writes what while it runs (turn-journal.mjs): from its start, to its end with nothing kept */
      start: async (dir, turnId, session) => studioApi(`${await projectApi(dir)}/history/turns/${encodeURIComponent(turnId)}/start`, 'POST', session ? { session } : {}),
      end: async (dir, turnId) => studioApi(`${await projectApi(dir)}/history/turns/${encodeURIComponent(turnId)}/end`, 'POST', {}),
    },
  });
  /* the tabs, drawn by each page in Studio's top bar: asked for, and told of every change (tellTabs) */
  const tabHandle = (channel, fn) => ipcMain.handle(channel, (event, opts) => {
    if (!fromPage(event)) throw new Error('not the window\'s page');
    return fn(tabOf(event.sender), opts ?? {});
  });
  // Unsent messages stay on this computer, outside the project's history and agent logs.
  const chatDrafts = createChatDrafts(join(DATA, 'chat-drafts'), {
    seal, unseal,
    onError: (code, projectId) => {
      timedLog(`chat drafts: ${code}\n`);
      if (projectId) for (const page of pagesOfProject(projectId)) page.send('desktop:chat:draft-error', projectId);
    },
  });
  app.on('will-quit', () => chatDrafts.flush());
  const ownsDrafts = (self, id) => Boolean(self && id && tabs?.get(self)?.projectId === id);
  tabHandle('desktop:chat:drafts', (self, { projectId }) => {
    if (!ownsDrafts(self, projectId)) throw new Error('Project unavailable.');
    return chatDrafts.read(projectId);
  });
  tabHandle('desktop:chat:draft', (self, { projectId, sessionId, data, current }) => {
    if (!ownsDrafts(self, projectId)) return false;
    if (current && !chatDrafts.select(projectId, sessionId)) return false;
    return data === undefined || chatDrafts.write(projectId, sessionId, data);
  });
  const navigationProject = async projectId => {
    const { projects } = await studioApi(ALL_PROJECTS);
    const project = projects.find(p => p.id === projectId);
    if (!project || projectGone(projects, projectId)) throw new Error('Project is unavailable.');
    return project;
  };
  /* each open project's conversations as its page's chat has them (an agent working in one, one waiting on the person,
     one unread), fresher than the record on disk: the other tabs' sidebars read it, told each time it changes. A page
     gone takes its own with it */
  const publishedChats = new Map();
  const watchedPages = new Set();
  const toldChats = (projectId, except) => {
    for (const view of views.values()) if (!view.webContents.isDestroyed() && view.webContents !== except) view.webContents.send('desktop:conversations:changed', { projectId });
  };
  // Same-project switches stay inside the chat. Ask before rendering, while it can still signal us.
  ipcMain.on('desktop:conversations:switching', (event) => {
    if (fromPage(event) && activeView()?.webContents === event.sender) pictureChecks.suspect([win], 'conversation changed');
  });
  ipcMain.on('desktop:conversations:publish', (event, { projectId, list } = {}) => {
    if (!fromPage(event) || typeof projectId !== 'string' || !projectId) return;
    const page = event.sender;
    if (list && typeof list === 'object' && Array.isArray(list.sessions)) publishedChats.set(projectId, { page: page.id, list });
    else if (publishedChats.get(projectId)?.page === page.id) publishedChats.delete(projectId);
    else return;
    if (!watchedPages.has(page.id)) {
      const id = page.id;
      watchedPages.add(id);
      page.once('destroyed', () => {
        watchedPages.delete(id);
        for (const [project, kept] of publishedChats) if (kept.page === id) { publishedChats.delete(project); toldChats(project); }
      });
    }
    toldChats(projectId, page);
  });
  const listConversations = project => {
    const published = publishedChats.get(project.id);
    if (published) return published.list;
    /* a list that cannot be read now (chat-store.mjs readList) shows none here; it is not written, and read next time */
    let kept = { sessions: [], last: null };
    try { kept = readSessions(project.path); } catch (e) { log(`desktop:conversations:list: ${e.message}\n`); }
    const writing = chatDrafts.current(project.id);
    return { ...navigationSessions(kept.sessions, writing ?? kept.last), ...(writing ? { writing: true } : {}) };
  };
  tabHandle('desktop:conversations:list', async (_self, { projectId }) => listConversations(await navigationProject(projectId)));
  tabHandle('desktop:conversations:list-many', async (_self, { projectIds }) => {
    if (!Array.isArray(projectIds) || !projectIds.length) return {};
    const requested = new Set(projectIds);
    const open = tabs;
    const { projects } = await studioApi(ALL_PROJECTS);
    // A missing chat result alone says nothing about the folder. Check the full registration list twice
    // before retiring an idle background tab, without holding up the other projects' conversations.
    if (open && open === tabs) void open.forgetGoneSidebarTabs(requested, projects, async () => {
      await new Promise(done => setTimeout(done, GONE_TOGETHER_MS));
      return (await studioApi(ALL_PROJECTS)).projects;
    }, tab => {
      // Live pages have their own gone check. Leave detached windows and web sessions alone, too.
      if (open !== tabs || views.has(tab.id) || benches.list().some(w => w.projectId === tab.projectId)) return true;
      const web = browser?.state(tab.projectId);
      return Boolean(web?.tabs.length || web?.downloads.length);
    }).then(changed => { if (changed && open === tabs) tellTabs(); }, () => {});
    return Object.fromEntries(projects.filter(project => requested.has(project.id) && !project.missing)
      .map(project => [project.id, listConversations(project)]));
  });
  /* a conversation changed from a sidebar: by the chat that holds it when its project is open in a tab, else on disk.
     Deleted, it is that alone: its files to the system's trash (chat-store.mjs deleteConversation), it off the list.
     Forked (`fork`: the new one's title), it is that alone too: a new conversation with what was said in it so far */
  tabHandle('desktop:conversations:edit', async (_self, { projectId, sessionId, edit }) => {
    if (typeof sessionId !== 'string' || !sessionId || !edit || typeof edit !== 'object') return false;
    const change = edit.deleted === true ? { deleted: true }
      : typeof edit.fork === 'string' && edit.fork.trim() ? { fork: edit.fork.trim().slice(0, 200) } : {
        ...(typeof edit.title === 'string' && edit.title.trim() ? { title: edit.title.trim().slice(0, 200) } : {}),
        ...(typeof edit.pinned === 'boolean' ? { pinned: edit.pinned } : {}),
        ...(typeof edit.archived === 'boolean' ? { archived: edit.archived } : {}),
        ...(typeof edit.unread === 'boolean' ? { unread: edit.unread } : {}),
      };
    if (!Object.keys(change).length) return false;
    const project = await navigationProject(projectId);
    const open = tabs?.list().find(tab => tab.projectId === project.id);
    const view = open && views.get(open.id);
    if (view && !view.webContents.isDestroyed()) {
      view.webContents.send('desktop:conversations:edit', { projectId: project.id, sessionId, edit: change });
      return true;
    }
    const kept = readSessions(project.path);
    if (!kept.sessions.some(session => session.id === sessionId)) return false;
    if (change.deleted) {
      /* a turn still running in the folder (its tab just closed) may be this conversation's, its log still written */
      const norm = (/** @type {string} */ p) => (process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p));
      if ((localAgents?.working() ?? []).some(folder => norm(folder) === norm(project.path))) return false;
      const done = await deleteConversation(project.path, sessionId, path => shell.trashItem(path));
      chatDrafts.write(project.id, sessionId, null);
      if (!done.ok) log(`desktop:conversations:edit: not taken by the trash: ${done.failed.join(', ')}\n`);
      toldChats(project.id);
      return true;
    }
    if (change.fork) {
      const chat = loadChat(project.path);
      const session = chat.sessions.find(one => one.id === sessionId);
      const now = new Date().toISOString();
      const forked = forkConversation(session, chat.turns, { id: `s${Date.now().toString(36)}${randomBytes(3).toString('hex')}`, title: change.fork, now });
      for (const entry of forked.turns) saveTurn(project.path, entry);
      saveSessions(project.path, { last: chat.last, sessions: [forked.session, ...chat.sessions] });
      toldChats(project.id);
      return true;
    }
    saveSessions(project.path, { last: kept.last, sessions: kept.sessions.map(session => session.id === sessionId ? { ...session, ...change } : session) });
    toldChats(project.id);
    return true;
  });
  /* `message`: a new conversation's first message (one begun where its project was not yet: the chat at home, Chat's
     home), told to the project's page with the conversation, whose chat sends it as it opens */
  tabHandle('desktop:conversations:open', async (_self, { projectId, sessionId, message }) => {
    if (!tabs || (sessionId !== null && typeof sessionId !== 'string')) return false;
    const said = sessionId === null ? firstMessageOf(message) : null;
    const first = said ? { message: said } : {};
    const project = await navigationProject(projectId);
    const target = tabs.open({ projectId: project.id, title: project.name });
    /* the conversation asked for is the one the page shows as it comes to the front, never the one it showed before for
       a moment: told first to a page that is up (it changes while it is made ready under the page in front), and, for
       one that is not, kept as the one shown last, which its chat opens on */
    const page = views.get(target.id)?.webContents;
    const up = Boolean(page && !page.isDestroyed() && !page.isLoading() && page.getURL().includes(`/projects/${project.id}`));
    if (up) page.send('desktop:conversations:select', { projectId, sessionId, ...first });
    else if (sessionId) {
      chatDrafts.select(project.id, sessionId);
      try {
        const kept = readSessions(project.path);
        if (kept.sessions.some(session => session.id === sessionId) && kept.last !== sessionId) saveSessions(project.path, { ...kept, last: sessionId });
      } catch { /* told once it is shown, below */ }
    }
    let told = false;
    const tell = () => {
      const contents = views.get(target.id)?.webContents;
      if (told || !contents || contents.isDestroyed()) return;
      told = true;
      contents.send('desktop:conversations:select', { projectId, sessionId, ...first });
    };
    const before = views.get(target.id);
    const shown = showTab(target.id);
    /* a page made for it now is told as soon as its document is there (its chat takes it once it has read its record,
       shell/bridge pendingConversation), so the conversation its chat opens is that one, a new one too; told only once
       in front, it drew the one before and then changed */
    const made = !up && !before ? views.get(target.id)?.webContents : null;
    if (made && !made.isDestroyed()) made.once('did-finish-load', () => { if (views.get(target.id)?.webContents === made) tell(); });
    if (!await shown || tabs.activeId() !== target.id) return false;
    if (!up) tell();
    return true;
  });
  tabHandle('desktop:tabs:list', (self) => ({ self, tabs: tabs?.list() ?? [], offSidebar: tabs?.offSidebar() ?? [] }));
  tabHandle('desktop:tabs:new', (_self, { projectId, withoutPreview }) => { newTab(projectId, withoutPreview === true); return { ok: true }; });
  tabHandle('desktop:tabs:show', (_self, { id }) => { showTab(String(id)); return { ok: true }; });
  tabHandle('desktop:tabs:close', (self, { id }) => { void closeTab(typeof id === 'string' ? id : self); return { ok: true }; });
  tabHandle('desktop:tabs:remove-from-sidebar', (_self, { projectId }) => {
    if (!tabs || typeof projectId !== 'string' || !projectId) return;
    const tab = tabs.byProject(projectId);
    /* A working tab is removed only once the person confirms closing it. */
    if (tab) return closeTab(tab.id);
    tabs.hideFromSidebar(projectId);
    tellTabs();
  });
  tabHandle('desktop:tabs:move', (_self, { id, index }) => { if (tabs?.move(String(id), Number(index))) tellTabs(); return { ok: true }; });
  /* what a page shows now: its project's title, an export's progress; or its project gone */
  tabHandle('desktop:tabs:report', (self, { title, exporting, exportStage, generating, gone }) => {
    if (!tabs) return { ok: false };
    /* its project gone (deleted, in this page or another; its folder gone): its tab closes, without asking. Asked of
       Studio first: a tab closed stops its agent, and a project with a file gone is not gone (tabs.mjs projectGone) */
    if (gone === true) {
      const tab = tabs.get(self);
      if (tab) {
        void studioApi(ALL_PROJECTS).then(({ projects }) => { if (projectGone(projects, tab.projectId)) projectsGone([tab.projectId]); }, () => {});
      }
      return { ok: true };
    }
    tabs.report(self, {
      ...(typeof title === 'string' ? { title: title.slice(0, 200) } : {}),
      ...(exporting !== undefined ? { exporting: Number.isFinite(exporting) ? exporting : null } : {}),
      ...(exportStage !== undefined ? { exportStage: typeof exportStage === 'string' ? exportStage.slice(0, 120) : null } : {}),
      ...(typeof generating === 'boolean' ? { generating } : {}),
    });
    tellTabs();
    return { ok: true };
  });
  /* projects this page deleted or took off the list: their tabs close together (projectsGone) */
  tabHandle('desktop:tabs:gone', (_self, { projectIds }) => {
    if (Array.isArray(projectIds)) projectsGone(projectIds.filter((id) => typeof id === 'string'));
    return { ok: true };
  });
  /* another tab's project renamed from this page's tabs: its title, also while that tab has no page to say it */
  tabHandle('desktop:tabs:retitle', (_self, { id, title }) => {
    if (typeof title === 'string' && tabs?.report(String(id), { title: title.slice(0, 200) })) tellTabs();
    return { ok: true };
  });
  /* Studio's "open this project", heard by each page: settled once here */
  tabHandle('desktop:tabs:open', (_self, { to }) => { openInTabs(to); return { ok: true }; });
  /* the editors in windows of their own (openBench): a page of the main window takes one of its project's workbenches
     out into one (any, by the name its plugin gives it: the app tells none apart), shows it, or tells it what the chat
     points at; an editor's page goes back, comes to the front, names its window, tells the chat what it points at */
  const PAGE_ID = /^[\w-]{1,200}$/;
  const benchHandle = (channel, fn) => ipcMain.handle(channel, (event, opts) => {
    if (!fromPage(event)) throw new Error('not the window\'s page');
    return fn(event.sender, opts ?? {});
  });
  benchHandle('desktop:windows:list', () => benches.list());
  /* A Studio menu would have to hide the embedded page to draw over it. Only use a native menu
     when that page is actually on screen in this window. Studio still owns the actions. */
  benchHandle('desktop:windows:tab-menu', (sender, { x, y, items }) => {
    const page = pageOf(sender);
    if (!page?.tab || page.tab !== pagePresentation?.currentId() || !page.window || page.window.isDestroyed()) return null;
    if (!page.projectId || !browser?.isShown(page.projectId, null, page.window)) return false;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Array.isArray(items) || !items.length || items.length > 12
      || items.some(item => item !== null && (typeof item?.id !== 'string' || typeof item.label !== 'string'))) return false;
    const zoom = sender.getZoomFactor();
    return new Promise(resolve => {
      const menu = Menu.buildFromTemplate(items.map(item => item === null ? { type: 'separator' } : {
        label: item.label.slice(0, 200).replaceAll('&', '&&'), enabled: !item.disabled, click: () => resolve(item.id),
      }));
      menu.popup({ window: page.window, x: Math.round(x * zoom), y: Math.round(y * zoom), callback: () => resolve(null) });
    });
  });
  benchHandle('desktop:windows:open', (sender, { projectId, page, workbench, at }) => {
    const own = tabs?.get(tabOf(sender) ?? '')?.projectId;
    if (!own || own !== projectId || typeof workbench !== 'string' || !WORKBENCH_NAME.test(workbench)) return { ok: false };
    const point = at && typeof at === 'object' && Number.isFinite(at.x) && Number.isFinite(at.y) ? { x: Number(at.x), y: Number(at.y) } : null;
    return { ok: openBench({ projectId, page: typeof page === 'string' && PAGE_ID.test(page) ? page : projectId, workbench, at: point }) };
  });
  benchHandle('desktop:windows:show', (_sender, { projectId, workbench }) => {
    const bench = benchPages.get(benchKey(String(projectId), String(workbench)));
    if (bench) showBench(bench);
    return { ok: Boolean(bench) };
  });
  benchHandle('desktop:windows:dock', (sender) => {
    const bench = benchOf(sender);
    if (bench) void dockBench(bench);
    return { ok: Boolean(bench) };
  });
  benchHandle('desktop:windows:raise', (sender) => {
    const bench = benchOf(sender);
    if (bench && !bench.window.isDestroyed()) { if (bench.window.isMinimized()) bench.window.restore(); bench.window.moveTop(); }
    return { ok: Boolean(bench) };
  });
  ipcMain.on('desktop:windows:title', (event, text) => {
    const bench = fromPage(event) ? benchOf(event.sender) : null;
    if (bench && !bench.window.isDestroyed() && typeof text === 'string') bench.window.setTitle(text.slice(0, 200) || PRODUCT_NAME);
  });
  /* `hello`: an editor's window just up, asking for the chat's turns and aim as they are now */
  const TO_CHAT = new Set(['refer', 'unrefer', 'selection', 'hover', 'ask', 'skill', 'part-ask', 'hello']);
  ipcMain.on('desktop:windows:to-chat', (event, message) => {
    const bench = fromPage(event) ? benchOf(event.sender) : null;
    if (bench && message && typeof message === 'object' && TO_CHAT.has(message.kind)) void toChatOf(bench, message.kind, message.value);
  });
  /* what the chat points at, for the editors of its project in windows of their own (each shows what is its own) */
  ipcMain.on('desktop:windows:to-studio', (event, message) => {
    if (!fromPage(event) || !message || typeof message !== 'object' || typeof message.kind !== 'string' || message.kind === 'command') return;
    const projectId = tabs?.get(tabOf(event.sender) ?? '')?.projectId;
    if (!projectId) return;
    for (const b of benchPages.values()) {
      if (b.projectId === projectId && !b.view.webContents.isDestroyed()) b.view.webContents.send('desktop:windows:studio', { kind: message.kind, value: message.value });
    }
  });
  /* a link of an editor in a window of its own that another workbench shows: shown in the main window, in front */
  ipcMain.on('desktop:windows:to-main', (event, message) => {
    const bench = fromPage(event) ? benchOf(event.sender) : null;
    const command = message && typeof message === 'object' ? message.command : null;
    if (!bench || !command || command.type !== 'open' || typeof command.link !== 'string') return;
    const tab = tabs?.byProject(bench.projectId);
    if (!tab) return;
    void Promise.resolve(showTab(tab.id)).then(() => {
      focusWindow();
      views.get(tab.id)?.webContents.send('desktop:windows:studio', { kind: 'command', value: { type: 'open', link: command.link.slice(0, 4000) } });
    });
  });
  /* the browser (browser.mjs), asked for by a project's page (its Browser workbench), in the main window or in one of
     its own: that project's tabs only */
  const browserHandle = (channel, fn) => ipcMain.handle(channel, (event, opts) => {
    if (!fromPage(event)) throw new Error('not the window\'s page');
    const page = pageOf(event.sender);
    if (!browser || !page?.projectId) throw new Error('no project here');
    return fn(page.projectId, opts ?? {}, page);
  });
  const tabId = (opts) => (typeof opts.id === 'string' ? opts.id : null);
  ipcMain.on('desktop:browser:watch', (event, mode) => {
    if (!fromPage(event)) return;
    const projectId = pageOf(event.sender)?.projectId;
    if (projectId && browser) browserFeed.watch(projectId, event.sender, mode);
  });
  /* a video of the web played through once for an agent, and how far it is (browser.mjs watch) */
  const watchedAs = (event, name) => `${event.sender.id} ${String(name).slice(0, 80)}`;
  ipcMain.handle('desktop:web:watch', (event, address, name) => (fromPage(event) && browser && typeof address === 'string' ? browser.watch(address.slice(0, 4000), (now) => { if (!event.sender.isDestroyed()) event.sender.send('desktop:web:watching', { ...now, name }); }, watchedAs(event, name)) : { failed: 'away' }));
  ipcMain.on('desktop:web:watch-away', (event, name) => { if (fromPage(event)) browser?.watchAway(watchedAs(event, name)); });
  /* a page of the web as it draws itself, and a picture of one, for the Library (browser.mjs look, picture) */
  ipcMain.handle('desktop:web:look', (event, address) => (fromPage(event) && browser && typeof address === 'string' ? browser.look(address.slice(0, 4000)) : null));
  ipcMain.on('desktop:web:look-away', (event) => { if (fromPage(event)) browser?.lookAway(); });
  ipcMain.handle('desktop:web:picture', (event, address, page) => (fromPage(event) && browser && typeof address === 'string' ? browser.picture(address.slice(0, 4000), String(page ?? '').slice(0, 4000)) : null));
  // Links in the same reply share only an in-flight lookup. Re-read the project on each user action.
  const checking = new Map();
  browserHandle('desktop:chat-file', async (projectId, { path, action }) => {
    if (action === 'check' && !checking.has(projectId)) {
      checking.set(projectId, navigationProject(projectId).finally(() => checking.delete(projectId)));
    }
    const project = await (action === 'check' ? checking.get(projectId) : navigationProject(projectId));
    return actOnChatFile(project, path, action, {
      browserOn,
      copy: file => clipboard.writeText(file),
      reveal: file => shell.showItemInFolder(file),
      open: (id, root, name) => {
        const page = views.get(tabs?.byProject(id)?.id)?.webContents;
        if (!page || page.isDestroyed() || !browser?.openFile(id, root, name)) return false;
        page.send('desktop:browser:show', { projectId: id });
        return true;
      },
    });
  });
  browserHandle('desktop:browser:state', (projectId) => browser.state(projectId));
  browserHandle('desktop:browser:open', (projectId, { text }) => browser.open(projectId, typeof text === 'string' ? text.slice(0, 4000) : null));
  browserHandle('desktop:browser:go', (projectId, opts) => browser.go(projectId, tabId(opts), String(opts.text ?? '').slice(0, 4000)));
  browserHandle('desktop:browser:open-with', (projectId, opts) => browser.openWith(projectId, tabId(opts), opts.destination));
  browserHandle('desktop:browser:menu', (projectId, opts) => browser.menu(projectId, tabId(opts)));
  browserHandle('desktop:browser:close', (projectId, opts) => { const id = tabId(opts); if (id) browser.close(projectId, id); return { ok: true }; });
  browserHandle('desktop:browser:close-tabs', closeBrowserTabs);
  browserHandle('desktop:browser:select', (projectId, opts) => { const id = tabId(opts); if (id) browser.select(projectId, id); return { ok: true }; });
  browserHandle('desktop:browser:back', (projectId, opts) => { browser.back(projectId, tabId(opts)); return { ok: true }; });
  browserHandle('desktop:browser:forward', (projectId, opts) => { browser.forward(projectId, tabId(opts)); return { ok: true }; });
  browserHandle('desktop:browser:reload', (projectId, opts) => { browser.reload(projectId, tabId(opts)); return { ok: true }; });
  browserHandle('desktop:browser:stop', (projectId, opts) => { browser.stop(projectId, tabId(opts)); return { ok: true }; });
  browserHandle('desktop:browser:focus', (projectId) => { browser.focus(projectId); return { ok: true }; });
  browserHandle('desktop:browser:keep', (projectId, opts) => { browser.keep(projectId, tabId(opts)); return { ok: true }; });
  /* bookmarks: the person's, every project's new tab shows them (browser.mjs) */
  browserHandle('desktop:browser:bookmark', (projectId, opts) => { browser.bookmark(projectId, tabId(opts), opts.on !== false); return { ok: true }; });
  browserHandle('desktop:browser:unbookmark', (_projectId, opts) => { if (typeof opts.url === 'string') browser.unbookmark(opts.url.slice(0, 2000)); return { ok: true }; });
  /* the person takes a tab an agent drives over, or hands it back (browser-door.mjs refuses the agent's actions on it) */
  browserHandle('desktop:browser:take-over', (projectId, opts) => { const id = tabId(opts); if (id) browser.takeOver(projectId, id, opts.held !== false); return { ok: true }; });
  /* where this page shows it, in its window (null: nowhere): taken up at once when this page is the one in front (an
     editor's own window has only its one) */
  browserHandle('desktop:browser:place', async (_projectId, { bounds }, page) => {
    if (bounds && browserDisabled) {
      if (!await browserOn()) return { ok: false };
      browserDisabled = false;
    }
    const b = bounds && typeof bounds === 'object' ? { x: Number(bounds.x), y: Number(bounds.y), width: Number(bounds.width), height: Number(bounds.height) } : null;
    const at = b && Object.values(b).every((n) => Number.isFinite(n)) ? b : null;
    if (page.bench) { page.bench.browserAt = at; placeBenchBrowser(page.bench); return { ok: true }; }
    if (at) browserBounds.set(page.tab, at);
    else browserBounds.delete(page.tab);
    if (pagePresentation?.currentId() === page.tab) placeBrowser();
    return { ok: true };
  });
  /* a tab left behind long enough lets its page go; it comes back when shown */
  setInterval(() => { for (const id of tabs?.idle(IDLE_PAGE_MS, KEEP_PAGES) ?? []) dropView(id); }, 60_000).unref?.();

  /* the agents: Studio's home and library go with them, so the `openfilm` they run finds this window's Studio */
  /* the person's own skills: Skills/ beside this app's projects (~/Movies/OpenFilm/Skills), as its `openfilm` finds them */
  /* which official skills are installed and which skills are off: the prefs.json every OpenFilm here shares (openfilm/skills usableSkills) */
  const prefsHome = env.OPENFILM_SHARED_HOME || env.OPENFILM_HOME;
  /* Same default as mySkillsDir(). Computing the folder needs no plugin manifests. */
  const mySkills = process.env.OPENFILM_SKILLS || join(dirname(env.OPENFILM_LIBRARY || libraryDefault()), 'Skills');
  /* every connector there is (openfilm/connectors: a plugin with an mcp.json, OpenFilm's, the Community's or the
     person's own), by its first remote server */
  /* Reading the catalogue loads every bundled plugin. Wait for a request from the page or an agent. */
  let catalogue;
  const connectorList = () => catalogue ??= import('openfilm/connectors');
  /* read again at most every two seconds (each agent's request asks), and at once for an id not among them (one just
     installed or added) */
  let connectorDefs = { at: 0, list: /** @type {import('./connectors.mjs').ConnectorDef[]} */ ([]) };
  const connectors = createConnectors({
    dataDir: DATA, seal, unseal, log: (line) => log(`${line}\n`),
    openExternal: (url) => openWeb(url),
    defs: async ({ fresh = false } = {}) => {
      const { listConnectors } = await connectorList();
      if (fresh || Date.now() - connectorDefs.at > 2_000) {
        connectorDefs = { at: Date.now(), list: listConnectors({ home: prefsHome, mine: mySkills }) };
      }
      return connectorDefs.list;
    },
    onChange: () => { void connectors.states().then((states) => broadcast('desktop:connectors', states)); },
    confirmTarget: async (request) => localAgents?.confirmTarget(request) ?? 'no',
    onTargetsChanged: () => broadcast('desktop:local-agents:targets-changed', null),
    /* a connector on this computer: its program runs with what a terminal's would (the login shell's PATH: uv, Homebrew) */
    env: () => env,
    locateBlender: async (min) => {
      const language = appLanguage(state.language, app.getPreferredSystemLanguages());
      const words = LOCATE_BLENDER[language] ?? LOCATE_BLENDER.en;
      const ext = process.platform === 'win32' ? 'exe' : process.platform === 'darwin' ? 'app' : null;
      const { canceled, filePaths } = await dialog.showOpenDialog(win, {
        title: words.title.replace('{min}', min), properties: ['openFile'],
        ...(ext ? { filters: [{ name: 'Blender', extensions: [ext] }] } : {}),
      });
      if (canceled || !filePaths[0]) return null;
      const { response } = await dialog.showMessageBox(win, {
        type: 'question', title: PRODUCT_NAME, message: words.message, detail: filePaths[0],
        buttons: [words.check, (CONNECTOR_LOCAL[language] ?? CONNECTOR_LOCAL.en).no], defaultId: 1, cancelId: 1, noLink: true,
      });
      return response === 0 ? filePaths[0] : null;
    },
    /* and runs only once the person said yes, to what its entry says the agent may do in the app */
    confirmLocal: async ({ app: name, consent, command, installs }) => {
      const language = appLanguage(state.language, app.getPreferredSystemLanguages());
      const words = CONNECTOR_LOCAL[language] ?? CONNECTOR_LOCAL.en;
      const fill = (text) => text.replaceAll('{app}', name).replaceAll('{command}', command.length > 400 ? `${command.slice(0, 400)}…` : command);
      const said = consent?.[language] ?? consent?.en;
      const { response } = await dialog.showMessageBox(win, {
        type: 'question', title: PRODUCT_NAME, message: fill(words.message),
        detail: [said ?? `${fill(words.detail)}\n\n${fill(words.command)}`, installs ? words.installs.replaceAll('{need}', installs) : ''].filter(Boolean).join('\n\n'),
        buttons: [words.yes, words.no], defaultId: 0, cancelId: 1, noLink: true,
      });
      return response === 0;
    },
  });
  disableConnector = id => { connectorDefs.at = 0; connectors.disable(id); };
  app.on('will-quit', () => { void connectors.close(); });
  ipcMain.handle('desktop:local-agents:targets', (event) => fromPage(event) ? connectors.targets(event.sender) : []);
  ipcMain.handle('desktop:local-agents:control', (event, opts) =>
    fromPage(event) && typeof opts?.handle === 'string' && ['pause', 'resume', 'revoke'].includes(opts.action)
      && connectors.controlTarget(event.sender, opts.handle, opts.action));
  /* the agents' way to their project's tabs (browser-door.mjs): while the Browser plugin is on, as its workbench is */
  const browserOn = async () => {
    try {
      const { pluginStates } = await import('openfilm/plugins');
      return pluginStates(prefsHome).some((p) => p.id === 'browser' && p.on);
    } catch { return false; }
  };
  const door = createBrowserDoor({
    browser,
    driverOf,
    /* the Browser workbench brought up in the project's page, where the tab the agent drives is in front */
    show: (projectId) => {
      const page = views.get(tabs?.byProject(projectId)?.id ?? '')?.webContents;
      if (page && !page.isDestroyed()) page.send('desktop:browser:show', { projectId });
    },
    may: async () => (await browserOn() ? null : 'The browser is not on in OpenFilm: the person gets the Browser plugin, or turns it on, from its page in the Community (Community › Plugins). Ask them to, if you need it.'),
    log: (line) => log(`${line}\n`),
  });
  browserDoor = door;
  app.on('will-quit', () => { void door.close(); });
  /**
   * The door of the project of the page that started a session, for that agent and its conversation (each drives its own tab): where its `openfilm browser …`
   * commands go. Given while the Browser is off too, which the door answers (`may`), so a plugin turned on during a
   * conversation works in it at once.
   */
  const browserDoorFor = async (/** @type {import('electron').WebContents} */ sender, /** @type {string} */ agent, /** @type {string | undefined} */ conversation, /** @type {AbortSignal | undefined} */ signal) => {
    const projectId = tabs?.get(tabOf(sender) ?? '')?.projectId;
    if (!projectId) return null;
    const given = await door.doorFor(projectId, AGENTS[agent]?.label ?? (agent === 'openfilm' || agent === 'byok' ? 'OpenFilm' : agent), conversation, signal);
    agentDoors.add(new URL(given.url).origin);
    return given;
  };
  /* the bench (bench/browser-agent.test.mjs) reaches a project's door as an agent's session is given it */
  if (FLAVOR === 'bench') {
    Object.assign(globalThis, { benchBrowserDoor: async (/** @type {string} */ projectId, /** @type {string} */ agent) => {
      const given = await door.doorFor(projectId, agent);
      agentDoors.add(new URL(given.url).origin);
      return given;
    } });
  }
  const doubaoSignIn = createDoubaoSignIn({
    BrowserWindow, nativeImage, stopTree, language: () => appLanguage(state.language, app.getPreferredSystemLanguages()),
  });
  /* the plan's runner (plan-runner.mjs): background sessions per task, built once the agents' own wiring exists */
  const agentBinDir = installOpenfilmCommand(DATA, { ffmpeg: ffmpegHere, env: {
    ...browsers,
    ...(env.OPENFILM_INSTALL_DIR ? { OPENFILM_INSTALL_DIR: env.OPENFILM_INSTALL_DIR } : {}),
    ...(env.OPENFILM_PAGES ? { OPENFILM_PAGES: env.OPENFILM_PAGES } : {}),
  } });
  localAgents = registerLocalAgentIpc(ipcMain, {
    trusted: fromPage,
    openSignIn: (id) => openAgentSignIn(id, { doubaoSignIn }),
    log,
    /* Studio refuses to delete a project an agent is working in */
    onWorking: (folders) => { agentWorkingFolders = folders; tellWorking(withPlanWorking(folders)); },
    /* a tab says when its agent waits for the person's answer */
    onAsking: (folders) => void tellTabsWorking({ asking: folders }),
    /* a turn done, stopped or waiting, told by the system while the window is not in front */
    onTurn: (turn) => void noticeTurn(turn),
    onConnectionResult: (id, error) => roster?.recordConnectionResult(id, error),
    isAgentUpdating: (id) => agentUpdates?.state(id).status === 'updating',
    /* the files a turn's agent changes with its tools, said to Studio (turn-journal.mjs): who wrote what, when two
       conversations change one project at once */
    onTouch: ({ cwd, turnId, paths, call, ends, at }) => {
      void projectApi(cwd).then((api) => studioApi(`${api}/history/turns/${encodeURIComponent(turnId)}/touch`, 'POST', { paths, call, ends, at })).catch(() => {});
    },
    /* the `openfilm` command first (with the app's ffmpeg and browser in it); the app's ffmpeg last, for a computer
       that has none of its own: the person's own ffmpeg and browsers are what the agent's commands use */
    binDir: agentBinDir,
    fallbackDir: ffmpegHere,
    env: {
      OPENFILM_HOME: env.OPENFILM_HOME,
      ...(env.OPENFILM_INSTALL_DIR ? { OPENFILM_INSTALL_DIR: env.OPENFILM_INSTALL_DIR } : {}),
      ...(env.OPENFILM_PAGES ? { OPENFILM_PAGES: env.OPENFILM_PAGES } : {}),
      ...(env.OPENFILM_API_URL ? { OPENFILM_API_URL: env.OPENFILM_API_URL } : {}),
      ...(env.OPENFILM_LIBRARY ? { OPENFILM_LIBRARY: env.OPENFILM_LIBRARY } : {}),
      ...(env.OPENFILM_SHARED_HOME ? { OPENFILM_SHARED_HOME: env.OPENFILM_SHARED_HOME } : {}),
    },
    harness: async (id) => roster?.harness(id) ?? null,
    /* Developer mode: an agent whose own record lacks what its model got logs it here (agent-logs.mjs) */
    logDir: () => (readPreferences(DATA).developer ? join(DATA, 'agent-logs') : null),
    /* each session's skills: its maker's, OpenFilm's, and of the person's own those let in (agent-skills.mjs) */
    skills: { dataDir: DATA, mine: mySkills, prefsHome, projectFiles, connectorsFor: async (servers, signal, context) => {
      const doors = await connectors.forSession(servers, signal, context);
      for (const door of doors) { try { agentDoors.add(new URL(door.url).origin); } catch { /* no address */ } }
      return doors;
    }, browserDoorFor },
  });
  /* the plan workbench's runner and its handlers (plan-ipc.mjs): the board's file on disk is worked by background
     sessions the runner starts (makePlanSpawn, one AgentSession per task, forget: true), the person's yes to what
     costs money said within the limits the run was started with, and the run is told to every page
     (`plan:state`) as it changes. */
  const planPrefs = makePlanPrefs({ readFile: readPlanFile, writeFile: writePlanFile, applyOps: applyPlanOps });
  const planSpawn = makePlanSpawn({
    env: {
      OPENFILM_HOME: env.OPENFILM_HOME,
      ...(env.OPENFILM_INSTALL_DIR ? { OPENFILM_INSTALL_DIR: env.OPENFILM_INSTALL_DIR } : {}),
      ...(env.OPENFILM_API_URL ? { OPENFILM_API_URL: env.OPENFILM_API_URL } : {}),
    },
    binDir: agentBinDir,
    fallbackDir: ffmpegHere,
    harness: async (id) => roster?.harness(id) ?? null,
    skills: { dataDir: DATA, mine: mySkills, prefsHome },
    log,
  });
  planRunner = new PlanRunner({
    spawn: planSpawn,
    readFile: readPlanFile,
    writeFile: writePlanFile,
    applyOps: applyPlanOps,
    readyOf: planReadyOf,
    taskPackage: planTaskPackage,
    resourcesOf: planResourcesOf,
    /* the task packages are written in the language Studio is in (the same one its notices speak) */
    language: () => appLanguage(state.language, app.getPreferredSystemLanguages()),
    /* the person's yes to what Studio asks about spending, said from here with the machine's own key (the page's
       own way of answering, get.mjs POST /api/get/asks/:id) */
    ask: async (id, allow) => { await studioApi(`/api/get/asks/${encodeURIComponent(id)}`, 'POST', { allow }); },
  });
  installPlanIpc({
    ipcMain,
    /* every page is told (the tabs each show a project): the same send as a webContents' */
    webContents: { isDestroyed: () => false, send: (channel, value) => broadcast(channel, value) },
    runner: planRunner,
    prefs: planPrefs,
    folderFor: planFolderFor,
    trusted: fromPage,
  });
  planRunner.onState((state) => {
    planWorkingFolder = state.phase === 'running' && typeof planRunner.folderOf() === 'string' ? planRunner.folderOf() : null;
    tellWorking(withPlanWorking(agentWorkingFolders));
    noticePlanState(state);
  });
  /* the connectors: signed in here once, reached by every agent at their doors (connectors.mjs) */
  registerConnectorsIpc(ipcMain, connectors, { trusted: fromPage, log, add: async (given) => {
    const { addConnector } = await connectorList();
    const added = addConnector(given, { mine: mySkills });
    void connectors.states().then((states) => broadcast('desktop:connectors', states));
    return added;
  } });
  /* the extension in the person's own browser (../extension): what is kept of a page there goes into the Library too */
  const extension = createExtensionDoor({
    file: join(DATA, 'extension.json'), ports: EXTENSION_PORTS, ids: EXTENSION_IDS, name: PRODUCT_NAME, scheme: SCHEME || null,
    ask: (path, { method, body, bytes }) => studioApi(path, method, bytes ?? body),
    letIn: async (name) => {
      if (!win || win.isDestroyed()) return false;
      focusWindow();
      const words = EXTENSION_WORDS[appLanguage(state.language, app.getPreferredSystemLanguages())] ?? EXTENSION_WORDS.en;
      const { response } = await dialog.showMessageBox(win, {
        type: 'question', title: PRODUCT_NAME, message: words.ask.replaceAll('{browser}', () => name), detail: words.detail.replaceAll('{browser}', () => name),
        buttons: [words.allow, words.deny], defaultId: 0, cancelId: 1, noLink: true,
      });
      return response === 0;
    },
    changed: () => broadcast('desktop:library:changed'),
    /* the Library is a page of what is in front */
    open: (paths) => overStudio(tabs?.activeId(), 'desktop:library:show', paths),
    follow: (address) => overStudio(tabs?.activeId(), 'desktop:library:follow', address),
    language: () => appLanguage(state.language, app.getPreferredSystemLanguages()),
    dark: () => nativeTheme.shouldUseDarkColors,
    onJoined: () => broadcast('desktop:extension'),
    log: (line) => log(`${line}\n`),
  });
  ipcMain.handle('desktop:extension:list', (event) => (fromPage(event) ? extension.joined() : []));
  ipcMain.handle('desktop:extension:part', (event, opts) => { if (fromPage(event)) extension.part(String(opts?.id ?? '')); });
  /* a test's app is not the one a person's browser is to find */
  if (FLAVOR !== 'bench') void extension.start();
  app.on('will-quit', () => { extension.close(); });
  /* the composer's Skills button */
  registerSkillsIpc(ipcMain, {
    trusted: fromPage,
    projects: async () => { const { projects } = await studioApi(ALL_PROJECTS); return projects.filter((p) => !projectGone(projects, p.id)).map((p) => p.path); },
    dataDir: DATA,
    mine: mySkills,
    prefsHome,
    oldMine: join(env.OPENFILM_HOME, 'skills'),
    reveal: (path) => { void shell.openPath(path); },
    pickFolder: (words) => pickFolder(words),
    refreshSkills: (agent) => localAgents?.refreshSkills(agent),
    log,
  });
  /* Settings → Agents (in Studio's page) and the chat's agent menu: one roster, both told of every change */
  const accountView = createAccountView({
    readAccount: () => screenLocked || suspended || quitting ? null : studio.readAccount({ overview: true }),
    openExternal: url => shell.openExternal(url),
  });
  accountPages = accountProtocol(accountView, () => studio?.origin,
    contents => activeView()?.webContents === contents && mainPageInFront(tabOf(contents)));
  protocol.handle(accountScheme, accountPages.handle);
  powerMonitor.on('lock-screen', () => { screenLocked = true; accountPages.reset('sleep'); });
  powerMonitor.on('suspend', () => { suspended = true; accountPages.reset('sleep'); });
  function resumeAccount() {
    if (screenLocked || suspended || quitting) return;
    warmAccount();
    accountPages.resume();
  }
  powerMonitor.on('unlock-screen', () => { screenLocked = false; resumeAccount(); });
  powerMonitor.on('resume', () => { suspended = false; resumeAccount(); });
  app.on('will-quit', accountPages.reset);
  openfilmAgent = createOpenFilmAgent({
    dataDir: DATA,
    readAccount: (options) => studio.readAccount({ fresh: options?.fresh }).then(accountView.observe),
    /* `add`: the account in use stays signed in beside the new one (Switch account in Settings → Agents) */
    signIn: (options) => studioApi('/api/providers/openfilm/sign-in', 'POST', options?.add ? { add: true } : undefined),
    cancelSignIn: () => studioApi('/api/providers/openfilm/sign-in/cancel', 'POST'),
    signOut: () => studioApi('/api/providers/openfilm/key', 'DELETE'),
    closeSessions: () => localAgents?.closeAgent('openfilm'),
    refreshSessions: () => localAgents?.refreshSkills('openfilm'),
    onChange: () => { if (roster) broadcast('desktop:agents', roster.list()); },
  });
  // Services and Agents may both change the account. Read the shared state even when its settings page is closed.
  setInterval(() => { void openfilmAgent.refresh(); }, 2000).unref();
  agentCatalogs = createAgentCatalogs({
    dataDir: DATA,
    openSession: (id, onOptions) => localAgents.openProbeSession(id, onOptions),
    onUpdated: (id) => localAgents.refreshSkills(id),
    onChange: () => { if (roster) broadcast('desktop:agents', roster.list()); },
  });
  setInterval(() => agentCatalogs.refreshDue(), 30_000).unref();
  roster = createRoster({
    openfilm: openfilmAgent,
    dataDir: DATA,
    catalog: (id) => agentCatalogs.state(id),
    updateState: (id) => agentUpdates?.state(id),
    localAgents: listAgents,
    localAgent,
    openSignIn: (id) => openAgentSignIn(id, { track: true, doubaoSignIn }),
    /* Switch account: its own sign-out, with no window, before its sign-in */
    signOut: signOutAgent,
    /* an agent's official installer, in a terminal window, once the person agreed to it in Settings → Agents */
    openInstaller: openAgentInstaller,
    /* sessions closed on connecting, disconnecting and switching account: the next look at its usage is for whichever
       account is used now */
    closeSessions: (id) => { forgetAgentUsage(id); localAgents?.closeAgent(id); },
    resetAgent: (id) => { forgetAgentStatus(id); forgetAgentUsage(id); localAgents?.refreshSkills(id); },
    seal,
    unseal,
    onChange: (list) => { agentCatalogs.sync(list); agentUpdates?.sync(list); broadcast('desktop:agents', roster?.list() ?? list); },
    /* the program the person points at, for an agent not found where it is looked for */
    usePaths: setChosenPaths,
    pickProgram: async (_id, words) => {
      const { canceled, filePaths } = await dialog.showOpenDialog(win, programDialogOptions(words));
      return canceled || !filePaths[0] ? null : filePaths[0];
    },
    checkProgram: checkAgentProgram,
    diagnose: (id) => diagnoseAgent(id, { appVersion: app.getVersion() }),
  });
  agentUpdates = createAgentUpdates({
    dataDir: DATA, appVersion: app.getVersion(),
    getAgents: () => roster.list(), readVersion: checkAgentProgram,
    onChange: () => broadcast('desktop:agents', roster.list()),
    onUpdated: async (id) => { await roster.recheck(id); agentCatalogs.refresh(id, { fresh: true }); },
    isBusy: (id) => localAgents?.isAgentBusy(id) ?? false,
    openCommand: openAgentUpdate, openLink: (url) => openWeb(url),
    openDesktop: () => updates?.manualCheck?.(menuLanguage),
  });
  agentUpdates.start();
  const agentHandle = (channel, fn) => ipcMain.handle(channel, (event, opts) => {
    if (!fromPage(event)) throw new Error('not the window\'s page');
    return fn(opts ?? {});
  });
  agentHandle('desktop:agents:list', () => { void roster.refresh(); return roster.list(); });
  agentHandle('desktop:agents:refresh', () => roster.recheck());
  agentHandle('desktop:agents:connect', ({ id }) => roster.connect(String(id)));
  agentHandle('desktop:agents:cancel-sign-in', async ({ id }) => (await roster.cancelSignIn(String(id))) ?? { ok: true });
  agentHandle('desktop:agents:disconnect', async ({ id }) => (await roster.disconnect(String(id))) ?? { ok: true });
  agentHandle('desktop:agents:switch-account', ({ id }) => roster.switchAccount(String(id)));
  /* what is left of Claude Code's and Codex's plan, on OpenFilm's sign-in (agent-usage.mjs); null when it can't say */
  agentHandle('desktop:agents:usage', ({ id, fresh }) => agentUsage(String(id), { fresh: fresh === true }));
  agentHandle('desktop:agents:locate', ({ id, words }) => roster.locate(String(id), words));
  agentHandle('desktop:agents:automatic', ({ id }) => roster.useAutomatic(String(id)));
  agentHandle('desktop:agents:stop-install-check', ({ id }) => { roster.stopInstallCheck(String(id)); return { ok: true }; });
  agentHandle('desktop:agents:install', ({ id }) => roster.install(String(id)));
  agentHandle('desktop:agents:diagnose', ({ id }) => roster.diagnose(String(id)));
  agentHandle('desktop:agents:update-check', async ({ id }) => {
    if (!id || id === 'openfilm' || id === 'byok') void updates?.check();
    if (id) await agentUpdates.check(String(id), { fresh: true });
    else await agentUpdates.checkAll({ fresh: true });
    return roster.list();
  });
  agentHandle('desktop:agents:update', ({ id }) => agentUpdates.update(String(id)));
  agentHandle('desktop:agents:setup', async ({ id }) => {
    if (id !== 'claude') return { ok: false, error: 'No desktop setup for this agent.' };
    try { await shell.openExternal('claude://'); return { ok: true }; }
    catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) }; }
  });
  /* the app's part of Studio's diagnostic report (app-report.mjs): the agents as found now, each one's --version */
  const appReport = () => gatherAppReport({ list: () => roster.refresh(), check: checkAgentProgram }, {
    version: app.getVersion(), flavor: FLAVOR, packaged: app.isPackaged, channel: updates?.snapshot()?.channel ?? null,
    electron: process.versions.electron, pathSource: lastPathSource(), sound: ownSound?.describe() ?? null,
  });
  agentHandle('desktop:agents:report', appReport);
  /* the chat's "Copy diagnostic report" by a turn that failed: what Studio's report has (`openfilm doctor`, with the
     last week's problems) and the app's agents, on the clipboard (the chat's page may not be let write it) */
  agentHandle('desktop:diagnostics:copy', async ({ offline }) => {
    const [computer, own] = offline === true ? ['', ''] : await Promise.all([
      studioApi('/api/doctor', 'GET', undefined, AbortSignal.timeout(3000)).then((r) => String(r.text ?? ''), () => ''),
      appReport().catch(() => ''),
    ]);
    const report = [computer || offlineStudioReport(), own].filter(Boolean).join('\n\n────────\n\n');
    clipboard.writeText(report);
    return { ok: true };
  });
  agentHandle('desktop:agents:shown', ({ id, shown }) => { roster.setShown(String(id), shown === true); return { ok: true }; });
  agentHandle('desktop:agents:openfilm-models', ({ config }) => openfilmAgent.saveModels(config));
  agentHandle('desktop:agents:model-menu', ({ id, config }) => agentCatalogs.saveModels(String(id), config));
  agentHandle('desktop:agents:model-refresh', ({ id, model, fresh }) => {
    if (id === 'openfilm') { void openfilmAgent.refresh({ fresh: fresh === true }); return { ok: true }; }
    agentCatalogs.refresh(String(id), { fresh: fresh === true, model });
    return { ok: true };
  });
  agentHandle('desktop:agents:own-model', ({ config }) => roster.saveOwnModel(config));
  agentHandle('desktop:agents:own-model-remove', ({ id }) => { roster.removeOwnModel(String(id)); return { ok: true }; });
  agentHandle('desktop:agents:own-services', () => roster.localServices());
  agentHandle('desktop:agents:own-models-at', ({ format, baseUrl }) => roster.modelsAt({ format, baseUrl }));
  ipcMain.handle('desktop:reveal', (event, path) => { if (fromPage(event) && typeof path === 'string' && path) shell.showItemInFolder(path); });
  /* on the window of the page that asks (an editor's own one: its export's "Save to") */
  ipcMain.handle('desktop:pick-folder', (event, options) => (fromPage(event) ? pickFolder(options, pageOf(event.sender)?.window) : null));
  ipcMain.handle('desktop:pick-files', (event, options) => (fromPage(event) ? pickFiles(options, pageOf(event.sender)?.window) : []));
  const store = registerSocialStoreIpc({ ipcMain, fromPage, dataDir: DATA });
  registerSocialIdentityIpc({ ipcMain, fromPage, dataDir: DATA, shell, nativeImage,
    language: () => appLanguage(state.language, app.getPreferredSystemLanguages()),
  });
  const media = registerSocialMediaIpc({
    ipcMain, app, dialog, shell, nativeImage, studioApi, fromPage, windowOf: (event) => pageOf(event.sender)?.window ?? win,
    dataDir: DATA, env: { ...process.env, PATH: env.PATH },
  });
  registerBilibili({
    ipcMain, app, shell, nativeImage, store, media, fromPage, windowOf: (event) => pageOf(event.sender)?.window ?? win,
    ownOrigins: () => [...(studio ? [studio.origin] : []), ...agentDoors],
    language: () => appLanguage(state.language, app.getPreferredSystemLanguages()),
  });
  /* a picture of part of the window (the viewer, for a reference in the chat): what the person sees at the screen's
     pixels, as JPEG; as PNG with `how.lossless` (a moment kept as a cover's picture, drawn again pixel for pixel: Cut's
     cover design; a JPEG's color is half as fine, and a red line went soft) */
  ipcMain.handle('desktop:capture', async (event, rect, how) => {
    if (!fromPage(event) || !rect || typeof rect !== 'object') return null;
    /* given in the page's px, taken in the window's (page-zoom.mjs) */
    const box = windowRect({ x: Number(rect.x), y: Number(rect.y), width: Number(rect.width), height: Number(rect.height) }, event.sender.getZoomFactor());
    if (!Object.values(box).every((n) => Number.isFinite(n)) || box.width < 2 || box.height < 2 || box.width > 8000 || box.height > 8000) return null;
    const image = await accountPages?.capture(event.sender, box);
    if (!image || image.isEmpty()) return null;
    return (how?.lossless === true ? image.toPNG() : image.toJPEG(88)).toString('base64');
  });
  /* a page's window blurred: for another part of the app (its Browser, another of its windows), or for another app,
     which a menu open in the page stays open for (a screenshot tool takes the focus: Studio's lib/focus-left.ts) */
  ipcMain.handle('desktop:app-focused', (event) => fromPage(event) && BaseWindow.getFocusedWindow() !== null);

  ipcMain.handle('desktop:update-restart', (event) => (fromPage(event) ? updates?.restart() : { ok: false }));
  /* Settings → About: the state now, and a check that answers with the state it ends in (no dialog) */
  ipcMain.handle('desktop:update-state', (event) => (fromPage(event) ? updates?.snapshot() ?? null : null));
  ipcMain.handle('desktop:update-check', (event) => (fromPage(event) ? updates?.check() ?? null : null));

  /* the menu bar speaks the page's language (the system's until the page says), built again when it changes */
  function showMenu() {
    const language = appLanguage(state.language, app.getPreferredSystemLanguages());
    if (language === menuLanguage) return;
    menuLanguage = language;
    Menu.setApplicationMenu(Menu.buildFromTemplate(applicationMenuTemplate({
      language,
      productName: PRODUCT_NAME,
      packaged: app.isPackaged,
      toggleChat: () => activeView()?.webContents.send('desktop:toggle-chat'),
      openProject: () => void openProjectFolder(),
      openSettings: () => { focusWindow(); activeView()?.webContents.send('desktop:open-settings'); },
      showLicenses: () => shell.showItemInFolder(join(process.resourcesPath, 'licenses', 'THIRD_PARTY_NOTICES.md')),
      /* an editor's own window in front: its page */
      reload: () => reloadPage(focusedBench()?.view ?? activeView()),
      devTools: () => (focusedBench()?.view ?? activeView())?.webContents.toggleDevTools(),
      tabs: {
        /* the projects window, in the page in front, to pick the project a new tab shows */
        open: () => activeView()?.webContents.send('desktop:tabs:pick') ?? views.get(HOME)?.webContents.focus(),
        /* an editor's own window in front: it closes, its workbench back among its project's tabs */
        close: () => { const bench = focusedBench(); if (bench) bench.window.close(); else closeTabOrWindow(win, { mac, activeId: tabs?.activeId(), closeTab }); },
        reopen: () => { const tab = tabs?.reopen(); if (tab) showTab(tab.id); },
        step: (by) => {
          const list = tabs?.list() ?? [];
          const i = list.findIndex((t) => t.active);
          if (list.length > 1) showTab(list[(i + by + list.length) % list.length].id);
        },
        pick: (n) => { const list = tabs?.list() ?? []; const tab = n === 9 ? list.at(-1) : list[n - 1]; if (tab) showTab(tab.id); },
      },
      updates: updates.packaged ? {
        check: () => updates.manualCheck(menuLanguage),
        beta: updates.channel() === 'beta',
        setBeta: (on) => updates.setChannel(on ? 'beta' : 'stable'),
      } : null,
    })));
  }
  showMenu();

  win.show();
  launched('window shown');
  /** @type {Promise<string | null> | undefined} */
  let ffmpegSetup;
  if (needFfmpeg && !ffmpegIn(ffmpegHere)) {
    let shownAt = 0;
    tellFfmpeg({ state: 'downloading', progress: 0 });
    ffmpegSetup = ensureFfmpeg(DATA, {
      onProgress: (progress) => {
        if (ffmpegFound?.state !== 'downloading' || Date.now() - shownAt <= 500) return;
        shownAt = Date.now();
        tellFfmpeg({ state: 'downloading', progress });
      },
    }).then(async () => {
      const answer = await checkFfmpeg(env.PATH);
      if (!answer.found) throw new Error(`The downloaded ffmpeg or ffprobe could not run (${answer.why})`);
      tellFfmpeg(true);
      return null;
    }).catch((error) => {
      log(`ffmpeg setup failed: ${error.message}\n`);
      tellFfmpeg({ state: 'failed', message: error.message });
      return error.message;
    });
  }
  studioRestartsOnExit = studioRestarts({
    start: () => runStudio(env, ffmpegSetup, Boolean(ffmpegHere)),
    onRetry: (wait) => log(`${new Date().toISOString()} Retrying Studio in ${wait / 1000} s\n`),
    onFailure: (error) => {
      const what = `Studio restart failed: ${error.message ?? error}`;
      log(`${new Date().toISOString()} ${what}\n`);
      studioProblem('restart', what, error.code);
    },
  });
  try {
    await runStudio(env, ffmpegSetup, Boolean(ffmpegHere));
  } catch (error) {
    if (quitting) return;
    log(`Studio did not start: ${error.stack ?? error}\n`);
    studioProblem('startup', `Studio could not start: ${error.message ?? error}`, error.code);
    const v = makeView('failed');
    v.setVisible(true);
    void v.webContents.loadFile(here('./failed.html'), { query: { message: String(error.message ?? error) } });
  }
}

/* a terminal's Ctrl-C, or the launcher passing one on: quit the way the menu does, so Studio writes its history */
process.on('SIGINT', () => app.quit());
process.on('SIGTERM', () => app.quit());
app.on('activate', () => focusWindow());
app.on('window-all-closed', () => app.quit());
app.on('child-process-gone', (_event, details) => {
  /* the GPU process gone (a driver's fault, the graphics chip out of memory): Chromium starts another, and every page
     is to draw into it. Said in the log and among the problems (Settings → Developer's report): a Mac user's window
     went black now and then on 0.5.5 and nothing said why (2026-12-10). The pages are checked for a picture once the
     new one has had a moment to start */
  if (!quitting && details.type === 'GPU' && details.reason !== 'clean-exit') {
    const what = `GPU process gone (${details.reason}, ${details.exitCode})`;
    log(`${new Date().toISOString()} ${what}\n`);
    studioProblem('GPU process', what, String(details.exitCode));
    setTimeout(() => checkEveryPicture('GPU process gone'), 1000);
    return;
  }
  if (quitting || details.type !== 'Utility' || details.reason === 'clean-exit') return;
  if (details.name !== 'OpenFilm Studio' && details.serviceName !== 'OpenFilm Studio') return;
  const { reason, exitCode, systemErrorCode } = details;
  studioProblem('Electron utility process', `Studio process lost (${reason}, ${exitCode}${systemErrorCode == null ? '' : `, system error ${systemErrorCode}`})`, String(exitCode));
});
/* quitting while Studio exports or sends a work to the Community would stop it: asked once, the person's word decides */
let quitAsked = false;
let checkingQuit = false;
/* the plan's run was stopped for this quit already (a pass of before-quit did it): not stopped twice */
let planStoppedForQuit = false;
app.on('before-quit', (event) => {
  if (!quitting && !quitAsked && studio) {
    event.preventDefault();
    if (checkingQuit) return;
    checkingQuit = true;
    void studioBusy().catch(() => null).then(async (busy) => {
      if (busy !== false) {
        const language = appLanguage(state.language, app.getPreferredSystemLanguages());
        const [busyTitle, busyDetail, quitAnyway, keepWorking, unknownTitle, unknownDetail] = QUIT_BUSY_WORDS[language] ?? QUIT_BUSY_WORDS.en;
        const message = busy === null ? unknownTitle : busyTitle, detail = busy === null ? unknownDetail : busyDetail;
        const options = { type: /** @type {const} */ ('warning'), title: PRODUCT_NAME, message, detail, buttons: [quitAnyway, keepWorking], defaultId: 1, cancelId: 1 };
        const { response } = await (win && !win.isDestroyed() ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options));
        if (response !== 0) return;
      }
      quitAsked = true;
      app.quit();
    }).catch((error) => {
      studioProblem('Quit confirmation', String(error), 'QUIT_CONFIRMATION');
    }).finally(() => { checkingQuit = false; });
    return;
  }
  /* the plan's run is ended first: its sessions are cancelled and its claims released, the run recorded on the board
     (plan-runner.mjs stop) — before the chat's agents' processes are closed under it. Once, then the quit goes on. */
  if (!planStoppedForQuit && planRunner && ['running', 'paused', 'stopping'].includes(planRunner.state().phase)) {
    event.preventDefault();
    void planRunner.stop().catch(() => {}).then(() => { planStoppedForQuit = true; app.quit(); });
    return;
  }
  quitAfterStudio(event, {
    quitting, markQuitting, studio,
    /* and the ones opened only to ask (signed in? its options?), which belong to no chat */
    closeAgents: () => { agentUpdates?.stop(); agentCatalogs?.close(); localAgents?.closeAll(); closeEverySession(); }, quit: () => app.quit(),
  });
});
