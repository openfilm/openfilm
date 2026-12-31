// @ts-check
import { freemem } from 'node:os';

/** What Studio last said of it to this process, which can't read it itself. @type {number | undefined} */
let told;
/** @param {number | undefined} bytes */
export const tellCommitAvailable = (bytes) => { told = bytes; };

/**
 * On Windows, Chromium's swapFree is GlobalMemoryStatusEx.ullAvailPageFile in KiB, the remaining commit allowance:
 * what a program may still allocate, which can run out with plenty of RAM free. Only Studio's Electron process exposes
 * it; it tells the processes it renders in (startRenderWorker). Any other sees only the physical RAM.
 * @param {{ platform: string, getSystemMemoryInfo?: () => { swapFree?: number } }} [runtime]
 */
export function windowsCommitAvailable(runtime = process) {
  if (runtime.platform !== 'win32') return;
  try {
    const kb = runtime.getSystemMemoryInfo?.().swapFree;
    if (kb != null && Number.isFinite(kb) && kb >= 0) return kb * 1024;
  } catch { /* OS counters unavailable */ }
  return told;
}

/** @typedef {{ free: number, commit?: number }} Snapshot */
const snapshot = () => ({ free: freemem(), commit: windowsCommitAvailable() });

/** Less than this left is short: the next browser or encoder may not get what it asks for. */
const SHORT = 2 ** 30;
/** With this much left all along, what a program could not allocate was not for want of the computer's memory. */
const PLENTY = 4 * 2 ** 30;
/** A render that fails this long after memory was short may have failed for it: a page that can't go on says so only after a minute (host.mjs). */
const LATELY_MS = 90_000;

/**
 * Windows' memory while a render draws. It is only read, and a render never stopped for it: Windows grows its page file
 * as programs ask for more, and what can't be allocated fails by itself. `stats`: at the start and at its lowest, for
 * the exports log; `short`: whether it was short lately, which tells what a browser that ended, ended for; `plenty`:
 * whether both were read, and neither was ever near its end.
 * @param {{ read?: () => Snapshot }} [options]
 */
export function watchWindowsMemory({ read = snapshot } = {}) {
  const first = read();
  /** @type {{ freeMemoryAtStartBytes: number, minFreeMemoryBytes: number, commitAvailableAtStartBytes?: number, minCommitAvailableBytes?: number }} */
  const stats = { freeMemoryAtStartBytes: first.free, minFreeMemoryBytes: first.free };
  if (first.commit != null) stats.commitAvailableAtStartBytes = first.commit;
  let shortAt = -Infinity;
  /** @param {Snapshot} sample */
  const note = ({ free, commit }) => {
    stats.minFreeMemoryBytes = Math.min(stats.minFreeMemoryBytes, free);
    if (commit != null) stats.minCommitAvailableBytes = Math.min(stats.minCommitAvailableBytes ?? commit, commit);
    if (Math.min(free, commit ?? Infinity) < SHORT) shortAt = Date.now();
  };
  note(first);
  const timer = setInterval(() => note(read()), 500);
  timer.unref?.();
  const plenty = () => Math.min(stats.minFreeMemoryBytes, stats.minCommitAvailableBytes ?? 0) >= PLENTY;
  return { stats, short: () => Date.now() - shortAt < LATELY_MS, plenty, stop: () => clearInterval(timer) };
}
