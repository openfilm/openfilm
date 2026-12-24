// Only the desktop host can select the helper, the destination process or
// a texture handle. The project frame supplies local track IDs and ordinals.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { Agent, get } from "node:http";
import { freemem } from "node:os";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";

const MAX = 12 * 1024 ** 2;
const WINDOW = 4 * 1024 ** 2;
// A six-camera seek must wait for its slowest HTTP range. A small window
// often drops the first reference of the previous GOP just before a turn.
// Retain up to one full input budget per camera while seeking, only when
// there is RAM to spare. Never read ahead or retain a full HTTP response.
function seekBudget(tables, tracks, stream) {
  if (!stream && tracks.length >= 3 &&
      Math.min(freemem(), process.availableMemory?.() ?? Infinity) >= 2 * 1024 ** 3)
    return MAX;
  // Release the extra capacity on playback and under pressure, including
  // any cameras no longer participating in this cut.
  for (const table of tables.values())
    while (table.held > WINDOW) evictSample(table, false);
  return WINDOW;
}
const CONTINUOUS_US = 350_000; // Same forward continuity window as the Film stage.
const HEADER = Symbol("packet header");
const LAST_USE = Symbol("last dependent presentation rank");
const HLG = {
  matrix: "bt2020-ncl",
  primaries: "bt2020",
  range: "limited",
  transfer: "hlg",
};
const RGB_HLG = { ...HLG, matrix: "rgb", range: "full" };

// Layers are in paint order. Element 60 selects a texture in batch order.
export function validScene(tracks, scene, stream) {
  if (scene === undefined && stream === undefined) return true;
  if (stream !== undefined && (!Number.isInteger(stream) || stream < 1 || stream > 0x7fffffff))
    return false;
  if (tracks.length < 3 || tracks.length > 6) return false;
  const refs = tracks[0].refs?.length ?? 0;
  if (!tracks.every(t => (t.refs?.length ?? 0) === refs)) return false;
  if (scene === undefined) return refs <= 1;
  if (!Array.isArray(scene) || scene.length !== tracks.length) return false;
  const seen = new Set();
  for (const row of scene) {
    if (!Array.isArray(row) || row.length !== 64) return false;
    for (const v of row) if (!Number.isFinite(v) || !Number.isFinite(Math.fround(v))) return false;
    const lane = row[60];
    if (!Number.isInteger(lane) || lane < 0 || lane >= tracks.length || seen.has(lane)) return false;
    seen.add(lane);
  }
  return true;
}
function layers(scene) {
  const buf = Buffer.alloc(scene.length * 64 * 4);
  let pos = 0;
  for (const row of scene) for (const x of row) pos = buf.writeFloatLE(x, pos);
  return buf;
}
function check(ok) {
  if (!ok) throw Error("Native HEVC preview unavailable");
}
function header(id, n) {
  const buf = Buffer.alloc(12);
  buf.write("OFP1");
  buf.writeUInt32LE(id, 4);
  buf.writeUInt32LE(n, 8);
  return buf;
}
// Only loopback HTTP is admitted by the bridge. Use a bounded pool of idle
// sockets and keep compressed response chunks as Buffers all the way to
// writev. http.get never follows a redirect or decodes a response body.
const agent = new Agent({ keepAlive: true, maxFreeSockets: 6, timeout: 4000 });
async function body(url, signal, limit, exact, allowEmpty = false, range) {
  return new Promise((resolve, reject) => {
    const headers = { "Cache-Control": "no-store", "Accept-Encoding": "identity" };
    const head = range && !range.span;
    if (range?.span) headers.Range = "bytes=" + range.span;
    get(url, { signal, headers, agent, method: head ? "HEAD" : "GET" }, (r) => {
      r.once("error", reject);
      if (r.statusCode === 204 && allowEmpty) {
        r.resume();
        return resolve(null);
      }
      const length = r.headers["content-length"];
      const size = Number(length);
      function invalid() {
        reject(Error("Unverified HEVC response"));
        r.destroy();
      }
      if (head) {
        if (r.statusCode !== 200 || r.headers["x-openfilm-media-id"] !== range.identity ||
            (length !== undefined && size !== range.bytes)) return invalid();
        r.once("data", invalid);
        r.once("end", () => r.complete ? resolve([]) : invalid());
        r.resume();
        return;
      }
      if (
        r.statusCode !== (range ? 206 : 200) ||
        (range && (r.headers["x-openfilm-media-id"] !== range.identity ||
          r.headers["content-range"] !== "bytes " + range.span + "/" + range.bytes)) ||
        (length !== undefined && !(size > 0 && size <= limit)) ||
        (exact != null && size !== exact)
      ) return invalid();
      const chunks = [];
      let total = 0;
      r.on("data", chunk => {
        total += chunk.length;
        if (total > limit) return invalid();
        chunks.push(chunk);
      });
      r.once("end", () => {
        if (!r.complete || total <= 0 || (length !== undefined && total !== size)) return invalid();
        resolve(chunks);
      });
    }).once("error", reject);
  });
}

// The packed reader has six slots, and waits a few milliseconds for those
// a cancelled group still holds. Only a 204 allows a second attempt.
// Prefer the independently revision-checked original if this one plan
// fits. Malformed bodies and transport errors always fail closed.
async function packedRead(route, signal, length, canRange) {
  const parts = await body(route, signal, length, length, true);
  if (parts) return compressed(parts);
  signal.throwIfAborted();
  if (canRange) return null;
  await delay(8, undefined, { signal });
  return compressed(await body(route, signal, length, length));
}

// Samples are monotonic within a response. Skip interleaved audio without
// flattening the whole HTTP range or keeping audio, padding or gaps.
function compressed(parts) {
  let j = 0, offset = 0;
  return (buffers, start, length) => {
    const end = start + length;
    while (start < end) {
      const chunk = parts[j];
      const next = offset + chunk.length;
      if (start < next) {
        buffers.push(chunk.subarray(start - offset, Math.min(next,end) - offset));
        start = Math.min(next, end);
      }
      if (start >= next) { j++; offset = next; }
    }
  };
}
function sampleHeader(p) {
  if (p[HEADER]) return p[HEADER];
  const part = Buffer.allocUnsafe(12);
  part.writeBigInt64LE(BigInt(p.pts));
  part.writeUInt32LE(p.size, 8);
  return p[HEADER] = part;
}

// A random seek often reuses the key and early reference pictures of a
// previous GOP. Count their uses once per revision, using only the verified
// index. Missing or oversized dependency graphs keep ordinary LRU eviction.
function referenceCounts(packets) {
  const counts = new Map();
  let budget = 65536;
  for (const [i, p] of packets.entries()) {
    if (!Array.isArray(p?.seek) || p.seek.at(-1) !== i ||
        p.seek.length > 128 || (budget -= p.seek.length) < 0) return null;
    for (const index of p.seek) {
      if (!Number.isInteger(index) || index < 0 || index > i) return null;
      const ref = packets[index];
      counts.set(ref, (counts.get(ref) ?? 0) + 1);
    }
  }
  return counts;
}

function evictSample(table, jump) {
  const window = table.window;
  let victim = window.keys().next().value;
  if (jump) {
    if (table.uses === undefined) table.uses = referenceCounts(table.packets);
    // Protect the newest fifth against immediate reversals. Limit work
    // even for thousands of tiny packets, breaking ties in LRU order.
    if (table.uses) {
      let remaining = Math.min(64, Math.floor(window.size * 0.8));
      for (const p of window.keys()) {
        if (remaining-- <= 0 || table.uses.get(victim) <= 1) break;
        if (table.uses.get(p) < table.uses.get(victim)) victim = p;
      }
    }
  }
  window.delete(victim);
  table.held -= victim.size;
}

// Per verified table, keyed by the exact packet object. Keep only payloads
// used by the decoder. Six tables at most, discarded on idle or revision
// change. Own each sample's storage so a slice cannot pin a larger response.
function emitSample(table, buffers, p, hit, append, offset, jump) {
  buffers.push(sampleHeader(p));
  if (!hit) {
    const first = buffers.length;
    append(buffers, offset, p.size);
    if (p.size > WINDOW) return;
    const part = buffers[first];
    if (part.length === p.size && part.buffer.byteLength === p.size) hit = part;
    else {
      hit = Buffer.allocUnsafeSlow(p.size);
      let at = 0;
      for (let i = first; i < buffers.length; i++) at += buffers[i].copy(hit, at);
      check(at === p.size);
    }
    buffers.length = first;
  }
  buffers.push(hit);
  const window = table.window;
  if (!window.delete(p)) table.held += p.size;
  window.set(p, hit);
  while (table.held > table.budget) evictSample(table, jump);
}

// Snapshot hits before awaiting I/O. A concurrent lane using the same
// source may evict them, but cannot change these immutable bytes.
function missing(samples, hits) {
  let lo, end, left, right, gap = 0;
  for (let i = 0; i < samples.length; i++) {
    if (hits[i]) continue;
    const p = samples[i];
    lo ??= p.offset;
    if (end != null && p.offset - end > gap) {
      gap = p.offset - end;
      left = end;
      right = p.offset;
    }
    end = p.offset + p.size;
  }
  // An empty tail or full hit still requires a fresh media revision check.
  return { lo: lo ?? 0, end: end ?? 0, gap, left, right };
}

async function originalRange(of, base, table, signal, lo, end) {
  const { bytes, identity } = table;
  const url = new URL(of, base);
  check(url.origin === base.origin && url.pathname === of && !url.search && !url.hash);
  // On a full hit the folder server can verify the same media identity
  // (including file size) from stat without opening six one-byte streams.
  if (lo === 0 && end === 0) {
    await body(url, signal, 0, 0, false, { bytes, identity });
    return;
  }
  check(Number.isSafeInteger(lo) && Number.isSafeInteger(end) && lo >= 0 &&
    end > lo && end <= bytes && end - lo <= MAX);
  return compressed(await body(url, signal, end - lo, end - lo, false, {
    span: lo + "-" + (end - 1), bytes, identity,
  }));
}

function packetRoute(base, { of, identity, index }) {
  const route = new URL("__film/hevc-packets", base);
  route.searchParams.set("of", of);
  route.searchParams.set("identity", identity);
  route.searchParams.set("frame", String(index));
  return route;
}

// On a reversal many requested outputs are dependencies of another one.
// Cover just the absent samples with one checked seek, or the union of
// two nearby seeks accepted by the packed endpoint. Never send ordinals
// or offsets as a custom list. A resident suffix may include the target.
function packedWindow(packets, ids, hits, budget) {
  const absent = ids.filter((_, j) => !hits[j]);
  const tail = absent.at(-1);
  let list = packets[tail].seek;
  if (!Array.isArray(list) || list.at(-1) !== tail || list.length > 120) return;
  const other = absent.findLast(i => !list.includes(i));
  let skip = 0;
  if (other === undefined) {
    skip = list.indexOf(absent[0]);
  } else {
    const second = packets[other].seek;
    if (tail - other > 12 || !Array.isArray(second) || second.length > 120 ||
        second.at(-1) !== other || second[0] !== list[0]) return;
    list = [...new Set([...list, ...second])].sort((a, b) => a - b);
    if (!absent.every(i => list.includes(i))) return;
  }
  // The reply may include hits in the interior of a chain. Account for
  // every transmitted byte but append only misses, in original AU order.
  const positions = new Map();
  let length = 0;
  for (let j = skip; j < list.length; j++) {
    const i = list[j];
    if (!ids.includes(i) || (j && list[j - 1] >= i)) return;
    const p = packets[i];
    positions.set(p.offset, length);
    length += p.size;
    if (length > budget) return;
  }
  return { index: other ?? tail, through: other === undefined ? undefined : tail, skip, positions, length };
}

// Preserve the indexed wire even when the original contains large gaps.
// A union spanning two RAPs can still use at most two verified ranges.
async function indexedRead(info, base, table, signal, samples, hits, ids) {
  const { lo, end, gap, left, right } = missing(samples, hits);
  const span = end - lo;
  const threshold = 512 * 1024;
  const split = ids && gap >= threshold && gap * 3 >= span;
  if (ids && span > threshold) {
    const plan = packedWindow(table.packets, ids, hits, span - (split ? gap : threshold));
    if (plan) {
      const { index, through, skip, positions, length } = plan;
      const route = packetRoute(base, { ...info, index: index + table.first });
      if (skip) route.searchParams.set("skip", String(skip));
      if (through !== undefined) route.searchParams.set("through", String(through + table.first));
      const append = await packedRead(route, signal, length, true);
      if (append) return (buffers, offset, size) => append(buffers, positions.get(offset), size);
    }
  }
  if (split) {
    const [a, b] = await Promise.all([
      originalRange(info.of, base, table, signal, lo, left),
      originalRange(info.of, base, table, signal, right, end),
    ]);
    return (buffers, offset, size) => offset < left
      ? a(buffers, offset - lo, size)
      : b(buffers, offset - right, size);
  }
  const append = await originalRange(info.of, base, table, signal, lo, end);
  return (buffers, offset, size) => append(buffers, offset - lo, size);
}

// The verified seek graph already includes transitive dependencies. Walk in
// presentation order so a B-frame needed even far beyond the initial window
// keeps every one of its references. An incomplete graph disables pruning.
function lastUses({ packets, order }) {
  const last = new Int16Array(packets.length).fill(-1);
  let key = -1, time = -1;
  for (let rank = 0; rank < order.length; rank++) {
    const i = order[rank], p = packets[i];
    if (!Number.isInteger(i) || !Number.isSafeInteger(p?.pts) || p.pts <= time) return null;
    time = p.pts;
    if (p.key) key = i;
    const list = p.seek;
    if (!Array.isArray(list) || list.length > 128 || list[0] !== key || list.at(-1) !== i ||
        (p.start !== undefined && p.start !== key)) return null;
    let previous = -1;
    for (const j of list) {
      if (!Number.isInteger(j) || j <= previous || j > i) return null;
      last[j] = rank;
      previous = j;
    }
  }
  return last;
}

function startupSamples(table, samples, start, target, at) {
  // CRA leading pictures can put a second key in this decode interval.
  // Keep the original interval whenever it crosses a GOP boundary.
  if (target <= start + 1) return samples;
  for (let i = start + 1; i <= target; i++) if (table.packets[i].key) return samples;
  if (table[LAST_USE] === undefined) table[LAST_USE] = lastUses(table);
  const last = table[LAST_USE];
  if (!last) return samples;
  // The RAP is the first input carrying hvcC. Never remove it, the target
  // itself, leading pictures assigned to the prior GOP or any input
  // at/after the target in decode order.
  return samples.filter((p, offset) =>
    !offset || start + offset >= target || p.seek[0] !== start || last[start + offset] >= at);
}

// An ascending burst can leave the MFT reference pictures live. Feed
// at most two later access units to cover the usual display reordering.
// This is a hint only. A driver needing more data drains the original
// batch and the next request still has a complete independent seek.
function lookahead(packets, ids, lastPts, key) {
  let remaining = 2;
  for (const i of ids) if (packets[i].pts > lastPts) remaining--;
  const end = ids.at(-1), start = packets[ids[0]].offset;
  if (remaining <= 0 || ids.length + remaining > 120) return;
  const added = [];
  for (let j = end + 1; j <= end + 8; j++) {
    const p = packets[j];
    if (!p || !Array.isArray(p.seek) || p.seek.length > 120 ||
        p.offset + p.size - start > MAX) return;
    // An open GOP may need its CRA before the last B pictures of the
    // preceding group. Only carry it when a leading picture proves this
    // dependency, and never extend again across a second boundary.
    if (p.key) {
      const leading = packets[j + 1];
      if (key !== ids[0] || p.seek.length !== 1 || p.seek[0] !== j ||
          !Array.isArray(leading?.seek) || leading.seek[0] !== key ||
          leading.pts >= p.pts || !leading.seek.includes(j)) return;
    } else if (p.seek[0] !== key) return;
    if (p.pts <= lastPts || p.seek.at(-1) !== j ||
        !p.seek.every((k, i) => (!i || k > p.seek[i - 1]) &&
          (k === j || ids.includes(k) || added.includes(k)))) continue;
    added.push(j);
    if (added.length === remaining) { ids.push(...added); return; }
  }
}

// A playback cursor has two independent positions. B-pictures can advance
// display order without advancing the sample range already fed to the codec.
async function rangePackets(info, base, table, requested, previous, signal, stream) {
  const { packets, order, bytes, identity, config } = table;
  check(Number.isSafeInteger(bytes) && bytes > 0);
  if (stream) check(Array.isArray(order) && order.length === packets.length);
  const at = previous ? previous.display : stream ? order.indexOf(info.index) : 0;
  const pictures = requested.map((i, slot) => {
    if (stream) check(at >= 0 && order[at + slot] === i);
    const pts = packets[i].pts;
    check(Number.isSafeInteger(pts) && pts >= 0 && (!stream || !slot || pts > packets[requested[slot - 1]].pts));
    return { slot, pts, rotation: table.rotation };
  });
  let samples, cursor, sparse, sorted;
  if (stream) {
    const start = previous ? previous.next : packets[info.index].seek[0];
    const next = Math.max(start, Math.min(packets.length, Math.max(...requested) + 9));
    check(Number.isInteger(start) && start >= 0 && start <= packets.length &&
      next - start <= 120 && (previous || Math.min(...requested) >= start));
    samples = packets.slice(start, next);
    if (!previous) samples = startupSamples(table, samples, start, info.index, at);
    cursor = { of: info.of, identity, first: table.first, next, display: at + requested.length };
  } else {
    // Adjacent drag targets may run backwards. Decode the union of their
    // proven dependencies once, retaining requested presentation order.
    const key = packets[info.index].seek[0], ids = new Map();
    const forward = pictures.every(({ pts }, i) => !i || pts > pictures[i - 1].pts);
    const backward = pictures.every(({ pts }, i) => !i || pts < pictures[i - 1].pts);
    let boundary = key;
    for (const [slot, i] of requested.entries()) {
      const plan = packets[i].seek;
      check(Array.isArray(plan) && plan.length <= 120 && plan.at(-1) === i);
      const next = plan[0];
      if (next !== boundary) {
        // Validate the transition independently of the editor. A CRA can
        // already be part of the dependencies of earlier leading pictures.
        const lo = Math.min(key, next), hi = Math.max(key, next);
        check(boundary === key && Number.isInteger(next) &&
          ((forward && next > key) || (backward && next < key)) &&
          lo >= 0 && hi - lo <= 120 && [lo, hi].every(i =>
            packets[i]?.key && packets[i].seek?.length === 1 && packets[i].seek[0] === i) &&
          !packets.slice(lo + 1, hi).some(p => !p || p.key));
        boundary = next;
      }
      let last = boundary - 1;
      for (const j of plan) {
        check(Number.isInteger(j) && j > last && j <= i);
        ids.set(j, (ids.get(j) ?? 0) | (1 << slot));
        last = j;
      }
      check(ids.size <= 120);
    }
    sorted = [...ids.keys()].sort((a, b) => a - b);
    if (/^[0-9a-f]{64}$/.test(identity)) {
      if (forward && pictures.length > 3) lookahead(packets, sorted, pictures.at(-1).pts, boundary);
      sparse = Buffer.alloc(32 + 3 * sorted.length);
      sparse.write(table.source, 0, 32, "hex");
      // A bit per output records the complete dependency union in decode
      // order, even on reversal. Only unrequested lookahead has no owner.
      sorted.forEach((id, i) => {
        sparse.writeUInt16LE(id, 32 + i * 2);
        sparse[32 + 2 * sorted.length + i] = ids.get(id) ?? 0;
      });
    }
    samples = sorted.map(i => packets[i]);
  }
  const start = samples[0]?.offset ?? 0;
  let limit = start;
  for (const p of samples) {
    check(Number.isSafeInteger(p.offset) && p.offset >= limit && p.offset >= 0 &&
      Number.isSafeInteger(p.size) && p.size > 0 && p.offset + p.size <= bytes &&
      Number.isSafeInteger(p.pts) && p.pts >= 0);
    limit = p.offset + p.size;
  }
  check(limit - start <= MAX);
  const hits = samples.map(p => table.window.get(p));
  const append = await indexedRead(info, base, table, signal, samples, hits, sorted);
  signal.throwIfAborted();
  const offset = stream ? 4 : 0;
  const setup = Buffer.alloc(offset + 12 + 8 * pictures.length);
  if (stream) setup.writeUInt32LE((previous ? 0 : 1) | (cursor.next === packets.length ? 2 : 0));
  // Indexed bursts carry a source revision, ordinals and per-packet
  // dependency masks. Streams have no index and no dependency masks.
  setup.writeUInt32LE((sparse ? 0xc0000000 : 0) + pictures.length, offset);
  for (const { slot, pts } of pictures) setup.writeBigInt64LE(BigInt(pts), offset + 4 + 8 * slot);
  setup.writeUInt32LE(config.length, setup.length - 8);
  setup.writeUInt32LE(samples.length, setup.length - 4);
  const buffers = sparse ? [setup, sparse, config] : [setup, config];
  const jump = !stream && Math.abs(pictures[0].pts - table.lastPts) > CONTINUOUS_US;
  for (const [i, p] of samples.entries()) emitSample(table, buffers, p, hits[i], append, p.offset, jump);
  table.lastPts = (stream ? pictures.at(-1) : pictures[0]).pts;
  return { buffers, pictures, cursor, indexed: !!sparse };
}

function covers(table, { identity, index, refs = [] }) {
  return table?.identity === identity && (!table.segment ||
    (Array.isArray(refs) && refs.length <= 7 &&
      [index, ...refs].every(i => table.packets[i - table.first]?.seek)));
}

function checkTrack(info, drag) {
  const { of, identity, index: frame, refs = [] } = info;
  check(
    typeof of === "string" &&
      of.length <= 4096 &&
      typeof identity === "string" &&
      identity.length > 0 &&
      identity.length <= 128 &&
      Number.isInteger(frame) &&
      frame >= 0 && frame < 65536
  );
  check(
    Array.isArray(refs) &&
      refs.length <= (drag ? 7 : 2) &&
      new Set(refs).size === refs.length &&
      refs.every(i => Number.isInteger(i) && i >= 0 && i < 65536 && i !== frame)
  );
}

// Neighboring proofs overlap by at least a GOP boundary. Carry only owned
// compressed bytes at the same global ordinal, not a seek list, native
// source identity or stream cursor. Each read still verifies the revision.
function retainOverlap(table, prior, budget) {
  if (!prior?.segment || !prior.window.size || !table.segment || table.identity !== prior.identity ||
      table.segment.total !== prior.segment.total || table.bytes !== prior.bytes ||
      !Number.isSafeInteger(table.bytes) || !table.config.equals(prior.config)) return;
  const first = Math.max(table.first, prior.first);
  const end = Math.min(table.first + table.packets.length, prior.first + prior.packets.length);
  for (let i = first; i < end; i++) {
    const old = prior.packets[i - prior.first], p = table.packets[i - table.first];
    const bytes = prior.window.get(old);
    if (!bytes || !p || !Number.isSafeInteger(p.offset) || p.offset < 0 || p.offset + p.size > table.bytes ||
        p.offset !== old.offset || p.pts !== old.pts || p.size !== bytes.length) continue;
    table.window.set(p, bytes);
    table.held += bytes.length;
  }
  while (table.held > budget) evictSample(table, false);
}

// Only keep the metadata of the last normal-sized page. In particular,
// never keep a previous window of compressed bytes, a decoder cursor or
// a chain of older pages. Each hit still needs a checked range/HEAD.
function priorGraph(table, current) {
  if (!table?.segment || !current.segment || table.identity !== current.identity ||
      table.bytes !== current.bytes || table.segment.total !== current.segment.total ||
      table.packets.length > 1024 || current.packets.length > 1024 ||
      !table.config.equals(current.config)) return;
  const { identity, bytes, segment, first, packets, order, rotation, source, config } = table;
  return { identity, bytes, segment, first, packets, order, rotation, source, config };
}

async function packets(info, base, cache, signal, stream, previous, drag, budget) {
  const { of, identity, index: frame, refs = [] } = info;
  let table = cache.get(of);
  if (covers(table, info)) {
    // All live cameras touch their entries before the first cold fetch
    // completes. Replacing a single track must not evict the other five.
    cache.delete(of);
    cache.set(of, table);
  } else if (table?.prior && covers(table.prior, info)) {
    const prior = table;
    table = { ...prior.prior, window: new Map(), held: 0 };
    table.prior = priorGraph(prior, table);
    retainOverlap(table, prior, budget);
    cache.delete(of);
    cache.set(of, table);
  } else {
    const prior = table;
    const url = new URL("__film/hevc-index", base);
    url.searchParams.set("of", of);
    url.searchParams.set("frame", String(frame));
    table = JSON.parse(Buffer.concat(await body(url, signal, 2 << 20)).toString());
    signal.throwIfAborted();
    check(
      table.selective &&
        table.identity === identity &&
        table.width === 3840 &&
        table.height === 2160 &&
        [0, 90, 180, 270].includes(table.rotation) &&
        table.packets?.length <= 4096
    );
    // Only HTTP uses global packet IDs. The v1 Windows helper accepts
    // ordinals 0..4095. Scope its retained sparse state to this exact
    // revision and decode origin, never to the local number alone.
    table.first = table.segment?.first ?? 0;
    if (table.segment) {
      const { first, total } = table.segment;
      check(Number.isInteger(first) && first >= 0 && Number.isInteger(total) &&
        total > 4096 && total <= 65536 && first + table.packets.length <= total &&
        first <= frame && frame < first + table.packets.length);
    }
    table.source = table.segment
      ? createHash("sha256").update(identity + "\0" + table.first).digest("hex")
      : identity;
    table.config = Buffer.from(table.description, "base64");
    check(table.config.length >= 23 && table.config.length <= 65536);
    table.window = new Map();
    table.held = 0;
    table.lastPts = table.uses = undefined;
    table.prior = priorGraph(prior, table);
    retainOverlap(table, prior, budget);
    // Replacing a page should promote this camera just like a cache hit.
    cache.delete(of);
    if (cache.size >= 6) cache.delete(cache.keys().next().value);
    cache.set(of, table);
  }
  table.budget = budget;
  const index = frame - table.first;
  let list = table.packets[index]?.seek;
  check(
    Array.isArray(list) &&
      list.length &&
      list.length <= 120 &&
      list.at(-1) === index &&
      table.packets[list[0]].key
  );
  const { config } = table;
  const requested = [index, ...refs.map(i => i - table.first)];
  if (stream || drag) {
    // Never continue an MFT cursor at the same local ordinal of a
    // different page. A new page starts with its own verified RAP.
    check(!previous || previous.first === table.first);
    return rangePackets({ ...info, index }, base, table, requested, previous, signal, stream);
  }
  const through = Math.max(...requested);
  if (through !== index) {
    const extra = table.packets[through]?.seek;
    check(
      through - index <= 12 &&
        extra?.[0] === list[0] &&
        extra.at(-1) === through
    );
    list = [...new Set([...list, ...extra])].sort((a, b) => a - b);
    check(list.length <= 120);
  }
  // Rust drains the final access unit first in the reply. Map its slot
  // back to the editor's order when a reference follows the target.
  const wire = [through, ...requested.filter((i) => i !== through)];
  const setup = Buffer.alloc(8);
  setup.writeUInt32LE(config.length);
  setup.writeUInt32LE(list.length, 4);
  wire.slice(1).forEach((i, k) => {
    check(list.includes(i));
    setup[6 + k] = list.indexOf(i) + 1;
  });
  const samples = list.map((i) => table.packets[i]);
  let length = 0;
  for (const p of samples) {
    check(
      Number.isSafeInteger(p.pts) &&
        p.pts >= 0 &&
        Number.isInteger(p.size) &&
        p.size > 0
    );
    length += p.size;
  }
  check(length <= MAX);
  const route = packetRoute(base, info);
  // Keep the host's packed endpoint for cold and sparse seeks, including
  // its validation of paired plans. A contiguous uncached suffix can
  // bypass that queue without transferring any additional bytes.
  const hits = samples.map(p => table.window.get(p));
  let skip = 0;
  if (through !== index) route.searchParams.set("through", String(through + table.first));
  else {
    while (skip < list.length - 1 && hits[skip]) {
      length -= samples[skip].size;
      skip++;
    }
    if (skip) route.searchParams.set("skip", String(skip));
  }
  let append, span;
  if (Number.isSafeInteger(table.bytes) && table.bytes > 0 &&
      samples.every((p, i) => Number.isSafeInteger(p.offset) && p.offset >= 0 &&
        p.offset + p.size <= table.bytes && (!i || p.offset >= samples[i-1].offset + samples[i-1].size))) {
    span = missing(samples, hits);
  }
  const width = span ? span.end - span.lo : Infinity;
  const bounded = through === index && span &&
    samples.at(-1).offset + samples.at(-1).size - samples[0].offset <= MAX;
  const direct = hits.some(Boolean) && (width < length || (bounded && width === length));
  if (!direct) append = await packedRead(route, signal, length, bounded);
  const useRange = !append;
  if (useRange) append = await originalRange(of, base, table, signal, span.lo, span.end);
  signal.throwIfAborted();
  const buffers = [setup, config];
  const jump = Math.abs(table.packets[index].pts - table.lastPts) > CONTINUOUS_US;
  let pos = 0;
  for (const [j, p] of samples.entries()) {
    emitSample(table, buffers, p, hits[j], append, useRange ? p.offset - span.lo : pos, jump);
    if (j >= skip) pos += p.size;
  }
  table.lastPts = table.packets[index].pts;
  return {
    buffers,
    pictures: wire.map((i) => ({
      slot: requested.indexOf(i),
      pts: table.packets[i].pts,
      rotation: table.rotation,
    })),
  };
}

// Keep these in sync with preview/src/input.rs and Stage::render. Only
// Electron's last-reference callback returns a slot to the native helper.
const SURFACE_SLOTS = 6 * 3 * 3;
const COMPOSITE_SLOTS = 18;
// Both outputs are 3840x2160. Use bytes per pixel as the common unit:
// P010 has a 16-bit Y plane and a half-resolution interleaved UV plane,
// RGBA16F has four 16-bit channels. During a handoff, cap speculative
// leases at the payload of a full P010 pool (~1.25 GiB). Only count
// outputs still owned by Electron, never infer available VRAM from RAM.
const P010 = 3, RGBA16F = 8;
const LEASE_BUDGET = SURFACE_SLOTS * P010;
function validOutput(picture, handle, pts) {
  return /^[1-9]\d{0,19}$/.test(handle) && BigInt(handle) < (1n << 64n) &&
    pts === String(picture.pts);
}
// Both a previous native reply and a renderer transfer can finish after
// their caller has been superseded. Their own cleanup must still run.
async function untilAborted(promise, signal) {
  const waiting = Promise.withResolvers();
  const cancel = () => waiting.reject(signal.reason);
  if (signal.aborted) cancel();
  else signal.addEventListener("abort", cancel, { once: true });
  try { await Promise.race([promise, waiting.promise]); }
  finally { signal.removeEventListener("abort", cancel); }
}
function helper(executable) {
  const child = spawn(executable, [String(process.pid)], {
    windowsHide: true,
    stdio: ["pipe", "pipe", "ignore"],
  });
  let pending = null,
    closed = false,
    serial = 0;
  const leases = new Map();
  let inUse = 0, composed = 0, released = 0, waiter;
  const replies = createInterface({ input: child.stdout, crlfDelay: Infinity });
  function close() {
    if (closed) return;
    closed = true;
    waiter?.stop(Error("HEVC decoder stopped"));
    leases.clear();
    if (pending) {
      pending.finish();
      pending.reject(Error("HEVC decoder stopped"));
      pending = null;
    }
    child.stdin.end();
    if (child.exitCode == null) {
      const grace = setTimeout(() => {
        if (child.exitCode == null) child.kill();
      }, 2500);
      grace.unref();
      child.once("exit", () => clearTimeout(grace));
    }
  }
  child.on("error", close);
  child.on("exit", close);
  child.stdin.on("error", close);
  child.stdout.on("error", close);
  // Grant only newly published ordinals. An early target can have already
  // been returned to Rust by the time the rest of the batch arrives.
  function grant(item, start, end) {
    const prior = leases.get(item.serial)?.mask ?? 0;
    const mask = prior | ((1 << end) - (1 << start));
    leases.set(item.serial, { mask, composite: item.composite });
    inUse += end - start;
    if (item.composite) composed += end - start;
  }
  replies.on("line", (line) => {
    if (closed) return;
    const item = pending;
    if (!item || line.length > 1024) return close();
    const [status, id, ...values] = line.split(" ");
    if (id !== String(item.serial)) return close();
    if (status === "PART") {
      const [ordinal, handle, pts] = values;
      if (!item.onPart || item.part || values.length !== 3 || ordinal !== "0" ||
          !validOutput(item.pictures[0], handle, pts)) return close();
      grant(item, 0, 1);
      item.part = handle;
      if (item.signal.aborted) release(item.serial, 0);
      else item.onPart(item.serial, handle);
      return;
    }
    pending = null;
    item.finish();
    if (
      status === "OK" &&
      values.length === 2 * item.n &&
      (!item.part || item.part === values[0]) &&
      item.pictures.every((p, i) => validOutput(p, values[2 * i], values[2 * i + 1]))
    ) {
      const start = item.part ? 1 : 0;
      grant(item, start, item.n);
      if (item.signal.aborted) {
        for (let i = start; i < item.n; i++) release(item.serial, i);
      } else item.resolve({ batch: item.serial, values });
    } else if (status === "ERR" && values.length === 1 && /^800704c7$/i.test(values[0]) && item.signal.aborted) {
      // The abort listener already settled the caller. Rust discarded
      // unpublished slots, but an imported PART still belongs to Electron.
      return;
    } else if (status === "ERR" && values.length === 1 && values[0] === "80004005:decode" &&
        item.seek && !item.part) {
      // The helper has drained every worker and fenced all GPU reads.
      // A full, independent seek can restart against the verified bytes.
      item.resolve({ retryDecode: true });
    } else if (!item.part && status === "ERR" && values.length === 1 && /^800700aa$/i.test(values[0])) {
      // ERROR_BUSY is returned before any decoder consumes this batch.
      // BUSY precedes all hardware work. If a single picture fits, let
      // the editor select the actual (possibly nonzero) requested slot.
      // A queued burst may no longer have the original target by now.
      if (item.seek && partialCapacity(item.n)) item.resolve({ pressure: true });
      else item.resolve({ busy: true, since: item.since, n: item.n, composite: item.composite });
    } else {
      item.reject(Error("HEVC output failed: " + values[0]));
      if (!item.part || status !== "ERR" || values.length !== 1) close();
    }
  });
  // A renderer-held lease cannot be reused even if a different slot
  // already has a surface of the right format. With no free slot at all
  // keep the normal bounded ACK wait, including the busy-retry protocol.
  function fitsBurst(n) {
    // A single verified target always takes precedence over this soft cap.
    return n <= 1 || (inUse - composed) * P010 + (composed + n) * RGBA16F <= LEASE_BUDGET;
  }
  function partialCapacity(n) {
    const free = Math.min(SURFACE_SLOTS - inUse, COMPOSITE_SLOTS - composed);
    return !pending && free > 0 && (free < n || !fitsBurst(n));
  }
  async function decode(lanes, scene, stream, signal, pictures, onPart) {
    // A cancelled request may still own a native reply. Let its successor
    // fetch samples immediately but never interleave writes to the helper.
    if (pending) await untilAborted(pending.finished, signal);
    signal.throwIfAborted();
    check(!pending && !closed);
    // A cancelled job can publish leases while the successor reads media.
    if (scene && !stream && partialCapacity(pictures.length)) return { pressure: true };
    const batch = (serial = serial === 0xffffffff ? 1 : serial + 1);
    return new Promise((resolve, reject) => {
      const { promise: finished, resolve: done } = Promise.withResolvers();
      const abort = () => {
        // Only submitted work has a serial. This command follows the
        // compressed payload and never applies to a queued successor.
        if (!closed && pending?.serial === batch) child.stdin.write(header(batch, 0x90000000));
        reject(signal.reason);
      };
      signal.addEventListener("abort", abort, { once: true });
      const timer = setTimeout(close, 1800);
      pending = {
        serial: batch, since: released, composite: !!scene, seek: !!scene && !stream,
        n: pictures.length, pictures, onPart,
        signal, resolve, reject, finished,
        finish() {
          clearTimeout(timer);
          signal.removeEventListener("abort", abort);
          done();
        },
      };
      child.stdin.cork();
      const mode = stream
        ? (scene ? 0x60000000 : 0x20000000)
        : !scene ? 0 : onPart ? 0x70000000
        : lanes[0].indexed || pictures.length > 3 ? 0x50000000 : 0x40000000;
      child.stdin.write(header(batch, lanes.length | mode));
      if (scene) child.stdin.write(layers(scene));
      for (const lane of lanes)
        for (const buffer of lane.buffers) child.stdin.write(buffer);
      child.stdin.uncork();
    });
  }
  function release(batch, i) {
    const lease = leases.get(batch), bit = 1 << i;
    if (closed || !lease || !(lease.mask & bit)) return;
    lease.mask &= ~bit;
    if (!lease.mask) leases.delete(batch);
    inUse--;
    if (lease.composite) composed--;
    // The release must precede the retry in the helper's input pipe.
    child.stdin.write(header(batch, 0x80000000 + i));
    released++;
    waiter?.check();
  }
  function waitForSlots({ since = released, n, composite, speculative }, signal, seek) {
    signal.throwIfAborted();
    check(!closed && !waiter);
    const fits = () => inUse + n <= SURFACE_SLOTS &&
      (!composite || composed + n <= COMPOSITE_SLOTS) &&
      (!speculative || fitsBurst(n));
    const enough = () => released > since && fits();
    // An ACK can be written after the command but before its BUSY reply.
    if (enough()) return;
    // A seek can race a planar-to-composite handoff. When the previous
    // pictures still occupy the pool, retry on the actual last required
    // release. Keep the short fallback for BUSY without local pressure.
    if (seek && fits()) return delay(10, undefined, { signal });
    return new Promise((resolve, reject) => {
      const abort = () => stop(signal.reason);
      // Before fetching a burst, allow already closed VideoFrames to return
      // their leases. An unclaimed burst must never spend the BUSY budget.
      const timer = speculative
        ? setTimeout(() => stop(), 4)
        : setTimeout(() => stop(Error("HEVC surface release timeout")), seek ? 50 : 320);
      function stop(error) {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        waiter = null;
        if (error) reject(error);
        else resolve();
      }
      waiter = { stop, check() { if (enough()) stop(); } };
      signal.addEventListener("abort", abort, { once: true });
    });
  }
  return { decode, close, release, waitForSlots, partialCapacity, get closed() { return closed; } };
}

export function createNativePreview({ sharedTexture }) {
  check(
    process.platform === "win32" &&
      process.arch === "x64" &&
      sharedTexture?.importSharedTexture &&
      sharedTexture?.sendSharedTexture
  );
  const exe = fileURLToPath(
    import.meta.resolve("openfilm/kernel/native-preview")
  ).replace(/([\\/])app\.asar([\\/])/, "$1app.asar.unpacked$2");
  check(existsSync(exe));
  const tables = new Map();
  let worker = null,
    burst,
    cursor,
    closed = false,
    active,
    idle;
  function close() {
    closed = true;
    clearTimeout(idle);
    active?.abort();
    worker?.close();
    worker = null;
    cursor = null;
    tables.clear();
  }
  async function request(frame, id, tracks, folder, scene, cancel, stream, progressive = false) {
    check(
      (!active || active.signal.aborted) &&
        !closed &&
        Array.isArray(tracks) &&
        tracks.length >= 1 &&
        tracks.length <= 6
    );
    const base = new URL(frame.url);
    check(
      base.protocol === "http:" &&
        ["127.0.0.1", "localhost"].includes(base.hostname) &&
        !base.username &&
        !base.password &&
        base.href.startsWith(folder) &&
        folder.endsWith("/")
    );
    let previous = cursor && cursor.id === stream && cursor.composite === !!scene ? cursor.lanes : null;
    cursor = null;
    check(validScene(tracks, scene, stream));
    // A release or short reversal can use a subset of an earlier burst.
    // Keep sending the full dependency graph for the same revisions
    // across consecutive short requests, even during a direction change.
    // The indexed wire needs a bounded contiguous range on every lane.
    // A sparse dependency chain can fit the packed endpoint even when
    // unrelated samples in the gaps push the original range over MAX.
    const follow = scene && !stream && burst?.length === tracks.length &&
      tracks.every((t, i) => {
        if (t.identity !== burst[i] || t.refs?.length > 2) return false;
        const table = tables.get(t.of);
        if (table?.identity !== t.identity) return false;
        const target = table.packets[t.index - table.first];
        const first = table.packets[target?.seek?.[0]];
        if (!first) return false;
        let end = target.offset + target.size;
        for (const ref of t.refs ?? []) {
          const p = table.packets[ref - table.first];
          if (!p?.seek || p.seek[0] !== target.seek[0] || ref > t.index + 12) return false;
          end = Math.max(end, p.offset + p.size);
        }
        return end - first.offset <= MAX;
      });
    const drag = follow || (scene && !stream && tracks[0].refs?.length > 2);
    for (const track of tracks) {
      checkTrack(track, drag);
      check(new URL(track.of, base).href.startsWith(folder));
    }
    if (stream || drag) {
      if (previous) check(previous.length === tracks.length && tracks.every((t, i) =>
        t.of === previous[i].of && t.identity === previous[i].identity));
      // Clock::plan requires the same stream-start flag from every lane.
      // Cameras can cross their page boundaries at different timestamps.
      if (previous && tracks.some((t, i) => {
        const table = tables.get(t.of);
        return !covers(table, t) || table.first !== previous[i].first;
      })) previous = null;
    }
    clearTimeout(idle);
    const controller = (active = new AbortController());
    const abort = () => controller.abort();
    let target;
    cancel?.addEventListener("abort", abort, { once: true });
    const deadline = setTimeout(() => controller.abort(), 2000);
    try {
      cancel?.throwIfAborted();
      if (worker?.closed) worker = null;
      worker ??= helper(exe);
      const engine = worker;
      // Let the editor select the exact picture before reading a burst
      // that cannot fit. Rust remains authoritative for all submissions.
      const n = 1 + (tracks[0].refs?.length ?? 0);
      if (scene && !stream && engine.partialCapacity(n)) {
        await engine.waitForSlots({ n, composite: true, speculative: true }, controller.signal, true);
        controller.signal.throwIfAborted();
        check(!closed && frame.url === base.href);
        if (engine.partialCapacity(n)) return 'pressure';
      }
      // A declined burst never changed the decoder's reference pictures.
      // Its exact retry can still reuse the previous verified chains.
      burst = null;
      const budget = seekBudget(tables, tracks, stream);
      const data = await Promise.all(
        tracks.map((t, i) => packets(t, base, tables, controller.signal, stream, previous?.[i], drag, budget))
      );
      const first = data[0].pictures;
      if (scene || stream) {
        // Each decoder can emit a different reference first. Rust pairs
        // textures by PTS; the editor assigns them by the first camera's slot.
        const bySlot = [];
        for (const p of first) bySlot[p.slot] = p.pts;
        check(new Set(bySlot).size === first.length && data.every(({ pictures }) =>
          pictures.length === first.length && pictures.every(p => p.pts === bySlot[p.slot])));
      }
      const pictures = scene ? first.map(p => ({ ...p, lane: 0, rotation: 0 })) : data.flatMap(({ pictures }, lane) =>
        pictures.map((p) => ({ ...p, lane }))
      );
      // A published target can outlive the rest of its request. Only an
      // import failure or a stale destination can return a slot directly.
      async function send(batch, i, handle, early = false) {
        const { pts, rotation, lane, slot } = pictures[i];
        let texture;
        try {
          controller.signal.throwIfAborted();
          check(!closed && frame.url === base.href);
          const ntHandle = Buffer.alloc(8);
          ntHandle.writeBigUInt64LE(BigInt(handle));
          texture = sharedTexture.importSharedTexture({
            textureInfo: {
              pixelFormat: scene ? "rgbaf16" : "p010le",
              handle: { ntHandle },
              codedSize: { width: 3840, height: 2160 },
              colorSpace: scene ? RGB_HLG : HLG,
              timestamp: pts,
            },
            // A renderer-held reference must not pin the compressed input
            // buffers or the associated frame through the request closure.
            allReferencesReleased: engine.release.bind(null, batch, i),
          });
          await sharedTexture.sendSharedTexture(
            { frame, importedSharedTexture: texture },
            { id, lane, slot, pts, rotation, ...(scene && { composite: true }), ...(early && { early }) }
          );
        } finally {
          if (texture) texture.release();
          else engine.release(batch, i);
        }
      }
      const onPart = progressive === true && scene && !stream && first.length >= 4 && first.length <= 8
        ? (batch, handle) => {
            // Observe failure immediately even if the job is cancelled or
            // Rust returns ERR before sendSharedTexture settles.
            target = send(batch, 0, handle, true).catch(err => controller.abort(err));
          }
        : undefined;
      // Remember only the validated revisions, never a cursor. The renderer
      // can cancel before OK and submit the release in the same turn. Rust
      // decides which completed samples survived, with a full seek as fallback.
      controller.signal.throwIfAborted();
      if (drag && data.every(lane => lane.indexed))
        burst = tracks.map(t => t.identity);
      let result = await engine.decode(data, scene, stream, controller.signal, pictures, onPart);
      if (result.busy || result.retryDecode) {
        // Keep the seek latency budget short. Playback can wait for real
        // capacity and replay this exact batch once without advancing time.
        if (result.retryDecode) {
          controller.signal.throwIfAborted();
          console.warn("HEVC seek decode failed (80004005:decode), retrying once");
        } else await engine.waitForSlots(result, controller.signal, !stream);
        check(!closed && frame.url === base.href);
        result = await engine.decode(data, scene, stream, controller.signal, pictures, onPart);
        check(!result.busy && !result.retryDecode);
      }
      if (result.pressure) return 'pressure';
      const { batch, values } = result;
      const sent = pictures.map((_, i) => i === 0 && target ? target : send(batch, i, values[2 * i]));
      await untilAborted(Promise.all(sent), controller.signal);
      controller.signal.throwIfAborted();
      if (stream) cursor = { id: stream, composite: !!scene, lanes: data.map(l => l.cursor) };
    } catch (e) {
      controller.abort();
      // A renderer preemption is normal control flow. The bridge observes
      // the aborted signal and deliberately does not publish this group.
      if (cancel?.aborted) return false;
      if (active === controller) burst = null;
      // Keep the native target lease alive across a later decode error.
      // Corrupt replies and process failures close the helper themselves.
      if (active === controller && !target) {
        // The session outlives its helper. A driver that cannot import fp16
        // must still be able to use P010, and the page may ask again later.
        worker?.close();
        worker = null;
        if (!scene && !stream) tables.clear();
      }
      throw e;
    } finally {
      clearTimeout(deadline);
      cancel?.removeEventListener("abort", abort);
      if (active === controller) {
        active = null;
        if (!closed) idle = setTimeout(retire, 1800);
      }
    }
  }
  // The last sink left preview. Retire the transform pool, keeping the
  // authorized session usable. Late releases belong to the old helper.
  function retire() {
    if (active || closed) return false;
    clearTimeout(idle);
    worker?.close();
    worker = null;
    burst = null;
    cursor = null;
    tables.clear();
    return true;
  }
  function warm() {
    if (!worker && !closed) {
      worker = helper(exe);
      idle = setTimeout(retire, 1800);
    }
  }
  return { request, close, warm, retire };
}
