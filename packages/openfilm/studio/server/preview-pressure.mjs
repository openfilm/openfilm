// @ts-check
import { execFile } from 'node:child_process';
import { freemem, totalmem } from 'node:os';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** A Mac counts only unused pages in freemem(). Ask for the system's available share without
 * blocking Studio. On Windows also respect the remaining commit allowance (Electron, KiB).
 * @param {{platform: string, getSystemMemoryInfo?: () => {swapFree?: number}}} [runtime] */
export async function previewRoom(runtime = process) {
  if (runtime.platform === 'darwin') {
    const { stdout } = await run('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_level'], { timeout: 1500 });
    const percent = Number(stdout.trim());
    return stdout.trim() && percent >= 0 && percent <= 100 ? totalmem() * percent / 100 : undefined;
  }
  const free = freemem();
  if (runtime.platform === 'win32') {
    try {
      const kb = runtime.getSystemMemoryInfo?.().swapFree;
      if (kb != null && Number.isFinite(kb) && kb >= 0) return Math.min(free, kb * 1024);
    } catch { /* physical memory alone */ }
  }
  return free;
}

/** One sample across every open project. Retire previews below 1 GiB and wait for 2 GiB before
 * starting more work. A tab that released its viewer stays cold until the person returns to it.
 * @param {() => Promise<number | undefined>} [read] */
export function watchPreviewPressure(read = previewRoom) {
  /** @type {Set<(low: boolean) => void>} */
  const listeners = new Set();
  /** @type {NodeJS.Timeout | undefined} */
  let timer;
  let low = false;
  const check = async () => {
    const session = timer;
    const bytes = await read().catch(() => undefined);
    if (timer !== session || bytes == null) return;
    const next = bytes < (low ? 2 : 1) * 2 ** 30;
    if (next === low) return;
    low = next;
    for (const listener of listeners) listener(low);
  };
  return {
    low: () => low,
    /** @param {(low: boolean) => void} listener */
    subscribe(listener) {
      listeners.add(listener);
      if (low) listener(true);
      if (!timer) {
        timer = setInterval(check, 4000);
        timer.unref?.();
        void check();
      }
      return () => {
        listeners.delete(listener);
        if (!listeners.size) { clearInterval(timer); timer = undefined; low = false; }
      };
    },
  };
}

export const previewPressure = watchPreviewPressure();
