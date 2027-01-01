// @ts-check
import { execFile } from 'node:child_process';
import { macExecutable } from './macos-helpers.mjs';

export const metalExecutable = () => macExecutable('openfilm-metal');

/** Those of `files` the compositor opens (metal-reader.swift) and whose every key picture is coded as the header says: it
 * reads by the header alone, while a movie joined of others may say other colors, or another size, further on.
 * @param {string[]} files @param {AbortSignal} [signal] @param {boolean} [requireHardwareDecoder] @returns {Promise<Set<string>>} */
export async function readable(files, signal, requireHardwareDecoder = false) {
  if (!files.length) return new Set();
  const exe = await metalExecutable();
  signal?.throwIfAborted();
  /** @type {string} */
  const said = await new Promise((resolve, reject) => {
    const child = execFile(exe, [requireHardwareDecoder ? '--readable-hardware' : '--readable', ...files], { signal, timeout: 60_000, maxBuffer: 1 << 24 },
      (error, out) => (error ? reject(error) : resolve(out)));
    child.stdin?.end();
  });
  const words = said.trim().split('\n');
  return new Set(files.filter((_, i) => words[i] === 'yes'));
}
