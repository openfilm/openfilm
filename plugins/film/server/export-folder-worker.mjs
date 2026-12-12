// Keep volume access cancellable while macOS waits for a privacy decision.
import { prepareOutputFolder } from './output-access.mjs';
import { opendir } from 'node:fs/promises';
import { dirname } from 'node:path';

const requested = process.argv[2];
let folder = requested;
const mount = process.argv[3];
try {
  for (;;) {
    try {
      const directory = await opendir(folder);
      try { await directory.read(); } finally { await directory.close(); }
      break;
    } catch (error) {
      if (error.code !== 'ENOENT' || folder === mount || folder === dirname(folder)) throw error;
      folder = dirname(folder); // a new export folder under an existing volume
    }
  }
  if (process.argv[4] === 'prepare') await prepareOutputFolder(requested);
} catch (error) {
  process.stderr.write(String(error.code || error.message));
  process.exitCode = 1;
}
