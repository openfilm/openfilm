// @ts-check
/**
 * The files of the models that run on this computer (Settings → Services → Local services): each model a list of files of
 * the published library, with their size and sha256, fetched together into the library's cache for every OpenFilm
 * here (studio/server/library.mjs fetchLibrary), checked, and kept until the person removes them.
 *
 *   library/local-models.json   { models: [{ id, files: [{ path, bytes, sha256 }] }] }, a runtime file shared by
 *                               several listed with each
 *
 * Beside a model's files, in the cache's models/ folder: `<id>.json` while its fetch runs (`{ pid, at }`) or after it
 * failed (`{ failed, error }`), `<id>.<digest>.ok` once every file checked, and `<id>.off` while it is turned off (kept, not
 * used, and never fetched by itself). A fetch runs in a process of its own (`node src/local-models.mjs fetch <id>`),
 * so it outlives the request that began it.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { builtInRoot, fetchLibrary, libraryCache, libraryFile, libraryProblem } from '../studio/server/library.mjs';
import { nodeProgram } from './node-program.mjs';

/** @typedef {{ path: string, bytes: number, sha256: string }} ModelFile */
/** @typedef {{ id: string, files: ModelFile[] }} ModelEntry */

const readJson = (/** @type {string} */ name) => { try { return JSON.parse(readFileSync(join(builtInRoot(), name), 'utf8')); } catch { return null; } };

/** Every model listed. @returns {ModelEntry[]} */
export function modelEntries() {
  const listed = readJson('local-models.json');
  return Array.isArray(listed?.models) ? listed.models : [];
}

/** One model listed, by its id; null for none. */
export const modelEntry = (/** @type {string} */ id) => modelEntries().find((m) => m.id === id) ?? null;

const marks = () => join(libraryCache(), 'models');
/** Where what the fetching knows is kept: `{ pid, at }` while it runs, `{ failed, error }` after it failed. */
const stateFile = (/** @type {ModelEntry} */ m) => join(marks(), `${m.id}.json`);
/** The mark of a model whose every file was checked, named for what is listed of them. */
const okFile = (/** @type {ModelEntry} */ m) => join(marks(), `${m.id}.${createHash('sha256').update(m.files.map((f) => f.sha256).join()).digest('hex').slice(0, 12)}.ok`);
/** The mark of a model turned off, or removed: not used, and not fetched by itself. */
const offFile = (/** @type {ModelEntry} */ m) => join(marks(), `${m.id}.off`);

/** Whether every file of the model is part of this checkout's library (a source checkout's: it cannot be removed). */
export const modelBuiltIn = (/** @type {ModelEntry} */ m) => m.files.every((f) => libraryFile(f.path)?.startsWith(builtInRoot()));

/** Whether the model can run here: every file of it on this computer, and checked (or part of this checkout's library). */
export function modelReady(/** @type {ModelEntry} */ m) {
  const files = m.files.map((f) => libraryFile(f.path));
  if (files.some((f) => !f)) return false;
  return files.every((f) => f?.startsWith(builtInRoot())) || existsSync(okFile(m));
}

/** Where the model's file `path` is on this computer (it is ready). */
export const modelFile = (/** @type {string} */ path) => /** @type {string} */ (libraryFile(path));

/** Whether the model is to be used: not turned off. */
export const modelOn = (/** @type {ModelEntry} */ m) => !existsSync(offFile(m));

/** How long a failed fetch waits before it is tried by itself again. */
const RETRY_MS = 60 * 60_000;
/** A fetch running longer than this has died (its pid is another program's by now): a gigabyte on a slow line takes hours. */
const STALE_MS = 24 * 60 * 60_000;

const alive = (/** @type {number} */ pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const stateOf = (/** @type {ModelEntry} */ m) => {
  try { return /** @type {{ pid?: number, at?: number, failed?: number, error?: string }} */ (JSON.parse(readFileSync(stateFile(m), 'utf8'))); } catch { return {}; }
};

/** Whether the model's fetch is running now (one that died, or failed, is not). */
export function modelFetching(/** @type {ModelEntry} */ m) {
  const state = stateOf(m);
  return Boolean(state.pid && state.at && Date.now() - state.at < STALE_MS && alive(state.pid));
}

/** Whether the model's last fetch failed (in the last hour: it is not tried by itself again until then). */
export const modelFailed = (/** @type {ModelEntry} */ m) => Boolean(stateOf(m).failed && Date.now() - /** @type {number} */ (stateOf(m).failed) < RETRY_MS);

/** The last download's reason, when available (older failure marks only had a time). */
export const modelError = (/** @type {ModelEntry} */ m) => stateOf(m).error;

const failFetch = (/** @type {ModelEntry} */ m, /** @type {unknown} */ error) => {
  const message = error instanceof Error ? error.message : String(error);
  const failed = Date.now();
  writeFileSync(stateFile(m), JSON.stringify({ failed, error: message.slice(0, 2000) }));
  return failed;
};

/**
 * Whether the model is coming: 'ready', 'fetching' (begun now, or still running), or 'off' (turned off, or it failed
 * lately). Starts the fetch when it is due: `start` runs it (a process of its own by default).
 * @param {ModelEntry} m @param {{ start?: () => void }} [o]
 * @returns {'ready' | 'fetching' | 'off'}
 */
export function modelState(m, o = {}) {
  if (!modelOn(m)) return 'off';
  if (modelReady(m)) return 'ready';
  if (modelFailed(m)) return 'off';
  if (modelFetching(m)) return 'fetching';
  mkdirSync(marks(), { recursive: true });
  (o.start ?? (() => startFetch(m)))();
  return modelFailed(m) ? 'off' : 'fetching';
}

/** The model turned on (fetched now when it is not here) or off (kept, not used). */
export function setModelOn(/** @type {boolean} */ on, /** @type {ModelEntry} */ m) {
  mkdirSync(marks(), { recursive: true });
  if (on) {
    rmSync(offFile(m), { force: true });
    /* a fetch that failed lately is tried again at once: the person asked for it */
    if (!modelFetching(m)) rmSync(stateFile(m), { force: true });
    modelState(m);
  } else writeFileSync(offFile(m), '');
}

/** A fetch of the model running now stopped, and what it had written of its files thrown away. */
function stopFetch(/** @type {ModelEntry} */ m, /** @type {Set<string>} */ kept) {
  const { pid } = stateOf(m);
  if (pid && pid !== process.pid && alive(pid)) { try { process.kill(pid); } catch { /* gone meanwhile */ } }
  for (const f of m.files) {
    const at = join(libraryCache(), f.path);
    try {
      const prefix = `${basename(at)}.part-`;
      for (const name of readdirSync(dirname(at))) {
        if ((name.startsWith(prefix) && (!kept.has(f.path) || name === prefix + pid)) || (name === `${basename(at)}.part` && !kept.has(f.path))) rmSync(join(dirname(at), name), { force: true });
      }
    } catch { /* its folder is not made yet */ }
  }
}

/**
 * The model's fetched files thrown away (a runtime another model still has stays), and the model turned off; a download
 * of it running is stopped first (cancelled).
 */
export function removeModel(/** @type {ModelEntry} */ m) {
  setModelOn(false, m);
  const kept = new Set(modelEntries().filter((o) => o.id !== m.id && (modelReady(o) || modelFetching(o))).flatMap((o) => o.files.map((f) => f.path)));
  stopFetch(m, kept);
  for (const f of m.files) {
    const file = libraryFile(f.path);
    if (file && !kept.has(f.path) && !file.startsWith(builtInRoot())) rmSync(file, { force: true });
  }
  rmSync(okFile(m), { force: true });
  rmSync(stateFile(m), { force: true });
}

/** Files already here, plus the active worker's progress. Stale parts are not resumed and a shared runtime
 * being fetched by a different worker does not count towards this download. */
export function modelBytesHere(/** @type {ModelEntry} */ m, fetching = modelFetching(m)) {
  const pid = fetching && stateOf(m).pid;
  let bytes = 0;
  for (const f of m.files) {
    if (libraryFile(f.path)) { bytes += f.bytes; continue; }
    if (!pid) continue;
    try { bytes += Math.min(f.bytes, statSync(`${join(libraryCache(), f.path)}.part-${pid}`).size); }
    catch { /* not started yet, or renamed while checking */ }
  }
  return bytes;
}

/** The fetch, in a process of its own that outlives what began it, on OpenFilm's Node (node-program.mjs: in the desktop app, not the app itself). */
function startFetch(/** @type {ModelEntry} */ m) {
  const node = nodeProgram();
  const child = spawn(node.command, [node.file(fileURLToPath(import.meta.url)), 'fetch', m.id], { detached: true, stdio: 'ignore', windowsHide: true, env: node.env });
  /* said at once, so that what asks next finds it coming before it has begun */
  if (child.pid) writeFileSync(stateFile(m), JSON.stringify({ pid: child.pid, at: Date.now() }));
  const failedAt = child.pid ? undefined : failFetch(m, 'Could not start the model download process');
  const failed = (/** @type {unknown} */ error) => {
    /* A completed worker removed its mark; a failed one wrote its own reason. Do not replace either, or a retry. */
    const state = stateOf(m);
    if (child.pid ? state.pid !== child.pid : state.failed !== failedAt) return;
    try { failFetch(m, error); } catch { /* the cache may have gone away as Studio closed */ }
  };
  child.once('error', failed);
  child.once('exit', (code, signal) => failed(`Model download process stopped (${signal ?? `exit ${code}`})`));
  child.unref();
}

const sha256 = async (/** @type {string} */ file) => {
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  return hash.digest('hex');
};

/**
 * Every file of the model fetched into the library's cache and checked against its list: one that does not check is
 * thrown away. Marks the model checked when all are; says it failed otherwise. Returns whether it is ready.
 */
export async function fetchModel(/** @type {ModelEntry} */ m) {
  mkdirSync(marks(), { recursive: true });
  writeFileSync(stateFile(m), JSON.stringify({ pid: process.pid, at: Date.now() }));
  try {
    for (const f of m.files) {
      const file = await fetchLibrary(f.path);
      if (!file) throw new Error(`${f.path}: ${libraryProblem(f.path) ?? 'could not be fetched'}`);
      if (file.startsWith(builtInRoot())) continue;
      if (await sha256(file) !== f.sha256) { rmSync(file, { force: true }); throw new Error(`${f.path}: SHA-256 checksum mismatch`); }
    }
    writeFileSync(okFile(m), '');
    rmSync(stateFile(m), { force: true });
    return true;
  } catch (error) {
    failFetch(m, error);
    return false;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv[2] === 'fetch') {
  const m = modelEntry(String(process.argv[3]));
  process.exitCode = m && (await fetchModel(m)) ? 0 : 1;
}
