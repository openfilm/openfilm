/** Release tools only. Check the response body, including redirects, before retaining it. */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, open, unlink } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

function validateDigest({ file, size, sha256 }) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._+-]*$/.test(file ?? '') || !Number.isSafeInteger(size) || size < 1 ||
      !/^[0-9a-f]{64}$/.test(sha256 ?? '')) throw Error('Invalid source record for ' + file);
}

export function validateInput(item) {
  validateDigest(item);
  const { file, url } = item;
  const location = new URL(url);
  if (location.protocol !== 'https:' || location.username || location.password) throw Error('Invalid source URL for ' + file);
}

async function verifyStream(stream, { file, size, sha256 }, output) {
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const chunk of stream) {
    bytes += chunk.length;
    if (bytes > size) throw Error('Oversize source file: ' + file);
    hash.update(chunk);
    if (output) await output.writeFile(chunk);
  }
  if (bytes !== size || hash.digest('hex') !== sha256) throw Error('Source size or SHA-256 mismatch: ' + file);
}

export async function verifyStored(item, path) {
  validateDigest(item);
  if (item.url) validateInput(item);
  if (!(await lstat(path)).isFile()) throw Error('Expected an ordinary source file: ' + path);
  await verifyStream(createReadStream(path), item);
}

export async function verifyDownload(item, destination, request = fetch) {
  validateInput(item);
  for (let attempt = 1; ; attempt++) {
    let output;
    try {
      const response = await request(item.url, { signal: AbortSignal.timeout(item.size > 500_000_000 ? 1_800_000 : 180_000) });
      if (!response.ok || !response.body || !response.url.startsWith('https://')) {
        await response.body?.cancel();
        throw Error('Unexpected response (' + response.status + ')');
      }
      if (destination) output = await open(destination, 'wx');
      await verifyStream(response.body, item, output);
      await output?.close();
      return;
    } catch (error) {
      if (output) {
        await output.close();
        await unlink(destination);
      }
      if (attempt === 3 || error.code === 'EEXIST') {
        throw Error('Cannot verify ' + item.file + ': ' + error.message, { cause: error });
      }
      await delay(500 * attempt);
    }
  }
}
