// Index the camera's original compressed ranges. No demux subprocess, decoded
// pictures or unbounded media reads. Other layouts keep the normal video path.
import { open, stat } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { presentationOrder } from 'openfilm/kernel/video-index';
import { hevcDependencies } from 'openfilm/kernel/hevc-index';
import { sampleRevision } from './avc-samples.mjs';

function check(ok) {
  if (!ok) throw new Error('Unsupported HEVC preview index');
}
const u32 = (b, p) => b.readUInt32BE(p);
function u64(b, p) {
  const n = Number(b.readBigUInt64BE(p));
  check(Number.isSafeInteger(n));
  return n;
}
function boxes(bytes, type, extensions = false) {
  const found = [];
  for (let i = 0, count = 0; i < bytes.length; count++) {
    const size = u32(bytes, i);
    // QuickTime appends a four-byte zero terminator after the extensions.
    if (extensions && !size && i + 4 === bytes.length) break;
    check(count < 4096 && size >= 8 && i + size <= bytes.length);
    if (bytes.toString('latin1', i + 4, i + 8) === type) found.push(bytes.subarray(i + 8, i + size));
    i += size;
  }
  return found;
}
function one(bytes, type, optional = false, extensions = false) {
  const found = boxes(bytes, type, extensions);
  check(found.length === 1 || (optional && !found.length));
  return found[0];
}

function bits(nal) {
  const bytes = [];
  for (let i = 2; i < nal.length; i++) {
    if (nal[i] === 3 && !nal[i - 1] && !nal[i - 2]) continue;
    bytes.push(nal[i]);
  }
  let pos = 0;
  const read = (n = 1) => {
    check(pos + n <= bytes.length * 8);
    let v = 0;
    while (n--) {
      v = v * 2 + ((bytes[pos >> 3] >> (7 - (pos & 7))) & 1);
      pos++;
    }
    return v;
  };
  const ue = () => {
    let n = 0;
    while (!read()) check(++n <= 30);
    return 2 ** n - 1 + read(n);
  };
  return { read, ue };
}

// WebCodecs sees hvcC, not the QuickTime colr box. Verify the SPS itself
// signals limited-range BT.2020 HLG and the same raster as the sample entry.
function checkSps(nal, w, h) {
  const { read, ue } = bits(nal);
  read(4);
  check(!read(3) && read()); // one temporal sublayer
  check((read(8) & 0xdf) === 2);
  read(32);
  read(32);
  read(24); // compatibility, constraints and level
  const id = ue();
  check(ue() === 1);
  let width = ue(),
    height = ue();
  check(width <= 4096 && height <= 4096);
  if (read()) {
    // Both the P010 copy and the compositor read from pixel (0, 0).
    // Keep right/bottom decoder padding, but never shift the visible crop.
    const left = ue(), right = ue(), top = ue(), bottom = ue();
    check(left === 0 && top === 0);
    width -= 2 * right;
    height -= 2 * bottom;
  }
  check(width === w && height === h && ue() === 2 && ue() === 2);
  const pocBits = ue() + 4;
  check(id < 16 && pocBits <= 16);
  read();
  ue();
  ue();
  ue();
  for (let i = 0; i < 6; i++) ue();
  if (read()) check(!read()); // no explicit scaling list
  read();
  read();
  check(!read() && !ue() && !read()); // no PCM or SPS reference picture sets
  read();
  read();
  check(read()); // VUI
  if (read()) {
    const aspect = read(8);
    if (aspect === 255) {
      const x = read(16);
      check(x && x === read(16));
    } else check(aspect === 1);
  }
  if (read()) read();
  check(read());
  read(3);
  check(!read() && read() && read(8) === 9 && read(8) === 18 && read(8) === 9);
  // Unspecified 4:2:0 chroma and explicit type 0 use the same left
  // siting. Other phases require different sampling in source space.
  if (read()) check(ue() === 0 && ue() === 0);
  read();
  check(!read()); // progressive
  return { id, pocBits };
}

function configuration(bytes, w, h) {
  check(
    bytes.length <= 131072 &&
      bytes[0] === 1 &&
      (bytes[1] & 0xdf) === 2 &&
      (bytes[16] & 3) === 1 &&
      (bytes[17] & 7) === 2 &&
      (bytes[18] & 7) === 2 &&
      (bytes[21] & 3) === 3
  );
  let i = 23;
  const sets = new Set();
  let sps, pps;
  for (let a = 0; a < bytes[22]; a++) {
    const type = bytes[i] & 63,
      count = bytes.readUInt16BE(i + 1);
    check([32, 33, 34, 39, 40].includes(type) && count && count <= 16);
    i += 3;
    for (let j = 0; j < count; j++) {
      const n = bytes.readUInt16BE(i);
      i += 2;
      check(n > 2 && i + n <= bytes.length && bytes[i] === type * 2 && bytes[i + 1] === 1);
      if (type <= 34) {
        check(!sets.has(type));
        sets.add(type);
      }
      if (type === 33) sps = checkSps(bytes.subarray(i, i + n), w, h);
      if (type === 34) {
        const { read, ue } = bits(bytes.subarray(i, i + n));
        pps = { id: ue(), sps: ue() };
        read(); // dependent_slice_segments_enabled_flag
        pps.output = read();
        pps.extra = read(3);
      }
      i += n;
    }
  }
  check(i === bytes.length && sets.size === 3 && sps.id === pps.sps && pps.id < 64);
  let compatibility = 0;
  const flags = u32(bytes, 2);
  for (let j = 0; j < 32; j++) compatibility = compatibility * 2 + ((flags >>> j) & 1);
  const constraints = Array.from(bytes.subarray(6, 12));
  while (constraints.at(-1) === 0) constraints.pop();
  const hex = (n) => n.toString(16).toUpperCase();
  const codec = ['hvc1', 2, hex(compatibility), (bytes[1] & 32 ? 'H' : 'L') + bytes[12], ...constraints.map(hex)].join('.');
  return { codec, pps, pocBits: sps.pocBits };
}

function orientation(box, p, width, height) {
  const [a, b, c, d, e, f, x, y, w] = Array.from({ length: 9 }, (_, i) => box.readInt32BE(p + i * 4));
  check(!c && !f && w === 1 << 30);
  const fits = (dx, dy) => (!x && !y) || (x === dx * 65536 && y === dy * 65536);
  if (!b && !d && a === e) {
    if (a === 65536 && !x && !y) return 0;
    if (a === -65536 && fits(width, height)) return 180;
  }
  if (!a && !e && b === -d) {
    if (b === 65536 && fits(height, 0)) return 90;
    if (b === -65536 && fits(0, width)) return 270;
  }
  check(false);
}

function camera(moov) {
  const videos = boxes(moov, 'trak').filter((t) => one(one(t, 'mdia'), 'hdlr').toString('latin1', 8, 12) === 'vide');
  check(videos.length === 1 && !one(moov, 'mvex', true));
  const track = videos[0],
    tk = one(track, 'tkhd'),
    movie = one(moov, 'mvhd');
  const mdia = one(track, 'mdia'),
    md = one(mdia, 'mdhd'),
    minf = one(mdia, 'minf'),
    table = one(minf, 'stbl');
  check(tk[0] <= 1 && movie[0] <= 1 && md[0] <= 1 && tk[3] & 1);
  const dref = one(one(minf, 'dinf'), 'dref');
  check(
    dref.length === 20 &&
      u32(dref, 4) === 1 &&
      u32(dref, 8) === 12 &&
      ['alis', 'url '].includes(dref.toString('latin1', 12, 16)) &&
      u32(dref, 16) === 1
  );
  const desc = one(table, 'stsd');
  check(u32(desc, 4) === 1);
  const entry = one(desc.subarray(8), 'hvc1');
  const extension = (name, optional = true) => one(entry.subarray(78), name, optional, true);
  const width = entry.readUInt16BE(24),
    height = entry.readUInt16BE(26);
  check(entry.readUInt16BE(6) === 1 && [width, height].every((n) => n >= 64 && n <= 4096 && !(n % 2)));
  const dim = tk[0] ? 88 : 76;
  check(u32(tk, dim) === width * 65536 && u32(tk, dim + 4) === height * 65536);
  check(orientation(movie, movie[0] ? 48 : 36, width, height) === 0);
  const rotation = orientation(tk, dim - 36, width, height);
  const color = extension('colr', false),
    typ = color.toString('latin1', 0, 4);
  check(
    (typ === 'nclc' || (typ === 'nclx' && color[10] === 0)) &&
      color.readUInt16BE(4) === 9 &&
      color.readUInt16BE(6) === 18 &&
      color.readUInt16BE(8) === 9
  );
  const aspect = extension('pasp'),
    field = extension('fiel'),
    dv = extension('dvvC');
  check(!aspect || (u32(aspect, 0) > 0 && u32(aspect, 0) === u32(aspect, 4)));
  check((!field || field[0] === 1) && !['clap', 'sinf', 'dvcC'].some((k) => extension(k)));
  if (dv) check(dv.length >= 5 && dv[2] >> 1 === 8 && (dv[3] & 3) === 1 && dv[4] >> 4 === 4);
  const hvcc = extension('hvcC', false);
  const { codec, pps, pocBits } = configuration(hvcc, width, height);
  const scale = u32(md, md[0] ? 20 : 12),
    movieScale = u32(movie, movie[0] ? 20 : 12);
  const length = tk[0] ? u64(tk, 28) : u32(tk, 20);
  check(scale && movieScale && length > 0);
  const edits = one(track, 'edts', true);
  let edit = 0;
  if (edits) {
    const list = one(edits, 'elst'),
      v = list[0];
    check(v <= 1 && list.length === (v ? 28 : 20) && u32(list, 4) === 1 && u32(list, v ? 24 : 16) === 65536);
    edit = v ? u64(list, 16) : list.readInt32BE(12);
    check(edit >= 0 && length === (v ? u64(list, 8) : u32(list, 8)));
  }
  const duration = Math.round((length * 1e6) / movieScale);
  check(duration > 0 && Number.isSafeInteger(duration));
  return {
    table,
    scale,
    movieScale,
    length,
    edit,
    pps,
    pocBits,
    dolby: !!dv,
    config: { codec, width, height, rotation, duration, description: hvcc.toString('base64') },
  };
}

function runs(box, count, signed = false) {
  check(box[0] <= 1 && box.length === 8 + 8 * u32(box, 4));
  const values = new Int32Array(count);
  let end = 0;
  for (let pos = 8; pos < box.length; pos += 8) {
    const n = u32(box, pos),
      value = signed ? box.readInt32BE(pos + 4) : u32(box, pos + 4);
    check(n > 0 && end + n <= count && value <= 0x7fffffff);
    values.fill(value, end, end + n);
    end += n;
  }
  check(end === count);
  return values;
}

function sampleTable({ table, scale, movieScale, length, edit, config }, media) {
  const sizes = one(table, 'stsz'),
    count = u32(sizes, 8);
  check(count > 0 && count <= 65536 && !u32(sizes, 4) && sizes.length === 12 + 4 * count);
  const steps = runs(one(table, 'stts'), count),
    ctts = one(table, 'ctts', true);
  // QuickTime uses signed v0 composition offsets with cslg, unlike ISO BMFF.
  const shift = ctts && runs(ctts, count, !!ctts[0] || !!one(table, 'cslg', true));
  const deps = one(table, 'sdtp', true),
    sync = one(table, 'stss');
  check((!deps || deps.length === 4 + count) && sync.length === 8 + 4 * u32(sync, 4) && u32(sync, 4) <= count);
  const keys = new Set();
  let last = 0;
  for (let i = 8; i < sync.length; i += 4) {
    const key = u32(sync, i);
    check(key > last && key <= count);
    keys.add(key - 1);
    last = key;
  }
  const chunks = one(table, 'stsc'),
    small = one(table, 'stco', true),
    large = one(table, 'co64', true);
  const offsets = small || large;
  check(!!small !== !!large && offsets.length === 8 + u32(offsets, 4) * (small ? 4 : 8) && u32(offsets, 4) <= count);
  check(u32(chunks, 8) === 1 && chunks.length === 8 + 12 * u32(chunks, 4));
  const packets = [];
  let j = 8,
    clock = 0,
    end = 0,
    region = 0;
  for (let c = 1; c <= u32(offsets, 4); c++) {
    if (j + 12 < chunks.length && u32(chunks, j + 12) === c) j += 12;
    let offset = small ? u32(offsets, 4 + c * 4) : u64(offsets, c * 8);
    const amount = u32(chunks, j + 4);
    check(u32(chunks, j + 8) === 1 && amount && packets.length + amount <= count);
    for (let k = 0; k < amount; k++) {
      const i = packets.length,
        size = u32(sizes, 12 + 4 * i),
        key = keys.has(i);
      while (media[region] && offset >= media[region].end) region++;
      check(
        steps[i] > 0 &&
          size > 6 &&
          size <= 12 * 1024 ** 2 &&
          offset >= end &&
          media[region] &&
          offset >= media[region].start &&
          offset + size <= media[region].end
      );
      const pts = Math.round(((clock + (shift ? shift[i] : 0) - edit) * 1e6) / scale);
      check(Number.isSafeInteger(pts) && pts >= 0 && pts < config.duration);
      const flags = deps?.[4 + i] ?? 0;
      check(!key || !(flags & 16));
      packets.push({ offset, size, pts, key, discardable: !key && (flags & 12) === 8, start: 0 });
      offset += size;
      end = offset;
      clock += steps[i];
    }
  }
  check(packets.length === count && j + 12 === chunks.length && packets[0].key && !packets[0].pts);
  const order = Array.from(presentationOrder(packets));
  const lastIndex = order.at(-1);
  check(
    Math.abs(length - (clock * movieScale) / scale) <= 1 ||
      Math.abs(length - (packets[lastIndex].pts / 1e6 + steps[lastIndex] / scale) * movieScale) <= 1
  );
  // A CRA can be followed in decode order by pictures presented *before*
  // that CRA. Those pictures require the previous random access point.
  let start = 0,
    previous = -1;
  for (const i of order) {
    const p = packets[i];
    check(p.pts > previous && (!p.key || i >= start));
    if (p.key) start = i;
    check(i >= start && i - start <= 600);
    p.start = start;
    previous = p.pts;
  }
  return { packets, order };
}

// One frame is one VCL slice, optionally preceded by AUD/SEI and followed
// by a Dolby Vision RPU. Read only its header and verify there is no other
// slice, in-band configuration or enhancement layer to change the references.
async function slice(readAt, { pps, pocBits, dolby }, { offset, size, key }) {
  const head = await readAt(offset, Math.min(128, size));
  for (let pos = 0; pos + 6 <= head.length; ) {
    const sizeOfNal = u32(head, pos),
      end = pos + 4 + sizeOfNal;
    check(sizeOfNal >= 3 && end <= size && !(head[pos + 4] & 0x81) && head[pos + 5] === 1);
    const type = head[pos + 4] >> 1;
    if (type === 35 || type === 39) {
      pos = end;
      continue;
    }
    const idr = type === 19 || type === 20;
    check(key ? idr || type === 21 : [0, 1, 6, 7, 8, 9].includes(type));
    if (end < size) {
      check(dolby && size - end >= 7);
      const suffix = await readAt(offset + end, 6);
      check(u32(suffix, 0) === size - end - 4 && suffix[4] === 124 && suffix[5] === 1);
    }
    const { read, ue } = bits(head.subarray(pos + 4, Math.min(end, pos + 68)));
    check(read()); // first_slice_segment_in_pic_flag
    if (key) read();
    check(ue() === pps.id);
    read(pps.extra);
    const kind = ue();
    check(kind <= 2 && (!key || kind === 2) && (!pps.output || read()));
    if (idr) return { idr, poc: 0, reference: true, refs: [] };
    const poc = read(pocBits);
    check(!read()); // in-slice, non-predicted short-term reference picture set
    const negative = ue(),
      positive = ue(),
      refs = [];
    check(negative + positive <= 16);
    for (const sign of [-1, 1]) {
      let delta = 0;
      for (let j = 0; j < (sign < 0 ? negative : positive); j++) {
        delta += sign * (ue() + 1);
        if (read()) refs.push(delta); // used_by_curr_pic_s{0,1}_flag
      }
    }
    check((kind === 2) === (refs.length === 0));
    return { idr, poc, reference: key || !!(type & 1), refs };
  }
  check(false);
}

async function inspectSlices(read, info, inspect) {
  const headers = [];
  for (let a = 0; a < inspect.length; a += 8) {
    const group = await Promise.allSettled(inspect.slice(a, a + 8).map((p) => slice(read, info, p)));
    for (const result of group) {
      if (result.status === 'rejected') throw result.reason;
      headers.push(result.value);
    }
  }
  return headers;
}

// Page keys refer to source decode ordinals. Extend a page to whole display
// GOPs so that leading B pictures can still depend on the following CRA.
export const SEEK_PAGE = 512;
async function segment(read, info, { packets, order }, frame) {
  const total = packets.length;
  check(Number.isInteger(frame) && frame >= 0 && frame < total);
  const bucket = frame - frame % SEEK_PAGE;
  const lo = Math.max(0, bucket - 24), hi = Math.min(total, bucket + SEEK_PAGE + 24);
  let first = lo, next = hi;
  for (let i = lo; i < hi; i++) first = Math.min(first, packets[i].start);
  while (next < total && !packets[next].key) next++;
  const begin = order.indexOf(first);
  const stop = next === total ? total : order.indexOf(next) + 1;
  check(packets[first].key && begin >= 0 && stop > begin && stop - begin <= 4096);
  const display = order.slice(begin, stop);
  const ids = display.slice().sort((a, b) => a - b);
  const length = ids.at(-1) + 1 - first;
  check(ids[0] === first && length <= 4096);
  // The decode interval may also contain leading pictures of the previous
  // GOP. Keep their offsets for continuous decode, but grant them no seek.
  const rows = packets.slice(first, first + length).map(p => ({ ...p, start: p.start - first }));
  const positions = new Int32Array(length).fill(-1);
  ids.forEach((id, i) => { positions[id - first] = i; });
  for (let i = lo; i < hi; i++) check(positions[i - first] >= 0);
  const local = display.map(i => positions[i - first]);
  const proof = ids.map(i => ({ ...rows[i - first], start: positions[packets[i].start - first] }));
  const headers = await inspectSlices(read, info, proof);

  // The bounded v1 kernel starts its POC clock at zero. Validate the CRA
  // against the source's preceding IDR *before* translating its origin.
  // A real IDR within the page resets the clock, including across wrap.
  const modulus = 2 ** info.pocBits;
  let shift = headers[0].poc;
  if (!headers[0].idr) {
    const keys = [];
    for (let i = 0; i < first; i++) if (packets[i].key) keys.push(i);
    check(keys.length <= 4096);
    const before = await inspectSlices(read, info, keys.map(i => packets[i]));
    const idr = before.findLastIndex(h => h.idr);
    const origin = idr < 0 ? 0 : order.indexOf(keys[idr]);
    check(shift === (begin - origin) % modulus);
  }
  for (const i of local) {
    const h = headers[i];
    if (h.idr) shift = 0;
    h.poc = (h.poc + modulus - shift) % modulus;
  }
  const graph = hevcDependencies(proof, local, headers, info.pocBits);
  check(graph);
  const shared = new Array(length).fill(Object.freeze([]));
  const ordinal = i => ids[i] - first;
  for (let i = 0; i < ids.length; i++) {
    rows[ordinal(i)].seek = graph.seek[i].map(ordinal);
    shared[ordinal(i)] = graph.shared[i].map(ordinal);
  }
  return {
    packets: rows, shared, engine: graph.engine,
    order: order.filter(i => i >= first && i < first + length).map(i => i - first),
    segment: { first, total, bucket },
  };
}

// For a random target, even a reference B picture is unnecessary when it
// belongs only to a different dependency subtree. Use the *transitive* set
// of the target's references, in decode order. Bound both I/O and JSON size.
async function dependencies(read, info, { packets, order }) {
  const count = packets.length;
  // Long recordings still have a bounded contiguous GOP path. Verify
  // every sync point, and retain all inter pictures when no RPS proof
  // was built. Never drop a picture based on sdtp alone.
  const sparse = count <= 4096;
  const inspect = sparse ? packets : packets.filter((p) => p.key);
  check(inspect.length <= 4096);
  const headers = await inspectSlices(read, info, inspect);
  if (!sparse) {
    for (const p of packets) p.discardable = false;
    return { paged: true, engine: 'js', shared: new Array(count).fill(Object.freeze([])) };
  }
  const graph = hevcDependencies(packets, order, headers, info.pocBits);
  check(graph);
  for (let i = 0; i < count; i++) packets[i].seek = graph.seek[i];
  return { engine: graph.engine, shared: graph.shared };
}

async function build(file, signal, frame) {
  check(isAbsolute(file) && /\.(mov|mp4|m4v)$/i.test(file) && !/^[\\/]{2}[?.][\\/]/.test(file));
  const before = await stat(file);
  check(before.isFile() && before.size <= 16 * 1024 ** 3);
  const fd = await open(file, 'r');
  try {
    const revision = sampleRevision(before);
    check(sampleRevision(await fd.stat()) === revision);
    const media = [];
    let moov,
      remaining = 8 * 1024 ** 2;
    async function read(pos, n) {
      signal?.throwIfAborted();
      check(pos + n <= before.size && (remaining -= n) >= 0);
      const bytes = Buffer.alloc(n);
      check((await fd.read(bytes, 0, n, pos)).bytesRead === n);
      return bytes;
    }
    for (let pos = 0, count = 0; pos < before.size; count++) {
      check(count < 4096);
      const h = await read(pos, 8),
        type = h.toString('latin1', 4),
        n = u32(h, 0);
      const start = pos + (n === 1 ? 16 : 8);
      const end = pos + (n === 1 ? u64(await read(pos + 8, 8), 0) : n || before.size - pos);
      check(end >= start && end <= before.size && type !== 'moof');
      if (type === 'moov') {
        check(!moov);
        moov = await read(start, end - start);
      }
      if (type === 'mdat') media.push({ start, end });
      pos = end;
    }
    check(moov && media.length);
    const info = camera(moov);
    const samples = sampleTable(info, media);
    if (frame !== undefined) check(Number.isInteger(frame) && frame >= 0 && frame < samples.packets.length);
    const graph = samples.packets.length > 4096 && frame !== undefined
      ? await segment(read, info, samples, frame)
      : await dependencies(read, info, samples);
    const [opened, current] = await Promise.all([fd.stat(), stat(file)]);
    check(sampleRevision(opened) === revision && sampleRevision(current) === revision);
    signal?.throwIfAborted();
    return { ...info.config, ...samples, ...graph, revision };
  } finally {
    await fd.close();
  }
}

/** @param {string} file Local media path already resolved by the film host.
 * @param {AbortSignal} [signal]
 * @param {number} [frame] Source packet to prove when the full graph exceeds the v1 kernel. */
export async function hevcPreviewIndex(file, signal, frame) {
  signal?.throwIfAborted();
  try {
    return await build(file, signal, frame);
  } catch {
    signal?.throwIfAborted();
    return null;
  }
}
