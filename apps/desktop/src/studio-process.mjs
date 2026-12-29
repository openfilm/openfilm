/**
 * Studio, inside the app: an Electron utility process running the open-source Studio (the `openfilm` package's
 * `startStudio`), serving the window's page (shell/) as its editor. It is the machine's Studio (`advertise`): an
 * agent's `openfilm open` finds it and shows its project in the app's window, not in a browser.
 *
 * Talks to the main process over `process.parentPort`:
 *   → { type: 'ready', origin, pagesOrigin, key }   listening
 *   → { type: 'failed', code, message }              could not start (code 'EADDRINUSE': the port is taken)
 *   → { type: 'browser', state: 'downloading' | 'ready' | 'failed', message? }   the headless browser pages draw in
 *   → { type: 'ffmpeg', found, why? }                whether ffmpeg and ffprobe run from the PATH (video pictures, sound, export);
 *                                                    not: why, and it is looked at again (followFfmpeg)
 *   → { type: 'open', url }                          Studio wants something shown in the person's browser
 *   → { type: 'ask', id, text }                      a question for the person's agent's own model (askAgent)
 *   → { type: 'ask-cancel', id }                     that question no longer wanted
 *   ← { type: 'answer-part', id, delta }             a piece of it as it comes (asked with `stream`)
 *   ← { type: 'answer', id, text | error, code? }    its answer
 *   ← { type: 'quit' }                               stop (history is written first)
 *   ← { type: 'working', folders }                   the folders the chat's agents are working in now (not deletable)
 *   → { type: 'release', id, folder }                a project folder about to be renamed: the chat's idle agents in it stop
 *   ← { type: 'released', id }                       they have
 *   ← { type: 'proxy', value }                       the computer's proxy changed: its variables, {} for none
 *   ← { type: 'account:read', id }                   read the Services account for the built-in agent
 *   → { type: 'account', id, account | error }       credentials, only on this private process channel
 *   → { type: 'account:changed' }                    invalidate the desktop account view on every switch
 *   → { type: 'account:removed', id }                stop work using a removed credential
 *   → { type: 'secrets:read' }                       as it starts: Studio's own key and its keys' vault
 *   ← { type: 'ffmpeg:setup', error }                 the pending desktop installation ended; null on success
 *   ← { type: 'secrets', preparingFfmpeg, key?, vault? }              (studio-secrets.mjs), on this channel only; none: keys plain
 *
 * With them, Studio's key lives in memory only (run.json names the agents' key: `keepKey`) and the person's service
 * keys are sealed in providers.json with the vault (the `openfilm` package's keys.mjs).
 */
import { spawn } from 'node:child_process';
import { nodeProxyVariables, proxyIn } from './environment.mjs';
import { followProxy, putProxy } from './system-network.mjs';
import { watchShellInstallation } from './installed-shell.mjs';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { startStudio, vaultSealer } from 'openfilm/server';
import { connectorId } from 'openfilm/connectors';
import { desktopAccount, onDesktopAccountChanged, onDesktopAccountRemoved } from 'openfilm/desktop-account';
import { beginHeadlessInstallation, launch } from 'openfilm/browser';
import { recordProblem } from 'openfilm/problems';
import { ffmpegInstallation, ffmpegOnPath, followFfmpeg } from './ffmpeg-runtime.mjs';
import { nodeProgram } from 'openfilm/node-program';
import { watchExportActivity } from './keep-awake.mjs';

process.on('uncaughtExceptionMonitor', (error, origin) => {
  recordProblem({ area: 'studio', step: origin, what: `${error?.name ?? 'Error'}: ${error?.message ?? String(error)}`, code: error?.code });
});

const parent = process.parentPort;
const send = (message) => parent.postMessage(message);
onDesktopAccountChanged(() => send({ type: 'account:changed' }));
onDesktopAccountRemoved(id => send({ type: 'account:removed', id }));

const installation = ffmpegInstallation(() => {
  if (!ffmpegOnPath(process.env.PATH)) return false;
  send({ type: 'ffmpeg', found: true });
  return true;
});

/** Studio's own key and its keys' vault, from the main process (none: the keychain is not there, or did not open) */
const secrets = new Promise((resolve) => {
  const take = ({ data }) => { if (data?.type === 'secrets') { parent.off('message', take); resolve(data); } };
  parent.on('message', take);
  send({ type: 'secrets:read' });
});

let studio = null;
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  await studio?.close().catch(() => {});
  process.exit(0);
}
/** the folders the chat's agents are working in, as the main process last told */
let working = [];
const agentSessions = new Map();
/** the questions asked of the person's agent, waiting for their answers, by id; and those asked to hear each piece */
const asking = new Map();
const hearing = new Map();
/** the folders being let go of before a rename, by id */
const releasing = new Map();
/* Studio's requests, and the programs it runs (git and Node by their variables), go through the computer's proxy */
const useProxy = (proxy) => { putProxy(process.env, { ...proxy, ...nodeProxyVariables(proxy) }); followProxy(proxy); };
useProxy(proxyIn(process.env));
parent.on('message', ({ data }) => {
  if (data?.type === 'proxy') useProxy(data.value);
  if (data?.type === 'ffmpeg:setup') installation.finish(data.error);
  if (data?.type === 'quit') void stop();
  if (data?.type === 'working' && Array.isArray(data.folders)) {
    working = data.folders.filter((f) => typeof f === 'string');
    agentSessions.clear();
    for (const [key, scope] of data.sessions ?? []) agentSessions.set(key, scope);
  }
  if (data?.type === 'answer-part' && typeof data.delta === 'string') hearing.get(data.id)?.(data.delta);
  if (data?.type === 'answer') asking.get(data.id)?.(data);
  if (data?.type === 'released') releasing.get(data.id)?.();
  if (data?.type === 'account:read') {
    void desktopAccount({ fresh: data.fresh === true, overview: data.overview === true, strict: true }).then(
      (account) => send({ type: 'account', id: data.id, account }),
      () => send({ type: 'account', id: data.id, error: 'The OpenFilm account could not be read.' }),
    );
  }
});

/**
 * One question answered by the person's agent's own model (the main process picks the agent and asks it, with no
 * chat): Studio's own work that needs a model, such as translating subtitles. `light`: quick work, at the model's
 * lightest thinking unless `model` names an effort.
 * @param {string} text @param {AbortSignal} [signal] @param {import('./studio.mjs').WritingModel} [model]
 * @param {import('./studio.mjs').WritingImage[]} [images] @param {(piece: string) => void} [onText] each piece as it comes
 * @param {{ light?: boolean }} [how]
 * @returns {Promise<string>}
 */
function askAgent(text, signal, model, images, onText, { light = false } = {}) {
  const id = randomUUID();
  return new Promise((resolve, reject) => {
    const cancel = () => { asking.delete(id); hearing.delete(id); send({ type: 'ask-cancel', id }); reject(signal?.reason ?? new Error('stopped')); };
    if (onText) hearing.set(id, onText);
    asking.set(id, (answer) => {
      asking.delete(id);
      hearing.delete(id);
      signal?.removeEventListener('abort', cancel);
      if (typeof answer.text === 'string') resolve(answer.text);
      else reject(Object.assign(new Error(String(answer.error ?? 'The agent did not answer.')), answer.code ? { code: answer.code } : {}));
    });
    signal?.addEventListener('abort', cancel, { once: true });
    send({ type: 'ask', id, text, model, images, ...(onText ? { stream: true } : {}), ...(light ? { light: true } : {}) });
  });
}

/**
 * A project folder about to be renamed: the main process closes the chat's sessions in it that are between turns (each
 * agent's process works in the folder, and Windows will not rename a folder under that). At most RELEASE_WAIT_MS.
 * @param {string} folder @returns {Promise<void>}
 */
function release(folder) {
  const id = randomUUID();
  return new Promise((done) => {
    const finish = () => { clearTimeout(timer); releasing.delete(id); done(); };
    const timer = setTimeout(finish, RELEASE_WAIT_MS);
    releasing.set(id, finish);
    send({ type: 'release', id, folder });
  });
}
const RELEASE_WAIT_MS = 5000;

// An export can arrive while the first launch is still checking for a missing shell.
// Register before Studio is reachable. The probe and installer share one deadline.
const finish = process.platform === 'darwin' || process.platform === 'win32' ? beginHeadlessInstallation() : null;
const port = Number(process.env.OPENFILM_STUDIO_PORT);
try {
  const { key, vault, preparingFfmpeg } = await secrets;
  studio = await startStudio({
    agentSessions,
    onPluginDisabled: uid => send({ type: 'connector:disabled', id: connectorId(uid) }),
    ...(key && vault ? { key, keepKey: true, sealer: vaultSealer(Buffer.from(vault, 'hex')) } : {}),
    port: Number.isInteger(port) ? port : 0,
    advertise: true,
    ...(preparingFfmpeg ? { waitForFfmpeg: installation.wait } : {}),
    openBrowser: (url) => send({ type: 'open', url }),
    /* another app (or `openfilm open`) asked this Studio to stop: the window still needs it, so it stays and says so */
    stays: true,
    working: () => working,
    onPluginEvent: watchExportActivity(
      (active) => send({ type: 'exports-active', active }),
      (project) => send({ type: 'export-completed', project }),
    ),
    askAgent,
    /* the person's own Studio: it keeps the record of their media up to date (media-index.mjs) */
    indexMedia: true,
    release,
    /* the window's page, Studio's editor with the chat beside it (shell/), in place of the editor alone */
    ...(process.env.OPENFILM_EDITOR_DIR ? { editorDir: process.env.OPENFILM_EDITOR_DIR } : {}),
  });
  send({ type: 'ready', origin: studio.origin, pagesOrigin: studio.pagesOrigin, key: studio.key });
} catch (e) {
  send({ type: 'failed', code: e?.code ?? null, message: e?.message ?? String(e) });
  process.exit(1);
}

/* the browser's check comes after ffmpeg's answer, or after 5 s when that is slow to come */
await new Promise((go) => {
  const timer = setTimeout(go, 5000);
  void followFfmpeg(process.env.PATH, (answer) => {
    clearTimeout(timer);
    go(undefined);
    send({ type: 'ffmpeg', ...answer });
  }, { stopped: () => stopping });
});

/* Studio draws pages' pictures in Playwright's headless browser: download it once, the first time (about 100 MB) */
if (!stopping) try {
  const browser = await launch();
  finish?.(null);
  // The verified launch already released the exports.
  if (finish) void browser.close().catch(() => {});
  else await browser.close();
  if (!stopping) send({ type: 'browser', state: 'ready' });
} catch (e) {
  if (stopping) {
    finish?.('Studio is closing');
  } else if (!/Executable doesn't exist/.test(e?.message ?? '')) {
    // An unrelated probe failure never starts an installer. Let exports try their own launch.
    finish?.(null);
    send({ type: 'browser', state: 'failed', message: e?.message ?? String(e) });
  } else {
    send({ type: 'browser', state: 'downloading' });
    const report = (message) => {
      finish?.(message);
      if (!stopping) send(message === null ? { type: 'browser', state: 'ready' } : { type: 'browser', state: 'failed', message });
    };
    try {
      const openfilm = dirname(createRequire(import.meta.url).resolve('openfilm/package.json'));
      const cli = join(dirname(createRequire(join(openfilm, 'package.json')).resolve('playwright-core/package.json')), 'cli.js');
      const node = nodeProgram();
      const child = spawn(node.command, [node.file(cli), 'install', 'chromium-headless-shell'], {
        env: node.env, stdio: finish ? ['ignore', 'pipe', 'ignore'] : 'ignore', windowsHide: true,
      });
      const probe = async () => stopping ? null : launch();
      watchShellInstallation(child, finish ? probe : null, report);
    } catch (error) {
      if (!finish) throw error;
      report(error?.message ?? String(error));
    }
  }
}
