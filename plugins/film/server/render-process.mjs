// @ts-check
/**
 * render-worker.mjs started in a process of its own, on OpenFilm's Node (openfilm/node-program): under Node, this Node;
 * in the desktop app, the Node the app brings. The installed app never runs Electron as Node (its RunAsNode fuse is
 * off), so child_process.fork() is refused there ("child_process.fork() is not supported when the runAsNode fuse is
 * disabled"), and 0.5.0's editing-software exports and renders failed with it. Spawned with an IPC channel, the worker
 * talks as a forked one does (process.send, 'message', 'disconnect').
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { nodeProgram } from 'openfilm/node-program';
import { ranOutOfMemory } from '../lib/render-retry.mjs';
import { windowsCommitAvailable } from '../lib/windows-memory.mjs';

const WORKER = fileURLToPath(new URL('./render-worker.mjs', import.meta.url));

/**
 * Studio refreshes its ETA every 200 ms. Sample the counter four times
 * per refresh before crossing the process boundary. Keep both readings
 * that start the rate clock, plus every rollback, restart and final count.
 * @param {(done:number, total:number) => void} send
 * @param {() => number} [clock]
 */
export function sampleRenderProgress(send, clock = () => performance.now()) {
  let previous = -1, length = -1, sent = -Infinity, starting = true;
  return (/** @type {number} */ done, /** @type {number} */ total) => {
    const now = clock();
    const restart = length !== total || done < previous;
    const advanced = done > previous;
    previous = done;
    length = total;
    if (restart) starting = true;
    else if (starting && advanced) starting = false;
    else if (done < total && now - sent < 50) return;
    sent = now;
    send(done, total);
  };
}

/**
 * The worker, started with `args` (`--pool`, or none), its standard streams as `stdio` says (an 'ipc' among them). What
 * Windows can still allocate, which only this process can read, is told it before anything else and each second.
 * @param {string[]} args @param {import('node:child_process').StdioOptions} stdio @param {() => number | undefined} [commitAvailable]
 */
export function startRenderWorker(args, stdio, commitAvailable = windowsCommitAvailable) {
  const node = nodeProgram();
  const child = spawn(node.command, [node.file(WORKER), ...args], { stdio, env: node.env, windowsHide: true });
  const tell = () => {
    const commit = commitAvailable();
    if (commit != null && child.connected) child.send({ type: 'memory', commit }, () => {});
    return commit != null;
  };
  if (tell()) {
    const telling = setInterval(tell, 1000);
    telling.unref();
    const stop = () => clearInterval(telling);
    child.once('exit', stop);
    child.once('close', stop); // A failed spawn can close without an exit event.
  }
  return child;
}

/**
 * Load the one-shot renderer while Studio probes the encoder. Until take(),
 * no project has been sent and the process owns no browsers or output files.
 * An unavailable worker simply leaves the regular launch path in place.
 * @param {AbortSignal} signal @param {() => import('node:child_process').ChildProcess} start
 */
export function prepareRenderWorker(signal, start) {
  if (signal.aborted) return;
  /** @type {import('node:child_process').ChildProcess} */
  let child;
  try { child = start(); } catch { return; }
  let idle = true;
  const release = () => {
    idle = false;
    signal.removeEventListener('abort', discard);
  };
  const discard = () => {
    if (!idle) return;
    release();
    // 'cancel' alone would leave a worker waiting for its first task.
    if (child.exitCode == null && child.signalCode == null) child.kill('SIGKILL');
  };
  child.on('error', discard);
  child.once('close', release);
  signal.addEventListener('abort', discard, { once: true });
  return {
    discard,
    take() {
      if (!idle) return;
      if (!child.connected || child.exitCode != null || child.signalCode != null) { discard(); return; }
      release();
      child.off('error', discard);
      child.off('close', release);
      return child;
    },
  };
}

export class RendererStoppedError extends Error {
  /** @type {import('../lib/render-retry.mjs').Failure} */
  failure = 'other';
}

/**
 * Node appends a stack and its version to an uncaught exception. The tray needs the exception itself.
 * Keep a last non-stack line for encoders and other workers that report plain text.
 * @param {string} stderr @param {number | null} exitCode @param {string | null} signal
 */
export function rendererStopped(stderr, exitCode, signal) {
  const useful = stderr.split(/\r?\n/).map(line => line.trim()).filter(line =>
    line && !/^(?:at |Node\.js v[\d.]+$|\^+$)/.test(line) && !/drawn again in (?:a new browser|new browsers)$/.test(line));
  const own = useful.findLast(line => /^(?:[\w.]*Error(?: \[[A-Z0-9_]+\])?|DOMException|FATAL ERROR):/i.test(line));
  const detail = own ?? useful.at(-1);
  const error = new RendererStoppedError(`the renderer stopped (${signal ?? `exit ${exitCode}`})${detail ? `: ${detail.slice(0, 300)}` : ''}`);
  /* ended by a fault or from outside: a signal, or on Windows an exit code (abort's 134, an NTSTATUS, the 1 of a process
     ended from Task Manager), 1 with no error of its own said */
  const ended = /^SIG(?:KILL|BUS|ABRT|SEGV|TRAP|ILL)$/.test(signal ?? '') || exitCode === 134 || (exitCode ?? 0) >= 0xC0000000 || (exitCode === 1 && !own);
  error.failure = ranOutOfMemory(error.message) ? 'memory' : ended ? 'passing' : 'other';
  return error;
}
