// @ts-check
import { outputFolderError } from './output-access.mjs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { nodeProgram } from 'openfilm/node-program';

const worker = fileURLToPath(new URL('./project-zip-worker.mjs', import.meta.url));

/** @param {string} out @param {{ name: string, file: string, size?: number }[]} entries @param {AbortSignal} signal
 * @param {(bytes: number) => void} onBytes @param {(name: string) => void} onFile
 * @param {(d: import('./export-volume.mjs').Destination) => void} [onDestination]
 * @param {(s: import('./export-volume.mjs').Stage) => void} [onStage] */
export function zipProject(out, entries, signal, onBytes, onFile, onDestination, onStage) {
  signal.throwIfAborted();
  const node = nodeProgram();
  const child = spawn(node.command, [node.file(worker)], { env: node.env, stdio: ['ignore', 'ignore', 'inherit', 'ipc'], windowsHide: true });
  return new Promise((resolve, reject) => {
    let done = false;
    /** @type {Error | undefined} */ let failure;
    const stop = () => child.kill('SIGKILL');
    signal.addEventListener('abort', stop, { once: true });
    child.on('message', (/** @type {any} */ m) => {
      if (signal.aborted) return;
      if (m.error) {
        const error = Object.assign(new Error(m.error), { code: m.code });
        failure = m.outputFolder ? outputFolderError(error) : error;
      } else if (m.done) done = true;
      else if (typeof m.file === 'string') onFile(m.file);
      else if (m.destination) onDestination?.(m.destination);
      else if (m.stage) onStage?.(m.stage);
      else if (typeof m.bytes === 'number') onBytes(m.bytes);
    });
    child.on('error', (error) => { failure = error; });
    child.once('close', (code) => {
      signal.removeEventListener('abort', stop);
      if (signal.aborted) reject(signal.reason);
      else if (failure || !done || code !== 0) reject(failure ?? new Error(`Project ZIP worker exited (${code})`));
      else resolve(undefined);
    });
    child.send({ out, entries }, (error) => { if (error) { failure = error; stop(); } });
  });
}
