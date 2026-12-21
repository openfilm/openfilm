// Each folder server retains only trusted sample locations and decode lists.
// The client selects a target packet by index, never byte offsets or sizes.
import { open, stat } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { sampleRevision } from './avc-samples.mjs';

const MAX_FILES = 12;
const MAX_PACKETS = 100_000;
const MAX_REQUESTS = 6;
const MAX_BYTES = 12 * 1024 ** 2;
const MAX_SAMPLES = 120;
const MAX_READS = 8;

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

async function gather(file, table, from, to, len, signal) {
  const same = (info) => info.isFile() && info.size >= table.end && sampleRevision(info) === table.revision;
  if (!same(await stat(file))) return null;
  signal?.throwIfAborted();
  const fd = await open(file, 'r');
  try {
    if (!same(await fd.stat())) return null;
    signal?.throwIfAborted();
    // Write each sample directly into its disjoint part of a single output.
    // A partial read or cancellation discards the whole buffer. Settle all
    // submitted reads before closing the handle or releasing the slot.
    const out = Buffer.allocUnsafeSlow(len);
    let cursor = from,
      written = 0,
      failed = false;
    const worker = async () => {
      while (cursor < to && !failed && !signal?.aborted) {
        const j = table.steps[cursor++],
          size = table.sizes[j],
          dest = written;
        written += size;
        try {
          const { bytesRead } = await fd.read(out, dest, size, table.offsets[j]);
          if (bytesRead !== size) failed = true;
        } catch {
          failed = true;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(to - from, MAX_READS) }, worker));
    signal?.throwIfAborted();
    if (failed || written !== len) return null;
    // A replaced file can leave the open descriptor pointing to the old inode.
    const [opened, current] = await Promise.all([fd.stat(), stat(file)]);
    return same(opened) && same(current) ? out : null;
  } finally {
    await fd.close();
  }
}

export function previewPackets() {
  const tables = new Map();
  let count = 0,
    running = 0;
  function forget(file) {
    const table = tables.get(file);
    if (table) {
      count -= table.sizes.length;
      tables.delete(file);
    }
  }
  function remember(file, index, identity) {
    forget(file);
    if (typeof file !== 'string' || !isAbsolute(file) || !/\.(mov|mp4|m4v)$/i.test(file) || /^[\\/]{2}[?.][\\/]/.test(file))
      return false;
    let table;
    try {
      table = compact(index, identity);
    } catch {
      return false;
    }
    if (!table) return false;
    while (tables.size >= MAX_FILES || count + table.sizes.length > MAX_PACKETS) {
      forget(tables.keys().next().value);
    }
    tables.set(file, table);
    count += table.sizes.length;
    return true;
  }
  async function read(file, identity, i, signal) {
    signal?.throwIfAborted();
    const table = tables.get(file);
    if (
      !table ||
      table.identity !== identity ||
      running >= MAX_REQUESTS ||
      !Number.isInteger(i) ||
      i < 0 ||
      i >= table.sizes.length
    )
      return null;
    const from = table.positions[i],
      to = table.positions[i + 1];
    if (from === to || to - from > MAX_SAMPLES) return null;
    let len = 0;
    for (let p = from; p < to; p++) {
      len += table.sizes[table.steps[p]];
      if (len > MAX_BYTES) return null;
    }
    tables.delete(file);
    tables.set(file, table);
    running++;
    try {
      const result = await gather(file, table, from, to, len, signal);
      signal?.throwIfAborted();
      return tables.get(file)?.identity === identity ? result : null;
    } catch {
      signal?.throwIfAborted();
      return null;
    } finally {
      running--;
    }
  }
  return { remember, read };
}
