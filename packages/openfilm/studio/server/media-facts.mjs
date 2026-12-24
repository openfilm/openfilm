// @ts-check
/**
 * What a picture's, a film's or a sound's own first bytes say of it: how large it is as it is shown (a photograph held
 * upright has its sides swapped), how long it lasts, when it was taken and with what. Read here rather than with
 * ffprobe, which takes a tenth of a second a file: these are a few small reads each, so a library of ten thousand files
 * is known in seconds (library-facts.mjs). What a file does not say this way is left out, and asked of ffprobe there.
 *
 *   JPEG                 its frame header, and its Exif (when, with what, which way up)
 *   PNG, GIF, WebP, BMP  their headers
 *   HEIC, HEIF, AVIF     its first picture's size and turn, and its Exif
 *   MP4, MOV, M4V, M4A   the film's header, and its picture track's size and turn
 *   WAV                  its header
 */
import { open } from 'node:fs/promises';

/**
 * `w` × `h` as shown; `d` how long it lasts (ms); `t` when it was taken (ms since 1970); `utc`: that time is a film
 * header's, which many cameras write in their own time and call it universal; `by`: the maker and the model that took it.
 * @typedef {{ w?: number, h?: number, d?: number, t?: number, utc?: true, by?: string }} MediaFacts
 */

const CHUNK = 64 << 10;

/** A file read in pieces of 64 KB, a piece kept until another is asked for: a header's walk is one or two reads. */
class Reader {
  /** @param {import('node:fs/promises').FileHandle} handle @param {number} size */
  constructor(handle, size) {
    this.handle = handle;
    this.size = size;
    this.at = 0;
    this.piece = Buffer.alloc(0);
  }

  /** `length` bytes from `offset` (fewer at the file's end). @param {number} offset @param {number} length */
  async bytes(offset, length) {
    if (offset < 0 || offset >= this.size) return Buffer.alloc(0);
    if (offset < this.at || offset + length > this.at + this.piece.length) {
      const want = Math.min(Math.max(length, CHUNK), this.size - offset);
      const buffer = Buffer.allocUnsafe(want);
      let have = 0;
      while (have < want) {
        const { bytesRead } = await this.handle.read(buffer, have, want - have, offset + have);
        if (!bytesRead) break;
        have += bytesRead;
      }
      this.at = offset;
      this.piece = buffer.subarray(0, have);
    }
    const from = offset - this.at;
    return this.piece.subarray(from, from + length);
  }
}

const KNOWN_FROM = Date.UTC(1995, 0, 1);
/** A time a camera could have written: not before there were any, and not to come (a day for its clock being off). */
const plausible = (/** @type {number} */ t) => t > KNOWN_FROM && t < Date.now() + 86400e3;

/** `2026:12:20 09:41:07` (and `+08:00`, when its file says) as a moment; none: this computer's own time. */
function exifTime(/** @type {string | undefined} */ said, /** @type {string | undefined} */ zone) {
  const m = /^(\d{4})[:-](\d\d)[:-](\d\d)[ T](\d\d):(\d\d):(\d\d)/.exec(said ?? '');
  if (!m) return undefined;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
  const z = /^([+-])(\d\d):?(\d\d)$/.exec(zone?.trim() ?? '');
  const t = z ? Date.UTC(y, mo - 1, d, h, mi, s) - (z[1] === '-' ? -1 : 1) * (Number(z[2]) * 60 + Number(z[3])) * 60e3
    : new Date(y, mo - 1, d, h, mi, s).getTime();
  return plausible(t) ? t : undefined;
}

/** The maker and the model as one name: many models begin with their maker (`Canon EOS R6`). */
function camera(/** @type {string | undefined} */ make, /** @type {string | undefined} */ model) {
  const a = make?.trim() ?? '';
  const b = model?.trim() ?? '';
  if (!a || !b) return b || a || undefined;
  return b.toLowerCase().startsWith(a.split(/\s/)[0].toLowerCase()) ? b : `${a} ${b}`;
}

/**
 * What an Exif says (its TIFF, from its byte order on).
 * @param {Buffer} tiff @returns {{ turn: number, t?: number, by?: string }}
 */
export function readExif(tiff) {
  const order = tiff.toString('latin1', 0, 2);
  if (order !== 'II' && order !== 'MM') return { turn: 1 };
  const little = order === 'II';
  const u16 = (/** @type {number} */ at) => (at + 2 <= tiff.length ? little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at) : 0);
  const u32 = (/** @type {number} */ at) => (at + 4 <= tiff.length ? little ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at) : 0);
  /** @type {Map<number, { type: number, count: number, at: number }>} */
  const found = new Map();
  const walk = (/** @type {number} */ at) => {
    const n = u16(at);
    if (!at || n > 512) return;
    for (let i = 0; i < n; i++) {
      const entry = at + 2 + i * 12;
      if (entry + 12 > tiff.length) return;
      found.set(u16(entry), { type: u16(entry + 2), count: u32(entry + 4), at: entry + 8 });
    }
  };
  const text = (/** @type {number} */ tag) => {
    const one = found.get(tag);
    if (!one || one.type !== 2 || one.count > 512) return undefined;
    const from = one.count > 4 ? u32(one.at) : one.at;
    return tiff.toString('latin1', from, from + one.count).replace(/\0[\s\S]*$/, '').trim() || undefined;
  };
  walk(u32(4));
  const turn = found.get(0x0112) ? u16(/** @type {{ at: number }} */ (found.get(0x0112)).at) : 1;
  const by = camera(text(0x010f), text(0x0110));
  const changed = text(0x0132);
  const more = found.get(0x8769);
  if (more) walk(u32(more.at));
  const t = exifTime(text(0x9003) ?? text(0x9004), text(0x9011) ?? text(0x9012)) ?? exifTime(changed, text(0x9010));
  return { turn: turn >= 1 && turn <= 8 ? turn : 1, ...(t ? { t } : {}), ...(by ? { by } : {}) };
}

/** Its sides as shown, turned a quarter or not. @returns {MediaFacts} */
const shown = (/** @type {number} */ w, /** @type {number} */ h, turned = false) => (w > 0 && h > 0 ? turned ? { w: h, h: w } : { w, h } : {});

/** @param {Reader} file @returns {Promise<MediaFacts>} */
async function jpeg(file) {
  /** @type {ReturnType<typeof readExif>} */
  let exif = { turn: 1 };
  let at = 2;
  for (let n = 0; n < 200; n++) {
    const head = await file.bytes(at, 10);
    if (head.length < 4) return {};
    if (head[0] !== 0xff) { at += 1; continue; }
    const mark = head[1];
    /* fill bytes, and marks with no length */
    if (mark === 0xff) { at += 1; continue; }
    if (mark === 0x01 || (mark >= 0xd0 && mark <= 0xd8)) { at += 2; continue; }
    if (mark === 0xd9 || mark === 0xda) return {};
    const length = head.readUInt16BE(2);
    /* a frame's header (C0 to CF, but the tables among them): its height, then its width */
    if (mark >= 0xc0 && mark <= 0xcf && mark !== 0xc4 && mark !== 0xc8 && mark !== 0xcc) {
      if (head.length < 9) return {};
      const { turn, ...rest } = exif;
      return { ...shown(head.readUInt16BE(7), head.readUInt16BE(5), turn > 4), ...rest };
    }
    if (mark === 0xe1 && exif.turn === 1 && !exif.t) {
      const body = Buffer.from(await file.bytes(at + 4, length - 2));
      if (body.toString('latin1', 0, 6) === 'Exif\0\0') exif = readExif(body.subarray(6));
    }
    at += 2 + length;
  }
  return {};
}

/** @param {Reader} file @returns {Promise<MediaFacts>} */
async function webp(file) {
  const b = await file.bytes(0, 30);
  if (b.length < 30) return {};
  const kind = b.toString('latin1', 12, 16);
  if (kind === 'VP8X') return shown(1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3));
  if (kind === 'VP8 ') return shown(b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff);
  if (kind === 'VP8L') { const bits = b.readUInt32LE(21); return shown((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1); }
  return {};
}

/**
 * The boxes from `from` to `to` of a file made of them (ISO base media: MP4, MOV, HEIC, AVIF): each its type, where its
 * content begins and ends.
 * @param {Reader} file @param {number} from @param {number} to
 */
async function* boxes(file, from, to) {
  let at = from;
  for (let n = 0; n < 4000 && at + 8 <= to; n++) {
    const head = await file.bytes(at, 16);
    if (head.length < 8) return;
    let size = head.readUInt32BE(0);
    let body = at + 8;
    if (size === 1) { if (head.length < 16) return; size = Number(head.readBigUInt64BE(8)); body = at + 16; }
    else if (size === 0) size = to - at;
    if (size < body - at) return;
    yield { type: head.toString('latin1', 4, 8), from: body, to: Math.min(at + size, to) };
    at += size;
  }
}

/** The first box of `type` between `from` and `to`. @param {Reader} file @param {number} from @param {number} to @param {string} type */
async function boxOf(file, from, to, type) {
  for await (const box of boxes(file, from, to)) if (box.type === type) return box;
  return null;
}

/**
 * A strip needs only the sync sample numbers and their times. For a constant-rate, unedited
 * AVC or ProRes track these come straight from the movie index, even when it follows many
 * hours of footage. Leave reordered frames, variable rates, fragments, edits and unusual
 * tables to ffprobe. The size table can be huge, so read only its count.
 * @param {string} abs @returns {Promise<{ length: number, time: (i: number) => number } | null>}
 */
export async function simpleKeyTimes(abs) {
  if (!/\.(mov|mp4|m4v)$/i.test(abs)) return null;
  const handle = await open(abs, 'r');
  try {
    const file = new Reader(handle, (await handle.stat()).size);
    /** @typedef {{ from: number, to: number }} Range */
    const child = async (/** @type {Range} */ parent, /** @type {string} */ name) => boxOf(file, parent.from, parent.to, name);
    const header = async (/** @type {Range | null} */ box, /** @type {number} */ n) =>
      box && box.to - box.from >= n ? file.bytes(box.from, n) : null;
    const movie = await boxOf(file, 0, file.size, 'moov');
    if (!movie || await child(movie, 'mvex')) return null;
    // The first track must be the video, to match v:0 even with auxiliary tracks.
    const track = await child(movie, 'trak');
    const media = track && await child(track, 'mdia');
    const info = media && await child(media, 'minf');
    const table = info && await child(info, 'stbl');
    if (!track || !media || !table) return null;
    const handler = await header(await child(media, 'hdlr'), 12);
    if (handler?.toString('latin1', 8, 12) !== 'vide') return null;
    const entry = await header(await child(table, 'stsd'), 16);
    if (!entry || entry.readUInt32BE(4) !== 1 || !/^(avc1|apco|apcs|apcn|apch|ap4h|ap4x)$/.test(entry.toString('latin1', 12, 16))) return null;
    for await (const box of boxes(file, table.from, table.to)) {
      if (['ctts', 'cslg', 'stps', 'sbgp', 'sgpd'].includes(box.type)) return null;
    }
    const ticks = await header(await child(table, 'stts'), 16);
    const sizes = await child(table, 'stsz');
    const size = await header(sizes, 12);
    const clock = await header(await child(media, 'mdhd'), 24);
    if (!clock || clock[0] > 1 || !ticks || ticks.readUInt32BE(4) !== 1 || !sizes || !size) return null;
    const scale = clock.readUInt32BE(clock[0] ? 20 : 12);
    const count = ticks.readUInt32BE(8), delta = ticks.readUInt32BE(12);
    if (!delta || !scale || !count || !Number.isSafeInteger(delta * count) || count !== size.readUInt32BE(8)) return null;
    if (!size.readUInt32BE(4) && sizes.to - sizes.from !== 12 + count * 4) return null;
    const edits = await child(track, 'edts');
    if (edits) {
      // An identity edit, common in camera files and FFmpeg remuxes.
      const edit = await header(await child(edits, 'elst'), 20);
      const head = await header(await child(movie, 'mvhd'), 24);
      if (!head || head[0] > 1 || !edit || edit[0] !== 0 || edit.readUInt32BE(4) !== 1
        || edit.readInt32BE(12) !== 0 || edit.readUInt32BE(16) !== 65536) return null;
      const unit = head.readUInt32BE(head[0] ? 20 : 12);
      if (!unit || edit.readUInt32BE(8) !== Math.ceil(count * delta * unit / scale)) return null;
    }
    const sync = await child(table, 'stss');
    // Without a sync table all samples are sync samples. Never expand an all-intra
    // recording into millions of timestamps just to choose a hundred pictures.
    const at = (/** @type {number} */ i) => Math.round((i * delta / scale) * 1e6) / 1e6;
    if (!sync) return { length: count, time: at };
    const n = (await header(sync, 8))?.readUInt32BE(4);
    if (!n || n > count || n > 262144 || sync.to - sync.from !== 8 + 4 * n) return null;
    const samples = await file.bytes(sync.from + 8, n * 4);
    let last = 0;
    for (let i = 0; i < n; i++) {
      const number = samples.readUInt32BE(4 * i);
      if (number <= last || number > count) return null;
      last = number;
    }
    return { length: n, time: (i) => at(samples.readUInt32BE(i * 4) - 1) };
  } finally { await handle.close(); }
}

/** Seconds from 1904 (a film's header counts from there) to 1970. */
const FROM_1904 = 2082844800;

/** @param {Reader} file @returns {Promise<MediaFacts>} */
async function film(file) {
  const moov = await boxOf(file, 0, file.size, 'moov');
  if (!moov) return {};
  /** @type {MediaFacts} */
  const facts = {};
  /** @type {string | undefined} */
  let make;
  /** @type {string | undefined} */
  let model;
  for await (const box of boxes(file, moov.from, moov.to)) {
    if (box.type === 'mvhd') {
      const b = await file.bytes(box.from, 36);
      const wide = b[0] === 1;
      if (b.length < (wide ? 32 : 20)) continue;
      const made = wide ? Number(b.readBigUInt64BE(4)) : b.readUInt32BE(4);
      const scale = b.readUInt32BE(wide ? 20 : 12);
      const long = wide ? Number(b.readBigUInt64BE(24)) : b.readUInt32BE(16);
      if (scale && long && long < 0xffffffff) facts.d = Math.round((long / scale) * 1000);
      const t = (made - FROM_1904) * 1000;
      if (made && plausible(t)) { facts.t = t; facts.utc = true; }
    } else if (box.type === 'trak' && !facts.w) {
      const tkhd = await boxOf(file, box.from, box.to, 'tkhd');
      if (!tkhd) continue;
      const b = await file.bytes(tkhd.from, 96);
      const wide = b[0] === 1;
      const matrix = wide ? 52 : 40;
      if (b.length < matrix + 44) continue;
      const w = b.readUInt32BE(matrix + 36) / 65536;
      const h = b.readUInt32BE(matrix + 40) / 65536;
      /* a phone held upright: the picture is turned a quarter by its matrix (its first number 0, its second not) */
      const turned = b.readInt32BE(matrix) === 0 && b.readInt32BE(matrix + 4) !== 0;
      if (w >= 1 && h >= 1) Object.assign(facts, shown(Math.round(w), Math.round(h), turned));
    } else if (box.type === 'meta' && box.to - box.from < 1 << 20) {
      /* a phone's own words of it: when it was taken, in the time of the place, and with what */
      const words = appleWords(Buffer.from(await file.bytes(box.from, box.to - box.from)));
      const said = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.\d+)?([+-]\d\d:?\d\d|Z)?$/.exec(words.get('com.apple.quicktime.creationdate') ?? '');
      const t = said ? exifTime(said[1], said[2] === 'Z' ? '+00:00' : said[2]) : undefined;
      if (t) { facts.t = t; delete facts.utc; }
      make = words.get('com.apple.quicktime.make');
      model = words.get('com.apple.quicktime.model');
    }
  }
  const by = camera(make, model);
  if (by) facts.by = by;
  return facts;
}

/** The names and the words in a QuickTime `meta` box (`keys` and `ilst`). @param {Buffer} meta */
function appleWords(meta) {
  /** @type {Map<string, string>} */
  const words = new Map();
  /** @type {string[]} */
  const names = [];
  const each = (/** @type {number} */ from, /** @type {number} */ to, /** @type {(type: string, from: number, to: number, raw: number) => void} */ run) => {
    for (let at = from; at + 8 <= to;) {
      const size = meta.readUInt32BE(at);
      if (size < 8 || at + size > to) return;
      run(meta.toString('latin1', at + 4, at + 8), at + 8, at + size, meta.readUInt32BE(at + 4));
      at += size;
    }
  };
  each(0, meta.length, (type, from, to) => {
    if (type === 'keys') each(from + 8, to, (_, a, b) => { names.push(meta.toString('utf8', a, b)); });
    if (type === 'ilst') each(from, to, (_, a, b, raw) => {
      const name = names[raw - 1];
      if (name) each(a, b, (inner, x, y) => { if (inner === 'data' && y - x > 8) words.set(name, meta.toString('utf8', x + 8, y)); });
    });
  });
  return words;
}

/** @param {Reader} file @returns {Promise<MediaFacts>} */
async function heif(file) {
  const meta = await boxOf(file, 0, file.size, 'meta');
  if (!meta || meta.to - meta.from > 4 << 20) return {};
  const b = Buffer.from(await file.bytes(meta.from, meta.to - meta.from));
  const inside = new Reader(/** @type {any} */ ({ read: async () => ({ bytesRead: 0 }) }), b.length);
  inside.piece = b;
  /** @type {Map<string, { from: number, to: number }>} */
  const top = new Map();
  /* four bytes of version and flags, then its boxes */
  for await (const box of boxes(inside, 4, b.length)) top.set(box.type, box);
  const pitm = top.get('pitm');
  const first = pitm ? (b[pitm.from] === 0 ? b.readUInt16BE(pitm.from + 4) : b.readUInt32BE(pitm.from + 4)) : 0;
  /** @type {MediaFacts} */
  let facts = {};
  const iprp = top.get('iprp');
  if (iprp) {
    /** @type {{ type: string, from: number }[]} */
    const props = [];
    /** @type {number[]} */
    let mine = [];
    for await (const box of boxes(inside, iprp.from, iprp.to)) {
      if (box.type === 'ipco') for await (const prop of boxes(inside, box.from, box.to)) props.push({ type: prop.type, from: prop.from });
      if (box.type === 'ipma') {
        const version = b[box.from];
        const wide = (b[box.from + 3] & 1) === 1;
        let at = box.from + 8;
        for (let n = b.readUInt32BE(box.from + 4); n > 0 && at + 3 <= box.to; n--) {
          const id = version < 1 ? b.readUInt16BE(at) : b.readUInt32BE(at);
          at += version < 1 ? 2 : 4;
          const count = b[at++];
          const list = [];
          for (let i = 0; i < count && at < box.to; i++) { list.push(wide ? b.readUInt16BE(at) & 0x7fff : b[at] & 0x7f); at += wide ? 2 : 1; }
          if (id === first) mine = list;
        }
      }
    }
    let quarter = false;
    let size = null;
    for (const i of mine) {
      const prop = props[i - 1];
      if (prop?.type === 'ispe') size = { w: b.readUInt32BE(prop.from + 4), h: b.readUInt32BE(prop.from + 8) };
      if (prop?.type === 'irot') quarter = (b[prop.from] & 1) === 1;
    }
    if (size) facts = shown(size.w, size.h, quarter);
  }
  const exif = await heifExif(file, b, inside, top);
  if (exif) { const { t, by } = readExif(exif); facts = { ...facts, ...(t ? { t } : {}), ...(by ? { by } : {}) }; }
  return facts;
}

/**
 * A HEIC's Exif: the item that says it is one, where its bytes are in the file.
 * @param {Reader} file @param {Buffer} b @param {Reader} inside @param {Map<string, { from: number, to: number }>} top
 */
async function heifExif(file, b, inside, top) {
  const iinf = top.get('iinf');
  const iloc = top.get('iloc');
  if (!iinf || !iloc) return null;
  let id = 0;
  for await (const box of boxes(inside, iinf.from + (b[iinf.from] === 0 ? 6 : 8), iinf.to)) {
    if (box.type !== 'infe') continue;
    const version = b[box.from];
    if (version < 2) continue;
    const at = box.from + 4 + (version === 2 ? 2 : 4);
    if (b.toString('latin1', at + 2, at + 6) === 'Exif') { id = version === 2 ? b.readUInt16BE(box.from + 4) : b.readUInt32BE(box.from + 4); break; }
  }
  if (!id) return null;
  const version = b[iloc.from];
  const sizes = b.readUInt16BE(iloc.from + 4);
  const [offsetSize, lengthSize, baseSize, indexSize] = [sizes >> 12, (sizes >> 8) & 15, (sizes >> 4) & 15, version ? sizes & 15 : 0];
  const number = (/** @type {number} */ at, /** @type {number} */ size) => (size === 4 ? b.readUInt32BE(at) : size === 8 ? Number(b.readBigUInt64BE(at)) : 0);
  let at = iloc.from + 6;
  const count = version < 2 ? b.readUInt16BE(at) : b.readUInt32BE(at);
  at += version < 2 ? 2 : 4;
  for (let n = 0; n < count && at + 6 <= iloc.to; n++) {
    const item = version < 2 ? b.readUInt16BE(at) : b.readUInt32BE(at);
    at += version < 2 ? 2 : 4;
    /* where it is counted from: the file (0) is what cameras write */
    const from = version ? b.readUInt16BE(at) & 15 : 0;
    if (version) at += 2;
    at += 2;
    const base = number(at, baseSize);
    at += baseSize;
    const extents = b.readUInt16BE(at);
    at += 2;
    for (let i = 0; i < extents; i++) {
      at += indexSize;
      const offset = number(at, offsetSize);
      at += offsetSize;
      const length = number(at, lengthSize);
      at += lengthSize;
      if (item !== id || from !== 0 || length < 8 || length > 1 << 20) continue;
      const bytes = Buffer.from(await file.bytes(base + offset, length));
      /* four bytes say how far on its TIFF begins */
      const tiff = 4 + (bytes.length > 4 ? bytes.readUInt32BE(0) : 0);
      return tiff < bytes.length ? bytes.subarray(tiff) : null;
    }
  }
  return null;
}

/** @param {Reader} file @returns {Promise<MediaFacts>} */
async function wav(file) {
  let rate = 0;
  for (let at = 12, n = 0; n < 64; n++) {
    const head = await file.bytes(at, 24);
    if (head.length < 8) return {};
    const type = head.toString('latin1', 0, 4);
    const size = head.readUInt32LE(4);
    if (type === 'fmt ' && head.length >= 20) rate = head.readUInt32LE(16);
    if (type === 'data') return rate ? { d: Math.round((Math.min(size, file.size - at - 8) / rate) * 1000) } : {};
    at += 8 + size + (size & 1);
  }
  return {};
}

/**
 * What the file at `abs` says of itself; null when it is of a kind not read here, or says too little (the caller asks
 * ffprobe). A file that cannot be opened throws.
 * @param {string} abs @returns {Promise<MediaFacts | null>}
 */
export async function mediaFacts(abs) {
  const handle = await open(abs, 'r');
  try {
    const file = new Reader(handle, (await handle.stat()).size);
    const b = Buffer.from(await file.bytes(0, 32));
    if (b.length < 12) return {};
    /** @type {MediaFacts} */
    let facts = {};
    const brand = b.toString('latin1', 4, 8) === 'ftyp' ? b.toString('latin1', 8, 12) : null;
    if (b[0] === 0xff && b[1] === 0xd8) facts = await jpeg(file);
    else if (b.toString('latin1', 1, 4) === 'PNG') facts = shown(b.readUInt32BE(16), b.readUInt32BE(20));
    else if (b.toString('latin1', 0, 3) === 'GIF') facts = shown(b.readUInt16LE(6), b.readUInt16LE(8));
    else if (b.toString('latin1', 0, 2) === 'BM' && b.length > 25) facts = shown(b.readInt32LE(18), Math.abs(b.readInt32LE(22)));
    else if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') facts = await webp(file);
    else if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WAVE') facts = await wav(file);
    else if (brand && /^(heic|heix|hevc|heim|heis|mif1|msf1|avif|avis)$/.test(brand)) facts = await heif(file);
    else if (brand || ['moov', 'mdat', 'wide', 'free', 'skip'].includes(b.toString('latin1', 4, 8))) facts = await film(file);
    else return null;
    return facts.w || facts.d ? facts : null;
  } finally { await handle.close(); }
}
