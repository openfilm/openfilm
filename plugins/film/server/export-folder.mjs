// @ts-check
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { outputFolderError } from './output-access.mjs';
import { nodeProgram } from 'openfilm/node-program';

const worker = fileURLToPath(new URL('./export-folder-worker.mjs', import.meta.url));

/** The first directory listing on an external Mac volume can wait in the kernel for a privacy decision.
 * Keep access and optional output-folder preparation in the cancellable child.
 * @param {string} folder @param {string} mount @param {AbortSignal} signal @param {boolean} [prepare] */
export function openExportFolder(folder, mount, signal, prepare = false) {
  signal.throwIfAborted();
  const node = nodeProgram();
  const child = spawn(node.command, [node.file(worker), folder, mount, ...(prepare ? ['prepare'] : [])], { env: node.env, stdio: ['ignore', 'ignore', 'pipe'] });
  return new Promise((resolve, reject) => {
    let reason = '';
    const stop = () => {
      child.kill('SIGKILL');
      reject(signal.reason);
    };
    signal.addEventListener('abort', stop, { once: true });
    child.stderr.setEncoding('utf8').on('data', text => { reason += text; });
    child.once('error', reject);
    child.once('close', code => {
      signal.removeEventListener('abort', stop);
      if (signal.aborted) reject(signal.reason);
      else if (code === 0) resolve(undefined);
      else {
        const error = Object.assign(new Error(`Could not access the export folder (${reason || code}): ${folder}`), { code: reason });
        reject(prepare ? outputFolderError(error) : error);
      }
    });
  });
}
