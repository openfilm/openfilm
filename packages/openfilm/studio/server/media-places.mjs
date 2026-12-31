// @ts-check
/**
 * Where a clip or a photo was taken, kept out of what is shared (community-share.mjs, the film library's
 * community-film.mjs).
 *
 * A phone writes the place into each clip and photo, to a few metres: someone's home, as often as not. A film shared
 * with its media gave that to everyone who opened it, and nothing said so (River, 2026-12-30). Converting a clip does
 * not lose it either: ffmpeg writes it into the MP4, MKV or WebM it makes. So each file is looked into by what it is,
 * whatever its name, and what says the place is written over in the copy that goes out. The file keeps its size, and
 * its picture, sound, orientation and colours every byte: nothing is encoded again, nothing in it moves. The same file
 * always comes out the same, so its SHA-256 without the place can be known without making the copy (writtenOver).
 *
 *   placesIn(abs)                what in the file says where it was taken, as what to write over it; [] when nothing does
 *   takePlacesOut(abs)           that done to the file itself: only ever to a copy of the person's
 *   withoutPlaces(abs, folder)   the file to send for `abs`: itself when it names no place, else a copy that does not
 *   writtenOver(source, places)  a file's bytes as they are read, what is to be written over them already so
 *
 * Read: MP4, MOV, M4A and 3GP (the movie's own notes and each track's, their XMP, and the tracks action cameras and
 * drones keep the way they went in), MKV and WebM (their tags), JPEG, PNG, WebP, HEIC, AVIF and TIFF (EXIF and XMP,
 * a picture's own movie too).
 */
import { randomUUID } from 'node:crypto';
import { chmod, mkdir, open, stat, utimes } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { crc32 } from 'node:zlib';
import { cloneFile } from './clone.mjs';

/** @typedef {{ at: number, size: number, bytes?: Buffer }} Place what to write over a file, from `at`: `bytes`, or `size` zeros */
/** @typedef {(at: number, size: number) => Promise<Buffer>} Read */
/** @typedef {{ type: string, at: number, body: number, end: number }} Box a part of a movie, where it is in what holds it */

const MIB = 1024 * 1024;
/** A photo, or a movie's notes, is read whole up to this size. */
const WHOLE_MAX = 512 * MIB;
/** A note of the place, by the name a phone, a camera or a converter gives it. */
const NAMED = /location|gps|latitude|longitude/i;
/** The tracks action cameras, drones and camcorders write beside the picture: where they were, many times a second. */
const TELEMETRY = new Set(['gpmd', 'camm', 'djmd', 'dbgi', 'rtmd']);
/** The same as a drone writes it in words, a subtitle track. */
const TOLD = /\b(?:GPS|HOME|lat(?:itude)?|lon(?:gitude)?)\b\s*[:=(]?\s*\(?\s*[-+]?\d+\.\d+/i;
const PHOTO = /^(?:hei[cxms]|hev[cxms]|mif1|msf1|avi[fs])$/;
const MOVIE = /^(?:ftyp|moov|mdat|wide|free|skip|pnot)$/;
/** XMP's: `exif:GPSLatitude="…"`, `<exif:GPSLatitude>…</exif:GPSLatitude>`, a drone's `drone-dji:GpsLatitude`. */
const XMP = /[\w-]+:(?:G[Pp][Ss]\w+|Latitude|Longitude)\s*=\s*(?:"[^"]*"|'[^']*')|<([\w-]+:(?:G[Pp][Ss]\w+|Latitude|Longitude))\b[^>]*>[^<]*<\/\1>/g;
/** A place written as ISO 6709 (+12.3456+098.7654+010.000/), as clips have it, wherever a maker's own note holds it. */
const ISO_6709 = /[+-]\d{2,6}\.\d{2,}[+-]\d{3,7}\.\d{2,}(?:[+-]\d+(?:\.\d+)?)?\/?/g;

const u32 = (/** @type {Buffer} */ buf, /** @type {number} */ at) => (at >= 0 && at + 4 <= buf.length ? buf.readUInt32BE(at) : 0);
const chars = (/** @type {Buffer} */ buf, /** @type {number} */ from, /** @type {number} */ to) => buf.toString('latin1', Math.max(0, from), Math.max(0, to));

/** What `now` has otherwise than `was`, as what to write over the file they are of, from `base` in it. @param {Buffer} was @param {Buffer} now @param {number} [base] @returns {Place[]} */
function changes(was, now, base = 0) {
  /** @type {Place[]} */
  const out = [];
  if (was.equals(now)) return out;
  let from = -1, last = -1;
  const add = () => { if (from >= 0) out.push({ at: base + from, size: last + 1 - from, bytes: Buffer.from(now.subarray(from, last + 1)) }); };
  for (let i = 0; i < now.length; i += 1) {
    if (was[i] === now[i]) continue;
    if (from < 0 || i - last > 64) { add(); from = i; }
    last = i;
  }
  add();
  return out;
}

/** The place in words written over with spaces. @param {Buffer} buf */
function quietWords(buf) {
  const words = buf.toString('latin1');
  for (const pattern of [XMP, ISO_6709]) for (const found of words.matchAll(pattern)) buf.fill(0x20, found.index, found.index + found[0].length);
}

// ──────────────────────────────────────────────────────────────
//  Movies: MP4, MOV, M4A, 3GP
// ──────────────────────────────────────────────────────────────

/** The parts between `from` and `to`, up to the first that is not well formed. @param {Buffer} buf @param {number} from @param {number} to @returns {Box[]} */
function boxes(buf, from, to) {
  const out = [];
  for (let at = from; at + 8 <= to;) {
    let size = u32(buf, at), body = at + 8;
    if (size === 1 && at + 16 <= to) { size = Number(buf.readBigUInt64BE(at + 8)); body = at + 16; } else if (size === 0) size = to - at;
    if (size < body - at || at + size > to) break;
    out.push({ type: chars(buf, at + 4, at + 8), at, body, end: at + size });
    at += size;
  }
  return out;
}

/** A part made one that players pass over, empty. @param {Buffer} buf @param {Box} box */
function hide(buf, box) {
  buf.write('free', box.at + 4, 'latin1');
  buf.fill(0, box.body, box.end);
}

/** The part at the end of `path` in `box`. @param {Buffer} buf @param {Box | undefined} box @param {string[]} path */
const inBox = (buf, box, ...path) => path.reduce((/** @type {Box | undefined} */ held, type) => held && boxes(buf, held.body, held.end).find((b) => b.type === type), box);

/** Where a track's samples are in the file: `base`, where its movie starts. @param {Buffer} buf @param {Box} stbl @param {number} base @returns {Place[]} */
function samplesOf(buf, stbl, base) {
  const parts = boxes(buf, stbl.body, stbl.end);
  const [stsz, stsc] = ['stsz', 'stsc'].map((type) => parts.find((b) => b.type === type));
  const chunks = parts.find((b) => b.type === 'stco' || b.type === 'co64');
  if (!stsz || !stsc || !chunks) return [];
  const wide = chunks.type === 'co64' ? 8 : 4;
  const most = (/** @type {Box} */ box, /** @type {number} */ skip, /** @type {number} */ each) => Math.min(u32(buf, box.body + skip - 4), Math.floor((box.end - box.body - skip) / each));
  const same = u32(buf, stsz.body + 4);
  const count = same ? u32(buf, stsz.body + 8) : most(stsz, 12, 4);
  const runs = most(stsc, 8, 12);
  /** @type {Place[]} */
  const out = [];
  let sample = 0, run = 0;
  for (let chunk = 0; chunk < most(chunks, 8, wide) && sample < count; chunk += 1) {
    while (run + 1 < runs && u32(buf, stsc.body + 8 + (run + 1) * 12) <= chunk + 1) run += 1;
    const held = Math.min(u32(buf, stsc.body + 12 + run * 12), count - sample);
    let size = same * held;
    if (!same) for (let i = 0; i < held; i += 1) size += u32(buf, stsz.body + 12 + (sample + i) * 4);
    sample += held;
    const at = chunks.body + 8 + chunk * wide;
    if (size) out.push({ at: base + (wide === 8 ? Number(buf.readBigUInt64BE(at)) : u32(buf, at)), size });
  }
  return out;
}

/** The samples of a track that says where the camera was; null for any other track. @param {Buffer} buf @param {Box} trak @param {Read} read @param {number} base */
async function telemetry(buf, trak, read, base) {
  const stbl = inBox(buf, trak, 'mdia', 'minf', 'stbl');
  const stsd = inBox(buf, stbl, 'stsd');
  if (!stbl || !stsd) return null;
  const format = chars(buf, stsd.body + 12, stsd.body + 16);
  if (TELEMETRY.has(format) || (format === 'mebx' && NAMED.test(chars(buf, stsd.body, stsd.end)))) return samplesOf(buf, stbl, base);
  if (format !== 'text' && format !== 'tx3g') return null;
  const samples = samplesOf(buf, stbl, base);
  const first = samples[0] && await read(samples[0].at, Math.min(samples[0].size, 4096));
  return first && TOLD.test(first.toString('latin1')) ? samples : null;
}

/** A movie's notes (`meta`): those that name the place taken out of their list, the room they leave kept. @param {Buffer} buf @param {Box} meta */
function quietNotes(buf, meta) {
  /* QuickTime's starts with its parts, MPEG-4's with a version first */
  const parts = boxes(buf, meta.body + (chars(buf, meta.body + 4, meta.body + 8) === 'hdlr' ? 0 : 4), meta.end);
  const list = parts.find((b) => b.type === 'ilst'), keys = parts.find((b) => b.type === 'keys');
  if (!list || list.body - list.at !== 8) return;
  /** @type {string[]} each note's name, by its number from 1 */
  const names = [''];
  if (keys) {
    for (let at = keys.body + 8, size = u32(buf, at); size >= 8 && at + size <= keys.end; at += size, size = u32(buf, at)) names.push(chars(buf, at + 8, at + size));
  }
  const notes = boxes(buf, list.body, list.end);
  const kept = notes.filter((note) => {
    if (keys) return !NAMED.test(names[u32(buf, note.at + 4)] ?? '');
    if (note.type === '----') return !boxes(buf, note.body, note.end).some((b) => b.type === 'name' && NAMED.test(chars(buf, b.body, b.end)));
    return note.type !== '\xa9xyz';
  }).map((note) => Buffer.from(buf.subarray(note.at, note.end)));
  if (kept.length === notes.length) return;
  const held = Buffer.concat(kept);
  const free = list.body + held.length;
  buf.fill(0, list.body, list.end);
  held.copy(buf, list.body);
  buf.writeUInt32BE(free - list.at, list.at);
  buf.writeUInt32BE(list.end - free, free);
  buf.write('free', free + 4, 'latin1');
}

/** Each part of a movie that says the place, written over in `buf`; the samples to write over come back. @param {Buffer} buf @param {number} from @param {number} to @param {Read} read @param {number} base @returns {Promise<Place[]>} */
async function quietMovie(buf, from, to, read, base) {
  /** @type {Place[]} */
  const out = [];
  for (const box of boxes(buf, from, to)) {
    if (box.type === 'trak') {
      const samples = await telemetry(buf, box, read, base);
      if (samples) { out.push(...samples); hide(buf, box); continue; }
    }
    if (box.type === 'moov' || box.type === 'trak' || box.type === 'udta') out.push(...await quietMovie(buf, box.body, box.end, read, base));
    else if (box.type === 'meta') quietNotes(buf, box);
    else if (box.type === '\xa9xyz' || box.type === 'loci' || (box.type === 'GPMF' && buf.subarray(box.body, box.end).includes('GPS'))) hide(buf, box);
  }
  return out;
}

/** A movie's places, from `base` to `end` of the file. @param {Read} read @param {number} base @param {number} end @returns {Promise<Place[]>} */
async function moviePlaces(read, base, end) {
  /** @type {Place[]} */
  const out = [];
  for (let at = base; at + 8 <= end;) {
    const head = await read(at, Math.min(16, end - at));
    const type = chars(head, 4, 8);
    let size = u32(head, 0);
    if (size === 1 && head.length === 16) size = Number(head.readBigUInt64BE(8)); else if (size === 0) size = end - at;
    if (size < 8 || at + size > end) break;
    if (['moov', 'udta', 'meta', 'uuid'].includes(type) && size <= WHOLE_MAX) {
      const was = await read(at, size);
      const now = Buffer.from(was);
      out.push(...await quietMovie(now, 0, now.length, read, base));
      quietWords(now);
      out.push(...changes(was, now, at));
    }
    at += size;
  }
  return out.filter((place) => place.at >= base && place.at + place.size <= end);
}

// ──────────────────────────────────────────────────────────────
//  MKV and WebM
// ──────────────────────────────────────────────────────────────

const SEGMENT = 0x18538067, TAGS = 0x1254c367, TAG = 0x7373, SIMPLE_TAG = 0x67c8, TAG_NAME = 0x45a3, CRC = 0xbf, VOID = 0xec;

/** A number as these files write one, its length in its first byte; `whole`: with that mark, as an id is. @param {Buffer} buf @param {number} at @param {boolean} whole */
function vint(buf, at, whole) {
  const first = buf[at] ?? 0;
  const length = Math.clz32(first) - 23;
  if (!first || at + length > buf.length) return null;
  let value = whole ? first : first & (0xff >> length);
  let open = value === 0xff >> length;
  for (let i = 1; i < length; i += 1) { value = value * 256 + buf[at + i]; open &&= buf[at + i] === 0xff; }
  return { value, length, open };
}

/** The element at `at`; `open`: one whose end is not said. @param {Buffer} buf @param {number} at */
function elementAt(buf, at) {
  const id = vint(buf, at, true), size = id && vint(buf, at + id.length, false);
  if (!id || !size) return null;
  const body = at + id.length + size.length;
  return { id: id.value, at, body, end: body + size.value, open: size.open };
}

/** @param {Buffer} buf @param {number} from @param {number} to */
function elements(buf, from, to) {
  const out = [];
  for (let at = from; at < to;) {
    const found = elementAt(buf, at);
    if (!found || found.open || found.end > to) break;
    out.push(found);
    at = found.end;
  }
  return out;
}

/** An element made one that players pass over, empty, of the size it was. @param {Buffer} buf @param {{ at: number, body: number, end: number }} element */
function voidElement(buf, { at, body, end }) {
  const length = Math.min(8, body - at - 1);
  let size = BigInt(end - at - 1 - length) | (1n << BigInt(7 * length));
  buf.fill(0, at, end);
  buf[at] = VOID;
  for (let i = length; i > 0; i -= 1) { buf[at + i] = Number(size & 0xffn); size >>= 8n; }
}

/** The tags that name the place made empty; whether any was. @param {Buffer} buf @param {number} from @param {number} to */
function quietTags(buf, from, to) {
  let changed = false;
  const held = elements(buf, from, to);
  for (const element of held) {
    if (element.id !== TAG && element.id !== SIMPLE_TAG) continue;
    const name = element.id === SIMPLE_TAG && elements(buf, element.body, element.end).find((e) => e.id === TAG_NAME);
    if (name && NAMED.test(chars(buf, name.body, name.end))) { voidElement(buf, element); changed = true; }
    else if (quietTags(buf, element.body, element.end)) changed = true;
  }
  /* their checksum is of what they were */
  if (changed) for (const element of held) if (element.id === CRC) voidElement(buf, element);
  return changed;
}

/** @param {Read} read @param {number} end @returns {Promise<Place[]>} */
async function webPlaces(read, end) {
  /** @type {Place[]} */
  const out = [];
  let to = end;
  for (let at = 0; at < to;) {
    const found = elementAt(await read(at, Math.min(12, to - at)), 0);
    if (!found) break;
    if (found.id === SEGMENT) { if (!found.open) to = Math.min(end, at + found.end); at += found.body; continue; }
    if (found.open || at + found.end > to) break;
    if (found.id === TAGS && found.end <= WHOLE_MAX) {
      const was = await read(at, found.end);
      const now = Buffer.from(was);
      quietTags(now, found.body, found.end);
      quietWords(now);
      out.push(...changes(was, now, at));
    }
    at += found.end;
  }
  return out;
}

// ──────────────────────────────────────────────────────────────
//  Photos: JPEG, PNG, WebP, HEIC, AVIF, TIFF
// ──────────────────────────────────────────────────────────────

const LITTLE = Buffer.from('II*\0', 'latin1'), BIG = Buffer.from('MM\0*', 'latin1'), PNG = Buffer.from('\x89PNG\r\n\x1a\n', 'latin1');
const GPS = 0x8825;
/** The bytes a value of each EXIF type takes. */
const TYPE_BYTES = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4];

/** What EXIF says of the place, and its mention of it, written over. @param {Buffer} buf @param {number} base where its own numbering starts */
function quietExif(buf, base) {
  const little = buf[base] === 0x49;
  const n16 = (/** @type {number} */ at) => (at + 2 <= buf.length ? (little ? buf.readUInt16LE(at) : buf.readUInt16BE(at)) : 0);
  const n32 = (/** @type {number} */ at) => (at + 4 <= buf.length ? (little ? buf.readUInt32LE(at) : buf.readUInt32BE(at)) : 0);
  const main = base + n32(base + 4), count = n16(main), next = main + 2 + count * 12;
  if (!count || next + 4 > buf.length) return;
  for (let at = main + 2; at < next; at += 12) {
    if (n16(at) !== GPS) continue;
    const place = base + n32(at + 8), said = n16(place);
    if (place + 2 + said * 12 > buf.length) return;
    const notes = Array.from({ length: said }, (_, i) => place + 2 + i * 12);
    /* a camera that writes only which version of these notes it knows says no place */
    if (!notes.some((note) => n16(note) !== 0)) return;
    for (const note of notes) {
      const size = (TYPE_BYTES[n16(note + 2)] ?? 0) * n32(note + 4), from = base + n32(note + 8);
      if (size > 4 && size <= 65_536 && from + size <= buf.length) buf.fill(0, from, from + size);
    }
    buf.fill(0, place, place + 2 + said * 12);
    buf.copyWithin(at, at + 12, next + 4);
    buf.fill(0, next - 8, next + 4);
    if (little) buf.writeUInt16LE(count - 1, main); else buf.writeUInt16BE(count - 1, main);
    return;
  }
}

/** @param {Buffer} was @returns {Promise<Place[]>} */
async function photoPlaces(was) {
  const now = Buffer.from(was);
  for (const mark of [LITTLE, BIG]) {
    for (let at = now.indexOf(mark); at >= 0; at = now.indexOf(mark, at + 4)) {
      const first = mark === LITTLE ? now.subarray(at + 4, at + 8).equals(Buffer.from([8, 0, 0, 0])) : u32(now, at + 4) === 8;
      if (at === 0 || first || chars(now, at - 6, at) === 'Exif\0\0') quietExif(now, at);
    }
  }
  quietWords(now);
  /* the moment a phone keeps with a photo is a movie of its own, after the picture */
  for (let at = now.indexOf('ftyp'), n = 0; at >= 4 && n < 8; at = now.indexOf('ftyp', at + 4), n += 1) {
    for (const place of await moviePlaces(async (from, size) => now.subarray(from, from + size), at - 4, now.length)) {
      if (place.bytes) place.bytes.copy(now, place.at); else now.fill(0, place.at, place.at + place.size);
    }
  }
  if (now.subarray(0, 8).equals(PNG)) {
    /* each part of a PNG says its own checksum */
    for (let at = 8; at + 12 <= now.length; at += 12 + u32(now, at)) {
      const end = at + 8 + u32(now, at);
      if (end + 4 > now.length) break;
      if (!now.subarray(at, end).equals(was.subarray(at, end))) now.writeUInt32BE(crc32(now.subarray(at + 4, end)), end);
    }
  }
  return changes(was, now);
}

// ──────────────────────────────────────────────────────────────

/** What in a file says where it was taken, as what to write over it, in the file's order; none for a file that says nothing of it. @param {string} abs @returns {Promise<Place[]>} */
export async function placesIn(abs) {
  const file = await open(abs, 'r');
  try {
    const { size } = await file.stat();
    /** @type {Read} */
    const read = async (at, wanted) => {
      const buf = Buffer.alloc(Math.max(0, Math.min(wanted, size - at)));
      let got = 0;
      while (got < buf.length) {
        const { bytesRead } = await file.read(buf, got, buf.length - got, at + got);
        if (!bytesRead) break;
        got += bytesRead;
      }
      return buf.subarray(0, got);
    };
    const head = await read(0, 16);
    const kind = chars(head, 4, 8);
    const photo = (kind === 'ftyp' && PHOTO.test(chars(head, 8, 12))) || (head[0] === 0xff && head[1] === 0xd8) || head.subarray(0, 8).equals(PNG)
      || (chars(head, 0, 4) === 'RIFF' && chars(head, 8, 12) === 'WEBP') || head.subarray(0, 4).equals(LITTLE) || head.subarray(0, 4).equals(BIG);
    let places = /** @type {Place[]} */ ([]);
    if (photo) { if (size <= WHOLE_MAX) places = await photoPlaces(await read(0, size)); }
    else if (MOVIE.test(kind)) places = await moviePlaces(read, 0, size);
    else if (u32(head, 0) === 0x1a45dfa3) places = await webPlaces(read, size);
    return places.sort((a, b) => a.at - b.at);
  } finally { await file.close(); }
}

/**
 * Where it was taken written over in the file itself, which keeps its dates: only ever a copy made to be sent, never
 * the person's own. @param {string} abs @param {Place[]} [places] placesIn's answer, when it is known
 * @returns {Promise<boolean>} whether it said any
 */
export async function takePlacesOut(abs, places) {
  const found = places ?? await placesIn(abs);
  if (!found.length) return false;
  const info = await stat(abs);
  /* a copy of what came off a camera's card is often one that may not be written to */
  if (!(info.mode & 0o200)) await chmod(abs, info.mode | 0o200);
  const file = await open(abs, 'r+');
  try {
    /* the track that says where its samples are goes last: broken off, the whole is done again */
    for (const { at, size, bytes } of [...found].sort((a, b) => Number(!!a.bytes) - Number(!!b.bytes))) {
      for (let done = 0; done < size;) {
        const piece = bytes ? bytes.subarray(done) : Buffer.alloc(Math.min(size - done, MIB));
        done += (await file.write(piece, 0, piece.length, at + done)).bytesWritten;
      }
    }
  } finally { await file.close(); }
  await utimes(abs, info.atime, info.mtime);
  return true;
}

/**
 * The file to send for one of the person's: itself when it names no place, else a copy of it, in `folder`, that does
 * not. @param {string} abs @param {string} folder made when it is needed; the caller's to remove
 */
export async function withoutPlaces(abs, folder) {
  const places = await placesIn(abs);
  if (!places.length) return abs;
  await mkdir(folder, { recursive: true });
  const to = join(folder, `${randomUUID()}${extname(abs)}`);
  await cloneFile(abs, to, { size: (await stat(abs)).size });
  await takePlacesOut(to, places);
  return to;
}

/** A file's bytes as `source` reads them from its start, `places` written over them. @param {AsyncIterable<Buffer>} source @param {Place[]} places */
export async function* writtenOver(source, places) {
  let from = 0, next = 0;
  for await (const read of source) {
    const to = from + read.length;
    let chunk = read;
    while (next < places.length && places[next].at + places[next].size <= from) next += 1;
    for (let i = next; i < places.length && places[i].at < to; i += 1) {
      const { at, size, bytes } = places[i];
      if (at + size <= from) continue;
      if (chunk === read) chunk = Buffer.from(read);
      const start = Math.max(at, from), end = Math.min(at + size, to);
      if (bytes) bytes.copy(chunk, start - from, start - at, end - at); else chunk.fill(0, start - from, end - from);
    }
    yield chunk;
    from = to;
  }
}
