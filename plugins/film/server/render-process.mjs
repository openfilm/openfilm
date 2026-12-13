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

const WORKER = fileURLToPath(new URL('./render-worker.mjs', import.meta.url));

/**
 * The worker, started with `args` (`--pool`, or none), its standard streams as `stdio` says (an 'ipc' among them).
 * @param {string[]} args @param {import('node:child_process').StdioOptions} stdio
 */
export function startRenderWorker(args, stdio) {
  const node = nodeProgram();
  return spawn(node.command, [node.file(WORKER), ...args], { stdio, env: node.env, windowsHide: true });
}

export class RendererStoppedError extends Error {
  crashed = false;
}

/**
 * Node appends a stack and its version to an uncaught exception. The tray needs the exception itself.
 * Keep a last non-stack line for encoders and other workers that report plain text.
 * @param {string} stderr @param {number | null} exitCode @param {string | null} signal
 */
export function rendererStopped(stderr, exitCode, signal) {
  const useful = stderr.split(/\r?\n/).map(line => line.trim()).filter(line =>
    line && !/^(?:at |Node\.js v[\d.]+$|\^+$)/.test(line) && !/drawn again in (?:a new browser|new browsers)$/.test(line));
  const detail = useful.findLast(line => /^(?:[\w.]*Error(?: \[[A-Z0-9_]+\])?|DOMException|FATAL ERROR):/i.test(line)) ?? useful.at(-1);
  const error = new RendererStoppedError(`the renderer stopped (${signal ?? `exit ${exitCode}`})${detail ? `: ${detail.slice(0, 300)}` : ''}`);
  error.crashed = signal === 'SIGKILL' || signal === 'SIGBUS' || signal === 'SIGABRT' || signal === 'SIGSEGV';
  return error;
}
