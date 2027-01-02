/**
 * What an update is doing, from electron-updater's events, for the chat's banner and the menu's dialogs. No Electron
 * here (updates.mjs wires it), so a test can drive it with a fake updater.
 *
 *   idle → checking → current | available → downloading → staging (macOS) → ready → installing
 *   any step can end in error; the next check starts over
 *
 * `error` is a code, never the updater's own message (it carries feed URLs, response bodies, local paths):
 *   offline | unavailable | failed            a check or download did not work
 *   agent-busy | exporting | install-failed   Restart was refused or did not work (the update stays ready)
 */

const NETWORK_CODES = ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ERR_INTERNET_DISCONNECTED', 'ERR_NETWORK_CHANGED', 'ERR_QUIC_PROTOCOL_ERROR'];

/** Which kind of failure an updater error is: the feed missing or the host busy, the network, or anything else. */
export function classifyUpdateError(error) {
  if (error?.code === 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND' || [404, 429, 502, 503, 504].includes(error?.statusCode)) return 'unavailable';
  if (NETWORK_CODES.includes(error?.code)) return 'offline';
  if (/net::ERR_(INTERNET_DISCONNECTED|NAME_NOT_RESOLVED|CONNECTION_[A-Z_]+|TIMED_OUT|NETWORK_CHANGED|QUIC_PROTOCOL_ERROR)/.test(error?.message ?? '')) return 'offline';
  return 'failed';
}

/** Whether `candidate` (x.y.z) is newer than `current`. */
export function isNewer(candidate, current) {
  if (!/^\d+\.\d+\.\d+$/.test(candidate ?? '')) return false;
  const was = String(current).split('.').map(Number);
  return candidate.split('.').map(Number).reduce((result, value, i) => result || Math.sign(value - (was[i] || 0)), 0) > 0;
}

/**
 * @param {{ updater?: import('node:events').EventEmitter & Record<string, any>,
 *           loadUpdater?: () => Promise<import('node:events').EventEmitter & Record<string, any>>,
 *           nativeUpdater?: import('node:events').EventEmitter | null,
 *           release?: { isBetaBuild: boolean, refresh: (channel?: string, offered?: string) => Promise<void> },
 *           version: string, channel?: 'stable' | 'beta', onChange: (state: object) => void,
 *           prepareRestart: () => Promise<{ ok: true } | { ok: false, error: string }>, install: () => Promise<void> | void,
 *           failedVersion?: string | null, manual?: boolean, now?: () => number }} options
 * `nativeUpdater`: Electron's own autoUpdater, on macOS only (Squirrel.Mac). Windows' installer has no second step.
 * `failedVersion`: the version Windows' installer last failed to install and left this one in place for
 * (install-log.mjs): once it is ready again, it says it could not install (`install-failed`) instead of looking new.
 * `manual`: notify-only mode (Linux `.deb`): never downloads packages, and `restart()` invokes `install` directly to
 * open the download page while keeping state at `available`.
 */
export function createUpdateController({ updater, loadUpdater, nativeUpdater = null, version, channel = 'stable', release, onChange, prepareRestart, install, failedVersion = null, manual = false, now = Date.now }) {
  let state = { status: 'idle', version, channel, isBetaBuild: release?.isBetaBuild ?? false, availableVersion: null, progress: 0, checkedAt: null, error: null, manual };
  /** the check under way, which a second asker waits on instead of starting another */
  let checking = null;
  let installing = false;
  let downloadedVersion = null;
  const publish = (patch) => { state = { ...state, ...patch }; onChange({ ...state }); };
  const refreshRelease = async (selected, offered) => {
    if (!release) return;
    try { await release.refresh(selected, offered); } catch { return; }
    if (state.isBetaBuild !== release.isBetaBuild) publish({ isBetaBuild: release.isBetaBuild });
  };

  const fail = (error) => {
    if (installing) return;
    downloadedVersion = null;
    publish({ status: 'error', error: classifyUpdateError(error) });
  };
  function bind(updater) {
    updater.autoDownload = !manual;
    updater.autoInstallOnAppQuit = !manual;
    updater.autoRunAppAfterInstall = !manual;
    updater.allowPrerelease = false;
    updater.allowDowngrade = false;

    updater.on('checking-for-update', () => publish({ status: 'checking', error: null }));
    updater.on('update-available', (info) => {
      const next = info?.version ?? null;
      if (manual && !isNewer(next, version)) {
        publish({ status: 'current', availableVersion: null, checkedAt: now(), error: null });
        return;
      }
      publish({ status: 'available', availableVersion: next, checkedAt: now(), error: null });
    });
    updater.on('update-not-available', () => publish({ status: 'current', availableVersion: null, checkedAt: now(), error: null }));
    updater.on('download-progress', (info) => {
      if (state.status === 'staging' || state.status === 'ready' || installing) return;
      publish({ status: 'downloading', progress: Math.max(0, Math.min(100, Number(info?.percent) || 0)) });
    });

    /* On macOS electron-updater's 'update-downloaded' only means the zip is here: Squirrel.Mac still has to fetch it from
       electron-updater's local server, unpack and verify it. Offering Restart before then looks like a dead button. */
    updater.on('update-downloaded', (info) => {
      /* a download cached from before, of this version or an older one, is not an update */
      if (!isNewer(info?.version, version)) return;
      downloadedVersion = info.version;
      publish({ status: nativeUpdater ? 'staging' : 'ready', availableVersion: info.version, progress: 100, error: nativeUpdater ? null : failedBefore() });
    });
    nativeUpdater?.on('update-downloaded', () => {
      if (downloadedVersion && !installing && state.status !== 'installing') publish({ status: 'ready', error: failedBefore() });
    });
    /** `install-failed` for the update the installer could not install last time, else nothing to say */
    const failedBefore = () => (downloadedVersion && downloadedVersion === failedVersion ? 'install-failed' : null);
    updater.on('error', fail);
  }
  if (updater) bind(updater);

  return {
    snapshot: () => ({ ...state }),
    setChannel: (next) => {
      if (manual && state.channel !== next) {
        publish({ channel: next, status: 'idle', availableVersion: null, checkedAt: null, error: null });
      } else publish({ channel: next });
    },
    /** Check now; a check already under way is shared. Once an update is on its way there is nothing to check. */
    async check() {
      if (['downloading', 'staging', 'ready', 'installing'].includes(state.status)) {
        // Stable can catch up while a newer update waits for a restart. Never start a second download.
        if (state.status === 'ready') await refreshRelease();
        return { ...state };
      }
      checking ??= (async () => {
        /* Load and subscribe once inside the check shared by the menu, settings and timer. */
        if (!updater) {
          const loaded = await loadUpdater();
          bind(loaded);
          updater = loaded;
        }
        const selected = state.channel;
        const result = await updater.checkForUpdates();
        /* The check resolves before its automatic download. That separate promise can reject after an error
           event too; consume it here so an offline update cannot become an unhandled main-process exception. */
        result?.downloadPromise?.catch(fail);
        // Share the label lookup too, but let a channel switch start a new check while it finishes.
        if (selected === state.channel && result?.updateInfo) return { label: refreshRelease(selected, result.updateInfo.version) };
      })().catch(fail).finally(() => { checking = null; });
      const result = await checking;
      await result?.label;
      return { ...state };
    },
    /**
     * Install now: only a ready update, only once however often it is clicked, and only when nothing would be lost
     * (`prepareRestart`). Refused, the update stays ready and the reason is in `error`.
     */
    async restart() {
      if (manual) {
        if (state.status !== 'available') return { ok: false, error: 'not-ready' };
        try {
          await install();
          return { ok: true };
        } catch {
          return { ok: false, error: 'failed' };
        }
      }
      if (state.status !== 'ready' || installing) return { ok: false, error: 'not-ready' };
      installing = true;
      publish({ status: 'installing', error: null });
      try {
        const ready = await prepareRestart();
        if (!ready.ok) {
          publish({ status: 'ready', error: ready.error });
          return ready;
        }
        await install();
        return { ok: true };
      } catch {
        publish({ status: 'ready', error: 'install-failed' });
        return { ok: false, error: 'install-failed' };
      } finally {
        installing = false;
      }
    },
  };
}
