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
// Footage shot in HDR (an iPhone's HLG, or PQ) is turned into SDR first, as the browser shows it (a table learned from
// it: color/transforms/hdr-*-sdr.cube, film's scripts/hdr-tables.mjs), then graded as any video: a grade's input for
// ordinary video takes it from there. Read as it was in the file, its HLG was graded as if it were BT.709, and the
// picture went flat and grey the moment anything of its color was changed (2026-11-30: "HDR 的转成 SDR").
//
// On a Mac, Chromium decodes a video on the graphics chip and reads the tones of one that says BT.709's transfer (or
// BT.601's, the same curve, or none) as the Mac's own video path does, by a gamma of 1.961, and writes them again as
// the screen's sRGB: its middle tones come out lighter (11 of 255 at mid grey). QuickTime does the same, and so does
// Studio's preview, which shows footage as the Mac shows it. A render, though, keeps the picture the browser drew as
// the film's pixels and writes them as BT.709, which a player lifts once more: an export came out lighter than its
// footage. The tones of a file that says sRGB's transfer the browser shows as they are, so the frames a render's
// browser draws play such footage from a copy of it that says sRGB's transfer (asIsCopies): its picture copied, not
// encoded again, its primaries and matrix said as the file's are shown (asIsColors; those of a file that says none are
// the ones its decoder takes, guessedColors). The export's pixels are then the footage's, and a player shows them as
// the preview shows the footage. VP8 and VP9 say their transfer in the container alone, which the Mac's decoder does
// not read: they are played as they are. Such a copy is the size of what it copies: of a video longer than ten minutes
// or bigger than a gigabyte (an hour of 4K is tens of them, read and written before the first frame) the film's own
// clips are given a copy of the parts they play, its packets at their times, as the seek copies of a long video are;
// the film's other pages, which may play any part of it, the file. A copy that would leave its disk nearly full is not
// made: that footage is drawn lifted, all of it, and said.
//
// A copy is kept for as long as it is used: each says when it was last used and what it is a copy of, and the ones no
// one used for a month, or whose file or LUTs changed since, are swept away (sweepSeek, cache-sweep.mjs).
import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, relative, sep } from 'node:path';
import { colorCodes, colorTagsOf, encoders, h264ColorTags, hardwareEncoder, hardwareOptions, onTheChip } from './encoders.mjs';
import { markUsed, sweepCopies } from './cache-sweep.mjs';
import { freeSpace } from './locations.mjs';
import { ffmpeg, hash, kill, outDir } from './media-tools.mjs';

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
/** Changing how graded copies are made makes new ones (2: HDR footage turned into SDR before its grade). */
const GRADED_VERSION = 2;
/** The table each kind of HDR footage is turned into SDR with, before its grade (as the browser shows it). */
const HDR_TABLES = /** @type {const} */ ({ hlg: 'hdr-hlg-sdr.cube', pq: 'hdr-pq-sdr.cube' });
/** Whether a grade's file is an input that takes HDR as the file has it (chain.mjs: `looks/in-hlg.ctf`, `in-pq`). @param {string} lut */
const hdrInput = (lut) => /(?:^|[\\/])in-(?:hlg|pq)[^\\/]*\.(?:ctf|clf)$/i.test(lut);
/** The kind of HDR a video's transfer says it is (ffprobe's color_transfer), or null for SDR. @param {unknown} transfer */
export const hdrKind = (transfer) => (transfer === 'arib-std-b67' ? 'hlg' : transfer === 'smpte2084' ? 'pq' : null);
/** A copy on the graphics chip that writes nothing for this long has hung (VideoToolbox does on some virtual Macs):
    stopped, and made on the processor. */
const STALL_MS = 15_000;

/** @param {string} file @returns {Promise<string>} */
const probe = (file, args) => new Promise((done, fail) => {
  execFile('ffprobe', ['-v', 'error', ...args, file], { maxBuffer: 16 << 20, windowsHide: true }, (error, stdout) => (error ? fail(error) : done(String(stdout))));
});

/**
 * A stream's tag by its name, in whichever case the file wrote it. ffprobe matches the name asked for without its
 * case, but gives the key as the file has it: a WebM's alpha is `alpha_mode` from ffmpeg's encoder and `ALPHA_MODE`
 * once it is remuxed, or made by most other tools.
 * @param {{ tags?: Record<string, string | undefined> } | null | undefined} stream @param {string} name
 * @returns {string | undefined}
 */
export function streamTag(stream, name) {
  const tags = stream?.tags ?? {};
  if (tags[name] != null) return tags[name];
  const key = Object.keys(tags).find((k) => k.toLowerCase() === name);
  return key == null ? undefined : tags[key];
}

/** What ffprobe is asked of a video stream to tell whether it has an alpha (hasAlpha). */
const ALPHA_ENTRIES = 'pix_fmt,view_ids_available:stream_tags=alpha_mode';

/**
 * Whether a video stream (as ffprobe tells it, ALPHA_ENTRIES) has an alpha: in its pixel format (ProRes 4444, PNG,
 * QuickTime Animation…), beside its picture as a VP9's is (its `alpha_mode` tag), or as a second layer, as Apple's HEVC
 * with alpha has it, its pixel format plain yuv420p (ffprobe 7.1 and later list the layers; a spatial video's second
 * view counts too, and is left alone the same way). An older ffprobe ignores the entry it does not know.
 * @param {{ pix_fmt?: string, view_ids_available?: string, tags?: Record<string, string | undefined> }} stream
 */
export function hasAlpha(stream) {
  return /^(yuva|rgba|bgra|argb|abgr|gbrap|ya)/.test(String(stream.pix_fmt))
    || streamTag(stream, 'alpha_mode') === '1'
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
  join(root, '.openfilm', 'cache', 'seek', hash(Buffer.from(`${VERSION}\0${file}\0${stat.size}\0${stat.mtimeMs}`)));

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
 * @typedef {{ fps: number, w: number, h: number, alpha: boolean, scaled?: true, luts?: { name: string, oneD: boolean }[], matrix?: string, hdr?: 'hlg' | 'pq' | null, range?: { from: number, to: number }, parts?: [number, number][], seconds?: number }} CopyNeed
 * `hdr`: the footage is HDR of that kind, turned into SDR (HDR_TABLES) before its LUTs
 */

/** The end of a master export's copy's name, beside the preview's `.mp4`. */
const FINE = '-fine.mp4';
/** Whether a copy holds some parts of its video only (seekableCopies, asIsCopies): played by the film of the render it
    was made for, never by the preview. @param {string} copy */
export const partialCopy = (copy) => /-p[0-9a-f]{8}(?:-fine)?(?:-srgb)?\.mp4$/.test(copy);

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
  return putInPlace(part, out);
}

/**
 * A copy written whole under a name of its own (`part`) renamed `out`. One that cannot replace a copy already there
 * (Windows, while a browser reads it) leaves that copy, the same picture. A file a virus scanner or the indexer holds
 * for a moment refuses to move on Windows (EPERM, EACCES, EBUSY): tried again for a few seconds before the copy counts
 * as not made.
 * @param {string} part @param {string} out @returns {Promise<'made' | 'failed'>}
 */
async function putInPlace(part, out) {
  /* a part that cannot be removed (Windows, a moment after its encoder ends) stays in the cache folder */
  const drop = () => { try { rmSync(part, { force: true }); } catch { /* left */ } };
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
  return hash(Buffer.from(`${VERSION}\0${file}\0${stat.size}\0${stat.mtimeMs}\0graded${GRADED_VERSION}${fine ? ' fine' : ''}${range ? ` ${range.from}-${range.to}` : ''}\0${contents.join('\0')}`));
}

/** The graded copy named `key` (gradeKey) in `root`'s cache, or null; nothing is said of its use. @param {string} root @param {string} key */
function gradedFile(root, key) {
  if (!/^[0-9a-f]{12}$/.test(key)) return null;
  const base = join(root, '.openfilm', 'cache', 'seek', key);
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
 * What `file`'s graded copy is made as (CopyNeed, without its LUTs): every graded clip gets one, whatever its codec, so
 * only a side past H.264's scales it down. A picture whose tags say nothing of its matrix is read as BT.709, as a
 * browser shows it. Null when ffprobe finds no picture in it.
 * @param {string} file @returns {Promise<CopyNeed | null>}
 */
async function gradeNeed(file) {
  let info;
  try {
    info = JSON.parse(await probe(file, ['-select_streams', 'v:0', '-show_entries', `stream=width,height,avg_frame_rate,color_space,color_transfer,${ALPHA_ENTRIES}`, '-of', 'json']));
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
    hdr: hdrKind(stream.color_transfer),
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
      /* HDR footage turned into SDR first, as the browser shows it, so its grade starts from the picture it showed;
         not when its grade takes the file's own HDR as its input (color's HDR · HLG, `looks/in-hlg.ctf`) */
      if (need.hdr && !grade.luts.some(hdrInput)) {
        const table = new URL(`./color/transforms/${HDR_TABLES[need.hdr]}`, import.meta.url);
        let body;
        try { body = readFileSync(table); } catch { return /** @type {const} */ ('failed'); }
        const name = `hdr-${need.hdr}-${createHash('sha1').update(body).digest('hex').slice(0, 16)}.cube`;
        if (!existsSync(join(dir, name))) {
          const part = join(dir, `${name}.part-${process.pid}-${randomBytes(4).toString('hex')}`);
          try { writeFileSync(part, body); renameSync(part, join(dir, name)); } catch { rmSync(part, { force: true }); if (!existsSync(join(dir, name))) return /** @type {const} */ ('failed'); }
        }
        markUsed(join(dir, name));
        luts.push({ name, oneD: false });
      }
      /* a list with a color transform file: the whole list baked into one LUT, named by its files' contents */
      const transforms = grade.luts.some((lut) => TRANSFORM.test(lut));
      if (transforms) {
        const baked = await bakedGrade(grade.luts, dir);
        if (!baked) return /** @type {const} */ ('failed');
        luts.push({ name: baked, oneD: false });
      }
      for (const lut of transforms ? [] : grade.luts) {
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

/* ── footage shown as it is ───────────────────────────────────────────────── */

/** The transfers Chromium on a Mac reads by the Mac's own curve for BT.709 (a gamma of 1.961): BT.709's, BT.601's
    (the same curve), BT.2020's for SDR (10 and 12 bits), and none said, which it takes for BT.709's. */
const MAC_709 = new Set(['bt709', 'smpte170m', 'bt2020-10', 'bt2020-12']);
/** Whether a video's transfer (ffprobe's color_transfer) is read so: one of MAC_709, or none said. @param {unknown} transfer */
const readAs709 = (transfer) => transfer == null || transfer === '' || transfer === 'unknown' || MAC_709.has(String(transfer));
/** Each codec whose own headers a copy of its picture can make say other colors, ffmpeg's filter that does, and what
    that filter calls the primaries. */
const RETAG = /** @type {Record<string, [string, string]>} */ ({
  h264: ['h264_metadata', 'colour_primaries'], hevc: ['hevc_metadata', 'colour_primaries'], av1: ['av1_metadata', 'color_primaries'],
});
/** sRGB's transfer as the codecs number it (ITU-T H.273): the one an as-is copy says. */
const SRGB_TRANSFER = 13;
/** Changing how footage is copied to be shown as it is makes new copies (2: footage that says no colors between SD and
    HD is copied too, AV1's as BT.709's). */
const AS_IS_VERSION = 2;
/** A video bigger than this (a gibibyte: about a second to copy on a Mac's own disk, ten or more on a slow one), or
    longer than MAX_SECONDS, is not copied whole to be shown as it is for a film that plays parts of it: the film's clips
    are given a copy of those parts (asIsCopies). Measured on a Mac with a 6.3 GB, eleven-minute 4K file of which a film
    played five seconds: its whole copy held the first frame back 7.2 s and took 6.3 GB, the copy of its parts 0.7 s and
    0.1 GB; the render's 150 frames were drawn as fast from either (asBigAs). */
const AS_IS_WHOLE_BYTES = 2 ** 30;
/** A copy shown as it is is not made when it would leave less than this free on its disk (4 GiB): the export, and all
    else on the computer, need the room more than the footage's tones do. */
const AS_IS_ROOM = 4 * 2 ** 30;
/** Each part of a copy shown as it is reads this far past its end: a file's other tracks (its sound) are read beside its
    picture, up to a second ahead of it, and the first of their packets past a part's end ends that part (ffmpeg's concat
    demuxer, `outpoint`). */
const AS_IS_TAIL_S = 1;
/** How far past its end a file is made longer to see whether its disk keeps that unwritten (asBigAs). */
const HOLE_PROBE = 64 * 2 ** 20;

/** Whether ffprobe says one of a video's colors (its primaries, transfer or matrix). @param {unknown} v */
const said = (v) => v != null && v !== '' && v !== 'unknown';

/** A video's field order as ffprobe tells it when its frames are interlaced. */
const INTERLACED = new Set(['tt', 'bb', 'tb', 'bt']);

/**
 * The primaries and matrix (as ffmpeg names them) a browser shows a video in that says none of its colors, by its first
 * video stream as ffprobe tells it (codec_name, pix_fmt, field_order, width, height). Chromium's own guess is BT.601's
 * (SMPTE C) below 720 high and BT.709's from 720. A Mac's browser shows each video in the guess of the decoder it gives
 * it to (measured in Chromium 156 on macOS 26, by a saturated orange, blue and red beside the same picture saying each
 * guess):
 * - H.264 it decodes on the graphics chip (VideoToolbox; progressive, 8 bits and 4:2:0, from 360 high) the Mac's own
 *   guess: BT.601's up to 704 wide and 576 high, in SMPTE C's primaries but at 704×576 itself, PAL's (EBU 3213), and
 *   BT.709's past either (720×480, 720×576, 854×480, 960×540, a vertical 360×640). It goes by the stored size: the
 *   pixels' shape does not count (720×480 at 8:9 is BT.709's, 704×480 at 40:33 BT.601's).
 * - H.264 it decodes on the processor (below 360 high, interlaced, 10 bits, 4:2:2 or 4:4:4), HEVC (decoded on the chip
 *   at any size) and VP8: Chromium's.
 * - AV1 and VP9 (on the chip from 360 high, on the processor below): BT.709's at any size.
 * Elsewhere, Chromium's.
 * @param {Record<string, any> | null | undefined} stream @param {string} [platform]
 * @returns {{ primaries: string, matrix: string }}
 */
export function guessedColors(stream, platform = process.platform) {
  const width = Number(stream?.width), height = Number(stream?.height);
  const SD = { primaries: 'smpte170m', matrix: 'smpte170m' }, HD = { primaries: 'bt709', matrix: 'bt709' };
  const chromium = height < 720 ? SD : HD;
  if (platform !== 'darwin') return chromium;
  const codec = String(stream?.codec_name);
  if (codec === 'av1' || codec === 'vp9') return HD;
  const onTheChip = codec === 'h264' && height >= 360 && /^yuvj?420p$/.test(String(stream?.pix_fmt)) && !INTERLACED.has(String(stream?.field_order));
  if (!onTheChip) return chromium;
  if (width > 704 || height > 576) return HD;
  return width === 704 && height === 576 ? { primaries: 'bt470bg', matrix: 'smpte170m' } : SD;
}

/**
 * The primaries and matrix (as ffmpeg names them) that a copy of a video saying sRGB's transfer says with it, for a
 * Mac's browser to show the copy in the colors it shows the file, its middle tones as they are; by the video's first
 * stream as ffprobe tells it (color_primaries, color_transfer, color_space, and for one that says none, what
 * guessedColors reads). Null when no copy is known to: the file is shown as it is, lighter.
 *
 * A video that says all three keeps its own, which the browser follows at any size. One that says none is shown in the
 * colors its decoder takes it to have (guessedColors), which its copy says: a copy that left them unsaid would be shown
 * in other colors, as the browser guesses for a video that says its transfer (BT.601's below 720 high, so an 854×480
 * would turn from BT.709's to BT.601's). A video that says some of its colors (a matrix alone, as ffmpeg's scale filter
 * writes it) the browser shows by those, and a copy that says a transfer as well by its size (BT.709's matrix in HD):
 * it is left as it is.
 * @param {Record<string, any> | null | undefined} stream
 * @returns {{ primaries: string, matrix: string } | null}
 */
export function asIsColors(stream) {
  if (!stream) return null;
  const { color_primaries: primaries, color_transfer: transfer, color_space: matrix } = stream;
  if (said(primaries) && said(transfer) && said(matrix)) return { primaries: String(primaries), matrix: String(matrix) };
  if (said(primaries) || said(transfer) || said(matrix)) return null;
  return guessedColors(stream, 'darwin');
}

/**
 * Whether a render's browser is given a video as a copy that it shows as it is (asIsCopies), by the file's first video
 * stream as ffprobe tells it (codec_name, its colors and size, ALPHA_ENTRIES): on a Mac, SDR footage whose tones the
 * browser reads as BT.709's (MAC_709) and whose colors a copy can say as the browser shows them (asIsColors), without an
 * alpha, of any codec but VP8 and VP9, whose transfer is said in the container alone (which the Mac's decoder does not
 * read). Footage the browser does not decode (ProRes) is shown so through its copy (browserCopies). Elsewhere a browser
 * shows such footage as it is already, and so does a Mac's for a video it decodes on the processor (H.264 below 360
 * high, interlaced or of more than 8 bits 4:2:0, AV1 below 360 high; guessedColors): its copy is shown the same, and
 * footage read straight or composed (direct.mjs, compose.mjs) is as it is either way.
 * @param {Record<string, any> | null | undefined} stream @param {string} [platform]
 */
export function shownAsIs(stream, platform = process.platform) {
  return platform === 'darwin' && !!stream && !['vp8', 'vp9'].includes(String(stream.codec_name)) && readAs709(stream.color_transfer)
    && !hasAlpha(stream) && asIsColors(stream) != null;
}

/** Whether a copy can say other colors of a file's picture, by its first video stream: H.264, HEVC or AV1 whose tones
    are read as BT.709's (one that says sRGB's is shown as it is already) and whose colors it can say (asIsColors),
    without an alpha. @param {Record<string, any> | null | undefined} stream */
const retaggable = (stream) => !!stream && Object.hasOwn(RETAG, String(stream.codec_name)) && readAs709(stream.color_transfer)
  && !hasAlpha(stream) && asIsColors(stream) != null;

/** @type {Map<string, Promise<Record<string, any> | null>>} each file's first video stream as shownAsIs reads it, by its path and version */
const streamFacts = new Map();
/** `file`'s first video stream as shownAsIs reads it, and the file's length (`seconds`), or null: asked of ffprobe once
    a version. @param {string} file */
function streamOf(file) {
  let stat;
  try { stat = statSync(file); } catch { return Promise.resolve(null); }
  const key = `${file}\0${stat.size}\0${stat.mtimeMs}`;
  let facts = streamFacts.get(key);
  if (!facts) {
    facts = probe(file, ['-select_streams', 'v:0', '-show_entries',
      `stream=codec_name,width,height,field_order,color_primaries,color_transfer,color_space,${ALPHA_ENTRIES}:format=duration`, '-of', 'json'])
      .then((out) => {
        try {
          const info = JSON.parse(out);
          return info.streams?.[0] ? { ...info.streams[0], seconds: Number(info.format?.duration) } : null;
        } catch { return null; }
      }, () => null);
    streamFacts.set(key, facts);
  }
  return facts;
}

/** The primaries and matrix a render's browser is given `file` in, as a copy it shows as it is that says them with
    sRGB's transfer (shownAsIs, asIsColors), or null when it is given the file as it is. @param {string} file */
export async function playedAsIs(file) {
  const stream = await streamOf(file);
  return shownAsIs(stream) ? asIsColors(stream) : null;
}

/** Where the copy of `file` shown as it is goes in `root`'s cache, by the file's version. */
const asIsPath = (/** @type {string} */ file, /** @type {string} */ root, /** @type {import('node:fs').Stats} */ stat) =>
  join(root, '.openfilm', 'cache', 'seek', `${hash(Buffer.from(`${VERSION}\0${file}\0${stat.size}\0${stat.mtimeMs}\0as is ${AS_IS_VERSION}`))}-srgb.mp4`);
/** Where the copy of `parts` of a file shown as it is goes, beside its whole one (`whole`, asIsPath), by those parts:
    a film edited since plays others, and has another. */
const asIsPartsPath = (/** @type {string} */ whole, /** @type {[number, number][]} */ parts) =>
  whole.replace(/-srgb\.mp4$/, `-p${hash(Buffer.from(JSON.stringify(parts))).slice(0, 8)}-srgb.mp4`);

/** @type {Map<string, Promise<'made' | 'failed' | 'cancelled'>>} the copies shown as they are being made in this process, by their path */
const retagging = new Map();
/** The bytes the copies shown as they are being made in this process are yet to take on their disks: two made at once
    each leave the other its room. */
let claimed = 0;
/** A size as a person reads it: in megabytes, or gigabytes from one. @param {number} bytes */
const sized = (bytes) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.ceil(bytes / 1e6)} MB`);

/**
 * The copies a render's browser is given of `files` (videos, as the film names them) to show the ones shownAsIs as
 * they are, made in `root`'s cache (or found there from before): of each such file's copy (`copies`, browserCopies),
 * and of the file itself wherever it may still be given (it has no copy, or one of some parts, which the film alone
 * plays). A map from what would be served to the copy served in its place. One that can't be made is told to `failed`
 * (with why, when it is not ffmpeg's failing) and left out: that file is shown as before.
 *
 * A copy is the size of what it copies. Of a video bigger than AS_IS_WHOLE_BYTES or longer than MAX_SECONDS, of which
 * the film plays parts (`played`, filmVideoParts: partsOf), the copy holds those parts alone, named by them, which the
 * film alone is given (partialCopy, as the seek copies of some parts are): the film's other pages may play any part of
 * it, and are given it as it is. One made whole before is used whole. Such a file with a seek copy of some parts is
 * given to those other pages alone: it gets no copy of its own. A copy that would leave less than AS_IS_ROOM free on
 * its disk (`room`: the free space on the cache's, locations.mjs freeSpace) is not made.
 * @param {string[]} files @param {string} root
 * @param {{ copies?: Map<string, string>, signal?: AbortSignal, failed?: (file: string, why?: string) => void,
 *   played?: Map<string, [number, number][] | null>, room?: (dir: string) => number | null }} [options]
 */
export async function asIsCopies(files, root, { copies = new Map(), signal, failed, played, room = freeSpace } = {}) {
  /** @type {Map<string, string>} */
  const made = new Map();
  if (process.platform !== 'darwin' || !files.length) return made;
  /** Too big or long to copy whole for a film that plays parts of it. @param {string} file @param {Record<string, any> | null} stream */
  const big = (file, stream) => {
    try { return statSync(file).size > AS_IS_WHOLE_BYTES || Number(stream?.seconds) > MAX_SECONDS; } catch { return false; }
  };
  /** @type {Map<string, { file: string, parts: [number, number][] | null }>} what may be served, the file it is of, and
   * the parts of it the film plays (null: all of it, or not known) */
  const served = new Map();
  for (const file of new Set(files)) {
    const stream = await streamOf(file);
    if (!shownAsIs(stream)) continue;
    const copy = copies.get(file);
    const clips = played?.get(file);
    const parts = clips ? partsOf(clips, Number(stream?.seconds) || Infinity) : null;
    if (copy) served.set(copy, { file, parts: partialCopy(copy) ? null : parts });
    /* the file itself: the film plays it when it has no copy; when its copy holds some parts, the film's other pages
       alone may, any part of it: copied whole for them when that is cheap, else given to them as it is */
    if (!copy) served.set(file, { file, parts });
    else if (partialCopy(copy) && !big(file, stream)) served.set(file, { file, parts: null });
  }
  if (!served.size) return made;
  outDir(root, 'seek');
  const queue = [...served.keys()];
  /* two at a time, as seekableCopies: each reads its file and writes it again, and nothing more */
  const worker = async () => {
    for (let of = queue.shift(); of; of = queue.shift()) {
      if (signal?.aborted) return;
      const { file, parts } = /** @type {{ file: string, parts: [number, number][] | null }} */ (served.get(of));
      let stat;
      try { stat = statSync(of); } catch { continue; }
      const stream = await streamOf(of);
      /* the colors the file is shown in where the browser decodes it, as the preview plays it, though a copy of it is
         what is given here: the copy of an HEVC that seeks slowly is an H.264, whose colors a Mac's decoder may take
         for others when neither says any (BT.709's at 854×480 for the HEVC's BT.601's). One it does not decode
         (ProRes) is shown in its copy's. A copy (a VP9 with its alpha) that can't say other colors, or says sRGB's
         transfer already: shown as it is */
      const own = of === file ? stream : await streamOf(file);
      const colors = retaggable(stream) ? asIsColors(Object.hasOwn(RETAG, String(own?.codec_name)) ? own : stream) : null;
      if (!colors) continue;
      const seconds = Number(stream?.seconds);
      const whole = asIsPath(of, root, stat);
      /* of a big one the film plays parts of: those parts, unless it was copied whole before */
      const ofParts = parts && big(of, stream) && !existsSync(whole) ? parts : null;
      const out = ofParts ? asIsPartsPath(whole, ofParts) : whole;
      if (!existsSync(out)) {
        const need = ofParts && seconds > 0 ? Math.min(stat.size, stat.size * ofParts.reduce((n, [a, b]) => n + b - a, 0) / seconds) : stat.size;
        /* one being made here already has its room */
        const free = retagging.has(out) ? null : room(dirname(out));
        if (free != null && free - claimed - need < AS_IS_ROOM) {
          failed?.(file, `it would take ${sized(need)} of the ${sized(Math.max(0, free - claimed))} free on the disk the project is on`);
          continue;
        }
        const shared = () => {
          let job = retagging.get(out);
          if (!job) {
            claimed += need;
            job = (ofParts ? retagParts(of, out, ofParts, seconds, String(stream?.codec_name), colors, signal) : retagCopy(of, out, String(stream?.codec_name), colors, signal))
              .finally(() => { claimed -= need; retagging.delete(out); });
            retagging.set(out, job);
          }
          return job;
        };
        let result = await shared();
        if (result === 'cancelled' && !signal?.aborted) result = await shared();
        if (result !== 'made') {
          if (result === 'failed') failed?.(file);
          continue;
        }
      }
      /* one of some parts goes a day after its last use, as a seek copy of some parts does (staleCopy): a film edited
         since plays other parts */
      markUsed(out, { ...sourceNote(of, stat), asIs: AS_IS_VERSION, ...(partialCopy(of) || ofParts ? { partial: true } : {}) });
      made.set(of, out);
    }
  };
  await Promise.all([worker(), worker()]);
  return made;
}

/**
 * What makes a copy of a video say sRGB's transfer and `colors` (asIsColors): ffmpeg's options for its codec's headers
 * (RETAG, which the Mac's decoder reads) and its container.
 * @param {string} codec ffprobe's codec_name, one of RETAG's @param {{ primaries: string, matrix: string }} colors
 */
function retagged(codec, colors) {
  const [filter, primariesKey] = RETAG[codec];
  const codes = colorCodes({ color_primaries: colors.primaries, color_space: colors.matrix });
  const says = [`transfer_characteristics=${SRGB_TRANSFER}`, ...(codes.primaries != null ? [`${primariesKey}=${codes.primaries}`] : []),
    ...(codes.matrix != null ? [`matrix_coefficients=${codes.matrix}`] : [])];
  return ['-bsf:v', `${filter}=${says.join(':')}`, '-color_trc', 'iec61966-2-1', '-color_primaries', colors.primaries, '-colorspace', colors.matrix];
}

/**
 * `file`'s picture copied into `out` (an MP4) as it is, packet for packet at its times (`-copyts`: without it, the
 * frames of footage whose first one is not at 0 were shown a frame or two early), saying sRGB's transfer and `colors`
 * (retagged); written under a name of its own until it is whole (putInPlace).
 * @param {string} file @param {string} out @param {string} codec ffprobe's codec_name, one of RETAG's
 * @param {{ primaries: string, matrix: string }} colors @param {AbortSignal} [signal]
 * @returns {Promise<'made' | 'failed' | 'cancelled'>}
 */
async function retagCopy(file, out, codec, colors, signal) {
  if (signal?.aborted) return 'cancelled';
  const part = `${out}.part-${process.pid}-${randomBytes(4).toString('hex')}.mp4`;
  try {
    await ffmpeg(['-copyts', '-i', file, '-map', '0:v:0', '-c', 'copy', ...retagged(codec, colors), '-f', 'mp4', part], { signal }).done;
  } catch {
    try { rmSync(part, { force: true }); } catch { /* swept */ }
    return signal?.aborted ? 'cancelled' : 'failed';
  }
  return putInPlace(part, out);
}

/**
 * `parts` of `file` (source seconds, partsOf) copied into `out` as retagCopy copies all of it: its packets as they are,
 * at their times. A copy of packets begins at a key frame: each part from the one a seek to its start lands on (asked of
 * ffprobe, which seeks as ffmpeg does), to a second past its end (AS_IS_TAIL_S), read by ffmpeg's concat demuxer
 * (`inpoint`, `outpoint`), each said to last until the next one's start, so that every packet keeps its time. Parts whose
 * key frame comes before the end of the part before them are one: no packet is copied twice. With the file's first
 * moment and its last, the copy begins where the file does and is as long. Between two parts it holds the frame before,
 * which what plays only those parts never sees. Each part's packets are the file's in their order, the B-frames among
 * them with the frames they need. And it is as big as the file, where that takes no room (asBigAs).
 * @param {string} file @param {string} out @param {[number, number][]} parts @param {number} seconds the file's length
 * @param {string} codec ffprobe's codec_name, one of RETAG's @param {{ primaries: string, matrix: string }} colors
 * @param {AbortSignal} [signal]
 * @returns {Promise<'made' | 'failed' | 'cancelled'>}
 */
async function retagParts(file, out, parts, seconds, codec, colors, signal) {
  if (signal?.aborted) return 'cancelled';
  const part = `${out}.part-${process.pid}-${randomBytes(4).toString('hex')}.mp4`;
  const work = mkdtempSync(join(tmpdir(), 'openfilm-as-is-'));
  try {
    const ends = /** @type {[number, number][]} */ (Number.isFinite(seconds) && seconds > 0 ? [[0, 0.1], [Math.max(0, seconds - 0.3), seconds]] : [[0, 0.1]]);
    const spans = joinSpans([...parts, ...ends]);
    /* the key frame each one's packets begin at: its time and its place in their order */
    const keys = await Promise.all(spans.map(async ([a]) => {
      const [pts, dts] = (await probe(file, ['-select_streams', 'v:0', '-read_intervals', `${a}%+#1`, '-show_entries', 'packet=pts_time,dts_time', '-of', 'csv=p=0']))
        .trim().split('\n')[0].split(',').map(Number);
      if (!Number.isFinite(pts)) throw new Error(`no key frame at ${a} s`);
      return { pts, dts: Number.isFinite(dts) ? dts : pts };
    }));
    /** @type {{ from: number, to: number }[]} */
    const kept = [];
    for (const [i, [a, b]] of spans.entries()) {
      /* at least its key frame's picture: a part before the file's first frame (its first moment) would hold none */
      const to = Math.max(b, keys[i].pts + 0.05);
      const last = kept.at(-1);
      if (last && keys[i].dts < last.to + AS_IS_TAIL_S) last.to = Math.max(last.to, to);
      else kept.push({ from: a, to });
    }
    const us = (/** @type {number} */ t) => `${Math.round(t * 1e6)}us`;
    /* the file by a name the list holds as it is, whatever name its folder gives it (quotes, a line's end) */
    const name = `source${/^\.[A-Za-z0-9]{1,8}$/.test(extname(file)) ? extname(file) : ''}`;
    symlinkSync(file, join(work, name));
    const list = ['ffconcat version 1.0', ...kept.flatMap(({ from, to }, i) => [
      `file '${name}'`, `inpoint ${us(from)}`,
      ...(i + 1 < kept.length ? [`outpoint ${us(to + AS_IS_TAIL_S)}`, `duration ${Math.round(kept[i + 1].from * 1e6) - Math.round(from * 1e6)}us`] : []),
    ])];
    writeFileSync(join(work, 'parts.ffconcat'), `${list.join('\n')}\n`);
    await ffmpeg(['-copyts', '-f', 'concat', '-i', join(work, 'parts.ffconcat'), '-map', '0:v:0', '-c', 'copy', ...retagged(codec, colors), '-f', 'mp4', part], { signal }).done;
    asBigAs(part, statSync(file).size);
  } catch {
    try { rmSync(part, { force: true }); } catch { /* swept */ }
    return signal?.aborted ? 'cancelled' : 'failed';
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return putInPlace(part, out);
}

/**
 * `file`, an MP4, made `size` long by a box of nothing at its end (`free`), where its disk keeps that unwritten and it
 * takes no room (APFS, a Mac's own disk); where it would be written (exFAT, HFS+: a drive formatted for Windows too, or
 * an old one), `file` is left as it is. A browser reads a video ahead by its size over its length (ten seconds of it,
 * two megabytes at least): a copy of some seconds of a long video, read a fraction of a second ahead, drew each frame of
 * 4K footage a fifth slower than the file (Chromium 156 on macOS 26: 150 frames of an 11-minute, 6.3 GB file in 18.1 s
 * against 15.3 s; in 15.2 s once as big as it). Never fails.
 * @param {string} file @param {number} size
 */
function asBigAs(file, size) {
  /** @type {number | undefined} */
  let real;
  try {
    const before = statSync(file);
    if (!(size > before.size + 16) || !(before.blocks >= 0)) return;
    real = before.size;
    const box = Buffer.alloc(16);
    box.writeUInt32BE(1, 0);
    box.write('free', 4, 'latin1');
    box.writeBigUInt64BE(BigInt(size - real), 8);
    appendFileSync(file, box);
    /* a little longer first: a disk that writes it is found by that */
    truncateSync(file, real + 16 + HOLE_PROBE);
    if ((statSync(file).blocks - before.blocks) * 512 > HOLE_PROBE / 2) throw new Error('written');
    truncateSync(file, size);
  } catch {
    if (real !== undefined) try { truncateSync(file, real); } catch { /* the box says more than there is: skipped all the same */ }
  }
}

/* ── copies no longer used ────────────────────────────────────────────────── */

/** A copy's name in the seek folder: a file's or a graded one (`-p…`: of some parts; `-fine`: a master export's;
    `-srgb`: one shown as it is), or a LUT a grade read. */
const COPY_NAME = '(?:[0-9a-f]{12}(?:-p[0-9a-f]{8})?(?:-fine)?(?:-srgb)?\\.(?:mp4|webm)|(?:lut|grade)-[0-9a-f]{16}\\.cube)';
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
 * so a film exported after each change does not leave a copy of each. A copy shown as it is (`asIs`) made an older way
 * is not used again either.
 * @param {Record<string, unknown>} note
 */
function staleCopy(note) {
  return Number(note.v) < VERSION || (note.asIs != null && Number(note.asIs) < AS_IS_VERSION) || note.partial === true || changed(note)
    || (Array.isArray(note.luts) && note.luts.some(changed));
}

/**
 * Sweep `root`'s copies (cache-sweep.mjs sweepCopies): those no one used for a month, and after a day those of a file
 * or a LUT changed since. Asked once what a render or a look needs is found or made, so that is said to be used first.
 * @param {string} root @param {{ now?: number, force?: boolean }} [options]
 */
export function sweepSeek(root, options) {
  return sweepCopies(join(root, '.openfilm', 'cache', 'seek'), KEPT, options);
}
