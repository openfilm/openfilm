/** Which port Studio takes. Reads no Electron module, so `node --test` can use it. */

/**
 * `start` on the first of these ports that is free, or on any when none is.
 * @template T
 * @param {(number | null | undefined)[]} ports
 * @param {(port: number) => Promise<T>} start
 * @param {(line: string) => void} log
 */
export async function onFreePort(ports, start, log) {
  for (const port of new Set(ports)) {
    if (!port) continue;
    try { return await start(port); } catch (e) {
      if (e.code !== 'EADDRINUSE' && e.code !== 'EACCES') throw e;
      log(`port ${port} is taken; Studio takes another\n`);
    }
  }
  return start(0);
}
