// @ts-check
/**
 * How the version history (history.mjs) keeps files. The versions are a git repository's commits (git-store.mjs), each
 * a tree of the film's files (closure.mjs). Code, pages and data are blobs in it as usual; a video, a sound, a picture
 * or anything over BIG is kept by its content outside it, in `.openfilm/history/media/<sha256>`, and the tree holds a
 * pointer to it (POINTER: three short lines). Footage is never compressed or packed, and a file kept twice is stored once.
 *
 * A media file is never written a second time when that can be helped (`bring`): it is a clone of the person's file
 * where the disk makes them (APFS, Btrfs, XFS: no room taken, and a later change to either never reaches the other);
 * elsewhere (Windows) a big one (`disk.big`) is a second name of the same file, which outlives its delete and takes no
 * room, and a smaller one a copy. A second name has one weakness, a program that writes over the footage in its own
 * place changes both: so what comes out of the store that way is read and checked first, and one that changed is said
 * to be missing, never handed over as what it was. A disk that does none of it (exFAT) has big media known by its
 * content alone. How each file came to be in the store is noted (`media.json`, history-records.mjs).
 *
 * Big footage kept elsewhere and linked into the project (src/media-links.mjs) is not brought in, nor read: a version
 * holds where it is (`Place`, all of a version's in PLACES), and puts the link back.
 *
 * Nothing in the folder is written unless it differs from what a version holds, and what differs is known without
 * reading: a file's hash is kept with its size, time and inode (`.openfilm/cache/history-files.json`) and read again
 * only when one of them changed. Nothing is written through a link to elsewhere, ever.
 *
 * Nothing outside a version's files is ever looked at or touched.
 */
import { createHash, randomBytes } from 'node:crypto';
import { constants, createReadStream, createWriteStream, readFileSync, realpathSync, statSync } from 'node:fs';
import { chmod, copyFile, link, lstat, open, readFile, readdir, readlink, realpath, rename, rm, rmdir, stat, statfs, symlink, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { folderIn, removeFile, replaceFile, tellGone, tempPath, whenFree, writeAtomic } from './atomic.mjs';
import { CLONE_MIN_BYTES, LEAVE_IN_PLACE, cloneOnly, eachLimited, macClones } from './clone.mjs';
import { isMediaFile } from './folder-files.mjs';
import { GitStore, settle } from './git-store.mjs';
import { readRecord, writeRecord } from './history-records.mjs';
import { TOOL_DIR } from './projects.mjs';
import { changeMediaReferences, linkAllowed, mediaReference, referenceSource } from '../../src/media-links.mjs';

/** Where the bytes of the project's file at `rel` are: there, or where a link kept in the project's own list leads. */
export const sourcePath = (/** @type {string} */ root, /** @type {string} */ rel) => {
  const path = join(root, rel);
  return referenceSource(root, path) ?? path;
};

/** Larger than this, any file is kept by its content outside git. */
export const BIG = 1 << 20;

/**
 * A history action that cannot be done, and why: `code` is what the editor tells the person in its own words
 * ('nothing': nothing to commit; 'none': no such version; 'current', 'deleted', 'lost'; 'room': the disk is full;
 * 'busy': another OpenFilm is at work in this history; 'read-only': the folder cannot be written; 'damaged': the
 * version cannot be read; 'changed': a file changed all the while it was being kept).
 */
export class HistoryError extends Error {
  /** @param {string} message @param {number} status @param {string} [code] @param {Record<string, unknown>} [extra] */
  constructor(message, status = 400, code, extra) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

/**
 * What an action is doing, for the person to see while it runs: `phase` ('scan': reading the film's files, 'store':
 * keeping media, 'write': putting files in the folder, 'migrate': bringing an older history up to date), and how far.
 * @typedef {(p: { phase: 'scan' | 'store' | 'write' | 'migrate', done: number, total: number }) => void} Progress
 */

/* ── the disk ────────────────────────────────────────────────────────────── */

/** Whether `what` can be done in `dir`: with a small file of its own. @param {string} dir @param {(from: string, to: string) => Promise<unknown>} what */
async function tried(dir, what) {
  const from = join(dir, `openfilm-probe-${randomBytes(6).toString('hex')}`), to = `${from}.2`;
  try { await writeFile(from, 'x'); await what(from, to); return true; }
  catch { return false; }
  finally { for (const at of [from, to]) await rm(at, { force: true }).catch(() => {}); }
}

/** What the disk does, and the size from which media is never written twice (tests stand another disk in its place). */
export const disk = {
  /** A clone, or a failure where the disk makes none, with nothing written. */
  clone: cloneOnly,
  /** A second name of the same file. */
  link: (/** @type {string} */ from, /** @type {string} */ to) => link(from, to),
  /** Whether files under `dir` are cloned: macOS says; elsewhere one is tried. */
  clones: async (/** @type {string} */ dir) => (process.platform === 'darwin' ? macClones(dir, dir).catch(() => false)
    : tried(dir, (from, to) => copyFile(from, to, constants.COPYFILE_FICLONE_FORCE))),
  big: LEAVE_IN_PLACE,
  /** Whether a file in `dir` can have a second name: one is tried. */
  links: (/** @type {string} */ dir) => tried(dir, (from, to) => disk.link(from, to)),
  /** Whether a file is on another disk than the project's folder. */
  apart: (/** @type {import('node:fs').BigIntStats} */ st, /** @type {bigint} */ dev) => st.dev !== dev,
  /** The room left where `path` is, in bytes. */
  async free(/** @type {string} */ path) {
    try { const s = await statfs(path); return s.bavail * s.bsize; } catch { return Infinity; }
  },
};

/** What is always left free on the disk when files are written a second time, and from how much on that is looked at. */
const SPARE = 500e6;
const LOOK_AT_ROOM = 64 << 20;

/** The disk is full, or would be: said with what was needed and what there is. */
export const noRoom = (/** @type {number} */ needs, /** @type {number} */ free, /** @type {Record<string, unknown>} */ more = {}) =>
  new HistoryError('there is not enough room on the disk', 507, 'room', { needs, free, ...more });
/** Whether an error is the disk being full. @param {unknown} e */
export const isFull = (e) => ['ENOSPC', 'EDQUOT', 'room'].includes(/** @type {NodeJS.ErrnoException} */ (e)?.code ?? '');

/**
 * Refuse to begin what would fill the disk. What the disk does is tried in the history's own folder, where no watch looks; a
 * project on another disk than the history it is copied from shares nothing with it.
 * @param {Repo} repo @param {number} bytes to be written a second time
 * @param {number} [named] those that only get a second name where the disk gives any, and are written again elsewhere
 */
async function needRoom({ root, dev, gitDir }, bytes, named = 0) {
  if (bytes + named < LOOK_AT_ROOM) return;
  const free = await disk.free(root);
  if (bytes + named + SPARE <= free) return;
  const beside = (await stat(gitDir, { bigint: true }).catch(() => null))?.dev === dev;
  if (beside && await disk.clones(gitDir)) return;
  const written = named && !(beside && await disk.links(gitDir)) ? bytes + named : bytes;
  if (written >= LOOK_AT_ROOM && written + SPARE > free) throw noRoom(written + SPARE, free);
}

/** How a media file came to be where it is: a clone, a second name of the same file, or written again. @typedef {'clone' | 'link' | 'copy'} How */

/**
 * The file `from` at `to` (none there), taking as little room as the disk allows (see the header). `share`: what is at
 * `to` is only ever read, so a second name does at any size; `apart`: it is written to by itself, so none does.
 * @param {string} from @param {string} to @param {number} size @param {{ share?: boolean, apart?: boolean }} [o] @returns {Promise<How>}
 */
async function bring(from, to, size, { share = false, apart = false } = {}) {
  /* on macOS a clone starts a program, which costs more than writing so little again */
  if (size >= CLONE_MIN_BYTES || process.platform !== 'darwin') {
    try { await disk.clone(from, to); return 'clone'; } catch { await rm(to, { force: true }); }
  }
  if (share || (size >= disk.big && !apart)) { try { await disk.link(from, to); return 'link'; } catch { /* a disk with no second names */ } }
  await copyFile(from, to);
  return 'copy';
}

/** Put a file's bytes on the disk for good, by its name (a clone of a read-only file is read-only too). */
async function settleFile(/** @type {string} */ path) {
  const handle = await open(path, 'r+').catch(() => open(path, 'r'));
  try { await settle(handle); } finally { await handle.close(); }
}

/* ── a project's history, open ───────────────────────────────────────────── */

/**
 * @typedef {{ root: string, real: string, dev: bigint, gitDir: string, algo: 'sha1' | 'sha256', store: GitStore, media: MediaStore, hashes: Hashes, ways: Map<string, Link | null> }} Repo
 *   `real`, `dev`: the folder as the disk names it, and that disk; `ways`: the folders of it that are links, as looked up
 */

/** @type {Map<string, GitStore>} the repositories open, by where they are and which folder that is now */
const stores = new Map();

/** The history in `gitDir` for the folder `root`, to read and write. @returns {Repo} */
export function openRepo(/** @type {string} */ root, /** @type {string} */ gitDir) {
  let algo = /** @type {'sha1' | 'sha256'} */ ('sha1');
  try { if (/objectformat\s*=\s*sha256/i.test(readFileSync(join(gitDir, 'config'), 'utf8'))) algo = 'sha256'; } catch { /* none yet */ }
  const key = `${gitDir}\0${statSync(gitDir, { bigint: true, throwIfNoEntry: false })?.ino ?? ''}\0${algo}`;
  let store = stores.get(key);
  if (!store) {
    /* the few projects worked on: their versions stay read */
    for (const old of [...stores.keys()].slice(0, Math.max(0, stores.size - 15))) { void stores.get(old)?.close(); stores.delete(old); }
    store = new GitStore(gitDir, { algo });
  } else stores.delete(key);
  stores.set(key, store);
  let real = root, dev = 0n;
  try { real = realpathSync.native(root); dev = statSync(real, { bigint: true }).dev; } catch { /* not there: nothing of it is read */ }
  return { root, real, dev, gitDir, algo, store, media: new MediaStore(gitDir), hashes: hashesOf(root, algo), ways: new Map() };
}

/** What an action learnt of the files, written down for the next. @param {Repo} repo */
export async function settleRepo(repo) {
  await repo.hashes.save();
  await repo.media.save();
}

/**
 * Many blobs read at once, by id: those that are not there, or damaged, are left out.
 * @param {Repo} repo @param {Iterable<string>} oids @returns {Promise<Map<string, Buffer>>}
 */
export async function readBlobs(repo, oids) {
  /** @type {Map<string, Buffer>} */
  const out = new Map();
  await repo.store.readMany(oids, (oid, object) => { if (object.type === 'blob') out.set(oid, object.data); });
  return out;
}

/* ── what each file's content is, remembered ─────────────────────────────── */

/** A hash of a file, read in pieces; `head` goes first (git's blob header). */
function hashFile(/** @type {string} */ path, /** @type {string} */ algo, /** @type {string} */ head = '') {
  return /** @type {Promise<string>} */ (new Promise((done, fail) => {
    const hash = createHash(algo).update(head);
    createReadStream(path, { highWaterMark: 1 << 20 }).on('data', (d) => hash.update(d)).on('error', fail).on('end', () => done(hash.digest('hex')));
  }));
}
export const sha256File = (/** @type {string} */ path) => hashFile(path, 'sha256');

/**
 * The file `from` written again at `to`, → the sha256 of what was written. A file's time does not say whether it was
 * written to meanwhile: some disks (FAT, Windows' own) move it only once the program that writes lets go of the file.
 */
async function copyHashed(/** @type {string} */ from, /** @type {string} */ to) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(from, { highWaterMark: 1 << 20 }), async function* (chunks) {
    for await (const chunk of chunks) { hash.update(chunk); yield chunk; }
  }, createWriteStream(to));
  return hash.digest('hex');
}

/**
 * The folder's files' content ids, kept with the size, time and inode they were read at: a file is read again only when
 * one of those changed. One written in the last moments is read again a moment later all the same: a disk's clock is
 * coarse (two seconds on a FAT one), and a second write in the same tick changes nothing of the three. One per project,
 * saved to `.openfilm/cache/history-files.json` after each action.
 * @typedef {{ stat(rel: string): Promise<import('node:fs').BigIntStats | null>, sha256(rel: string, st?: import('node:fs').BigIntStats): Promise<string>,
 *   blob(rel: string, st?: import('node:fs').BigIntStats): Promise<string>, know(rel: string, st: import('node:fs').BigIntStats, ids: { sha256?: string, blob?: string }): void,
 *   known(rel: string, st: import('node:fs').BigIntStats): string | undefined, withSha256(sha: string): string[], save(): Promise<void> }} Hashes
 *   `known`: a file's sha256 when it need not be read; `withSha256`: the files that had this content when last read
 */

/** Whether a file was written to so lately that a write after it may carry the same time: some disks keep seconds, or two. @param {import('node:fs').BigIntStats} st */
const justWritten = (st) => Math.abs(Date.now() - Number(st.mtimeMs)) < (st.mtimeNs % 1_000_000_000n === 0n ? 4_000 : 50);

/** @type {Map<string, Hashes>} */
const allHashes = new Map();

/** @returns {Hashes} */
function hashesOf(/** @type {string} */ root, /** @type {'sha1' | 'sha256'} */ algo) {
  const id = `${root}\0${algo}`;
  const known = allHashes.get(id);
  if (known) return known;
  const file = join(root, TOOL_DIR, 'cache', 'history-files.json');
  /** @type {Map<string, { key: string, sha256?: string, blob?: string, fresh?: number }>} `fresh`: read this soon after it was written */
  let map = new Map();
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    if (raw?.v === 1 && raw.algo === algo && raw.files && typeof raw.files === 'object') {
      for (const [rel, v] of Object.entries(raw.files)) if (Array.isArray(v) && typeof v[0] === 'string') map.set(rel, { key: v[0], sha256: v[1] || undefined, blob: v[2] || undefined });
    }
  } catch { map = new Map(); }
  let dirty = false;
  const keyOf = (/** @type {import('node:fs').BigIntStats} */ st) => `${st.size}:${st.mtimeNs}:${st.ino}`;
  /* read this moment, it stands for this moment's action */
  const stale = (/** @type {{ fresh?: number }} */ e) => e.fresh != null && Date.now() - e.fresh > 500;
  const entry = (/** @type {string} */ rel, /** @type {import('node:fs').BigIntStats} */ st) => {
    const key = keyOf(st);
    let e = map.get(rel);
    if (!e || e.key !== key || stale(e)) { e = { key }; map.set(rel, e); dirty = true; }
    return e;
  };
  const statOf = async (/** @type {string} */ rel) => {
    const st = await stat(sourcePath(root, rel), { bigint: true }).catch(() => null);
    return st?.isFile() ? st : null;
  };
  /* files are looked at several at a time, large ones read one after another: two at once are slower on a disk that turns */
  let line = Promise.resolve();
  const inLine = (/** @type {bigint} */ size, /** @type {() => Promise<string>} */ job) => {
    if (size < 8n << 20n) return job();
    const next = line.then(job);
    line = next.then(() => {}, () => {});
    return next;
  };
  const read = async (/** @type {string} */ rel, /** @type {import('node:fs').BigIntStats | undefined} */ st, /** @type {'sha256' | 'blob'} */ what) => {
    const info = st ?? await statOf(rel);
    if (!info) throw new HistoryError(`${rel} is not there`, 404);
    const e = entry(rel, info);
    const had = e[what];
    if (had) return had;
    if (justWritten(info)) e.fresh ??= Date.now();
    const id = await inLine(info.size, () => (what === 'sha256' ? sha256File(sourcePath(root, rel)) : hashFile(sourcePath(root, rel), algo, `blob ${info.size}\0`)));
    e[what] = id;
    dirty = true;
    return id;
  };
  /** @type {Hashes} */
  const hashes = {
    stat: statOf,
    sha256: (rel, st) => read(rel, st, 'sha256'),
    blob: (rel, st) => read(rel, st, 'blob'),
    known(rel, st) { const e = map.get(rel); return e && !stale(e) && e.key === keyOf(st) ? e.sha256 : undefined; },
    know(rel, st, ids) {
      const e = entry(rel, st);
      if (justWritten(st)) e.fresh ??= Date.now();
      if (ids.sha256) e.sha256 = ids.sha256;
      if (ids.blob) e.blob = ids.blob;
      dirty = true;
    },
    withSha256: (sha) => [...map].filter(([, e]) => e.sha256 === sha).map(([rel]) => rel),
    async save() {
      if (!dirty) return;
      dirty = false;
      /** @type {Record<string, [string, string, string]>} */
      const files = {};
      for (const [rel, e] of map) if (e.fresh == null) files[rel] = [e.key, e.sha256 ?? '', e.blob ?? ''];
      await folderIn(root, dirname(file)).catch(() => {});
      await writeAtomic(file, JSON.stringify({ v: 1, algo, files })).catch(() => { dirty = true; });
    },
  };
  /* the projects worked on: one opened long ago reads its list again */
  for (const old of [...allHashes.keys()].slice(0, Math.max(0, allHashes.size - 31))) allHashes.delete(old);
  allHashes.set(id, hashes);
  return hashes;
}

/* ── the media store ─────────────────────────────────────────────────────── */

const MEDIA_RECORD = 'media.json';
const isSha = (/** @type {string} */ name) => /^[0-9a-f]{64}$/.test(name);

/**
 * The media of a history (`media/<sha256>`), and how each file came there (`media.json`: a sha256 → how, and the file as
 * it was when its content was last known to be that). A clone or a copy is the store's own: its size, time and inode say
 * whether it is still what was put there. A second name of the person's file (`link`) is theirs to write over, and a
 * program can give a file its old time back: only the time the disk itself keeps of a file's last change (ctime) says
 * for sure that it is untouched, and that moves with every name the file gets or loses too (an agent's turn gives all of
 * a project's one for as long as it runs). So before it is handed over as what it was, one whose ctime moved is read
 * again whole (`exact`); until then, its size, time and inode are gone by.
 */
export class MediaStore {
  /** @param {string} gitDir */
  constructor(gitDir) {
    this.gitDir = gitDir;
    this.dir = join(gitDir, 'media');
    /** @type {Map<string, { how: How, key: string }> | null} */
    this.notes = null;
    this.dirty = false;
  }

  /** @param {string} sha256 */
  path(sha256) { return join(this.dir, sha256); }

  async load() {
    this.notes ??= await readRecord(this.gitDir, MEDIA_RECORD, (raw) => {
      if (raw?.v !== 1 || !raw.files || typeof raw.files !== 'object') throw new Error('media');
      return new Map(Object.entries(raw.files).filter(([sha, v]) => isSha(sha) && Array.isArray(v) && typeof v[1] === 'string')
        .map(([sha, v]) => [sha, { how: /** @type {How} */ (v[0]), key: v[1] }]));
    }) ?? new Map();
    return this.notes;
  }

  async save() {
    if (!this.dirty || !this.notes) return;
    this.dirty = false;
    await writeRecord(this.gitDir, MEDIA_RECORD, { v: 1, files: Object.fromEntries([...this.notes].map(([sha, n]) => [sha, [n.how, n.key]])) });
  }

  /** @param {import('node:fs').BigIntStats} st @param {How} how */
  key(st, how) { return `${st.size}:${st.mtimeNs}:${st.ino}${how === 'link' ? `:${st.ctimeNs}` : ''}`; }

  /** The stored file is what its name says, as it is now. @param {string} sha256 @param {How} how */
  async note(sha256, how) {
    const st = await stat(this.path(sha256), { bigint: true }).catch(() => null);
    if (!st) return;
    (await this.load()).set(sha256, { how, key: this.key(st, how) });
    this.dirty = true;
  }

  /** How a stored file came there; null: not stored, or from before that was noted. @param {string} sha256 */
  async how(sha256) { return (await this.load()).get(sha256)?.how ?? null; }

  /** Every file stored, by its content: what the disk says of it. @returns {Promise<Map<string, import('node:fs').BigIntStats>>} */
  async files() {
    /** @type {Map<string, import('node:fs').BigIntStats>} */
    const out = new Map();
    for (const name of await readdir(this.dir).catch(() => /** @type {string[]} */ ([]))) {
      if (!isSha(name)) continue;
      const st = await stat(this.path(name), { bigint: true }).catch(() => null);
      if (st?.isFile()) out.set(name, st);
    }
    return out;
  }

  /**
   * Whether a file of this content is there: by its size, which does for one that is the store's own; one that is a file
   * of the person's too is looked at (`sound`).
   * @param {{ sha256: string, size: number }} media
   */
  async has(media) {
    const st = await stat(this.path(media.sha256)).catch(() => null);
    if (!st?.isFile() || st.size !== media.size) return false;
    return (st.nlink < 2 && await this.how(media.sha256) !== 'link') || this.sound(media);
  }

  /**
   * Whether the stored file is what its name says, read again when something about it changed since it was last known
   * (`exact`: anything at all; see above). One that is not is put under the name of what it holds now: it may be what
   * another version kept.
   * @param {{ sha256: string, size: number }} media @param {{ exact?: boolean }} [o]
   */
  async sound({ sha256, size }, { exact = false } = {}) {
    const path = this.path(sha256);
    const st = await stat(path, { bigint: true }).catch(() => null);
    if (!st?.isFile()) return false;
    const note = (await this.load()).get(sha256);
    if (note && Number(st.size) === size) {
      const now = this.key(st, note.how);
      if (note.key === now || (!exact && note.how === 'link' && note.key.startsWith(now.slice(0, now.lastIndexOf(':') + 1)))) return true;
    }
    const real = await sha256File(path);
    if (real === sha256) { await this.note(sha256, note?.how ?? (st.nlink > 1n ? 'link' : 'copy')); return true; }
    this.notes?.delete(sha256);
    this.dirty = true;
    if (await stat(this.path(real)).catch(() => null)) await this.remove(path);
    else { await whenFree(() => rename(path, this.path(real))); await this.note(real, note?.how ?? 'copy'); }
    return false;
  }

  /** @param {string} path a file of the store's, read-only as most are (Windows removes none such by itself) */
  async remove(path) {
    await rm(path, { force: true }).catch(async () => { await chmod(path, 0o644).catch(() => {}); await rm(path, { force: true }); });
  }

  /** Take a stored file away. @param {string} sha256 */
  async drop(sha256) {
    await this.remove(this.path(sha256));
    if ((await this.load()).delete(sha256)) this.dirty = true;
  }

  /**
   * Keep the file at `from`, whose content was read as `media`; `still`: whether it is unchanged since. → how it is
   * kept, or null: it is big, and this disk would take it only whole (a version then knows it by its content alone).
   * @param {string} from @param {{ sha256: string, size: number }} media @param {() => Promise<boolean>} still @returns {Promise<How | null>}
   */
  async keep(from, media, still) {
    if (await this.has(media)) return await this.how(media.sha256) ?? 'copy';
    await folderIn(dirname(this.dir), this.dir);
    const target = this.path(media.sha256);
    /* the file itself, never the link that leads to it */
    const real = await realpath(from);
    const tmp = tempPath(target);
    /** @type {How | null} */
    let how = null;
    const changed = () => new HistoryError('a file changed while it was being kept: try again', 409, 'changed');
    const right = async (/** @type {string} */ at) => {
      /* written to this very moment: another write in the same tick of the disk's clock would not show */
      if (await still() && !justWritten(await stat(real, { bigint: true }))) return;
      if (await sha256File(at) !== media.sha256) throw changed();
    };
    try {
      if (media.size >= CLONE_MIN_BYTES || process.platform !== 'darwin') {
        try { await disk.clone(real, tmp); how = 'clone'; } catch { await this.remove(tmp); }
      }
      await this.remove(target);
      if (!how && media.size >= disk.big) {
        /* named at once by what it holds: a rename of a file a player has open is refused on Windows */
        try { await disk.link(real, target); } catch { return null; }
        try { await right(target); } catch (e) { await this.remove(target); throw e; }
        await this.note(media.sha256, 'link');
        return 'link';
      }
      if (how) await right(tmp);
      else if (await copyHashed(real, tmp) !== media.sha256) throw changed();
      how ??= 'copy';
      await settleFile(tmp);
      await chmod(tmp, 0o444);
      await whenFree(() => rename(tmp, target));
      await this.note(media.sha256, how);
      return how;
    } finally { await this.remove(tmp).catch(() => {}); }
  }
}

/* ── a file of the folder, and the links on its way ──────────────────────── */

/**
 * A link in the project (src/media-links.mjs), or one kept in its list of them where the disk takes none (`listed`): its
 * name in the project, where it leads (as the disk says it), and whether that is a folder. `inside`: it leads to a place
 * in the project itself.
 * @typedef {{ name: string, to: string, directory: boolean, inside?: boolean, listed?: boolean }} Link
 * Footage kept elsewhere, as a version holds it: where the file is, its size and time then, and the link that leads there.
 * @typedef {{ to: string, size: number, mtime: number, link: { name: string, to: string, directory: boolean } }} Place
 * A file of the folder as it is now. `away`: it is there by a link, and what the link leads to is not there now (a disk
 * not plugged in): nothing can be said of it.
 * @typedef {{ st: import('node:fs').BigIntStats | null, link: Link | null, place: Place | null, away: boolean }} Look
 */

const sameName = (/** @type {string} */ a, /** @type {string} */ b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
const within = (/** @type {string} */ base, /** @type {string} */ path) => {
  const back = relative(base, path);
  return !back || (back.split(sep)[0] !== '..' && !isAbsolute(back));
};

/** Where a link leads, followed to the end; one to a disk that is not there, as it is written. */
async function leadsTo(/** @type {string} */ path) {
  try { return await realpath(path); } catch { /* not there now */ }
  try { const to = await readlink(path); return isAbsolute(to) ? to : join(dirname(path), to); } catch { return path; }
}

/** The link on the way to the folder's file at `rel`, its own included; null: none. @returns {Promise<Link | null>} */
async function linkOn(/** @type {Repo} */ repo, /** @type {string} */ rel) {
  const parts = rel.split('/');
  for (let i = 1; i <= parts.length; i++) {
    const name = parts.slice(0, i).join('/');
    const last = i === parts.length;
    const known = last ? undefined : repo.ways.get(name);
    if (known) return known;
    if (known === null) continue;
    const path = join(repo.root, name);
    const info = await lstat(path).catch(() => null);
    if (!info) {
      const ref = mediaReference(repo.root, join(repo.root, rel));
      return ref ? { name: ref.entry.name, to: ref.entry.to, directory: ref.entry.directory, listed: true } : null;
    }
    if (!info.isSymbolicLink()) { if (!last) repo.ways.set(name, null); continue; }
    const to = await leadsTo(path);
    /** @type {Link} */
    const link = { name, to, directory: !last || (await stat(path).catch(() => null))?.isDirectory() === true, inside: within(repo.real, to) };
    if (!last) repo.ways.set(name, link);
    return link;
  }
  return null;
}

/** The folder's file at `rel`, as it is now. @param {Repo} repo @param {string} rel @returns {Promise<Look>} */
export async function lookAt(repo, rel) {
  const link = await linkOn(repo, rel);
  const st = await repo.hashes.stat(rel);
  const out = Boolean(link && !link.inside);
  if (!st || !link || !out || Number(st.size) < disk.big || !disk.apart(st, repo.dev)) return { st, link, place: null, away: out && !st };
  const to = await leadsTo(sourcePath(repo.root, rel));
  return { st, link, away: false, place: { to, size: Number(st.size), mtime: Number(st.mtimeMs), link: { name: link.name, to: link.to, directory: link.directory } } };
}

/** Whether the folder's file at `rel`, as it was found (`look`), is what `entry` holds. @param {Repo} repo @param {string} rel @param {Look} look @param {Entry | undefined} entry */
async function holds(repo, rel, look, entry) {
  const { st, place } = look;
  if (!entry || !st) return false;
  const size = Number(st.size);
  if (entry.place) {
    return Boolean(place) && place?.to === entry.place.to && size === entry.place.size && place.mtime === entry.place.mtime && place.link.name === entry.place.link.name;
  }
  const had = entry.media?.size ?? entry.size;
  if (had != null && had !== size) return false;
  if (!entry.media) return await repo.hashes.blob(rel, st) === entry.oid;
  /* also what is linked from another disk now, where the version has a file of its own, or an earlier Studio kept what the
     link led to by its content: two takes of one length may be of one size, so it is read, once */
  return await repo.hashes.sha256(rel, st) === entry.media.sha256;
}

/** Whether the folder's file at `rel` is what `entry` holds. @param {Repo} repo @param {string} rel @param {Entry | undefined} entry */
export async function sameAs(repo, rel, entry) {
  return Boolean(entry) && holds(repo, rel, await lookAt(repo, rel), entry);
}

/* ── versions: a tree of the film's files ────────────────────────────────── */

/**
 * One file of a version: its blob in git (`oid`, `mode`; `size`, the file's, when known); for media, what the pointer
 * blob says; for big footage kept elsewhere, where (`place`: then no content of it is known).
 * @typedef {{ oid: string, mode: string, size?: number, media?: { sha256: string, size: number }, place?: Place }} Entry
 * @typedef {Map<string, Entry>} Version
 */

/** What stands in a tree for a media file kept outside git. */
export const pointerText = (/** @type {string} */ sha256, /** @type {number} */ size) => `openfilm-media 1\nsha256 ${sha256}\nsize ${size}\n`;
const POINTER = /^openfilm-media 1\nsha256 ([0-9a-f]{64})\nsize (\d+)\n$/;
/** Whether a blob of this many bytes can be a pointer: the rest need not be read to know. */
const maybePointer = (/** @type {number} */ size) => size > 60 && size < 140;

/** What a pointer blob says, or null: it is none. @param {Buffer} data */
export function readPointer(data) {
  const m = maybePointer(data.length) ? POINTER.exec(data.toString('latin1')) : null;
  return m ? { sha256: m[1], size: Number(m[2]) } : null;
}

/** Whether a file of this path and size is kept outside git. */
export const isMedia = (/** @type {string} */ rel, /** @type {number} */ size) => size > BIG || isMediaFile(rel);

/**
 * Where a version says where its footage kept elsewhere is (Place, by path), beside the film's files in its tree: never a
 * file of the project's, and never put in the folder. The pointer such a file has in the tree names no content: it is a
 * digest of the place, so the version differs when the place, the file's size or its time does.
 */
const PLACES = `${TOOL_DIR}/version-links.json`;
const placeId = (/** @type {Place} */ p) => createHash('sha256').update(`openfilm-place 1\nto ${p.to}\nsize ${p.size}\nmtime ${p.mtime}\n`).digest('hex');

const UNSEEN = /[\u200c-\u200f\u202a-\u202e\u206a-\u206f\ufeff]/g;
/**
 * Whether a version may put a file at this path: in the folder, and not where a program would run it, or where Studio
 * keeps what is its own. A history can come from elsewhere, and a tree can name anything.
 */
export function safePath(/** @type {string} */ path) {
  if (!path || path.length > 4096 || path.startsWith('/') || path.includes('\0')) return false;
  const parts = path.split('/');
  const plain = parts.map((part) => part.replace(UNSEEN, '').toLowerCase().replace(/[. ]+$/, ''));
  if (parts.some((part) => !part || part === '.' || part === '..') || plain.includes('.git') || plain.includes('git~1')) return false;
  if (process.platform === 'win32' && parts.some((part) => /[\\:]/.test(part))) return false;
  return plain[0] !== TOOL_DIR || (plain.length > 1 && !/^(history.*|cache|id|media-links\.json|version-links\.json)$/.test(plain[1]));
}

/** @type {Map<string, Version>} versions by tree (a tree never changes) */
const versions = new Map();

/** What was read of this history's versions is read again: something of them was put right. @param {Repo} repo */
export function forgetVersions(repo) {
  for (const key of [...versions.keys()]) if (key.startsWith(`${repo.gitDir}\0`)) versions.delete(key);
}

/** A version that cannot be read: something of it on the disk is damaged. */
const damaged = () => new HistoryError('that version cannot be read: its record on the disk is damaged', 500, 'damaged');

/**
 * The files a commit holds. A version made before media was kept outside git holds it as blobs, and is read as it is.
 * @param {Repo} repo @param {string} commit @returns {Promise<Version>}
 */
export async function readVersion(repo, commit) {
  const made = await repo.store.commit(commit);
  if (!made) throw damaged();
  return readTree(repo, made.tree);
}

/** @param {Repo} repo @param {string} tree @returns {Promise<Version>} */
export async function readTree(repo, tree) {
  const key = `${repo.gitDir}\0${tree}`;
  const known = versions.get(key);
  if (known) { versions.delete(key); versions.set(key, known); return known; }
  const files = await repo.store.files(tree);
  if (!files) throw damaged();
  const places = files.get(PLACES);
  /** @type {Version} */
  const version = new Map();
  /** @type {Map<string, Entry[]>} */
  const byBlob = new Map();
  for (const [path, { mode, oid }] of files) {
    /* a link in a tree (a repository made elsewhere) is not put in the folder */
    if (mode === '120000' || !safePath(path)) continue;
    /** @type {Entry} */
    const entry = { oid, mode };
    version.set(path, entry);
    byBlob.set(oid, [...(byBlob.get(oid) ?? []), entry]);
  }
  /* which of the small blobs are pointers; of the rest, how large each is: none is read whole */
  /** @type {string[]} */
  const small = [];
  let unread = 0;
  await eachLimited([...byBlob.keys()], 8, async (oid) => {
    const size = (await repo.store.info(oid))?.size;
    if (size == null) { unread += 1; return; }
    for (const entry of byBlob.get(oid) ?? []) entry.size = size;
    if (maybePointer(size)) small.push(oid);
  });
  unread += small.length;
  await repo.store.readMany(small, (oid, { data }) => {
    unread -= 1;
    const media = readPointer(data);
    if (media) for (const entry of byBlob.get(oid) ?? []) { entry.media = media; delete entry.size; }
  });
  if (places) {
    const said = await repo.store.read(places.oid);
    /** @type {any} */
    let raw = null;
    try { raw = JSON.parse(said?.data.toString('utf8') ?? 'null'); } catch { /* none said */ }
    for (const [path, f] of Object.entries(raw?.files ?? {})) {
      const entry = version.get(path), link = raw.links?.[f?.link];
      if (!entry?.media || typeof f?.to !== 'string' || typeof link?.to !== 'string' || !(path === f.link || path.startsWith(`${f.link}/`))) continue;
      const place = { to: f.to, size: Number(f.size), mtime: Number(f.mtime), link: { name: String(f.link), to: link.to, directory: link.directory === true } };
      if (placeId(place) !== entry.media.sha256) continue;
      delete entry.media;
      entry.size = place.size;
      entry.place = place;
    }
  }
  /* one with a damaged file is read again the next time: it may have been put right (history-tidy.mjs) */
  if (!unread) versions.set(key, version);
  if (versions.size > 200) versions.delete(versions.keys().next().value ?? '');
  return version;
}

/** A tree of `version`: → its id. @param {Repo} repo @param {Version} version */
export async function writeTree(repo, version) {
  /** @type {Map<string, { mode: string, oid: string }>} */
  const files = new Map([...version].map(([path, e]) => [path, { mode: e.mode, oid: e.oid }]));
  const placed = [...version].flatMap(([path, e]) => (e.place ? [{ path, place: e.place }] : [])).sort((a, b) => (a.path < b.path ? -1 : 1));
  if (placed.length) {
    const links = Object.fromEntries(placed.map(({ place: { link } }) => [link.name, { to: link.to, directory: link.directory }]));
    const said = Object.fromEntries(placed.map(({ path, place }) => [path, { link: place.link.name, to: place.to, size: place.size, mtime: place.mtime }]));
    files.set(PLACES, { mode: '100644', oid: await repo.store.write('blob', `${JSON.stringify({ v: 1, links, files: said })}\n`) });
  }
  return repo.store.writeTree(files);
}

/* ── the folder, kept ────────────────────────────────────────────────────── */

/** So many bytes of files read are held before they are written to the history. */
const HELD_MAX = 32 << 20;

/**
 * The film's files as they are in the folder, as a version: `files` (the closure, closure.mjs) each as `head` holds it,
 * or anew, the blobs written into git and the media into the store. A file gone meanwhile is left out; one kept
 * elsewhere whose disk is not there now is as `head` has it. Media `head` holds that the store lost is kept again.
 * `unkept` hears the big files this disk would not let the store have.
 * @param {Repo} repo @param {Iterable<string>} files @param {Version | null} head @param {{ progress?: Progress, unkept?: (path: string) => void }} [o]
 * @returns {Promise<Version>}
 */
export async function keepFiles(repo, files, head, { progress, unkept } = {}) {
  /** @type {Version} */
  const version = new Map();
  const list = [...new Set(files)].filter(safePath).sort();
  /** @type {{ type: 'blob', data: Buffer }[]} */
  let fresh = [];
  let held = 0;
  const flush = async () => { const now = fresh; fresh = []; held = 0; if (now.length) await repo.store.writeMany(now); };
  const blob = async (/** @type {Buffer} */ data) => {
    fresh.push({ type: 'blob', data });
    held += data.length;
    if (held > HELD_MAX) await flush();
    return repo.store.id('blob', data);
  };
  /** @returns {Promise<Entry | null>} */
  const entryNow = async (/** @type {string} */ rel) => {
    const was = head?.get(rel);
    const look = await lookAt(repo, rel);
    const { st, place } = look;
    if (!st) return look.away ? was ?? null : null;
    if (was && await holds(repo, rel, look, was)) return was;
    const mode = Number(st.mode) & 0o111 ? '100755' : '100644';
    const size = Number(st.size);
    if (place) return { oid: await blob(Buffer.from(pointerText(placeId(place), size))), mode: '100644', size, place };
    if (isMedia(rel, size)) {
      const sha256 = await repo.hashes.sha256(rel, st);
      return { oid: await blob(Buffer.from(pointerText(sha256, size))), mode, media: { sha256, size } };
    }
    /* what is kept is what was read, whatever is written to the file meanwhile */
    const data = await readFile(sourcePath(repo.root, rel)).catch((e) => { if (e.code === 'ENOENT') return null; throw e; });
    if (!data) return null;
    const oid = await blob(data);
    const after = await repo.hashes.stat(rel);
    if (after && after.mtimeNs === st.mtimeNs && after.size === st.size && after.ino === st.ino && data.length === size) repo.hashes.know(rel, st, { blob: oid });
    return { oid, mode, size: data.length };
  };
  let done = 0;
  /** @type {(Entry | null)[]} */
  const found = [];
  await eachLimited(list, 8, async (rel, i) => {
    found[i] = await entryNow(rel);
    progress?.({ phase: 'scan', done: ++done, total: list.length });
  });
  list.forEach((rel, i) => { const entry = found[i]; if (entry) version.set(rel, entry); });

  /* media into the store: once each, whatever its names, and looked at first whether there is room for what is written again */
  /** @type {Map<string, { rel: string, media: { sha256: string, size: number } }>} */
  const wanted = new Map();
  let again = 0;
  for (const [rel, { media }] of version) {
    if (!media || wanted.has(media.sha256) || await repo.media.has(media)) continue;
    /* one whose disk is not there now, as `head` holds it */
    if (!(await repo.hashes.stat(rel))) continue;
    wanted.set(media.sha256, { rel, media });
    if (media.size < disk.big) again += media.size;
  }
  await needRoom(repo, again);
  done = 0;
  for (const { rel, media } of wanted.values()) {
    if (!(await keepMedia(repo, rel, media))) {
      const entry = await changedMeanwhile(rel);
      if (entry) version.set(rel, entry); else version.delete(rel);
    }
    progress?.({ phase: 'store', done: ++done, total: wanted.size });
  }
  await flush();
  return version;

  /** The file at `rel` in the store; false: it changed since it was read. */
  async function keepMedia(/** @type {Repo} */ into, /** @type {string} */ rel, /** @type {{ sha256: string, size: number }} */ media) {
    const before = await into.hashes.stat(rel);
    if (!before || Number(before.size) !== media.size || await into.hashes.sha256(rel, before) !== media.sha256) return false;
    const still = async () => {
      const after = await into.hashes.stat(rel);
      return Boolean(after && after.size === before.size && after.mtimeNs === before.mtimeNs && after.ino === before.ino);
    };
    try {
      if (!(await into.media.keep(sourcePath(into.root, rel), media, still))) unkept?.(rel);
      return true;
    } catch (e) {
      if (/** @type {HistoryError} */ (e).code === 'changed' || /** @type {NodeJS.ErrnoException} */ (e).code === 'ENOENT') return false;
      throw e;
    }
  }

  /** A media file written to while it was being kept, kept as it is now: tried a few times, as it may be written still. */
  async function changedMeanwhile(/** @type {string} */ rel) {
    for (let tries = 0; tries < 3; tries++) {
      await new Promise((ready) => setTimeout(ready, 200 * tries));
      const entry = await entryNow(rel);
      if (!entry?.media || await keepMedia(repo, rel, entry.media)) return entry;
    }
    throw new HistoryError(`${rel} is being written to: try again once that is done`, 409, 'changed', { path: rel });
  }
}

/* ── a version, in the folder ────────────────────────────────────────────── */

/** What stops everything, not one file: the disk is full, or the folder cannot be written at all. */
const STOPS = new Set(['ENOSPC', 'EDQUOT', 'EROFS', 'EIO']);

/**
 * A file that could not be put in the folder, or taken out of it, and why: `why` 'linked' (it is in a folder linked from
 * elsewhere, whose files are the person's own and never written), else what the system said (`error`).
 * @typedef {{ path: string, why?: 'linked', error: string }} Failed
 */

/**
 * Where a link of the version's can lead again: put in the folder unless it is there. → whether it is there now. A file
 * of the person's under its name is asked for first (`over`), as any file written over is.
 * @param {Repo} repo @param {Place['link']} link @param {((rel: string) => Promise<boolean>)} [over]
 */
async function putLink(repo, link, over) {
  const now = await linkOn(repo, link.name);
  if (now && now.name === link.name && sameName(now.to, link.to)) return true;
  if (now && now.name !== link.name && !now.inside) return false;
  /* only to a place the person linked on this computer: a project from elsewhere can name any (src/media-links.mjs) */
  if (!linkAllowed(link.to) || !link.name.startsWith('assets/')) return false;
  const at = join(repo.root, link.name);
  if (now?.listed) changeMediaReferences(repo.root, (entries) => entries.filter((e) => e.name !== now.name));
  const there = await lstat(at).catch(() => null);
  try {
    if (there?.isFile() && over && !(await over(link.name))) return false;
    if (there?.isDirectory()) await rmdir(at); else if (there) await rm(at, { force: true });
    await folderIn(repo.root, dirname(at));
    const type = !link.directory ? 'file' : process.platform === 'win32' && /^[a-z]:/i.test(link.to) ? 'junction' : 'dir';
    await symlink(link.to, at, type).catch(() => {
      changeMediaReferences(repo.root, (entries) => [...entries, { name: link.name, to: link.to, directory: link.directory, added: Date.now() }]);
    });
  } catch { return false; }
  finally { repo.ways.clear(); }
  return true;
}

/** A file of a version the folder has to be given. @typedef {{ rel: string, entry: Entry }} Todo */

/**
 * Which files of `version` (those of `wanted`) are not in the folder as it has them: to be written (`todo`), or, kept
 * elsewhere, not there (`missing`), or where nothing is written (`failed`).
 * @param {Repo} repo @param {Version} version @param {string[]} wanted @param {Progress} [progress]
 */
async function differing(repo, version, wanted, progress) {
  /** @type {Todo[]} */
  const todo = [];
  /** @type {string[]} */
  const missing = [];
  /** @type {Failed[]} */
  const failed = [];
  let done = 0;
  for (const rel of wanted) {
    const entry = /** @type {Entry} */ (version.get(rel));
    const look = await lookAt(repo, rel);
    if (entry.place) {
      /* its disk not there now: the link leads to it, and it is there again when the disk is */
      if (!(await holds(repo, rel, look, entry)) && !(look.away && look.link?.name === entry.place.link.name)) missing.push(rel);
    } else if (!look.away && !(await holds(repo, rel, look, entry))) {
      if (look.link && !look.link.inside && look.link.name !== rel && !look.link.listed) failed.push({ path: rel, why: 'linked', error: 'it is in a folder linked from elsewhere, where nothing is written' });
      else todo.push({ rel, entry });
    }
    progress?.({ phase: 'scan', done: ++done, total: wanted.length });
  }
  return { todo, missing, failed };
}

/**
 * Which of `todo` get bytes of their own, big as they are: a content two files of the folder have. One of them may be
 * the store's own file under a second name; were the other one too, writing over the one would change both.
 * @param {Repo} repo @param {Todo[]} todo @param {Iterable<string>} [leaving] files of the folder about to go @returns {Promise<Set<string>>} their paths
 */
async function secondOnes(repo, todo, leaving = []) {
  /** @type {Set<string>} */
  const out = new Set(), given = new Set();
  const going = new Set([...leaving, ...todo.map((t) => t.rel)]);
  for (const { rel, entry: { media } } of todo) {
    if (!media || media.size < disk.big) continue;
    if (given.has(media.sha256)) { out.add(rel); continue; }
    given.add(media.sha256);
    const stored = await stat(repo.media.path(media.sha256), { bigint: true }).catch(() => null);
    if (!stored || stored.nlink < 2n) continue;
    for (const name of repo.hashes.withSha256(media.sha256)) {
      const st = going.has(name) ? null : await repo.hashes.stat(name);
      if (st?.ino !== stored.ino || st.dev !== stored.dev) continue;
      out.add(rel);
      break;
    }
  }
  return out;
}

/**
 * Refuse to begin what the disk has not the room for. `own`: those that get bytes of their own; `aside`: contents that are
 * moved to their place; `share`: all the rest only gets a second name (bring); `also`: the other folders a content may
 * come from.
 * @param {Repo} repo @param {Todo[]} todo @param {{ own: Set<string>, aside?: Set<string>, share?: boolean, also?: Repo[] }} o
 */
async function roomFor(repo, todo, { own, aside, share = false, also = [] }) {
  let bytes = 0, named = 0;
  const moved = new Set(aside);
  for (const { rel, entry: { media, size } } of todo) {
    if (!media) { bytes += size ?? 0; continue; }
    if (moved.delete(media.sha256)) continue;
    const stored = await repo.media.has(media);
    /* not in the store: from another file of the folder that has it, or from nowhere */
    if (!stored && ![repo, ...also].some((other) => other.hashes.withSha256(media.sha256).length)) continue;
    if (share || (stored && media.size >= disk.big && !own.has(rel))) named += media.size; else bytes += media.size;
  }
  await needRoom(repo, bytes, named);
}

/** The files of `version` that have to be written for the folder to hold it. @param {Repo} repo @param {Version} version @returns {Promise<Todo[]>} */
export async function toWrite(repo, version) {
  repo.ways.clear();
  return (await differing(repo, version, [...version.keys()].filter(safePath))).todo;
}

/**
 * What is looked at before the first file of the folder is touched: that each file that has to be written (`todo`) can be
 * read (media not: what is missing of it is said, and the rest is there all the same), and that there is room; else
 * refused, with the folder as it is. → the files of the folder (as `was` says them) with the only bytes there are of a
 * content to be written under another name, on a disk that let the store have none (content → path): about to go
 * (`goes`), or to be written over, they are what is put there.
 * @param {Repo} repo @param {Todo[]} todo @param {{ was: Version, goes: Set<string>, damagedToo?: boolean }} o @returns {Promise<Map<string, string>>}
 */
export async function lookBefore(repo, todo, { was, goes, damagedToo = false }) {
  if (!damagedToo) for (const { entry } of todo) if (!entry.media && !(await repo.store.read(entry.oid))) throw new HistoryError('that version cannot be put back whole: a file of it is damaged on the disk', 500, 'damaged');
  /** @type {Map<string, string>} */
  const only = new Map();
  const over = new Set(todo.map((t) => t.rel));
  for (const { entry: { media } } of todo) {
    if (!media || only.has(media.sha256) || await repo.media.has(media)) continue;
    for (const rel of repo.hashes.withSha256(media.sha256)) {
      if (!(goes.has(rel) || over.has(rel)) || was.get(rel)?.media?.sha256 !== media.sha256 || (await lookAt(repo, rel)).link || !(await sameAs(repo, rel, was.get(rel)))) continue;
      only.set(media.sha256, rel);
      break;
    }
  }
  await roomFor(repo, todo, { own: await secondOnes(repo, todo, goes), aside: new Set(only.keys()) });
  return only;
}

/**
 * Put `version`'s files in the folder, those of `paths` only (all by default), each only when it differs: blobs from git,
 * media from the store (or from a file with the same content, when the store has none: `aside`, files of the folder set
 * aside for that, and the folders `also`). Nothing else is touched, and nothing is deleted. `over`: called with the path
 * of each file about to be written over; false leaves it. `share`: what is written is only read (a preview), so media
 * may be a second name of the store's; `apart`: it is another project's, so none is.
 *
 * → the paths written; the media that could not be found (`missing`: not kept, or changed where it is); and what could
 * not be written (`failed`), the rest being there all the same.
 * @param {Repo} repo @param {Version} version
 * @param {{ paths?: Iterable<string>, progress?: Progress, also?: Repo[], aside?: Map<string, string>, share?: boolean, apart?: boolean, over?: (rel: string) => Promise<boolean> }} [o]
 * @returns {Promise<{ written: string[], missing: string[], failed: Failed[] }>}
 */
export async function writeFiles(repo, version, { paths, progress, also = [], aside = new Map(), share = false, apart = false, over } = {}) {
  const wanted = [...new Set(paths ?? version.keys())].filter((rel) => version.has(rel) && safePath(rel));
  /** @type {string[]} */
  const written = [];
  repo.ways.clear();
  /* the links to what is kept elsewhere first: what is reached by them is then there */
  /** @type {Map<string, Place['link']>} */
  const links = new Map();
  for (const rel of wanted) { const place = version.get(rel)?.place; if (place) links.set(place.link.name, place.link); }
  for (const link of links.values()) await putLink(repo, link, over);

  const { todo, missing, failed } = await differing(repo, version, wanted, progress);
  const own = apart ? new Set(todo.map((t) => t.rel)) : share ? new Set() : await secondOnes(repo, todo);
  await roomFor(repo, todo, { own, aside: new Set(aside.keys()), share, also });

  const blobs = await readBlobs(repo, todo.filter(({ entry }) => !entry.media).map(({ entry }) => entry.oid));
  /** @type {Todo[]} */
  const later = [];
  let done = 0;
  await eachLimited(todo, 6, async (one) => {
    if (!(await put(one))) { if (one.entry.media) later.push(one); else missing.push(one.rel); }
    progress?.({ phase: 'write', done: ++done, total: todo.length });
  });
  /* a content under two names, that only one file held: that one is in its place now, and the other has it from there */
  for (const one of later) if (!(await put(one))) missing.push(one.rel);
  return { written, missing: missing.sort(), failed };

  /** One file, in its place. → false: its bytes are nowhere. */
  async function put(/** @type {Todo} */ { rel, entry }) {
    const target = join(repo.root, rel);
    const mode = entry.mode === '100755' ? 0o755 : 0o644;
    try {
      const media = entry.media;
      const data = media ? null : blobs.get(entry.oid);
      const from = media ? await sourceOf(media, rel) : null;
      if (!from && !data) return false;
      if (over && !(await over(rel))) return true;
      await folderIn(repo.root, dirname(target));
      if (data) await writeAtomic(target, data, { mode });
      else if (media && from) {
        const tmp = from.aside ? from.path : tempPath(target);
        try {
          const how = from.aside ? 'copy' : await bring(from.path, tmp, media.size, { share, apart: !from.stored || own.has(rel) });
          if (how !== 'link' || !share) await chmod(tmp, mode);
          await replaceFile(tmp, target);
          /* the store's file has the person's for a second name now */
          if (from.stored && how === 'link' && !share) await repo.media.note(media.sha256, 'link');
          /* what was set aside may be the only bytes there are: whoever set it aside puts it back */
        } finally { if (!from.aside) await rm(tmp, { force: true }).catch(() => {}); }
      }
      const st = await repo.hashes.stat(rel);
      if (st) repo.hashes.know(rel, st, media ? { sha256: media.sha256 } : { blob: entry.oid });
      written.push(rel);
    } catch (e) {
      const { code, message } = /** @type {NodeJS.ErrnoException} */ (e);
      if (e instanceof HistoryError || STOPS.has(code ?? '')) throw e;
      failed.push({ path: rel, error: message });
    }
    return true;
  }

  /** Where the bytes of a media file are. @returns {Promise<{ path: string, stored?: boolean, aside?: boolean } | null>} */
  async function sourceOf(/** @type {{ sha256: string, size: number }} */ media, /** @type {string} */ rel) {
    const set = aside.get(media.sha256);
    if (set) { aside.delete(media.sha256); return { path: set, aside: true }; }
    if (await repo.media.sound(media, { exact: !share })) return { path: repo.media.path(media.sha256), stored: true };
    for (const other of [repo, ...also]) {
      for (const name of other.hashes.withSha256(media.sha256)) {
        if (other === repo && name === rel) continue;
        const st = await other.hashes.stat(name);
        if (st && Number(st.size) === media.size && await other.hashes.sha256(name, st) === media.sha256) return { path: await realpath(sourcePath(other.root, name)) };
      }
    }
    return null;
  }
}

/**
 * Whether the folder's file at `rel` is surely in the history as `entry`: it can go, or be written over, and come back.
 * @param {Repo} repo @param {string} rel @param {Entry | undefined} entry
 */
async function surelyKept(repo, rel, entry) {
  const look = await lookAt(repo, rel);
  if (!entry || !(await holds(repo, rel, look, entry))) return false;
  if (entry.place) return true;
  if (!entry.media) return (await repo.store.read(entry.oid))?.type === 'blob';
  /* a second name of this very file */
  const stored = await stat(repo.media.path(entry.media.sha256), { bigint: true }).catch(() => null);
  if (stored && look.st && stored.ino === look.st.ino && stored.dev === look.st.dev) return true;
  return repo.media.sound(entry.media, { exact: true });
}

/**
 * Take files out of the folder, on the way to a version that does not have them: what the history surely holds (`held`:
 * the version the folder is now) is removed, anything else goes to the trash (`trash`: false when it would not take it).
 * A link to something elsewhere goes, never what it leads to; and what is in a folder linked from elsewhere stays. The
 * folders left empty go too.
 * @param {Repo} repo @param {Iterable<string>} paths @param {Version | null} held @param {(rel: string) => Promise<boolean>} trash
 */
export async function removeFiles(repo, paths, held, trash) {
  repo.ways.clear();
  /** @type {string[]} */
  const gone = [];
  /** @type {Failed[]} */
  const failed = [];
  for (const rel of paths) {
    if (!safePath(rel)) continue;
    const at = join(repo.root, rel);
    const link = await linkOn(repo, rel);
    if (link?.listed) {
      if (link.name === rel) changeMediaReferences(repo.root, (entries) => entries.filter((e) => e.name !== rel));
      continue;
    }
    if (link && !link.inside && link.name !== rel) continue;
    const info = await lstat(at).catch(() => null);
    if (!info || info.isDirectory()) continue;
    try {
      if (info.isSymbolicLink() || await surelyKept(repo, rel, held?.get(rel))) { await tellGone(at); await removeFile(at, { force: true }); }
      else if (!(await trash(rel))) continue;
      gone.push(rel);
    } catch (e) {
      const { code, message } = /** @type {NodeJS.ErrnoException} */ (e);
      if (STOPS.has(code ?? '')) throw e;
      failed.push({ path: rel, error: message });
    }
  }
  repo.ways.clear();
  await dropEmpty(repo, gone);
  return failed;
}

/** What a system leaves in a folder by itself: one that holds nothing else is empty. */
const LEFT_BY_SYSTEM = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);

/** Take away the folders that files which are gone (`paths`) left empty. @param {Repo} repo @param {Iterable<string>} paths */
export async function dropEmpty(repo, paths) {
  const dirs = new Set([...paths].map((rel) => dirname(join(repo.root, rel))));
  for (let dir of [...dirs].sort((a, b) => b.length - a.length)) {
    while (dir !== repo.root && within(repo.root, dir)) {
      const names = await readdir(dir).catch(() => null);
      if (!names || names.some((name) => !LEFT_BY_SYSTEM.has(name))) break;
      for (const name of names) await rm(join(dir, name), { force: true }).catch(() => {});
      try { await rmdir(dir); } catch { break; }
      dir = dirname(dir);
    }
  }
}

/**
 * What `writeFiles` asks before it writes over a file: what is there is in the history (`held`), or it goes to the trash
 * first.
 * @param {Repo} repo @param {Version | null} held @param {(rel: string) => Promise<boolean>} trash @returns {(rel: string) => Promise<boolean>}
 */
export const keptOrTrashed = (repo, held, trash) => async (rel) => {
  const info = await lstat(join(repo.root, rel)).catch(() => null);
  if (!info || info.isSymbolicLink() || info.isDirectory() || await surelyKept(repo, rel, held?.get(rel))) return true;
  return trash(rel);
};

/** Larger than this, a text file is not read to be shown, compared or merged. */
const TEXT_MAX = 32 << 20;
const CODE = /\.(html?|svg|css|[cm]?js|json|md|txt|vtt|srt)$/i;

/** @type {Map<string, string>} the text of files read, by blob (a blob never changes) */
const texts = new Map();

/** The text of a version's file, or null: media, or one that cannot be read. @param {Repo} repo @param {string} path @param {Entry | undefined} entry */
export async function textOf(repo, path, entry) {
  if (!entry || entry.place) return null;
  const known = texts.get(entry.oid);
  if (known != null) return known;
  /** @type {Buffer | null | undefined} */
  let bytes = null;
  if (!entry.media) bytes = (await readBlobs(repo, [entry.oid])).get(entry.oid);
  /* a page or a film over BIG is kept outside git, and is text all the same */
  else if (CODE.test(path) && entry.media.size <= TEXT_MAX && await repo.media.has(entry.media)) bytes = await readFile(repo.media.path(entry.media.sha256)).catch(() => null);
  if (!bytes) return null;
  if (texts.size > 2000) texts.clear();
  const text = bytes.toString('utf8');
  texts.set(entry.oid, text);
  return text;
}

/**
 * A version as a view of its files (history-view.mjs FolderView, what the film library's closure reads): its files,
 * their sizes, the text of its code. `under`, when given, answers for what the version does not hold (the folder, for
 * files history never had).
 * @param {Repo} repo @param {Version} version @param {import('./history-view.mjs').FolderView} [under]
 * @returns {import('./history-view.mjs').FolderView}
 */
export function versionView(repo, version, under) {
  /** @type {Map<string, string[]> | null} */
  let dirs = null;
  return {
    async size(path) {
      const e = version.get(path);
      if (e) return e.media?.size ?? e.size ?? 0;
      return under ? under.size(path) : null;
    },
    async list(dir) {
      if (!dirs) {
        dirs = new Map();
        for (const path of version.keys()) {
          const slash = path.lastIndexOf('/');
          const d = slash < 0 ? '' : path.slice(0, slash);
          const names = dirs.get(d);
          if (names) names.push(path.slice(slash + 1)); else dirs.set(d, [path.slice(slash + 1)]);
        }
      }
      const own = dirs.get(dir) ?? null;
      const other = under ? await under.list(dir) : null;
      if (!own) return other;
      return other ? [...new Set([...own, ...other])] : own;
    },
    async text(path) {
      const e = version.get(path);
      return e ? textOf(repo, path, e) : under ? under.text(path) : null;
    },
  };
}
