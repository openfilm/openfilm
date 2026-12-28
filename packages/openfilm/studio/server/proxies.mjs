// @ts-check
/**
 * Proxies: light copies of heavy footage for the preview to play. Footage
 * past 1080p, or in a form slow to decode (ProRes, HEVC, 10-bit…), from a NAS most of all, stutters when played and
 * scrubbed, and footage whose key frames are far apart is slow to scrub (slowToScrub); its proxy is an H.264 copy `height` px on its short side, with the same frames at the
 * same times (passthrough: none added or dropped) and a key frame every half second, so a scrub lands at once. Made in
 * the background, kept in the project's cache: decoded and written on the graphics chip when it can
 * (src/encoders.mjs), so the processor stays free (H.264 on a Mac of many cores is decoded by the processor, see
 * processorDecodes); by x264 otherwise. Copies carry sound for direct playback.
 * Footage with transparency uses VP9 with alpha instead of H.264.
 *
 * Footage the editor's browser does not decode at all (HEVC on a computer without a chip for it, ProRes…) shows
 * nothing until its proxy is made: the editor says which (it asks its browser, playType), and theirs are made first,
 * whether proxies are on or not; off, only the proxies that are lighter footage are left out.
 *
 * Studio previews play them. The timeline's sound is mixed from the original, and an export reads the originals.
 * Nothing in film.html changes.
 *
 * A proxy is kept for as long as it is used: each says when it was last used and what it is a proxy of, and the ones no
 * one used for a month, or whose footage changed since, are swept away (sweepProxies, src/cache-sweep.mjs).
 *
 * A video longer than LONG_S of which the film plays some parts (an hour's interview, a meeting's recording) gets a
 * proxy of those parts alone (its frames where they are in the file, src/seekable.mjs writeParts): seconds to make
 * where all of it took minutes and a gigabyte, beside an export begun meanwhile. The preview asks for a clip's video
 * with the part it plays (`?of-time=`, timeline.mjs), and is given this proxy only when the part is in it (partsProxy):
 * a clip moved past it plays its file until the film's new parts have theirs. It goes a day after its last use.
 */
import { execFile, spawn } from 'node:child_process';
import { parseFfprobeJson } from '../../src/ffprobe-json.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { availableParallelism, freemem, setPriority } from 'node:os';
import { dirname, basename, join } from 'node:path';
import { markUsed, sweepCopies } from '../../src/cache-sweep.mjs';
import { clipKind } from '../../src/media-kind.mjs';
import { ffmpeg, renameWithRetry } from '../../src/media-tools.mjs';
import { colorTagsOf, cudaScale, playbackColor, playbackColorKey, playbackColorTarget, encoders, h264ColorTags, hardwareDecoding, hardwareEncoder, hardwareOptions, onTheChip, withNvencSlot } from '../../src/encoders.mjs';
import { developRaw } from '../../src/macos-camera.mjs';
import { cameraCarryFilter, cameraProxyClock, decodedAnywhere, hasSparseAnchors, partsOf, prepareParts } from '../../src/seekable.mjs';
import { keyGap, probe, probedBefore } from './derived.mjs';
import { readable } from './files.mjs';
import { TOOL_DIR } from './projects.mjs';
import { warmWindowsStorage, windowsStorage } from '../../src/windows-storage.mjs';
import { orientation } from '../../src/native-grade-check.mjs';
import { proxyQueue } from './proxy-queue.mjs';

/** Changing how proxies are made makes new ones (3: the encoder put frame times on a grid of its frame rate, so footage
    whose frames are not on it (30.3 a second, as screen and meeting recordings are) had nearly every frame moved in its
    proxy, by up to a frame: the preview showed the one next to the frame an export draws). */
const VERSION = 3;
/** Decoded at full speed by every browser, 8-bit: light enough as it is, up to 1080p. */
const LIGHT_CODECS = new Set(['h264', 'vp8', 'vp9', 'av1']);
const LIGHT_PIXFMTS = new Set(['yuv420p', 'yuvj420p']);
/** A key frame every half second. */
const GOP_S = 0.5;
/** @param {string} encoder @param {{ w: number, h: number }} size @param {number} fps @param {number} gop */
export function proxyVideoOptions(encoder, size, fps, gop) {
  // Bound the work between a seek and the first usable frame. Pay for more I frames
  // only on small editing proxies. Exports and full-size compatibility copies keep their own settings.
  const interactive = (encoder === 'h264_nvenc' || encoder === 'h264_videotoolbox') && Math.min(size.w, size.h) <= 720 && fps >= 15 && fps <= 60;
  const bits = Math.max(2e6, size.w * size.h * fps * 0.1);
  const options = hardwareOptions(encoder, bits, { gop: interactive ? Math.round(fps * 0.2) : gop });
  if (!interactive) return options;
  return encoder === 'h264_videotoolbox' ? [...options, '-bf', '0'] : [...options, '-bf', '0', '-refs', '1'];
}
/** A video longer than this gets a proxy of the parts the film plays of it (when they come to no more than this), not
    of all of it. */
const LONG_S = 10 * 60;

/** Key frames further apart than this (s) make a scrub slow: each seek decodes from the one before it. */
const SLOW_GOP_S = 0.5;
/** What a seek may cost before footage is scrubbed from its proxy: the key frames' gap (s) by the picture's pixels, as
    1280×720 footage with a key frame a second has it. */
const SLOW_SEEK = 1280 * 720 * 1;

/**
 * Whether footage is slow to scrub: its key frames far apart (a phone's or a camera's H.264, a screen recording, a
 * generated clip with one key frame in all), on a picture large enough that decoding from one to the frame sought
 * takes a while. Its proxy has a key frame every GOP_S on a picture no larger. Played as it is, a scrub through it
 * showed a few frames a second, and a cut to another clip of it came a moment late.
 * @param {string} root @param {string} rel @param {{ width?: number, height?: number, codec?: string, pixfmt?: string }} facts
 */
export async function slowToScrub(root, rel, facts) {
  /* H.264 only, which has no alpha: a proxy has none, and a VP9 or AV1 may keep one */
  if (facts.codec !== 'h264' || !LIGHT_PIXFMTS.has(String(facts.pixfmt))) return false;
  const pixels = Number(facts.width) * Number(facts.height);
  if (!(pixels > 0)) return false;
  const gap = await keyGap(root, rel).catch(() => null);
  return gap != null && gap > SLOW_GOP_S && gap * pixels > SLOW_SEEK;
}

/**
 * Whether footage is heavy to play: past 1080p (its long side over 1920 or its short over 1080), or not 8-bit H.264,
 * VP8/9 or AV1 4:2:0.
 * @param {{ width?: number, height?: number, codec?: string, pixfmt?: string }} facts
 */
export function heavy(facts) {
  const w = Number(facts.width), h = Number(facts.height);
  if (!(w > 0 && h > 0) || !facts.codec) return false;
  return Math.max(w, h) > 1920 || Math.min(w, h) > 1080 || !LIGHT_CODECS.has(facts.codec) || !LIGHT_PIXFMTS.has(String(facts.pixfmt));
}

/* the codec strings (RFC 6381) of what a browser may decode, by the profile names ffprobe gives: H.264's profile_idc,
   HEVC's profile and compatibility flag, ProRes's four-letter code */
const AVC_PROFILES = /** @type {Record<string, number>} */ ({ Baseline: 66, 'Constrained Baseline': 66, Main: 77, Extended: 88, High: 100, 'High 10': 110, 'High 10 Intra': 110, 'High 4:2:2': 122, 'High 4:2:2 Intra': 122, 'High 4:4:4 Predictive': 244, 'High 4:4:4 Intra': 244, 'CAVLC 4:4:4': 44 });
const HEVC_PROFILES = /** @type {Record<string, string>} */ ({ Main: '1.6', 'Main 10': '2.4', 'Main Still Picture': '3.8', Rext: '4.10' });
const PRORES = /** @type {Record<string, string>} */ ({ Proxy: 'apco', LT: 'apcs', Standard: 'apcn', HQ: 'apch', 4444: 'ap4h', XQ: 'ap4x' });

/**
 * What the editor's browser is asked (canPlayType) to tell whether it decodes footage: its type with its picture's
 * codec string. Null for footage every browser decodes (seekable.mjs decodedAnywhere); '' for a codec none does
 * (MPEG-2, DNxHD…), which no browser says it plays.
 * @param {{ codec?: string, pixfmt?: string, profile?: string, level?: number }} facts
 */
export function playType(facts) {
  if (!facts.codec || decodedAnywhere({ codec_name: facts.codec, pix_fmt: facts.pixfmt })) return null;
  const hex = (/** @type {number} */ n) => n.toString(16).padStart(2, '0').toUpperCase();
  const level = Number(facts.level) > 0 ? Number(facts.level) : 0;
  if (facts.codec === 'hevc') return `video/mp4; codecs="hvc1.${HEVC_PROFILES[String(facts.profile)] ?? '1.6'}.L${level || 93}.B0"`;
  if (facts.codec === 'h264') return `video/mp4; codecs="avc1.${hex(AVC_PROFILES[String(facts.profile)] ?? 100)}00${hex(level || 40)}"`;
  if (facts.codec === 'prores') return `video/quicktime; codecs="${PRORES[String(facts.profile)] ?? 'apcn'}"`;
  return '';
}

/** The proxy's size: `height` px on the short side (never larger than the footage), even, the shape kept. */
export function proxySize(/** @type {number} */ w, /** @type {number} */ h, /** @type {number} */ height) {
  const k = Math.min(1, height / Math.min(w, h));
  const even = (/** @type {number} */ n) => Math.max(2, Math.round(n / 2) * 2);
  return { w: even(w * k), h: even(h * k) };
}

/** Where a project's proxies are kept. */
const proxiesDir = (/** @type {string} */ root) => join(root, TOOL_DIR, 'cache', 'proxies');

/** What a proxy says it is a proxy of (src/cache-sweep.mjs): the file as its name was made from it (proxyFile). */
const sourceNote = (/** @type {string} */ file, /** @type {import('node:fs').Stats} */ info) =>
  ({ v: VERSION, file, id: `${info.dev}:${info.ino}`, size: info.size, mtimeMs: Math.round(info.mtimeMs) });

/**
 * Where `rel`'s proxy at `height` is kept: named by the file itself (so it stays its proxy when the file is renamed or
 * moved) and its version (so a changed file gets a new one). `note`: what the proxy says it is a proxy of.
 */
function proxyFile(/** @type {string} */ root, /** @type {string} */ rel, /** @type {number} */ height, /** @type {string | undefined} */ codec = undefined) {
  const abs = readable(root, rel);
  const info = statSync(abs);
  let sensor = '';
  if (process.platform === 'darwin' && /\.(?:mov|mp4|m4v)$/i.test(rel)) {
    const known = codec ?? probedBefore(root, rel, info.size, info.mtimeMs)?.codec;
    // An older copy might contain undeveloped sensor values. Wait for the real file probe before offering it.
    if (!known) throw new Error('Waiting for the camera source format');
    if (known === 'prores_raw') {
      const s = statSync(abs, { bigint: true });
      sensor = ' sensor sRGB 2 ' + [s.dev, s.ino, s.ctimeNs, s.mtimeNs].join('/');
    }
  }
  // Existing Mac copies still work. Pick the lower latency encoder settings on the next cache miss.
  const scrub = process.platform !== 'darwin' && height <= 720 ? ' short GOP 1' : '';
  const name = createHash('sha1').update(`${VERSION}\0${info.dev}:${info.ino}\0${info.size}\0${Math.round(info.mtimeMs)}\0${height}${sensor}${scrub}${process.platform === 'darwin' && /\.(?:dv|m2t|mpg|mpeg|mod|mov|avi|mkv)$/i.test(abs) ? ' camera geometry and clock' : ''}${playbackColorKey(abs)}`).digest('hex').slice(0, 20);
  return { abs, base: join(proxiesDir(root), name), note: sourceNote(abs, info), dev: info.dev };
}

/** The proxy of `rel` at `height`, when it is made; else null. One found is said to be used (src/cache-sweep.mjs). */
export function readyProxy(/** @type {string} */ root, /** @type {string} */ rel, /** @type {number} */ height) {
  try {
    const { base, note } = proxyFile(root, rel, height);
    const proxy = [`${base}.mp4`, `${base}.webm`].find(existsSync) ?? null;
    if (proxy) markUsed(proxy, note);
    return proxy;
  } catch { return null; }
}

/** The name of a proxy of `parts` of a video (its base, proxyFile). @param {string} base @param {[number, number][]} parts */
const partsName = (base, parts) => `${base}-p${createHash('sha1').update(JSON.stringify(parts)).digest('hex').slice(0, 8)}`;

/** @type {Map<string, { at: number, found: { file: string, parts: [number, number][] }[] }>} each video's proxies of parts, as last looked for (by its base) */
const partsSeen = new Map();
/**
 * A proxy of parts of `rel` at `height` holding all of [`from`, `to`] (source seconds: the part a clip plays), when one
 * is made; else null. Each says its parts in its note. Asked on every request a playing clip makes: what is in the
 * folder is looked at again two seconds on. One found is said to be used.
 * @param {string} root @param {string} rel @param {number} height @param {number} from @param {number} to
 */
export function partsProxy(root, rel, height, from, to) {
  try {
    const { base, note } = proxyFile(root, rel, height);
    let seen = partsSeen.get(base);
    if (!seen || Date.now() - seen.at > 2000) {
      const dir = proxiesDir(root), name = `${basename(base)}-p`;
      /** @type {{ file: string, parts: [number, number][] }[]} */
      const found = [];
      for (const entry of readdirSync(dir)) {
        if (!entry.startsWith(name) || !/^[0-9a-f]{20}-p[0-9a-f]{8}\.mp4$/.test(entry)) continue;
        try {
          const parts = JSON.parse(readFileSync(join(dir, `${entry}.used`), 'utf8')).parts;
          if (Array.isArray(parts)) found.push({ file: join(dir, entry), parts });
        } catch { /* its note not written yet */ }
      }
      seen = { at: Date.now(), found };
      partsSeen.set(base, seen);
    }
    const hit = seen.found.find(({ parts }) => parts.some(([a, b]) => from >= a - 1e-3 && to <= b + 1e-3));
    if (!hit || !existsSync(hit.file)) return null;
    markUsed(hit.file, { ...note, parts: hit.parts });
    return hit.file;
  } catch { return null; }
}

// Ordinary loads must never select a silent, provisional window, even for a
// clip whose trim happens to fit. Derive its key again from the current source.
const windowName = (/** @type {string} */ base, /** @type {number} */ from, /** @type {number} */ to) =>
  base + '-w' + createHash('sha1').update(JSON.stringify([from, to])).digest('hex').slice(0, 8) + '.mp4';

/** @param {string} root @param {string} rel @param {number} height @param {number} from @param {number} to */
export function dragProxy(root, rel, height, from, to) {
  if (!(Number.isFinite(from) && from >= 0 && to > from && to - from <= 6)) return null;
  try {
    const { base } = proxyFile(root, rel, height);
    const file = windowName(base, from, to);
    if (!existsSync(file)) return null;
    markUsed(file);
    return file;
  } catch { return null; }
}

const KEPT = {
  copy: /^[0-9a-f]{20}(?:-[pw][0-9a-f]{8})?\.(?:mp4|webm)$/,
  /* A proxy being written, or completeWindow's UUID-scoped gaps, manifest and remux. */
  part: /^[0-9a-f]{20}(?:(?:-[pw][0-9a-f]{8})?\.(?:mp4|webm)\.part\.(?:mp4|webm)|\.mp4-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}(?:-[ab]\.mp4(?:\.part\.mp4)?|\.mp4|\.txt))$/,
  /* made by an older way of making proxies, or of a file that is there and no longer the one it was made from (gone,
     it may only be on a disk that is not plugged in: not told from a file removed); one of some parts is for the film
     as it was, and goes once a day passes unused */
  stale: (/** @type {Record<string, unknown>} */ note) => {
    if (Number(note.v) < VERSION || Array.isArray(note.parts)) return true;
    if (typeof note.file !== 'string') return false;
    try {
      const now = sourceNote(note.file, statSync(note.file));
      return now.id !== note.id || now.size !== note.size || now.mtimeMs !== note.mtimeMs;
    } catch { return false; }
  },
};

/**
 * Sweep `root`'s proxies (src/cache-sweep.mjs sweepCopies): those no one used for a month, and after a day those of
 * footage changed since.
 * @param {string} root @param {{ now?: number, force?: boolean }} [options]
 */
export function sweepProxies(root, options) {
  return sweepCopies(proxiesDir(root), KEPT, options);
}

/** @typedef {import('./proxy-queue.mjs').ProxyState} ProxyState */
/** @typedef {import('./proxy-queue.mjs').ProxyJob} ProxyJob */
/** @typedef {import('./proxy-queue.mjs').ProxyRun} ProxyRun */

/** The footage the editor's browser does not decode (by its file): played from its proxy whether proxies are on or not. */
const undecoded = new Set();
/** Whether the proxies that only lighten footage are made: proxies are on. */
let lighten = true;

/* The encoder is shared by every open editor. A window renews its hold while cueing or playing. A crashed
   window must not stall the line. Let the oldest job already writing finish so a play/pause never loses its work. */
/** @type {Map<string, NodeJS.Timeout>} */
const viewers = new Map();
export function previewPlaying(/** @type {string} */ id, /** @type {boolean} */ playing) {
  clearTimeout(viewers.get(id));
  if (playing) {
    const wasIdle = !viewers.size;
    viewers.set(id, setTimeout(() => previewPlaying(id, false), 15_000).unref());
    if (wasIdle) holdProxies();
  }
  else if (viewers.delete(id) && !viewers.size) void drain();
}

// An export and a scrub proxy can decode the same long recording at once.
// Defer optional work at file and segment boundaries, keeping finished parts.
// Compatibility copies required for playback still take priority.
let exportsActive = 0;
// The queue keeps one ordinary job. That job may itself be writing two gaps.
/** @type {Set<AbortController>} */
const spareParts = new Set();
function holdProxies() {
  for (const part of spareParts) part.abort();
  drain();
}
/** @type {Set<() => void>} */
const resumeParts = new Set();
export function deferOptionalProxies() {
  if (++exportsActive === 1) holdProxies();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--exportsActive) return;
    queueMicrotask(() => {
      if (exportsActive) return;
      for (const resume of resumeParts) resume();
      void drain();
    });
  };
}

/** @param {AbortSignal} signal */
async function beforeProxyPart(signal) {
  while (exportsActive) {
    signal.throwIfAborted();
    await new Promise(resolve => {
      const wake = () => {
        resumeParts.delete(wake);
        signal.removeEventListener('abort', wake);
        resolve(undefined);
      };
      resumeParts.add(wake);
      signal.addEventListener('abort', wake, { once: true });
    });
  }
  signal.throwIfAborted();
}

// The launch overhead of short 4K clips and playhead windows overlaps well on CUDA. On long
// recordings a single decoder already saturates the chip. Keep the ordinary
// queue on unknown drives, network shares and spinning disks.
const roomForTwo = () => process.platform === 'win32' && availableParallelism() >= 12
  && Math.min(freemem(), process.availableMemory?.() ?? Infinity) >= 8 * 2 ** 30;
const { jobs, drain } = proxyQueue(
  () => !lighten ? 'off' : viewers.size || exportsActive ? 'held' : 'on',
  (a, b) => roomForTwo() && [a, b].every(({ source }) => source &&
    windowsStorage(source.file, source.dev).kind === 'ssd' && windowsStorage(source.cache).kind === 'ssd'),
);

/** @param {Record<string,any>} facts */
const shareableFormat = facts => process.platform === 'win32' &&
  Math.max(Number(facts.width), Number(facts.height)) <= 4096 && Math.min(Number(facts.width), Number(facts.height)) <= 2160 &&
  ((facts.codec === 'h264' && facts.pixfmt === 'yuv420p') || (facts.codec === 'hevc' && ['yuv420p', 'yuv420p10le'].includes(String(facts.pixfmt))));

function warmProxyDrives() {
  if (jobs.size > 1 && roomForTwo() && [...jobs.values()].filter(job => job.source && !job.needed && job.make).length > 1)
    void warmWindowsStorage().then(drain);
}

/** Who hears of each file the editor's browser does not decode, as it is said (the film's origin, in a thread of its
    own, keeps its own list: pages.mjs). @type {((file: string) => void)[]} */
const hearers = [];
/** Hear of each file the editor's browser does not decode, as it is said. */
export function onUndecoded(/** @type {(file: string) => void} */ hear) {
  hearers.push(hear);
}
/** The files the editor's browser does not decode, said so far. */
export const undecodedNow = () => [...undecoded];
/** A file the editor's browser does not decode, said in another thread (see onUndecoded). */
export function markUndecoded(/** @type {string} */ file) {
  undecoded.add(file);
}

function needsCopy(/** @type {string} */ file) {
  if (undecoded.has(file)) return;
  markUndecoded(file);
  for (const hear of hearers) hear(file);
}

/** Whether the editor's browser does not decode the project's video `rel` (said to ensureProxies). */
export function undecodable(/** @type {string} */ root, /** @type {string} */ rel) {
  try { return undecoded.has(readable(root, rel)); } catch { return false; }
}

/** @typedef {Record<string, { type: string, width: number, height: number, fps: number }>} PlayChecks */
/** @param {PlayChecks} checks @param {string} rel @param {Awaited<ReturnType<typeof probe>>} facts */
function addCheck(checks, rel, facts) {
  const type = playType(facts);
  if (type != null) checks[rel] = { type, width: Number(facts.width) || 0, height: Number(facts.height) || 0, fps: Number(facts.fps) > 0 ? Number(facts.fps) : 30 };
}

/** Ask the editor which of these videos it can decode, without scheduling any work on the encoder.
 * @param {string} root @param {string[]} rels
 */
export async function playChecks(root, rels) {
  /** @type {PlayChecks} */
  const checks = {};
  for (const rel of rels) {
    if (clipKind(rel) !== 'video') continue;
    try { addCheck(checks, rel, await probe(root, rel)); } catch { continue; }
  }
  return checks;
}

/** A short, silent proxy for dragging while the ordinary copy is still queued. Place it
 * on a stable source-time grid so adjacent polls share work. Keep a second of preroll
 * and postroll for open GOPs. Only advertise the inner interval, never the padded edges.
 * @param {number} at @param {number} seconds */
export function scrubWindow(at, seconds) {
  if (!Number.isFinite(at) || !Number.isFinite(seconds) || seconds < 30 || at < 0 || at >= seconds) return null;
  const from = Math.max(0, Math.floor(at / 4) * 4 - 1);
  const to = Math.min(seconds, from + 6);
  const parts = partsOf([[from, to]], seconds);
  return parts && { from, to, parts };
}

/** @typedef {{ path: string, from: number, to: number }} WindowHint */
/** @typedef {{ hint: WindowHint, job: ProxyJob }} WindowTicket */
/** @typedef {Map<string, (at: number) => WindowTicket | null>} WindowBuilders */

/** Snapshot just the public fields. A scan keeps references to the actual jobs, even after they leave the queue. */
function snapshot(/** @type {Record<string, ProxyState>} */ jobs) {
  /** @type {Record<string, ProxyState>} */
  const states = Object.create(null);
  for (const [rel, job] of Object.entries(jobs)) {
    states[rel] = { state: job.state, ...(job.needed ? { needed: true } : {}),
      ...(job.state === 'making' ? { ratio: job.ratio ?? 0 } : {}), ...(job.reason ? { reason: job.reason } : {}) };
  }
  return states;
}

/**
 * Follow one version of a project's footage. Start the first proxies before probing a large bin, and answer
 * progress polls from memory. A decoder failure can jump straight to its file, even during playback.
 * @param {string} root @param {string[]} videos @param {{ height: number, on: boolean }} prefs
 * @param {Map<string, [number, number][] | null>} played
 */
export function proxyScan(root, videos, { height, on }, played) {
  const allowed = new Set(videos);
  const reported = new Set();
  /** @type {Record<string, ProxyState>} */
  const watching = Object.create(null);
  /** @type {WindowBuilders} */
  const builders = new Map();
  const checked = new Set();
  /** @type {Map<string, WindowTicket[]>} */
  const tickets = new Map();
  let index = 0;
  return async (/** @type {string[]} */ undecoded, incremental = true, /** @type {unknown} */ focus = []) => {
    // Hints can only reprioritize media already selected by the project's timeline.
    /** @type {Map<string, number>} */
    const active = new Map();
    if (on && incremental && Array.isArray(focus)) {
      for (const pair of focus.slice(0, 6)) {
        if (!Array.isArray(pair) || pair.length !== 2) continue;
        const [path, at] = pair;
        if (allowed.has(path) && played.has(path) && Number.isFinite(at) && at >= 0) active.set(path, at);
      }
    }
    // The front editor's wiring can arrive after its first scan. Start at the
    // timeline's first trims in that case, never on unrelated bin footage.
    if (on && incremental && index === 0 && focus === null) {
      for (const [rel, spans] of played) {
        if (allowed.has(rel)) active.set(rel, spans?.[0]?.[0] ?? 0);
        if (active.size >= 6) break;
      }
    }
    /** @type {PlayChecks} */
    const checks = Object.create(null);
    const urgent = undecoded.filter((path) => allowed.has(path) && !reported.has(path));
    for (const path of urgent) reported.add(path);
    const batch = new Set(urgent);
    for (const path of active.keys()) if (!checked.has(path) && !reported.has(path)) batch.add(path);
    /* The timeline comes first. During playback keep checking its compatibility, but leave unused files alone. */
    while (index < videos.length && (!incremental || batch.size < 12)) {
      const path = videos[index];
      if (incremental && viewers.size && !played.has(path)) break;
      index++;
      if (!reported.has(path) && !checked.has(path)) batch.add(path);
    }
    if (batch.size || lighten !== on) {
      lighten = on;
      Object.assign(watching, await queueProxies(root, [...batch], height, on, urgent, played, checks, builders));
      for (const rel of batch) checked.add(rel);
    }
    // Bound speculative work per scan. A second focus may arrive while other cameras are being prepared.
    let newCamera = false;
    if (!viewers.size && !exportsActive) for (const [path, at] of active) {
      const current = watching[path];
      if (!current || current.needed || current.state !== 'waiting') continue;
      const previous = tickets.get(path) ?? [];
      if (previous.length >= 2 || previous.some(({ hint }) => at >= hint.from && at < hint.to)) continue;
      const ticket = builders.get(path)?.(at);
      if (ticket) {
        tickets.set(path, [...previous, ticket]);
        if (ticket.job.source) newCamera = true;
      }
    }
    drain();
    if (newCamera) warmProxyDrives();
    const windows = [];
    for (const [path, list] of tickets) {
      if (watching[path]?.needed || watching[path]?.state === 'ready') { tickets.delete(path); builders.delete(path); continue; }
      for (const { job, hint } of list) if (job.state === 'ready') windows.push(hint);
    }
    return { states: snapshot(watching), checks, more: index < videos.length, playing: viewers.size > 0, windows };
  };
}

/**
 * What the preview needs for the project's videos `rels` at `height`: a proxy made for each heavy one while proxies are
 * `on`, and for each the editor's browser does not decode (`undecoded`, remembered for the rest of this launch) on or
 * off, those first (asked for when not made yet). Returns the state of each; the others are left out. `played`: what
 * the film plays of each video (source seconds, `[from, to]` each; null for all of it), for a proxy of the parts of a
 * long one (LONG_S).
 * @param {string} root @param {string[]} rels @param {number} height
 * @param {{ on?: boolean, undecoded?: string[], played?: Map<string, [number, number][] | null> }} [options]
 * @returns {Promise<Record<string, ProxyState>>}
 */
export async function ensureProxies(root, rels, height, { on = true, undecoded: told = [], played } = {}) {
  lighten = on;
  return snapshot(await queueProxies(root, rels, height, on, told, played));
}

/** A direct player's compatibility copy, independent of the timeline's performance setting. */
export async function ensurePlayback(/** @type {string} */ root, /** @type {string} */ rel, /** @type {number} */ height) {
  const states = snapshot(await queueProxies(root, [rel], height, false, [rel]));
  return states[rel] ?? { state: 'failed', needed: true };
}

/** @param {string} root @param {string[]} rels @param {number} height @param {boolean} on @param {string[]} told @param {Map<string, [number, number][] | null>} [played] @param {PlayChecks} [checks] @param {WindowBuilders} [builders] */
async function queueProxies(root, rels, height, on, told, played, checks, builders) {
  /** @type {Record<string, ProxyState>} */
  const states = Object.create(null);
  let addedCandidate = false;
  for (const rel of rels) {
    if (clipKind(rel) !== 'video') continue;
    let facts;
    try { facts = await probe(root, rel); } catch { continue; }
    if (checks) addCheck(checks, rel, facts);
    if (!(Number(facts.width) > 0 && Number(facts.height) > 0)) continue;
    let file;
    try { file = proxyFile(root, rel, height, facts.codec); } catch { continue; }
    const { abs, base, note } = file;
    const alpha = facts.alpha === true;
    const out = `${base}.${alpha ? 'webm' : 'mp4'}`;
    if (told.includes(rel)) needsCopy(abs);
    const needed = undecoded.has(abs);
    if (!needed && !(on && (heavy(facts) || await slowToScrub(root, rel, facts)))) continue;
    const mark = needed ? { needed: /** @type {const} */ (true) } : {};
    if (existsSync(out)) { markUsed(out, note); states[rel] = { state: 'ready', ...mark }; continue; }
    const seconds = Number(facts.duration) > 0 ? Number(facts.duration) : 0;
    /* a long video the film plays parts of, which the editor's browser decodes as it is: a proxy of those parts (a clip
       past them plays its file, partsProxy) */
    const used = played?.get(rel);
    const camera = ['h264', 'hevc'].includes(String(facts.codec)) && /\.(mov|mp4|m4v)$/i.test(rel);
    const wanted = !needed && !alpha && !(process.platform === 'darwin' && facts.codec === 'prores_raw') &&
      (seconds > LONG_S || (camera && seconds >= 30)) && used ? partsOf(used, seconds) : null;
    const length = wanted?.reduce((n, [a, b]) => n + b - a, 0) ?? 0;
    // For a minute-long source used for just a few seconds, finish that one
    // sparse copy instead of first writing a window and then the whole clip.
    // A sparse VFR recording can hold an earlier picture through our whole
    // preroll. Keep the ordinary proxy in that case.
    const parts = wanted && length <= LONG_S && (seconds > LONG_S ||
      (length <= seconds / 2 && wanted.length <= 3 &&
        (existsSync(partsName(base, wanted) + '.mp4') || await hasSparseAnchors(abs, wanted, seconds)))) ? wanted : null;
    const target = parts ? `${partsName(base, parts)}.mp4` : out;
    const said = parts ? { ...note, parts } : note;
    if (parts) {
      /* the film's parts as they were: one not begun is not made, one being made is stopped */
      for (const [key, other] of jobs) {
        if (key === target || !key.startsWith(`${base}-p`)) continue;
        jobs.delete(key);
        other.stop?.abort();
      }
      if (existsSync(target)) { markUsed(target, said); states[rel] = { state: 'ready' }; continue; }
    }
    /* asked for once; one that failed (footage ffmpeg cannot read) is said, not tried again and again */
    let job = jobs.get(target);
    if (!job) {
      const size = proxySize(Number(facts.width), Number(facts.height), height);
      const fps = Number(facts.fps) > 0 ? Number(facts.fps) : 30;
      /** @type {ProxyJob} */
      const fresh = { state: 'waiting' };
      if (!parts && !needed && !alpha && seconds > 0 && seconds <= 8 && seconds * fps <= 180 && shareableFormat(facts)) {
        fresh.source = { file: abs, dev: file.dev, cache: target, timeline: !!played?.has(rel) };
        addedCandidate = true;
      }
      const progress = (/** @type {number} */ ratio) => { fresh.ratio = ratio; };
      fresh.make = async (signal, run) => {
        const reuse = !parts && !fresh.needed && !run.extra && windowsFor.get(fresh);
        windowsFor.delete(fresh);
        if (parts) await partsProxyOf(abs, target, size, fps, seconds, String(facts.codec), parts, progress, signal);
        else if (!reuse || !await completeWindow(abs, out, size, fps, seconds, progress, signal, reuse)) {
          if (reuse) await beforeProxyPart(signal);
          await proxy(abs, out, size, fps, seconds, String(facts.codec), alpha, progress, signal, fresh.source && run);
        }
        markUsed(target, said);
        partsSeen.delete(base);
      };
      jobs.set(target, fresh);
      job = fresh;
    }
    if (needed) job.needed = true;
    states[rel] = job;
    // A sparse proxy holds frame timestamps, not the audio. Use it only for a muted
    // Studio drag. Never substitute it for a required compatibility copy or a raw development.
    if (builders && played?.has(rel) && !needed && !alpha && camera &&
        Number(facts.width) * Number(facts.height) > 1920 * 1080 &&
        (parts ? length : seconds) >= 30) {
      const size = proxySize(Number(facts.width), Number(facts.height), height);
      const fps = Number(facts.fps) > 0 ? Number(facts.fps) : 30;
      const codec = String(facts.codec);
      builders.set(rel, at => {
        // Avoid speculative reads outside the edited spans, including stale focus hints.
        if (used && !used.some(([a,b]) => a <= at && at < b)) return null;
        const span = scrubWindow(at, seconds);
        if (!span) return null;
        const { from, to, parts } = span;
        const hint = { path: rel, from, to };
        const key = windowName(base, from, to);
        if (existsSync(key)) {
          markUsed(key, { ...note, parts });
          return { hint, job: { state: 'ready' } };
        }
        const queued = jobs.get(key);
        if (queued) return { hint, job: queued };
        /** @type {ProxyJob} */
        const window = { state: 'waiting', window: true, make: async (signal, run) => {
          // A replaced file will be queued with a new cache key by the next scan.
          const valid = () => {
            try { return proxyFile(root, rel, height, codec).base === base && !undecoded.has(abs) && !existsSync(out); }
            catch { return false; }
          };
          if (!valid()) throw new Error('Preview source changed');
          const reuse = shareableFormat(facts) && target === out && seconds <= 90 &&
            height <= 720 && Number.isInteger(fps) && fps >= 15 && fps <= 60;
          const source = reuse ? windowStamp(abs) : '';
          if (reuse) void warmWindowsStorage();
          // On the dedicated path the real window exercises scale_cuda.
          // Both device checks still have to pass and an unsupported filter
          // falls through locally without invalidating the shared driver cache.
          const device = process.platform === 'win32' && await Promise.all([
            encoders().then(have => hardwareEncoder('h264', have)),
            reuse && !run.extra ? hardwareDecoding().then(args => args[1] === 'cuda') : cudaScale(),
          ]);
          const direct = device && await windowPlan(abs, size, parts[0], hint, signal, device);
          let written = false;
          if (direct) {
            try {
              await make(abs, key, size, fps, seconds, () => {}, 'h264_nvenc', ['-hwaccel', 'cuda'], signal, false, true,
                window.source && run, direct);
              written = true;
            } catch (error) {
              // A spare cannot start a second CPU transcode or change the
              // device cache. The queue retries that window alone.
              if (run.extra || signal.aborted) throw error;
            }
          }
          if (!written) {
            if (run.extra) throw new Error('This window requires a dedicated encoder.');
            signal.throwIfAborted();
            if (!valid()) throw new Error('Preview source changed');
            if (!await hasSparseAnchors(abs, parts, seconds, signal)) throw new Error('No frame in proxy preroll');
            await partsProxyOf(abs, key, size, fps, seconds, codec, parts, () => {}, signal);
          }
          if (!valid()) { rmSync(key, { force: true }); throw new Error('Preview source changed'); }
          if (written && direct && source && source === windowStamp(abs) && job && !job.needed && job.state === 'waiting' &&
              reusableProxyStorage(abs, file.dev, key)) {
            windowsFor.set(job, { key, plan: direct, valid, source, stamp: windowStamp(key) });
          }
          markUsed(key, { ...note, parts });
        } };
        // One six-second window plus its two margins, up to 30 fps.
        if (shareableFormat(facts) && (parts[0][1] - parts[0][0]) * fps <= 240)
          window.source = { file: abs, dev: file.dev, cache: key, timeline: true };
        jobs.set(key, window);
        return { hint, job: window };
      });
    }
  }
  // A scan schedules its windows before draining the batch.
  if (!builders) drain();
  // Never hold up the first file for storage detection. Warm only for bins
  // where two ordinary clips could actually share the encoder.
  if (addedCandidate) warmProxyDrives();
  /* the proxies asked about are said to be used: the project's others no one used for a month go (once a day) */
  void sweepProxies(root);
  return states;
}

/**
 * Whether footage is decoded by the processor while the chip writes its proxy: H.264 on a Mac of ten cores or more.
 * The Mac's media engine decodes 4K H.264 at a few times the speed it plays, and the editor's own preview decodes
 * its videos on the same engine; the processor decodes it on every core. Measured on an Apple M5 (ten cores), 100 s
 * of 4K H.264: 23 s decoded and written on the chip, 10.5 s decoded by the processor at low priority; a fast drag of
 * the playhead meanwhile drew 39 and 44 frames a second (52 with no proxy being made), and playing was the same
 * either way. HEVC is the other way round (the chip decodes it three times sooner), and other codecs, machines of
 * fewer cores and other systems are not measured: they stay as they were.
 * @param {string} codec
 */
const processorDecodes = (codec) => codec === 'h264' && process.platform === 'darwin' && availableParallelism() >= 10;

/**
 * Make one proxy, decoded and written on the graphics chip when it can, else (or when it fails) by x264. Stopped by
 * `signal`.
 * @param {string} abs @param {string} out @param {{ w: number, h: number }} size @param {number} fps @param {number} seconds
 * @param {string} codec the footage's @param {boolean} alpha @param {(ratio: number) => void} progress @param {AbortSignal} signal
 * @param {ProxyRun} [run]
 */
async function proxy(abs, out, size, fps, seconds, codec, alpha, progress, signal, run) {
  if (process.platform === 'darwin' && codec === 'prores_raw') {
    mkdirSync(dirname(out), { recursive: true });
    const part = out + '.part-' + randomUUID() + '.mp4';
    const before = statSync(abs, { bigint: true });
    try {
      await developRaw(abs, part, size.w, size.h, signal, true);
      signal.throwIfAborted();
      const after = statSync(abs, { bigint: true });
      if (after.dev !== before.dev || after.ino !== before.ino || after.size !== before.size || after.ctimeNs !== before.ctimeNs || after.mtimeNs !== before.mtimeNs) throw new Error('The camera source changed during playback preparation.');
      renameSync(part, out);
    }
    finally { rmSync(part, { force: true }); }
    return;
  }
  if (alpha) {
    const decoding = codec === 'vp9' ? ['-c:v', 'libvpx-vp9'] : codec === 'vp8' ? ['-c:v', 'libvpx'] : [];
    return make(abs, out, size, fps, seconds, progress, null, decoding, signal, true);
  }
  // The first job proved NVENC, NVDEC and scale_cuda. A concurrent
  // failure is local to this attempt and must not poison onTheChip's
  // device cache or start a second CPU transcode.
  if (run?.extra) return make(abs, out, size, fps, seconds, progress, 'h264_nvenc', ['-hwaccel', 'cuda'], signal, false, true, run);
  const chip = await hardwareEncoder('h264', await encoders());
  if (chip && processorDecodes(codec)) {
    /* decoded by the processor, giving way to the editor; what fails here is tried the usual ways below */
    try { return await make(abs, out, size, fps, seconds, progress, chip, [], signal, false, true); } catch (e) { if (signal.aborted) throw e; }
  }
  await onTheChip(chip, (encoder, decoding) => make(abs, out, size, fps, seconds, progress, encoder, decoding, signal, false, false, run), signal);
}

/**
 * Make a proxy of `parts` of a video (src/seekable.mjs writeParts), the way proxy makes one of all of it: decoded and
 * written on the graphics chip when it can, else (or when it fails) by x264. Its picture alone: the timeline's sound
 * is the file's. Stopped by `signal`.
 * @param {string} abs @param {string} out @param {{ w: number, h: number }} size @param {number} fps @param {number} seconds
 * @param {string} codec the footage's @param {[number, number][]} parts @param {(ratio: number) => void} progress @param {AbortSignal} signal
 */
async function partsProxyOf(abs, out, size, fps, seconds, codec, parts, progress, signal) {
  const chip = await hardwareEncoder('h264', await encoders());
  const write = await prepareParts(abs, parts, seconds, signal);
  const run = (/** @type {string | null} */ encoder, /** @type {string[]} */ decoding, low = false) => makeParts(abs, out, size, fps, write, progress, encoder, decoding, signal, low);
  if (chip && processorDecodes(codec)) {
    try { return await run(chip, [], true); } catch (e) { if (signal.aborted) throw e; }
  }
  await onTheChip(chip, (encoder, decoding) => run(encoder, decoding), signal);
}

const CUDA_STREAM = 'stream=codec_name,codec_tag_string,profile,width,height,pix_fmt,sample_aspect_ratio,time_base,start_time,duration,' +
  'color_primaries,color_transfer,color_space,color_range:stream_tags=rotate:stream_side_data=side_data_type,displaymatrix,rotation,' +
  'dv_profile,dv_bl_signal_compatibility_id,rpu_present_flag,bl_present_flag,el_present_flag';

/** Apply only verified orthogonal transforms. A transpose after the scale
 * moves proxy-sized NV12 pixels. Clear the display matrix on input so the
 * player cannot turn the already upright pixels again.
 * @param {Record<string,any>} stream @param {{w:number,h:number}} size */
export function cudaProxyGraph(stream, size) {
  if (!stream || Number(stream.tags?.rotate ?? 0) !== 0) return null;
  let turn;
  try {
    const side = /** @type {Record<string,any>[]} */ (stream.side_data_list ?? []);
    const records = side.filter(entry => entry.side_data_type === 'DOVI configuration record');
    const dv = records[0];
    // The preview encodes the HLG base picture. As for native HLG composition,
    // require Profile 8.4 with no enhancement layer and explicit colour tags.
    if (dv && !(records.length === 1 && dv.dv_profile === 8 && dv.dv_bl_signal_compatibility_id === 4 &&
      dv.bl_present_flag === 1 && dv.el_present_flag === 0 && dv.rpu_present_flag === 1 &&
      stream.codec_name === 'hevc' && stream.codec_tag_string === 'hvc1' && stream.profile === 'Main 10' &&
      stream.pix_fmt === 'yuv420p10le' && stream.color_range === 'tv' && stream.color_primaries === 'bt2020' &&
      stream.color_transfer === 'arib-std-b67' && stream.color_space === 'bt2020nc' && (stream.sample_aspect_ratio ?? '1:1') === '1:1')) return null;
    // Ambient viewing metadata has no geometry. Leave every other entry for
    // the strict orientation check, including unknown side data.
    turn = orientation({ ...stream, side_data_list: side.filter(entry => entry !== dv && entry.side_data_type !== 'Ambient viewing environment') });
  } catch { return null; }
  if (turn && ((stream.sample_aspect_ratio ?? '1:1') !== '1:1' || !['yuv420p', 'yuv420p10le'].includes(stream.pix_fmt))) return null;
  const quarter = turn === 90 || turn === 270;
  const width = quarter ? size.h : size.w, height = quarter ? size.w : size.h;
  const transpose = turn === 180 ? ',transpose_cuda=clock,transpose_cuda=clock'
    : turn === 90 ? ',transpose_cuda=clock' : turn === 270 ? ',transpose_cuda=cclock' : '';
  return {
    input: ['-hwaccel_output_format', 'cuda', ...(turn ? ['-noautorotate', '-display_rotation:v:0', '0'] : [])],
    filter: `scale_cuda=${width}:${height}:format=nv12${transpose}`,
  };
}

/** The geometry probe has already read the colour tags. Reuse them even if
 * this particular file requires scaling on the processor.
 * @param {string} abs @param {{w:number,h:number}} size @param {AbortSignal} signal
 * @returns {Promise<{graph:ReturnType<typeof cudaProxyGraph>, tags:Record<string,any>} | null>} */
function cudaProxy(abs, size, signal) {
  return new Promise((done, fail) => {
    if (signal.aborted) { fail(signal.reason); return; }
    execFile('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', CUDA_STREAM,
      '-of', 'json', abs], { windowsHide: true, timeout: 15_000, signal }, (error, stdout) => {
      if (signal.aborted) return fail(error ?? signal.reason);
      if (error) return done(null);
      try {
        const { streams } = parseFfprobeJson(String(stdout));
        done(streams.length === 1 ? { graph: cudaProxyGraph(streams[0], size), tags: streams[0] } : null);
      } catch { done(null); }
    });
  });
}

/** The provisional copy is never used outside a single padded interval.
 * Keep the source clock without encoding the head, the tail and a concat
 * separately. Read one second beyond the end for reordered packets.
 * @param {string} file @param {AbortSignal} signal @param {[number,number]} [range] */
function windowPackets(file, signal, range, proof = false) {
  signal.throwIfAborted();
  let closed = Promise.resolve();
  /** @type {Promise<{stream:Record<string,any>, times:number[], ordered:boolean, keys:boolean[], ticks:number[]} | null>} */
  const result = new Promise((resolve, reject) => {
    const probe = execFile('ffprobe', ['-v', 'error', '-select_streams', 'v',
      ...(range ? ['-read_intervals', range[0] + '%' + (range[1] + 1)] : []),
      ...(proof ? ['-show_data_hash', 'sha256'] : []), '-show_entries', CUDA_STREAM.replace(':stream_tags', ',extradata_hash:stream_tags') +
        ':format=start_time:packet=pts,pts_time,flags', '-of', 'json', file],
    { windowsHide: true, timeout: 15_000, maxBuffer: 1024 * 1024, signal }, (error, out) => {
      if (error) return reject(error);
      try {
        const { streams, packets, format } = parseFfprobeJson(String(out));
        const times = /** @type {number[]} */ (packets.map((/** @type {{pts_time:string}} */ p) => Number(p.pts_time)));
        if (streams.length !== 1 || Number(format.start_time) !== 0 || Number(streams[0].start_time) !== 0 ||
            !times.length || !times.every(Number.isFinite)) return resolve(null);
        const ordered = times.every((t, i) => !i || t > times[i - 1]);
        const ticks = /** @type {number[]} */ (packets.map((/** @type {{pts:number}} */ p) => p.pts));
        resolve({ stream: streams[0], times: times.sort((a, b) => a - b), ordered, ticks: ticks.sort((a, b) => a - b),
          keys: packets.map((/** @type {{flags:string}} */ p) => p.flags?.includes('K')) });
      } catch (e) { reject(e); }
    });
    // An abort callback can precede close. Windows must release the inspected
    // part before a retry can write to the same path or clean it up.
    if (probe.pid) closed = new Promise(resolve => probe.once('close', () => resolve()));
  });
  return result.finally(() => closed);
}

/** Bound the first read even on fast disks. Only the full job may inspect all packets.
 * @param {string} file @param {{w:number,h:number}} size @param {[number,number]} range
 * @param {WindowHint} hint @param {AbortSignal} signal @param {[string|null, boolean]} device */
export async function windowPlan(file, size, range, hint, signal, [encoder, scaled], read = windowPackets) {
  if (encoder !== 'h264_nvenc' || !scaled) return null;
  const info = await read(file, signal, range).catch(() => { signal.throwIfAborted(); return null; });
  if (!info) return null;
  const graph = cudaProxyGraph(info.stream, size);
  if (!graph) return null;
  const [from, to] = range;
  // A large initial gap must fit a signed MP4 sample delta at the source clock.
  const [n, d] = String(info.stream.time_base).split('/').map(Number);
  if (!(n > 0 && d > 0 && to * Math.max(d / n, 16_384) < 2 ** 31)) return null;
  const times = info.times.filter(t => t >= from && t < to);
  if (!times.length || (from === 0 ? times[0] !== 0 : times[0] >= hint.from)) return null;
  // The first preroll frame doubles as the zero-time anchor. Every visible
  // frame, including VFR holds, must still have the source's own timestamp.
  times[0] = 0;
  return { graph, tags: info.stream, from, to, times, visibleEnd: hint.to };
}

/** Never wait for disk detection. Check both actual volumes, including junction targets.
 * @param {string} source @param {number} dev @param {string} key */
export function reusableProxyStorage(source, dev, key, lookup = windowsStorage) {
  try { return lookup(source, dev).kind === 'ssd' && lookup(key, statSync(key).dev).kind === 'ssd'; }
  catch { return false; }
}

/** @typedef {NonNullable<Awaited<ReturnType<typeof windowPlan>>> & {match?:Record<string,any>}} WindowPlan */

/** @typedef {{key:string, plan:WindowPlan, valid:()=>boolean, stamp:string, source:string}} FreshWindow */
/** Only the job which just encoded a window may reuse it. Never trust a file
 * found by name in an old project or another process's cache.
 * @type {WeakMap<ProxyJob, FreshWindow>} */
const windowsFor = new WeakMap();

/** @param {string} file */
function windowStamp(file) {
  try {
    const s = statSync(file, { bigint: true });
    return [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':');
  } catch { return ''; }
}

/** The zero-time preroll anchor can be restored only on a proven regular
 * source clock. Leave VFR, edit lists and fractional rates to the ordinary path.
 * @param {number[]} ticks @param {number} fps @param {number} duration @param {string} timeBase */
export function regularProxyClock(ticks, fps, duration, timeBase) {
  const [n, d] = String(timeBase).split('/').map(Number);
  const step = d / (n * fps);
  return Number.isInteger(fps) && fps >= 15 && fps <= 60 && ticks.length > 0 &&
    Number.isSafeInteger(step) && step > 0 && Math.abs(duration - ticks.length / fps) < 1e-6 &&
    ticks.every((t, i) => Number.isSafeInteger(t) && t === i * step);
}

/** Already browser-compatible stereo AAC needs no second lossy encode.
 * @param {string} file @param {AbortSignal} signal @returns {Promise<boolean>} */
function copyStereoAac(file, signal) {
  return new Promise(resolve => {
    execFile('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries',
      'stream=codec_name,profile,sample_rate,channels,bit_rate,start_time', '-of', 'json', file],
    { windowsHide: true, timeout: 5000, signal }, (error, out) => {
      try {
        const { streams } = parseFfprobeJson(String(out));
        const a = streams[0];
        resolve(!error && streams.length === 1 && a.codec_name === 'aac' && a.profile === 'LC' &&
          Number(a.start_time) === 0 && a.channels === 2 && [44100, 48000].includes(Number(a.sample_rate)) &&
          Number(a.bit_rate) > 0 && Number(a.bit_rate) <= 256000);
      } catch { resolve(false); }
    });
  });
}

/** @param {Record<string,any>} a @param {Record<string,any>} b */
function sameStream(a, b) {
  return ['codec_name','width','height','time_base','pix_fmt','sample_aspect_ratio','color_range','color_space','color_transfer','color_primaries','extradata_hash']
    .every(k => a[k] === b[k]);
}

/** Under pressure keep one writer. Retry an interrupted spare only after both
 * processes closed. On failure stop its sibling before falling back or deleting files.
 * @template T
 * @param {T[]} pieces @param {(piece:T,signal:AbortSignal)=>Promise<void>} encode
 * @param {AbortSignal} signal */
export async function encodeProxyGaps(pieces, encode, signal, parallel = roomForTwo()) {
  if (!parallel || pieces.length !== 2 || viewers.size || exportsActive) {
    for (const piece of pieces) {
      await beforeProxyPart(signal);
      await encode(piece, signal);
    }
    return;
  }
  const spare = new AbortController();
  const failure = new AbortController();
  spareParts.add(spare);
  let retry = false;
  try {
    await Promise.all(pieces.map(async (piece, i) => {
      const stop = AbortSignal.any(i ? [signal, failure.signal, spare.signal] : [signal, failure.signal]);
      try { await encode(piece, stop); }
      catch (error) {
        if (i && spare.signal.aborted) retry = true;
        else failure.abort(error);
      }
    }));
  } finally { spareParts.delete(spare); }
  signal.throwIfAborted();
  failure.signal.throwIfAborted();
  if (retry) {
    await beforeProxyPart(signal);
    await encode(pieces[1], signal);
  }
}

/** @param {string} abs @param {string} out @param {{w:number,h:number}} size
 * @param {number} fps @param {number} seconds @param {(ratio:number)=>void} progress
 * @param {AbortSignal} signal @param {FreshWindow} window */
async function completeWindow(abs, out, size, fps, seconds, progress, signal, window) {
  const { key, plan, valid, stamp } = window;
  const token = out + '-' + randomUUID();
  const head = token + '-a.mp4', tail = token + '-b.mp4', list = token + '.txt', joined = token + '.mp4';
  try {
    if (!valid() || !stamp || windowStamp(key) !== stamp) return false;
    const [src, mid, copy] = await Promise.all([
      windowPackets(abs, signal), windowPackets(key, signal, undefined, true), copyStereoAac(abs, signal),
    ]);
    if (!src || !mid || !mid.ordered || !mid.keys[0] || !mid.stream.extradata_hash ||
        mid.stream.width !== size.w || mid.stream.height !== size.h ||
        ['color_range','color_space','color_transfer','color_primaries'].some(k => src.stream[k] && src.stream[k] !== mid.stream[k]) ||
        !regularProxyClock(src.ticks, fps, Number(src.stream.duration), src.stream.time_base)) return false;
    const scale = Number(String(mid.stream.time_base).split('/')[1]);
    if (!Number.isSafeInteger(scale / fps) || scale <= 0 || mid.stream.time_base !== '1/' + scale) return false;
    const first = plan.from * fps, last = Math.min(src.times.length, plan.to * fps);
    if (![first, last].every(Number.isInteger) || last - first !== mid.times.length ||
        mid.times.some((t, i) => t !== (i ? src.times[first + i] : 0))) return false;
    const pieces = [
      ...(first ? [{ file: head, a: 0, b: first }] : []),
      ...(last < src.times.length ? [{ file: tail, a: last, b: src.times.length }] : []),
    ];
    const lengths = new Map();
    const match = mid.stream;
    await encodeProxyGaps(pieces, async ({ file, a, b }, stop) => {
      const times = src.times.slice(a, b);
      times[0] = 0;
      const request = { ...plan, from: a / fps, to: b / fps, times, visibleEnd: (b - 1) / fps, match };
      await make(abs, file, size, fps, seconds, ratio => {
        lengths.set(file, Math.max(0, ratio * seconds - request.from));
        progress(Math.min(0.95, (mid.times.length / fps + [...lengths.values()].reduce((x, y) => x + y, 0)) / seconds));
      }, 'h264_nvenc', ['-hwaccel', 'cuda'], stop, false, true, undefined, request);
    }, signal);
    if (!valid() || windowStamp(key) !== stamp) return false;
    const files = [...(first ? [head] : []), key, ...(last < src.times.length ? [tail] : [])];
    // All paths in this manifest are generated ASCII basenames. Keep the
    // concat demuxer's safe mode and never expose source paths to its parser.
    writeFileSync(list, files.map(file => 'file ' + basename(file)).join('\n') + '\n', { flag: 'wx' });
    const step = scale / fps;
    await ffmpeg(['-f', 'concat', '-safe', '1', '-auto_convert', '0', '-i', list, '-i', abs,
      '-map', '0:v:0', '-map', '1:a?', '-c:v', 'copy', '-video_track_timescale', String(scale),
      '-bsf:v', 'setts=pts=N*' + step + ':dts=N*' + step + ':duration=' + step,
      ...(copy ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-profile:a', 'aac_low', '-ac', '2', '-b:a', '160k']), '-movflags', '+faststart', joined],
      { signal, timeoutMs: 30000 }).done;
    const done = await windowPackets(joined, signal, undefined, true);
    if (!done || !done.ordered || !regularProxyClock(done.ticks, fps, Number(done.stream.duration), done.stream.time_base) ||
        done.times.length !== src.times.length || !done.keys[0] || !done.keys[first] ||
        (last < src.times.length && !done.keys[last]) ||
        !sameStream(done.stream, mid.stream) || !valid() || windowStamp(key) !== stamp ||
        windowStamp(abs) !== window.source) return false;
    await renameWithRetry(joined, out, signal);
    return true;
  } catch {
    signal.throwIfAborted();
    return false;
  } finally {
    for (const file of [head, tail, list, joined]) try { rmSync(file, { force: true }); } catch { /* swept later */ }
    signal.throwIfAborted();
    if (!existsSync(out) && windowStamp(abs) !== window.source) throw new Error('Preview source changed');
  }
}

/**
 * Make one proxy of parts of a video: each part through ffmpeg (writeParts), the whole through a hidden name, renamed
 * once whole. As make does: `encoder` the chip's or null for x264, `decoding` the chip's input options, `low` at low
 * priority.
 * @param {string} abs @param {string} out @param {{ w: number, h: number }} size @param {number} fps
 * @param {Awaited<ReturnType<typeof prepareParts>>} write @param {(ratio: number) => void} progress @param {string | null} encoder @param {string[]} decoding
 * @param {AbortSignal} signal @param {boolean} low
 */
async function makeParts(abs, out, size, fps, write, progress, encoder, decoding, signal, low) {
  mkdirSync(join(out, '..'), { recursive: true });
  const part = `${out}.part.mp4`;
  const gop = Math.max(1, Math.round(fps * GOP_S));
  const cuda = encoder === 'h264_nvenc' && decoding[1] === 'cuda' && await cudaScale() ? await cudaProxy(abs, size, signal) : null;
  const tags = cuda?.tags ?? (encoder || playbackColorTarget(abs) ? await colorTagsOf(abs, playbackColorTarget(abs)) : {});
  const conversion = playbackColor(abs, tags);
  const zeroCopy = conversion ? null : cuda?.graph;
  const inputDecoding = zeroCopy ? [...decoding, ...zeroCopy.input] : decoding;
  const filter = zeroCopy?.filter ?? [conversion?.filter, `scale=${size.w}:${size.h}`].filter(Boolean).join(',');
  const coding = ['-vf', filter, ...(encoder
    ? [...(zeroCopy ? [] : ['-pix_fmt', 'nv12']), ...proxyVideoOptions(encoder, size, fps, gop), ...h264ColorTags(conversion?.tags ?? tags)]
    : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-g', String(gop), '-keyint_min', String(gop), '-pix_fmt', 'yuv420p', ...(conversion ? h264ColorTags(conversion.tags) : [])])];
  /** @param {string[]} input @param {string[]} how @param {string} target @param {string} [cwd] */
  const run = (input, how, target, cwd) => withNvencSlot(how, () => new Promise((done, fail) => {
    const copied = how[0] === '-c' && how[1] === 'copy';
    const proc = spawn('ffmpeg', ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', ...input, '-map', '0:V:0', '-an', '-sn', '-dn',
      ...(copied ? [] : ['-fps_mode', 'passthrough', '-enc_time_base', 'demux']), ...how, target], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true, signal, cwd });
    if (low) try { if (proc.pid) setPriority(proc.pid, 10); } catch { /* left as it is */ }
    let err = '';
    proc.stderr.on('data', (d) => { err += d; });
    let stopped = /** @type {Error | null} */ (null);
    proc.on('error', (e) => { if (proc.pid === undefined) fail(e); else stopped = e; });
    proc.on('close', (code) => (!stopped && code === 0 ? done(undefined) : fail(stopped ?? new Error(err.trim() || `ffmpeg exit ${code}`))));
  }), signal);
  try {
    await write(part, { coding, decoding: inputDecoding, together: 2, onPart: (share) => progress(Math.min(0.99, share)),
      encode: async (input, how, target, cwd) => {
        // Never hold an NVENC slot while waiting. Let the final stream copy finish.
        if (!cwd && exportsActive) await beforeProxyPart(signal);
        return run(input, how, target, cwd);
      } });
    await renameWithRetry(part, out, signal);
  } catch (e) {
    try { rmSync(part, { force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* the next run writes over it */ }
    throw e;
  }
}

/**
 * Make one proxy: through a hidden name, renamed once whole. ffmpeg turns a turned video upright (as it is shown),
 * which is the size asked for. `encoder`: the graphics chip's (about x264's quality at crf 23), with the source's
 * color tags, which it keeps only when told them; null for x264. `decoding`: the input options that decode on the chip.
 * @param {string} abs @param {string} out @param {{ w: number, h: number }} size @param {number} fps @param {number} seconds
 * @param {(ratio: number) => void} progress @param {string | null} encoder @param {string[]} decoding
 * @param {AbortSignal} signal @param {boolean} [alpha] @param {boolean} [low] at low priority: it gives way to the editor
 * @param {ProxyRun} [run] @param {WindowPlan} [window]
 */
async function make(abs, out, size, fps, seconds, progress, encoder, decoding, signal, alpha = false, low = false, run, window) {
  mkdirSync(join(out, '..'), { recursive: true });
  const part = `${out}.part.${alpha ? 'webm' : 'mp4'}`;
  const gop = Math.max(1, Math.round(fps * GOP_S));
  const clock = await cameraProxyClock(abs, signal);
  const carry = cameraCarryFilter(clock?.before);
  const cuda = window ?? (!alpha && !carry && encoder === 'h264_nvenc' && decoding[1] === 'cuda' && await cudaScale()
    ? await cudaProxy(abs, size, signal) : null);
  const tags = cuda?.tags ?? (!alpha && (encoder || playbackColorTarget(abs)) ? await colorTagsOf(abs, playbackColorTarget(abs)) : {});
  const conversion = !alpha ? playbackColor(abs, tags) : null;
  const zeroCopy = conversion ? null : cuda?.graph;
  const inputDecoding = zeroCopy ? [...decoding, ...zeroCopy.input] : decoding;
  signal.throwIfAborted();
  if (run?.extra && (!zeroCopy || !roomForTwo())) throw new Error('This proxy requires a dedicated encoder.');
  const filters = window ? window.graph.filter + ",setpts='if(eq(N,0),0,PTS)'"
    : zeroCopy?.filter ?? [carry, conversion?.filter, `scale=${size.w}:${size.h}`].filter(Boolean).join(',');
  const codec = alpha
    ? ['-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '5', '-b:v', '0', '-crf', '29', '-g', String(gop), '-pix_fmt', 'yuva420p', '-auto-alt-ref', '0']
    : encoder
    ? [...(zeroCopy ? [] : ['-pix_fmt', 'nv12']), ...proxyVideoOptions(encoder, size, fps, gop), ...h264ColorTags(conversion?.tags ?? tags)]
    : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-g', String(gop), '-keyint_min', String(gop), '-pix_fmt', 'yuv420p', ...(conversion ? h264ColorTags(conversion.tags) : [])];
  const timing = window ? ['-ss', String(window.from), '-to', String(window.to), '-copyts']
    : clock ? ['-copyts', '-itsoffset', String(-clock.cameraOrigin)] : [];
  if (window && !codec.includes('-bf')) codec.push('-bf', '0');
  const sound = window ? [] : [
    ...(alpha ? ['-c:a', 'libopus'] : ['-c:a', 'aac', '-profile:a', 'aac_low', '-movflags', '+faststart']),
    '-ac', '2', '-b:a', '160k'];
  async function publish() {
    if (window) {
      const copy = await windowPackets(part, signal, undefined, !!window.match);
      if (!copy || !(Number(copy.stream.duration) + 1e-6 >= window.visibleEnd) ||
          (window.match && (!copy.ordered || !copy.keys[0] || !sameStream(copy.stream, window.match))) ||
          copy.times.length !== window.times.length || window.times.some((t, i) => t !== copy.times[i]))
        throw new Error('The drag copy did not preserve the source timestamps.');
    }
    await renameWithRetry(part, out, signal);
  }
  return withNvencSlot(encoder, () => new Promise((done, fail) => {
    const proc = spawn('ffmpeg', ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', ...inputDecoding, ...timing, '-i', abs,
      '-map', '0:V:0', ...(window ? ['-an'] : ['-map', '0:a?']), '-sn', '-dn', '-fps_mode', 'passthrough', '-enc_time_base:v', 'demux', '-vf', filters, ...codec, ...(clock ? ['-movie_timescale', '90000'] : []),
      ...sound, '-progress', 'pipe:1', '-nostats', part], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, signal });
    if (low) try { if (proc.pid) setPriority(proc.pid, 10); } catch { /* left as it is */ }
    let err = '';
    proc.stderr.on('data', (d) => { err += d; });
    if (run && zeroCopy) proc.once('spawn', () => run.cuda(true));
    proc.stdout.on('data', (d) => {
      const at = /out_time_us=(\d+)/.exec(String(d).split('\n').reverse().join('\n'));
      if (at && seconds > 0) progress(Math.min(0.99, Number(at[1]) / 1e6 / seconds));
    });
    /* the part is removed once ffmpeg has let go of it: a stopped one (its signal) is still writing it when the error
       comes, and Windows refuses to delete a file a process holds open */
    const drop = () => { try { rmSync(part, { force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* the next run writes over it */ } };
    let stopped = /** @type {Error | null} */ (null);
    proc.on('error', (e) => {
      if (proc.pid === undefined) { drop(); fail(e); return; }
      stopped = e;
    });
    proc.on('close', (code) => {
      if (run && zeroCopy) run.cuda(false);
      if (!stopped && code === 0 && existsSync(part)) {
        void publish().then(() => done(undefined), (/** @type {unknown} */ e) => { drop(); fail(e); });
        return;
      }
      drop();
      fail(stopped ?? new Error(err.trim() || `ffmpeg exit ${code}`));
    });
  }), signal);
}
