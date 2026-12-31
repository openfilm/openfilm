// Read the MP4 index, including fragmented MP4, skipping media payloads. Unexpected
// layouts fall back to the browser. Never infer timestamps from an average rate.
import { open } from 'node:fs/promises';

const MAX_SAMPLES = 120_000;
function check(ok) {
  if (!ok) throw new Error('Unsupported AVC sample index');
}
const u32 = (b, p) => b.readUInt32BE(p);
const u64 = (b, p) => {
  const n = Number(b.readBigUInt64BE(p));
  check(Number.isSafeInteger(n));
  return n;
};

function boxes(data, name, start = 0) {
  const found = [];
  for (let i = start, count = 0; i < data.length; count++) {
    const n = u32(data, i);
    check(count < 4096 && n >= 8 && i + n <= data.length);
    if (data.toString('latin1', i + 4, i + 8) === name) found.push(data.subarray(i + 8, i + n));
    i += n;
  }
  return found;
}
function one(data, name, optional = false) {
  const found = boxes(data, name);
  check(found.length === 1 || (optional && !found.length));
  return found[0];
}

// Reject interlace, chroma/depth conversions, non-square pixels or HDR even if
// the container omitted the corresponding metadata. Accept a single fixed SPS.
function checkSps(avcc, width, height) {
  check(avcc[0] === 1 && avcc[4] === 255 && avcc[5] === 225 && avcc[8] === 0x67);
  const end = 8 + avcc.readUInt16BE(6);
  check(avcc[end] === 1 && avcc.readUInt16BE(end + 1) > 0 && avcc.readUInt16BE(end + 1) + end + 3 <= avcc.length && (avcc[end + 3] & 31) === 8);
  return readAvcSps(avcc.subarray(8, end), width, height, avcc);
}

// A single SPS NAL unit (including its header), from avcC or an Annex B stream.
// Only a decoder's private avcC may be adjusted for WebGPU below.
export function readAvcSps(nal, width, height, avcc = null) {
  check(nal.length <= 65535 && (nal[0] & 0x9f) === 7);
  const rbsp = [], bytes = [];
  for (let i = 1; i < nal.length; i++) {
    if (nal[i] === 3 && !nal[i - 1] && !nal[i - 2]) continue;
    bytes.push(i);
    rbsp.push(nal[i]);
  }
  let bit = 0;
  function read(n = 1) {
    check(bit + n <= rbsp.length * 8);
    let value = 0;
    while (n--) {
      value = value * 2 + ((rbsp[bit >> 3] >> (7 - (bit & 7))) & 1);
      bit++;
    }
    return value;
  }
  function ue() {
    let n = 0;
    while (!read()) check(++n <= 30);
    return 2 ** n - 1 + read(n);
  }
  const profile = read(8), constraints = read(8), level = read(8);
  if (avcc) check(profile === avcc[1] && constraints === avcc[2] && level === avcc[3]);
  ue();
  if (profile === 100) check(ue() === 1 && !ue() && !ue() && !read() && !read());
  else check([66, 77, 88].includes(profile));
  ue();
  const order = ue();
  if (order === 0) ue();
  else check(order === 2);
  ue();
  read();
  let w = (ue() + 1) * 16, h = (ue() + 1) * 16;
  check(read()); // frame_mbs_only_flag
  read();
  if (read()) {
    w -= (ue() + ue()) * 2;
    h -= (ue() + ue()) * 2;
  }
  check(width === w && height === h);
  if (!read()) return;
  if (read()) {
    const aspect = read(8);
    if (aspect === 255) { const x = read(16); check(x && x === read(16)); }
    else check(aspect <= 1);
  }
  if (read()) read();
  if (read()) {
    read(3);
    const full = read();
    const colors = read() ? [read(8), read(8), read(8)] : undefined;
    if (avcc && colors) sdr(...colors);
    // WebGPU samples an unrecognised xvYCC transfer as linear. The SDR
    // video element uses the BT.709 curve over the nominal range. Correct
    // just the decoder's private copy of this SPS, never the input movie.
    if (avcc && colors?.[1] === 11) {
      check(!full && colors[0] === 1 && colors[2] === 1);
      const start = bit - 16;
      for (let i = 0; i < 8; i++) {
        const b = start + i, mask = 1 << (7 - (b & 7));
        const index = bytes[b >> 3];
        nal[index] = (nal[index] & ~mask) | (i === 7 ? mask : 0);
      }
    }
    return { full, colors };
  }
}

function sdr(primaries, transfer, matrix) {
  check([1, 2, 5, 6].includes(primaries) && [1, 2, 4, 5, 6, 11, 13].includes(transfer) && [1, 2, 5, 6].includes(matrix));
  return [primaries, transfer, matrix];
}

function header(moov) {
  const videos = boxes(moov, 'trak').filter(t => one(one(t, 'mdia'), 'hdlr').toString('latin1', 8, 12) === 'vide');
  check(videos.length === 1);
  const track = videos[0], tk = one(track, 'tkhd'), media = one(track, 'mdia');
  const id = u32(tk, tk[0] ? 20 : 12), movie = one(moov, 'mvhd');
  const matrix = [65536, 0, 0, 0, 65536, 0, 0, 0, 1 << 30];
  for (const box of [movie, tk]) {
    const offset = (box === movie ? 36 : 40) + (box[0] ? 12 : 0);
    check(box[0] <= 1 && matrix.every((v, i) => u32(box, offset + 4 * i) === v));
  }
  const md = one(media, 'mdhd'), scale = u32(md, md[0] ? 20 : 12);
  check(md[0] <= 1 && scale > 0);
  const table = one(one(media, 'minf'), 'stbl'), desc = one(table, 'stsd');
  check(u32(desc, 4) === 1);
  const avc = one(desc.subarray(8), 'avc1');
  const width = avc.readUInt16BE(24), height = avc.readUInt16BE(26);
  const dimensions = tk[0] ? 88 : 76;
  check(width && height && Math.max(width, height) <= 4096 && u32(tk, dimensions) === width * 65536 && u32(tk, dimensions + 4) === height * 65536);
  const props = avc.subarray(78), avcc = one(props, 'avcC');
  const aspect = one(props, 'pasp', true), color = one(props, 'colr', true), field = one(props, 'fiel', true);
  check(!aspect || (u32(aspect, 0) && u32(aspect, 0) === u32(aspect, 4)));
  check(!['clap', 'mdcv', 'clli', 'dvcC', 'dvvC', 'sinf'].some(name => one(props, name, true)) && (!field || field[0] === 1));
  const vui = checkSps(avcc, width, height);
  if (color) {
    // WebCodecs receives avcC and no MP4 colour boxes. A container-only tag
    // or a conflicting range would therefore change the displayed colours.
    const kind = color.toString('latin1', 0, 4);
    check(kind === 'nclc' || kind === 'nclx');
    const fields = sdr(color.readUInt16BE(4), color.readUInt16BE(6), color.readUInt16BE(8));
    check(fields.every((value, i) => value === 2 || value === vui?.colors?.[i]));
    if (kind === 'nclx') check((color.readUInt8(10) >> 7) === (vui?.full ?? 0));
  }
  let edit = 0, duration = 0;
  const edits = one(track, 'edts', true);
  if (edits) {
    const list = one(edits, 'elst'), v = list[0];
    check(v <= 1 && u32(list, 4) === 1 && u32(list, v ? 24 : 16) === 65536);
    edit = v ? u64(list, 16) : list.readInt32BE(12);
    duration = v ? u64(list, 8) : u32(list, 8);
    check(edit >= 0);
  }
  const limited709 = vui?.full === 0 && vui.colors?.every(v => v === 1) === true;
  return { id, scale, table, width, height, avcc, edit, duration, limited709 };
}

// Defaults flow from trex to tfhd to each trun. Only explicit base offsets
// and default-base-is-moof are supported, never infer a base from another track.
function fragments(moov, parts, id, put) {
  const defaults = boxes(one(moov, 'mvex'), 'trex').find(t => u32(t, 4) === id);
  check(defaults && u32(defaults, 8) === 1);
  let clock = 0;
  for (const { pos, data } of parts) {
    for (const traf of boxes(data, 'traf')) {
      const tf = one(traf, 'tfhd');
      if (u32(tf, 4) !== id) continue;
      const flags = u32(tf, 0);
      check(!(flags & ~0x2003b) && [1, 0x20000].includes(flags & 0x20001));
      const base = flags & 1 ? u64(tf, 8) : pos;
      let p = flags & 1 ? 16 : 8;
      if (flags & 2) { check(u32(tf, p) === 1); p += 4; }
      const duration = flags & 8 ? u32(tf, p) : u32(defaults, 12);
      if (flags & 8) p += 4;
      const size = flags & 16 ? u32(tf, p) : u32(defaults, 16);
      if (flags & 16) p += 4;
      const kind = flags & 32 ? u32(tf, p) : u32(defaults, 20);
      const dt = one(traf, 'tfdt');
      check(dt[0] <= 1 && (dt[0] ? u64(dt, 4) : u32(dt, 4)) === clock);
      let offset = base;
      for (const run of boxes(traf, 'trun')) {
        const f = u32(run, 0) & 0xffffff, count = u32(run, 4);
        check(run[0] <= 1 && !(f & ~0xf05) && !((f & 4) && (f & 1024)));
        let j = 8;
        if (f & 1) { offset = base + run.readInt32BE(j); j += 4; }
        const word = () => { j += 4; return u32(run, j - 4); };
        const first = f & 4 ? word() : kind;
        for (let i = 0; i < count; i++) {
          const step = f & 256 ? word() : duration;
          const n = f & 512 ? word() : size;
          const attr = f & 1024 ? word() : i ? kind : first;
          const composition = f & 2048 ? word() : 0;
          check(step > 0);
          // sample_is_non_sync_sample or sample_depends_on == 1 marks a delta frame.
          const key = !(attr & 0x10000) && ((attr >>> 24) & 3) !== 1;
          put(offset, n, clock + (run[0] ? composition | 0 : composition), key, step);
          offset += n;
          clock += step;
        }
        check(j === run.length);
      }
    }
  }
  return clock;
}

// Expand run-length tables only up to the declared, bounded number of samples.
function runs(data, count) {
  check(data[0] <= 1 && data.length === 8 + u32(data, 4) * 8);
  const values = [];
  for (let p = 8; p < data.length; p += 8) {
    const n = u32(data, p), value = data[0] ? data.readInt32BE(p + 4) : u32(data, p + 4);
    check(n > 0 && values.length + n <= count);
    for (let i = 0; i < n; i++) values.push(value);
  }
  check(values.length === count);
  return values;
}

function ordinary(table, put) {
  const sizes = one(table, 'stsz'), count = u32(sizes, 8);
  check(count > 0 && count <= MAX_SAMPLES && sizes.length === 12 + (u32(sizes, 4) ? 0 : count * 4));
  const steps = runs(one(table, 'stts'), count), ctts = one(table, 'ctts', true);
  const shift = ctts && runs(ctts, count);
  const sync = one(table, 'stss', true), keys = new Set();
  if (sync) {
    check(u32(sync, 4) <= count && sync.length === 8 + u32(sync, 4) * 4);
    let previous = 0;
    for (let i = 0; i < u32(sync, 4); i++) {
      const key = u32(sync, 8 + i * 4);
      check(key > previous && key <= count);
      keys.add(key);
      previous = key;
    }
  }
  const chunks = one(table, 'stsc'), small = one(table, 'stco', true), offsets = small || one(table, 'co64');
  check(offsets.length === 8 + u32(offsets, 4) * (small ? 4 : 8));
  check(u32(chunks, 8) === 1 && chunks.length === 8 + 12 * u32(chunks, 4));
  let j = 8, i = 0, clock = 0;
  for (let c = 1; c <= u32(offsets, 4); c++) {
    if (j + 12 < chunks.length && u32(chunks, j + 12) === c) j += 12;
    let offset = small ? u32(offsets, 4 + c * 4) : u64(offsets, c * 8);
    const amount = u32(chunks, j + 4);
    check(u32(chunks, j + 8) === 1 && amount && i + amount <= count);
    for (let a = 0; a < amount; a++, i++) {
      const size = u32(sizes, 4) || u32(sizes, 12 + i * 4);
      check(steps[i] > 0);
      put(offset, size, clock + (shift ? shift[i] : 0), !sync || keys.has(i + 1), steps[i]);
      offset += size;
      clock += steps[i];
    }
  }
  check(i === count && j + 12 === chunks.length);
  return clock;
}

/** @param {import('node:fs').Stats} info */
export const sampleRevision = info => [info.dev, info.ino, info.size, info.ctimeMs, info.mtimeMs].join('/');

/** @param {string} file @param {AbortSignal} [signal]
 * @returns {Promise<{width:number,height:number,limited709:boolean,revision:string,codec:string,description:string,samples:{offset:number,size:number,pts:number,key:boolean}[]}>} */
export async function avcSamples(file, signal) {
  signal?.throwIfAborted();
  // The caller already resolved the film's source. UNC shares and mapped
  // drives are ordinary filesystem paths. Do not interpret URLs or devices.
  const path = file.replaceAll('\\', '/');
  check(/\.mp4$/i.test(path) && !path.startsWith('//./') && !/^[a-z][a-z0-9+.-]+:\/\//i.test(path));
  const fd = await open(file, 'r');
  try {
    const info = await fd.stat();
    // A high-bitrate UHD background can exceed 256 MiB in seconds. Only
    // read box headers and tables (8 MiB total); readers separately cap
    // payloads per decode window and never fetch the whole source.
    check(info.isFile() && info.size <= 16 * 1024 ** 3);
    const parts = [], media = [];
    let moov, left = 8 * 1024 ** 2, headers = 0;
    let page, origin = 0;
    async function read(pos, n) {
      signal?.throwIfAborted();
      check(pos + n <= info.size);
      // A single SMB read typically covers moof, its run table, and the
      // following mdat header. Count all read-ahead against the same budget.
      if (!page || pos < origin || pos + n > origin + page.length) {
        const bytes = Math.min(info.size - pos, Math.max(n, 8192));
        check((left -= bytes) >= 0);
        origin = pos;
        page = Buffer.alloc(bytes);
        check((await fd.read(page, 0, bytes, pos)).bytesRead === bytes);
      }
      return page.subarray(pos - origin, pos - origin + n);
    }
    for (let pos = 0; pos < info.size;) {
      check(++headers <= 4096);
      const h = await read(pos, 8), type = h.toString('latin1', 4);
      const large = u32(h, 0) === 1, start = pos + (large ? 16 : 8);
      const end = pos + (large ? u64(await read(pos + 8, 8), 0) : u32(h, 0) || info.size - pos);
      check(end >= start && end <= info.size);
      if (type === 'moov') { check(!moov); moov = await read(start, end - start); }
      if (type === 'moof') parts.push({ pos, data: await read(start, end - start) });
      if (type === 'mdat') media.push({ start, end });
      pos = end;
    }
    check(moov && media.length);
    const { id, scale, table, width, height, avcc, edit, duration, limited709 } = header(moov);
    const samples = [], times = new Set();
    let block = 0, last = 0, finalStamp = -1, finalEnd = 0;
    function put(offset, size, stamp, key, step) {
      while (media[block] && offset >= media[block].end) block++;
      check(size > 4 && offset >= last && media[block] && offset >= media[block].start && offset + size <= media[block].end);
      last = offset + size;
      const pts = Math.round((stamp - edit) * 1e6 / scale);
      check(Number.isSafeInteger(pts) && pts >= 0 && !times.has(pts) && samples.length < MAX_SAMPLES);
      if (stamp - edit > finalStamp) {
        finalStamp = stamp - edit;
        finalEnd = finalStamp + step;
      }
      times.add(pts);
      samples.push({ offset, size, pts, key });
    }
    if (parts.length) check(u32(one(table, 'stsz'), 8) === 0);
    const length = parts.length ? fragments(moov, parts, id, put) : ordinary(table, put);
    check(samples[0]?.key && samples[0].pts === 0);
    if (duration) {
      const movie = one(moov, 'mvhd');
      // With VFR and B-frames the final presentation end can differ from total DTS.
      const ratio = u32(movie, movie[0] ? 20 : 12) / scale;
      check(duration > finalStamp * ratio && [length, finalEnd].some(end => Math.abs(duration - end * ratio) <= 1));
    }
    const after = await fd.stat();
    check(sampleRevision(after) === sampleRevision(info));
    signal?.throwIfAborted();
    return { width, height, limited709, revision: sampleRevision(info), codec: 'avc1.' + avcc.toString('hex', 1, 4).toUpperCase(), description: avcc.toString('base64'), samples };
  } finally {
    await fd.close();
  }
}
