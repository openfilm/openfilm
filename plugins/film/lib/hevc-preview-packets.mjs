// Each folder server retains only trusted sample locations and decode lists.
// The client selects a target packet by index, never byte offsets or sizes.
import { open, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { isAbsolute } from 'node:path';
import { sampleRevision } from './avc-samples.mjs';
import { hevcPreviewIndexes, SEEK_PAGE } from './hevc-preview-index.mjs';

const MAX_FILES = 12;
const MAX_PACKETS = 100_000;
const MAX_REQUESTS = 6;
const MAX_WAIT_MS = 12;
const MAX_BYTES = 12 * 1024 ** 2;
const MAX_SAMPLES = 120;
const MAX_READS = 8;
// Share the same 6 MiB envelope across the folder. An ordinary 4,000
// frame graph can exceed 512 KiB, but fits the desktop's 2 MiB limit.
const MAX_JSON = 6 * 1024 ** 2;
const MAX_DOCUMENT = 2 * 1024 ** 2;
const pageKey = (file, bucket) => bucket === undefined ? file : file + '\0' + bucket;

// Copy only numeric metadata. Mutating a published index or handing it
// to JSON serialization cannot change the host's validated read locations.
function compact(index, identity) {
  const { packets, revision } = index;
  if (
    typeof identity !== 'string' ||
    !identity ||
    identity.length > 128 ||
    typeof revision !== 'string' ||
    !revision ||
    revision.length > 256 ||
    !Array.isArray(packets) ||
    !packets.length ||
    packets.length > 65536
  )
    return null;
  const n = packets.length;
  const offsets = new Float64Array(n),
    sizes = new Uint32Array(n),
    positions = new Uint32Array(n + 1);
  let end = 8,
    total = 0;
  for (let i = 0; i < n; i++) {
    const { offset, size, seek } = packets[i];
    if (
      !Number.isSafeInteger(offset) ||
      offset < end ||
      !Number.isInteger(size) ||
      size < 7 ||
      size > MAX_BYTES ||
      offset + size > 16 * 1024 ** 3
    )
      return null;
    end = offset + size;
    offsets[i] = offset;
    sizes[i] = size;
    if (seek != null) {
      if (!Array.isArray(seek) || seek.length > 128 || (total += seek.length) > 65536) return null;
    }
    positions[i + 1] = total;
  }
  if (!total) return null;
  const steps = new Uint16Array(total);
  for (let i = 0; i < n; i++) {
    const { seek, start } = packets[i];
    if (!seek?.length) continue;
    if (seek.at(-1) !== i || seek[0] !== start || packets[start]?.key !== true) return null;
    let last = -1;
    for (let k = 0; k < seek.length; k++) {
      const j = seek[k];
      if (!Number.isInteger(j) || j <= last || j > i) return null;
      steps[positions[i] + k] = j;
      last = j;
    }
  }
  return { identity, revision, offsets, sizes, positions, steps, end };
}

// Merge exactly two trusted, sorted decode lists. Both must be populated
// and start at the same verified random access point. Never fill the gap
// between targets with packets that neither picture needs.
function pairedSteps(table, from, to, through) {
  const { steps, positions } = table;
  let second = positions[through];
  const end = positions[through + 1];
  if (second === end || end - second > MAX_SAMPLES || steps[from] !== steps[second]) return null;
  const merged = new Uint16Array(Math.min(MAX_SAMPLES, to - from + end - second));
  let count = 0;
  while (from < to || second < end) {
    if (count === MAX_SAMPLES) return null;
    const a = from < to ? steps[from] : Infinity;
    const b = second < end ? steps[second] : Infinity;
    merged[count++] = Math.min(a, b);
    if (a <= b) from++;
    if (b <= a) second++;
  }
  return merged.subarray(0, count);
}

async function gather(file, table, steps, from, to, len, signal) {
  const same = (info) => info.isFile() && info.size >= table.end && sampleRevision(info) === table.revision;
  if (!same(await stat(file))) return null;
  signal?.throwIfAborted();
  const fd = await open(file, 'r');
  try {
    if (!same(await fd.stat())) return null;
    signal?.throwIfAborted();
    // Write adjacent samples directly into their part of a single output.
    // A partial read or cancellation discards the whole buffer. Settle all
    // submitted reads before closing the handle or releasing the slot.
    const out = Buffer.allocUnsafeSlow(len);
    let cursor = from,
      written = 0,
      failed = false;
    const worker = async () => {
      while (cursor < to && !failed && !signal?.aborted) {
        const j = steps[cursor++],
          offset = table.offsets[j],
          dest = written;
        // Claim only consecutive bytes of this validated dependency list.
        // Never read through an omitted sample, padding or interleaved audio.
        let size = table.sizes[j];
        while (cursor < to && table.offsets[steps[cursor]] === offset + size) {
          size += table.sizes[steps[cursor++]];
        }
        written += size;
        try {
          const { bytesRead } = await fd.read(out, dest, size, offset);
          if (bytesRead !== size) failed = true;
        } catch {
          failed = true;
        }
      }
    };
    const reads = [];
    while (cursor < to && reads.length < MAX_READS) reads.push(worker());
    await Promise.all(reads);
    signal?.throwIfAborted();
    if (failed || written !== len) return null;
    // A replaced file can leave the open descriptor pointing to the old inode.
    const [opened, current] = await Promise.all([fd.stat(), stat(file)]);
    return same(opened) && same(current) ? out : null;
  } finally {
    await fd.close();
  }
}

export function previewPackets(build = hevcPreviewIndexes()) {
  const tables = new Map();
  const indexing = new Map();
  const queue = new Set();
  const documents = new Map();
  let count = 0,
    retained = 0,
    running = 0;
  function discard(key) {
    const doc = documents.get(key);
    if (doc) {
      retained -= doc.size;
      documents.delete(key);
    }
  }
  function forget(key) {
    discard(key);
    const table = tables.get(key);
    if (table) {
      count -= table.sizes.length;
      tables.delete(key);
    }
  }
  function touch(map, key) {
    if (map.has(key)) {
      const value = map.get(key);
      map.delete(key);
      map.set(key, value);
    }
  }
  function remember(file, index, identity) {
    const segment = index?.segment;
    const key = pageKey(file, segment?.bucket);
    forget(key);
    // A fallback catalog never grants packet access. Avoid allocating a
    // throwaway compact read table for up to 65,536 unproven rows.
    if (index?.paged) return false;
    if (typeof file !== 'string' || !isAbsolute(file) || !/\.(mov|mp4|m4v)$/i.test(file) || /^[\\/]{2}[?.][\\/]/.test(file))
      return false;
    let table;
    try {
      table = compact(index, identity);
    } catch {
      return false;
    }
    if (!table) return false;
    const first = segment?.first ?? 0;
    if (segment && (!Number.isInteger(first) || first < 0 || !Number.isInteger(segment.bucket) ||
        segment.bucket < 0 || segment.bucket % SEEK_PAGE || !Number.isInteger(segment.total) ||
        segment.total > 65536 || first + table.sizes.length > segment.total || table.sizes.length > 4096))
      return false;
    while (tables.size >= MAX_FILES || count + table.sizes.length > MAX_PACKETS) {
      forget(tables.keys().next().value);
    }
    tables.set(key, { ...table, first, file });
    count += table.sizes.length;
    return true;
  }
  async function describe(file, signal, frame) {
    signal?.throwIfAborted();
    if (frame !== undefined && (!Number.isInteger(frame) || frame < 0 || frame >= 65536)) return null;
    const before = await stat(file);
    signal?.throwIfAborted();
    if (!before.isFile()) return null;
    const version = sampleRevision(before);
    const full = documents.get(file);
    const key = frame === undefined || (full?.revision === version && !full.paged)
      ? file : pageKey(file, frame - frame % SEEK_PAGE);
    const saved = documents.get(key);
    if (saved?.revision === version) {
      if (frame !== undefined && frame >= saved.total) return null;
      touch(tables, key);
      touch(documents, key);
      return saved.json;
    }
    // Cuts and overlapping layers can request the same file together.
    // Each caller owns one subscription, never the shared builder.
    let task = indexing.get(key);
    if (!task || task.version !== version || task.stop.signal.aborted) {
      if (!task && indexing.size >= MAX_FILES) return null;
      task?.stop.abort();
      const stop = new AbortController();
      task = { stop, version, readers: 0 };
      indexing.set(key, task);
      task.done = (async () => {
        const index = await build(file, stop.signal, frame);
        if (!index || index.revision !== version) return null;
        const current = await stat(file);
        if (stop.signal.aborted || sampleRevision(current) !== version) return null;
        // Match the media id stamped on every range by folder-server.mjs.
        const identity = createHash('sha256').update(`${file}\0${current.size}\0${current.mtimeMs}\0${current.ctimeMs}\0${current.ino}`).digest('hex');
        const { revision, ...table } = index;
        const selective = remember(file, index, identity);
        const json = JSON.stringify({ ...table, identity, bytes: current.size, selective });
        const size = Buffer.byteLength(json);
        // A long-file catalog has no seek authority. Cache its timeline
        // independently, never as a packet table. Evicting only JSON must
        // not disrupt packet reads for a still-live graph.
        if ((selective || index.paged) && size <= MAX_DOCUMENT) {
          const savedKey = pageKey(file, index.segment?.bucket);
          discard(savedKey);
          while (retained + size > MAX_JSON || documents.size >= MAX_FILES)
            discard(documents.keys().next().value);
          documents.set(savedKey, {
            json, size, revision, paged: index.paged,
            total: index.segment?.total ?? index.packets.length,
          });
          retained += size;
        }
        return json;
      })().finally(() => {
        if (indexing.get(key) === task) indexing.delete(key);
      });
    }
    task.readers++;
    const ticket = Promise.withResolvers();
    const cancel = () => ticket.reject(signal.reason);
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      task.done.then(ticket.resolve, ticket.reject);
      const result = await ticket.promise;
      signal?.throwIfAborted();
      return result;
    } finally {
      signal?.removeEventListener('abort', cancel);
      if (--task.readers === 0 && indexing.get(key) === task) task.stop.abort();
    }
  }
  // A group that a drag gave up keeps its slots until its reads settle, a
  // few milliseconds. The next group waits that long for them. Turned away,
  // it would read a wider range of the original or have to come back.
  function slot(signal) {
    if (running < MAX_REQUESTS) {
      running++;
      return true;
    }
    if (queue.size >= MAX_REQUESTS) return false;
    return new Promise((resolve) => {
      const enter = (ok) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', give);
        queue.delete(enter);
        if (ok) running++;
        resolve(ok);
      };
      const give = () => enter(false);
      const timer = setTimeout(give, MAX_WAIT_MS);
      signal?.addEventListener('abort', give, { once: true });
      queue.add(enter);
    });
  }
  function leave() {
    running--;
    queue.values().next().value?.(true);
  }
  async function read(file, identity, i, signal, skip = 0, through) {
    signal?.throwIfAborted();
    if (!Number.isInteger(i) || i < 0 || i >= 65536 ||
        (through !== undefined && !Number.isInteger(through))) return null;
    // Overlap allows a lookahead or paired seek to straddle a bucket.
    // Never join separate proofs or use a caller-provided byte range.
    let key;
    for (const [candidate, t] of tables) {
      const j = i - t.first;
      if (t.file === file && t.identity === identity && j >= 0 && j < t.sizes.length &&
          t.positions[j] !== t.positions[j + 1] &&
          (through === undefined || through - t.first < t.sizes.length)) key = candidate;
    }
    if (key === undefined) return null;
    if (!(await slot(signal))) {
      signal?.throwIfAborted();
      return null;
    }
    try {
      return await checked(key, identity, i, signal, skip, through);
    } finally {
      leave();
    }
  }
  async function checked(key, identity, frame, signal, skip, through) {
    const table = tables.get(key);
    if (!table || table.identity !== identity) return null;
    const i = frame - table.first;
    if (through !== undefined) through -= table.first;
    if (
      !Number.isInteger(i) ||
      i < 0 ||
      i >= table.sizes.length
    )
      return null;
    let steps = table.steps,
      from = table.positions[i],
      to = table.positions[i + 1];
    // Only trim whole samples from the server's checked dependency list.
    // Never take byte offsets or a replacement list from the caller.
    if (from === to || to - from > MAX_SAMPLES ||
        !Number.isInteger(skip) || skip < 0 || skip >= to - from) return null;
    if (through !== undefined) {
      if (skip !== 0 || !Number.isInteger(through) || through <= i || through > i + 12 || through >= table.sizes.length) return null;
      steps = pairedSteps(table, from, to, through);
      if (!steps) return null;
      from = 0;
      to = steps.length;
    }
    let len = 0;
    for (let p = from; p < to; p++) {
      len += table.sizes[steps[p]];
      if (len > MAX_BYTES) return null;
    }
    touch(tables, key);
    touch(documents, key);
    try {
      for (let p = from; p < from + skip; p++) len -= table.sizes[steps[p]];
      const result = await gather(table.file, table, steps, from + skip, to, len, signal);
      signal?.throwIfAborted();
      return tables.get(key)?.identity === identity ? result : null;
    } catch {
      signal?.throwIfAborted();
      return null;
    }
  }
  return { remember, read, describe };
}
