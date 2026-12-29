// @ts-check
/**
 * A video of open groups of pictures, as a browser's player is sent it.
 *
 * HEVC is mostly written in open groups (a Mac's own encoder does, and x265 unless told not to): the few pictures shown
 * right before a key frame are stored after it, and need the group before to be decoded. A player asked for one of them
 * starts at that key frame all the same, its decoder drops them, and the key frame is shown in their place: a film
 * drawn picture by picture had about three wrong ones at every key frame. Chromium's reader of MP4 starts a group
 * earlier when the file says which of its key frames are such, in a `sync` sample group of its index (`moov`), and few
 * files do. So a player is sent the file with that table put in. The pictures stay where the index says they are: an
 * index that comes before them is sent after them instead, where a longer one moves nothing. Nothing is written, and
 * what a script reads is the file as it is.
 *
 * Asked for a picture around such a key frame, a player then decodes a group more: dragged through, 4K was up to a fifth
 * slower. So whoever drags is told where that is (`slow`), and passes over it (the film's timeline, passedOver).
 *
 * Not for a file in fragments (`moof`): its index is in pieces, and Chromium reads no such table for them.
 */
import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';

/** @typedef {{ type: string, at: number, body: number, end: number }} Box  from its size (`at`) to its `end` */
/** @typedef {(type: string) => Box | undefined} Tables  a track's tables, by their names */
/** @typedef {{ size: number, parts: (Buffer | [number, number])[] }} Sent  in order: the file from one place up to another, or bytes in place of its own */
/**
 * What a player is sent, and what it is of: the pictures' size and light, how long one lasts (seconds, on average), and
 * where a player sought decodes a group more (`slow`, in seconds as it counts them): from the first picture shown before
 * a key frame that opens a group up to the first it starts at that key frame for.
 * @typedef {Sent & { width: number, height: number, hlg: boolean, each: number, slow: [number, number][] }} Played
 */

const HEVC = new Set(['hvc1', 'hev1', 'dvh1', 'dvhe']);
/** The type of a key frame that may open a group (CRA), among HEVC's pieces: those under 32 are pictures. */
const CRA = 21, PICTURES = 32;
/** An index longer than this, of a recording of days, is not read. */
const LONGEST = 64 << 20;
/** How many key frames are looked at to tell open groups from closed ones: a file has one kind or the other. */
const LOOKED_AT = 8;
/** How many files are remembered. */
const KEPT = 512;
/** What each file is sent as, by its place and version. @type {Map<string, Promise<Played | null>>} */
const known = new Map();

/**
 * What a browser's player is sent for the video `file`; null: the file as it is. Read once for each version of it;
 * rejects when the file cannot be read.
 * @param {string} file @param {import('node:fs').Stats} stat @returns {Promise<Played | null>}
 */
export function asPlayed(file, stat) {
  const key = [file, stat.size, stat.mtimeMs, stat.ctimeMs, stat.ino].join('\0');
  let played = known.get(key);
  if (!played) {
    if (known.size >= KEPT) known.delete(/** @type {string} */ (known.keys().next().value));
    known.set(key, played = read(file, stat.size).catch((error) => {
      /* an index that is none; a disk that gave nothing may the next time, and is asked again */
      if (!error.syscall) return null;
      known.delete(key);
      throw error;
    }));
  }
  return played;
}

/**
 * The bytes from `start` through `end` of what is sent for `file`.
 * @param {string} file @param {Sent} played @param {number} start @param {number} end
 */
export async function* readPlayed(file, { parts }, start, end) {
  let at = 0;
  for (const part of parts) {
    const [from, to] = Buffer.isBuffer(part) ? [0, part.length] : part;
    const first = from + Math.max(0, start - at), last = Math.min(to, from + end + 1 - at);
    if (first < last) {
      if (Buffer.isBuffer(part)) yield part.subarray(first, last);
      else yield* createReadStream(file, { start: first, end: last - 1 });
    }
    at += to - from;
  }
}

/** The bytes of a file at a place in it, and its own box there, told from there.
 * @param {import('node:fs/promises').FileHandle} handle @param {number} size */
function reading(handle, size) {
  const bytes = async (/** @type {number} */ at, /** @type {number} */ length) => {
    const b = Buffer.allocUnsafe(Math.min(length, size - at));
    return b.subarray(0, (await handle.read(b, 0, b.length, at)).bytesRead);
  };
  return { bytes, boxAt: async (/** @type {number} */ at) => (at < size ? boxOf(await bytes(at, 16), 0, size - at) : null) };
}

/** A file's index, and where in it that is. @param {ReturnType<typeof reading>} file */
async function indexOf({ bytes, boxAt }) {
  let at = 0, moov = await boxAt(at);
  while (moov && moov.type !== 'moov') moov = await boxAt(at += moov.end);
  return !moov || moov.end > LONGEST ? null : { at, moov, index: await bytes(at, moov.end) };
}

/** Whether an MP4 or a MOV has one video, whose pictures are all described alike and shown in one stretch, after nothing at
 * most: what of it is shown when is then the same in every player.
 * @param {string} file @returns {Promise<boolean>} */
export async function plainTrack(file) {
  const handle = await open(file);
  try {
    const found = await indexOf(reading(handle, (await handle.stat()).size));
    if (!found) return false;
    const { index, moov } = found, all = boxes(index, moov);
    const [way, ...others] = all.filter((b) => b.type === 'trak').map((b) => wayTo(index, b)).filter((w) => w && kindOf(index, w) === 'vide');
    const stsd = way && tablesOf(index, /** @type {Box} */ (way.at(-1)))('stsd');
    // Not in pieces either (`mvex`): the index of such a file is not all here.
    if (!way || !stsd || others.length || index.readUInt32BE(stsd.body + 4) !== 1 || all.some((b) => b.type === 'mvex')) return false;
    const edits = editsOf(index, way[0]), shown = edits[0]?.from === -1 ? edits.slice(1) : edits;
    return shown.length <= 1 && shown.every(({ from, rate }) => from >= 0 && rate === 1);
  } catch { return false; } finally { await handle.close(); }
}

/** @param {string} file @param {number} size @returns {Promise<Played | null>} */
async function read(file, size) {
  const handle = await open(file);
  try {
    const { bytes, boxAt } = reading(handle, size), found = await indexOf({ bytes, boxAt });
    if (!found) return null;
    const { at, moov, index } = found;
    const ways = boxes(index, moov).filter((b) => b.type === 'trak').map((b) => wayTo(index, b));
    const way = ways.find((w) => w && HEVC.has(entryOf(index, w)?.type ?? ''));
    if (!way) return null;

    const stbl = /** @type {Box} */ (way.at(-1)), table = tablesOf(index, stbl);
    const { early, spans, count, length } = keysShownLate(index, stbl, table);
    if (!early.length) return null;
    const every = Math.ceil(early.length / LOOKED_AT), prefix = lengthBytes(index, way);
    const types = await Promise.all(early.filter((_, n) => n % every === 0).map(async (i) => {
      /* what may come before a picture: a mark, its parameters, a message */
      for (let place = placeOf(index, table, i), n = 0; n < 32; n++) {
        const b = await bytes(place, prefix + 1), type = (b[prefix] >> 1) & 63;
        if (type < PICTURES) return type;
        place += prefix + b.readUIntBE(0, prefix);
      }
      return null;
    }));
    /* the pictures before a key frame of another type need nothing of the group before */
    if (!types.includes(CRA)) return null;

    const before = ways.some((w) => w && chunksOf(index, tablesOf(index, /** @type {Box} */ (w.at(-1)))).some((place) => place > at));
    /* sent at the end, it is found there only when every box up to it says how long it is */
    if (before) for (let p = at + moov.end; p < size;) {
      const box = await boxAt(p);
      if (!box) return null;
      p += box.end;
    }
    return { ...withTable(size, at, moov, way, syncGroup(early, count), before), ...pictureOf(index, way), ...onClock(index, moov, way, length / count, spans) };
  } finally {
    await handle.close();
  }
}

/** The box at `at` of `b`, whole before `end`; null: none, or one that says no length (it goes on to the file's end).
 * @param {Buffer} b @param {number} at @param {number} end @returns {Box | null} */
function boxOf(b, at, end) {
  if (at + 8 > Math.min(end, b.length)) return null;
  const long = b.readUInt32BE(at) === 1, body = at + (long ? 16 : 8);
  const size = long ? Number(b.readBigUInt64BE(at + 8)) : b.readUInt32BE(at);
  return size >= body - at && at + size <= end ? { type: b.toString('latin1', at + 4, at + 8), at, body, end: at + size } : null;
}

/** The boxes in `parent`, from its body on or from further in. @param {Buffer} b @param {Box} parent @param {number} [from] */
function boxes(b, parent, from = parent.body) {
  const found = [];
  for (let box = boxOf(b, from, parent.end); box; box = boxOf(b, box.end, parent.end)) found.push(box);
  return found;
}

/** A track and the boxes in it down to its tables. @param {Buffer} b @param {Box} trak @returns {Box[] | null} */
function wayTo(b, trak) {
  const way = [trak];
  for (const type of ['mdia', 'minf', 'stbl']) {
    const next = boxes(b, /** @type {Box} */ (way.at(-1))).find((x) => x.type === type);
    if (!next) return null;
    way.push(next);
  }
  return way;
}

/** What a track is of: `vide`, `soun`. @param {Buffer} b @param {Box[]} way */
function kindOf(b, [, mdia]) {
  const says = boxes(b, mdia).find((x) => x.type === 'hdlr');
  return says ? b.toString('latin1', says.body + 8, says.body + 12) : '';
}

/** @param {Buffer} b @param {Box} stbl @returns {Tables} */
function tablesOf(b, stbl) {
  const all = boxes(b, stbl);
  return (type) => all.find((x) => x.type === type);
}

/** What a track's pictures are written as. @param {Buffer} b @param {Box[]} way */
function entryOf(b, way) {
  const stsd = tablesOf(b, /** @type {Box} */ (way.at(-1)))('stsd');
  return stsd ? boxOf(b, stsd.body + 8, stsd.end) : null;
}

/** How large a track's pictures are, and whether their light is HLG's. @param {Buffer} b @param {Box[]} way */
function pictureOf(b, way) {
  const entry = /** @type {Box} */ (entryOf(b, way)), color = boxes(b, entry, entry.body + 78).find((x) => x.type === 'colr');
  return { width: b.readUInt16BE(entry.body + 24), height: b.readUInt16BE(entry.body + 26), hlg: Boolean(color) && b.readUInt16BE(/** @type {Box} */ (color).body + 6) === 18 };
}

/** How many of a header's units of time are a second. @param {Buffer} b @param {Box} parent @param {string} type */
function scaleOf(b, parent, type) {
  const header = boxes(b, parent).find((x) => x.type === type);
  return header ? b.readUInt32BE(header.body + (b[header.body] === 1 ? 20 : 12)) : 0;
}

/** The first of a track's list of edits, three at most: how long each lasts, where in the track it begins (-1: nothing is
 * shown) and how fast it goes. @param {Buffer} b @param {Box} trak */
function editsOf(b, trak) {
  const edts = boxes(b, trak).find((x) => x.type === 'edts'), elst = edts && boxes(b, edts).find((x) => x.type === 'elst');
  const edits = [];
  if (elst) for (let n = Math.min(3, b.readUInt32BE(elst.body + 4)), p = elst.body + 8, long = b[elst.body] === 1; n > 0; n--, p += long ? 20 : 12) {
    edits.push({ ...(long ? { lasts: Number(b.readBigUInt64BE(p)), from: Number(b.readBigInt64BE(p + 8)) } : { lasts: b.readUInt32BE(p), from: b.readInt32BE(p + 4) }),
      rate: b.readInt32BE(p + (long ? 16 : 8)) / 65536 });
  }
  return edits;
}

/**
 * How long a picture of a track lasts and the times `spans`, in seconds as a player counts them: from where the track's
 * list of edits starts to show it, after the nothing it may show first. No times where that list says more than this.
 * @param {Buffer} b @param {Box} moov @param {Box[]} way @param {number} each @param {[number, number][]} spans
 * @returns {{ each: number, slow: [number, number][] }}
 */
function onClock(b, moov, [trak, mdia], each, spans) {
  const scale = scaleOf(b, mdia, 'mdhd');
  const edits = editsOf(b, trak);
  const nothing = edits[0]?.from === -1 ? /** @type {{ lasts: number }} */ (edits.shift()).lasts / scaleOf(b, moov, 'mvhd') : 0, from = edits[0]?.from ?? 0;
  if (!scale || !Number.isFinite(nothing) || edits.length > 1) return { each: 0, slow: [] };
  return { each: each / scale, slow: spans.map(([a, z]) => [(a - from) / scale + nothing, (z - from) / scale + nothing]) };
}

/** How many bytes say the length of each piece of a picture. @param {Buffer} b @param {Box[]} way */
function lengthBytes(b, way) {
  const entry = /** @type {Box} */ (entryOf(b, way));
  const config = boxes(b, entry, entry.body + 78).find((x) => x.type === 'hvcC');
  return config ? (b[config.body + 21] & 3) + 1 : 4;
}

/**
 * How many pictures the track has and how long they last together, and which of its key frames (their places in the order
 * of the file, from 0) are shown after a picture stored behind them, with the time around each where a player sought
 * decodes a group more (`spans`, as the track counts). None when the file names those that open a group itself.
 * @param {Buffer} b @param {Box} stbl @param {Tables} table
 */
function keysShownLate(b, stbl, table) {
  const none = { early: [], spans: [], count: 0, length: 0 };
  const sizes = table('stsz'), steps = table('stts'), shifts = table('ctts'), sync = table('stss');
  if (!sizes || !steps || !shifts || !sync) return none;
  const count = b.readUInt32BE(sizes.body + 8), keys = new Set();
  /* a size for each picture: those all of one are not in groups */
  if (b.readUInt32BE(sizes.body + 4) || sizes.body + 12 + 4 * count > sizes.end) return none;
  /* QuickTime has a second table, for those that open a group */
  for (const list of [sync, table('stps')]) {
    if (list) for (let n = b.readUInt32BE(list.body + 4), p = list.body + 8; n > 0; n--, p += 4) keys.add(b.readUInt32BE(p) - 1);
  }
  for (const group of boxes(b, stbl)) {
    const kind = group.type === 'sbgp' ? b.toString('latin1', group.body + 4, group.body + 8) : '';
    /* the file says it itself. The kinds listed alone (`sgpd`) do not say which is which: the list put in is read instead */
    if (kind === 'sync') return none;
    if (kind !== 'rap ') continue;
    /* and some files name them as places to start from */
    let i = 0, p = group.body + (b[group.body] ? 12 : 8);
    for (let n = b.readUInt32BE(p); n > 0; n--) {
      const run = b.readUInt32BE(p += 4), named = b.readUInt32BE(p += 4) > 0;
      if (named) for (let k = 0; k < run && i + k < count; k++) keys.add(i + k);
      i += run;
    }
  }
  /* a picture is shown at its place in the file's order, `step` after the one before it, and so much later (`shift`) */
  const step = runs(b, steps), shift = runs(b, shifts);
  /* a player's reader takes the time asked for as much earlier as the first picture is shown after the earliest place its
     tables give one, and only then compares it with when the key frame is shown */
  let lowest = 0;
  for (let n = b.readUInt32BE(shifts.body + 4), p = shifts.body + 12; n > 0; n--, p += 8) lowest = Math.min(lowest, b.readInt32BE(p));
  const lag = b.readInt32BE(shifts.body + 12) - lowest;
  const early = [], spans = /** @type {[number, number][]} */ ([]);
  let at = 0, time = 0;
  const to = (/** @type {number} */ i) => { for (; at < i; at++) time += step(at); return time; };
  for (const i of [...keys].sort((x, y) => x - y)) {
    if (i < 1 || i + 1 >= count) continue;
    const shown = to(i) + shift(i);
    let first = shown;
    for (let j = i + 1, then; j < count && (then = to(j) + shift(j)) < shown; j++) first = Math.min(first, then);
    if (first < shown) { early.push(i); spans.push([first, shown + lag]); }
  }
  return { early, spans, count, length: to(count) };
}

/** A table that says one value for a run of pictures, read for one picture after another. @param {Buffer} b @param {Box} box */
function runs(b, box) {
  let p = box.body + 8, from = 0;
  const end = p + 8 * b.readUInt32BE(box.body + 4);
  return (/** @type {number} */ i) => {
    for (; p < end && i >= from + b.readUInt32BE(p); p += 8) from += b.readUInt32BE(p);
    return p < end ? b.readInt32BE(p + 4) : 0;
  };
}

/** Where each chunk of a track's pictures or sound is in the file. @param {Buffer} b @param {Tables} table */
function chunksOf(b, table) {
  const small = table('stco'), box = small ?? table('co64');
  return box ? Array.from({ length: b.readUInt32BE(box.body + 4) }, (_, i) =>
    (small ? b.readUInt32BE(box.body + 8 + 4 * i) : Number(b.readBigUInt64BE(box.body + 8 + 8 * i)))) : [];
}

/** Where picture `i` is in the file. @param {Buffer} b @param {Tables} table @param {number} i */
function placeOf(b, table, i) {
  const sizes = /** @type {Box} */ (table('stsz')).body, stsc = /** @type {Box} */ (table('stsc')).body;
  const end = stsc + 8 + 12 * b.readUInt32BE(stsc + 4);
  /* chunks of as many pictures each, from `chunk` on, whose first picture is `first` */
  let p = stsc + 8, chunk = 1, first = 0;
  for (; p + 12 < end; p += 12) {
    const until = b.readUInt32BE(p + 12), pictures = (until - chunk) * b.readUInt32BE(p + 4);
    if (i < first + pictures) break;
    chunk = until;
    first += pictures;
  }
  const each = b.readUInt32BE(p + 4), nth = Math.floor((i - first) / each);
  let place = chunksOf(b, table)[chunk - 1 + nth];
  for (let j = first + nth * each; j < i; j++) place += b.readUInt32BE(sizes + 12 + 4 * j);
  return place;
}

const u32 = (/** @type {number[]} */ list) => {
  const b = Buffer.alloc(4 * list.length);
  list.forEach((n, i) => b.writeUInt32BE(n, 4 * i));
  return b;
};
const box = (/** @type {string} */ type, /** @type {Buffer[]} */ body) =>
  Buffer.concat([u32([8 + body.reduce((n, b) => n + b.length, 0)]), Buffer.from(type), ...body]);

/**
 * The table that says the key frames `early`, of `count` pictures, open a group (ISO/IEC 14496-12 sgpd and sbgp,
 * 14496-15 `sync`): one kind of key frame, by its type, and which pictures are of it, in runs.
 * @param {number[]} early @param {number} count
 */
function syncGroup(early, count) {
  const of = [];
  let at = 0;
  for (const i of early) {
    if (i > at) of.push(i - at, 0);
    of.push(1, 1);
    at = i + 1;
  }
  if (at < count) of.push(count - at, 0);
  return Buffer.concat([
    box('sgpd', [u32([1 << 24]), Buffer.from('sync'), u32([1, 1]), Buffer.from([CRA])]),
    box('sbgp', [u32([0]), Buffer.from('sync'), u32([of.length / 2]), u32(of)]),
  ]);
}

/**
 * The file with `table` put in at the end of a track's tables, every box around it as much longer.
 * @param {number} size @param {number} at where the index is in the file @param {Box} moov @param {Box[]} way
 * @param {Buffer} table @param {boolean} before whether the index comes before pictures @returns {Sent}
 */
function withTable(size, at, moov, way, table, before) {
  /** @type {Sent['parts']} */
  const parts = [];
  let from = 0;
  const keep = (/** @type {number} */ to) => { if (to > from) parts.push([from, to]); from = to; };
  const change = (/** @type {number} */ place, /** @type {Buffer} */ to) => { keep(place); parts.push(to); from += to.length; };
  if (before) {
    change(at + 4, Buffer.from('skip'));
    keep(size);
    from = at;
  }
  for (const b of [moov, ...way]) {
    const longer = b.end - b.at + table.length;
    if (b.body - b.at === 16) change(at + b.at + 8, u32([Math.floor(longer / 2 ** 32), longer % 2 ** 32]));
    else change(at + b.at, u32([longer]));
  }
  keep(at + /** @type {Box} */ (way.at(-1)).end);
  parts.push(table);
  keep(before ? at + moov.end : size);
  return { size: size + table.length + (before ? moov.end : 0), parts };
}
