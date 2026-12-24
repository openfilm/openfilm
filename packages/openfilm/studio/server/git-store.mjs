// @ts-check
/**
 * The repository a project's versions are kept in (history.mjs), read and written here, in this process: nobody has to
 * have git on the computer. Everything is as git keeps it (its objects loose and packed, its refs, reflogs and HEAD),
 * so a person's git, and an earlier Studio that ran git, read the same history and add to it.
 *
 * Where this is stricter than git, since the people whose work it holds never run `git fsck`:
 *   - an object is checked against its name each time it is read. A damaged one is as good as missing, never handed on,
 *     and keeping the same content again puts a sound one in its place (git finds a file of that name, and leaves it);
 *   - an object's bytes are on the disk (fsync) before anything names it, and a ref's before it takes the old one's
 *     place: a computer that lost its power never leaves a ref naming an empty file;
 *   - a lock another program left as it stopped is seen as that, and taken away;
 *   - a file that cannot be read just now (another program holds it, too many are open) is never taken for one that is
 *     not there, or damaged: the action fails, and what is kept stays as it is.
 *
 * Nothing here runs a program or reads a setting: a history from elsewhere can have no command run by it.
 */
import { createHash, randomBytes } from 'node:crypto';
import { appendFile, open, readFile, readdir, rename, rm, stat, utimes } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { constants, crc32, deflate, inflate, inflateSync } from 'node:zlib';
import { folderIn, whenFree } from './atomic.mjs';
import { eachLimited } from './clone.mjs';

const deflated = promisify(deflate);
const inflateBeside = /** @type {(bytes: Buffer) => Promise<Buffer>} */ (promisify(inflate));
/** What is small is opened here and now: handing it to another thread takes many times the work itself. */
const SMALL = 1 << 16;
/** @param {Buffer} bytes @param {number} [size] what it makes, where that is known @returns {Promise<Buffer>} */
async function inflated(bytes, size) {
  if (bytes.length <= SMALL && (size ?? 0) <= 1 << 20) {
    try { return inflateSync(bytes, size == null ? { maxOutputLength: 1 << 20 } : { maxOutputLength: Math.max(1, size), chunkSize: size + 64 }); }
    catch (e) { if (size != null || /** @type {NodeJS.ErrnoException} */ (e).code !== 'ERR_BUFFER_TOO_LARGE') throw e; }
  }
  return inflateBeside(bytes);
}

/**
 * @typedef {'commit' | 'tree' | 'blob' | 'tag'} Type
 * @typedef {{ type: Type, data: Buffer }} GitObject
 * @typedef {{ mode: string, name: string, oid: string }} TreeEntry
 * @typedef {{ oid: string, tree: string, parents: string[], at: number, subject: string, body: string, message: string }} Commit
 *   `at`: when it was made (ms); `subject`: its message's first paragraph on one line; `body`: the rest
 * @typedef {{ name: string, oid: string | null }} Ref   `oid` null: a ref whose file does not say one
 */

/** So many entries of the folders read stay in memory, some 60 MB of them: one of thousands of files, in a thousand versions, has millions. */
const ENTRIES_MAX = 300_000;

/** What cannot be done with the repository, and why (`code`): 'busy', 'changed' (a ref is not what it was), 'damaged', 'name'. */
export class GitStoreError extends Error {
  /** @param {string} message @param {'busy' | 'changed' | 'damaged' | 'name'} code */
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

/** @type {Record<number, Type>} */
const TYPES = { 1: 'commit', 2: 'tree', 3: 'blob', 4: 'tag' };
const TYPE_NUMBER = { commit: 1, tree: 2, blob: 3, tag: 4 };
const OFS_DELTA = 6, REF_DELTA = 7;

/** Who makes the versions, as each commit says. */
const IDENT = 'OpenFilm Studio <studio@openfilm.local>';

/** Past this many new objects at once, they go in one pack: one file to put on the disk for good instead of hundreds. */
const PACK_AT = 24;
/** A lock is held for a moment; one this old was left by a program that stopped (ms). */
const LOCK_STALE_MS = 10_000;
/** How long an open pack is kept open for the next read (ms): on Windows an open file cannot be renamed or removed. */
const PACK_IDLE_MS = 300;
/** A pack is read in blocks of this size, the last few kept while it is open: what is read together lies together in it. */
const BLOCK = 1 << 16;
const BLOCKS = 64;

const absent = (/** @type {unknown} */ e) => ['ENOENT', 'ENOTDIR'].includes(/** @type {NodeJS.ErrnoException} */ (e)?.code ?? '');
/** What a folder holds; none when it is not there. One that cannot be read just now is no empty one: that is thrown. @param {string} dir @returns {Promise<string[]>} */
const namesIn = (dir) => readdir(dir).catch((e) => { if (absent(e)) return []; throw e; });
/** What a read fails with that another moment may allow: too much is open, another program holds the file, its bytes are still with a cloud's folder. */
const REFUSED = new Set(['EMFILE', 'ENFILE', 'ENOMEM', 'EAGAIN', 'EBUSY', 'EPERM', 'EACCES', 'ETIMEDOUT', 'EDEADLK', 'UNKNOWN']);
const refused = (/** @type {unknown} */ e) => REFUSED.has(/** @type {NodeJS.ErrnoException} */ (e)?.code ?? '');
/** For what cannot be read: nothing (null) when it is not there, or damaged. @param {unknown} e */
const nothing = (e) => { if (refused(e)) throw e; return null; };
const sleep = (/** @type {number} */ ms) => new Promise((done) => setTimeout(done, ms));
const isOid = (/** @type {unknown} */ s) => typeof s === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(s);

/** A ref's name as git allows it, under refs/. */
const refName = (/** @type {string} */ name) => /^refs\/[^\0-\x20\x7f~^:?*[\\]+$/.test(name) && !/\.\.|\/\/|@\{|\.lock(\/|$)|\/\.|\/$|\.$/.test(name);

/** Put a file's bytes on the disk for good. A disk that cannot (some network shares) keeps them as it keeps any file. */
export async function settle(/** @type {import('node:fs/promises').FileHandle} */ handle) {
  try { await handle.sync(); }
  catch (e) { if (!['EINVAL', 'ENOTSUP', 'ENOSYS', 'EPERM', 'EOPNOTSUPP'].includes(/** @type {NodeJS.ErrnoException} */ (e).code ?? '')) throw e; }
}

/** The same bytes in fewer pieces, of 4 MB or so: a write for each of thousands takes longer than the writing. @param {Buffer[]} parts */
function* together(parts) {
  /** @type {Buffer[]} */
  let some = [];
  let bytes = 0;
  for (const part of parts) {
    some.push(part);
    bytes += part.length;
    if (bytes < 4 << 20) continue;
    yield Buffer.concat(some);
    some = [];
    bytes = 0;
  }
  if (some.length) yield Buffer.concat(some);
}

/** The local time as a commit says it: seconds, and how far from UTC. */
function stampOf(/** @type {number} */ at) {
  const off = -new Date(at).getTimezoneOffset();
  const abs = Math.abs(off);
  return `${Math.floor(at / 1000)} ${off < 0 ? '-' : '+'}${String(Math.floor(abs / 60)).padStart(2, '0')}${String(abs % 60).padStart(2, '0')}`;
}

/** What a delta makes of its base (git's pack format: copies out of the base, and bytes of its own). */
export function applyDelta(/** @type {Buffer} */ base, /** @type {Buffer} */ delta) {
  let at = 0;
  const number = () => {
    let n = 0, shift = 0, c;
    do { c = delta[at++]; n += (c & 0x7f) * 2 ** shift; shift += 7; } while (c & 0x80);
    return n;
  };
  if (number() !== base.length) throw new GitStoreError('a delta of another object', 'damaged');
  const out = Buffer.allocUnsafe(number());
  let to = 0;
  while (at < delta.length) {
    const op = delta[at++];
    if (op & 0x80) {
      let from = 0, size = 0;
      for (let i = 0; i < 4; i++) if (op & (1 << i)) from += delta[at++] * 2 ** (8 * i);
      for (let i = 0; i < 3; i++) if (op & (0x10 << i)) size += delta[at++] * 2 ** (8 * i);
      if (!size) size = 0x10000;
      if (from + size > base.length || to + size > out.length) throw new GitStoreError('a delta that does not fit', 'damaged');
      base.copy(out, to, from, from + size);
      to += size;
    } else if (op) {
      if (at + op > delta.length || to + op > out.length) throw new GitStoreError('a delta that does not fit', 'damaged');
      delta.copy(out, to, at, at + op);
      at += op;
      to += op;
    } else throw new GitStoreError('a delta that does not read', 'damaged');
  }
  if (to !== out.length) throw new GitStoreError('a delta that does not fit', 'damaged');
  return out;
}

/** One pack file and its index. */
class Pack {
  /** @param {string} path without `.pack` @param {number} raw an id's bytes */
  constructor(path, raw) {
    this.path = path;
    this.raw = raw;
    this.count = 0;
    /** @type {Buffer} */
    this.idx = Buffer.alloc(0);
    this.names = 0;
    this.step = raw;
    this.fan = 0;
    /** @type {number[]} */
    this.sorted = [];
    this.end = 0;
    /** @type {Promise<import('node:fs/promises').FileHandle> | null} */
    this.opening = null;
    this.users = 0;
    /** @type {NodeJS.Timeout | null} */
    this.idle = null;
    /** @type {Map<number, GitObject>} the bases read last */
    this.recent = new Map();
    /** @type {Map<number, Promise<Buffer>>} the blocks read last, by their number */
    this.blocks = new Map();
  }

  /** Read the index: false when it is damaged, or its pack is not there. */
  async load() {
    const b = await whenFree(() => readFile(`${this.path}.idx`)).catch(nothing);
    const size = (await stat(`${this.path}.pack`).catch(nothing))?.size;
    if (!b || !size || b.length < 1024 + 2 * this.raw) return false;
    /* an index that is not whole names what is not there */
    if (!createHash(this.raw === 32 ? 'sha256' : 'sha1').update(b.subarray(0, -this.raw)).digest().equals(b.subarray(-this.raw))) return false;
    this.idx = b;
    this.end = size - this.raw;
    if (b.readUInt32BE(0) === 0xff744f63) {
      if (b.readUInt32BE(4) !== 2) return false;
      this.fan = 8;
      this.count = b.readUInt32BE(this.fan + 1020);
      this.names = this.fan + 1024;
      this.step = this.raw;
      if (b.length < this.names + this.count * (this.raw + 8) + 2 * this.raw) return false;
    } else {
      /* the first edition of the index: each entry its offset, then its id */
      this.fan = 0;
      this.count = b.readUInt32BE(1020);
      this.names = 1024 + 4;
      this.step = this.raw + 4;
      if (b.length < 1024 + this.count * this.step + 2 * this.raw) return false;
    }
    this.sorted = Array.from({ length: this.count }, (_, i) => this.offset(i)).sort((x, y) => x - y);
    return true;
  }

  /** The id of the entry `i`. @param {number} i */
  name(i) { return this.idx.subarray(this.names + i * this.step, this.names + i * this.step + this.raw); }

  /** Where the entry `i` is in the pack. @param {number} i */
  offset(i) {
    if (!this.fan) return this.idx.readUInt32BE(1024 + i * this.step);
    const offsets = this.names + this.count * (this.raw + 4);
    const n = this.idx.readUInt32BE(offsets + i * 4);
    return n < 0x80000000 ? n : Number(this.idx.readBigUInt64BE(offsets + this.count * 4 + (n - 0x80000000) * 8));
  }

  /** The entry of this id, or -1. @param {Buffer} id */
  find(id) {
    let low = id[0] ? this.idx.readUInt32BE(this.fan + (id[0] - 1) * 4) : 0;
    let high = this.idx.readUInt32BE(this.fan + id[0] * 4);
    while (low < high) {
      const mid = (low + high) >> 1;
      const way = Buffer.compare(this.name(mid), id);
      if (!way) return mid;
      if (way < 0) low = mid + 1; else high = mid;
    }
    return -1;
  }

  /** `work` with the pack open; it is closed a moment after the last reader. @template T @param {(h: import('node:fs/promises').FileHandle) => Promise<T>} work */
  async with(work) {
    this.users += 1;
    if (this.idle) { clearTimeout(this.idle); this.idle = null; }
    try {
      this.opening ??= whenFree(() => open(`${this.path}.pack`, 'r'));
      let handle;
      try { handle = await this.opening; } catch (e) { this.opening = null; throw e; }
      return await work(handle);
    } finally {
      this.users -= 1;
      if (!this.users) {
        this.idle = setTimeout(() => { void this.close(); }, PACK_IDLE_MS);
        this.idle.unref?.();
      }
    }
  }

  async close() {
    if (this.idle) { clearTimeout(this.idle); this.idle = null; }
    const opened = this.opening;
    this.opening = null;
    this.blocks.clear();
    if (opened) await opened.then((h) => h.close()).catch(() => {});
  }

  /** The pack's bytes from `from` up to `to`. @param {import('node:fs/promises').FileHandle} handle @param {number} from @param {number} to */
  async bytes(handle, from, to) {
    const read = async (/** @type {number} */ at, /** @type {number} */ length) => {
      const buf = Buffer.allocUnsafeSlow(Math.max(0, length));
      let got = 0;
      while (got < buf.length) {
        const { bytesRead } = await handle.read(buf, got, buf.length - got, at + got);
        if (!bytesRead) throw new GitStoreError('a pack that ends early', 'damaged');
        got += bytesRead;
      }
      return buf;
    };
    if (to - from > BLOCK) return read(from, to - from);
    const block = (/** @type {number} */ n) => {
      const known = this.blocks.get(n);
      if (known) return known;
      const reading = read(n * BLOCK, Math.min(BLOCK, this.end - n * BLOCK));
      reading.catch(() => { if (this.blocks.get(n) === reading) this.blocks.delete(n); });
      this.blocks.set(n, reading);
      if (this.blocks.size > BLOCKS) this.blocks.delete(/** @type {number} */ (this.blocks.keys().next().value));
      return reading;
    };
    const first = Math.floor(from / BLOCK), last = Math.floor((to - 1) / BLOCK);
    const one = (await block(first)).subarray(from - first * BLOCK, to - first * BLOCK);
    return last <= first ? one : Buffer.concat([one, (await block(last)).subarray(0, to - last * BLOCK)]);
  }

  /** One entry as the pack has it: whole, or a delta and where its base is. @param {import('node:fs/promises').FileHandle} handle @param {number} offset */
  async entry(handle, offset) {
    /* up to the next entry, or the pack's end */
    let low = 0, high = this.sorted.length;
    while (low < high) { const mid = (low + high) >> 1; if (this.sorted[mid] <= offset) low = mid + 1; else high = mid; }
    const until = this.sorted[low] ?? this.end;
    if (until <= offset) throw new GitStoreError('a pack that ends early', 'damaged');
    const buf = await this.bytes(handle, offset, until);
    let at = 0;
    let c = buf[at++];
    const type = (c >> 4) & 7;
    let size = c & 15, shift = 4;
    while (c & 0x80) { c = buf[at++]; size += (c & 0x7f) * 2 ** shift; shift += 7; }
    /** @type {number | Buffer | null} */
    let base = null;
    if (type === OFS_DELTA) {
      c = buf[at++];
      let back = c & 0x7f;
      while (c & 0x80) { c = buf[at++]; back = (back + 1) * 128 + (c & 0x7f); }
      base = offset - back;
    } else if (type === REF_DELTA) { base = Buffer.from(buf.subarray(at, at + this.raw)); at += this.raw; }
    const data = await inflated(buf.subarray(at), size);
    if (data.length !== size) throw new GitStoreError('an object of another size', 'damaged');
    return { type, data, base };
  }

  /** What the object at `offset` is and how large, by its head alone; null: a delta, which does not say. @param {number} offset */
  head(offset) {
    return this.with(async (handle) => {
      const buf = Buffer.alloc(16);
      await handle.read(buf, 0, buf.length, offset);
      let at = 0;
      let c = buf[at++];
      const type = TYPES[(c >> 4) & 7];
      let size = c & 15, shift = 4;
      while (c & 0x80) { c = buf[at++]; size += (c & 0x7f) * 2 ** shift; shift += 7; }
      return type ? { type, size } : null;
    });
  }

  /** The object at `offset`, its deltas applied. @param {number} offset @returns {Promise<GitObject>} */
  object(offset) {
    return this.with(async (handle) => {
      /** @type {{ at: number, delta: Buffer }[]} */
      const chain = [];
      let at = offset;
      /** @type {GitObject | null} */
      let whole = null;
      while (!whole) {
        const known = this.recent.get(at);
        if (known) { whole = known; break; }
        const { type, data, base } = await this.entry(handle, at);
        if (base == null) {
          if (!TYPES[type]) throw new GitStoreError('an object of no kind git has', 'damaged');
          whole = { type: TYPES[type], data };
          break;
        }
        chain.push({ at, delta: data });
        if (typeof base === 'number') at = base;
        else {
          const i = this.find(base);
          if (i < 0) throw new GitStoreError('a delta with no base', 'damaged');
          at = this.offset(i);
        }
        if (chain.length > 5000) throw new GitStoreError('a delta that never ends', 'damaged');
      }
      this.keep(at, whole);
      for (const step of chain.reverse()) {
        whole = { type: whole.type, data: applyDelta(whole.data, step.delta) };
        this.keep(step.at, whole);
      }
      return whole;
    });
  }

  /** @param {number} at @param {GitObject} object */
  keep(at, object) {
    if (object.data.length > 1 << 18) return;
    this.recent.delete(at);
    this.recent.set(at, object);
    if (this.recent.size > 256) this.recent.delete(/** @type {number} */ (this.recent.keys().next().value));
  }
}

/** The repository in a folder (a bare one: `HEAD`, `objects/`, `refs/`…). */
export class GitStore {
  /** @param {string} dir @param {{ algo?: 'sha1' | 'sha256', durable?: boolean }} [o] `durable`: false leaves out fsync (a scratch repository) */
  constructor(dir, { algo = 'sha1', durable = true } = {}) {
    this.dir = dir;
    this.algo = algo;
    this.raw = algo === 'sha256' ? 32 : 20;
    this.durable = durable;
    /** @type {Pack[] | null} */
    this.packs = null;
    /** how often the packs were found to be others than before */
    this.round = 0;
    /** @type {Promise<void> | null} */
    this.scanning = null;
    /** @type {Map<string, Commit>} */
    this.commits = new Map();
    /** @type {Map<string, { type: Type, size: number }>} */
    this.infos = new Map();
    /** @type {Map<string, TreeEntry[]>} */
    this.trees = new Map();
    /** how many entries those hold together */
    this.entries = 0;
  }

  /* ── objects ─────────────────────────────────────────────────────────── */

  /** The id of an object. @param {Type} type @param {Buffer | string} data */
  id(type, data) {
    return createHash(this.algo).update(`${type} ${Buffer.byteLength(data)}\0`).update(data).digest('hex');
  }

  /** @param {string} oid */
  loosePath(oid) { return join(this.dir, 'objects', oid.slice(0, 2), oid.slice(2)); }

  /** A loose object, or null: none, or a damaged one. @param {string} oid @returns {Promise<GitObject | null>} */
  async loose(oid) {
    const raw = await whenFree(() => readFile(this.loosePath(oid))).catch(nothing);
    if (!raw) return null;
    try {
      const whole = await inflated(raw);
      if (createHash(this.algo).update(whole).digest('hex') !== oid) return null;
      const nul = whole.indexOf(0);
      const [type] = whole.toString('latin1', 0, nul).split(' ');
      return { type: /** @type {Type} */ (type), data: whole.subarray(nul + 1) };
    } catch { return null; }
  }

  /** Look which packs there are now. */
  scan() {
    this.scanning ??= (async () => {
      const dir = join(this.dir, 'objects', 'pack');
      const names = new Set((await namesIn(dir)).filter((n) => /^pack-.*\.idx$/.test(n)).map((n) => join(dir, n.slice(0, -4))));
      const had = this.packs ?? [];
      const kept = had.filter((p) => names.has(p.path));
      for (const p of kept) names.delete(p.path);
      let found = false;
      for (const path of names) {
        const pack = new Pack(path, this.raw);
        if (await pack.load()) { kept.push(pack); found = true; }
      }
      for (const p of had) if (!kept.includes(p)) void p.close();
      this.packs = kept;
      if (found) this.round += 1;
    })().finally(() => { this.scanning = null; });
    return this.scanning;
  }

  /** An object, checked against its name; null when there is none, or none that is sound. @param {string} oid @returns {Promise<GitObject | null>} */
  async read(oid) {
    if (!isOid(oid)) return null;
    for (;;) {
      const { round } = this;
      const object = await this.look(oid);
      if (object) return object;
      /* git may have packed it between the look at the packs and the one at the files: with packs that were not there, once
         more. Asked of the disk after both looks, so not of a scan under way */
      if (this.scanning) await this.scanning;
      await this.scan();
      if (this.round === round) return null;
    }
  }

  /** {@link read}, with the packs known already: one another program made a moment ago is not looked for. @param {string} oid */
  async look(oid) {
    if (!this.packs) await this.scan();
    const object = await this.packed(oid) ?? await this.loose(oid);
    if (object) this.know(oid, object);
    return object;
  }

  /** An object in one of the packs known, or null. @param {string} oid @returns {Promise<GitObject | null>} */
  async packed(oid) {
    const id = Buffer.from(oid, 'hex');
    for (const pack of this.packs ?? []) {
      const i = pack.find(id);
      if (i < 0) continue;
      try {
        const object = await pack.object(pack.offset(i));
        if (this.id(object.type, object.data) === oid) return object;
      } catch (e) { if (refused(e)) throw e; /* damaged, or a pack that went meanwhile: another copy, if there is one */ }
    }
    return null;
  }

  /** @param {string} oid @param {GitObject} object */
  know(oid, object) {
    if (this.infos.size > 200_000) this.infos.clear();
    this.infos.set(oid, { type: object.type, size: object.data.length });
  }

  /**
   * What an object is and how large, or null: by its head alone where that says it (its bytes are not checked).
   * @param {string} oid @returns {Promise<{ type: Type, size: number } | null>}
   */
  async info(oid) {
    const known = this.infos.get(oid);
    if (known) return known;
    if (!isOid(oid)) return null;
    if (!this.packs) await this.scan();
    /** @type {{ type: Type, size: number } | null} */
    let info = null;
    for (const pack of this.packs ?? []) {
      const i = pack.find(Buffer.from(oid, 'hex'));
      if (i >= 0) { info = await pack.head(pack.offset(i)).catch(() => null); if (info) break; }
    }
    if (!info) {
      const handle = await open(this.loosePath(oid), 'r').catch(() => null);
      if (handle) try {
        const raw = Buffer.alloc(512);
        const { bytesRead } = await handle.read(raw, 0, raw.length, 0);
        const text = inflateSync(raw.subarray(0, bytesRead), { finishFlush: constants.Z_SYNC_FLUSH }).toString('latin1', 0, 64);
        const m = /^(commit|tree|blob|tag) (\d+)\0/.exec(text);
        if (m) info = { type: /** @type {Type} */ (m[1]), size: Number(m[2]) };
      } catch { /* damaged */ } finally { await handle.close(); }
    }
    if (info) { if (this.infos.size > 200_000) this.infos.clear(); this.infos.set(oid, info); return info; }
    await this.read(oid);
    return this.infos.get(oid) ?? null;
  }

  /** The loose objects, by id: when each was written, or named again. @returns {Promise<Map<string, number>>} */
  async looseObjects() {
    /** @type {Map<string, number>} */
    const out = new Map();
    const dir = join(this.dir, 'objects');
    for (const first of (await namesIn(dir)).filter((n) => /^[0-9a-f]{2}$/.test(n))) {
      for (const rest of await namesIn(join(dir, first))) {
        if (!isOid(first + rest)) continue;
        const info = await stat(join(dir, first, rest)).catch(() => null);
        if (info) out.set(first + rest, info.mtimeMs);
      }
    }
    return out;
  }

  /** Every object there is, by id. @returns {Promise<string[]>} */
  async objects() {
    await this.scan();
    const out = new Set((await this.looseObjects()).keys());
    for (const pack of this.packs ?? []) for (let i = 0; i < pack.count; i++) out.add(pack.name(i).toString('hex'));
    return [...out];
  }

  /**
   * Many objects, by id, a few at a time; those not there (or damaged) are left out.
   * @param {Iterable<string>} oids @param {(oid: string, object: GitObject) => void} each
   */
  async readMany(oids, each) {
    const list = [...new Set(oids)];
    let next = 0;
    const run = async () => {
      while (next < list.length) {
        const oid = list[next++];
        const object = await this.read(oid);
        if (object) each(oid, object);
      }
    };
    await Promise.all(Array.from({ length: Math.min(8, list.length) }, run));
  }

  /** Keep an object: written once, and again when the one there is damaged. @param {Type} type @param {Buffer | string} data @returns {Promise<string>} its id */
  async write(type, data) {
    return (await this.writeMany([{ type, data: Buffer.isBuffer(data) ? data : Buffer.from(data) }]))[0];
  }

  /**
   * Keep many objects: → their ids, in order. They are on the disk for good when this returns.
   * @param {{ type: Type, data: Buffer }[]} objects @returns {Promise<string[]>}
   */
  async writeMany(objects) {
    const oids = objects.map((o) => this.id(o.type, o.data));
    /** @type {Map<string, { oid: string, type: Type, data: Buffer }>} */
    const fresh = new Map();
    let next = 0;
    const look = async () => {
      while (next < objects.length) {
        const i = next++;
        if (fresh.has(oids[i])) continue;
        if (!(await this.look(oids[i]))) { fresh.set(oids[i], { oid: oids[i], ...objects[i] }); continue; }
        /* one there already, that nothing may have named since: dated now, so a tidy (history-tidy.mjs) leaves it */
        const now = new Date();
        await utimes(this.loosePath(oids[i]), now, now).catch(() => {});
      }
    };
    await Promise.all(Array.from({ length: Math.min(8, objects.length) }, look));
    const list = [...fresh.values()];
    if (list.length > PACK_AT) await this.writePack(list);
    else {
      let at = 0;
      const put = async () => { while (at < list.length) await this.writeLoose(list[at++]); };
      await Promise.all(Array.from({ length: Math.min(8, list.length) }, put));
    }
    for (const o of list) this.know(o.oid, o);
    return oids;
  }

  /** @param {{ oid: string, type: Type, data: Buffer }} object */
  async writeLoose({ oid, type, data }) {
    const path = this.loosePath(oid);
    await folderIn(this.dir, dirname(path));
    const bytes = await deflated(Buffer.concat([Buffer.from(`${type} ${data.length}\0`), data]));
    await this.place(path, join(dirname(path), `tmp_obj_${randomBytes(6).toString('hex')}`), bytes);
  }

  /** Write `bytes` whole to `path` through `tmp` beside it, on the disk for good. @param {string} path @param {string} tmp @param {Buffer | Buffer[]} bytes */
  async place(path, tmp, bytes) {
    try {
      const handle = await open(tmp, 'wx', process.platform === 'win32' ? 0o644 : 0o444);
      try {
        if (Array.isArray(bytes)) for (const part of together(bytes)) await handle.writeFile(part);
        else await handle.writeFile(bytes);
        if (this.durable) await settle(handle);
      } finally { await handle.close(); }
      await whenFree(() => rename(tmp, path));
    } catch (e) {
      await rm(tmp, { force: true }).catch(() => {});
      throw e;
    }
  }

  /**
   * Many objects in one pack, each whole (compressed, never against another), and its index: as git writes them.
   * @param {{ oid: string, type: Type, data: Buffer }[]} objects @returns {Promise<string>} the pack's path, without its ending
   */
  async writePack(objects) {
    const dir = join(this.dir, 'objects', 'pack');
    await folderIn(this.dir, dir);
    const head = Buffer.alloc(12);
    head.write('PACK', 0, 'latin1');
    head.writeUInt32BE(2, 4);
    head.writeUInt32BE(objects.length, 8);
    /** @type {Buffer[]} */
    const parts = [head];
    /** @type {{ id: Buffer, at: number, crc: number }[]} */
    const entries = [];
    let at = head.length;
    /** @type {Buffer[]} */
    const packed = [];
    /* a few at a time: each holds a quarter of a megabyte while it is compressed */
    await eachLimited(objects, 8, async ({ data }, i) => { packed[i] = await deflated(data); });
    for (const [i, { oid, type, data }] of objects.entries()) {
      const bytes = [];
      let size = data.length;
      let c = (TYPE_NUMBER[type] << 4) | (size & 15);
      size = Math.floor(size / 16);
      while (size) { bytes.push(c | 0x80); c = size & 0x7f; size = Math.floor(size / 128); }
      bytes.push(c);
      const entry = Buffer.concat([Buffer.from(bytes), packed[i]]);
      parts.push(entry);
      entries.push({ id: Buffer.from(oid, 'hex'), at, crc: crc32(entry) });
      at += entry.length;
    }
    const sum = createHash(this.algo);
    for (const part of parts) sum.update(part);
    const packSum = sum.digest();
    parts.push(packSum);

    entries.sort((a, b) => Buffer.compare(a.id, b.id));
    const idx = Buffer.alloc(8 + 1024 + entries.length * (this.raw + 8));
    idx.writeUInt32BE(0xff744f63, 0);
    idx.writeUInt32BE(2, 4);
    const names = 8 + 1024, crcs = names + entries.length * this.raw, offsets = crcs + entries.length * 4;
    const fan = new Array(256).fill(0);
    /** @type {bigint[]} */
    const far = [];
    entries.forEach((e, i) => {
      fan[e.id[0]] += 1;
      e.id.copy(idx, names + i * this.raw);
      idx.writeUInt32BE(e.crc, crcs + i * 4);
      if (e.at < 0x80000000) idx.writeUInt32BE(e.at, offsets + i * 4);
      else { idx.writeUInt32BE(0x80000000 + far.length, offsets + i * 4); far.push(BigInt(e.at)); }
    });
    let n = 0;
    fan.forEach((count, i) => { n += count; idx.writeUInt32BE(n, 8 + i * 4); });
    const farBytes = Buffer.alloc(far.length * 8);
    far.forEach((v, i) => farBytes.writeBigUInt64BE(v, i * 8));
    const body = Buffer.concat([idx, farBytes, packSum]);
    const index = Buffer.concat([body, createHash(this.algo).update(body).digest()]);

    const path = join(dir, `pack-${packSum.toString('hex')}`);
    const tmp = join(dir, `tmp_pack_${randomBytes(6).toString('hex')}`);
    /* the pack first: one with no index yet is not looked at. One of this name is these very bytes (it is named by them),
       unless it is damaged, and then this takes its place */
    const there = await readFile(`${path}.pack`).catch(nothing);
    if (!there || !createHash(this.algo).update(there.subarray(0, -this.raw)).digest().equals(packSum) || !there.subarray(-this.raw).equals(packSum)) {
      const known = this.packs?.find((p) => p.path === path);
      if (known) { this.packs = (this.packs ?? []).filter((p) => p !== known); await known.close(); }
      await this.place(`${path}.pack`, tmp, parts);
    }
    await this.place(`${path}.idx`, `${tmp}_idx`, index);
    await this.scan();
    return path;
  }

  /* ── trees ───────────────────────────────────────────────────────────── */

  /** What a tree holds, one level; null when it cannot be read. @param {string} oid @returns {Promise<TreeEntry[] | null>} */
  async tree(oid) {
    const known = this.trees.get(oid);
    if (known) return known;
    const object = await this.read(oid);
    if (object?.type !== 'tree') return null;
    /** @type {TreeEntry[]} */
    const out = [];
    const { data } = object;
    let at = 0;
    while (at < data.length) {
      const space = data.indexOf(32, at), nul = data.indexOf(0, space);
      if (space < 0 || nul < 0 || nul + this.raw >= data.length) return null;
      out.push({ mode: data.toString('latin1', at, space), name: data.toString('utf8', space + 1, nul), oid: data.toString('hex', nul + 1, nul + 1 + this.raw) });
      at = nul + 1 + this.raw;
    }
    if (this.entries > ENTRIES_MAX) { this.trees.clear(); this.entries = 0; }
    this.trees.set(oid, out);
    this.entries += out.length + 1;
    return out;
  }

  /**
   * Every file a tree holds, at any depth: path → its mode and blob. Null when one of its folders cannot be read.
   * @param {string} oid @returns {Promise<Map<string, { mode: string, oid: string }> | null>}
   */
  async files(oid) {
    /** @type {Map<string, { mode: string, oid: string }>} */
    const out = new Map();
    const walk = async (/** @type {string} */ tree, /** @type {string} */ under) => {
      const entries = await this.tree(tree);
      if (!entries) return false;
      for (const e of entries) {
        if (e.mode === '40000') { if (!(await walk(e.oid, `${under}${e.name}/`))) return false; }
        /* a repository inside (a submodule) is a commit's name: nothing of it is here */
        else if (e.mode !== '160000') out.set(under + e.name, { mode: e.mode, oid: e.oid });
      }
      return true;
    };
    return await walk(oid, '') ? out : null;
  }

  /** A tree of these files, and every folder in it: → its id. @param {Iterable<[string, { mode: string, oid: string }]>} files */
  async writeTree(files) {
    /** @typedef {Map<string, { mode: string, oid: string } | Folder>} Folder */
    /** @type {Folder} */
    const top = new Map();
    for (const [path, file] of files) {
      const parts = path.split('/');
      const name = /** @type {string} */ (parts.pop());
      let folder = top;
      for (const part of parts) {
        let next = folder.get(part);
        if (!(next instanceof Map)) { next = new Map(); folder.set(part, next); }
        folder = next;
      }
      folder.set(name, { mode: file.mode, oid: file.oid });
    }
    /** @type {{ type: Type, data: Buffer }[]} */
    const objects = [];
    /** @returns {string} */
    const make = (/** @type {Folder} */ folder) => {
      const entries = [...folder].map(([name, e]) => {
        const dir = e instanceof Map;
        const bytes = Buffer.from(name);
        /* git's order: a folder is compared as its name with a slash after it */
        return { sort: dir ? Buffer.concat([bytes, Buffer.from('/')]) : bytes, bytes, mode: dir ? '40000' : e.mode, oid: dir ? make(e) : e.oid };
      });
      entries.sort((a, b) => Buffer.compare(a.sort, b.sort));
      const data = Buffer.concat(entries.flatMap((e) => [Buffer.from(`${e.mode} `), e.bytes, Buffer.from([0]), Buffer.from(e.oid, 'hex')]));
      objects.push({ type: 'tree', data });
      return this.id('tree', data);
    };
    const oid = make(top);
    await this.writeMany(objects);
    return oid;
  }

  /* ── commits ─────────────────────────────────────────────────────────── */

  /** A commit, or null when there is none that reads. @param {string} oid @returns {Promise<Commit | null>} */
  async commit(oid) {
    const known = this.commits.get(oid);
    if (known) return known;
    const object = await this.read(oid);
    if (object?.type !== 'commit') return null;
    const text = object.data.toString('utf8');
    const split = text.indexOf('\n\n');
    const head = split < 0 ? text : text.slice(0, split);
    const message = split < 0 ? '' : text.slice(split + 2);
    const lines = message.replace(/^\s*\n/, '').split('\n');
    let blank = lines.findIndex((l) => !l.trim());
    if (blank < 0) blank = lines.length;
    /** @type {Commit} */
    const commit = {
      oid, tree: /^tree ([0-9a-f]+)$/m.exec(head)?.[1] ?? '', parents: [...head.matchAll(/^parent ([0-9a-f]+)$/gm)].map((m) => m[1]),
      at: Number(/^committer .* (\d+) [+-]\d+$/m.exec(head)?.[1] ?? 0) * 1000,
      subject: lines.slice(0, blank).join(' ').trim(), body: lines.slice(blank + 1).join('\n'), message,
    };
    if (this.commits.size > 50_000) this.commits.clear();
    this.commits.set(oid, commit);
    return commit;
  }

  /** Make a commit: → its id. @param {{ tree: string, parents?: string[], message: string, at?: number }} o */
  writeCommit({ tree, parents = [], message, at = Date.now() }) {
    const who = `${IDENT} ${stampOf(at)}`;
    return this.write('commit', [`tree ${tree}`, ...parents.map((p) => `parent ${p}`), `author ${who}`, `committer ${who}`, '', message].join('\n'));
  }

  /** The commit an id names: itself, or what a tag on it points at. Null: neither. @param {string | null} oid */
  async peel(oid) {
    for (let depth = 0; oid && depth < 10; depth++) {
      const object = this.commits.has(oid) ? { type: 'commit', data: null } : await this.read(oid);
      if (object?.type === 'commit') return oid;
      if (object?.type !== 'tag' || !object.data) return null;
      oid = /^object ([0-9a-f]+)$/m.exec(object.data.toString('utf8'))?.[1] ?? null;
    }
    return null;
  }

  /** The commit whose id starts with `prefix`, or null: none, or more than one. @param {string} prefix */
  async named(prefix) {
    if (prefix.length === this.raw * 2) return await this.commit(prefix) ? prefix : null;
    if (!/^[0-9a-f]{4,}$/.test(prefix) || prefix.length > this.raw * 2) return null;
    if (!this.packs) await this.scan();
    const found = new Set((await namesIn(join(this.dir, 'objects', prefix.slice(0, 2))))
      .map((n) => prefix.slice(0, 2) + n).filter((n) => isOid(n) && n.startsWith(prefix)));
    const from = Buffer.from(prefix.slice(0, 2), 'hex')[0];
    for (const pack of this.packs ?? []) {
      const first = from ? pack.idx.readUInt32BE(pack.fan + (from - 1) * 4) : 0;
      for (let i = first; i < pack.idx.readUInt32BE(pack.fan + from * 4); i++) {
        const oid = pack.name(i).toString('hex');
        if (oid.startsWith(prefix)) found.add(oid);
      }
    }
    const commits = [];
    for (const oid of found) if (await this.commit(oid)) commits.push(oid);
    return commits.length === 1 ? commits[0] : null;
  }

  /** Every commit `tips` reach, by id. One that cannot be read ends its line. @param {Iterable<string>} tips @returns {Promise<Map<string, Commit>>} */
  async reach(tips) {
    /** @type {Map<string, Commit>} */
    const out = new Map();
    let layer = [...new Set(tips)];
    const seen = new Set(layer);
    while (layer.length) {
      const read = await Promise.all(layer.map((oid) => this.commit(oid)));
      /** @type {string[]} */
      const next = [];
      for (const commit of read) {
        if (!commit) continue;
        out.set(commit.oid, commit);
        for (const parent of commit.parents) if (!seen.has(parent)) { seen.add(parent); next.push(parent); }
      }
      layer = next;
    }
    return out;
  }

  /** Whether `a` is `b` or one of the versions before it. @param {string} a @param {string} b */
  async isAncestor(a, b) {
    return a === b || (await this.reach([b])).has(a);
  }

  /* ── refs ────────────────────────────────────────────────────────────── */

  /** The refs kept in one file (`packed-refs`): name → id. */
  async packedRefs() {
    const text = await readFile(join(this.dir, 'packed-refs'), 'utf8').catch((e) => { if (absent(e)) return ''; throw e; });
    /** @type {Map<string, string>} */
    const out = new Map();
    for (const line of text.split('\n')) {
      const m = /^([0-9a-f]{40,64}) (refs\/\S.*)$/.exec(line.trimEnd());
      if (m && isOid(m[1])) out.set(m[2], m[1]);
    }
    return out;
  }

  /** What a ref names: its id, or null (none, or a file that says none). @param {string} name @returns {Promise<string | null>} */
  async ref(name, depth = 0) {
    if (!refName(name)) return null;
    let text;
    try { text = await readFile(join(this.dir, ...name.split('/')), 'utf8'); }
    catch (e) {
      if (!absent(e) && /** @type {NodeJS.ErrnoException} */ (e).code !== 'EISDIR') throw e;
      return (await this.packedRefs()).get(name) ?? null;
    }
    const said = text.trim();
    if (said.startsWith('ref: ')) return depth < 5 ? this.ref(said.slice(5).trim(), depth + 1) : null;
    return isOid(said) ? said : null;
  }

  /** The refs under `prefix` (`refs/heads/`), by name. One whose file says no id is there with none. @param {string} prefix @returns {Promise<Ref[]>} */
  async refs(prefix) {
    /** @type {Map<string, string | null>} */
    const out = new Map();
    const walk = async (/** @type {string} */ under) => {
      const entries = await readdir(join(this.dir, ...under.split('/')), { withFileTypes: true }).catch((e) => { if (absent(e)) return []; throw e; });
      for (const e of entries) {
        const name = `${under}/${e.name}`;
        if (e.isDirectory()) await walk(name);
        else if (e.isFile() && refName(name)) out.set(name, await this.ref(name));
      }
    };
    await walk(prefix.replace(/\/+$/, ''));
    /* these after the files: git puts a ref in this one before it takes its file away */
    for (const [name, oid] of await this.packedRefs()) if (name.startsWith(prefix) && !out.has(name)) out.set(name, oid);
    return [...out].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, oid]) => ({ name, oid }));
  }

  /** What is checked out: a branch (`ref`) and its version, or a version on its own. `broken`: HEAD does not say. */
  async head() {
    let text;
    try { text = await readFile(join(this.dir, 'HEAD'), 'utf8'); }
    catch (e) { if (!absent(e)) throw e; return { ref: null, commit: null, broken: true }; }
    const said = text.trim();
    const ref = /^ref:\s*(refs\/\S+)$/.exec(said)?.[1];
    if (ref && refName(ref)) return { ref, commit: await this.ref(ref), broken: false };
    if (isOid(said)) return { ref: null, commit: said, broken: false };
    return { ref: null, commit: null, broken: true };
  }

  /**
   * Write the file at `path` under git's own lock (`<path>.lock`), whole and on the disk for good. `next` is asked for
   * its text once the lock is held; null leaves the file as it is.
   * @param {string} path @param {() => Promise<string | null>} next
   */
  async locked(path, next) {
    const lock = `${path}.lock`;
    await folderIn(this.dir, dirname(path));
    const from = Date.now();
    let handle;
    let seen = '', since = from;
    for (let wait = 10; !handle; wait = Math.min(wait * 2, 200)) {
      try { handle = await open(lock, 'wx', 0o644); }
      catch (e) {
        const code = /** @type {NodeJS.ErrnoException} */ (e).code ?? '';
        if (code !== 'EEXIST' && !(process.platform === 'win32' && code === 'EPERM')) throw e;
        const held = await stat(lock).catch(() => null);
        /* Windows refuses the name a moment while a lock just taken away is still closing; longer, the folder refuses it */
        if (!held && code !== 'EEXIST' && Date.now() - from > 3000) throw e;
        const now = held ? `${held.ino}:${held.mtimeMs}` : '';
        if (now !== seen) { seen = now; since = Date.now(); }
        /* left behind: old already, or one and the same all the while */
        if (held && (Date.now() - held.mtimeMs > 6 * LOCK_STALE_MS || Date.now() - since > LOCK_STALE_MS)) { await rm(lock, { force: true }).catch(() => {}); continue; }
        if (Date.now() - from > 3 * LOCK_STALE_MS) throw new GitStoreError('another program is writing the history', 'busy');
        await sleep(wait);
      }
    }
    try {
      const text = await next();
      if (text == null) { await handle.close(); await rm(lock, { force: true }); return; }
      await handle.writeFile(text);
      if (this.durable) await settle(handle);
      await handle.close();
      await whenFree(() => rename(lock, path));
    } catch (e) {
      await handle.close().catch(() => {});
      await rm(lock, { force: true }).catch(() => {});
      throw e;
    }
  }

  /** Note a ref's move in its reflog, as git does. @param {string} name @param {string | null} from @param {string} to @param {string} message */
  async note(name, from, to, message) {
    const path = join(this.dir, 'logs', ...name.split('/'));
    await folderIn(this.dir, dirname(path));
    await appendFile(path, `${from ?? '0'.repeat(this.raw * 2)} ${to} ${IDENT} ${stampOf(Date.now())}\t${message.replace(/\s+/g, ' ').trim()}\n`);
  }

  /** A ref's moves, oldest first. @param {string} name @returns {Promise<{ from: string, to: string, message: string }[]>} */
  async reflog(name) {
    const text = await readFile(join(this.dir, 'logs', ...name.split('/')), 'utf8').catch(nothing) ?? '';
    return text.split('\n').flatMap((line) => {
      const m = /^([0-9a-f]{40,64}) ([0-9a-f]{40,64}) [^\t]*(?:\t(.*))?$/.exec(line);
      return m ? [{ from: m[1], to: m[2], message: m[3] ?? '' }] : [];
    });
  }

  /**
   * Point a ref at `oid`. `was`: what it has to name now (null: there must be none yet), else refused ('changed').
   * @param {string} name @param {string} oid @param {{ was?: string | null, message?: string }} [o]
   */
  async setRef(name, oid, { was, message } = {}) {
    if (!refName(name) || !isOid(oid)) throw new GitStoreError(`no ref can be called ${name}`, 'name');
    await this.locked(join(this.dir, ...name.split('/')), async () => {
      const now = await this.ref(name);
      if (was !== undefined && now !== was) throw new GitStoreError(`${name} moved meanwhile`, 'changed');
      if (message != null) {
        await this.note(name, now, oid, message);
        if ((await this.head()).ref === name) await this.note('HEAD', now, oid, message);
      }
      return `${oid}\n`;
    });
  }

  /** Take refs away, with their reflogs. @param {string[]} names */
  async deleteRefs(names) {
    const gone = new Set(names.filter(refName));
    if (!gone.size) return;
    if ([...(await this.packedRefs()).keys()].some((name) => gone.has(name))) {
      await this.locked(join(this.dir, 'packed-refs'), async () => {
        const text = await readFile(join(this.dir, 'packed-refs'), 'utf8').catch((e) => { if (absent(e)) return ''; throw e; });
        const out = [];
        let dropping = false;
        for (const line of text.split('\n')) {
          /* `^…`: what the tag on the line before points at */
          if (line.startsWith('^')) { if (!dropping) out.push(line); continue; }
          dropping = gone.has(line.slice(line.indexOf(' ') + 1).trimEnd()) && !line.startsWith('#');
          if (!dropping) out.push(line);
        }
        return out.join('\n');
      });
    }
    for (const name of gone) {
      await rm(join(this.dir, ...name.split('/')), { force: true });
      await rm(join(this.dir, 'logs', ...name.split('/')), { force: true });
    }
  }

  /** Check out a branch, or a version on its own. @param {{ ref: string } | { commit: string }} to @param {string} [message] */
  async setHead(to, message) {
    if ('ref' in to ? !refName(to.ref) : !isOid(to.commit)) throw new GitStoreError('nothing that can be checked out', 'name');
    await this.locked(join(this.dir, 'HEAD'), async () => {
      const now = (await this.head()).commit;
      const next = 'ref' in to ? await this.ref(to.ref) : to.commit;
      if (message != null && next) await this.note('HEAD', now, next, message);
      return 'ref' in to ? `ref: ${to.ref}\n` : `${to.commit}\n`;
    });
  }

  /** Let go of the packs held open. */
  async close() { await Promise.all((this.packs ?? []).map((p) => p.close())); }
}
