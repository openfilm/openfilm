// Videos a render's browser plays well. A render seeks each video to every frame, and a browser decodes from the key
// frame before the one asked: footage from cameras, phones and stock sites has one every 1 to 4 s, so each frame costs
// the decoding of up to a few hundred. And some footage the browser does not decode at all: ProRes in any browser,
// HEVC on a machine without a chip for it. Before rendering, such a video gets a copy the browser plays, with a key
// frame every quarter second, all but lossless (with its alpha, when it has one), made once and kept in the project's
// cache; the render's pages are served the copy, and the sound is still mixed from the original. A video too long to
// copy whole (an hour's interview, a meeting's recording) gets a copy of the parts the render's film plays of it, each
// frame at its own time in the file: the film plays it as it would the file, and the preview never does.
//
// A video clip graded by LUTs (its style's `--of-lut`, SPEC.md) always gets a copy of its own, graded: its picture read
// at the file's own bit depth into 16-bit RGB, through each LUT in turn, then written as 8-bit H.264 tagged with sRGB's
// transfer. A list naming a color transform file (`.ctf`, `.clf`) is evaluated whole (src/color) and baked into one
// 65-point LUT, which ffmpeg applies the same way. A clip that plays a part of its file (`#t=`) gets a copy of that part
// only, a second either side (gradeRange): a change to its grade never makes a long recording again, and clips that
// play the same part share it. Its picture starts at that part's first second (`from`), which the player adds back. A browser shows only 8 bits of any video, so the grade is made here, before the picture is cut to 8 bits:
// a gradient keeps the steps it would have graded at 10 bits. The preview and the export play the same copy.
//
// A copy is kept for as long as it is used: each says when it was last used and what it is a copy of, and the ones no
// one used for a month, or whose file or LUTs changed since, are swept away (sweepSeek, cache-sweep.mjs).
import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, relative, sep } from 'node:path';
import { colorTagsOf, encoders, h264ColorTags, hardwareEncoder, hardwareOptions, onTheChip } from './encoders.mjs';
import { clipOutsideRanges, kindOf, lutsOf, readFilmFile, srcHref } from './film-doc.mjs';
import { markUsed, sweepCopies } from './cache-sweep.mjs';
import { ffmpeg, hash, kill, outDir } from './media-tools.mjs';
import { fileOf } from './media-links.mjs';

/** A key frame further apart than this is slow to seek to frame by frame. */
const SLOW_GOP_S = 0.5;
/** The copy's key frames: four a second. */
const COPY_GOP_S = 0.25;
/** A longer video is not copied whole: copying it all could take longer than the render it would speed up. A render
    that plays parts of it gets a copy of those parts alone, when they come to no more than this (partsOf). */
const MAX_SECONDS = 10 * 60;
/** A part of a long video is copied with this much either side of what its clips play: a seek lands near its ends. */
const PART_MARGIN_S = 1;
/** Parts closer than this are copied as one: each part decodes the file from the key frame before it. */
const PART_JOIN_S = 2;
/** Bigger than this is not copied at its size (H.264 stops at 4096 on a side in most decoders): left as it is when it
    plays, else copied scaled down to fit. */
const MAX_SIDE = 4096;
/** Changing how copies are made makes new ones (3: a VP9's or an HEVC's alpha was not seen, and its copy was without it;
    4: the encoder put frame times on a grid of its frame rate, so footage whose frames are not on it (30.3 a second, as
    screen and meeting recordings are) had nearly every frame moved, by up to a frame: the one next to it was shown). */
const VERSION = 4;
/** A copy on the graphics chip that writes nothing for this long has hung (VideoToolbox does on some virtual Macs):
    stopped, and made on the processor. */
const STALL_MS = 15_000;

/** @param {string} file @returns {Promise<string>} */
const probe = (file, args) => new Promise((done, fail) => {
  execFile('ffprobe', ['-v', 'error', ...args, file], { maxBuffer: 16 << 20, windowsHide: true }, (error, stdout) => (error ? fail(error) : done(String(stdout))));
});

/** What ffprobe is asked of a video stream to tell whether it has an alpha (hasAlpha). */
const ALPHA_ENTRIES = 'pix_fmt,view_ids_available:stream_tags=alpha_mode';

/**
 * Whether a video stream (as ffprobe tells it, ALPHA_ENTRIES) has an alpha: in its pixel format (ProRes 4444, PNG,
 * QuickTime Animation…), beside its picture as a VP9's is (its `alpha_mode` tag), or as a second layer, as Apple's HEVC
 * with alpha has it, its pixel format plain yuv420p (ffprobe 7.1 and later list the layers; a spatial video's second
 * view counts too, and is left alone the same way). An older ffprobe ignores the entry it does not know.
 * @param {{ pix_fmt?: string, view_ids_available?: string, tags?: { alpha_mode?: string } }} stream
 */
export function hasAlpha(stream) {
  return /^(yuva|rgba|bgra|argb|abgr|gbrap|ya)/.test(String(stream.pix_fmt))
    || stream.tags?.alpha_mode === '1'
    || String(stream.view_ids_available ?? '').includes(',');
}

/**
 * How far apart the key frames of `file`'s picture are (s), among the packets of its first 20 s (read, not decoded): a
 * seek decodes from the key frame before it, so the further apart they are, the slower a seek. Null when it cannot tell.
 * @param {string} file @returns {Promise<number | null>}
 */
export async function keyFrameGap(file) {
  let keys = 0, span = 0;
  try {
    const lines = (await probe(file, ['-select_streams', 'v:0', '-read_intervals', '%+20', '-show_entries', 'packet=pts_time,flags', '-of', 'csv=p=0'])).trim().split('\n');
    let first = null, last = null;
    for (const line of lines) {
      const [pts, flags] = line.split(',');
      const t = Number(pts);
      if (!Number.isFinite(t)) continue;
      first ??= t;
      last = t;
      if (flags?.startsWith('K')) keys++;
    }
    span = first == null || last == null ? 0 : last - first;
  } catch { return null; }
  return keys === 0 || span <= 0 ? null : span / keys;
}

/**
 * What a copy of `file` would be made from: its first video stream, when it is one worth copying (8-bit 4:2:0, no
 * alpha, not too big or long, key frames far apart). Null when it is better left alone. `long`: a video longer than a
 * whole copy is made of is told too (its `seconds` say so), for a copy of some parts of it.
 * @param {string} file @param {{ long?: boolean }} [options]
 */
export async function slowSeeking(file, { long = false } = {}) {
  let info;
  try {
    info = JSON.parse(await probe(file, ['-select_streams', 'v:0', '-show_entries', `stream=width,height,avg_frame_rate,${ALPHA_ENTRIES}:format=duration`, '-of', 'json']));
  } catch { return null; }
  const stream = info.streams?.[0];
  const seconds = Number(info.format?.duration);
  if (!stream || !['yuv420p', 'yuvj420p'].includes(String(stream.pix_fmt)) || hasAlpha(stream)) return null;
  if (!(seconds > 0) || (seconds > MAX_SECONDS && !long) || stream.width > MAX_SIDE || stream.height > MAX_SIDE) return null;
  const [n, d] = String(stream.avg_frame_rate).split('/').map(Number);
  const fps = n > 0 && d > 0 ? n / d : 30;
  const gap = await keyFrameGap(file);
  if (gap == null) return null;
  return gap > SLOW_GOP_S ? { fps, seconds, w: Number(stream.width), h: Number(stream.height) } : null;
}

/** Every Chromium decodes these by itself, with its own decoders, on any machine: no need to ask it. */
export const decodedAnywhere = (/** @type {{ codec_name?: string, pix_fmt?: string }} */ s) =>
  (s.codec_name === 'h264' && ['yuv420p', 'yuvj420p'].includes(String(s.pix_fmt))) || ['vp8', 'vp9', 'av1'].includes(String(s.codec_name));

/**
 * The parts of a video a copy of some of it holds: `played` (source seconds, `[from, to]` each, as clips play them)
 * PART_MARGIN_S either side, within [0, `seconds`], those under PART_JOIN_S apart joined, in order. Null for none.
 * @param {[number, number][]} played @param {number} [seconds] the video's length
 * @returns {[number, number][] | null}
 */
export function partsOf(played, seconds = Infinity) {
  const round = (/** @type {number} */ t) => Math.round(t * 1000) / 1000;
  const joined = joinSpans(played.filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b >= a)
    .map(([a, b]) => /** @type {[number, number]} */ ([round(Math.max(0, a - PART_MARGIN_S)), round(Math.min(seconds, b + PART_MARGIN_S))])));
  return joined.length ? joined : null;
}

/** Spans in order, those under PART_JOIN_S apart joined. @param {[number, number][]} spans @returns {[number, number][]} */
function joinSpans(spans) {
  /** @type {[number, number][]} */
  const joined = [];
  for (const [a, b] of spans.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0])) {
    const last = joined.at(-1);
    if (last && a - last[1] < PART_JOIN_S) last[1] = Math.max(last[1], b);
    else joined.push([a, b]);
  }
  return joined;
}

/**
 * What a render needs of a video: a copy because its browser does not decode it here (`unplayable`: ProRes in any
 * browser, HEVC without a chip for it, 10-bit H.264…, asked of the browser itself with `plays`; `alpha` when its
 * picture has one to keep), or because it seeks slowly (`slow`, slowSeeking, only when `slow` is asked for); null for
 * neither. `w` and `h` are the copy's size: `scaled` when that is smaller than the video's. A video too long to copy
 * whole that seeks slowly, of which the render plays only `played` (source seconds), gets a copy of those `parts`
 * (partsOf) when they come to no more than a whole copy would be: an hour's interview of which a film plays a few
 * minutes.
 * @param {string} file @param {{ plays?: (file: string) => Promise<boolean>, slow?: boolean, played?: [number, number][] | null }} [options]
 * @returns {Promise<{ why: 'unplayable' | 'slow', fps: number, w: number, h: number, alpha: boolean, scaled?: true, parts?: [number, number][] } | null>}
 */
export async function copyNeed(file, { plays, slow = true, played = null } = {}) {
  let info;
  try {
    info = JSON.parse(await probe(file, ['-select_streams', 'v:0', '-show_entries', `stream=codec_name,width,height,avg_frame_rate,${ALPHA_ENTRIES}`, '-of', 'json']));
  } catch { return null; }
  const stream = info.streams?.[0];
  if (!stream) return null;
  const w = Number(stream.width), h = Number(stream.height);
  if (plays && !decodedAnywhere(stream) && !(await plays(file))) {
    const [n, d] = String(stream.avg_frame_rate).split('/').map(Number);
    const alpha = hasAlpha(stream);
    const need = { why: /** @type {const} */ ('unplayable'), fps: n > 0 && d > 0 ? n / d : 30, w, h, alpha };
    /* too big to copy at its size: scaled down to fit, its sides even. The film draws a video scaled to its clip's box,
       which the original's size sets, so it is placed the same; left out, it would draw nothing at all */
    const fit = MAX_SIDE / Math.max(w, h);
    if (fit >= 1) return need;
    const even = (/** @type {number} */ side) => Math.max(2, Math.round((side * fit) / 2) * 2);
    return { ...need, w: even(w), h: even(h), scaled: /** @type {const} */ (true) };
  }
  if (w > MAX_SIDE || h > MAX_SIDE) return null;
  const slowly = slow ? await slowSeeking(file, { long: Boolean(played?.length) }) : null;
  if (!slowly) return null;
  const need = { why: /** @type {const} */ ('slow'), fps: slowly.fps, w: slowly.w, h: slowly.h, alpha: false };
  if (slowly.seconds <= MAX_SECONDS) return need;
  const parts = partsOf(played ?? [], slowly.seconds);
  return parts && parts.reduce((n, [a, b]) => n + b - a, 0) <= MAX_SECONDS ? { ...need, parts, seconds: slowly.seconds } : null;
}

/** Where `file`'s copy is kept in `root`'s cache, by the file's version: the path without its extension. */
const copyBase = (/** @type {string} */ file, /** @type {string} */ root, /** @type {import('node:fs').Stats} */ stat) =>
  join(root, '.film', 'cache', 'seek', hash(Buffer.from(`${VERSION}\0${file}\0${stat.size}\0${stat.mtimeMs}`)));

/** What a copy of `file` says it is a copy of (cache-sweep.mjs): the file as its name was made from it (copyBase). */
const sourceNote = (/** @type {string} */ file, /** @type {import('node:fs').Stats} */ stat) => ({ v: VERSION, file, size: stat.size, mtimeMs: stat.mtimeMs });

/** @type {Map<string, { copy: string | null, at: number }>} what madeCopy found, by file and version */
const found = new Map();
/**
 * The copy of `file` already made in `root`'s cache (seekableCopies), or null; nothing is made. Asked on every request
 * a playing video makes, so a copy found is remembered, and one not found is looked for again a moment later; at once
 * with `recheck` (asked from another thread than the one that makes copies, which would hear of a new one too late).
 * One found is said to be used (cache-sweep.mjs).
 * @param {string} file @param {string} root @param {{ recheck?: boolean }} [options]
 */
export function madeCopy(file, root, { recheck = false } = {}) {
  let stat;
  try { stat = statSync(file); } catch { return null; }
  const key = `${root}\0${file}\0${stat.size}\0${stat.mtimeMs}`;
  const hit = found.get(key);
  if (hit && (hit.copy ? existsSync(hit.copy) : !recheck && Date.now() - hit.at < 2000)) {
    if (hit.copy) markUsed(hit.copy, sourceNote(file, stat));
    return hit.copy;
  }
  const base = copyBase(file, root, stat);
  const copy = [`${base}.mp4`, `${base}.webm`].find((f) => existsSync(f)) ?? null;
  found.set(key, { copy, at: Date.now() });
  if (copy) markUsed(copy, sourceNote(file, stat));
  return copy;
}

/**
 * The files of a film's video clips: film.html at `film` (a path in `root`, as a URL says it), as a render, a look or
 * a still of it plays them. `ungraded`: only those of clips not graded by LUTs (a graded one plays its graded copy).
 * @param {string} root @param {string} film @param {{ ungraded?: boolean, timeline?: string, renderRanges?: [number, number][] }} [options]
 */
export function filmVideos(root, film, { ungraded = false, timeline, renderRanges } = {}) {
  let doc;
  try { doc = readFilmFile(timeline ?? readFileSync(join(root, decodeURI(film)), 'utf8')).doc; } catch { return []; }
  const files = new Set();
  for (const track of doc?.tracks ?? []) {
    if (renderRanges && track.hidden) continue;
    for (const clip of track.clips) {
      if (kindOf(clip) !== 'video' || (ungraded && lutsOf(clip).length) || (renderRanges && clip.disabled) || clipOutsideRanges(clip, renderRanges)) continue;
      try { files.add(fileOf(root, film, srcHref(clip.src))); } catch { /* a source out of the folder: not served either */ }
    }
  }
  return [...files];
}

/**
 * What the film's video clips play of each of their files, as filmVideos finds them (its clips that are on): the
 * source seconds of each clip (`#t=`), or null for a file a clip plays all of (no `#t=` end).
 * @param {string} root @param {string} film @param {{ timeline?: string, renderRanges?: [number, number][] }} [options]
 * @returns {Map<string, [number, number][] | null>}
 */
export function filmVideoParts(root, film, { timeline, renderRanges } = {}) {
  /** @type {Map<string, [number, number][] | null>} */
  const played = new Map();
  let doc;
  try { doc = readFilmFile(timeline ?? readFileSync(join(root, decodeURI(film)), 'utf8')).doc; } catch { return played; }
  for (const track of doc?.tracks ?? []) {
    if (renderRanges && track.hidden) continue;
    for (const clip of track.clips) {
      if (kindOf(clip) !== 'video' || clip.disabled || clipOutsideRanges(clip, renderRanges)) continue;
      let file;
      try { file = fileOf(root, film, srcHref(clip.src)); } catch { continue; }
      const time = clip.time?.length === 2 && clip.time.every(Number.isFinite) ? /** @type {[number, number]} */ ([clip.time[0], clip.time[1]]) : null;
      const before = played.get(file);
      if (before === null) continue;
      played.set(file, time ? [...(before ?? []), time] : null);
    }
  }
  return played;
}

/**
 * In a page: whether the browser shows the first frame of the video at `url`. One it does not decode (ProRes; HEVC
 * without a chip for it) fails at once, or loads it and shows nothing: a file it can read but not decode has no
 * picture, and a film drawn from it is black.
 * @param {string} url
 */
export const firstFrame = (url) => new Promise((done) => {
  const video = document.createElement('video');
  video.muted = true;
  video.preload = 'auto';
  const end = (/** @type {boolean} */ shown) => { clearTimeout(timer); video.removeAttribute('src'); video.load(); done(shown); };
  const timer = setTimeout(() => end(false), 10_000);
  /* `loadeddata` says the file loaded, not that a picture came: a browser that cannot decode it (HEVC without a
     decoder for it) says it too, and shows nothing. A picture is what plays: without one, the file needs a copy
     the browser can play */
  video.addEventListener('loadeddata', () => end(video.videoWidth > 0), { once: true });
  video.addEventListener('error', () => end(false), { once: true });
  video.src = url;
});

/**
 * The copies `browser` needs of `files` to show them (seekableCopies, kept in `root`'s cache), each file asked of the
 * browser itself through a page that loads it from the site at `origin`, which serves `root`. `slow`: slow-seeking
 * ones too. A map from a file to its copy; it never fails: a video that can't be copied stays as it is, and is told
 * to `failed`. `played`: what the render plays of each file (filmVideoParts), for a copy of the parts of a long one.
 * @param {import('playwright-core').Browser} browser @param {string} origin @param {string} root @param {string[]} files
 * @param {{ signal?: AbortSignal, slow?: boolean, fine?: boolean, failed?: (file: string) => void, played?: Map<string, [number, number][] | null> }} [options]
 */
export async function browserCopies(browser, origin, root, files, { signal, slow = false, fine = false, failed, played } = {}) {
  if (!files.length) return new Map();
  /** @type {Promise<import('playwright-core').Page> | null} */
  let tester = null;
  const plays = async (/** @type {string} */ file) => {
    tester ??= browser.newPage();
    const url = `${origin.replace(/\/$/, '')}/${relative(root, file).split(sep).map(encodeURIComponent).join('/')}`;
    return (await tester).evaluate(firstFrame, url).catch(() => false);
  };
  try {
    return await seekableCopies(files, root, { signal, plays, slow, fine, failed, played });
  } catch {
    return new Map();
  } finally {
    if (tester) await (await tester).close().catch(() => {});
  }
}

/**
 * The copy of each of `files` that needs one (copyNeed), made in `root`'s cache (or found there from before): a map
 * from a file to its copy. A file that is fine as it is, or whose copy fails, is not in it; one whose copy fails is
 * told to `failed`. `plays`: whether the render's browser decodes a file; `slow`: whether slow-seeking ones get a copy
 * too (a render of more than a moment). `fine`: copies for a master export, kept apart from the preview's: as near the
 * file as a browser plays, so a dark gradient keeps its grain instead of breaking into bands. `played`: what the render
 * plays of each file (filmVideoParts): a slow-seeking file too long to copy whole gets a copy of those parts
 * (copyNeed), named by them, which only that render's film plays (partialCopy): the preview never finds it.
 * @param {string[]} files @param {string} root
 * @param {{ signal?: AbortSignal, plays?: (file: string) => Promise<boolean>, slow?: boolean, fine?: boolean, failed?: (file: string) => void, played?: Map<string, [number, number][] | null> }} [options]
 */
export async function seekableCopies(files, root, { signal, plays, slow = true, fine = false, failed, played } = {}) {
  const copies = new Map();
  outDir(root, 'seek');
  /* two at a time: on the processor each one keeps several cores busy; on the graphics chip it leaves them free */
  const queue = [...new Set(files)];
  const worker = async () => {
    for (let file = queue.shift(); file; file = queue.shift()) {
      if (signal?.aborted) return;
      let stat;
      try { stat = statSync(file); } catch { continue; }
      const base = copyBase(file, root, stat);
      /* madeCopy finds it from now on, without waiting out a miss it remembers; it is used now, whichever it is */
      const known = (/** @type {string} */ copy) => {
        copies.set(file, copy);
        /* one of some parts goes a day after its last use (staleCopy): a film edited since plays other parts */
        markUsed(copy, partialCopy(copy) ? { ...sourceNote(file, stat), partial: true } : sourceNote(file, stat));
        if (!copy.endsWith(FINE) && !partialCopy(copy)) found.set(`${root}\0${file}\0${stat.size}\0${stat.mtimeMs}`, { copy, at: Date.now() });
      };
      /* a copy of the parts a render plays of a long file: named by them (and the copy whole, were one there, first) */
      const wanted = played?.get(file) ? partsOf(/** @type {[number, number][]} */ (played.get(file))) : null;
      const ofParts = wanted ? `${base}-p${hash(Buffer.from(JSON.stringify(wanted))).slice(0, 8)}` : null;
      const made = [fine ? `${base}${FINE}` : `${base}.mp4`, `${base}.webm`, ...(ofParts ? [fine ? `${ofParts}${FINE}` : `${ofParts}.mp4`] : [])].find((f) => existsSync(f));
      if (made) { known(made); continue; }
      const need = await copyNeed(file, { plays, slow, played: wanted ? played?.get(file) : null });
      if (!need) continue;
      /* with an alpha to keep: VP9, which every Chromium decodes with its alpha; else H.264 */
      const named = need.parts && ofParts ? ofParts : base;
      const out = need.alpha ? `${base}.webm` : fine ? `${named}${FINE}` : `${named}.mp4`;
      /* one copy of a file at a time in this process (pages drawn at once may share a source): a render asking for one
         being made waits for it, and makes it itself when the render making it was cancelled */
      const shared = () => {
        let job = making.get(out);
        if (!job) {
          job = makeCopy(file, out, need, signal, fine && !need.alpha).finally(() => making.delete(out));
          making.set(out, job);
        }
        return job;
      };
      let result = await shared();
      if (result === 'cancelled' && !signal?.aborted) result = await shared();
      if (result === 'made') known(out);
      else if (result === 'failed') failed?.(file);
    }
  };
  await Promise.all([worker(), worker()]);
  return copies;
}

/**
 * What a copy is made as (copyNeed): its frame rate and size (`scaled` when smaller than the video's), its alpha; a
 * graded one (gradeNeed) also the LUTs, by their names in the copy's folder (a 1D one `oneD`), and the matrix its
 * picture is read into RGB with; a copy of some parts of a long video (copyNeed) the parts, and the video's length.
 * @typedef {{ fps: number, w: number, h: number, alpha: boolean, scaled?: true, luts?: { name: string, oneD: boolean }[], matrix?: string, range?: { from: number, to: number }, parts?: [number, number][], seconds?: number }} CopyNeed
 */

/** The end of a master export's copy's name, beside the preview's `.mp4`. */
const FINE = '-fine.mp4';
/** Whether a copy holds some parts of its video only (seekableCopies): played by the render it was made for, never by the preview. @param {string} copy */
export const partialCopy = (copy) => /-p[0-9a-f]{8}(?:-fine)?\.mp4$/.test(copy);

/** @type {Map<string, Promise<'made' | 'failed' | 'cancelled'>>} the copies being made in this process, by their path */
const making = new Map();

/**
 * `file`'s copy written to `out`, under a name of its own until it is whole: another process making the same copy
 * never writes the same file, and the one renamed last is kept (the same picture). One that cannot replace a copy
 * already there (Windows, while a browser reads it) uses that copy.
 * `fine`: x264 on the processor at a quality near lossless, its grain kept (the chip's encoder at its bitrate smooths a
 * dark gradient's dither into bands). `need.luts`: graded by these LUT files, in `out`'s folder (gradeFilter).
 * @param {string} file @param {string} out @param {CopyNeed} need @param {AbortSignal} [signal]
 * @param {boolean} [fine]
 * @returns {Promise<'made' | 'failed' | 'cancelled'>}
 */
async function makeCopy(file, out, need, signal, fine = false) {
  if (signal?.aborted) return 'cancelled';
  const gop = Math.max(1, Math.round(need.fps * COPY_GOP_S));
  const part = `${out}.part-${process.pid}-${randomBytes(4).toString('hex')}${extname(out)}`;
  /* all but lossless: about 19 Mbps at 1080p and 30 fps; the chip's encoder keeps the source's color tags only
     when told them */
  const bits = Math.min(120e6, Math.max(4e6, ((need.w * need.h) || 1920 * 1080) * need.fps * 0.3));
  /* decoded and written on the graphics chip when it can (encoders.mjs), else on the processor */
  let stalled = false;
  /**
   * One ffmpeg: the picture of `input` (its options and `-i`) encoded with `coding` into `target`, the same frames at
   * the same times (passthrough: no frame is added or dropped; and the frames' times as the file says them, not put
   * on a grid of its frame rate, which a file at 30.3 frames a second does not fit), the picture only. On the chip,
   * `target` must keep growing: one that does not for STALL_MS is stopped.
   * @param {string[]} input @param {string[]} coding @param {string} target @param {boolean} chip @param {Record<string, string>} [where]
   */
  const encode = async (input, coding, target, chip, where = {}) => {
    /* cancelled a moment before this encoder: none is started */
    if (signal?.aborted) throw new Error('cancelled');
    const copied = coding[0] === '-c' && coding[1] === 'copy';
    const run = ffmpeg([...input, '-map', '0:v:0', '-an', '-sn', '-dn', ...(copied ? [] : ['-fps_mode', 'passthrough', '-enc_time_base', 'demux']), ...coding, target], where);
    /* its whole tree: an ffmpeg that is a shim (Windows' package managers) runs the real one as its child */
    const stop = () => kill(run.proc);
    signal?.addEventListener('abort', stop, { once: true });
    /* cancelled while the source's color tags were read, a moment before the encoder started: an abort that has
       happened is never heard, and the copy would be made to its end for a render that is gone */
    if (signal?.aborted) stop();
    let watch;
    const hung = new Promise((_, fail) => {
      if (!chip) return;
      let size = -1, since = Date.now();
      watch = setInterval(() => {
        let now = 0;
        try { now = statSync(target).size; } catch { /* not there yet */ }
        if (now !== size) { size = now; since = Date.now(); return; }
        if (Date.now() - since < STALL_MS) return;
        stalled = true;
        clearInterval(watch);
        stop();
        /* given a moment to end, so the next try never writes the part with it */
        const ended = run.done.catch(() => {});
        Promise.race([ended, new Promise((r) => setTimeout(r, 5000).unref())]).then(() => fail(new Error(`the graphics chip wrote nothing for ${STALL_MS / 1000} s`)));
      }, 1000);
    });
    try { await Promise.race([run.done, hung]); } finally { clearInterval(watch); signal?.removeEventListener('abort', stop); }
  };
  const make = async (/** @type {string | null} */ encoder, /** @type {string[]} */ decoding) => {
    const chip = Boolean(encoder) || decoding.length > 0;
    /* a chip that hung is not tried again for this copy: straight to the processor */
    if (chip && stalled) throw new Error('the graphics chip hung');
    /* cancelled while the chip was asked what it can do, before any encoder: none is started */
    if (signal?.aborted) throw new Error('cancelled');
    /* graded: the LUTs read from the copy's folder by names with nothing to escape (gradeLuts) */
    const graded = need.luts?.length ? gradeFilter(need, need.alpha ? 'yuva420p' : encoder ? 'nv12' : 'yuv420p') : null;
    const coding = [
      ...(graded ? ['-vf', graded] : need.scaled ? ['-vf', `scale=${need.w}:${need.h}`] : []),
      ...(need.alpha ? ['-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '0', '-crf', '18', '-row-mt', '1', '-deadline', 'realtime', '-cpu-used', '8',
        '-g', String(gop), '-keyint_min', String(gop), '-auto-alt-ref', '0', ...(graded ? GRADED_VP9_TAGS : [])]
        : encoder ? ['-pix_fmt', 'nv12', ...hardwareOptions(encoder, bits, { gop }), ...h264ColorTags(graded ? GRADED_TAGS : await colorTagsOf(file))]
          : ['-c:v', 'libx264', ...(fine ? ['-preset', 'veryfast', '-crf', '8', '-tune', 'grain'] : ['-preset', 'superfast', '-crf', '16']), '-g', String(gop), '-keyint_min', String(gop), '-pix_fmt', 'yuv420p',
            ...(graded ? h264ColorTags(GRADED_TAGS) : [])]),
    ];
    if (need.parts) return encodeParts(coding, decoding, chip);
    /* a part of the file (need.range): from its first second, its picture starting at 0 */
    const trim = need.range ? ['-ss', String(need.range.from), '-t', String(need.range.to - need.range.from)] : [];
    await encode([...decoding, ...trim, '-i', file], coding, part, chip, graded ? { cwd: dirname(out) } : {});
  };
  /* the parts of a long file (need.parts): each encoded with its own frames' times (writeParts); the join copied */
  const encodeParts = (/** @type {string[]} */ coding, /** @type {string[]} */ decoding, /** @type {boolean} */ chip) =>
    writeParts(file, part, { parts: need.parts ?? [], seconds: need.seconds, coding, decoding, together: chip ? 3 : 2,
      encode: (input, how, out) => encode(input, how, out, chip && !(how[0] === '-c' && how[1] === 'copy')) });
  /* a part that cannot be removed (Windows, a moment after its encoder ends) stays in the cache folder: it never fails
     the render that asked for the copy */
  const drop = () => { try { rmSync(part, { force: true }); } catch { /* left */ } };
  try {
    /* one with an alpha all on the processor: the chip's decoding (VideoToolbox) drops an HEVC's alpha layer, and says
       nothing */
    if (need.alpha || fine) await make(null, []);
    else await onTheChip(await hardwareEncoder('h264', await encoders()), make, signal);
  } catch {
    drop();
    return signal?.aborted ? 'cancelled' : 'failed';
  }
  /* a file a virus scanner or the indexer holds for a moment refuses to move on Windows (EPERM, EACCES, EBUSY): tried
     again for a few seconds before the copy counts as not made */
  for (let i = 1; ; i++) {
    try {
      renameSync(part, out);
      return 'made';
    } catch (e) {
      if (existsSync(out)) { drop(); return 'made'; }
      if (i >= 12 || !['EPERM', 'EACCES', 'EBUSY'].includes(/** @type {NodeJS.ErrnoException} */ (e).code ?? '')) { drop(); return 'failed'; }
      await new Promise((r) => setTimeout(r, i * 100));
    }
  }
}

/**
 * `parts` of `file` (source seconds, as partsOf gives them) written to `target`, an MP4 whose every frame is where it is
 * in the file: each part encoded on its own with its frames' times (`-copyts`), from the frame at or after its start
 * (read from the packets there, not decoded), then the parts put one after another, each said to last until the next
 * one's first frame (in whole microseconds, so its offset comes to that frame's time exactly). Between two parts it
 * holds the frame before: what plays only these parts never sees it. With the file's first frame and its last, it
 * begins where the file does and is as long. No B-frames: their order put back across the joins kept a browser waiting
 * seconds for a frame it never showed. `encode(input, coding, out)` runs one ffmpeg: `input` its options and `-i`,
 * `coding` its output options (the picture's encoding, then the part's own), into `out`; `together` parts at once;
 * `onPart` told the share of parts written.
 * @param {string} file @param {string} target
 * @param {{ parts: [number, number][], seconds?: number, coding: string[], decoding?: string[], together?: number,
 *   encode: (input: string[], coding: string[], out: string) => Promise<unknown>, onPart?: (share: number) => void }} how
 */
export async function writeParts(file, target, { parts, seconds = Infinity, coding, decoding = [], together = 2, encode, onPart }) {
  const ends = /** @type {[number, number][]} */ (Number.isFinite(seconds) ? [[0, 0.1], [Math.max(0, seconds - 0.3), seconds]] : [[0, 0.1]]);
  const spans = joinSpans([...parts, ...ends]);
  const firsts = await Promise.all(spans.map(async ([a]) => {
    const at = (await probe(file, ['-select_streams', 'v:0', '-read_intervals', `${a}%${a + 3}`, '-show_entries', 'packet=pts_time', '-of', 'csv=p=0']))
      .trim().split('\n').map(Number).filter((t) => Number.isFinite(t) && t >= a - 1e-6);
    return at.length ? Math.min(...at) : null;
  }));
  /* at least a frame each: a part shorter than its first frame's length would write nothing */
  const kept = spans.flatMap(([, b], i) => (firsts[i] == null ? [] : [{ from: /** @type {number} */ (firsts[i]), to: Math.max(b, /** @type {number} */ (firsts[i]) + 0.05) }]));
  if (!kept.length) throw new Error('no frames in the parts');
  const work = mkdtempSync(join(tmpdir(), 'openfilm-parts-'));
  try {
    const queue = kept.map((_, i) => i);
    let written = 0;
    const one = async () => {
      for (let i = queue.shift(); i !== undefined; i = queue.shift()) {
        const { from, to } = kept[i];
        await encode([...decoding, '-ss', String(from), '-to', String(to), '-copyts', '-i', file], [...coding, '-bf', '0', '-muxdelay', '0', '-muxpreload', '0', '-f', 'mpegts'], join(work, `${i}.ts`));
        onPart?.(++written / kept.length);
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(kept.length, together)) }, one));
    const us = kept.map((k) => Math.round(k.from * 1e6));
    writeFileSync(join(work, 'parts.ffconcat'), `${['ffconcat version 1.0', ...kept.flatMap((_, i) => [`file '${i}.ts'`, ...(i + 1 < kept.length ? [`duration ${(us[i + 1] - us[i]) / 1e6}`] : [])])].join('\n')}\n`);
    await encode(['-f', 'concat', '-safe', '0', '-i', join(work, 'parts.ffconcat')], ['-c', 'copy'], target);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/* ── graded copies ────────────────────────────────────────────────────────── */

/** A graded copy's color: BT.709, with sRGB's transfer, which every browser shows as its pixels are (tagged BT.709's,
    Chromium on a Mac changes its tones once more). */
const GRADED_TAGS = { color_primaries: 'bt709', color_transfer: 'iec61966-2-1', color_space: 'bt709', color_range: 'tv' };
const GRADED_VP9_TAGS = ['-color_primaries', 'bt709', '-color_trc', 'iec61966-2-1', '-colorspace', 'bt709', '-color_range', 'tv'];

/**
 * The filter that grades a copy's picture: read into 16-bit RGB at the source's own depth (`need.matrix`: how its YUV
 * is read, auto from its tags), through each LUT in turn (tetrahedral, as graders' tools do), then into `pix`
 * (BT.709's matrix, video range), tagged as GRADED_TAGS says.
 * @param {CopyNeed} need @param {string} pix
 */
export function gradeFilter(need, pix) {
  return [
    `scale=${need.scaled ? `w=${need.w}:h=${need.h}:` : ''}in_color_matrix=${need.matrix ?? 'auto'}`,
    `format=${need.alpha ? 'gbrap16le' : 'gbrp16le'}`,
    ...(need.luts ?? []).map((lut) => (lut.oneD ? `lut1d=file=${lut.name}` : `lut3d=file=${lut.name}:interp=tetrahedral`)),
    'scale=out_color_matrix=bt709:out_range=tv',
    `format=${pix}`,
    'setparams=color_primaries=bt709:color_trc=iec61966-2-1:colorspace=bt709:range=tv',
  ].join(',');
}

/** @type {Map<string, { content: string, oneD: boolean }>} each LUT file's contents, by its path and version */
const lutFacts = new Map();
/**
 * A LUT file's contents, as a hash (`content`), and whether it is a 1D one (`.cube`'s LUT_1D_SIZE); null when it can't
 * be read. Read once a version: a 65-point LUT is several MB.
 * @param {string} file @param {Buffer} [body] its bytes, read already
 */
function lutOf(file, body) {
  let stat;
  try { stat = statSync(file); } catch { return null; }
  const key = `${file}\0${stat.size}\0${stat.mtimeMs}`;
  let facts = body ? undefined : lutFacts.get(key);
  if (!facts) {
    try { body ??= readFileSync(file); } catch { return null; }
    facts = { content: createHash('sha1').update(body).digest('hex').slice(0, 16), oneD: /^[ \t]*LUT_1D_SIZE\b/m.test(body.toString('latin1')) };
    lutFacts.set(key, facts);
  }
  return facts;
}

/** Seconds a graded copy of a part of its file keeps on each side of it: room to scrub past a cut. */
const GRADE_MARGIN = 1;
/**
 * The part of its file a graded copy holds for a clip playing `time` ([in, out] source seconds, its `#t=`): whole
 * seconds around it with GRADE_MARGIN either side, so nearby clips of a file share it; null (the whole file) without.
 * @param {readonly number[] | null | undefined} time @returns {{ from: number, to: number } | null}
 */
export function gradeRange(time) {
  if (!time || time.length !== 2 || !(time[1] > time[0])) return null;
  return { from: Math.max(0, Math.floor(time[0] - GRADE_MARGIN)), to: Math.ceil(time[1] + GRADE_MARGIN) };
}

/**
 * The name of `file`'s copy graded by `luts` (LUT files, in order), by the file's version, the LUTs' contents,
 * `fine` (a master export's) and the part of the file it holds (`range`, gradeRange; null: all of it): a LUT
 * changed in place makes a new copy. Null when one of them can't be read. A copy without LUTs is named as ever
 * (copyBase).
 * @param {string} file @param {string[]} luts @param {boolean} [fine] @param {{ from: number, to: number } | null} [range]
 */
export function gradeKey(file, luts, fine = false, range = null) {
  let stat;
  try { stat = statSync(file); } catch { return null; }
  const contents = [];
  for (const lut of luts) {
    const facts = lutOf(lut);
    if (!facts) return null;
    contents.push(facts.content);
  }
  return hash(Buffer.from(`${VERSION}\0${file}\0${stat.size}\0${stat.mtimeMs}\0graded${fine ? ' fine' : ''}${range ? ` ${range.from}-${range.to}` : ''}\0${contents.join('\0')}`));
}

/** The graded copy named `key` (gradeKey) in `root`'s cache, or null; nothing is said of its use. @param {string} root @param {string} key */
function gradedFile(root, key) {
  if (!/^[0-9a-f]{12}$/.test(key)) return null;
  const base = join(root, '.film', 'cache', 'seek', key);
  return [`${base}.mp4`, `${base}.webm`].find((f) => existsSync(f)) ?? null;
}

/**
 * The graded copy named `key` (gradeKey) made in `root`'s cache, or null. One found is said to be used
 * (cache-sweep.mjs). @param {string} root @param {string} key
 */
export function gradedCopy(root, key) {
  const copy = gradedFile(root, key);
  if (copy) markUsed(copy);
  return copy;
}

/**
 * What a graded copy says it is a copy of (cache-sweep.mjs): its file, as sourceNote, and each LUT file as it is. Null
 * when one of them can't be read.
 * @param {{ file: string, luts: string[] }} grade
 */
function gradeNote({ file, luts }) {
  try {
    return { ...sourceNote(file, statSync(file)), luts: luts.map((lut) => { const stat = statSync(lut); return { file: lut, size: stat.size, mtimeMs: stat.mtimeMs }; }) };
  } catch {
    return null;
  }
}

/**
 * The film's video clips graded by LUTs (lutsOf): film.html at `film` (a path in `root`, as a URL says it), each one's
 * file, LUT files and the part of the file it plays (gradeRange), once each.
 * @param {string} root @param {string} film @param {{ timeline?: string, renderRanges?: [number, number][] }} [options]
 * @returns {{ file: string, luts: string[], range: { from: number, to: number } | null }[]}
 */
export function filmGrades(root, film, { timeline, renderRanges } = {}) {
  let doc;
  try { doc = readFilmFile(timeline ?? readFileSync(join(root, decodeURI(film)), 'utf8')).doc; } catch { return []; }
  const grades = new Map();
  for (const track of doc?.tracks ?? []) {
    if (renderRanges && track.hidden) continue;
    for (const clip of track.clips) {
      const luts = lutsOf(clip);
      if (!luts.length || (renderRanges && clip.disabled) || clipOutsideRanges(clip, renderRanges)) continue;
      try {
        const range = gradeRange(clip.time);
        const grade = { file: fileOf(root, film, srcHref(clip.src)), luts: luts.map((lut) => fileOf(root, film, srcHref(lut))), range };
        grades.set([grade.file, range ? `${range.from}-${range.to}` : '', ...grade.luts].join('\0'), grade);
      } catch { /* a source or a LUT out of the folder: not served either */ }
    }
  }
  return [...grades.values()];
}

/**
 * What `file`'s graded copy is made as (CopyNeed, without its LUTs): every graded clip gets one, whatever its codec, so
 * only a side past H.264's scales it down. A picture whose tags say nothing of its matrix is read as BT.709, as a
 * browser shows it. Null when ffprobe finds no picture in it.
 * @param {string} file @returns {Promise<CopyNeed | null>}
 */
async function gradeNeed(file) {
  let info;
  try {
    info = JSON.parse(await probe(file, ['-select_streams', 'v:0', '-show_entries', `stream=width,height,avg_frame_rate,color_space,${ALPHA_ENTRIES}`, '-of', 'json']));
  } catch { return null; }
  const stream = info.streams?.[0];
  const w = Number(stream?.width), h = Number(stream?.height);
  if (!(w > 0 && h > 0)) return null;
  const [n, d] = String(stream.avg_frame_rate).split('/').map(Number);
  const fit = MAX_SIDE / Math.max(w, h);
  const even = (/** @type {number} */ side) => Math.max(2, Math.round((side * fit) / 2) * 2);
  return {
    fps: n > 0 && d > 0 ? n / d : 30,
    ...(fit < 1 ? { w: even(w), h: even(h), scaled: /** @type {const} */ (true) } : { w, h }),
    alpha: hasAlpha(stream),
    matrix: !stream.color_space || stream.color_space === 'unknown' ? 'bt709' : 'auto',
  };
}

/** A color transform file, evaluated by src/color rather than read by ffmpeg. */
const TRANSFORM = /\.(ctf|clf)$/i;
/** Points on each side of the LUT a list of transforms is baked into (measured on real footage through a strong
    grade and ACES 2's output: 0.1 of an 8-bit code on average, p99.9 under 3; a colour graded past the display's
    gamut can land a few codes off at its edge, as with any LUT) */
const BAKED_SIZE = 65;

/**
 * `luts` (files, in order) evaluated as one transform and baked into a `.cube` in `dir`, named by the files' contents:
 * its name, or null when one can't be read or evaluated.
 * @param {string[]} luts @param {string} dir
 */
async function bakedGrade(luts, dir) {
  const contents = luts.map((lut) => lutOf(lut)?.content);
  if (contents.some((c) => !c)) return null;
  const name = `grade-${createHash('sha1').update(`${BAKED_SIZE}\0${contents.join('\0')}`).digest('hex').slice(0, 16)}.cube`;
  if (existsSync(join(dir, name))) { markUsed(join(dir, name)); return name; }
  try {
    const { parseColorTransform } = await import('./color/ctf.mjs');
    const { bake, cubeText } = await import('./color/ops.mjs');
    const ops = luts.flatMap((lut) => parseColorTransform(readFileSync(lut, 'utf8'), lut));
    const part = join(dir, `${name}.part-${process.pid}-${randomBytes(4).toString('hex')}`);
    writeFileSync(part, cubeText(bake(ops, { size: BAKED_SIZE })));
    renameSync(part, join(dir, name));
    markUsed(join(dir, name));
    return name;
  } catch {
    return null;
  }
}

/** @type {Map<string, Promise<'made' | 'failed' | 'cancelled'>>} the graded copies being made in this process, by their key and folder */
const grading = new Map();
/**
 * `grade`'s copy (key `key`) made in `root`'s cache: its LUTs copied beside it under their contents' names, which a
 * filter reads with nothing to escape, then the copy (makeCopy). One at a time a copy in this process.
 * @param {{ file: string, luts: string[], range?: { from: number, to: number } | null }} grade @param {string} root
 * @param {string} key @param {boolean} fine @param {AbortSignal} [signal]
 */
function makeGraded(grade, root, key, fine, signal) {
  const id = `${root}\0${key}`;
  let job = grading.get(id);
  if (!job) {
    job = (async () => {
      const need = await gradeNeed(grade.file);
      if (!need) return /** @type {const} */ ('failed');
      const dir = outDir(root, 'seek');
      const luts = [];
      /* a list with a color transform file: the whole list baked into one LUT, named by its files' contents */
      if (grade.luts.some((lut) => TRANSFORM.test(lut))) {
        const baked = await bakedGrade(grade.luts, dir);
        if (!baked) return /** @type {const} */ ('failed');
        luts.push({ name: baked, oneD: false });
      }
      for (const lut of luts.length ? [] : grade.luts) {
        let body;
        try { body = readFileSync(lut); } catch { return /** @type {const} */ ('failed'); }
        const facts = /** @type {{ content: string, oneD: boolean }} */ (lutOf(lut, body));
        const name = `lut-${facts.content}.cube`;
        if (!existsSync(join(dir, name))) {
          const part = join(dir, `${name}.part-${process.pid}-${randomBytes(4).toString('hex')}`);
          try { writeFileSync(part, body); renameSync(part, join(dir, name)); } catch { rmSync(part, { force: true }); if (!existsSync(join(dir, name))) return /** @type {const} */ ('failed'); }
        }
        markUsed(join(dir, name));
        luts.push({ name, oneD: facts.oneD });
      }
      /* a LUT changed while it was read: this key's copy would be of other contents */
      if (gradeKey(grade.file, grade.luts, fine, grade.range ?? null) !== key) return /** @type {const} */ ('failed');
      return makeCopy(grade.file, join(dir, `${key}${need.alpha ? '.webm' : '.mp4'}`), { ...need, luts, ...(grade.range ? { range: grade.range } : {}) }, signal, fine && !need.alpha);
    })().finally(() => grading.delete(id));
    grading.set(id, job);
  }
  return job;
}

/**
 * The copies of `grades` ({ file, luts }, filmGrades) graded by their LUTs, made in `root`'s cache (or found there from
 * before): a map from each one's key (gradeKey) to its copy. One that can't be made (a LUT ffmpeg does not read) is
 * told to `failed`, and its clip is played as it is. `fine`: copies for a master export (seekableCopies).
 * @param {{ file: string, luts: string[], range?: { from: number, to: number } | null }[]} grades @param {string} root
 * @param {{ signal?: AbortSignal, fine?: boolean, failed?: (grade: { file: string, luts: string[] }) => void }} [options]
 */
export async function gradedCopies(grades, root, { signal, fine = false, failed } = {}) {
  /** @type {Map<string, string>} */
  const copies = new Map();
  const queue = [...grades];
  /* two at a time, as seekableCopies */
  const worker = async () => {
    for (let grade = queue.shift(); grade; grade = queue.shift()) {
      if (signal?.aborted) return;
      const key = gradeKey(grade.file, grade.luts, fine, grade.range ?? null);
      if (!key) { failed?.(grade); continue; }
      /* found or made, it is used now, and says the file and the LUTs it was graded from */
      const use = (/** @type {string} */ copy) => { markUsed(copy, () => gradeNote(grade)); copies.set(key, copy); };
      const made = gradedFile(root, key);
      if (made) { use(made); continue; }
      let result = await makeGraded(grade, root, key, fine, signal);
      if (result === 'cancelled' && !signal?.aborted) result = await makeGraded(grade, root, key, fine, signal);
      const copy = result === 'made' ? gradedFile(root, key) : null;
      if (copy) use(copy);
      else if (result !== 'cancelled') failed?.(grade);
    }
  };
  await Promise.all([worker(), worker()]);
  return copies;
}

/** @type {Set<string>} graded copies that could not be made, by their key and folder: not tried again this launch */
const gradeFailed = new Set();
/**
 * For a preview: `file`'s copy graded by `luts` in `root`'s cache, of the part `time` plays ([in, out] source seconds;
 * none: all of it), its key and the source second it starts at (`from`) when it is made; else it is begun (once) and
 * `making` is said; null when it can't be made.
 * @param {string} file @param {string[]} luts @param {string} root @param {readonly number[] | null} [time]
 * @returns {{ key: string, from: number } | { making: true } | null}
 */
export function gradeSoon(file, luts, root, time = null) {
  const range = gradeRange(time);
  const key = gradeKey(file, luts, false, range);
  if (!key) return null;
  const made = gradedFile(root, key);
  if (made) { markUsed(made, () => gradeNote({ file, luts })); return { key, from: range?.from ?? 0 }; }
  if (gradeFailed.has(`${root}\0${key}`)) return null;
  void gradedCopies([{ file, luts, range }], root, { failed: () => gradeFailed.add(`${root}\0${key}`) });
  return { making: true };
}

/* ── copies no longer used ────────────────────────────────────────────────── */

/** A copy's name in the seek folder: a file's or a graded one (`-fine`: a master export's), or a LUT a grade read. */
const COPY_NAME = '(?:[0-9a-f]{12}(?:-p[0-9a-f]{8})?(?:-fine)?\\.(?:mp4|webm)|(?:lut|grade)-[0-9a-f]{16}\\.cube)';
const KEPT = {
  copy: new RegExp(`^${COPY_NAME}$`),
  /* a copy or a LUT while it is written (makeCopy, makeGraded, bakedGrade) */
  part: new RegExp(`^${COPY_NAME}\\.part-\\d+-[0-9a-f]{8}(?:\\.(?:mp4|webm))?$`),
  stale: staleCopy,
};

/** Whether the file a note names is there and no longer as the note says it (gone, it may only be on a disk that is
    not plugged in: not told from a file removed). @param {unknown} noted */
function changed(noted) {
  const { file, size, mtimeMs } = /** @type {{ file?: unknown, size?: unknown, mtimeMs?: unknown }} */ (noted ?? {});
  if (typeof file !== 'string') return false;
  try {
    const stat = statSync(file);
    return stat.size !== size || stat.mtimeMs !== mtimeMs;
  } catch {
    return false;
  }
}

/**
 * Whether a copy can't be used again, by its note (sourceNote, gradeNote): made by an older way of making copies, or
 * from a file or a LUT that has changed since, so nothing is named as it is any more. A LUT is told by its size and
 * time, not read: one saved again unchanged counts as changed, and its copy is made again if it was not used that day.
 * A copy of some parts of a long video (`partial`) is for the film as it was: once a day goes by unused it is not kept,
 * so a film exported after each change does not leave a copy of each.
 * @param {Record<string, unknown>} note
 */
function staleCopy(note) {
  return Number(note.v) < VERSION || note.partial === true || changed(note) || (Array.isArray(note.luts) && note.luts.some(changed));
}

/**
 * Sweep `root`'s copies (cache-sweep.mjs sweepCopies): those no one used for a month, and after a day those of a file
 * or a LUT changed since. Asked once what a render or a look needs is found or made, so that is said to be used first.
 * @param {string} root @param {{ now?: number, force?: boolean }} [options]
 */
export function sweepSeek(root, options) {
  return sweepCopies(join(root, '.film', 'cache', 'seek'), KEPT, options);
}
