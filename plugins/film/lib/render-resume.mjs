// A render that stops on its own (an error, a crash, the computer asleep or out of power) keeps the chunks it finished,
// and the next render of the same file with the same settings draws only the rest. A chunk is a few seconds of the
// film, written under another name and renamed once it is whole, so a chunk that is there is complete. The chunks
// are kept with what they were drawn from: the settings, and each file the film's pages asked for as it was when
// asked; a render whose settings differ, or that finds one of those files changed or gone, starts again clean.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { HEADLESS_RASTER_VERSION } from 'openfilm/engine';
import { hash } from 'openfilm/kernel/media-tools';

/* the openfilm package's version: a render of another OpenFilm starts again clean */
const VERSION = JSON.parse(readFileSync(new URL(import.meta.resolve('openfilm/package.json')), 'utf8')).version;

/** Seconds of the film in a chunk at most: what a stopped render loses, for each browser drawing it. */
export const CHUNK_SECONDS = 10;

/** A graceful Studio shutdown can keep verified chunks for a resubmission to the same output. */
export const STUDIO_SHUTDOWN = 'studio-shutdown';

/** Drain each batch before cleanup can remove files held by ffprobe. A page
 * can begin using external media or lose its color transform during a check.
 * Ask before opening each file and again after all the asynchronous work,
 * before any stream hash or progress is committed to this render.
 * @template T, R
 * @param {T[]} chunks @param {number} lanes
 * @param {(chunk:T) => Promise<R>} check
 * @param {{ready?: (chunk:T) => boolean, signal?:AbortSignal}} [options] */
export async function checkedParts(chunks, lanes, check, { ready, signal } = {}) {
  if (!Number.isInteger(lanes) || lanes < 1) throw new RangeError('Invalid verification concurrency');
  const verified = [];
  for (let i = 0; i < chunks.length;) {
    signal?.throwIfAborted();
    const batch = [];
    while (i < chunks.length && batch.length < lanes) {
      const chunk = chunks[i++];
      if (!ready || ready(chunk)) batch.push(chunk);
    }
    if (!batch.length) break;
    const results = await Promise.allSettled(batch.map(async chunk => check(chunk)));
    signal?.throwIfAborted();
    for (const [index, result] of results.entries()) {
      const chunk = batch[index];
      if (result.status === 'rejected') {
        if (ready && !ready(chunk)) continue;
        throw result.reason;
      }
      verified.push({ chunk, result: result.value });
    }
  }
  return ready ? verified.filter(({ chunk }) => ready(chunk)) : verified;
}

/** A film is cut in at least this many chunks (none shorter than a second), so the browsers sharing a short one each
 * have their share to draw. The cut depends on the frames alone, never on how many browsers draw them: a render resumed
 * with fewer browsers (less memory free than before) finds the chunks it left. Composing (compose.mjs) does weigh how
 * many would draw a film, so a render resumed plans for as many as the one that stopped (`plannedFor`). */
const CHUNKS = 16;
/** A stopped render's chunks wait this long to be resumed; a later render in the project then removes them. */
const KEPT_DAYS = 14;
/** Files up to this size are known by what is in them (a film.html saved again unchanged is the same film); larger ones
 * (the footage) by their size, nanosecond time, inode and change time: an atomic replacement keeps the old size
 * and date, but not those. */
const READ_UP_TO = 2 ** 20;
const MANIFEST = 'resume.json';
const OWNER = 'owner';
const CHUNK_STAMPS = 'chunks.log';

/** Identity of a finalized checkpoint on the destination volume. A same-size rewrite can restore mtime, but changes ctime. */
function chunkStamp(/** @type {string} */ path) {
  try {
    const s = statSync(path, { bigint: true });
    if (s.isFile() && s.size > 0n && s.ino && s.ctimeNs) return `${s.dev}:${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}`;
  } catch { /* missing or unreadable: redraw */ }
  return null;
}

/** Folders a render in this process is drawing into now: a second render of the same file draws apart. */
const held = new Set();

/** Size the browser queue for the frames the browsers have to draw, independent of the workers available now.
 * @param {number} frames @param {number} fps @param {number} [least] */
export function chunkFrames(frames, fps, least = 1) {
  const second = Math.max(1, Math.round(fps));
  return Math.min(Math.max(CHUNK_SECONDS, least) * second, Math.max(least * second, Math.ceil(frames / CHUNKS / second) * second));
}

/**
 * Frames [f0, f1) in chunks of a second to `CHUNK_SECONDS`, the last one shorter. A chunk is a whole number of seconds
 * (`round(fps)` frames each: 30 at 29.97, 24 at 23.976), so its length is whole milliseconds and the seams between
 * chunks stay on the frame grid: a chunk of 38 frames at 30 fps (1.2667 s) would lose up to a millisecond at each.
 * `least`: seconds a chunk is at least (an encode held to a bitrate settles in a few), the last one joining the one
 * before it when it would be shorter.
 * @param {number} f0 @param {number} f1 @param {number} fps @param {number} [least]
 */
export function chunksOf(f0, f1, fps, least = 1) {
  const second = Math.max(1, Math.round(fps));
  const size = chunkFrames(f1 - f0, fps, least);
  const chunks = [];
  for (let a = f0; a < f1; a += size) chunks.push({ a, b: Math.min(f1, a + size) });
  const last = chunks.at(-1);
  if (least > 1 && chunks.length > 1 && last && last.b - last.a < least * second) chunks[chunks.length - 2].b = /** @type {{ b: number }} */ (chunks.pop()).b;
  return chunks;
}

/**
 * Align neighboring rate-control windows with already validated composition runs. Preserve the number of encoders,
 * the minimum VBV duration, and the existing maximum window size including a short tail.
 * @param {{a:number, b:number}[]} windows @param {{a:number, b:number, composed:boolean}[]} runs
 * @param {number} fps @param {number} least
 */
export function alignRateWindows(windows, runs, fps, least) {
  // With more than two windows, maximizing native frames locally can serialize a long render:
  // the page queue finishes early while composition is still busy. Preserve its original split.
  if (windows.length !== 2) return windows;
  const [left, right] = windows;
  const second = Math.max(1, Math.round(fps));
  const min = least * second;
  const max = Math.max(CHUNK_SECONDS * second, min) + min - 1;
  const first = runs.find(r => r.b > left.a);
  const last = runs.find(r => r.b >= right.b);
  const leftEnd = first?.composed && first.a <= left.a ? first.b : left.a;
  const rightStart = last?.composed && last.b >= right.b ? last.a : right.b;
  const lower = Math.max(left.a + min, right.b - max);
  const upper = Math.min(right.b - min, left.a + max);
  if (lower > upper) return windows;
  const composed = (/** @type {number} */ at) => (at <= leftEnd ? at - left.a : 0) + (at >= rightStart ? right.b - at : 0);
  const original = left.b;
  let best = original;
  for (const edge of [leftEnd, rightStart]) {
    const at = Math.max(lower, Math.min(edge, upper));
    const gain = composed(at) - composed(best);
    if (gain > 0 || (gain === 0 && Math.abs(at - original) < Math.abs(best - original))) best = at;
  }
  left.b = right.a = best;
  return windows;
}

/** A render's settings as kept with its chunks, with the OpenFilm that drew them (another may draw differently). @param {Record<string, unknown>} settings */
export const settingsOf = (settings) => JSON.stringify({ openfilm: VERSION, ...settings, ...(HEADLESS_RASTER_VERSION ? { raster: HEADLESS_RASTER_VERSION } : {}) });

/** The folder a render of `out` keeps its chunks in, beside the project's other renders. @param {string} renderDir @param {string} out */
export const chunkFolder = (renderDir, out) => join(renderDir, `.chunks-${hash(Buffer.from(resolve(out)))}`);

/**
 * How many browsers the render that left chunks of `out` was planned for; null when none did, or one of another film.
 * @param {string} renderDir @param {string} out @param {string} [film] what the settings of a render of this film say
 */
export function plannedFor(renderDir, out, film = '') {
  try {
    const { settings, browsers } = JSON.parse(readFileSync(join(chunkFolder(renderDir, out), MANIFEST), 'utf8'));
    return Number.isInteger(browsers) && browsers > 0 && settings.includes(film) ? browsers : null;
  } catch { return null; }
}

/** What a file is now: its content's hash when small, else its size and time; '' when it is gone. @param {string} file */
export function signature(file) {
  try {
    const stat = statSync(file, { bigint: true });
    if (!stat.isFile()) return '';
    return stat.size <= READ_UP_TO ? createHash('sha1').update(readFileSync(file)).digest('hex')
      : `${stat.size}:${stat.mtimeNs}:${stat.ino}:${stat.ctimeNs}`;
  } catch {
    return '';
  }
}

/** Whether the process `pid` still runs. @param {number} pid */
function running(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (e) { return /** @type {{ code?: string }} */ (e).code === 'EPERM'; }
}

/** The process drawing into `folder` now, other than this render: null when none. @param {string} folder */
function ownerOf(folder) {
  let pid = NaN;
  try { pid = Number(readFileSync(join(folder, OWNER), 'utf8')); } catch { /* none */ }
  if (held.has(folder)) return process.pid;
  return pid !== process.pid && running(pid) ? pid : null;
}

/** How long a file that was held for a whole wait already is tried again, in ms. */
const MOMENT = 500;

/** The errors of a file another process still holds. */
const HELD = new Set(['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY']);

/**
 * `act` done once the files it works on are let go: on Windows another program can hold a file a moment after it is
 * written (an encoder ended with its browser, a virus scanner, the search indexer, a program backing the folder up), and
 * removing it, or renaming it or onto it, is refused meanwhile (EBUSY, EPERM, EACCES). Tried again for `limit` ms.
 * @template T @param {() => T} act @param {{ limit?: number, every?: number }} [wait] how long and how often, in ms
 * @returns {Promise<T>}
 */
export async function whileHeld(act, { limit = 10_000, every = 100 } = {}) {
  const until = Date.now() + limit;
  for (;;) {
    try { return act(); }
    catch (e) {
      if (!HELD.has(/** @type {{ code?: string }} */ (e).code ?? '') || Date.now() >= until) throw e;
      await new Promise((resolve) => setTimeout(resolve, every));
    }
  }
}

/**
 * Remove `path` once it is let go (whileHeld).
 * @param {string} path @param {import('node:fs').RmOptions} options
 * @param {{ rm?: typeof rmSync, limit?: number, every?: number }} [wait] how long and how often, in ms
 */
export async function removeLetGo(path, options, { rm = rmSync, limit, every } = {}) {
  return whileHeld(() => rm(path, options), { limit, every });
}

/**
 * The chunks of other renders in `renderDir` no one will resume: those stopped more than `KEPT_DAYS` ago, and the
 * parts folders of renders from before chunks (`.parts-<pid>`) and the pages' pictures of composing (`.pages-<pid>-`,
 * compose.mjs: one held past its render on Windows), left by a process that is gone.
 * @param {string} renderDir @param {number} [now]
 */
export function sweep(renderDir, now = Date.now()) {
  let names = [];
  try { names = readdirSync(renderDir); } catch { return; }
  for (const name of names) {
    const folder = join(renderDir, name);
    const parts = /^\.(?:parts|pages)-(\d+)(-|$)/.exec(name);
    let old = false;
    if (parts) old = Number(parts[1]) !== process.pid && !running(Number(parts[1]));
    else if (name.startsWith('.chunks-') && ownerOf(folder) === null) {
      let at = 0;
      try { at = statSync(join(folder, MANIFEST)).mtimeMs; } catch { try { at = statSync(folder).mtimeMs; } catch { /* gone */ } }
      old = now - at > KEPT_DAYS * 864e5;
    }
    if (old) try { rmSync(folder, { recursive: true, force: true }); } catch { /* held: next time */ }
  }
}

/**
 * The chunks of a render of `out`. `kept`: the settings the chunks there were drawn with, when every file they were
 * drawn from is as it was (else null: nothing there is used). `start(settings, browsers)` uses them when the settings
 * are those, and empties the folder when not (`browsers`: `plannedFor`); `done(chunk)` says whether a chunk is there, whole; `file(chunk)` and
 * `drawing(chunk)` name it whole and while it is drawn; `finished(chunk, files)` notes the files its film asked for so
 * far, then renames a chunk drawn whole into place. `close(ok)`: a render that ended (or was cancelled) removes the
 * folder, one that stopped on its own keeps its whole chunks. When another render of the same file is drawing (`private`), this one draws in a
 * folder of its own, removed however it ends.
 *
 * Keeping chunks never stops a render: on Windows another program can hold the folder's files for a while (a virus
 * scanner, the search indexer, a program backing the folder up), and a rename refused for longer than `wait` leaves the
 * chunk where it was drawn, used from there, and the render goes on (2026-11-30: a 剪映 draft's every export failed with
 * "EBUSY: resource busy or locked, rename … resume.json.new -> … resume.json"). The manifest is then tried again for a
 * moment with each chunk that follows, and it and those chunks as the render stops: only what is held even then is not kept.
 * @param {string} renderDir @param {string} out @param {string} ext the chunks' container (`.mp4`)
 * @param {{ ephemeral?: boolean, canReuse?: () => boolean, rename?: (from: string, to: string) => void, wait?: { limit?: number, every?: number } }} [o] the rename
 *   (for tests), and how long and how often a held file is tried again
 */
export function chunkStore(renderDir, out, ext, { ephemeral = false, canReuse = () => true, rename = renameSync, wait } = {}) {
  if (!ephemeral) sweep(renderDir);
  const shared = chunkFolder(renderDir, out);
  const busy = ephemeral || ownerOf(shared) !== null;
  const folder = busy ? join(renderDir, `.parts-${process.pid}-${hash(Buffer.from(`${Date.now()}:${Math.random()}`))}`) : shared;
  mkdirSync(folder, { recursive: true });
  held.add(folder);
  if (!busy) writeFileSync(join(folder, OWNER), String(process.pid));

  /** @type {{ settings: string, files: Record<string, string> } | null} */
  let manifest = null;
  if (!busy) {
    try { manifest = JSON.parse(readFileSync(join(folder, MANIFEST), 'utf8')); } catch { /* none, or cut off */ }
    if (manifest && (typeof manifest.settings !== 'string' || !manifest.files || Object.entries(manifest.files).some(([file, was]) => signature(file) !== was))) manifest = null;
  }
  /** @type {Record<string, string>} */
  let files = manifest?.files ?? {};
  /** @type {Map<string, string> | null} */
  const stamps = process.platform === 'darwin' ? new Map() : null;
  if (manifest && stamps) {
    try {
      for (const line of readFileSync(join(folder, CHUNK_STAMPS), 'utf8').split('\n')) {
        const [key, stamp] = line.split('\t');
        if (key && stamp) stamps.set(key, stamp);
      }
    } catch { /* older or incomplete checkpoint: redraw unrecorded chunks */ }
  }
  let settings = '';
  /** @type {number | undefined} */
  let browsers;
  /* the manifest could not be written: until it is, what this render draws is not kept for a later one, which could
     not know what it was drawn from */
  let unkept = false;
  /* nothing of this render is to be kept, whatever can be written */
  let discarded = false;
  /** @type {Map<string, string>} chunks drawn whole but left under the name they were drawn under (a program held them) */
  const left = new Map();
  const name = (/** @type {{ a: number, b: number }} */ c) => `chunk-${c.a}-${c.b}${ext}`;
  const drawing = (/** @type {{ a: number, b: number }} */ c) => join(folder, `drawing-${c.a}-${c.b}${ext}`);
  /** The manifest written whole (beside its name, then renamed onto it), one write after another. */
  let saving = Promise.resolve();
  const save = () => {
    saving = saving.then(async () => {
      if (busy || discarded) return;
      const file = join(folder, MANIFEST);
      /* refused for the whole wait before: tried for a moment, as one held for good would stop the render at every chunk */
      const how = unkept ? { ...wait, limit: Math.min(wait?.limit ?? MOMENT, MOMENT) } : wait;
      try {
        await whileHeld(() => writeFileSync(`${file}.new`, JSON.stringify({ settings, browsers, files })), how);
        await whileHeld(() => { if (!discarded) rename(`${file}.new`, file); }, how);
        unkept = discarded;
      } catch {
        unkept = true;
        /* none left to be read as this render's: the chunks already in place were drawn from what it said */
        for (const gone of [`${file}.new`, file]) try { rmSync(gone, { force: true }); } catch { /* still held */ }
      }
    });
    return saving;
  };
  /** A chunk drawn whole takes its name, and is noted as whole. @param {string} key @param {string} from */
  const place = (key, from) => {
    const path = join(folder, key);
    rename(from, path);
    if (!stamps || busy) return;
    const stamp = chunkStamp(path);
    if (!stamp) return;
    try {
      // Append after the rename. An interrupted append cannot register a partially written chunk.
      appendFileSync(join(folder, CHUNK_STAMPS), `\n${key}\t${stamp}\n`);
      stamps.set(key, stamp);
    } catch { /* usable in this run; unverified on resume */ }
  };
  /** As the render stops, what a program held before: the manifest, then the chunks left where they were drawn. */
  const recover = () => {
    const file = join(folder, MANIFEST);
    for (const until = Date.now() + Math.min(wait?.limit ?? MOMENT, MOMENT); unkept;) {
      try {
        writeFileSync(`${file}.new`, JSON.stringify({ settings, browsers, files }));
        rename(`${file}.new`, file);
        unkept = false;
      } catch {
        if (Date.now() >= until) return;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait?.every ?? 100);
      }
    }
    for (const [key, from] of left) try { place(key, from); } catch { /* still held: drawn again */ }
  };
  /** Everything in the folder but who owns it. */
  const empty = async () => {
    for (const entry of readdirSync(folder)) if (entry !== OWNER) await removeLetGo(join(folder, entry), { recursive: true, force: true }, wait);
  };

  return {
    folder,
    private: busy,
    kept: manifest?.settings ?? null,
    /** @param {string} next @param {number} [planned] */
    async start(next, planned) {
      if (next !== manifest?.settings || busy) { await empty(); files = {}; stamps?.clear(); }
      /* a chunk cut off as it was drawn (the process ended): drawn again */
      else for (const entry of readdirSync(folder)) if (entry.startsWith('drawing-')) await removeLetGo(join(folder, entry), { force: true }, wait);
      manifest = null;
      settings = next;
      browsers = planned;
      await save();
    },
    /** @param {{ a: number, b: number }} c */
    done: (c) => {
      if (!canReuse()) return false;
      const key = name(c), path = join(folder, key);
      if (!stamps) return existsSync(path);
      const expected = stamps.get(key);
      return expected !== undefined && chunkStamp(path) === expected;
    },
    /** @param {{ a: number, b: number }} c */
    file: (c) => left.get(name(c)) ?? join(folder, name(c)),
    drawing,
    /** @param {{ a: number, b: number }} c @param {Map<string, string>} used */
    async finished(c, used) {
      // Outside inputs have no persistent identity. The finished part still belongs in this movie,
      // but a process killed before cleanup must never leave it registered for the next export.
      if (!canReuse()) {
        left.set(name(c), drawing(c));
        return;
      }
      /* the files it was drawn from first, then the chunk: a process ending between the two leaves no chunk whose
         files are not known. The manifest is written again only for a file it did not name yet (most chunks use the
         files the first ones did), and waited for either way: one being written may be the one naming this chunk's */
      let more = false;
      for (const [file, was] of used) if (!Object.hasOwn(files, file)) { files[file] = was; more = true; }
      if (more || unkept) save();
      await saving;
      const from = drawing(c);
      if (!unkept) {
        try {
          await whileHeld(() => place(name(c), from), wait);
          return;
        } catch { /* held: used where it was drawn */ }
      }
      left.set(name(c), from);
    },
    discard() {
      discarded = true;
      unkept = true;
      if (!busy) try { rmSync(join(folder, MANIFEST), { force: true }); } catch { /* close also removes it */ }
    },
    /** @param {boolean} ok */
    close(ok) {
      held.delete(folder);
      /* what is left behind is never told in place of how the render ended: Windows lets go of a file a moment after
         ffmpeg exits, and later still after one that failed */
      if (!ok && !busy && !discarded && canReuse()) recover();
      try {
        if (ok || busy || unkept) rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
        else {
          for (const entry of readdirSync(folder)) if (entry.startsWith('drawing-')) rmSync(join(folder, entry), { recursive: true, force: true, maxRetries: 5 });
          rmSync(join(folder, OWNER), { force: true });
        }
      } catch { /* left: removed or used by a later render */ }
    },
  };
}
