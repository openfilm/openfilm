// @ts-check
import { OutputFolderError, prepareOutputFolder } from './output-access.mjs';
import { statfs } from 'node:fs/promises';
import { dirname } from 'node:path';
import { externalDestination, observeStage } from './export-volume.mjs';
import { storedZipBytes, zipFiles } from 'openfilm/kernel/server/zip';

/* Only the parent publishes the file. A blocked filesystem open can be stopped with this process. */
const disconnected = () => process.exit(1);
process.once('disconnect', disconnected);
process.once('message', async ({ out, entries }) => {
  /** @type {Awaited<ReturnType<typeof observeStage>> | undefined} */
  let monitor;
  let at = 0;
  let current = '';
  const send = (/** @type {Record<string, unknown>} */ message) => process.send?.(message);
  // Show the file if opening or reading it takes a while, without sending IPC per tiny entry.
  const timer = setInterval(() => { if (current) { send({ file: current }); current = ''; } }, 250);
  try {
    await prepareOutputFolder(dirname(out));
    if (process.platform === 'darwin') {
      const minimum = storedZipBytes(entries);
      const space = minimum > 0 ? await statfs(dirname(out)).catch(() => null) : null;
      if (space && space.bavail >= 0 && minimum > space.bavail * space.bsize) {
        throw Object.assign(new Error('Not enough space on the disk for the project ZIP'), { code: 'ENOSPC' });
      }
    }
    const destination = await externalDestination(dirname(out));
    if (destination) {
      send({ destination });
      monitor = await observeStage(out, destination, (stage) => send({ stage }));
    }
    await zipFiles(out, entries, undefined, (bytes) => {
      monitor?.sample();
      if (Date.now() - at < 200) return;
      at = Date.now();
      send({ bytes });
    }, (name) => { current = name; });
    send({ done: true });
  } catch (error) {
    const e = /** @type {NodeJS.ErrnoException} */ (error);
    send({ error: e.message, code: e.code, outputFolder: e instanceof OutputFolderError });
  } finally {
    await monitor?.close();
    clearInterval(timer);
    process.off('disconnect', disconnected);
    process.disconnect?.();
  }
});
