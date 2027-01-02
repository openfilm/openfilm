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
import { AsyncLocalStorage } from 'node:async_hooks';
import { parseFfprobeJson } from './ffprobe-json.mjs';
import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { lstat, open, rename, rm, statfs, unlink } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { Worker } from 'node:worker_threads';
import { availableParallelism, freemem, tmpdir } from 'node:os';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { eachLimited } from '../studio/server/clone.mjs';
import { appleCopyPolicy, colorCodes, colorTagsOf, legacyMpegTarget, playbackColor, playbackColorKey, playbackColorTarget, encoders, h264ColorTags, hardwareDecoding, hardwareEncoder, hardwareOptions, onTheChip, withNvencSlot } from './encoders.mjs';
import { developedCopy } from './macos-camera.mjs';
import { markUsed, sweepCopies } from './cache-sweep.mjs';
import { freeSpace } from './locations.mjs';
import { ffmpeg, hash, kill, outDir, renameWithRetry } from './media-tools.mjs';
import { gradeDevice, nativeGrade } from './native-grade.mjs';
import { plainTrack } from './open-gop.mjs';
export { gradeDevice, runNativeComposite } from './native-grade.mjs';
import { orientation } from './native-grade-check.mjs';
export { table as packDisplayCube } from './native-grade-check.mjs';
import { gradeDecoder, gradeSource } from './seekable-grade.mjs';
import { STEADY_VERSION, motionOf, steadyFilter, steadyName, steadyPlan } from './stabilize.mjs';
import { TREAT_VERSION, denoiseFilter, framesTreated, timesFilter, treatFrames, treatName } from './treat.mjs';

/** @typedef {{ id: number, kind: string, scope: string, state: string, at: number, durationMs?: number, bytes?: number }} MediaCopyEvent */
/** @type {AsyncLocalStorage<(event: MediaCopyEvent) => void>} */
const copyReport = new AsyncLocalStorage();
let copySequence = 0;

/** Keep simultaneous renders in a pooled worker's diagnostic streams separate.
 * @template T @param {(event: MediaCopyEvent) => void} observer @param {() => T} run */
export function observeMediaCopies(observer, run) { return copyReport.run(observer, run); }

/** No filenames leave the worker. Bytes are the completed file's logical size, including cache hits.
 * @param {string} kind @param {boolean} partial @param {(event: MediaCopyEvent) => void} [observer] */
export function startMediaCopy(kind, partial, observer = copyReport.getStore()) {
  if (!observer) return;
  const facts = { id: ++copySequence, kind, scope: partial ? 'range' : 'whole' };
  const started = performance.now();
  observer({ ...facts, state: 'started', at: Date.now() });
  return (/** @type {string} */ state, /** @type {string | null} */ file = null) => {
    let bytes;
    if (file) {
      try { bytes = statSync(file).size; } catch { /* The output can be moved after it is committed. */ }
    }
    observer({ ...facts, state, at: Date.now(), durationMs: Math.round(performance.now() - started), ...(bytes != null ? { bytes } : {}) });
  };
}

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
/** Maximum simultaneous seeks into one file while planning a partial copy. */
const PART_PROBES = 4;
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

/** @param {string} file @param {string[]} args @param {AbortSignal} [signal] @returns {Promise<string>} */
const probe = (file, args, signal) => new Promise((done, fail) => {
  signal?.throwIfAborted();
  execFile('ffprobe', ['-v', 'error', ...args, file], { maxBuffer: 16 << 20, windowsHide: true, ...(signal ? { signal, timeout: 20_000 } : {}) }, (error, stdout) => (error ? fail(error) : done(String(stdout))));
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

/** VP8's and VP9's alpha is a side channel ffmpeg's own decoders drop: libvpx, which writes the copy, reads it. @type {Record<string, string>} */
const ALPHA_READERS = { vp9: 'libvpx-vp9', vp8: 'libvpx' };

/** FFmpeg facts used to preserve extra picture layers when preparing render inputs. */
const ALPHA_ENTRIES = 'pix_fmt,view_ids_available,view_pos_available:stream_tags=alpha_mode';
const CROP_ENTRIES = 'stream_side_data=side_data_type,crop_top,crop_bottom,crop_left,crop_right,dv_profile,bl_present_flag,el_present_flag,rpu_present_flag,dv_bl_signal_compatibility_id';

/** True for FFmpeg stream facts carrying an explicit alpha channel or tag.
 * @param {{ pix_fmt?: string, tags?: Record<string, string | undefined> }} stream */
const explicitAlpha = (stream) => /^(yuva|rgba|bgra|argb|abgr|gbrap|ya)/.test(String(stream.pix_fmt))
  || streamTag(stream, 'alpha_mode') === '1';

/** A simple flat remux can discard auxiliary HEVC layers, including a second eye or transparency.
 * @param {{ pix_fmt?: string, view_ids_available?: string, tags?: Record<string, string | undefined> }} stream */
function alphaOrLayers(stream) {
  return explicitAlpha(stream) || String(stream.view_ids_available ?? '').includes(',');
}

/** A pair of distinct HEVC views tagged left and right is stereoscopic. An auxiliary alpha layer has
 * no pair of eye positions. Keep unknown multilayer input on the transparency-preserving path.
 * @param {{ codec_name?: string, pix_fmt?: string, view_ids_available?: string, view_pos_available?: string, tags?: Record<string, string | undefined> }} stream */
export function hasAlpha(stream) {
  if (explicitAlpha(stream)) return true;
  const views = String(stream.view_ids_available ?? '').split(',');
  if (views.length < 2) return false;
  const eyes = stream.view_pos_available;
  return !(stream.codec_name === 'hevc' && views.length === 2 && views.every((id) => /^\d+$/.test(id))
    && views[0] !== views[1] && (eyes === '1,2' || eyes === '2,1'));
}

/**
 * How far apart the key frames of `file`'s picture are (s), among the packets of its first 20 s (read, not decoded): a
 * seek decodes from the key frame before it, so the further apart they are, the slower a seek. Null when it cannot tell.
 * @param {string} file @param {AbortSignal} [signal] @returns {Promise<number | null>}
 */
export async function keyFrameGap(file, signal) {
  let keys = 0, span = 0;
  try {
    const lines = (await probe(file, ['-select_streams', 'v:0', '-read_intervals', '%+20', '-show_entries', 'packet=pts_time,flags', '-of', 'csv=p=0'], signal)).trim().split('\n');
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
  } catch { signal?.throwIfAborted(); return null; }
  return keys === 0 || span <= 0 ? null : span / keys;
}

/**
 * What a copy of `file` would be made from: its first video stream, when it is one worth copying (8-bit 4:2:0, no
 * alpha, not too big or long, key frames far apart). Null when it is better left alone. `long`: a video longer than a
 * whole copy is made of is told too (its `seconds` say so), for a copy of some parts of it.
 * @param {string} file @param {{ long?: boolean, signal?: AbortSignal }} [options]
 */
export async function slowSeeking(file, { long = false, signal } = {}) {
  let info;
  try {
    info = parseFfprobeJson(await probe(file, ['-select_streams', 'v:0', '-show_entries', `stream=width,height,avg_frame_rate,${ALPHA_ENTRIES}:format=duration`, '-of', 'json'], signal));
  } catch { signal?.throwIfAborted(); return null; }
  const stream = info.streams?.[0];
  const seconds = Number(info.format?.duration);
  if (!stream || !['yuv420p', 'yuvj420p'].includes(String(stream.pix_fmt)) || alphaOrLayers(stream)) return null;
  if (!(seconds > 0) || (seconds > MAX_SECONDS && !long) || stream.width > MAX_SIDE || stream.height > MAX_SIDE) return null;
  const [n, d] = String(stream.avg_frame_rate).split('/').map(Number);
  const fps = n > 0 && d > 0 ? n / d : 30;
  const gap = await keyFrameGap(file, signal);
  if (gap == null) return null;
  return gap > SLOW_GOP_S ? { fps, seconds, w: Number(stream.width), h: Number(stream.height) } : null;
}

/** Every Chromium decodes these by itself, with its own decoders, on any machine: no need to ask it. */
export const decodedAnywhere = (/** @type {{ codec_name?: string, pix_fmt?: string }} */ s) =>
  (s.codec_name === 'h264' && ['yuv420p', 'yuvj420p'].includes(String(s.pix_fmt))) || ['vp8', 'vp9', 'av1'].includes(String(s.codec_name));

/** Chromium on macOS may display the coded image of an 8-bit SDR QuickTime movie despite its clean aperture.
 * Decode that aperture into the picture once. FFmpeg applies the codec and container crops before autorotation
 * and carries the sample aspect ratio through that rotation.
 * @param {Record<string, any>} stream */
function needsApertureCopy(stream) {
  if (process.platform !== 'darwin' || !['h264', 'hevc'].includes(stream.codec_name)
      || !['yuv420p', 'yuvj420p'].includes(stream.pix_fmt) || alphaOrLayers(stream) || hdrKind(stream.color_transfer)) return false;
  const crop = stream.side_data_list?.find((/** @type {{ side_data_type?: string }} */ entry) => entry.side_data_type === 'Frame Cropping');
  if (!crop) return false;
  const margins = [crop.crop_left, crop.crop_right, crop.crop_top, crop.crop_bottom];
  return margins.every((v) => Number.isInteger(v) && v >= 0) && margins.some((v) => v > 0)
    && margins[0] + margins[1] < stream.width && margins[2] + margins[3] < stream.height;
}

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

/** @param {[number, number][]} parts @param {number} seconds */
function copySpans(parts, seconds) {
  const ends = /** @type {[number, number][]} */ (Number.isFinite(seconds) ? [[0, 0.1], [Math.max(0, seconds - 0.3), seconds]] : [[0, 0.1]]);
  return joinSpans([...parts, ...ends]);
}

/** A sparse VFR recording may hold its previous picture across the whole lead-in to a cut. A partial copy
 * would hold a different picture there. Check the lead-in of each disjoint part and the short tail writeParts
 * keeps. Asking once for these packet timestamps leaves the rest of the recording unread.
 * @param {string} file @param {[number, number][]} parts @param {number} seconds @param {AbortSignal} [signal] */
export async function hasSparseAnchors(file, parts, seconds, signal) {
  const windows = parts.map(([a]) => [a, a === 0 ? 0 : a + PART_MARGIN_S - 0.001]);
  windows.push([seconds - 0.3, seconds]);
  try {
    const intervals = windows.map(([a, b]) => `${a}%${b + 0.05}`).join(',');
    const rows = await probe(file, ['-select_streams', 'v:0', '-read_intervals', intervals, '-show_entries', 'packet=pts_time', '-of', 'csv=p=0'], signal);
    const times = rows.trim().split('\n').filter(Boolean).map(Number);
    return windows.every(([a, b]) => times.some(t => t >= a - 0.000001 && t <= b + 0.000001));
  } catch { signal?.throwIfAborted(); return false; }
}

/**
 * What a render needs of a video: a copy because its browser does not decode it here (`unplayable`: ProRes in any
 * browser, HEVC without a chip for it, 10-bit H.264…, asked of the browser itself with `plays`; `alpha` when its
 * picture has one to keep), or because it seeks slowly (`slow`, slowSeeking, only when `slow` is asked for); null for
 * neither. `w` and `h` are the copy's size: `scaled` when that is smaller than the video's. A video too long to copy
 * whole that seeks slowly, of which the render plays only `played` (source seconds), gets a copy of those `parts`
 * (partsOf) when they come to no more than a whole copy would be: an hour's interview of which a film plays a few
 * minutes. A Mac render can use this path for a few brief excerpts from a shorter recording too, when
 * the source clock and packets at the cuts allow the same frames to be preserved.
 * @param {string} file @param {{ plays?: (file: string) => Promise<boolean>, slow?: boolean | 'draft', played?: [number, number][] | null, signal?: AbortSignal }} [options]
 * @returns {Promise<{ why: 'unplayable' | 'slow' | 'aperture', fps: number, w: number, h: number, alpha: boolean, scaled?: true, aperture?: true, parts?: [number, number][], seconds?: number } | null>}
 */
export async function copyNeed(file, { plays, slow = true, played = null, signal } = {}) {
  let info;
  try {
    const camera = legacyCamera(file);
    info = parseFfprobeJson(await probe(file, ['-select_streams', 'v:0', ...(camera ? ['-read_intervals', '%+#64'] : []), '-show_entries', `stream=codec_name,width,height,avg_frame_rate,r_frame_rate,start_time,duration,nb_frames,field_order,color_space,color_primaries,color_transfer,${ALPHA_ENTRIES}:${CROP_ENTRIES}:format=start_time,duration` + (camera ? ':frame=best_effort_timestamp_time' : ''), '-of', 'json'], signal));
  } catch { signal?.throwIfAborted(); return null; }
  const stream = info.streams?.[0];
  if (!stream) return null;
  const w = Number(stream.width), h = Number(stream.height);
  if (needsApertureCopy(stream)) {
    const [n, d] = String(stream.avg_frame_rate).split('/').map(Number);
    const seconds = Number(info.format?.duration);
    const parts = seconds > MAX_SECONDS && played?.length ? partsOf(played, seconds) : null;
    return { why: 'aperture', aperture: true, fps: n > 0 && d > 0 ? n / d : 30, w, h, alpha: false,
      ...(parts ? { parts, seconds } : {}) };
  }
  if (plays && !decodedAnywhere(stream) && !(await plays(file))) {
    const rate = process.platform === 'darwin' && stream.codec_name === 'dvvideo' && Number.parseFloat(stream.r_frame_rate) > 0 ? stream.r_frame_rate : stream.avg_frame_rate;
    const [n, d] = String(rate).split('/').map(Number);
    const alpha = hasAlpha(stream);
    const clock = legacyCamera(file) ? cameraTiming(info) : null;
    const need = { why: /** @type {const} */ ('unplayable'), fps: n > 0 && d > 0 ? n / d : 30, w, h, alpha, ...clock };
    /* too big to copy at its size: scaled down to fit, its sides even. The film draws a video scaled to its clip's box,
       which the original's size sets, so it is placed the same; left out, it would draw nothing at all */
    const fit = MAX_SIDE / Math.max(w, h);
    // A cut of a large intraframe camera original can use the same clock-preserving partial proxy as a long recording.
    // Keep the complete playback copy for unknown frame clocks, alpha, interlaced sources and unbounded page requests.
    if (process.platform === 'darwin' && stream.codec_name === 'prores' && !alpha && fit >= 1 && played?.length
        && stream.field_order === 'progressive' && stream.pix_fmt === 'yuv422p10le'
        && stream.color_space === 'bt709' && stream.color_primaries === 'bt709' && stream.color_transfer === 'bt709'
        && stream.r_frame_rate === stream.avg_frame_rate && Number(stream.start_time) === 0 && Number(info.format?.start_time) === 0) {
      const seconds = Number(stream.duration);
      const parts = partsOf(played, seconds);
      if (seconds >= 60 && n > 0 && d > 0 && Math.abs(Number(info.format?.duration) - seconds) < d / n
          && Math.abs(Number(stream.nb_frames) - seconds * n / d) <= 0.5
          && parts && parts.reduce((sum, [a, b]) => sum + b - a, 0) <= seconds / 4
          && await hasSparseAnchors(file, parts, seconds, signal)) {
        return { ...need, parts, seconds };
      }
    }
    if (fit >= 1) return need;
    const even = (/** @type {number} */ side) => Math.max(2, Math.round((side * fit) / 2) * 2);
    return { ...need, w: even(w), h: even(h), scaled: /** @type {const} */ (true) };
  }
  if (w > MAX_SIDE || h > MAX_SIDE) return null;
  // A short draft effect can seek to a different frame of a long GOP dozens of
  // times. Only make an extra whole-source copy for short HD/UHD recordings.
  // The export keeps the original path and trim range for editing.
  if (slow === 'draft' && (w * h < 1920 * 1080 || !(Number(info.format?.duration) <= 30))) return null;
  const slowly = slow ? await slowSeeking(file, { long: Boolean(played?.length), signal }) : null;
  if (!slowly) return null;
  const need = { why: /** @type {const} */ ('slow'), fps: slowly.fps, w: slowly.w, h: slowly.h, alpha: false };
  if (slowly.seconds <= MAX_SECONDS && (process.platform !== 'darwin' || !played?.length)) return need;
  const parts = partsOf(played ?? [], slowly.seconds);
  const used = parts?.reduce((n, [a, b]) => n + b - a, 0) ?? Infinity;
  if (slowly.seconds <= MAX_SECONDS) {
    // A short 4K recording can cost more to transcode than a much longer HD one. Count the pictures
    // actually saved, including the start and tail writeParts keeps and the gaps it will join. Leave
    // dense edits and cheap inputs on the reusable whole-file path.
    if (!parts || parts.length > 8) return need;
    if (slowly.seconds - used < 60 || used > slowly.seconds / 4) {
      if (stream.codec_name !== 'h264' || slowly.w * slowly.h < 1920 * 1080) return need;
      const copied = copySpans(parts, slowly.seconds).reduce((sum, [a, b]) => sum + b - a, 0);
      const saved = (slowly.seconds - copied) * slowly.fps * slowly.w * slowly.h;
      if (copied > slowly.seconds / 2 || saved < 1920 * 1080 * 30 * 8) return need;
    }
    // The partial copy holds the first and last moments of the container. Leave a delayed or shorter picture alone.
    const duration = Number(stream.duration);
    if (Number(stream.start_time) !== 0 || Number(info.format?.start_time) !== 0 ||
        !Number.isFinite(duration) || Math.abs(duration - slowly.seconds) > 0.2) return need;
    if (!(await hasSparseAnchors(file, parts, slowly.seconds, signal))) return need;
  }
  return parts && used <= MAX_SECONDS ? { ...need, parts, seconds: slowly.seconds } : null;
}

// These camera containers may have an audio packet before their first picture.
const legacyCamera = (/** @type {string} */ file) => process.platform === 'darwin' && /\.(?:dv|m2t|mpg|mpeg|mod)$/i.test(file);
/** The last pre-origin picture remains visible until the following presentation timestamp.
 * @param {{streams?: {codec_name?: string, start_time?: string}[], format?: {start_time?: string}, frames?: {best_effort_timestamp_time?: string}[]}} info */
function cameraTiming(info) {
  const stream = info.streams?.[0];
  const origin = Number(info.format?.start_time);
  if (stream?.codec_name !== 'mpeg2video' || !(Number(stream.start_time) > origin)) return null;
  const before = info.frames?.map(frame => Number(frame.best_effort_timestamp_time) - origin).filter(t => t < 0).at(-1);
  return { cameraOrigin: origin, before };
}

/** Keep this container's presentation clock when the editor makes a whole playback proxy. */
export async function cameraProxyClock(/** @type {string} */ file, /** @type {AbortSignal} */ signal) {
  if (!legacyCamera(file)) return null;
  try {
    const info = await probe(file, ['-select_streams', 'v:0', '-read_intervals', '%+#64', '-show_entries',
      'stream=codec_name,start_time:format=start_time:frame=best_effort_timestamp_time', '-of', 'json'], signal);
    return cameraTiming(parseFfprobeJson(info));
  } catch { signal.throwIfAborted(); return null; }
}

/** Select before rebasing the first visible picture so earlier preroll never makes duplicate timestamps. */
export const cameraCarryFilter = (/** @type {number | undefined} */ before) =>
  before === undefined ? null : `select='gte(t,${before - 0.000001})',setpts='max(PTS,0)'`;

/**
 * Where `file`'s copy is kept in `root`'s cache, by the file's version: the path without its extension. Named by its
 * size and time, as ever; with `identity` (a Mac's, mediaRevision) also by which file it is: a ProRes RAW copy's, and
 * the copy of a file put back at its path with its size and time (byIdentity). Named by the identity always, every
 * copy an earlier OpenFilm had made on a Mac was made again after the update.
 */
const copyBase = (/** @type {string} */ file, /** @type {string} */ root, /** @type {{ size: number, mtimeMs: number }} */ stat, identity = '') =>
  join(root, '.openfilm', 'cache', 'seek', hash(Buffer.from(`${VERSION}\0${file}\0${stat.size}\0${stat.mtimeMs}${identity ? ' source ' + identity : ''}${legacyCamera(file) ? ' camera clock 2' : ''}${playbackColorKey(file)}`)));

/** What a copy of `file` says it is a copy of (cache-sweep.mjs): the file as its name was made from it (copyBase). */
const sourceNote = (/** @type {string} */ file, /** @type {{ size: number, mtimeMs: number }} */ stat) => ({ v: VERSION, file, size: stat.size, mtimeMs: stat.mtimeMs });

/** One file metadata read for a playback request, even when it follows a recently replaced Mac source.
 * Its name and note are made of its size and time as earlier copies' were (copyBase, sourceNote); on a Mac it is also
 * known by its identity (`revision`) and change time (`changed`, byIdentity).
 * @param {string} file @param {string} root */
function playbackSource(file, root) {
  if (process.platform !== 'darwin') {
    const { size, mtimeMs } = statSync(file);
    return { size, mtimeMs, revision: '', key: `${root}\0${file}\0${size}\0${mtimeMs}` };
  }
  const stat = statSync(file, { bigint: true });
  const revision = mediaRevision(file, stat);
  /* the time as statSync's own mtimeMs (sec × 1000 + nsec / 1e6), to the bit: the name and the note were made of it */
  const mtimeMs = Number(stat.mtimeNs / 1_000_000_000n) * 1000 + Number(stat.mtimeNs % 1_000_000_000n) / 1_000_000;
  return { size: Number(stat.size), mtimeMs, revision, changed: stat.ctimeNs, key: `${root}\0${file}\0${revision}` };
}

/** Whether `copy` was put in its place after its file last changed (`changed`, its change time): a copy named as ever
    was made of the file as it is, not of one put back at its path with its size and time. By the copy's change time,
    not its modification time, which a copy cloned from another file keeps from it (compactRetag).
    @param {string} copy @param {bigint} [changed] */
function madeSince(copy, changed) {
  if (changed === undefined) return true;
  try { return statSync(copy, { bigint: true }).ctimeNs >= changed; } catch { return false; }
}

/**
 * The name `file`'s copies go by (copyBase): as ever, or by the file's identity too once a copy named as ever is of
 * the file before it was put back (made before its last change, madeSince) or one by its identity is there already.
 * `names`: the copies a name gives, as one is looked for. @param {string} file @param {string} root
 * @param {ReturnType<typeof playbackSource>} stat @param {(base: string) => string[]} names
 */
function byIdentity(file, root, stat, names) {
  const base = copyBase(file, root, stat);
  if (!stat.revision) return base;
  const own = copyBase(file, root, stat, stat.revision);
  return names(own).some((f) => existsSync(f)) || names(base).some((f) => existsSync(f) && !madeSince(f, stat.changed)) ? own : base;
}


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
  try { stat = playbackSource(file, root); } catch { return null; }
  const hit = found.get(stat.key);
  if (hit && (hit.copy ? existsSync(hit.copy) : !recheck && Date.now() - hit.at < 2000)) {
    if (hit.copy) markUsed(hit.copy, sourceNote(file, stat));
    return hit.copy;
  }
  const base = byIdentity(file, root, stat, (b) => [`${b}.mp4`, `${b}.webm`]);
  const copy = [`${copyBase(file, root, stat, stat.revision)}-sensor.mp4`, `${base}.mp4`, `${base}.webm`].find((f) => existsSync(f)) ?? null;
  found.set(stat.key, { copy, at: Date.now() });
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
 * ones too. A video that cannot be copied stays as it is and is told to `failed`. An exact render asks for
 * `requirePlayable` to stop when insufficient disk space prevents a copy its browser needs to draw any picture. `played`: what the render plays of each file (filmVideoParts), for a copy of the parts of a long one.
 * `commit`: on Windows, how much memory can still be committed (seekableCopies).
 * @param {import('playwright-core').Browser} browser @param {string} origin @param {string} root @param {string[]} files
 * @param {{ signal?: AbortSignal, slow?: boolean | 'draft', onFile?: (done: number) => void, fine?: boolean, requirePlayable?: boolean, normalizeCameraFields?: boolean, failed?: (file: string) => void, played?: Map<string, [number, number][] | null>, commit?: number }} [options]
 */
export async function browserCopies(browser, origin, root, files, { signal, slow = false, fine = false, requirePlayable = false, normalizeCameraFields = false, failed, played, onFile, commit } = {}) {
  if (!files.length) return new Map();
  let tester = /** @type {Promise<import('playwright-core').Page> | null} */ (null);
  const plays = async (/** @type {string} */ file) => {
    tester ??= browser.newPage();
    const url = `${origin.replace(/\/$/, '')}/${relative(root, file).split(sep).map(encodeURIComponent).join('/')}`;
    return (await tester).evaluate(firstFrame, url).catch(() => false);
  };
  let copies = new Map();
  /** @type {string | undefined} */
  let required;
  try {
    copies = await seekableCopies(files, root, { signal, plays, slow, fine, played, normalizeCameraFields, onFile, commit,
      failed: (file, neededSpace) => {
        if (neededSpace) required ??= file;
        failed?.(file);
      } });
  } catch (error) {
    if (error instanceof RawPlaybackError && requirePlayable) throw error;
    // A browser without a working copy normally continues with the source file.
  } finally {
    if (tester) await (await tester).close().catch(() => {});
  }
  if (requirePlayable && required && !signal?.aborted) {
    throw Object.assign(new Error(`No space left on device making a playable copy of ${relative(root, required)}`), { code: 'ENOSPC' });
  }
  return copies;
}

/**
 * The copy of each of `files` that needs one (copyNeed), made in `root`'s cache (or found there from before): a map
 * from a file to its copy. A file that is fine as it is, or whose copy fails, is not in it; one whose copy fails is
 * told to `failed`. `plays`: whether the render's browser decodes a file; `slow`: whether slow-seeking ones get a copy
 * too (a render of more than a moment). `fine`: copies for a master export, kept apart from the preview's: as near the
 * file as a browser plays, so a dark gradient keeps its grain instead of breaking into bands. `played`: what the render
 * plays of each file (filmVideoParts): a slow-seeking file too long to copy whole gets a copy of those parts
 * (copyNeed), named by them, which only that render's film plays (partialCopy): the preview never finds it.
 * `commit`: on Windows, how much memory can still be committed (RAM and page file), which this process can't read
 * itself (the film plugin's windows-memory.mjs): RAM free with that allowance nearly used up is short all the same.
 * @param {string[]} files @param {string} root
 * @param {{ signal?: AbortSignal, plays?: (file: string) => Promise<boolean>, slow?: boolean | 'draft', onFile?: (done: number) => void, fine?: boolean, normalizeCameraFields?: boolean, failed?: (file: string, requiredDiskSpace?: boolean) => void, played?: Map<string, [number, number][] | null>, commit?: number }} [options]
 */
export async function seekableCopies(files, root, { signal, plays, slow = true, fine = false, normalizeCameraFields = false, failed, played, onFile, commit } = {}) {
  const copies = new Map();
  outDir(root, 'seek');
  const queue = [...new Set(files)];
  let done = 0;
  const worker = async () => {
    for (let file = queue.shift(); file; onFile?.(++done), file = queue.shift()) {
      if (signal?.aborted) return;
      // The renderer normalizes these reordered fields from the original. An intermediate fast-seek
      // copy can start at the first key packet, dropping the preceding displayed pictures.
      if (normalizeCameraFields && cameraTransport(file)) {
        const camera = await streamOf(file, signal);
        if (reorderedCameraFields(file, camera) && shownAsIs(camera)) continue;
      }
      let stat;
      try { stat = playbackSource(file, root); } catch { continue; }
      // This short AVC is already playable. Serving a slow-seek transcode made from the
      // partially tagged original would disagree with both preview and composition checks.
      if (process.platform === 'win32' && plays && readyPreviewMatrix(file, root)) continue;
      const { revision } = stat;
      const sensor = await rawPlayback(file, root, signal);
      if (sensor) {
        copies.set(file, sensor);
        found.set(stat.key, { copy: sensor, at: Date.now() });
        continue;
      }
      /* a copy of the parts a render plays of a long file: named by them (and the copy whole, were one there, first) */
      const wanted = played?.get(file) ? partsOf(/** @type {[number, number][]} */ (played.get(file))) : null;
      const partsOfBase = (/** @type {string} */ b) => (wanted ? `${b}-p${hash(Buffer.from(JSON.stringify(wanted))).slice(0, 8)}` : null);
      const namesOf = (/** @type {string} */ b) => {
        const parts = partsOfBase(b);
        return [fine ? `${b}${FINE}` : `${b}.mp4`, `${b}.webm`, ...(parts ? [fine ? `${parts}${FINE}` : `${parts}.mp4`] : [])];
      };
      const base = byIdentity(file, root, stat, namesOf);
      /* madeCopy finds it from now on, without waiting out a miss it remembers; it is used now, whichever it is.
         `fresh`: made just now, of the file read as it began */
      const known = (/** @type {string} */ copy, fresh = false) => {
        // A source can be replaced while the old descriptor is still being copied: a copy made of it is let go, named
        // as ever it would pass for one of the file now (madeSince)
        if (revision) {
          let same = false;
          try { same = mediaRevision(file) === revision; } catch { /* gone */ }
          if (!same) { if (fresh) rmSync(copy, { force: true }); return; }
        }
        copies.set(file, copy);
        /* one of some parts goes a day after its last use (staleCopy): a film edited since plays other parts */
        markUsed(copy, partialCopy(copy) ? { ...sourceNote(file, stat), partial: true } : sourceNote(file, stat));
        if (!copy.endsWith(FINE) && !partialCopy(copy)) found.set(stat.key, { copy, at: Date.now() });
      };
      const ofParts = partsOfBase(base);
      const made = namesOf(base).find((f) => existsSync(f));
      if (made && await keepsApertureStart(file, made)) { startMediaCopy('playback-cache', partialCopy(made))?.('reused', made); known(made); continue; }
      const need = await copyNeed(file, { plays, slow, played: wanted ? played?.get(file) : null, signal }).catch(error => {
        if (signal?.aborted) return null;
        throw error;
      });
      if (signal?.aborted) return;
      if (!need) continue;
      /* with an alpha to keep: VP9, which every Chromium decodes with its alpha; else H.264 */
      const named = need.parts && ofParts ? ofParts : base;
      const out = need.alpha ? `${base}.webm` : fine ? `${named}${FINE}` : `${named}.mp4`;
      /* A new reader arriving while the previous writer closes retries after cleanup. */
      let waiting = making.has(out);
      const finish = startMediaCopy(need.why === 'slow' ? 'seekable' : 'compatibility', !!need.parts);
      const wait = () => sharePlaybackCopy(out, stop => makeCopy(file, out, need, stop, fine && !need.alpha), signal);
      let result = await wait();
      if (result === 'cancelled' && !signal?.aborted) {
        waiting = making.has(out);
        result = await wait();
      }
      finish?.(result === 'made' && waiting ? 'shared' : result, result === 'made' ? out : null);
      if (result === 'made') known(out, true);
      else if (result !== 'cancelled') failed?.(file, result === 'disk-full' && need.why === 'unplayable');
    }
  };
  await Promise.all(Array.from({ length: copiesAtOnce(fine, commit) }, () => worker()));
  return copies;
}

/**
 * How many copies are made at once: two, or one of master copies on Windows with under 4 GiB left, of RAM or of what
 * can still be committed (`commit`, RAM and page file, which the process making them may not read itself). Master copies
 * use software encoding before the render worker limit takes effect, and two full-source transcodes at once could take
 * what the export's browsers then need (#677; #675: 13.6 GB of RAM free, and the allowance nearly gone).
 * @param {boolean} fine @param {number | undefined} commit
 */
const copiesAtOnce = (fine, commit) => fine && process.platform === 'win32' && Math.min(freemem(), commit ?? Infinity) < 4 * 2 ** 30 ? 1 : 2;

/**
 * What a copy is made as (copyNeed): its frame rate and size (`scaled` when smaller than the video's), its alpha; a
 * graded one (gradeNeed) also the LUTs, by their names in the copy's folder (a 1D one `oneD`), and the matrix its
 * picture is read into RGB with; a copy of some parts of a long video (copyNeed) the parts, and the video's length.
 * @typedef {{ fps: number, w: number, h: number, alpha: boolean, previewRatio?: number, scaled?: true, aperture?: true, cameraOrigin?: number, before?: number, luts?: { name: string, oneD: boolean }[], matrix?: string, hdr?: 'hlg' | 'pq' | null, range?: { from: number, to: number }, parts?: [number, number][], seconds?: number, reader?: string, deep?: boolean, rgb?: boolean, colors?: { primaries: number | null, transfer: number | null, matrix: number | null }, treated?: string, ticks?: number, colorsOf?: string, displaySource?: Record<string, unknown>, gradeSource?: import('./seekable-grade.mjs').GradeSource, decoder?: import('./seekable-grade.mjs').GradeDecoder | null }} CopyNeed
 * `hdr`: the footage is HDR of that kind, turned into SDR (HDR_TABLES) before its LUTs
 * `reader`: the decoder that reads its alpha, where ffmpeg's own drops it (VP8's and VP9's); `deep`: more than 8 bits; `rgb`: it holds RGB;
 * `colors`: what the file says of them, by H.273's codes
 * `treated`: ffmpeg's filters before all others (its noise out, stabilize.mjs steadyFilter's with its commands' file in
 * the copy's folder; of one whose frames were changed one by one (treat.mjs), when each is on, `ticks` a second)
 * `colorsOf`: the file whose colors are said on it, when it is not made straight from that one
 */

/** The end of a master export's copy's name, beside the preview's `.mp4`. */
const FINE = '-fine.mp4';
/** Whether a copy holds some parts of its video only (seekableCopies, asIsCopies): played by the film of the render it
    was made for, never by the preview. @param {string} copy */
export const partialCopy = (copy) => /-p[0-9a-f]{8}(?:-fine)?(?:-srgb)?\.mp4$/.test(copy);

/** @typedef {'made' | 'failed' | 'cancelled' | 'disk-full'} CopyResult */
/** @type {Map<string, {done: Promise<CopyResult>, stop: AbortController, readers: number}>} */
const making = new Map();

/** No single render owns a shared writer. A cancelled reader may leave immediately
 * while another still needs it. The last one waits for the writer to close and clean up.
 * @param {string} out @param {(stop:AbortSignal) => Promise<CopyResult>} write
 * @param {AbortSignal} [signal] @returns {Promise<CopyResult>} */
async function sharePlaybackCopy(out, write, signal) {
  if (signal?.aborted) return 'cancelled';
  let current = making.get(out);
  if (!current) {
    const stop = new AbortController();
    const done = write(stop.signal).finally(() => making.delete(out));
    current = { done, stop, readers: 0 };
    making.set(out, current);
  }
  const job = current;
  job.readers++;
  if (!signal) return job.done;
  const left = Promise.withResolvers();
  const cancel = () => {
    if (--job.readers === 0) job.stop.abort(signal.reason);
    else left.resolve('cancelled');
  };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const result = await Promise.race([job.done, left.promise]);
    return signal.aborted ? 'cancelled' : result;
  } finally { signal.removeEventListener('abort', cancel); }
}

/** Leave another render's copy running when only this waiter was cancelled.
 * The owner still waits for complete shutdown before it drops its part file.
 * @template T @param {Promise<T>} job @param {AbortSignal} signal
 * @returns {Promise<T|'cancelled'>} */
export async function waitSharedCopy(job, signal) {
  /** @type {() => void} */
  let cancel = () => {};
  /** @type {Promise<'cancelled'>} */
  const stopped = new Promise(resolve => {
    cancel = () => resolve('cancelled');
    if (signal.aborted) cancel();
    else signal.addEventListener('abort', cancel, { once: true });
  });
  // Install a rejection handler even if the waiter has already gone away.
  try { return await Promise.race([stopped, job]); }
  finally { signal.removeEventListener('abort', cancel); }
}

/** Bound the pre-encode colour read on disconnected Windows shares. A failed
 * lookup uses the normal empty-tag fallback, but cancellation stops the copy.
 * @param {string} file @param {AbortSignal} [signal] */
export async function playbackColorTags(file, signal) {
  if (process.platform !== 'win32') return colorTagsOf(file, playbackColorTarget(file));
  try {
    const codec = playbackColorTarget(file) ? ',codec_name' : '';
    const text = await probe(file, ['-select_streams', 'v:0', '-show_entries',
      'stream=color_primaries,color_transfer,color_space,color_range' + codec, '-of', 'json'], signal ?? AbortSignal.timeout(20_000));
    signal?.throwIfAborted();
    return parseFfprobeJson(text).streams?.[0] ?? {};
  } catch { signal?.throwIfAborted(); return {}; }
}

/** Target rate for hardware playback copies, including scaled previews.
 * @param {Pick<CopyNeed, 'w' | 'h' | 'fps' | 'previewRatio'>} need
 * @param {string | null} encoder @param {string} [platform]
 */
export function copyBitrate(need, encoder, platform = process.platform) {
  const pixelsPerSecond = ((need.w * need.h) || 1920 * 1080) * need.fps / (need.previewRatio ?? 1) ** 2;
  const bits = Math.min(120e6, Math.max(4e6, pixelsPerSecond * 0.3));
  // Linux QSV can reject the usual 4 Mbps minimum on tiny frames. Keep the
  // normal target when a retry switches to a different hardware encoder.
  if (platform !== 'linux' || encoder !== 'h264_qsv') return bits;
  return Math.min(bits, Math.max(100e3, pixelsPerSecond * 4));
}

/**
 * `file`'s copy written to `out`, under a name of its own until it is whole: another process making the same copy
 * never writes the same file, and the one renamed last is kept (the same picture). One that cannot replace a copy
 * already there (Windows, while a browser reads it) uses that copy.
 * `fine`: x264 on the processor at a quality near lossless, its grain kept (the chip's encoder at its bitrate smooths a
 * dark gradient's dither into bands). `need.luts`: graded by these LUT files, in `out`'s folder (gradeFilter).
 * `onFrames`: told how many frames it has written, as it goes.
 * @param {string} file @param {string} out @param {CopyNeed} need @param {AbortSignal} [signal]
 * @param {boolean} [fine] @param {(frames: number) => void} [onFrames]
 * @returns {Promise<'made' | 'failed' | 'cancelled' | 'disk-full'>}
 */
async function makeCopy(file, out, need, signal, fine = false, onFrames = undefined) {
  if (signal?.aborted) return 'cancelled';
  const gop = Math.max(1, Math.round(need.fps * COPY_GOP_S));
  const part = `${out}.part-${process.pid}-${randomBytes(4).toString('hex')}${extname(out)}`;
  /* decoded and written on the graphics chip when it can (encoders.mjs), else on the processor */
  let stalled = false;
  /** @type {Awaited<ReturnType<typeof prepareParts>> | undefined} */
  let write;
  /**
   * One ffmpeg: the picture of `input` (its options and `-i`) encoded with `coding` into `target`, the same frames at
   * the same times (passthrough: no frame is added or dropped; and the frames' times as the file says them, not put
   * on a grid of its frame rate, which a file at 30.3 frames a second does not fit), the picture only. On the chip,
   * `target` must keep growing: one that does not for STALL_MS is stopped.
   * @param {string[]} input @param {string[]} coding @param {string} target @param {boolean} chip
   * @param {{ cwd?: string, onFrames?: (frames: number) => void }} [where]
   */
  const encode = async (input, coding, target, chip, where = {}) => withNvencSlot(coding, async () => {
    /* cancelled a moment before this encoder: none is started */
    if (signal?.aborted) throw new Error('cancelled');
    const copied = coding[0] === '-c' && coding[1] === 'copy';
    const run = ffmpeg([...input, '-map', '0:v:0', '-an', '-sn', '-dn', ...(copied ? [] : ['-fps_mode', 'passthrough', '-enc_time_base', need.ticks ? `1:${need.ticks}` : 'demux']), ...coding, target], where);
    /* its whole tree: an ffmpeg that is a shim (Windows' package managers) runs the real one as its child */
    const stop = () => kill(run.proc);
    signal?.addEventListener('abort', stop, { once: true });
    /* cancelled while the source's color tags were read, a moment before the encoder started: an abort that has
       happened is never heard, and the copy would be made to its end for a render that is gone */
    if (signal?.aborted) stop();
    /** @type {NodeJS.Timeout | undefined} */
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
  }, signal);
  const make = async (/** @type {string | null} */ encoder, /** @type {string[]} */ decoding, download = '') => {
    const policy = appleCopyPolicy.getStore();
    if (policy && (encoder !== 'h264_videotoolbox' || !decoding.includes('videotoolbox'))) {
      policy.refused = true;
      throw new Error('Apple-only export requires a VideoToolbox media copy.');
    }
    const chip = Boolean(encoder) || decoding.length > 0;
    /* a chip that hung is not tried again for this copy: straight to the processor */
    if (chip && stalled) throw new Error('the graphics chip hung');
    /* cancelled while the chip was asked what it can do, before any encoder: none is started */
    if (signal?.aborted) throw new Error('cancelled');
    /* graded: the LUTs read from the copy's folder by names with nothing to escape (gradeLuts) */
    const graded = need.luts?.length ? gradeFilter(need, need.alpha ? 'yuva420p' : encoder ? 'nv12' : 'yuv420p') : null;
    const pictureFilter = graded ?? (need.aperture ? `scale=w='min(iw,${MAX_SIDE})':h='min(ih,${MAX_SIDE})':force_original_aspect_ratio=decrease:force_divisible_by=2`
      : need.scaled ? `scale=${need.w}:${need.h}` : null);
    const carry = cameraCarryFilter(need.before);
    const named = need.colorsOf ?? file;
    const tags = !need.alpha && !graded && (encoder || playbackColorTarget(named)) ? await playbackColorTags(named, signal) : {};
    const conversion = !graded && !need.alpha ? playbackColor(named, tags) : null;
    const outputTags = graded ? GRADED_TAGS : conversion?.tags ?? tags;
    /* treated at its own size, then graded or made smaller */
    const filter = [download, carry, conversion?.filter, need.treated, pictureFilter].filter(Boolean).join(',');
    const bits = copyBitrate(need, encoder);
    const coding = [
      ...(filter ? ['-vf', filter] : []),
      ...(need.alpha ? ['-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '0', '-crf', '18', '-row-mt', '1', '-deadline', 'realtime', '-cpu-used', '8',
        '-g', String(gop), '-keyint_min', String(gop), '-auto-alt-ref', '0', ...(graded ? GRADED_VP9_TAGS : [])]
        : encoder ? ['-pix_fmt', 'nv12', ...hardwareOptions(encoder, bits, { gop }),
          ...(policy ? ['-allow_sw', '0', '-require_sw', '0'] : []), ...h264ColorTags(outputTags)]
          : ['-c:v', 'libx264', ...(fine ? ['-preset', 'veryfast', '-crf', '8', '-tune', 'grain'] : ['-preset', 'superfast', '-crf', '16']), '-g', String(gop), '-keyint_min', String(gop), '-pix_fmt', 'yuv420p',
            ...(graded || conversion ? h264ColorTags(outputTags) : [])]),
    ];
    if (write) return write(part, { coding, decoding, together: policy ? 1 : chip ? 3 : 2,
      encode: (input, how, out, cwd) => encode(input, how, out, chip && !(how[0] === '-c' && how[1] === 'copy'), cwd ? { cwd } : {}) });
    /* a part of the file (need.range): from its first second, its picture starting at 0 */
    const trim = need.range ? ['-ss', String(need.range.from), '-t', String(need.range.to - need.range.from)] : [];
    await encode([...decoding, ...(need.aperture ? ['-copyts'] : []), ...(need.cameraOrigin !== undefined ? ['-copyts', '-itsoffset', String(-need.cameraOrigin)] : []), ...trim, ...(need.reader ? ['-c:v', need.reader] : []), '-i', file],
      need.cameraOrigin !== undefined ? [...coding, '-movie_timescale', '90000'] : coding, part, chip,
      { ...(graded || need.treated ? { cwd: dirname(out) } : {}), ...(onFrames ? { onFrames } : {}) });
  };
  /* a part that cannot be removed (Windows, a moment after its encoder ends) stays in the cache folder: it never fails
     the render that asked for the copy */
  const drop = () => { try { rmSync(part, { force: true }); } catch { /* left */ } };
  try {
    if (need.parts) write = await prepareParts(file, need.parts, need.seconds, signal);
    /* one with an alpha all on the processor: VideoToolbox drops an HEVC's alpha layer. For a clean aperture, apply FFmpeg's
       software decoder geometry before any resize */
    if (fine && need.decoder) {
      // Keep the master encoder. A format change or decoder failure retries the whole temporary file.
      try { await make(null, ['-xerror', '-abort_on', 'empty_output', ...need.decoder.input], need.decoder.download); }
      catch (error) {
        if (signal?.aborted || /no space left on device|not enough space on the disk|\bENOSPC\b/i.test(String(error))) throw error;
        if (need.gradeSource) need.gradeSource.trial = Promise.resolve(null);
        await make(null, []);
      }
    } else if (need.alpha || need.aperture || fine) await make(null, []);
    else {
      // The H.264 output trial and the decoder's checksum trial are independent.
      // onTheChip still selects the verified decoder and owns all retries.
      const [encoder] = await Promise.all([
        encoders().then(have => hardwareEncoder('h264', have)),
        process.platform === 'win32' ? hardwareDecoding() : undefined,
      ]);
      // Master, alpha and clean-aperture copies have already selected their
      // high-precision paths. For ordinary SDR playback try the entire grade
      // in one native session before the FFmpeg implementation.
      // On a wide Windows CPU the extra cold start and three reference
      // decodes cost more than a short UHD cache fill. Keep the hardware
      // encoder for these small jobs. Direct delivery avoids the copy
      // entirely and never uses this cutoff.
      const seconds = need.range ? need.range.to - need.range.from : need.gradeSource?.seconds;
      const shortCopy = process.platform === 'win32' && !need.previewRatio && seconds && seconds * need.fps < 144
        && availableParallelism() >= 16;
      const device = need.luts?.length && !shortCopy && !need.treated && need.w * need.h >= 1280 * 720
        && freemem() >= 2 * 1024 ** 3 && gradeDevice(encoder);
      let ready = false;
      if (device) {
        const finish = startMediaCopy('grade-' + device, !!need.range);
        try {
          ready = await nativeGrade(file, part, need, dirname(out), gradeFilter(need, 'yuv420p'),
            { device, bits: copyBitrate(need, encoder), gop, signal, stallMs: STALL_MS, onFrames });
        } catch (error) {
          if (signal?.aborted || /no space left on device|not enough space on the disk|\bENOSPC\b/i.test(String(error))) throw error;
          // A refused surface, failed clock or off-color comparison cannot
          // change how the reference pipeline decodes this source.
        } finally {
          finish?.(ready ? 'made' : signal?.aborted ? 'cancelled' : 'fallback', ready ? part : null);
          if (!ready) drop();
        }
      }
      if (!ready) await onTheChip(encoder, make, signal);
    }
  } catch (error) {
    drop();
    if (signal?.aborted) return 'cancelled';
    const cause = /** @type {NodeJS.ErrnoException} */ (error);
    if (cause.code === 'ENOSPC' || /no space left on device|not enough space on the disk|\bENOSPC\b/i.test(cause.message)) return 'disk-full';
    return 'failed';
  }
  return putInPlace(part, out, signal);
}

/**
 * A copy written whole under a name of its own (`part`) renamed `out`. One that cannot replace a copy already there
 * (Windows, while a browser reads it) leaves that copy, the same picture. A file a virus scanner or the indexer holds
 * for a moment refuses to move on Windows (EPERM, EACCES, EBUSY): tried again for a few seconds before the copy counts
 * as not made.
 * @param {string} part @param {string} out @param {AbortSignal} [signal] @returns {Promise<'made' | 'failed' | 'cancelled'>}
 */
async function putInPlace(part, out, signal) {
  /* a part that cannot be removed (Windows, a moment after its encoder ends) stays in the cache folder */
  const drop = () => { try { rmSync(part, { force: true }); } catch { /* left */ } };
  try {
    // On Windows ffmpeg may finish successfully before taskkill reaches it.
    // Recheck cancellation also between retries of an indexer-locked rename.
    await renameWithRetry(part, out, signal, {
      rename: (from, to) => {
        try { renameSync(from, to); } catch (e) { if (existsSync(to)) { drop(); return; } throw e; }
      },
    });
    return 'made';
  } catch {
    drop();
    return signal?.aborted ? 'cancelled' : 'failed';
  }
}

/**
 * MPEG-TS time seeks can start on a predicted picture. Read far enough back to include a key packet
 * before the wanted span, otherwise a copied clip can keep the right PTS but show damaged pictures.
 * @param {string} file @param {number} from relative to the container @param {number} origin @param {AbortSignal} [signal]
 */
async function cameraKeyStart(file, from, origin, signal) {
  if (from <= 0) return 0;
  for (let window = 4; ; window *= 2) {
    const earliest = Math.max(0, from - window);
    const interval = `${earliest ? origin + earliest : ''}%${origin + from + 1}`;
    const info = parseFfprobeJson(await probe(file, ['-select_streams', 'v:0', '-read_intervals', interval,
      '-show_entries', 'packet=pts_time,dts_time,flags', '-of', 'json'], signal));
    const key = info.packets?.findLast((/** @type {{ flags?: string, pts_time?: string, dts_time?: string }} */ packet) =>
      packet.flags?.includes('K') && Number(packet.pts_time) <= origin + from && Number.isFinite(Number(packet.dts_time)));
    // Seeking slightly before its decode time includes the key packet even on a coarse transport index.
    if (key) return Math.max(0, Number(key.dts_time) - origin - 0.5);
    if (!earliest || window >= 64) return 0;
  }
}

/**
 * @typedef {{ coding: string[], decoding?: string[], together?: number,
 *   encode: (input: string[], coding: string[], out: string, cwd?: string) => Promise<unknown>, onPart?: (share: number) => void }} PartEncoding
 */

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
 * @param {PartEncoding & { parts: [number, number][], seconds?: number, signal?: AbortSignal }} how
 */
export async function writeParts(file, target, { parts, seconds, signal, ...how }) {
  const write = await prepareParts(file, parts, seconds, signal);
  await write(target, how);
}

/**
 * Read each cut's clock once for this copy. A fallback uses
 * the same cuts. A later edit or another file always gets a fresh plan.
 * @param {string} file @param {[number, number][]} parts @param {number} [seconds] @param {AbortSignal} [signal]
 */
export async function prepareParts(file, parts, seconds = Infinity, signal) {
  const spans = copySpans(parts, seconds);
  /** @type {(number | null)[]} */
  const firsts = [];
  await eachLimited(spans, PART_PROBES, async ([a], i) => {
    const at = (await probe(file, ['-select_streams', 'v:0', '-read_intervals', `${a}%${a + 3}`, '-show_entries', 'packet=pts_time', '-of', 'csv=p=0'], signal))
      .trim().split('\n').map(Number).filter((t) => Number.isFinite(t) && t >= a - 1e-6);
    firsts[i] = at.length ? Math.min(...at) : null;
  });
  /* at least a frame each: a part shorter than its first frame's length would write nothing */
  const kept = spans.flatMap(([, b], i) => (firsts[i] == null ? [] : [{ from: /** @type {number} */ (firsts[i]), to: Math.max(b, /** @type {number} */ (firsts[i]) + 0.05) }]));
  if (!kept.length) throw new Error('no frames in the parts');
  return (/** @type {string} */ target, /** @type {PartEncoding} */ how) => writeSegments(file, target, kept, how, signal);
}

// ffconcat probes each input separately on every OS. A short, still first frame can
// leave too few 188-byte packets to distinguish MPEG-TS from an MPEG program stream.
// Reach the 2 KiB probe size with null packets (PID 0x1fff), without adding frames or time.
/** @param {string} segment */
function padShortTransportStream(segment) {
  const size = statSync(segment).size;
  const packetSize = 188, probeSize = 2048;
  if (!size || size >= probeSize || size % packetSize) return;
  const packet = Buffer.alloc(packetSize, 0xff);
  packet.set([0x47, 0x1f, 0xff, 0x10]);
  appendFileSync(segment, Buffer.alloc(Math.ceil((probeSize - size) / packetSize) * packetSize, packet));
}

/** @param {string} file @param {string} target @param {{from: number, to: number}[]} kept
 * @param {PartEncoding} how @param {AbortSignal} [signal] */
async function writeSegments(file, target, kept, { coding, decoding = [], together = 2, encode, onPart }, signal) {
  signal?.throwIfAborted();
  const work = mkdtempSync(join(tmpdir(), 'openfilm-parts-'));
  try {
    let written = 0;
    // Stop dispatching on the first failure and let active writers close their files
    // before cleanup or another encoder can retry the same copy.
    await eachLimited(kept, together, async ({ from, to }, i) => {
      signal?.throwIfAborted();
      const segment = join(work, `${i}.ts`);
      await encode([...decoding, '-ss', String(from), '-to', String(to), '-copyts', '-i', file], [...coding, '-bf', '0', '-muxdelay', '0', '-muxpreload', '0', '-f', 'mpegts'], segment);
      padShortTransportStream(segment);
      onPart?.(++written / kept.length);
    });
    signal?.throwIfAborted();
    const us = kept.map((k) => Math.round(k.from * 1e6));
    writeFileSync(join(work, 'parts.ffconcat'), `${['ffconcat version 1.0', ...kept.flatMap((_, i) => [`file '${i}.ts'`, ...(i + 1 < kept.length ? [`duration ${(us[i + 1] - us[i]) / 1e6}`] : [])])].join('\n')}\n`);
    // Concat resolves the list as a URL. Keep any # or ? in the temp folder out of that URL.
    await encode(['-f', 'concat', '-safe', '0', '-i', 'parts.ffconcat'], ['-c', 'copy'], resolve(target), work);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/* ── graded copies ────────────────────────────────────────────────────────── */

/** A graded copy's color: BT.709, with sRGB's transfer, which every browser shows as its pixels are (tagged BT.709's,
    Chromium on a Mac changes its tones once more). */
const GRADED_TAGS = { color_primaries: 'bt709', color_transfer: 'iec61966-2-1', color_space: 'bt709', color_range: 'tv' };
const GRADED_VP9_TAGS = ['-color_primaries', 'bt709', '-color_trc', 'iec61966-2-1', '-colorspace', 'bt709', '-color_range', 'tv'];

/** The exact input to the first LUT, also used to compare hardware and software decoding.
 * @param {CopyNeed} need */
function gradeRgb(need) {
  return `scale=${need.scaled ? `w=${need.w}:h=${need.h}:` : ''}in_color_matrix=${need.matrix ?? 'auto'},format=${need.alpha ? 'gbrap16le' : 'gbrp16le'}`;
}

/**
 * The filter that grades a copy's picture: read into 16-bit RGB at the source's own depth (`need.matrix`: how its YUV
 * is read, auto from its tags), through each LUT in turn (tetrahedral, as graders' tools do), then into `pix`
 * (BT.709's matrix, video range), tagged as GRADED_TAGS says.
 * @param {CopyNeed} need @param {string} pix
 */
export function gradeFilter(need, pix) {
  return [
    gradeRgb(need),
    ...(need.luts ?? []).map((lut) => (lut.oneD ? `lut1d=file=${lut.name}` : `lut3d=file=${lut.name}:interp=tetrahedral`)),
    // Keep 16-bit RGB through all LUTs. FFmpeg has applied the display rotation here.
    need.previewRatio
      ? `scale=w=iw/${need.previewRatio}:h=ih/${need.previewRatio}:flags=lanczos:out_color_matrix=bt709:out_range=tv`
      : 'scale=out_color_matrix=bt709:out_range=tv',
    `format=${pix}`,
    'setparams=color_primaries=bt709:color_trc=iec61966-2-1:colorspace=bt709:range=tv',
  ].join(',');
}

/** Replacements can retain the byte count and modification time, even for LUTs.
 * @param {string} file */
function gradeRevision(file) {
  try {
    const stat = statSync(file, { bigint: true });
    return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join('/');
  } catch { return null; }
}

/** @param {Buffer} body */
const lutHash = body => createHash('sha1').update(body).digest('hex').slice(0, 16);
/** The two bundled display transforms are immutable for the life of this worker.
 * @type {Map<'hlg' | 'pq', { name: string, body: Buffer }>} */
const displayTables = new Map();

/** The table HDR footage of `kind` is turned into SDR with, as a `.cube`: its text and a name that says which one. @param {'hlg' | 'pq'} kind */
export function displayTable(kind) {
  let table = displayTables.get(kind);
  if (!table) {
    const body = readFileSync(new URL(`./color/transforms/${HDR_TABLES[kind]}`, import.meta.url));
    table = { name: `hdr-${kind}-${lutHash(body)}.cube`, body };
    displayTables.set(kind, table);
  }
  return table;
}

/** @typedef {{ file: string, revision: string, content: string, oneD: boolean }} GradeTable */
/** @type {Map<string, GradeTable>} each LUT file's latest version */
const lutFacts = new Map();
/**
 * A LUT file's contents, as a hash (`content`), and whether it is a 1D one (`.cube`'s LUT_1D_SIZE); null when it can't
 * be read. Read once a version: a 65-point LUT is several MB.
 * @param {string} file
 */
function lutOf(file) {
  const revision = gradeRevision(file);
  if (!revision) return null;
  let facts = lutFacts.get(file);
  if (facts?.revision !== revision) {
    let body;
    try { body = readFileSync(file); } catch { return null; }
    facts = { file, revision, content: lutHash(body), oneD: /^[ \t]*LUT_1D_SIZE\b/m.test(body.toString('latin1')) };
    lutFacts.set(file, facts);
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
 * The name of `file`'s copy graded by `luts` (LUT files, in order) and treated as `treat` says (treat.mjs: steadied, its
 * noise out…; null: not), by the file's version, the LUTs' contents, `fine` (a master export's) and the part of the file
 * it holds (`range`, gradeRange; null: all of it): a LUT changed in place makes a new copy. Null when one of them can't
 * be read. A copy without LUTs is named as ever (copyBase).
 * @param {string} file @param {string[]} luts @param {boolean} [fine] @param {{ from: number, to: number } | null} [range]
 * @param {import('./treat.mjs').Treat | null} [treat]
 */
export function gradeKey(file, luts, fine = false, range = null, treat = null) {
  return gradeIdentity({ file, luts, range, treat }, fine)?.key ?? null;
}

/** What a copy's key says of how its picture is treated: nothing, steadied alone, or all that is done to it. @param {import('./treat.mjs').Treat | null | undefined} treat */
function treatKey(treat) {
  const name = treatName(treat);
  if (!name || !treat) return '';
  if (treat.steady && name === steadyName(treat.steady)) return `\0steady${STEADY_VERSION} ${name}`;
  return `\0treat${TREAT_VERSION}${treat.steady ? ` steady${STEADY_VERSION}` : ''} ${name}`;
}

/** @param {Grade} grade @param {boolean} fine */
function gradeIdentity({ file, luts, range, treat }, fine) {
  const revision = gradeRevision(file);
  if (!revision) return null;
  const tables = [];
  for (const lut of luts) {
    const facts = lutOf(lut);
    if (!facts) return null;
    tables.push(facts);
  }
  const key = hash(Buffer.from(`${VERSION}\0${file}\0${revision}\0graded${GRADED_VERSION}${fine ? ' fine' : ''}${range ? ` ${range.from}-${range.to}` : ''}\0${tables.map(t => t.content).join('\0')}`
    + treatKey(treat)
    /* before, a WebM's lost its transparency */
    + (/\.webm$/i.test(file) ? '\0alpha' : '')));
  return { key, revision, tables };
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
 * @param {string} file @param {AbortSignal} [signal] @returns {Promise<CopyNeed | null>}
 */
async function gradeNeed(file, signal) {
  let info;
  try {
    info = parseFfprobeJson(await probe(file, ['-select_streams', 'v:0', '-show_entries', `stream=width,height,avg_frame_rate,color_space,color_transfer,color_range,color_primaries,codec_name,field_order,duration,${ALPHA_ENTRIES}:stream_side_data=side_data_type`, '-of', 'json'], signal));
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
    alpha: alphaOrLayers(stream),
    ...(streamTag(stream, 'alpha_mode') === '1' && ALPHA_READERS[stream.codec_name] ? { reader: ALPHA_READERS[stream.codec_name] } : {}),
    deep: /p0?1[0246](le|be)$/.test(String(stream.pix_fmt)),
    rgb: /^(?:0?(?:rgb|bgr)|gbr|argb|abgr|x2|pal8)/.test(String(stream.pix_fmt)),
    colors: colorCodes(stream),
    matrix: !stream.color_space || stream.color_space === 'unknown' ? 'bt709' : 'auto',
    hdr: hdrKind(stream.color_transfer),
    displaySource: stream.color_range === 'tv' &&
      ((stream.codec_name === 'hevc' && stream.pix_fmt === 'yuv420p10le') || (stream.codec_name === 'h264' && stream.pix_fmt === 'yuv420p'))
      && ((stream.color_space === 'bt709' && stream.color_primaries === 'bt709' && ['bt709', 'iec61966-2-1'].includes(stream.color_transfer))
        || (stream.codec_name === 'hevc' && stream.color_space === 'bt2020nc' && stream.color_primaries === 'bt2020' && hdrKind(stream.color_transfer)))
      ? stream : undefined,
    gradeSource: gradeSource(stream),
  };
}

/** A color transform file, evaluated by src/color rather than read by ffmpeg. */
const TRANSFORM = /\.(ctf|clf)$/i;
/** Points on each side of the LUT a list of transforms is baked into (measured on real footage through a strong
    grade and ACES 2's output: 0.1 of an 8-bit code on average, p99.9 under 3; a colour graded past the display's
    gamut can land a few codes off at its edge, as with any LUT) */
const BAKED_SIZE = 65;

/** The tables being baked, by their files, each once. @type {Map<string, Promise<boolean>>} */
const baking = new Map();
/** `transforms` baked into the `.cube` `output`, on a thread of its own (grade-worker.mjs). @param {{ file: string, text: string }[]} transforms @param {string} output @returns {Promise<boolean>} */
function bakeAside(transforms, output) {
  let made = baking.get(output);
  if (!made) {
    made = new Promise((done) => {
      const part = `${output}.part-${process.pid}-${randomBytes(4).toString('hex')}`;
      const worker = new Worker(new URL('./grade-worker.mjs', import.meta.url), { workerData: { transforms, size: BAKED_SIZE, output: part } });
      let written = false;
      worker.on('message', () => { written = true; });
      worker.on('error', () => { /* told by its exit */ });
      worker.on('exit', () => {
        try { if (written) renameSync(part, output); else rmSync(part, { force: true }); } catch { written = false; }
        done(written);
      });
    });
    baking.set(output, made);
    void made.finally(() => baking.delete(output));
  }
  return made;
}

/**
 * `luts` (files, in order) evaluated as one transform and baked into a `.cube` in `dir`, named by the files' contents:
 * its name, or null when one can't be read or evaluated.
 * @param {GradeTable[]} luts @param {string} dir
 */
async function bakedGrade(luts, dir) {
  const contents = luts.map(lut => lut.content);
  const name = `grade-${createHash('sha1').update(`${BAKED_SIZE}\0${contents.join('\0')}`).digest('hex').slice(0, 16)}.cube`;
  if (existsSync(join(dir, name))) { markUsed(join(dir, name)); return name; }
  try {
    const transforms = luts.map(({ file, content }) => {
      const body = readFileSync(file);
      if (lutHash(body) !== content) throw new Error('changed color transform');
      return { file, text: body.toString('utf8') };
    });
    if (!await bakeAside(transforms, join(dir, name))) return null;
    markUsed(join(dir, name));
    return name;
  } catch {
    return null;
  }
}

/** @type {Map<string, Promise<'made' | 'failed' | 'cancelled' | 'disk-full'>>} the graded copies being made in this process, by their key and folder */
const grading = new Map();
/** @type {Map<string, number>} how far along each graded copy being made is (0–1), by its key and folder, once it can be told */
const gradeProgress = new Map();

/**
 * A grade as a copy is asked for: the video, its LUT files in order, the part of it (gradeRange), how its picture is
 * treated (treat.mjs; none: not).
 * @typedef {{ file: string, luts: string[], range?: { from: number, to: number } | null, wanted?: { from: number, to: number } | null, treat?: import('./treat.mjs').Treat | null }} Grade
 */

/**
 * How the camera moves in the part `range` of `file` (stabilize.mjs motionOf), kept in `dir` by the file's version and
 * the part: measured once, however strongly it is then steadied. Null when it can't be read.
 * @param {string} file @param {{ from: number, to: number } | null} range @param {string} dir @param {AbortSignal} [signal]
 * @param {(frames: number) => void} [onFrame] @returns {Promise<Awaited<ReturnType<typeof motionOf>> | null>}
 */
async function motionKept(file, range, dir, signal, onFrame) {
  const revision = gradeRevision(file);
  if (!revision) return null;
  const name = `motion-${createHash('sha1').update(`${VERSION}\0${STEADY_VERSION}\0${file}\0${revision}\0${range ? `${range.from}-${range.to}` : ''}`).digest('hex').slice(0, 16)}.json`;
  const at = join(dir, name);
  if (existsSync(at)) {
    try { const kept = JSON.parse(readFileSync(at, 'utf8')); markUsed(at); return kept; } catch { /* measured again */ }
  }
  let motion;
  try {
    motion = await motionOf(file, { input: range ? ['-ss', String(range.from), '-t', String(range.to - range.from)] : [], signal, onFrame });
  } catch { return null; }
  const part = `${at}.part-${process.pid}-${randomBytes(4).toString('hex')}`;
  try { writeFileSync(part, JSON.stringify(motion)); renameSync(part, at); markUsed(at); } catch { rmSync(part, { force: true }); }
  return motion;
}

/**
 * Studio can start grading for playback just as an isolated export worker
 * needs the same copy. Coordinate only on the local temp volume, including
 * when the film is on a share. An old marker or an unavailable temp folder
 * must never prevent an export. Only use a published copy, never a part.
 * @param {string} id @param {string} output @param {AbortSignal | undefined} signal
 * @param {(progress?: (frames: number) => void) => ReturnType<typeof makeCopy>} make
 * @returns {ReturnType<typeof makeCopy>}
 */
async function shareGrade(id, output, signal, make) {
  const path = join(tmpdir(), 'openfilm-grade-' + createHash('sha256').update(id).digest('hex') + '.lock');
  let deadline = performance.now() + 10_000, seen = 0;
  while (!signal?.aborted) {
    let owner;
    try { owner = await open(path, 'wx', 0o600); }
    catch {
      // An exclusive open can fail with a sharing violation as well as EEXIST.
      // Check the lease and the published copy before starting another writer.
      const marker = await lstat(path).catch(() => null);
      if (marker && marker.mtimeMs > seen) { seen = marker.mtimeMs; deadline = performance.now() + 10_000; }
      if (!marker || !marker.isFile() || Date.now() - marker.mtimeMs >= 10_000 || performance.now() >= deadline) {
        return existsSync(output) ? 'made' : make();
      }
      await delay(75, undefined, { signal }).catch(() => {});
      continue;
    }
    try {
      if (signal?.aborted) return 'cancelled';
      // A long 4K grade can still be advancing after ten seconds. Extend its lease only
      // on new encoded frames. A crashed or hung owner stops renewing automatically.
      let last = 0, next = 0;
      return existsSync(output) ? 'made' : await make(frames => {
        if (frames <= last || performance.now() < next) return;
        last = frames;
        next = performance.now() + 2000;
        const now = new Date();
        void owner.utimes(now, now).catch(() => {});
      });
    } finally {
      await owner.close().catch(() => {});
      await unlink(path).catch(() => {});
    }
  }
  return 'cancelled';
}

/** Stage the exact same transforms for the playback copy and direct delivery.
 * @param {Grade} grade @param {CopyNeed} need @param {GradeTable[]} tables @param {string} dir */
async function stageGrade(grade, need, tables, dir) {
  /** @type {{ name: string, oneD: boolean }[]} */
  const luts = [];
  /* HDR footage turned into SDR first, as the browser shows it, so its grade starts from the picture it showed;
     not when its grade takes the file's own HDR as its input (color's HDR · HLG, `looks/in-hlg.ctf`) */
  if (need.hdr && !grade.luts.some(hdrInput)) {
    let table;
    try { table = displayTable(need.hdr); } catch { return null; }
    const { name, body } = table;
    if (!existsSync(join(dir, name))) {
      const part = join(dir, `${name}.part-${process.pid}-${randomBytes(4).toString('hex')}`);
      try { writeFileSync(part, body); renameSync(part, join(dir, name)); } catch { rmSync(part, { force: true }); if (!existsSync(join(dir, name))) return null; }
    }
    markUsed(join(dir, name));
    luts.push({ name, oneD: false });
  }
  /* a list with a color transform file: the whole list baked into one LUT, named by its files' contents */
  const transforms = grade.luts.some((lut) => TRANSFORM.test(lut));
  if (transforms) {
    const baked = await bakedGrade(tables, dir);
    if (!baked) return null;
    luts.push({ name: baked, oneD: false });
  }
  for (const facts of transforms ? [] : tables) {
    const name = `lut-${facts.content}.cube`;
    if (!existsSync(join(dir, name))) {
      // Only the first cut needs to stage the table from the source
      // drive. Do not publish a changed table under the previous hash.
      let body;
      try { body = readFileSync(facts.file); } catch { return null; }
      if (lutHash(body) !== facts.content) return null;
      const part = join(dir, `${name}.part-${process.pid}-${randomBytes(4).toString('hex')}`);
      try { writeFileSync(part, body); renameSync(part, join(dir, name)); } catch { rmSync(part, { force: true }); if (!existsSync(join(dir, name))) return null; }
    }
    markUsed(join(dir, name));
    luts.push({ name, oneD: facts.oneD });
  }
  return luts;
}

/** One verified source clock and one full-frame graded video. The film
 * planner separately checks layout, delivery options and timeline membership.
 * @param {Grade} grade @param {string} root
 * @param {{size:{w:number,h:number},fps:number,from:number,count:number,encoder:string,signal?:AbortSignal,
 * display?:(stream:Record<string, unknown>)=>Promise<string|null>}} target */
export async function planGradeDelivery(grade, root, { size, fps, from, count, encoder, signal, display }) {
  const device = gradeDevice(encoder);
  if (!device || treatName(grade.treat) || !Number.isSafeInteger(from) || count < 24) return null;
  const need = await gradeNeed(grade.file, signal);
  if (!need || need.fps !== fps || need.alpha || need.scaled || Math.max(need.w, need.h) > 4096) return null;
  // Footage with no user look follows the current browser's display
  // conversion. Never apply the bundled grade transform a second time.
  const plain = !grade.luts.length;
  if (plain) {
    if (!display || !need.displaySource) return null;
    const table = await display(need.displaySource);
    if (!table) return null;
    grade = { ...grade, luts: [table] };
  }
  const identity = gradeIdentity(grade, false);
  if (!identity) return null;
  const folder = outDir(root, 'seek');
  const luts = await stageGrade(grade, plain ? { ...need, hdr: null } : need, identity.tables, folder);
  if (!luts) return null;
  const input = { ...need, luts, range: { from: from / fps, to: (from + count) / fps } };
  const { nativeGradePlan } = await import('./native-grade-check.mjs');
  const plan = await nativeGradePlan(grade.file, input, folder, signal);
  if (!plan || plan.count !== count || plan.firstFrame !== from || plan.firstFrame - plan.decodeFromFrame > Math.max(count, 300)) return null;
  const ratio = plan.outWidth / size.w;
  if (![1, 1.5, 2, 3, 4].includes(ratio) || plan.outHeight !== ratio * size.h) return null;
  // The native stage shares the same LUT chain, with the final raster
  // applied directly to the sampled image before H.264 quantization.
  const reference = gradeFilter(input, 'yuv420p') + (ratio === 1 ? '' : ',scale=' + size.w + ':' + size.h + ':flags=lanczos');
  const current = () => gradeIdentity(grade, false)?.key === identity.key;
  if (!current()) return null;
  return {
    key: identity.key, inputs: [grade.file, ...grade.luts], device, tableBytes: plan.tables.length, turn: plan.turn, scaled: ratio !== 1,
    /** @param {string} output
     * @param {{quality:number,bits:number,gop:number,signal?:AbortSignal,overlay?:Buffer,onFrames:(n:number)=>void}} options */
    async encode(output, options) {
      return current() && await nativeGrade(grade.file, output, input, folder, reference,
        { ...options, device, plan: { ...plan, outWidth: size.w, outHeight: size.h } }) && current();
    },
  };
}

/** @param {unknown} error */
const roomGone = (error) => /no space left on device|not enough space on the disk|\bENOSPC\b/i.test(String(error));

/**
 * `grade`'s copy (key `key`) made in `root`'s cache: its LUTs copied beside it under their contents' names, which a
 * filter reads with nothing to escape; steadied, its camera's motion measured and each frame's correction written
 * beside it too (stabilize.mjs); its frames changed, one by one, where its treatment asks for that (treat.mjs), into a
 * file that goes once the copy is made; then the copy (makeCopy). One at a time a copy in this process.
 * @param {Grade} grade @param {string} root
 * @param {{ key: string, revision: string, tables: GradeTable[], previewRatio?: number, sourceKey?: string }} identity @param {boolean} fine
 * @param {Map<string, Promise<CopyNeed | null>>} probes @param {AbortSignal} [signal] @param {number} [commit]
 * @param {number} [patience] how long a look at the file may take, ms (a share gone away): for a preview, which its signal does not end by itself
 */
function makeGraded(grade, root, { key, revision, tables, previewRatio, sourceKey = key }, fine, probes, signal, commit, patience = signal ? 0 : 20_000) {
  const id = `${root}\0${key}`;
  let job = grading.get(id);
  if (!job) {
    job = (async () => {
      // Multiple cuts or grades of one recording share a bounded stream
      // lookup, never across batches or across a replacement of that file.
      const source = `${grade.file}\0${revision}`;
      const shared = process.platform === 'win32' || process.platform === 'darwin';
      let reading = probes.get(source);
      if (!reading) {
        reading = gradeNeed(grade.file, shared ? (patience ? AbortSignal.any([AbortSignal.timeout(patience), ...(signal ? [signal] : [])]) : signal) : undefined);
        if (shared) probes.set(source, reading);
      }
      const need = await reading;
      if (!need && probes.get(source) === reading) probes.delete(source);
      if (signal?.aborted) return /** @type {const} */ ('cancelled');
      if (!need) return /** @type {const} */ ('failed');
      const dir = outDir(root, 'seek');
      const range = grade.range ?? null, treat = treatName(grade.treat) ? grade.treat : null, byFrame = framesTreated(treat);
      /* how far along it is: its motion measured, its frames changed, the copy written, each its share of the time */
      const share = treat?.steady ? (byFrame ? [0.15, 0.6, 0.25] : [1 / 3, 0, 2 / 3]) : byFrame ? [0, 0.75, 0.25] : [0, 0, 1];
      const along = (/** @type {number} */ part, /** @type {number} */ v) => {
        const before = share.slice(0, part).reduce((sum, x) => sum + x, 0);
        gradeProgress.set(id, Math.max(gradeProgress.get(id) ?? 0, Math.min(0.99, before + share[part] * Math.min(1, v))));
      };
      const expected = range ? (range.to - range.from) * need.fps : (need.gradeSource?.seconds ?? 0) * need.fps;
      let frames = expected;
      const filters = treat?.denoise ? [denoiseFilter(treat.denoise)] : [];
      if (treat?.steady) {
        const motion = await motionKept(grade.file, range, dir, signal, expected ? (n) => along(0, n / expected) : undefined);
        if (signal?.aborted) return /** @type {const} */ ('cancelled');
        if (!motion) return /** @type {const} */ ('failed');
        frames = motion.times.length;
        const plan = steadyPlan(motion, treat.steady);
        /* its commands' file named by what it says: the filter reads it with nothing to escape */
        const name = `steady-${createHash('sha1').update(`${motion.w}x${motion.h}\0${steadyName(treat.steady)}\0${JSON.stringify(plan)}`).digest('hex').slice(0, 16)}.cmd`;
        const made = steadyFilter(motion, plan, { file: name, alpha: need.alpha });
        if (!existsSync(join(dir, name))) {
          const part = join(dir, `${name}.part-${process.pid}-${randomBytes(4).toString('hex')}`);
          try { writeFileSync(part, made.commands); renameSync(part, join(dir, name)); } catch { rmSync(part, { force: true }); if (!existsSync(join(dir, name))) return /** @type {const} */ ('failed'); }
        }
        markUsed(join(dir, name));
        filters.push(made.filter);
        along(0, 1);
      }
      const luts = await stageGrade(grade, need, tables, dir);
      if (!luts) return /** @type {const} */ ('failed');
      const output = join(dir, `${key}${need.alpha ? '.webm' : '.mp4'}`);
      const current = () => gradeKey(grade.file, grade.luts, fine, range, treat ?? null) === sourceKey;
      let own = false;
      /** @param {(frames: number) => void} [progress] */
      const make = async (progress) => {
        own = true;
        // Keep 4K decoder surfaces out of the last few GiB of available RAM or commit.
        const trial = shared && fine && !treat && !need.alpha && luts.length && need.gradeSource
          && Math.min(freemem(), commit ?? Infinity) >= 6 * 2 ** 30
          ? gradeDecoder(grade.file, need.gradeSource, range, need.fps, gradeRgb(need), hardwareDecoding, signal) : null;
        const decoder = trial && signal ? await waitSharedCopy(trial, signal) : await trial;
        if (signal?.aborted || decoder === 'cancelled') return /** @type {const} */ ('cancelled');
        /* a LUT or source changed during staging or calibration: this key would describe other contents */
        if (!current()) return /** @type {const} */ ('failed');
        const copying = { ...need, luts, previewRatio };
        const written = (/** @type {number} */ all, before = 0) => (all || progress ? (/** @type {number} */ n) => { progress?.(before + n); if (all) along(2, n / all); } : undefined);
        if (!byFrame || !treat) {
          return makeCopy(grade.file, output, { ...copying, decoder, ...(range ? { range } : {}), ...(filters.length ? { treated: filters.join(',') } : {}) }, signal, fine && !need.alpha, written(frames));
        }
        /* named as a copy not finished, so one a crash left goes with those (cache-sweep.mjs) */
        const middle = `${output}.part-${process.pid}-${randomBytes(4).toString('hex')}`;
        try {
          const { times, ticks } = await treatFrames(grade.file, middle, treat, {
            input: [...(range ? ['-ss', String(range.from), '-t', String(range.to - range.from)] : []), ...(need.reader ? ['-c:v', need.reader] : [])], from: range?.from ?? 0, fps: need.fps, filters, cwd: dir,
            pix: need.alpha ? 'yuva420p' : need.deep ? 'yuv420p10le' : 'yuv420p', ...(need.colors ? { colors: need.colors } : {}), rgb: need.rgb, signal,
            onFrame: (n) => { progress?.(n); if (frames) along(1, n / frames); },
          });
          along(1, 1);
          const long = range ? range.to - range.from : (/** @type {number} */ (times.at(-1)) + 1 / need.fps);
          // treatFrames already writes limited-range samples. Do not reapply a full-range AVI conversion here.
          return await makeCopy(middle, output, { ...copying, reader: undefined, ...(need.rgb ? { matrix: 'bt709' } : {}), fps: Math.max(need.fps, times.length / long), treated: timesFilter(times, ticks), ticks,
            ...(legacyMpegTarget(grade.file) ? { colorsOf: grade.file } : {}) }, signal, fine && !need.alpha, written(times.length, frames));
        } catch (error) {
          return signal?.aborted ? /** @type {const} */ ('cancelled') : roomGone(error) ? /** @type {const} */ ('disk-full') : /** @type {const} */ ('failed');
        } finally {
          await rm(middle, { force: true, maxRetries: 5, retryDelay: 100 }).catch(() => { /* swept with the parts */ });
        }
      };
      if (!shared) return make();
      const result = await shareGrade(id, output, signal, make);
      // The file can change while a different worker is publishing our copy.
      return !own && result === 'made' && !current() ? /** @type {const} */ ('failed') : result;
    })().finally(() => { grading.delete(id); gradeProgress.delete(id); });
    grading.set(id, job);
  }
  return job;
}

/**
 * The copies of `grades` ({ file, luts, treat }, filmGrades) graded by their LUTs and treated, made in `root`'s cache
 * (or found there from before): a map from each one's key (gradeKey) to its copy. One that can't be made (a LUT ffmpeg
 * does not read) is told to `failed`, and its clip is played as it is. `fine`: copies for a master export
 * (seekableCopies).
 * `commit`: on Windows, how much memory can still be committed (seekableCopies).
 * @param {Grade[]} grades @param {string} root
 * @param {{ signal?: AbortSignal, fine?: boolean, failed?: (grade: Grade) => void, commit?: number, origins?: Map<string,number> }} [options]
 */
export async function gradedCopies(grades, root, { signal, fine = false, failed, commit, origins } = {}) {
  /** @type {Map<string, string>} */
  const copies = new Map();
  /** @type {Map<string, Promise<CopyNeed | null>>} */
  const probes = new Map();
  // Film planning groups by LUT path. Disk and playback keys use LUT bytes,
  // so different names can still share one copy and one clock. Merge their
  // required source windows before any worker can publish a shorter copy.
  const queue = [];
  const windows = new Map();
  const selecting = origins && !fine && grades.some(g => g.wanted)
    && (process.platform === 'win32' || process.platform === 'darwin');
  for (const grade of grades) {
    if (signal?.aborted) return copies;
    const request = selecting ? gradeIdentity(grade, fine) : undefined;
    const previous = request && windows.get(request.key);
    if (previous) {
      const a = previous.wanted, b = grade.wanted;
      previous.wanted = a && b ? { from: Math.min(a.from, b.from), to: Math.max(a.to, b.to) } : null;
      continue;
    }
    const item = request ? { ...grade } : grade;
    if (request) windows.set(request.key, item);
    queue.push({ grade: item, request });
  }
  /* two at a time, as seekableCopies */
  const worker = async () => {
    for (let item = queue.shift(); item; item = queue.shift()) {
      if (signal?.aborted) return;
      const { grade } = item;
      const request = item.request === undefined ? gradeIdentity(grade, fine) : item.request;
      if (!request) { startMediaCopy('grade', !!grade.range)?.('failed'); failed?.(grade); continue; }
      const made = gradedFile(root, request.key);
      const use = (/** @type {string} */ copy, /** @type {number | null} */ from = null) => {
        markUsed(copy, () => gradeNote(grade));
        if (from === null) origins?.delete(request.key);
        else origins?.set(request.key, from);
        copies.set(request.key, copy);
      };
      if (made) { startMediaCopy('grade', !!grade.range)?.('reused', made); use(made); continue; }
      // Keep the public lookup key local to this render. The disk key must
      // always include the actual interval, even when it starts at zero.
      const candidates = [{ grade, identity: request }];
      if (selecting && grade.wanted && !treatName(grade.treat) && !grading.has(root + '\0' + request.key)) {
        const wanted = gradeRange([grade.wanted.from, grade.wanted.to]);
        if (wanted) {
          const { gradeWindow } = await import('./native-grade-check.mjs');
          const range = await gradeWindow(grade.file, grade.range ?? null, wanted, signal);
          if (signal?.aborted) return;
          if (range) {
            const cut = { ...grade, range };
            const identity = gradeIdentity(cut, false);
            if (identity && gradeIdentity(grade, false)?.key === request.key) candidates.unshift({ grade: cut, identity });
          }
        }
      }
      for (const candidate of candidates) {
        if (signal?.aborted) return;
        const { identity } = candidate;
        const { key } = identity;
        const cached = gradedFile(root, key);
        const id = root + '\0' + key;
        let waiting = grading.has(id);
        const finish = startMediaCopy('grade', !!candidate.grade.range);
        const wait = () => {
          const job = makeGraded(candidate.grade, root, identity, fine, probes, signal, commit);
          return waiting && signal && (process.platform === 'win32' || process.platform === 'darwin') ? waitSharedCopy(job, signal) : job;
        };
        let result = cached ? /** @type {const} */ ('reused') : await wait();
        if (result === 'cancelled' && !signal?.aborted) {
          waiting = grading.has(id);
          result = await wait();
        }
        const copy = cached ?? (result === 'made' ? gradedFile(root, key) : null);
        finish?.(result === 'made' && waiting ? 'shared' : result, copy);
        if (copy) {
          use(copy, key === request.key ? null : candidate.grade.range?.from ?? 0);
          break;
        }
        if (result === 'cancelled') break;
        if (identity === request || result === 'disk-full') { failed?.(grade); break; }
      }
    }
  };
  await Promise.all(Array.from({ length: copiesAtOnce(fine, commit) }, () => worker()));
  return copies;
}

/** @type {Set<string>} graded copies that could not be made, by their key and folder: not tried again this launch */
const gradeFailed = new Set();

// A film can ask for every grade in one turn. Bound the combined cost of
// opening decoders and verifying their frames, even across multiple projects.
/** @type {Map<string, () => Promise<void>>} */
const previewJobs = new Map();
/** @type {Set<string>} */
const activePreviews = new Set();
/** How often it is looked at whether the color a preview's copy is made of is still the clip's, ms. */
const SUPERSEDED_MS = 500;
function drainGrades() {
  const limit = availableParallelism() >= 12 && freemem() >= 8 * 2 ** 30 ? 2 : 1;
  while (activePreviews.size < limit) {
    const next = previewJobs.entries().next().value;
    if (!next) break;
    const [id, start] = next;
    previewJobs.delete(id);
    activePreviews.add(id);
    void start().catch(() => gradeFailed.add(id)).finally(() => {
      activePreviews.delete(id);
      drainGrades();
    });
  }
}

/** Only shrink a raster for which we have an exact area filter. The short
 * side is invariant under rotation. Other sources reuse the full-size copy.
 * @param {CopyNeed} need @param {number} height */
function previewRatioOf(need, height) {
  const ratio = Math.min(need.w, need.h) / height;
  return !need.alpha && !need.scaled && [1.5, 2, 3, 4].includes(ratio)
    && need.w % (2 * ratio) === 0 && need.h % (2 * ratio) === 0 ? ratio : 0;
}

// Adjacent cuts and different looks share a bounded probe, keyed by file
// revision. Never share these mutable decoder trials with master exports.
/** @type {Map<string, Promise<CopyNeed | null>>} */
const previewProbes = new Map();

/**
 * For a preview: `file`'s copy graded by `luts` and treated as `treat` says (treat.mjs; null: not) in `root`'s cache, of the
 * part `time` plays ([in, out] source seconds; none: all of it), its key and the source second it starts at (`from`)
 * when it is made; else it is begun (once) and `making` is said, with how far along it is (`progress`, 0–1) once that
 * can be told; null when it can't be made.
 * @param {string} file @param {string[]} luts @param {string} root @param {readonly number[] | null} [time]
 * @param {import('./treat.mjs').Treat | null} [treat]
 * @param {number} [height] Proxy short side in pixels. Zero keeps the full resolution.
 * @returns {{ key: string, from: number } | { making: true, progress?: number } | null}
 */
export function gradeSoon(file, luts, root, time = null, treat = null, height = 0) {
  const range = gradeRange(time);
  const grade = { file, luts, range, treat };
  const source = gradeIdentity(grade, false);
  if (!source) return null;
  // A proxy may never be picked up by a render, even a standard export.
  const proxy = !treatName(treat) && luts.length && [540, 720, 1080].includes(height)
    ? hash(Buffer.from(`${source.key}\0preview ${height}`)) : null;
  const key = proxy && !gradeFailed.has(`${root}\0${proxy}`) ? proxy : source.key;
  const id = `${root}\0${key}`;
  const made = gradedFile(root, key);
  if (made) { markUsed(made, () => gradeNote(grade)); return { key, from: range?.from ?? 0 }; }
  if (gradeFailed.has(id)) return null;
  if (!previewJobs.has(id) && !activePreviews.has(id) && !grading.has(id)) {
    previewJobs.set(id, async () => {
      // A queued edit may have been superseded while other clips ran.
      if (gradeIdentity(grade, false)?.key !== source.key) return;
      /** @type {typeof source & { sourceKey?: string, previewRatio?: number }} */
      let identity = source;
      if (key !== source.key) {
        const ref = file + '\0' + source.revision;
        let probe = previewProbes.get(ref);
        if (!probe) {
          probe = gradeNeed(file, AbortSignal.timeout(20_000));
          previewProbes.set(ref, probe);
          if (previewProbes.size > 64) previewProbes.delete(/** @type {string} */ (previewProbes.keys().next().value));
        }
        const need = await probe;
        if (!need && previewProbes.get(ref) === probe) previewProbes.delete(ref);
        const previewRatio = need && previewRatioOf(need, height);
        if (previewRatio) identity = { ...source, key, sourceKey: source.key, previewRatio };
        else gradeFailed.add(id);
      }
      const target = root + '\0' + identity.key;
      if (gradedFile(root, identity.key) || gradeFailed.has(target)) return;
      const finish = startMediaCopy('grade', !!range);
      /* a color changed again while its copy is made: the copy is of no use any more, and the next one waits for it */
      const stop = new AbortController();
      const looking = setInterval(() => { if (gradeIdentity(grade, false)?.key !== source.key) stop.abort(); }, SUPERSEDED_MS);
      looking.unref();
      const result = await makeGraded(grade, root, identity, false, key !== source.key ? previewProbes : new Map(), stop.signal, undefined, 20_000).finally(() => clearInterval(looking));
      const copy = result === 'made' ? gradedFile(root, identity.key) : null;
      finish?.(result, copy);
      if (copy) markUsed(copy, () => gradeNote(grade));
      /* not one given up as its color changed: that one can come back (an undo) */
      else if (result !== 'cancelled' && gradeIdentity(grade, false)?.key === source.key) gradeFailed.add(target);
    });
    drainGrades();
  }
  const progress = gradeProgress.get(id);
  return progress == null ? { making: true } : { making: true, progress };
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
 * would turn from BT.709's to BT.601's). For 8-bit H.264 with only a BT.709 matrix the copy names BT.709 primaries
 * explicitly, so a small video keeps its colours when Chromium would otherwise guess them from its height.
 * Full-range UHD 4:2:2 HEVC with explicit BT.709 colors also retains those primaries and matrix on a Mac.
 * Other incomplete combinations keep their original signalling.
 * @param {Record<string, any> | null | undefined} stream
 * @returns {{ primaries: string, matrix: string } | null}
 */
export function asIsColors(stream) {
  if (!stream) return null;
  const { color_primaries: primaries, color_transfer: transfer, color_space: matrix } = stream;
  if (said(primaries) && said(transfer) && said(matrix)) return { primaries: String(primaries), matrix: String(matrix) };
  if (fullRange422Display(stream)) return { primaries: 'bt709', matrix: 'bt709' };
  if (matrixOnly709(stream)) {
    if (!Number.isFinite(stream.height) || !(stream.height > 0)) return null;
    // Chromium's software decoder disregards a solitary matrix for small or interlaced H.264 on macOS.
    const software = stream.height < 360 || INTERLACED.has(String(stream.field_order));
    if (process.platform === 'darwin' && stream.field_order === 'progressive') {
      return { primaries: 'bt709', matrix: 'bt709' };
    }
    return software ? guessedColors(stream, 'darwin') : { primaries: 'bt709', matrix: 'bt709' };
  }
  if (said(primaries) || said(transfer) || said(matrix)) return null;
  if (usesPortrait709(stream)) return { primaries: 'bt709', matrix: 'bt709' };
  return guessedColors(stream, 'darwin');
}

/** Apple displays this untagged vertical AVC range as BT.709. A render copy that labels
 * its 4:4:4 pictures as SD shifts saturated colours away from the editor's playback proxy.
 * @param {Record<string, any> | null | undefined} stream */
function usesPortrait709(stream) {
  if (process.platform !== 'darwin' || stream?.codec_name !== 'h264' || stream.pix_fmt !== 'yuv444p'
      || stream.field_order !== 'progressive' || stream.sample_aspect_ratio !== '1:1'
      || !(stream.width > 0 && stream.width < stream.height && stream.height > 576 && stream.height < 720)) return false;
  if (said(stream.color_primaries) || said(stream.color_transfer) || said(stream.color_space)
      || (said(stream.color_range) && stream.color_range !== 'tv')) return false;
  return !Object.keys(stream.tags ?? {}).some(key => key.toLowerCase() === 'rotate')
    && !(stream.side_data_list ?? []).some((/** @type {{ side_data_type?: string }} */ side) =>
      side.side_data_type === 'Display Matrix' || side.side_data_type === 'Frame Cropping');
}

/** A full-range UHD HEVC source whose matrix and primaries are explicit while its transfer is absent.
 * The Mac display copy preserves its 10-bit code values. Keep unknown geometry, layered video and HDR on their own path.
 * @param {Record<string, any> | null | undefined} stream */
function fullRange422Display(stream) {
  return process.platform === 'darwin' && stream?.codec_name === 'hevc' && stream.pix_fmt === 'yuv422p10le'
    && stream.width === 3840 && stream.height === 2160 && (!stream.sample_aspect_ratio || stream.sample_aspect_ratio === '1:1')
    && (!said(stream.field_order) || stream.field_order === 'progressive')
    && stream.color_range === 'pc' && stream.color_space === 'bt709' && stream.color_primaries === 'bt709'
    && !said(stream.color_transfer) && !alphaOrLayers(stream)
    && !(stream.side_data_list ?? []).some((/** @type {{ side_data_type?: string }} */ side) =>
      /DOVI|Dolby Vision|Display Matrix|Frame Cropping/i.test(String(side.side_data_type)));
}

/** An 8-bit H.264 with a BT.709 matrix, but neither of the other two color fields.
 * @param {Record<string, any> | null | undefined} stream */
const matrixOnly709 = (stream) => stream?.codec_name === 'h264' && stream.pix_fmt === 'yuv420p'
  && stream.color_space === 'bt709' && !said(stream.color_primaries) && !said(stream.color_transfer);

/** A nested page may first request footage while its frame is being captured. Prepare a whole, lossless
 * remux only within the normal whole-file budget. An arbitrary HTML page can seek anywhere in its file.
 * @param {string} file @param {string} root @param {AbortSignal} [signal] */
export async function lateMatrixCopy(file, root, signal) {
  if (process.platform !== 'darwin' || statSync(file).size > AS_IS_WHOLE_BYTES) return null;
  const stream = await streamOf(file, signal);
  // A page may first fetch its own file after the timeline's input scan. An explicitly BT.709
  // opaque H.264 or HEVC then needs the same lossless transfer retag as a declared video clip.
  // Keep other gamuts, untagged material, HDR and alpha on their established paths.
  const known709 = (stream?.codec_name === 'h264' || stream?.codec_name === 'hevc')
    && stream.color_primaries === 'bt709' && stream.color_transfer === 'bt709' && stream.color_space === 'bt709'
    && !alphaOrLayers(stream);
  if ((!matrixOnly709(stream) && !known709) || Number(stream?.seconds) > MAX_SECONDS) return null;
  return (await asIsCopies([file], root, { signal })).get(file) ?? null;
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
    && !alphaOrLayers(stream) && asIsColors(stream) != null;
}

/**
 * Whether a Mac's browser shows a video's middle tones lighter than its numbers say, by the file's first video stream
 * as ffprobe tells it: footage whose tones it reads as BT.709's (MAC_709) and decodes on the graphics chip. What it
 * decodes on the processor (guessedColors: H.264 and AV1 below 360 high, VP8) it shows as it is. Footage heavier than
 * the chip takes (10 bits, 4:2:2, interlaced, a codec the browser has no decoder for) is played from an 8-bit H.264
 * copy that says the same colors, and is lighter as well. A preview shows what it draws of such a video itself, and its
 * graded copy, as light (plugins/film/lib/timeline.mjs).
 * @param {Record<string, any> | null | undefined} stream @param {string} [platform]
 */
export function shownLighter(stream, platform = process.platform) {
  return platform === 'darwin' && !!stream && readAs709(stream.color_transfer) && !alphaOrLayers(stream)
    && (stream.codec_name === 'hevc' || (stream.codec_name !== 'vp8' && Number(stream.height) >= 360));
}

/** Only light, short MP4s are normalized during preview. A long recording must start playing immediately. */
const PREVIEW_TAG_BYTES = 16 * 1024 * 1024;

/** @param {string} file @param {string} root */
function previewTagTarget(file, root) {
  if ((process.platform !== 'darwin' && process.platform !== 'win32') || extname(file).toLowerCase() !== '.mp4') return null;
  try {
    const stat = statSync(file);
    if (!stat.isFile() || stat.size > PREVIEW_TAG_BYTES) return null;
    const identity = [file, stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join('\0');
    const name = hash(Buffer.from('preview matrix 709 v1\0' + identity));
    return { path: join(root, '.openfilm', 'cache', 'seek', name + '.mp4'), stat };
  } catch { return null; }
}

/** @param {string} file @param {string} root */
export function readyPreviewMatrix(file, root) {
  const target = previewTagTarget(file, root);
  if (!target || matrixMisses.has(target.path) || !existsSync(target.path)) return null;
  markUsed(target.path, sourceNote(file, target.stat));
  return target.path;
}

/** @type {Map<string, Promise<void>>} Concurrent ranges of the same source await a single copy. */
const previewTagJobs = new Map();
// After a failed remux, repeated Windows byte-range requests must keep reading the
// original. The path includes the source revision and the project's cache directory.
/** @type {Set<string>} */
const matrixMisses = new Set();

/** @param {string} file @param {string} root */
export function preparePreviewMatrix(file, root) {
  const target = previewTagTarget(file, root);
  if (!target || matrixMisses.has(target.path) || existsSync(target.path)) return;
  const active = previewTagJobs.get(target.path);
  if (active) return active;
  const make = async () => {
    // An unreadable movie must still be offered to the editor if probing it stalls.
    const stream = await streamOf(file, AbortSignal.timeout(1500));
    // Windows Chromium can infer SD colors even with a BT.709 matrix when the other two
    // fields are absent. Keep this lossless remux limited to small, zero-origin SDR MP4s.
    const windows = process.platform === 'win32';
    if (!matrixOnly709(stream) || alphaOrLayers(stream) || stream?.field_order !== 'progressive'
        || !(stream.height > 0 && stream.height < (windows ? 720 : 360)) || (windows && stream.color_range !== 'tv')
        || !(stream.seconds > 0 && stream.seconds <= 60) || !Number.isFinite(stream.containerStart) || Math.abs(stream.containerStart) > .001
        || !Number.isFinite(Number(stream.start_time)) || Math.abs(Number(stream.start_time)) > .001) return;
    const free = freeSpace(dirname(target.path));
    if (free != null && free - target.stat.size < AS_IS_ROOM) return;
    outDir(root, 'seek');
    const tmp = target.path + '.part-' + process.pid + '-' + randomBytes(4).toString('hex') + '.mp4';
    try {
      // Set AVC VUI and MP4 color fields. Keep the compressed pictures, audio and track clocks.
      await ffmpeg(['-copyts', '-i', file, '-map', '0', '-c', 'copy',
        '-bsf:v:0', 'h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1',
        '-color_primaries:v:0', 'bt709', '-color_trc:v:0', 'bt709', '-colorspace:v:0', 'bt709',
        '-avoid_negative_ts', 'disabled', '-movflags', '+faststart', tmp], { timeoutMs: 5000, what: 'preview color tags' }).done;
      if (previewTagTarget(file, root)?.path !== target.path) return;
      await rename(tmp, target.path);
      markUsed(target.path, sourceNote(file, target.stat));
    } finally {
      await rm(tmp, { force: true }).catch(() => {});
    }
  };
  // A read-only or full project, or a stream that cannot be remuxed into MP4, still plays its original.
  const job = make().catch(() => {}).finally(() => {
    previewTagJobs.delete(target.path);
    if (process.platform === 'win32' && !existsSync(target.path)) {
      matrixMisses.add(target.path);
      if (matrixMisses.size > 256) matrixMisses.delete(/** @type {string} */ (matrixMisses.values().next().value));
    }
  });
  previewTagJobs.set(target.path, job);
  return job;
}

/** Whether a copy can say other colors of a file's picture, by its first video stream: H.264, HEVC or AV1 whose tones
    are read as BT.709's (one that says sRGB's is shown as it is already) and whose colors it can say (asIsColors),
    without an alpha. @param {Record<string, any> | null | undefined} stream */
const retaggable = (stream) => !!stream && Object.hasOwn(RETAG, String(stream.codec_name)) && readAs709(stream.color_transfer)
  && !alphaOrLayers(stream) && asIsColors(stream) != null;

/** @type {Map<string, { ready: boolean, promise: Promise<Record<string, any> | null> }>} each file's first video stream as shownAsIs reads it, by its path and version */
const streamFacts = new Map();
/** `file`'s first video stream as shownAsIs reads it, and the file's length (`seconds`), or null: asked of ffprobe once
    a version. @param {string} file  @param {AbortSignal} [signal] */
function streamOf(file, signal) {
  let key;
  try {
    if (process.platform === 'darwin' || process.platform === 'win32' || cameraTransport(file)) key = `${file}\0${mediaRevision(file)}`;
    else {
      const stat = statSync(file);
      key = `${file}\0${stat.size}\0${stat.mtimeMs}`;
    }
  } catch { return Promise.resolve(null); }
  const cached = streamFacts.get(key);
  // A cancelled render may stop its own ffprobe, but never one a preview or another render is awaiting.
  if (cached && (cached.ready || !signal)) return cached.promise;
  const camera = cameraTransport(file);
  const facts = { ready: false, promise: probe(file, ['-select_streams', 'v:0', ...(camera ? ['-read_intervals', '%+#64'] : []), '-show_entries',
    `stream=codec_name,profile,codec_tag_string,is_avc,has_b_frames,nb_frames,width,height,start_time,duration,field_order,sample_aspect_ratio,color_range,color_primaries,color_transfer,color_space,${ALPHA_ENTRIES},rotate:${CROP_ENTRIES},displaymatrix,rotation:format=duration,start_time${camera ? ':frame=best_effort_timestamp_time' : ''}`, '-of', 'json'], signal)
    .then((out) => {
      try {
        const info = parseFfprobeJson(out);
        return info.streams?.[0] ? { ...info.streams[0], seconds: Number(info.format?.duration), containerStart: Number(info.format?.start_time), firstDisplay: Number(info.frames?.[0]?.best_effort_timestamp_time) } : null;
      } catch { return null; }
    }, () => { signal?.throwIfAborted(); return null; }) };
  if (!signal) streamFacts.set(key, facts);
  return facts.promise.then(value => {
    facts.ready = true;
    if (!signal || value) streamFacts.set(key, facts);
    return value;
  });
}

export class RawPlaybackError extends Error {}

/** Read a camera sensor through macOS's colour management, before either the browser or the compositor uses it.
 * @param {string} file @param {string} root @param {AbortSignal} [signal] */
async function rawPlayback(file, root, signal) {
  if (process.platform !== 'darwin' || !/\.(?:mov|mp4|m4v)$/i.test(file)) return null;
  const stream = await streamOf(file, signal);
  if (stream?.codec_name !== 'prores_raw') return null;
  try {
    const fit = Math.min(1, MAX_SIDE / Math.max(stream.width, stream.height));
    const even = (/** @type {number} */ n) => Math.max(2, Math.round(n * fit / 2) * 2);
    const stat = playbackSource(file, root);
    const revision = stat.revision;
    const dest = copyBase(file, root, stat, revision) + '-sensor.mp4';
    const copy = await developedCopy(file, dest, even(stream.width), even(stream.height), revision, signal);
    if (mediaRevision(file) !== revision) throw new Error('The camera source changed during export.');
    markUsed(copy, sourceNote(file, statSync(file)));
    return copy;
  } catch (cause) {
    signal?.throwIfAborted();
    throw new RawPlaybackError('The ProRes RAW source could not be developed: ' + relative(root, file), { cause });
  }
}

/** A progressive camera stream without a picture delay can be compared and composed from its
 * packet-preserving MP4 copy. The renderer and its visual comparison then use one source clock.
 * @param {Iterable<string>} files @param {string} root @param {AbortSignal} [signal] */
export async function cameraCompositionCopies(files, root, signal) {
  /** @type {Map<string, string>} */
  const eligible = new Map();
  const raw = new Map();
  for (const file of files) {
    const sensor = await rawPlayback(file, root, signal);
    if (sensor) { raw.set(file, sensor); continue; }
    const transport = cameraTransport(file);
    if (!transport && (process.platform !== 'darwin' || extname(file).toLowerCase() !== '.mp4')) continue;
    let revision;
    try {
      if (statSync(file).size > (transport ? AS_IS_WHOLE_BYTES : PREVIEW_TAG_BYTES)) continue;
      revision = mediaRevision(file);
    } catch { continue; }
    const s = await streamOf(file, signal);
    if (!s || s.codec_name !== 'h264' || s.field_order !== 'progressive' || !retaggable(s) || !shownAsIs(s)
      || !(s.seconds > 0 && s.seconds <= MAX_SECONDS)) continue;
    if (transport) {
      if (!Number.isFinite(s.containerStart) || !Number.isFinite(s.firstDisplay)
        || Math.abs(s.firstDisplay - s.containerStart) > 1e-6) continue;
    } else {
      // A small, matrix-only AVC can be decoded in different colours than the larger look chart.
      // Compare and compose from the same unlifted remux the renderer would otherwise prepare later.
      if (!matrixOnly709(s) || s.color_range !== 'tv' || !(s.height > 0 && s.height < 360)
        || s.seconds > 60 || s.containerStart !== 0 || Number(s.start_time) !== 0) continue;
    }
    eligible.set(file, revision);
  }
  const copies = await asIsCopies([...eligible.keys()], root, { signal });
  // The file whose field order and clock passed the probe must still be the file that was remuxed.
  for (const file of copies.keys()) {
    try { if (eligible.get(file) === mediaRevision(file)) continue; } catch { /* detached or removed */ }
    copies.delete(file);
  }
  return new Map([...copies, ...raw]);
}

/** A natively playable recording. Its optional fast-seek copy can be prepared while earlier
 * clips render. Leave special geometry, timing, HDR and required compatibility copies on preflight.
 * @param {string} file @param {AbortSignal} [signal] */
export async function canPrepareAhead(file, signal) {
  if (process.platform === 'win32') {
    if (!/\.mp4$/i.test(file)) return false;
    signal?.throwIfAborted();
    // This is an optional scheduling hint. Slow metadata stays on the normal
    // preflight path. Cancellation of the export itself still propagates.
    const deadline = AbortSignal.timeout(1500);
    const s = await streamOf(file, signal ? AbortSignal.any([signal, deadline]) : deadline)
      .catch(() => { signal?.throwIfAborted(); return null; });
    signal?.throwIfAborted();
    // Long recordings use a range copy. Keep the original timestamps, including
    // VFR, by using exactly the same copyNeed and prepareParts as preflight.
    return s?.codec_name === 'h264' && s.codec_tag_string === 'avc1' && s.is_avc === 'true'
      && ['Constrained Baseline', 'Baseline', 'Main', 'High'].includes(s.profile)
      && decodedAnywhere(s) && !alphaOrLayers(s) && !s.side_data_list?.length && !streamTag(s, 'rotate')
      && s.field_order === 'progressive' && s.has_b_frames === 0 && Number(s.nb_frames) > 0
      && Number(s.start_time) === 0 && s.containerStart === 0 && s.seconds > MAX_SECONDS
      && Math.abs(Number(s.duration) - s.seconds) <= 0.001
      && (s.sample_aspect_ratio == null || s.sample_aspect_ratio === '1:1')
      && s.width > 0 && s.height > 0 && Math.max(s.width, s.height) <= MAX_SIDE
      && s.width % 2 === 0 && s.height % 2 === 0
      && s.color_transfer === 'bt709' && s.color_primaries === 'bt709'
      && ['bt709', 'bt470bg', 'smpte170m'].includes(s.color_space)
      && (s.color_range === 'tv' && s.pix_fmt === 'yuv420p' || s.color_range === 'pc' && s.pix_fmt === 'yuvj420p');
  }
  if (process.platform !== 'darwin' || !/\.(?:mp4|mov|m4v)$/i.test(file)) return false;
  const s = await streamOf(file, signal);
  return s?.codec_name === 'h264' && decodedAnywhere(s) && !needsApertureCopy(s) && !hdrKind(s.color_transfer)
    && !alphaOrLayers(s) && s.field_order === 'progressive' && Number(s.start_time) === 0
    && s.containerStart === 0 && s.seconds > 0 && s.seconds <= 30 && Math.max(s.width, s.height) <= MAX_SIDE;
}

/** Whether a stream's display matrix is an exact quarter turn, or none. A mirrored, scaled or skewed picture is not.
 * @param {Record<string, any>} stream */
function quarterTurned(stream) {
  try { turnOf(stream); return true; } catch { return false; }
}
/** @param {Record<string, any>} stream */
const turnOf = (stream) => orientation({ ...stream, side_data_list: stream.side_data_list?.filter((/** @type {any} */ side) => side.side_data_type === 'Display Matrix') });

/** Reuse the stream facts already read for the Dolby check. Reject a special
 * source at its edit boundaries, before it can disqualify neighboring shots.
 * A phone held upright records its sensor's lying picture and a quarter turn: the
 * Mac's reader turns it, the Windows one does not.
 * The native reader also checks the actual track, aperture and sample clock.
 * @param {string} file @param {AbortSignal} [signal] */
export async function metalSource(file, signal) {
  if (process.platform !== 'win32') return (await metalFootage(file, signal))?.own === true;
  if (!/\.mp4$/i.test(file)) return false;
  const s = await streamOf(file, signal);
  return !!s && s.codec_name === 'h264' && Math.max(s.width, s.height) <= 4096
    && ['yuv420p', 'yuvj420p'].includes(s.pix_fmt) && !needsApertureCopy(s) && !alphaOrLayers(s) && stageColors(s) && s.field_order === 'progressive' && readStraight(s)
    && !s.side_data_list?.some((/** @type {Record<string, unknown>} */ side) => /DOVI|Display Matrix|Mastering display|Content light/i.test(String(side.side_data_type)));
}

/** Whether a stream says colors a compositor knows as the stage's. @param {Record<string, any>} s */
const stageColors = (s) => ['bt709', 'smpte170m'].includes(s.color_space) && s.color_space === s.color_primaries
  && ['bt709', 'smpte170m', 'iec61966-2-4', 'iec61966-2-1'].includes(s.color_transfer);

/** Square pixels, a clock from nought and no turn but quarter ones. The pictures may begin up to `late` seconds after it.
 * @param {Record<string, any>} s @param {number} [late] */
const readStraight = (s, late = 0) => (!s.sample_aspect_ratio || ['1:1', '0:1', 'N/A'].includes(s.sample_aspect_ratio))
  && Number(s.start_time) >= 0 && Number(s.start_time) <= late && s.containerStart === 0 && quarterTurned(s);

/** What the Mac's compositor (metal-reader.swift) reads of `file` itself, null when it does not: how it is coded; whether
 * it says itself that its numbers are the stage's own colors (`own`); and the colors its as-is copy says to an export's
 * browser (asIsColors), for footage that is given one. A phone's Dolby Vision lies over an HLG picture, which is what the
 * browser shows.
 * @param {string} file @param {AbortSignal} [signal]
 * @returns {Promise<{ stream: Record<string, any>, own: boolean, copy: { primaries: string, matrix: string } | null } | null>} */
export async function metalFootage(file, signal) {
  if (process.platform !== 'darwin' || !/\.(?:mp4|mov|m4v)$/i.test(file)) return null;
  const s = await streamOf(file, signal);
  // A phone's HEVC says nothing of its fields; the reader looks at the track's own count of them.
  if (!s || alphaOrLayers(s) || !readStraight(s, 1) || !(s.field_order === 'progressive' || (s.codec_name === 'hevc' && !said(s.field_order)))) return null;
  const deep = s.pix_fmt === 'yuv420p10le';
  const side = (/** @type {RegExp} */ kind) => s.side_data_list?.find((/** @type {Record<string, any>} */ one) => kind.test(String(one.side_data_type)));
  const crop = side(/Frame Cropping/i), dolby = side(/DOVI/i), light = side(/Mastering display|Content light/i);
  if (!(deep ? s.codec_name === 'hevc' && s.profile === 'Main 10' : ['yuv420p', 'yuvj420p'].includes(s.pix_fmt) && (s.codec_name === 'h264' || (s.codec_name === 'hevc' && s.profile === 'Main')))
    || (s.codec_name === 'hevc' && s.codec_tag_string !== 'hvc1')
    || (crop && ['crop_left', 'crop_right', 'crop_top', 'crop_bottom'].some((edge) => crop[edge]))
    || (!deep && (dolby || light)) || (dolby && !(dolby.dv_profile === 8 && dolby.el_present_flag === 0 && dolby.bl_present_flag === 1 && [1, 2, 4].includes(dolby.dv_bl_signal_compatibility_id)))
    || (said(s.color_space) && !['bt709', 'smpte170m', 'bt470bg', 'bt2020nc'].includes(s.color_space))) return null;
  return { stream: s, own: stageColors(s) && !light, copy: shownAsIs(s) ? asIsColors(s) : null };
}

/** What the compositor for any graphics chip (rust/compose) draws of `file` itself, said as metalFootage says it. Away from a
 * Mac a browser shows footage's numbers as they are, by the matrix the file says or, where it says nothing of its colors,
 * the one the browser guesses (guessedColors); what shows otherwise there is left to it. HEVC it is given as a copy that
 * says the same colors.
 * @param {string} file @param {AbortSignal} [signal] @param {string} [platform] @returns {ReturnType<typeof metalFootage>} */
export async function composeFootage(file, signal, platform = process.platform) {
  if (platform === 'darwin') return metalFootage(file, signal);
  if (!/\.(?:mp4|mov|m4v)$/i.test(file)) return null;
  const s = await streamOf(file, signal);
  const hevc = s?.codec_name === 'hevc';
  if (!s || alphaOrLayers(s) || needsApertureCopy(s) || !readStraight(s, 1) || !(s.field_order === 'progressive' || (hevc && !said(s.field_order)))
    || !(['yuv420p', 'yuvj420p'].includes(s.pix_fmt) ? s.codec_name === 'h264' || (hevc && s.profile === 'Main') : s.pix_fmt === 'yuv420p10le' && hevc && s.profile === 'Main 10')
    || s.side_data_list?.some((/** @type {Record<string, any>} */ side) => /DOVI|Mastering display|Content light|Frame Cropping/i.test(String(side.side_data_type)))) return null;
  const own = stageColors(s), bare = !hevc && ![s.color_space, s.color_primaries, s.color_transfer].some(said);
  return (own || bare) && await plainTrack(file) ? { stream: s, own, copy: bare ? guessedColors(s, platform) : null } : null;
}

/** What the compositor for any graphics chip (rust/compose) is told of `file` beside its draw list: the size its pictures
 * are coded in, the quarter turns clockwise they are shown at, how their numbers become colors, and when they come. Null
 * for what is no footage of its kind.
 * @param {string} file @param {AbortSignal} [signal] */
export async function composeSource(file, signal) {
  const s = await streamOf(file, signal);
  if (!s || !(s.width > 0 && s.height > 0) || !quarterTurned(s)) return null;
  const light = s.side_data_list?.some((/** @type {Record<string, any>} */ side) => /Mastering display|Content light/i.test(String(side.side_data_type)));
  const pictures = Number(s.nb_frames), seconds = Number(s.duration), start = Number(s.containerStart), begins = Number(s.start_time);
  return {
    width: Number(s.width), height: Number(s.height), turn: turnOf(s) / 90, deep: s.pix_fmt === 'yuv420p10le',
    full: s.color_range === 'pc' || s.pix_fmt === 'yuvj420p',
    ...(MATRICES[s.color_space] ? { matrix: MATRICES[s.color_space] } : {}), display: stageColors(s) && !light,
    start: Number.isFinite(start) ? start : 0, begins: Number.isFinite(begins) ? begins : 0, rate: pictures > 0 && seconds > 0 ? pictures / seconds : 30,
  };
}
/** @type {Record<string, number>} */
const MATRICES = { bt709: 709, smpte170m: 601, bt470bg: 601, bt2020nc: 2020 };

/** The tables a graded copy of `file` is made through (makeGraded), as .cube files in `root`'s cache, in order: what a
 * compositor of its own takes the file's picture through instead of the copy's. Null when one can't be had, or is not a
 * table of its kind.
 * @param {string} file @param {string[]} luts @param {string} root @param {AbortSignal} [signal] @returns {Promise<string[] | null>} */
export async function gradeTables(file, luts, root, signal) {
  const need = await gradeNeed(file, signal);
  const tables = luts.map(lutOf);
  if (!need || need.alpha || !tables.every((facts) => facts != null)) return null;
  const dir = outDir(root, 'seek');
  const staged = await stageGrade({ file, luts }, need, tables, dir);
  if (!staged || !staged.length || staged.length > 4) return null;
  const files = staged.map(({ name }) => join(dir, name));
  for (const [i, path] of files.entries()) if (staged[i].oneD || !await wholeCube(path)) return null;
  return files;
}

/** Whether a .cube holds one table over all of what a picture may be, 0 to 1 each way: its first lines say so.
 * @param {string} path */
async function wholeCube(path) {
  const handle = await open(path, 'r');
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(8192), 0, 8192, 0);
    const words = [...buffer.toString('latin1', 0, bytesRead).matchAll(/^[ \t]*([A-Z][A-Z0-9_]*)[ \t]*([^\r\n]*)/gm)].map(([, word, rest]) => ({ word, rest: rest.trim() }));
    const size = words.filter(({ word }) => word === 'LUT_3D_SIZE');
    return size.length === 1 && Number(size[0].rest) >= 2 && Number(size[0].rest) <= 129 && words.every(({ word, rest }) => word === 'TITLE' || word === 'LUT_3D_SIZE'
      || (word === 'DOMAIN_MIN' && rest.split(/\s+/).every((v) => Number(v) === 0)) || (word === 'DOMAIN_MAX' && rest.split(/\s+/).every((v) => Number(v) === 1)));
  } finally { await handle.close(); }
}

/** A confirmed, non-backwards-compatible Dolby Vision Profile 5 base layer. Other profiles and missing metadata
 * remain eligible for the normal colour paths. @param {string} file @param {AbortSignal} [signal] */
export async function dolbyProfile5(file, signal) {
  const stream = await streamOf(file, signal);
  return stream?.codec_name === 'hevc' && stream.side_data_list?.some((/** @type {Record<string, unknown>} */ side) =>
    side.side_data_type === 'DOVI configuration record' && side.dv_profile === 5 && side.rpu_present_flag === 1 && side.bl_present_flag === 1 && side.dv_bl_signal_compatibility_id === 0) === true;
}

/** Older full seek copies could normalize a nonzero video start to zero. Keep all other cached files, and verify
 * the stored time only for a QuickTime aperture source that actually starts away from zero.
 * @param {string} file @param {string} copy */
async function keepsApertureStart(file, copy) {
  if (process.platform !== 'darwin' || partialCopy(copy) || !/\.(?:mov|mp4|m4v|qt)$/i.test(file)) return true;
  const source = await streamOf(file);
  if (!source || !Number(source.start_time) || !needsApertureCopy(source)) return true;
  return Math.abs(Number((await streamOf(copy))?.start_time) - Number(source.start_time)) < 0.0001;
}

/** The primaries and matrix a render's browser is given `file` in, as a copy it shows as it is that says them with
    sRGB's transfer (shownAsIs, asIsColors), or null when it is given the file as it is. @param {string} file */
export async function playedAsIs(file) {
  if (process.platform !== 'darwin') return null;
  const stream = await streamOf(file);
  return shownAsIs(stream) ? asIsColors(stream) : null;
}

/** Transport stream packets retain the recorder clock. Desktop projects seek from the first media timestamp. */
const cameraTransport = (/** @type {string} */ file) => process.platform === 'darwin' && /\.(?:mts|m2ts|m2t)$/i.test(file);

/** A camera card may be restored at the same path, with the same size and modification time.
 * @param {string} file */
function mediaRevision(file, stat = statSync(file, { bigint: true })) {
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join('/');
}

/** @param {string} file @param {Record<string, any> | null | undefined} stream */
const reorderedCameraFields = (file, stream) => cameraTransport(file) && stream?.codec_name === 'h264'
  && INTERLACED.has(String(stream.field_order)) && Number(stream.start_time) - Number(stream.firstDisplay) > 0.001;

/** Output frames that need a new camera picture. A clock on or close to a packet edge
 * remains a normal seek. Only repeated interior samples of a continuous, zero-based
 * progressive playback copy are shared.
 * @param {string} file @param {string} copy @param {number} fps @param {number} count @param {AbortSignal} [signal] */
export async function cameraCaptureFrames(file, copy, fps, count, signal) {
  if (!cameraTransport(file) || !copy || count < 2 || count > 7200 || fps <= 0 || fps > 120) return null;
  try {
    const bounded = signal ? AbortSignal.any([signal, AbortSignal.timeout(6000)]) : AbortSignal.timeout(6000);
    const source = await streamOf(file, bounded);
    if (!reorderedCameraFields(file, source) || source?.width !== 1440 || source.height !== 1080
      || source.sample_aspect_ratio !== '4:3' || !(Math.abs(source.firstDisplay - source.containerStart) <= 1e-6)
      || !(source.seconds > 0 && source.seconds <= 60)) return null;
    const data = parseFfprobeJson(await probe(copy, ['-select_streams', 'v:0', '-show_packets', '-show_entries',
      'stream=codec_name,width,height,field_order,sample_aspect_ratio,time_base:packet=pts,duration', '-of', 'json'], bounded));
    const stream = data.streams?.[0];
    if (stream?.codec_name !== 'h264' || stream.width !== 1440 || stream.height !== 1080
      || stream.field_order !== 'progressive' || stream.sample_aspect_ratio !== '4:3' || stream.time_base !== '1/90000') return null;
    /** @type {{pts:number, duration:number}[]} */
    const packets = data.packets ?? [];
    if (packets.length < 2 || packets.length > 7200) return null;
    packets.sort((a, b) => a.pts - b.pts);
    let end = 0;
    for (const { pts, duration } of packets) {
      if (pts !== end || !Number.isSafeInteger(duration) || duration <= 0) return null;
      end += duration;
    }
    const capture = new Set();
    let exposure = 0, previous = -1;
    for (let f = 0; f < count; f++) {
      const tick = f * 90000 / fps;
      while (exposure + 1 < packets.length && tick >= packets[exposure + 1].pts) exposure++;
      const { pts, duration } = packets[exposure];
      // Allow for the browser converting the seek through media microseconds.
      const current = tick > pts + 1 && tick < pts + duration - 1 ? exposure : -1;
      if (current < 0 || previous !== current) capture.add(f);
      previous = current;
    }
    return capture.size < count ? capture : null;
  } catch (error) { signal?.throwIfAborted(); return null; }
}

/** Where the copy of `file` shown as it is goes in `root`'s cache, by the file's version: by its size and time, as ever,
    and its identity too (`colorRevision` ending ` source <mediaRevision>`) as a seek copy is by it (byIdentity). */
const asIsPath = (/** @type {string} */ file, /** @type {string} */ root, /** @type {import('node:fs').Stats} */ stat, colorRevision = '') =>
  join(root, '.openfilm', 'cache', 'seek', `${hash(Buffer.from(`${VERSION}\0${file}\0${stat.size}\0${stat.mtimeMs}\0as is ${AS_IS_VERSION}${colorRevision}${cameraTransport(file) ? ' camera clock v6' : ''}`))}-srgb.mp4`);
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
 * When filmOnly is true, no embedded page needs the original alongside a partial seek copy.
 * A host that can prepare a file at request time can collect the separate originals in
 * pageOriginals instead. Never defer the copy that the timeline itself will play.
 * @param {string[]} files @param {string} root
 * @param {{ copies?: Map<string, string>, signal?: AbortSignal, failed?: (file: string, why?: string) => void,
 *   played?: Map<string, [number, number][] | null>, room?: (dir: string) => number | null,
 *   filmOnly?: boolean, pageOriginals?: Set<string>, fullRangeDisplays?: Set<string> }} [options] The source files using the full-range UHD display fix, for render checkpoints.
 */
export async function asIsCopies(files, root, { copies = new Map(), signal, failed, played, room = freeSpace, filmOnly = false, pageOriginals, fullRangeDisplays } = {}) {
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
    if (signal?.aborted) return made;
    const stream = await streamOf(file, signal);
    if (!shownAsIs(stream)) continue;
    const copy = copies.get(file);
    const clips = played?.get(file);
    const parts = clips ? partsOf(clips, Number(stream?.seconds) || Infinity) : null;
    if (copy) served.set(copy, { file, parts: partialCopy(copy) ? null : parts });
    /* the file itself: the film plays it when it has no copy; when its copy holds some parts, the film's other pages
       alone may, any part of it: copied whole for them when that is cheap, else given to them as it is */
    if (!copy) served.set(file, { file, parts });
    else if (!filmOnly && partialCopy(copy) && !big(file, stream)) {
      if (pageOriginals && !fullRange422Display(stream)) pageOriginals.add(file);
      else served.set(file, { file, parts: null });
    }
  }
  if (!served.size) return made;
  outDir(root, 'seek');
  const queue = [...served.keys()];
  /* two at a time, as seekableCopies: each reads its file and writes it again, and nothing more */
  const worker = async () => {
    for (let of = queue.shift(); of; of = queue.shift()) {
      if (signal?.aborted) return;
      const { file, parts } = /** @type {{ file: string, parts: [number, number][] | null }} */ (served.get(of));
      let stat, revision, changed;
      try {
        stat = statSync(of);
        const exact = statSync(of, { bigint: true });
        revision = process.platform === 'darwin' || cameraTransport(of) ? mediaRevision(of, exact) : '';
        changed = exact.ctimeNs;
      } catch { continue; }
      const stream = await streamOf(of, signal);
      /* the colors the file is shown in where the browser decodes it, as the preview plays it, though a copy of it is
         what is given here: the copy of an HEVC that seeks slowly is an H.264, whose colors a Mac's decoder may take
         for others when neither says any (BT.709's at 854×480 for the HEVC's BT.601's). One it does not decode
         (ProRes) is shown in its copy's. A copy (a VP9 with its alpha) that can't say other colors, or says sRGB's
         transfer already: shown as it is */
      const own = of === file ? stream : await streamOf(file, signal);
      const colors = retaggable(stream) ? asIsColors(Object.hasOwn(RETAG, String(own?.codec_name)) ? own : stream) : null;
      if (!colors) continue;
      const seconds = Number(stream?.seconds);
      // Earlier copies of this partially tagged source forced a BT.709 matrix on its software-decoded SD picture.
      const colorRevision = usesPortrait709(own) ? ' mac portrait 444 709' : matrixOnly709(own) && own?.field_order === 'progressive' && own.height < 360 && colors.matrix === 'bt709'
        ? ' progressive 709' : matrixOnly709(own) && colors.matrix !== 'bt709' ? ' ' + colors.matrix : '';
      // A lossless AVC track can have ordinary I slices between its IDRs. The packet parser
      // promotes those slices to sync samples, and a browser seek can then skip the requested picture.
      // Use the muxed sample flags only for complete, indexed, non-reordered AVC tracks with zero origin.
      const indexedAVC = of === file && !big(of, stream) && /\.(?:mov|mp4|m4v)$/i.test(of)
        && stream?.codec_name === 'h264' && stream.profile === 'High 4:4:4 Predictive' && stream.pix_fmt === 'yuv420p'
        && stream.codec_tag_string === 'avc1' && stream.is_avc === 'true' && stream.has_b_frames === 0
        && stream.field_order === 'progressive' && Number(stream.nb_frames) > 0
        && Number(stream.start_time) === 0 && stream.containerStart === 0;
      const copyRevision = indexedAVC ? colorRevision + ' avc track sync' : colorRevision;
      /* named as ever, and by the file's identity once one so named is of the file before it was put back at its path
         with its size and time, or one by its identity is there already (byIdentity) */
      const asEver = asIsPath(of, root, stat, copyRevision);
      const byItself = revision ? asIsPath(of, root, stat, `${copyRevision} ${cameraTransport(of) ? 'camera' : 'source'} ${revision}`) : asEver;
      const namesOf = (/** @type {string} */ w) => [w, ...(parts ? [asIsPartsPath(w, parts)] : [])];
      const whole = byItself === asEver || namesOf(byItself).some((f) => existsSync(f))
        || namesOf(asEver).some((f) => existsSync(f) && !madeSince(f, changed)) ? byItself : asEver;
      /* of a big one the film plays parts of: those parts, unless it was copied whole before */
      const ofParts = parts && big(of, stream) && !existsSync(whole) ? parts : null;
      const out = ofParts ? asIsPartsPath(whole, ofParts) : whole;
      const cached = existsSync(out);
      const finish = startMediaCopy('original-color', !!ofParts || partialCopy(of));
      if (!cached) {
        const need = ofParts && seconds > 0 ? Math.min(stat.size, stat.size * ofParts.reduce((n, [a, b]) => n + b - a, 0) / seconds) : stat.size;
        /* one being made here already has its room */
        const free = retagging.has(out) ? null : room(dirname(out));
        if (free != null && free - claimed - need < AS_IS_ROOM) {
          finish?.('disk-full');
          failed?.(file, `it would take ${sized(need)} of the ${sized(Math.max(0, free - claimed))} free on the disk the project is on`);
          continue;
        }
        const shared = () => {
          let job = retagging.get(out);
          if (!job) {
            claimed += need;
            const start = cameraTransport(of) && Number.isFinite(stream?.containerStart) ? Number(stream?.containerStart) : 0;
            // Some field-coded recordings place displayed B pictures before the first key packet.
            const fields = reorderedCameraFields(of, stream);
            job = (ofParts ? retagParts(of, out, ofParts, seconds, String(stream?.codec_name), colors, start, fields, signal)
              : retagCopy(of, out, String(stream?.codec_name), colors, start, fields, indexedAVC, signal))
              .finally(() => { claimed -= need; retagging.delete(out); });
            retagging.set(out, job);
          }
          return job;
        };
        let waiting = retagging.has(out);
        let result = await shared();
        if (result === 'cancelled' && !signal?.aborted) {
          waiting = retagging.has(out);
          result = await shared();
        }
        finish?.(result === 'made' && waiting ? 'shared' : result, result === 'made' ? out : null);
        if (result !== 'made') {
          if (result === 'failed') failed?.(file);
          continue;
        }
      }
      /* one of some parts goes a day after its last use, as a seek copy of some parts does (staleCopy): a film edited
         since plays other parts */
      if (revision) {
        // A successful remux of an open descriptor can finish after its path has been replaced: one made now is let
        // go, named as ever it would pass for a copy of the file now (madeSince)
        let same = false;
        try { same = mediaRevision(of) === revision; } catch { /* gone */ }
        if (!same) { if (!cached) rmSync(out, { force: true }); continue; }
      }
      markUsed(out, { ...sourceNote(of, stat), asIs: AS_IS_VERSION, ...(partialCopy(of) || ofParts ? { partial: true } : {}) });
      if (cached) finish?.('reused', out);
      if (fullRangeDisplays && fullRange422Display(own)) fullRangeDisplays.add(file);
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

/** Preserve sub-millisecond track/edit offsets, including a short sound lead before the first picture. */
const cameraTimescale = (/** @type {string} */ file) => cameraTransport(file)
  ? ['-enc_time_base', '1/90000', '-video_track_timescale', '90000', '-movie_timescale', '90000'] : [];

/** Encode complete, progressive pictures when the MP4 reader cannot present the reordered camera fields. */
const cameraCoding = (/** @type {boolean} */ fields) => fields ? ['-vf', 'bwdif=mode=send_frame:parity=auto:deint=interlaced', '-fps_mode', 'passthrough',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '12', '-bf', '0', '-g', '24'] : ['-c', 'copy'];

/**
 * Seek proxies and their whole original-color remux can differ by only a few metadata bytes.
 * On local APFS retain their common data extents. Compare the finished FFmpeg output byte for byte
 * with the private clone before replacing it. Unexpected layouts simply keep that finished file.
 * @param {string} file @param {string} out @param {string} part @param {AbortSignal} [signal]
 */
async function compactRetag(file, out, part, signal) {
  if (process.platform !== 'darwin' || dirname(file) !== dirname(out)) return;
  const sibling = `${out}.part-${process.pid}-${randomBytes(4).toString('hex')}.mp4`;
  try {
    const size = statSync(part).size;
    if (size < 32 * 1024 * 1024 || size !== statSync(file).size || (await statfs(part)).type !== 0x1a) return;
    signal?.throwIfAborted();
    // This is an optional improvement to an already viable file. A clone failure must never
    // start a plain Node copy on this path or remove the original FFmpeg output.
    await new Promise((resolve, reject) => execFile('/bin/cp', ['-c', file, sibling], { signal }, (error) => error ? reject(error) : resolve(undefined)));
    const clone = await open(sibling, 'r+');
    try {
      if ((await clone.stat()).size !== size) return;
      const reference = await open(part, 'r');
      try {
        const current = Buffer.allocUnsafe(1 << 20), wanted = Buffer.allocUnsafe(current.length);
        let changed = 0;
        for (let at = 0; at < size; at += current.length) {
          signal?.throwIfAborted();
          const n = Math.min(size - at, current.length);
          const [a, b] = await Promise.all([clone.read(current, 0, n, at), reference.read(wanted, 0, n, at)]);
          if (a.bytesRead !== n || b.bytesRead !== n) return;
          if (current.subarray(0, n).equals(wanted.subarray(0, n))) continue;
          for (let block = 0; block < n; block += 4096) {
            const end = Math.min(n, block + 4096);
            if (current.subarray(block, end).equals(wanted.subarray(block, end))) continue;
            // A shifted payload or substantially different layout cannot use this bounded rewrite.
            if (++changed > 16) return;
            const { bytesWritten } = await clone.write(wanted, block, end - block, at + block);
            if (bytesWritten !== end - block) return;
          }
        }
        signal?.throwIfAborted();
      } finally { await reference.close(); }
    } finally { await clone.close(); }
    await rename(sibling, part);
  } catch { /* Keep the fully encoded remux if sharing blocks is unavailable. */ }
  finally { await rm(sibling, { force: true }).catch(() => {}); }
}

/**
 * `file`'s picture copied into `out` (an MP4) as it is, packet for packet at its times (`-copyts`: without it, the
 * frames of footage whose first one is not at 0 were shown a frame or two early), saying sRGB's transfer and `colors`
 * (retagged); written under a name of its own until it is whole (putInPlace).
 * @param {string} file @param {string} out @param {string} codec ffprobe's codec_name, one of RETAG's
 * @param {{ primaries: string, matrix: string }} colors @param {number} containerStart @param {boolean} fields @param {boolean} indexedAVC @param {AbortSignal} [signal]
 * @returns {Promise<'made' | 'failed' | 'cancelled'>}
 */
async function retagCopy(file, out, codec, colors, containerStart, fields, indexedAVC, signal) {
  if (signal?.aborted) return 'cancelled';
  const part = `${out}.part-${process.pid}-${randomBytes(4).toString('hex')}.mp4`;
  try {
    const offset = containerStart ? ['-itsoffset', String(-containerStart)] : [];
    await ffmpeg(['-copyts', ...offset, ...(indexedAVC ? ['-fflags', '+noparse+nofillin'] : []), '-i', file, '-map', '0:v:0', ...cameraCoding(fields),
      ...retagged(codec, colors), ...cameraTimescale(file), '-f', 'mp4', part], { signal }).done;
  } catch {
    try { rmSync(part, { force: true }); } catch { /* swept */ }
    return signal?.aborted ? 'cancelled' : 'failed';
  }
  await compactRetag(file, out, part, signal);
  if (signal?.aborted) {
    await rm(part, { force: true }).catch(() => {});
    return 'cancelled';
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
 * @param {number} origin @param {boolean} fields @param {AbortSignal} [signal]
 * @returns {Promise<'made' | 'failed' | 'cancelled'>}
 */
async function retagParts(file, out, parts, seconds, codec, colors, origin, fields, signal) {
  if (signal?.aborted) return 'cancelled';
  const part = `${out}.part-${process.pid}-${randomBytes(4).toString('hex')}.mp4`;
  const work = mkdtempSync(join(tmpdir(), 'openfilm-as-is-'));
  try {
    const ends = /** @type {[number, number][]} */ (Number.isFinite(seconds) && seconds > 0 ? [[0, 0.1], [Math.max(0, seconds - 0.3), seconds]] : [[0, 0.1]]);
    let spans = joinSpans([...parts, ...ends]);
    if (cameraTransport(file)) {
      /** @type {[number, number][]} */
      const decodable = [];
      for (const [from, to] of spans) decodable.push([await cameraKeyStart(file, from, origin, signal), to]);
      spans = joinSpans(decodable);
    }
    /* the key frame each one's packets begin at: its time and its place in their order */
    /** @type {{ pts: number, dts: number }[]} */
    const keys = [];
    await eachLimited(spans, PART_PROBES, async ([a], i) => {
      const [pts, dts] = (await probe(file, ['-select_streams', 'v:0', '-read_intervals', `${a + origin}%+#1`, '-show_entries', 'packet=pts_time,dts_time', '-of', 'csv=p=0'], signal))
        .trim().split('\n')[0].split(',').map(Number);
      if (!Number.isFinite(pts)) throw new Error(`no key frame at ${a} s`);
      keys[i] = { pts: pts - origin, dts: (Number.isFinite(dts) ? dts : pts) - origin };
    });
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
    // For a nonzero transport clock an explicit seek to its origin can skip the opening GOP.
    const list = ['ffconcat version 1.0', ...kept.flatMap(({ from, to }, i) => [
      `file '${name}'`, ...(origin && from === 0 ? [] : [`inpoint ${us(from + origin)}`]),
      ...(i + 1 < kept.length ? [`outpoint ${us(to + origin + AS_IS_TAIL_S)}`, `duration ${Math.round(kept[i + 1].from * 1e6) - Math.round(from * 1e6)}us`] : []),
    ])];
    writeFileSync(join(work, 'parts.ffconcat'), `${list.join('\n')}\n`);
    await ffmpeg(['-copyts', '-f', 'concat', '-i', 'parts.ffconcat', '-map', '0:v:0',
      ...cameraCoding(fields), ...retagged(codec, colors), ...cameraTimescale(file), '-f', 'mp4', resolve(part)], { signal, cwd: work }).done;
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
const COPY_NAME = '(?:[0-9a-f]{12}(?:-p[0-9a-f]{8})?(?:-fine)?(?:-srgb|-sensor)?\\.(?:mp4|webm)|(?:lut|grade)-[0-9a-f]{16}\\.cube|steady-[0-9a-f]{16}\\.cmd|motion-[0-9a-f]{16}\\.json)';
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
