// @ts-check
/**
 * Preview renders: stretches of a film the preview cannot draw as fast as it plays (a page heavy with 3D, many videos
 * at once), rendered in the background into a video the preview plays in their place while the film plays. The editor
 * says which stretches played late (the frames the screen got late, see bridge.js `played`); each one is rendered by
 * the film's own renderer (plugins/film/lib/render.mjs, in a process of its own at low priority, one page), at the preview's size
 * and the film's frame rate, its picture only, into the project's cache. Paused, scrubbed or edited, the preview draws
 * the film itself; exports always do.
 *
 * A render is named by everything its picture depends on: film.html, every file of the project but its sounds, the
 * stretch, the rate and the size. Any change makes another name, so a stale render is never played; renders asked for
 * under names no longer current are let go.
 */
import { memoryBack } from '../lib/render.mjs';
import { keepRendering } from '../lib/render-retry.mjs';
import { rendererStopped, startRenderWorker } from './render-process.mjs';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { setPriority } from 'node:os';
import { extname, join, sep } from 'node:path';
import { DEFAULT_STAGE, FILM_FILE, readFilmFile, filmHead, dissolveClocks } from '../lib/film-doc.mjs';
import { kill, renameWithRetry } from '../lib/shared.mjs';
import { HEADLESS_RASTER_VERSION } from 'openfilm/engine';
import { mediaReferences, referenceSource } from 'openfilm/kernel/media-links';
import { VISION_MODELS } from 'openfilm/kernel/vision-models';
import { writeAtomic } from 'openfilm/kernel/server/atomic';
import { TOOL_DIR } from 'openfilm/kernel/server/projects';
import { previewPressure } from 'openfilm/plugin-server';

/** Changing how renders are made names them anew (4: footage no longer lifted on a Mac, seekable.mjs asIsCopies; 5: nor
    footage that says no colors between SD and HD, guessedColors; 6: the pictures just before a key frame, open-gop.mjs;
    7: cutouts and retouching on stills, retouching sized by the face, faces far away found; 9: HDR video effects
    tone-mapped before WebGL). */
const VERSION = ['9', ...Object.values(VISION_MODELS).map((model) => model.sha256), HEADLESS_RASTER_VERSION].filter(Boolean).join(':');
/** Files whose change cannot change the picture. */
const SOUNDS = new Set(['.mp3', '.wav', '.m4a', '.qta', '.aac', '.ogg', '.oga', '.opus', '.flac', '.aif', '.aiff', '.aifc', '.caf', '.weba']);
/** Where a project's preview renders are kept. @param {string} root */
export const previewDir = (root) => join(root, TOOL_DIR, 'cache', 'preview');

/** A render's name is 20 hex digits: anything else asked for is not one. @param {string} key */
export const isPreviewKey = (key) => /^[0-9a-f]{20}$/.test(key);

/**
 * What the project's files are now, as far as a picture can tell: every file but its sounds and film.html, by path,
 * size and time changed (dot folders, the tools' own, left out).
 * @param {string} root
 */
export function projectPrint(root) {
  const hash = createHash('sha1');
  /** @param {string} dir @param {string} rel */
  const walk = (dir, rel) => {
    let names;
    try { names = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    names.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    // Directory entries are single names. Avoid normalizing the same parent for every file.
    const prefix = dir.endsWith(sep) ? dir : dir + sep;
    for (const d of names) {
      if (d.name.startsWith('.')) continue;
      const path = rel ? `${rel}/${d.name}` : d.name;
      if (d.isDirectory()) { walk(prefix + d.name, path); continue; }
      if (path === FILM_FILE || SOUNDS.has(extname(d.name).toLowerCase())) continue;
      /* an atomic rename lands a whole new file under the same name: size and a rounded date can match, its
         nanosecond time, inode and change time do not (the history store keys its files the same way) */
      try { const s = statSync(prefix + d.name, { bigint: true }); hash.update(`${path}\0${s.size}\0${s.mtimeNs}\0${s.ino}\0${s.ctimeNs}\n`); } catch { /* gone meanwhile */ }
    }
  };
  walk(root, '');
  for (const ref of mediaReferences(root)) {
    if (SOUNDS.has(extname(ref.name).toLowerCase())) continue;
    const source = referenceSource(root, join(root, ref.name));
    if (!source) continue;
    try {
      const s = statSync(source, { bigint: true });
      hash.update(`${ref.name}\0${source}\0${s.size}\0${s.mtimeNs}\0${s.ino}\0${s.ctimeNs}\n`);
    } catch { /* the share went away */ }
  }
  return hash.digest('hex');
}

/** The last film.html read of each project, and what it says: asked again and again while the film plays, read once. */
const films = new Map();

/**
 * A project's film.html as a render's name takes it: its text, its head (filmHead) and the film it says (null when it
 * says none). Read again only when the text changed.
 * @param {string} root @returns {{ text: string, head: string, doc: any, clocks?: ReturnType<typeof dissolveClocks> | null }}
 */
function filmOf(root) {
  let text = '';
  try { text = readFileSync(join(root, FILM_FILE), 'utf8'); } catch { /* none: nothing renders */ }
  const known = films.get(root);
  if (known?.text === text) return known;
  const doc = readFilmFile(text).doc ?? null;
  const film = { text, head: doc ? filmHead(text) : text, doc, clocks: doc && dissolveClocks(doc.tracks, doc.keyframes) };
  films.set(root, film);
  return film;
}

/**
 * The name of a render of film seconds [a, b) at `fps` and `height` (its short side), for the project as it is now.
 * @param {string} root @param {number} a @param {number} b @param {number} fps @param {number} height @param {string} [print]
 * @param {{ text: string, head: string, doc: any, clocks?: ReturnType<typeof dissolveClocks> | null }} [film] its film.html as filmOf reads it
 */
export function previewKey(root, a, b, fps, height, print = projectPrint(root), film = filmOf(root)) {
  let named = film.text;
  if (film.doc) {
    const tracks = [];
    // The other half of a dissolve can change the motion even outside this interval.
    const clocks = film.clocks ?? dissolveClocks(film.doc.tracks, film.doc.keyframes);
    /** @type {[string, object][]} */
    const motion = [];
    for (const track of /** @type {any[]} */ (film.doc.tracks)) {
      const clips = track.clips.filter((/** @type {any} */ clip) => {
        const start = clip.at ?? 0;
        const duration = clip.time?.length === 2 ? (clip.time[1] - clip.time[0]) / (clip.speed ?? 1) : Infinity;
        if (start >= b || start + duration <= a) return false;
        const clock = clocks.get(clip.id);
        if (clock) motion.push([clip.id, clock]);
        return true;
      });
      /* an empty clip track does not paint anything in this stretch (and its place in the track order changes nothing);
         a caption track holds its own picture and stays */
      if (clips.length || track.captions) tracks.push({ ...track, clips });
    }
    const relevant = { ...film.doc, tracks, ...(motion.length ? { motion } : {}) };
    named = film.head + JSON.stringify(relevant);
  }
  return createHash('sha1').update(`${VERSION}\0${named}\0${print}\0${a}\0${b}\0${fps}\0${height}`).digest('hex').slice(0, 20);
}

/**
 * The stretches of the project known to play late, as the editor last said them (film seconds [a, b)), kept with its
 * renders so another session of the editor plays them from their renders at once, not late first.
 * @param {string} root @returns {[number, number][]}
 */
export function knownLate(root) {
  try {
    const { ranges } = JSON.parse(readFileSync(join(previewDir(root), LATE_FILE), 'utf8'));
    return Array.isArray(ranges) ? ranges.filter((r) => Array.isArray(r) && r.length === 2 && r.every(Number.isFinite) && r[1] > r[0]) : [];
  } catch { return []; }
}
const LATE_FILE = 'late.json';

/** @typedef {{ state: 'waiting' | 'making' | 'ready' | 'failed', ratio?: number, reason?: string }} PreviewState */
/** @typedef {PreviewState & { a: number, b: number, key: string }} PreviewRange */

/**
 * The render asked for, by its file, and what became of it.
 * @type {Map<string, PreviewState & { root: string, a: number, b: number, fps: number, height: number, abort?: AbortController }>}
 */
const jobs = new Map();
let running = false;
const paused = new Set();
const wanted = new Map();

/**
 * Progress only, for the jobs still outstanding in one editor revision. Never announce a ready picture
 * from a poll. When any job leaves the queue, recheck all inputs before handing back its file.
 * @param {string} root @param {unknown} pending
 */
export function previewProgress(root, pending) {
  if (!Array.isArray(pending) || !pending.length || pending.length > 1000 || paused.has(root)) return null;
  const dir = previewDir(root);
  const progress = [];
  for (const key of pending) {
    if (typeof key !== 'string' || !isPreviewKey(key)) return null;
    const job = jobs.get(join(dir, `${key}.mp4`));
    if (!job || job.state === 'failed') return null;
    progress.push({ key, state: job.state, ratio: job.state === 'making' ? job.ratio ?? 0 : 0 });
  }
  return progress;
}

/**
 * Renders of `ranges` (film seconds, each put on the film's frame grid) for the project at `root`, at `fps` and
 * `height`: each one's name and state, a render asked for when there is none yet. Renders of this project asked for
 * earlier under other names (the film changed since) are let go.
 * @param {string} root @param {[number, number][]} ranges @param {number} fps @param {number} height
 * @param {(root: string, a: number, b: number, fps: number, height: number, out: string, signal: AbortSignal, progress: (ratio: number) => void) => Promise<void>} [make]
 * @returns {PreviewRange[]}
 */
export function ensurePreviews(root, ranges, fps, height, make = renderApart, { schedule = true } = {}) {
  const print = projectPrint(root);
  const film = filmOf(root);
  const dir = previewDir(root);
  /* what is known to play late, for the next session (not kept: found again as it plays) */
  if (JSON.stringify(knownLate(root)) !== JSON.stringify(ranges)) {
    try { mkdirSync(dir, { recursive: true }); } catch { /* writeAtomic says so */ }
    void writeAtomic(join(dir, LATE_FILE), `${JSON.stringify({ ranges })}\n`).catch(() => {});
  }
  /** @type {PreviewRange[]} */
  const states = [];
  const current = new Set();
  for (const [from, to] of ranges) {
    const a = Math.floor(from * fps + 1e-6) / fps;
    const b = Math.ceil(to * fps - 1e-6) / fps;
    if (!(b > a)) continue;
    const key = previewKey(root, a, b, fps, height, print, film);
    const out = join(dir, `${key}.mp4`);
    current.add(out);
    if (existsSync(out)) { states.push({ a, b, key, state: 'ready' }); continue; }
    let job = jobs.get(out);
    if (!job) {
      job = { root, a, b, fps, height, state: 'waiting' };
      if (schedule) jobs.set(out, job);
    }
    states.push({ a, b, key, state: job.state, ...(job.state === 'making' ? { ratio: job.ratio ?? 0 } : {}), ...(job.reason ? { reason: job.reason } : {}) });
  }
  /* the film changed: what was asked of it before is no longer wanted */
  for (const [out, job] of jobs) {
    if (job.root !== root || current.has(out)) continue;
    if (!schedule) continue;
    job.abort?.abort();
    jobs.delete(out);
  }
  if (schedule) { wanted.set(root, current); void drain(make); }
  return states;
}

/** Make the renders waiting, one at a time. @param {Parameters<typeof ensurePreviews>[4] & {}} make */
async function drain(make) {
  if (running || !jobs.size || previewPressure.low()) return;
  running = true;
  // Only this queue renders disposable previews. Never cancel exports, or resume a hidden
  // project's work on recovery: the foreground editor will ask again with the current files.
  const stop = previewPressure.subscribe(low => {
    if (low) for (const job of jobs.values()) job.abort?.abort();
  });
  try {
    while (!previewPressure.low()) {
      const next = [...jobs.entries()].find(([, job]) => job.state === 'waiting' && !paused.has(job.root));
      if (!next) return;
      const [out, job] = next;
      job.state = 'making';
      job.ratio = 0;
      job.abort = new AbortController();
      const part = `${out}.part.mp4`;
      try {
        mkdirSync(previewDir(job.root), { recursive: true });
        await make(job.root, job.a, job.b, job.fps, job.height, part, job.abort.signal, (ratio) => { job.ratio = ratio; });
        if (job.abort.signal.aborted) throw new Error('cancelled');
        await renameWithRetry(part, out, job.abort.signal);
        prunePreviews(job.root, out);
        if (jobs.get(out) === job) jobs.delete(out);
      } catch (error) {
        if (!job.abort.signal.aborted) job.reason = error instanceof Error ? error.message : String(error);
        try { rmSync(part, { force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left */ }
        /* let go (the film changed): forgotten; failed: said, and not tried again under this name */
        if (jobs.get(out) === job) job.state = job.abort.signal.aborted ? 'waiting' : 'failed';
      }
    }
  } finally { stop(); running = false; }
}

/** A number as render's range takes it: plain digits, no exponent. @param {number} n */
const num = (n) => String(Number(n.toFixed(6)));

/**
 * One stretch rendered by plugins/film/lib/render.mjs in a process of its own (render-worker.mjs), at low priority so the editor
 * and the person's other apps come first, with one page; its picture only.
 * @type {Parameters<typeof ensurePreviews>[4] & {}}
 */
function renderApart(root, a, b, fps, height, out, signal, progress) {
  return keepRendering((start, onKept) => new Promise((done, fail) => {
    if (signal.aborted) { fail(new Error('cancelled')); return; }
    const child = startRenderWorker([], ['ignore', 'ignore', 'ignore', 'ipc']);
    try { if (child.pid) setPriority(child.pid, 10); } catch { /* left as it is */ }
    const cancel = () => {
      if (child.connected) child.send({ type: 'cancel' });
      setTimeout(() => kill(child), 5000).unref();
    };
    signal.addEventListener('abort', cancel, { once: true });
    let settled = false;
    /** @param {() => void} end */
    const settle = (end) => { if (settled) return; settled = true; signal.removeEventListener('abort', cancel); end(); };
    child.on('message', (/** @type {any} */ m) => {
      if (m?.type === 'progress') progress(m.total > 0 ? Math.min(0.99, m.done / m.total) : 0);
      else if (m?.type === 'kept') onKept(m.frames, m.folder);
      else if (m?.type === 'done') settle(() => done(undefined));
      else if (m?.type === 'failed') settle(() => fail(Object.assign(new Error(m.error), { failure: m.failure })));
    });
    child.on('error', (e) => settle(() => fail(e)));
    child.on('exit', (code, by) => settle(() => fail(rendererStopped('', code, by))));
    const stage = filmStage(root);
    const scale = height / Math.max(1, Math.min(stage.w, stage.h));
    child.send({ args: [root, `${num(a)}-${num(b)}`], opts: { fps, scale: Math.min(1, scale), workers: 1, silent: true, out, ...start } });
  }), { signal, room: memoryBack });
}

/** The film's stage, as film.html says it. @param {string} root */
function filmStage(root) {
  try { return readFilmFile(readFileSync(join(root, FILM_FILE), 'utf8')).doc?.stage ?? DEFAULT_STAGE; } catch { return DEFAULT_STAGE; }
}

/** Pause active GPU work as playback starts; cancellation leaves completed cache files available. */
/** @param {string} root @param {boolean} [on] */
export function pausePreviews(root, on = true) {
  if (on) { paused.add(root); for (const job of jobs.values()) if (job.root === root) job.abort?.abort(); }
  else { paused.delete(root); void drain(renderApart); }
}
/** @param {string} root */
export function cancelPreviews(root) {
  paused.delete(root);
  wanted.delete(root);
  films.delete(root);
  for (const [out, job] of jobs) if (job.root === root) { job.abort?.abort(); jobs.delete(out); }
}
/** @param {string} root */
export function clearPreviews(root) {
  cancelPreviews(root);
  const dir = previewDir(root);
  try { for (const name of readdirSync(dir)) if (/^[0-9a-f]{20}\.mp4$/.test(name) || name === LATE_FILE) rmSync(join(dir, name), { force: true }); } catch {}
}
/** @param {string} root @param {string} keep */
function prunePreviews(root, keep) {
  const dir = previewDir(root);
  try {
    const files = readdirSync(dir).filter((name) => /^[0-9a-f]{20}\.mp4$/.test(name)).map((name) => ({ path: join(dir, name), stat: statSync(join(dir, name)) })).sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);
    let bytes = files.reduce((n, file) => n + file.stat.size, 0);
    for (const file of files.toReversed()) {
      if (bytes <= 1024 ** 3) break;
      if (file.path !== keep && !wanted.get(root)?.has(file.path)) { rmSync(file.path, { force: true }); bytes -= file.stat.size; }
    }
    if (bytes > 1024 ** 3) { rmSync(keep, { force: true }); throw new Error('Preview cache is full'); }
  } catch (error) { if (error instanceof Error && error.message === 'Preview cache is full') throw error; }
}

/** @param {string} root */
export function retryPreviews(root) { for (const job of jobs.values()) if (job.root === root && job.state === 'failed') { job.state = 'waiting'; delete job.reason; } }
