/**
 * Runs Studio for the window (src/studio-process.mjs, in a utility process) and keeps it running.
 *
 * One Studio per machine: when `openfilm open` already started one, it is asked to stop (`POST /api/quit`, after it
 * has written its history) and the app's takes its place, on the same port, so the address agents and bookmarks
 * know keeps working. When the port is held by something else, Studio takes the spare one, the same each time.
 *
 * Asked to stop only once nothing is being exported or made (`whenIdle`): either cut off is lost. While one runs, that
 * Studio says no; the window does not wait for it (an export can take many minutes) but starts its own on another
 * port, and the other one is asked again every few seconds until it has stopped. Its pages lose their Studio then;
 * the window, agents' `openfilm` commands and run.json are the app's from the start.
 */
import { utilityProcess } from 'electron';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onFreePort } from './studio-port.mjs';

const ENTRY = fileURLToPath(new URL('./studio-process.mjs', import.meta.url));
const QUIT_WAIT_MS = 10_000;
const START_WAIT_MS = 30_000;
const EXPORT_RETRY_MS = 5_000;

/** Credentials cross only the private utility-process channel, never Studio's HTTP API or renderer IPC. */
function readAccount(child, { fresh = false, overview = false } = {}) {
  return new Promise((resolve, reject) => {
    let id;
    const ask = () => {
      id = randomUUID();
      child.postMessage({ type: 'account:read', id, fresh, overview });
    };
    const finish = (error, account) => {
      clearTimeout(timer);
      child.removeListener('message', receive);
      child.removeListener('exit', exited);
      if (error) reject(error); else resolve(account);
    };
    const receive = (message) => {
      // A credential check started before the switch may still be waiting on the network.
      if (message?.type === 'account:changed') return ask();
      if (message?.type === 'account' && message.id === id) finish(message.error ? new Error(message.error) : null, message.account);
    };
    const exited = () => finish(new Error('Studio stopped while reading the OpenFilm account.'));
    const timer = setTimeout(() => finish(new Error('Studio did not answer about the OpenFilm account.')), 8000);
    child.on('message', receive);
    child.once('exit', exited);
    ask();
  });
}

/** The Studio `openfilm open` started, if it answers. */
async function advertised(home) {
  let run;
  try { run = JSON.parse(readFileSync(join(home, 'run.json'), 'utf8')); } catch { return null; }
  try {
    const health = await (await fetch(`${run.origin}/api/health`, { signal: AbortSignal.timeout(1500) })).json();
    return health.product === 'openfilm-studio' ? run : null;
  } catch { return null; }
}

/** Ask a Studio to stop once it is idle: 'exporting' when it says not now, else 'asked'. */
async function askToQuit(run) {
  const res = await fetch(`${run.origin}/api/quit`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-studio-key': run.key },
    body: JSON.stringify({ whenIdle: true }),
    signal: AbortSignal.timeout(3000),
  }).catch(() => null);
  return res?.status === 409 ? 'exporting' : 'asked';
}

/** Ask the machine's other Studio to stop, and wait until it has; while it exports, ask again later and go on. */
async function takeOver(home, log) {
  const run = await advertised(home);
  if (!run) return;
  if (await askToQuit(run) === 'exporting') {
    log(`the Studio at ${run.origin} is exporting: it is asked to stop once that is done; this one takes another port\n`);
    const again = () => setTimeout(async () => { if (await askToQuit(run) === 'exporting') again(); }, EXPORT_RETRY_MS);
    again();
    return;
  }
  const deadline = Date.now() + QUIT_WAIT_MS;
  while (Date.now() < deadline) {
    try { await fetch(`${run.origin}/api/health`, { signal: AbortSignal.timeout(500) }); } catch { return; }
    await new Promise((done) => setTimeout(done, 150));
  }
}

/**
 * `secrets`: Studio's own key and its service keys' vault (studio-secrets.mjs), told to it when it asks, over this
 * private channel only; none: it keeps keys plain, as `npx openfilm` does.
 * @param {{ home: string, port: number, env: Record<string, string>, secrets?: { key: string, vault: string } | null, ffmpegSetup?: Promise<string | null>, onOpen: (url: string) => void,
 *           onBrowser: (state: { state: string, message?: string }) => void, onAsk?: AskHandler, onConnectorDisabled?: (id: string) => void, onAccountChanged?: () => void, onAccountRemoved?: (id: string | null) => void,
 *           onRelease?: (folder: string) => Promise<void> | void, log: (line: string) => void }} options
 * @returns {Promise<{ origin: string, pagesOrigin: string, key: string, child: Electron.UtilityProcess, readAccount: (options?: { fresh?: boolean, overview?: boolean }) => Promise<any> }>}
 */
function fork({ port, env, secrets = null, ffmpegSetup, onOpen, onBrowser, onConnectorDisabled, onAccountChanged, onAccountRemoved, onExportActivity, onExportCompleted, onAsk, onRelease, log }) {
  return new Promise((resolve, reject) => {
    const child = utilityProcess.fork(ENTRY, [], {
      serviceName: 'OpenFilm Studio',
      env: { ...env, OPENFILM_STUDIO_PORT: String(port) },
      stdio: 'pipe',
    });
    child.stdout?.on('data', (d) => log(String(d)));
    child.stderr?.on('data', (d) => log(String(d)));
    let settled = false;
    const timer = setTimeout(() => {
      settled = true;
      child.kill();
      reject(new Error('Studio did not start in time'));
    }, START_WAIT_MS);
    /* Electron follows a fatal error with exit. The full V8 report can contain the environment. */
    child.on('error', (type, location) => log(`${new Date().toISOString()} Studio ${type} at ${location}\n`));
    child.on('message', (message) => {
      if (message?.type === 'ready' && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ origin: message.origin, pagesOrigin: message.pagesOrigin, key: message.key, child, readAccount: (options) => readAccount(child, options) });
      } else if (message?.type === 'failed' && !settled) {
        settled = true;
        clearTimeout(timer);
        reject(Object.assign(new Error(message.message), { code: message.code }));
      } else if (message?.type === 'secrets:read') {
        child.postMessage({ type: 'secrets', ...(secrets ?? {}), preparingFfmpeg: Boolean(ffmpegSetup) });
        if (ffmpegSetup) void ffmpegSetup.then((error) => {
          if (child.pid !== undefined) child.postMessage({ type: 'ffmpeg:setup', error });
        });
      } else if (message?.type === 'open') onOpen(message.url);
      else if (message?.type === 'connector:disabled') onConnectorDisabled?.(message.id);
      else if (message?.type === 'account:changed') onAccountChanged?.();
      else if (message?.type === 'account:removed' && /^[a-f0-9]{16}$/.test(message.id)) onAccountRemoved?.(message.id);
      else if (message?.type === 'browser' || message?.type === 'ffmpeg') onBrowser(message);
      else if (message?.type === 'exports-active') onExportActivity?.(message.active === true);
      else if (message?.type === 'export-completed' && typeof message.project === 'string') onExportCompleted?.(message.project);
      else if (message?.type === 'ask' || message?.type === 'ask-cancel') onAsk?.(message, (answer) => child.postMessage(answer));
      /* a folder about to be renamed: what the app runs in it stops first (studio-process.mjs release) */
      else if (message?.type === 'release') {
        void Promise.resolve(onRelease?.(String(message.folder ?? ''))).catch(() => {}).then(() => child.postMessage({ type: 'released', id: message.id }));
      }
    });
    child.once('exit', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`Studio stopped as it started (${code})`));
    });
  });
}

/**
 * A question Studio asks the person's agent (`{ type: 'ask', id, text }`, or `{ type: 'ask-cancel', id }` to stop
 * it), and how its answer goes back: `{ type: 'answer', id, text }` or `{ type: 'answer', id, error, code? }`; asked
 * with `stream`, each piece first as it comes, `{ type: 'answer-part', id, delta }`.
 * @typedef {{ agent: string, options: Record<string, string | number | boolean> }} WritingModel
 * @typedef {{ mimeType: string, data: string }} WritingImage
 * @typedef {(message: { type: 'ask' | 'ask-cancel', id: string, text?: string, model?: WritingModel, images?: WritingImage[], stream?: boolean, light?: boolean }, reply: (answer: Record<string, unknown>) => void) => void} AskHandler
 */

/**
 * Start the window's Studio. `onExit` hears when it stops after it had started (a crash): `restart()` starts it again.
 * `onAsk` answers Studio's questions for the person's agent (studio-process.mjs askAgent). `onRelease` stops what the
 * app runs in a project folder about to be renamed (studio-process.mjs release). `sparePort`: the port to take while
 * `port` is in use, the same each time: what the window's page keeps (the theme, the sidebar) is kept by its address.
 * @param {{ home: string, port: number, sparePort?: number | null, env: Record<string, string>, secrets?: { key: string, vault: string } | null, ffmpegSetup?: Promise<string | null>, onOpen: (url: string) => void,
 *           onBrowser: (state: { state: string, message?: string }) => void, onExit: (code: number) => void, onConnectorDisabled?: (id: string) => void, onAccountChanged?: () => void, onAccountRemoved?: (id: string | null) => void,
 *           onAsk?: AskHandler, onExportActivity?: (active: boolean) => void, onExportCompleted?: (project: string) => void, onRelease?: (folder: string) => Promise<void> | void, log: (line: string) => void }} options
 */
export async function startWindowStudio(options) {
  await takeOver(options.home, options.log);
  const studio = await onFreePort([options.port, options.sparePort], (port) => fork({ ...options, port }), options.log);
  let quitting = false;
  studio.child.once('exit', (code) => {
    // A crash can interrupt the notification after the account file was replaced.
    options.onAccountRemoved?.(null);
    options.onAccountChanged?.();
    if (!quitting) options.onExit(code);
  });
  return {
    ...studio,
    /** Stop Studio: it writes its history first. */
    quit() {
      quitting = true;
      return new Promise((done) => {
        if (studio.child.pid == null) return done(undefined);
        const timer = setTimeout(() => { studio.child.kill(); done(undefined); }, QUIT_WAIT_MS);
        studio.child.once('exit', () => { clearTimeout(timer); done(undefined); });
        studio.child.postMessage({ type: 'quit' });
      });
    },
  };
}
