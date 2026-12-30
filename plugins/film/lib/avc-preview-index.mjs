// Metadata only. The player reads compressed windows from the same URL as
// its <video>, with the same media identity, permission checks and load pin.
import { createHash } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { presentationOrder } from 'openfilm/kernel/video-index';
import { avcSamples, sampleRevision } from './avc-samples.mjs';

const MAX_DOCUMENT = 2 * 1024 ** 2;
const MAX_CACHE = 6 * 1024 ** 2;

function describe(track, file, info) {
  const { samples, width, height, codec, description } = track;
  if (!track.limited709 || Math.min(width, height) < 2160 || Math.max(width, height) < 3840 ||
      samples.length < 30 || samples.length > 20_000 || description.length > 64 * 1024) return null;
  const order = Array.from(presentationOrder(samples));
  const packets = [];
  let start = 0, longest = 0;
  for (let i = 0; i < samples.length; i++) {
    const { key, pts, offset, size } = samples[i];
    if (key) start = i;
    if (i - start >= 512 || size > 12 * 1024 ** 2 || offset + size - samples[start].offset > 96 * 1024 ** 2) return null;
    longest = Math.max(longest, i - start + 1);
    packets.push({ key, pts, offset, size, start });
  }
  // A reordered picture crossing a sync boundary may need an earlier GOP.
  // Leave such streams and short-GOP proxies to the ordinary video element.
  if (longest < 30 || order.some((j, i) => packets[j].start !== packets[i].start || (packets[i].key && i !== j))) return null;
  // Exactly the digest stamped on HEAD and Range by folder-server.mjs.
  const identity = createHash('sha256').update(`${file}\0${info.size}\0${info.mtimeMs}\0${info.ctimeMs}\0${info.ino}`).digest('hex');
  const json = JSON.stringify({ avc: true, codec, description, width, height, rotation: 0, identity, bytes: info.size, order, packets });
  return Buffer.byteLength(json) <= MAX_DOCUMENT ? json : null;
}

// One bounded cache per folder. An abandoned cut never cancels another
// clip's lookup of the same file. A cancelled read retains its slot until done.
export function avcPreviewIndexes(load = avcSamples) {
  const cache = new Map(), pending = new Map();
  let retained = 0, active = 0;
  return async (file, signal) => {
    if (signal?.aborted || !/\.mp4$/i.test(file)) return null;
    const info = await stat(file);
    if (signal?.aborted || !info.isFile()) return null;
    const revision = sampleRevision(info), key = file + '\0' + revision;
    if (cache.has(key)) {
      const json = cache.get(key);
      cache.delete(key);
      cache.set(key, json);
      return json;
    }
    let task = pending.get(key);
    if (!task || task.stop.signal.aborted) {
      if (active >= 4) return null;
      active++;
      const stop = new AbortController();
      const done = (async () => {
        const track = await load(file, stop.signal);
        if (stop.signal.aborted || track.revision !== revision || sampleRevision(await stat(file)) !== revision) return null;
        if (stop.signal.aborted) return null;
        const json = describe(track, file, info);
        // The serialized document is ASCII. No source path or stat is sent.
        retained += json?.length ?? 0;
        cache.set(key, json);
        while (retained > MAX_CACHE || cache.size > 12) {
          const oldest = cache.keys().next().value;
          retained -= cache.get(oldest)?.length ?? 0;
          cache.delete(oldest);
        }
        return json;
      })().catch(() => null).finally(() => {
        active--;
        if (pending.get(key) === task) pending.delete(key);
      });
      task = { stop, done, readers: 0 };
      pending.set(key, task);
    }
    task.readers++;
    const ticket = Promise.withResolvers();
    const cancel = () => ticket.resolve(null);
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      task.done.then(ticket.resolve);
      return await ticket.promise;
    } finally {
      signal?.removeEventListener('abort', cancel);
      if (--task.readers === 0 && pending.get(key) === task) task.stop.abort();
    }
  };
}
