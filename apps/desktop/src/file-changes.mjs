/**
 * What a turn changed in the project's files, as a coding agent's app shows it: each file added, removed or changed,
 * with its lines added and removed and the changed lines themselves. The folder is read as the turn starts and again
 * as it settles, so it is the same for any agent and counts whatever wrote the files meanwhile.
 *
 * Text files (by their extension, up to TEXT_MAX) are kept whole at the start and compared line by line at the end.
 * Any other file (media, a large file) is compared by its size and time only, and says no lines. Studio's own folder
 * (.openfilm), hidden folders and node_modules are not read, apart from what plugins keep there as their state (the
 * files their manifests open there: the canvas's boards), when asked (`kept`).
 *
 * A turn can be undone: as it settles, how each file it changed was as it began is handed to Studio (turnBefore), which
 * keeps it in the project's history (packages/openfilm studio/server/history-turns.mjs) and undoes it whenever, any
 * turn, keeping what changed since. A file a plugin opens (its manifest's `opens`: film.html, a board) is kept whole
 * whatever its size (up to MARK_MAX), since it is the project's own; any other text from what was kept of it, any other file from a hard link to it made as the turn began
 * (`hold`, in Studio's folder, where Studio reads it: no space taken, and the content outlives a delete; a disk
 * without hard links has none).
 *
 * Reads no Electron module, so `node --test` can use it.
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { link, lstat, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { structuredPatch } from 'diff';
import { PROJECT_DIR, namesPath, projectMarks, projectState } from 'openfilm/kernel/project-folder';

const TEXT = /\.(html?|css|[cm]?js|jsx|tsx?|json|md|txt|srt|vtt|svg|xml|ya?ml|toml|py|sh|csv)$/i;
const SKIP = new Set(['node_modules']);
/** a text file larger than this is compared as any other file */
const TEXT_MAX = 1024 * 1024;
/** past these the reading stops: what was read is still compared, and the list says it is cut */
const FILES_MAX = 5000;
const KEEP_MAX = 48 * 1024 * 1024;
const DEPTH_MAX = 8;
/** how many changed lines are kept for each file, and for the whole turn */
const LINES_MAX = 400;
const TURN_LINES_MAX = 2000;
/** a diff that takes longer than this gives up: the file says it changed, with no lines */
const DIFF_MS = 1500;
/** how large a file a plugin opens (the film, a board) is kept whole to put back */
const MARK_MAX = 32 * 1024 * 1024;
/** Replay is optional. Do not delay even the first send to stream a whole video project. */
const HANDOFF_BYTES = 32 * 1024 * 1024;

/** Where a turn's links to the files as it began are kept (`hold`): null for an id that names no folder. Studio reads
    them there by the same name (history-turns.mjs turnHold). */
export const holdDir = (/** @type {string} */ root, /** @type {unknown} */ turnId) => (
  typeof turnId === 'string' && /^[\w:-]{1,120}$/.test(turnId) ? join(root, PROJECT_DIR, 'cache', 'turn-files', turnId.replace(/:/g, '-')) : null
);

/** Let go of a turn's links (`hold`): a file the turn removed is gone for good then. */
export const dropHold = (/** @type {string | null} */ hold) => (hold ? rm(hold, { recursive: true, force: true }).catch(() => {}) : Promise.resolve());

/**
 * @typedef {{ size: number, mtimeMs: number, text?: string, held?: true }} Seen
 * @typedef {{ files: Map<string, Seen>, cut: boolean, kept?: true, unreadable?: Set<string> }} Snapshot
 * @typedef {{ oldStart: number, oldLines: number, newStart: number, newLines: number, lines: string[] }} Hunk
 * @typedef {{ path: string, change: 'added' | 'removed' | 'changed', added?: number, removed?: number,
 *   hunks?: Hunk[], cut?: boolean }} FileChange
 */

/**
 * The project's files now: each one's size and time, and a text file's text. With `hold`, each other file is linked
 * there too (`held`), to be put back if it goes. `kept`: what plugins keep of the project in Studio's folder too.
 * @param {string} root @param {{ hold?: string | null, kept?: boolean, signal?: AbortSignal }} [opts]
 */
export async function snapshot(root, { hold = null, kept: withKept = false, signal } = {}) {
  /* the files plugins open (their marks: film.html, a board), kept whole */
  const marks = new Set(projectMarks());
  /** @type {Map<string, Seen>} */
  const files = new Map();
  // A path lost mid-scan is unsafe to replay or undo. Still keep the rest of the turn undoable.
  const unreadable = new Set();
  let kept = 0;
  let cut = false;
  const walk = async (dir, depth) => {
    signal?.throwIfAborted();
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { unreadable.add(relative(root, dir).split(sep).join('/')); return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      signal?.throwIfAborted();
      if (files.size + unreadable.size >= FILES_MAX) { cut = true; return; }
      if (entry.name.startsWith('.') || SKIP.has(entry.name)) continue;
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (depth < DEPTH_MAX) await walk(abs, depth + 1);
        else cut = true;
        continue;
      }
      if (!entry.isFile()) continue;
      const path = relative(root, abs).split(sep).join('/');
      let info;
      try { info = await stat(abs); } catch { unreadable.add(path); continue; }
      /** @type {Seen} */
      const seen = { size: info.size, mtimeMs: info.mtimeMs };
      if (marks.has(path) ? info.size <= MARK_MAX : TEXT.test(entry.name) && info.size <= TEXT_MAX && kept + info.size <= KEEP_MAX) {
        try { seen.text = await readFile(abs, { encoding: 'utf8', signal }); kept += info.size; }
        catch { unreadable.add(path); continue; }
      }
      if (hold && seen.text == null) {
        const to = join(hold, ...path.split('/'));
        try { await mkdir(dirname(to), { recursive: true }); await link(abs, to); seen.held = true; } catch { /* no hard links here */ }
      }
      files.set(path, seen);
    }
  };
  await walk(root, 0);
  signal?.throwIfAborted();
  /* What plugins keep as their state in Studio's folder (the files they open there: the canvas's boards, projectState)
     is the project's content too: those files alone, never caches, credentials or logs. Text snapshots, so a rewrite in place
     can be undone without a hard link to the same file. A link out of the folder is not followed. */
  if (withKept) {
    const own = await lstat(join(root, PROJECT_DIR)).catch((e) => { if (e.code !== 'ENOENT') cut = true; return null; });
    if (own && !own.isDirectory()) cut = true;
    /** @type {string[]} */
    const paths = [];
    for (const pattern of own?.isDirectory() ? projectState() : []) {
      const at = pattern.lastIndexOf('/');
      const folder = pattern.slice(0, at), name = pattern.slice(at + 1);
      if (/[*?]/.test(folder)) continue;
      if (!/[*?]/.test(name)) { paths.push(pattern); continue; }
      const dirInfo = await lstat(join(root, ...folder.split('/'))).catch((e) => { if (e.code !== 'ENOENT') cut = true; return null; });
      if (!dirInfo) continue;
      if (!dirInfo.isDirectory()) { cut = true; continue; }
      const entries = await readdir(join(root, ...folder.split('/')), { withFileTypes: true }).catch(() => { cut = true; return []; });
      for (const e of entries) if (e.isFile() && namesPath(pattern, `${folder}/${e.name}`)) paths.push(`${folder}/${e.name}`);
    }
    for (const path of paths) {
      signal?.throwIfAborted();
      const abs = join(root, ...path.split('/'));
      let info;
      try { info = await lstat(abs); } catch (e) { if (e.code !== 'ENOENT') cut = true; continue; }
      if (!info.isFile()) { cut = true; continue; }
      if (files.size >= FILES_MAX || info.size > MARK_MAX || kept + info.size > KEEP_MAX) { cut = true; continue; }
      try {
        const text = await readFile(abs, { encoding: 'utf8', signal });
        files.set(path, { size: info.size, mtimeMs: info.mtimeMs, text });
        kept += info.size;
      } catch { cut = true; }
    }
  }
  signal?.throwIfAborted();
  return { files, cut, ...(withKept ? { kept: true } : {}), ...(unreadable.size ? { unreadable } : {}) };
}

async function readMedia(abs, size, hash, signal) {
  signal?.throwIfAborted();
  // Open empty files too. An unreadable path cannot certify replay.
  const stream = createReadStream(abs, { highWaterMark: 256 * 1024, end: Math.max(0, size - 1), signal });
  for await (const chunk of stream) hash.update(chunk);
  return stream.bytesRead === size;
}

/** Extra evidence only for replaying a video handoff. A hard link sees in-place writes too, so hash
    the bytes while they are current. Never use this comparison for history, attribution or undo. */
export async function handoffDigest(root, taken, signal) {
  if (taken?.cut !== false || taken.unreadable?.size || signal?.aborted) return null;
  // Check the aggregate before opening the first media file. Never substitute a partial digest.
  let remaining = HANDOFF_BYTES;
  for (const { size } of taken.files.values()) {
    if (!Number.isSafeInteger(size) || size < 0 || size > remaining) return null;
    remaining -= size;
  }
  const hash = createHash('sha256');
  const media = new Map();
  try {
    for (const [path, file] of taken.files) {
      signal?.throwIfAborted();
      hash.update(JSON.stringify([path, file.size, file.text == null ? file.mtimeMs : null]));
      if (file.text != null) {
        if (file.text.includes('\uFFFD')) return null; // decoding may have lost bytes
        hash.update(file.text);
        continue;
      }
      const abs = join(root, path);
      const start = await lstat(abs, { bigint: true });
      if (!start.isFile() || start.size !== BigInt(file.size)) return null;
      const prefix = hash.copy();
      if (!await readMedia(abs, file.size, hash, signal)) return null;
      media.set(path, { start, prefix, digest: hash.copy().digest('hex') });
    }
    // Recheck text and membership even in projects with no local media. A snapshot link
    // can change ctime without changing bytes, so allow one bounded reread of affected media.
    for (let pass = 0; pass < 2; pass++) {
      const last = await snapshot(root, { kept: taken.kept, signal });
      if (last.cut || last.unreadable?.size || last.files.size !== taken.files.size) return null;
      let reread = false;
      for (const [path, file] of last.files) {
        signal?.throwIfAborted();
        const first = taken.files.get(path);
        if (!first || file.text !== first.text) return null;
        const entry = media.get(path);
        if (!entry) continue;
        const { start } = entry;
        const abs = join(root, path);
        const end = await lstat(abs, { bigint: true });
        if (start.dev !== end.dev || start.ino !== end.ino || start.mode !== end.mode ||
          start.mtimeNs !== end.mtimeNs || start.size !== end.size || file.mtimeMs !== first.mtimeMs) return null;
        if (start.ctimeNs === end.ctimeNs && start.nlink === end.nlink) continue;
        if (pass || file.size > remaining) return null;
        remaining -= file.size;
        if (!await readMedia(abs, file.size, entry.prefix, signal) || entry.prefix.digest('hex') !== entry.digest) return null;
        entry.start = end;
        reread = true;
      }
      if (!reread) break;
    }
    return signal?.aborted ? null : hash.digest('hex');
  } catch { return null; }
}

/** A text's lines that changed, in hunks with three lines around each, or null when the diff gave up. */
function hunksOf(path, before, after) {
  const patch = structuredPatch(path, path, before, after, undefined, undefined, { context: 3, timeout: DIFF_MS });
  return patch ? patch.hunks.map(({ oldStart, oldLines, newStart, newLines, lines }) => ({ oldStart, oldLines, newStart, newLines, lines })) : null;
}

/** Keeps the first `max` lines of hunks, the rest dropped: → [the hunks kept, whether any were dropped]. */
function clip(hunks, max) {
  const out = [];
  let left = max;
  for (const hunk of hunks) {
    if (left <= 0) return [out, true];
    if (hunk.lines.length <= left) { out.push(hunk); left -= hunk.lines.length; continue; }
    out.push({ ...hunk, lines: hunk.lines.slice(0, left) });
    return [out, true];
  }
  return [out, false];
}

/**
 * Files added, removed and changed, in path order. Scan limits set `cut`. A transient read failure
 * excludes only the affected subtree from undo, but disqualifies the whole project from replay.
 *
 * @param {string} root
 * @param {Snapshot} before
 * @param {string} [expectedDigest] Only a failed handoff with no progress asks for a byte comparison.
 * @param {AbortSignal} [signal] Cancels only the extra handoff verification, never the normal turn history.
 * @returns {Promise<{ files: FileChange[], cut: boolean, projectUnchanged?: boolean }>}
 */
export async function changes(root, before, expectedDigest, signal) {
  const after = await snapshot(root, { kept: before.kept });
  const paths = [...new Set([...before.files.keys(), ...after.files.keys()])].sort();
  const unreadable = new Set([...(before.unreadable ?? []), ...(after.unreadable ?? [])]);
  const uncertain = (path) => {
    while (path && !unreadable.has(path)) path = path.slice(0, Math.max(0, path.lastIndexOf('/')));
    return unreadable.has(path);
  };
  /** @type {FileChange[]} */
  const out = [];
  let lines = TURN_LINES_MAX;
  for (const path of paths) {
    if (unreadable.size && uncertain(path)) continue;
    const was = before.files.get(path);
    const now = after.files.get(path);
    if (was && now) {
      if (was.text != null && now.text != null) { if (was.text === now.text) continue; }
      else if (was.size === now.size && was.mtimeMs === now.mtimeMs) continue;
    }
    const change = !was ? 'added' : !now ? 'removed' : 'changed';
    /* lines only when both ends are text (or one end is no file at all) */
    const from = was ? was.text : '';
    const to = now ? now.text : '';
    if (from == null || to == null) { out.push({ path, change }); continue; }
    const hunks = hunksOf(path, from, to);
    if (!hunks) { out.push({ path, change }); continue; }
    let added = 0;
    let removed = 0;
    for (const hunk of hunks) for (const line of hunk.lines) { if (line[0] === '+') added += 1; else if (line[0] === '-') removed += 1; }
    if (!added && !removed && change === 'changed') continue;
    const [kept, dropped] = clip(hunks, Math.min(LINES_MAX, lines));
    lines -= kept.reduce((n, hunk) => n + hunk.lines.length, 0);
    out.push({ path, change, added, removed, hunks: kept, ...(dropped ? { cut: true } : {}) });
  }
  const cut = before.cut !== false || after.cut !== false;
  if (expectedDigest && !cut && !unreadable.size && !out.length) {
    return { files: out, cut, projectUnchanged: await handoffDigest(root, after, signal) === expectedDigest };
  }
  return { files: out, cut };
}

/**
 * A turn's changes as they are its own: Studio kept each of its files with what others wrote meanwhile taken out
 * (history-turns.mjs keepTurn `own`: 'none', a file only others changed, left out; 'part', the text the turn's
 * changes alone leave), so the chat shows the turn's lines and nobody else's. `before`: the folder as the turn found it.
 * @param {{ files: FileChange[], cut: boolean }} found @param {unknown} own @param {Snapshot} before
 * @returns {{ files: FileChange[], cut: boolean }}
 */
export function ownChanges(found, own, before) {
  if (!Array.isArray(own) || !own.length) return found;
  const said = new Map(own.filter((o) => o && typeof o.path === 'string').map((o) => [o.path, o]));
  /** @type {FileChange[]} */
  const files = [];
  for (const file of found.files) {
    const o = said.get(file.path);
    if (o?.as === 'none') continue;
    if (o?.as !== 'part' || typeof o.text !== 'string') { files.push(file); continue; }
    const was = before.files.get(file.path);
    const from = was ? was.text : '';
    if (from == null) { files.push(file); continue; }
    if (from === o.text) continue;
    const hunks = hunksOf(file.path, from, o.text);
    if (!hunks) { files.push({ path: file.path, change: was ? 'changed' : 'added' }); continue; }
    let added = 0;
    let removed = 0;
    for (const hunk of hunks) for (const line of hunk.lines) { if (line[0] === '+') added += 1; else if (line[0] === '-') removed += 1; }
    const [kept, dropped] = clip(hunks, LINES_MAX);
    files.push({ path: file.path, change: was ? 'changed' : 'added', added, removed, hunks: kept, ...(dropped ? { cut: true } : {}) });
  }
  return { ...found, files };
}

/**
 * How each file a turn changed (`files`, from changes) was as it began, as Studio keeps a turn (history-turns.mjs
 * TurnFile): a text it kept, written into the turn's `hold` at the file's path for Studio to read (`text`); a file
 * linked there as it began (`held`, with its size and time then: a file written over in its place has its link hold
 * the new content, which Studio sees by those); none for a file the turn made; `lost` for one not kept.
 * @param {Snapshot} before @param {string | null} hold @param {FileChange[]} files
 * @returns {Promise<{ path: string, before: { kind: 'text' } | { kind: 'held', size: number, mtimeMs: number } | { kind: 'lost' } | null }[]>}
 */
export async function turnBefore(before, hold, files) {
  const out = [];
  for (const { path } of files) {
    const was = before.files.get(path);
    if (!was) { out.push({ path, before: null }); continue; }
    if (was.text != null && hold) {
      const to = join(hold, ...path.split('/'));
      try {
        await mkdir(dirname(to), { recursive: true });
        await writeFile(to, was.text);
        out.push({ path, before: { kind: 'text' } });
      } catch { out.push({ path, before: { kind: 'lost' } }); }
      continue;
    }
    out.push({ path, before: was.held && hold ? { kind: 'held', size: was.size, mtimeMs: was.mtimeMs } : { kind: 'lost' } });
  }
  return out;
}
